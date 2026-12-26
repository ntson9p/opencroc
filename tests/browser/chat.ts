import { fileURLToPath } from "node:url";
import type { CallToolResult, ListToolsResult } from "@modelcontextprotocol/client";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { FrameLocator, Page } from "@playwright/test";
import { build } from "vite";
import type { Chat } from "./chat-page.ts";
import { test as base, expect } from "./helpers.ts";

const PROGRAM = fileURLToPath(new URL("../../apps/mcp/dist/server.js", import.meta.url));
const VIEWS = {
  extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
};
type Input = Record<string, unknown>;

interface Shown {
  readonly lab: string;
  /** The inside of the view. */
  readonly view: FrameLocator;
  /** What the view has told the chat app. */
  readonly told: { readonly kind: string; readonly data: unknown }[];
}

/** An AI app with our program, and a chat that shows its live view. */
export class ChatApp {
  readonly #client: Client;
  readonly #page: Page;
  readonly #script: string;
  /** Every call of the view. */
  readonly calls: Input[] = [];
  /** The chat app passes on no calls at the moment. */
  isBroken = false;

  constructor(client: Client, page: Page, script: string) {
    this.#client = client;
    this.#page = page;
    this.#script = script;
  }

  tools(): Promise<ListToolsResult> {
    return this.#client.listTools();
  }

  async call(name: string, input: Input = {}): Promise<CallToolResult> {
    return (await this.#client.callTool({ name, arguments: input })) as CallToolResult;
  }

  /** The data of a call that must succeed. */
  // biome-ignore lint/suspicious/noExplicitAny: tests look into replies of all kinds.
  async ask(name: string, input: Input = {}): Promise<any> {
    const reply = await this.call(name, input);
    expect(reply.isError, JSON.stringify(reply.content)).toBeFalsy();
    return reply.structuredContent;
  }

  async build(commands: readonly Input[]): Promise<string> {
    const { lab } = await this.ask("create_lab");
    await this.ask("edit_lab", { lab, commands });
    return lab;
  }

  /** The page that chat apps show for this tool. */
  async #html(): Promise<string> {
    const { tools }: ListToolsResult = await this.#client.listTools();
    const { ui } = tools.find(({ name }) => name === "draw_lab")?._meta ?? {};
    const { resourceUri } = ui as { resourceUri: string };
    const { contents } = await this.#client.readResource({ uri: resourceUri });
    const [resource] = contents;
    if (!resource || !("text" in resource)) throw new Error("There is no view.");
    expect(resource.mimeType).toBe("text/html;profile=mcp-app");
    return resource.text;
  }

  /** The agent draws a lab, and the chat shows the view that belongs to this tool. */
  async draw(
    lab: string,
    options: Partial<Pick<Chat, "context" | "capabilities">> & {
      readonly input?: Input;
      /** The program has forgotten the lab. */
      readonly gone?: boolean;
      /** What the chat app says instead of the result. */
      readonly instead?: "error" | "cancelled";
    } = {},
  ): Promise<Shown> {
    const page = this.#page;
    const told: { kind: string; data: unknown }[] = [];
    await page.exposeFunction("callTool", (name: string, input: Input) => {
      this.calls.push(input);
      if (this.isBroken) throw new Error("There is no connection.");
      return this.call(name, options.gone ? { ...input, lab: "lab-0000000000" } : input);
    });
    await page.exposeFunction("tell", (kind: string, data: unknown) => {
      told.push({ kind, data });
    });
    // Whatever is written on a canvas can be read again.
    await page.addInitScript(() => {
      const { fillText } = CanvasRenderingContext2D.prototype;
      window.written = new Set();
      CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
        window.written.add(text);
        fillText.call(this, text, ...place);
      };
    });
    await page.route("**/chat.html", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><title>Chat</title><style>body{margin:20px}iframe{width:100%;max-width:640px;height:150px;border:0}</style><iframe title="Live lab" sandbox="allow-scripts"></iframe><script type="module">${this.#script}</script>`,
      }),
    );
    await page.goto("chat.html");
    const input = { lab, ...options.input };
    const chat: Chat = {
      html: await this.#html(),
      capabilities: options.capabilities ?? { serverTools: {}, openLinks: {} },
      context: options.context ?? { theme: "light", locale: "en-US" },
      input,
      result:
        options.instead === undefined
          ? await this.call("draw_lab", input)
          : { isError: true, content: [{ type: "text", text: "Something was wrong." }] },
      isCancelled: options.instead === "cancelled",
    };
    await page.waitForFunction(() => "show" in window);
    await page.evaluate((all) => window.show(JSON.parse(all)), JSON.stringify(chat));
    return { lab, view: page.frameLocator("iframe"), told };
  }
}

export const test = base.extend<{ chat: ChatApp; options: string[] }, { script: string }>({
  options: [["--app", "https://lab.example/"], { option: true }],
  script: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright wants to see which fixtures are used.
    async ({}, use) => {
      const result = await build({
        configFile: false,
        logLevel: "error",
        build: {
          write: false,
          minify: false,
          rolldownOptions: { input: fileURLToPath(new URL("chat-page.ts", import.meta.url)) },
          modulePreload: { polyfill: false },
        },
      });
      const { output } = (Array.isArray(result) ? result[0] : result) as {
        output: { type: string; code?: string }[];
      };
      await use(String(output.find(({ type }) => type === "chunk")?.code));
    },
    { scope: "worker" },
  ],
  chat: async ({ page, script, options }, use) => {
    const client = new Client(
      { name: "test", version: "1" },
      { capabilities: VIEWS, versionNegotiation: { mode: "auto" } },
    );
    const args = [PROGRAM, ...options];
    await client.connect(new StdioClientTransport({ command: process.execPath, args }));
    await use(new ChatApp(client, page, script));
    await client.close();
  },
});
export { expect };

export const add = (id: string, type: string, props: Input = {}): Input => ({
  command: "addPart",
  id,
  type: `circuit.${type}`,
  props,
});
/** Wires such as "b1.plus - l1.a". */
export const wires = (...pairs: string[]): Input[] =>
  pairs.map((pair) => {
    const [from, to] = pair.split(" - ");
    return { command: "connect", from, to };
  });
