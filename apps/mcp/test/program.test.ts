import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Client, type ClientCapabilities } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, describe, expect, test } from "vitest";
import brand from "../../../brand.json" with { type: "json" };

// The finished program, as people start it. `npm run build` makes it.
const PROGRAM = fileURLToPath(new URL("../dist/server.js", import.meta.url));
const VIEW = fileURLToPath(new URL("../dist/live.html", import.meta.url));

const CONNECTS =
  /\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|\bEventSource\b|node:(net|https?|http2|dgram|dns|tls|child_process)|\bimport\s*\(/;

const cleanUp: (() => unknown)[] = [];
afterEach(async () => {
  for (const action of cleanUp.splice(0).reverse()) await action();
});

/** What apps say that can show views. */
const VIEWS = {
  extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
};

async function connect(
  version: "2025-11-25" | "2026-07-28",
  args: string[] = [],
  capabilities: ClientCapabilities = {},
) {
  const client = new Client(
    { name: "test", version: "1" },
    {
      capabilities,
      ...(version === "2026-07-28" ? { versionNegotiation: { mode: "auto" } } : {}),
    },
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [PROGRAM, ...args],
    stderr: "inherit",
  });
  await client.connect(transport);
  cleanUp.push(() => client.close());
  return client;
}

async function newFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "lab-"));
  cleanUp.push(() => rm(folder, { recursive: true }));
  return folder;
}

/** Starts the program and speaks with it without any library. */
function start(args: string[] = []) {
  const child = spawn(process.execPath, [PROGRAM, ...args]);
  cleanUp.push(() => child.kill());
  const texts = { out: "", errors: "" };
  child.stdout.on("data", (data) => {
    texts.out += data;
  });
  child.stderr.on("data", (data) => {
    texts.errors += data;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const next = async () => JSON.parse(String((await lines.next()).value));
  return { child, texts, send, next };
}
const ended = async (child: ChildProcess) => {
  const [code] = child.exitCode === null ? await once(child, "exit") : [child.exitCode];
  return code;
};

/** A battery and a lamp. */
const commands = [
  { command: "addPart", id: "b1", type: "circuit.battery", props: { voltage: 6 } },
  { command: "addPart", id: "l1", type: "circuit.lamp" },
  { command: "connect", from: "b1.plus", to: "l1.a" },
  { command: "connect", from: "l1.b", to: "b1.minus" },
];

describe.each(["2025-11-25", "2026-07-28"] as const)("a client of version %s", (version) => {
  test("builds, measures and draws a circuit", async () => {
    const client = await connect(version);
    expect(client.getServerVersion()?.name).toBe(brand.name);
    expect(client.getInstructions()).toMatch(/find_parts/);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual([
      "find_parts",
      "describe_part",
      "create_lab",
      "edit_lab",
      "measure",
      "run_lab",
      "sweep",
      "draw_lab",
      "export_lab",
    ]);
    for (const { annotations, inputSchema } of tools) {
      expect(annotations?.openWorldHint).toBe(false);
      expect(inputSchema.type).toBe("object");
    }
    const call = (name: string, input: Record<string, unknown>) =>
      client.callTool({ name, arguments: input });

    const created = await call("create_lab", {});
    const { lab } = created.structuredContent as { lab: string };
    const edited = await call("edit_lab", { lab, commands });
    expect(edited.isError).toBeFalsy();
    const measured = await call("measure", { lab, quantities: ["l1.current"], wait: 2 });
    const [text] = measured.content;
    expect(text?.type === "text" && JSON.parse(text.text)).toEqual(measured.structuredContent);
    expect(measured.structuredContent).toMatchObject({
      quantities: { "l1.current": { unit: "A", grade: "checked" } },
    });

    const drawn = await call("draw_lab", { lab });
    const picture = drawn.content.find(({ type }) => type === "image");
    if (picture?.type !== "image") throw new Error("There is no picture.");
    expect(picture.mimeType).toBe("image/png");
    const file = Buffer.from(picture.data, "base64");
    expect(file.subarray(1, 4).toString()).toBe("PNG");
    expect(file.readUInt32BE(16)).toBeLessThanOrEqual(1600);

    // Mistakes are replies that the agent can read, not failures of the connection.
    const wrong = await call("measure", { lab, quantities: ["l9.current"] });
    expect(wrong.isError).toBe(true);
    expect(wrong.structuredContent).toBeUndefined();
    const unknown = await call("make_coffee", {}).catch((error: Error) => ({
      isError: true,
      content: [{ type: "text", text: error.message }],
    }));
    expect(unknown.isError).toBe(true);
  });

  test("shows a live view in apps that can do so, and only there", async () => {
    const client = await connect(version, [], VIEWS);
    const { tools } = await client.listTools();
    const about = Object.fromEntries(tools.map(({ name, _meta }) => [name, _meta?.ui]));
    expect(about).toMatchObject({
      draw_lab: { resourceUri: "ui://lab/live.html" },
      play_lab: { visibility: ["app"] },
    });
    expect(about.measure).toBeUndefined();
    const { resources } = await client.listResources();
    expect(resources).toMatchObject([
      { uri: "ui://lab/live.html", mimeType: "text/html;profile=mcp-app" },
    ]);
    const { contents } = await client.readResource({ uri: "ui://lab/live.html" });
    const [page] = contents as { text: string; mimeType: string }[];
    expect(page?.mimeType).toBe("text/html;profile=mcp-app");
    expect(page?.text).toBe(await readFile(VIEW, "utf8"));
    await expect(client.readResource({ uri: "ui://lab/other.html" })).rejects.toThrow();

    const other = await connect(version);
    const { tools: without } = await other.listTools();
    expect(without.map(({ name }) => name)).not.toContain("play_lab");
    expect(without.every(({ _meta }) => _meta?.ui === undefined)).toBe(true);
  });

  test("saves files only in the chosen folder", async () => {
    const folder = await newFolder();
    const client = await connect(version, ["--folder", folder, "--app", "https://example.org/"]);
    const call = (name: string, input: Record<string, unknown>) =>
      client.callTool({ name, arguments: input });
    const { lab } = (await call("create_lab", {})).structuredContent as { lab: string };
    await call("edit_lab", { lab, commands });
    const saved = await call("export_lab", { lab, file: "week 1/lamp.lab.json" });
    expect(saved.structuredContent).toHaveProperty("link");
    expect((saved.structuredContent as { link: string }).link).toMatch(
      /^https:\/\/example\.org\/#lab=/,
    );
    await call("draw_lab", { lab, file: "week 1/lamp.png" });
    expect((await readdir(join(folder, "week 1"))).sort()).toEqual(["lamp.lab.json", "lamp.png"]);
    const refused = await call("export_lab", { lab, file: "../lamp.lab.json" });
    expect(refused.isError).toBe(true);
    const again = await call("create_lab", { file: "week 1/lamp.lab.json" });
    expect(again.isError).toBeFalsy();
  });
});

describe("the program", () => {
  const hello = {
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    },
  };

  test("writes nothing but messages to standard output", async () => {
    const { child, texts, send, next } = start();
    child.stdin.write("this is not JSON\n");
    send({ id: 1, ...hello });
    expect(await next()).toMatchObject({ id: 1, result: { protocolVersion: "2025-11-25" } });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/call", params: { name: "create_lab", arguments: {} } });
    const { result } = await next();
    const { lab } = result.structuredContent;
    send({ id: 3, method: "tools/call", params: { name: "draw_lab", arguments: { lab } } });
    expect(await next()).toMatchObject({ id: 3 });
    child.stdin.end();
    expect(await ended(child)).toBe(0);
    for (const line of texts.out.trim().split("\n")) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
    }
  });

  test("ends when its input ends, also in the middle of a calculation", async () => {
    const { child, send, next } = start();
    send({ id: 1, ...hello });
    await next();
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/call", params: { name: "create_lab", arguments: {} } });
    const { lab } = (await next()).result.structuredContent;
    const fast = [
      {
        command: "addPart",
        id: "s1",
        type: "circuit.acSupply",
        props: { frequency: "20 kHz" },
      },
      { command: "addPart", id: "l1", type: "circuit.lamp" },
      { command: "connect", from: "s1.plus", to: "l1.a" },
      { command: "connect", from: "l1.b", to: "s1.minus" },
    ];
    send({
      id: 3,
      method: "tools/call",
      params: { name: "edit_lab", arguments: { lab, commands: fast } },
    });
    expect((await next()).result.isError).toBeFalsy();
    const input = { lab, seconds: 3600, quantities: ["l1.power"] };
    send({ id: 4, method: "tools/call", params: { name: "run_lab", arguments: input } });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(child.exitCode).toBeNull();
    const begin = Date.now();
    child.stdin.end();
    expect(await ended(child)).toBe(0);
    expect(Date.now() - begin).toBeLessThan(3000);
  });

  test("goes on with other calls after one was cancelled", async () => {
    const client = await connect("2025-11-25");
    const call = (name: string, input: Record<string, unknown>, signal?: AbortSignal) =>
      client.callTool({ name, arguments: input }, signal ? { signal } : {});
    const { lab } = (await call("create_lab", {})).structuredContent as { lab: string };
    const fast = commands.map((one) =>
      one.id === "b1" ? { ...one, type: "circuit.acSupply", props: { frequency: "20 kHz" } } : one,
    );
    await call("edit_lab", { lab, commands: fast });
    const stop = new AbortController();
    const input = { lab, seconds: 3600, quantities: ["l1.power"] };
    const running = call("run_lab", input, stop.signal);
    setTimeout(() => stop.abort(), 200);
    await expect(running).rejects.toThrow();
    const begin = Date.now();
    const after = await call("measure", { lab, quantities: ["l1.current"] });
    expect(after.isError).toBeFalsy();
    expect(Date.now() - begin).toBeLessThan(5000);
  });

  test.each([
    [["--nonsense"], "is not an option"],
    [["--folder", "/does/not/exist"], "does not exist"],
    [["--folder", PROGRAM], "is not a folder"],
  ])("%j ends it with a message", async (args, message) => {
    const { child, texts } = start(args);
    expect(await ended(child)).toBe(1);
    expect(texts.out).toBe("");
    expect(texts.errors).toContain(message);
    // A message, not the inside of the program.
    expect(texts.errors.trim().split("\n")).toHaveLength(1);
  });

  test("shows help", async () => {
    const { child, texts } = start(["--help"]);
    expect(await ended(child)).toBe(0);
    expect(texts.out).toContain("--folder");
  });

  test("comes with the licence of everything in it", async () => {
    const list = await readFile(
      fileURLToPath(new URL("../dist/licences.md", import.meta.url)),
      "utf8",
    );
    const headings = [...list.matchAll(/^## (.*)$/gm)].flatMap(([, names = ""]) =>
      names.split(", "),
    );
    const listed = new Set(headings.map((name) => name.replace(/ \S+$/, "")));
    const code = await readFile(PROGRAM, "utf8");
    const inside = [...code.matchAll(/^\/\/ .*node_modules\/((?:@[^/]+\/)?[^/]+)\//gm)];
    expect(inside.length).toBeGreaterThan(5);
    for (const [, name = ""] of inside) expect(listed).toContain(name);
    // These two are hidden in the package of another one. The third only paints.
    for (const name of ["ajv", "fast-uri", "resvg"]) expect(listed).toContain(name);
    for (const holder of ["The Fastify team", "Google LLC", "Alexander Huszagh"]) {
      expect(list).toContain(holder);
    }
  });

  test("has nothing in it that could open a connection", async () => {
    const code = await readFile(PROGRAM, "utf8");
    const modules = [...code.matchAll(/^import .* from "([^"]+)";$/gm)].map(([, name]) => name);
    expect([...new Set(modules)].sort()).toEqual([
      "module",
      "node:crypto",
      "node:fs/promises",
      "node:path",
      "node:process",
      "node:timers/promises",
      "node:util",
    ]);
    // Comments of libraries mention some of these.
    expect(code.replace(/^\s*(\/\/|\/?\*).*$/gm, "")).not.toMatch(CONNECTS);

    const view = await readFile(VIEW, "utf8");
    // A boolean, because the whole page would not be a helpful message.
    expect(/<link|\ssrc=|@import|url\(["']?(https?:)?\/\//.test(view)).toBe(false);
    expect(CONNECTS.test(view)).toBe(false);
  });
});
