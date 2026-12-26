import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatLab, type Lab, openLab } from "../../packages/model/src/index.ts";
import { type Attempt, KINDS, type Task } from "./tasks.ts";

/**
 * Lets AI agents solve the tasks and judges them. See README.md.
 *
 * It starts Claude Code, because that can be started without any tools of its own.
 */

const PROGRAM = fileURLToPath(new URL("../../apps/mcp/dist/server.js", import.meta.url));
const RESULTS = fileURLToPath(new URL("../../test-results/agents", import.meta.url));
/** An agent that needs more than this has lost its way. */
const MINUTES = 10;

const { values: options } = parseArgs({
  options: {
    /** The task, from 1 to 4. All of them if missing. */
    task: { type: "string", multiple: true },
    attempts: { type: "string", default: "10" },
    /** How many at the same time. */
    parallel: { type: "string", default: "4" },
    model: { type: "string" },
  },
});

interface Result {
  readonly task: number;
  readonly attempt: number;
  readonly mistakes: readonly string[];
  readonly calls: number;
  readonly errors: number;
  readonly cost: number;
  readonly seconds: number;
}

// Only what is needed from the messages that Claude Code prints, one per line.
interface Block {
  readonly type: string;
  readonly id?: string;
  readonly name?: string;
  readonly input?: unknown;
  readonly tool_use_id?: string;
  readonly is_error?: boolean;
}
interface Line {
  readonly type: string;
  readonly subtype?: string;
  readonly tools?: readonly string[];
  readonly message?: { readonly content?: readonly Block[] | string };
  readonly result?: string;
  readonly total_cost_usd?: number;
}

const OURS = "mcp__lab__";

/** One conversation. The agent has our tools and nothing else. */
async function converse(task: Task, folder: string, record: string) {
  const servers = { lab: { command: process.execPath, args: [PROGRAM, "--folder", folder] } };
  const child = spawn(
    "claude",
    [
      "--print",
      task.text,
      ...(options.model === undefined ? [] : ["--model", options.model]),
      // Without this, the agent would be told that it is a programmer, and where it is.
      ...["--system-prompt", "You are a helpful assistant."],
      ...["--tools", ""],
      ...["--allowedTools", `${OURS}*`],
      ...["--mcp-config", JSON.stringify({ mcpServers: servers })],
      "--strict-mcp-config",
      ...["--setting-sources", ""],
      "--no-session-persistence",
      ...["--output-format", "stream-json", "--verbose"],
    ],
    // An empty folder, so that no instructions for programmers are read.
    { cwd: await mkdtemp(join(tmpdir(), "agent-")), stdio: ["ignore", "pipe", "inherit"] },
  );
  const alarm = setTimeout(() => child.kill(), MINUTES * 60_000);
  const file = createWriteStream(record);
  const used = new Map<string, { name: string; input: unknown }>();
  const failed = new Set<string>();
  let [answer, cost] = ["", 0];
  for await (const text of createInterface({ input: child.stdout })) {
    file.write(`${text}\n`);
    const line = JSON.parse(text) as Line;
    if (line.type === "system" && line.subtype === "init") {
      const others = (line.tools ?? []).filter((name) => !name.startsWith(OURS));
      if (others.length > 0) throw new Error(`The agent has other tools: ${others.join(", ")}.`);
    }
    const content = line.message?.content;
    for (const block of typeof content === "object" ? content : []) {
      if (block.type === "tool_use" && block.id && block.name) {
        used.set(block.id, { name: block.name.replace(OURS, ""), input: block.input });
      }
      if (block.type === "tool_result" && block.is_error && block.tool_use_id) {
        failed.add(block.tool_use_id);
      }
    }
    if (line.type === "result") {
      answer = line.result ?? "";
      cost = line.total_cost_usd ?? 0;
    }
  }
  clearTimeout(alarm);
  file.end();
  const calls = [...used].filter(([id]) => !failed.has(id)).map(([, call]) => call);
  return { answer, calls, all: used.size, errors: failed.size, cost };
}

async function judged(
  task: Task,
  folder: string,
  done: Omit<Attempt, "lab">,
): Promise<readonly string[]> {
  let lab: Lab;
  try {
    ({ lab } = openLab(await readFile(join(folder, task.file))));
  } catch (error) {
    return [`${task.file} cannot be opened: ${error instanceof Error ? error.message : error}`];
  }
  return task.judge({ ...done, lab });
}

async function attempt(kind: number, number: number, results: string): Promise<Result> {
  const tasks = KINDS[kind - 1]?.tasks ?? [];
  const task = tasks[(number - 1) % tasks.length];
  if (!task) throw new Error(`There is no task ${kind}.`);
  const name = `${kind}-${String(number).padStart(2, "0")}`;
  const folder = join(results, name);
  await mkdir(folder);
  for (const [file, lab] of Object.entries(task.given)) {
    await writeFile(join(folder, file), formatLab(lab));
  }
  const start = performance.now();
  const record = join(results, `${name}.jsonl`);
  const { answer, calls, all, errors, cost } = await converse(task, folder, record);
  const seconds = (performance.now() - start) / 1000;
  const mistakes = await judged(task, folder, { answer, calls });
  await writeFile(join(folder, "judgement.json"), JSON.stringify({ answer, mistakes }, null, 2));
  return { task: kind, attempt: number, mistakes, calls: all, errors, cost, seconds };
}

const print = (text: string) => process.stdout.write(`${text}\n`);

const kinds = (options.task ?? KINDS.map((_, i) => String(i + 1))).map(Number);
const count = Number(options.attempts);
const results = join(RESULTS, new Date().toISOString().replaceAll(/[:.]/g, "-"));
await mkdir(results, { recursive: true });

const waiting = kinds.flatMap((kind) =>
  Array.from({ length: count }, (_, i) => ({ kind, number: i + 1 })),
);
const done: Result[] = [];
await Promise.all(
  Array.from({ length: Number(options.parallel) }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const result = await attempt(next.kind, next.number, results);
      done.push(result);
      const { mistakes, calls, errors, seconds, cost } = result;
      const about = `${calls} calls, ${errors} refused, ${seconds.toFixed(0)} s, $${cost.toFixed(3)}`;
      print(
        `${next.kind}-${next.number} ${mistakes.length === 0 ? "passed" : "FAILED"} (${about})`,
      );
      for (const mistake of mistakes) print(`    ${mistake}`);
    }
  }),
);

const mean = (list: readonly number[]) =>
  (list.reduce((sum, x) => sum + x, 0) / list.length).toFixed(1);
print("\n| Task | Passed | Calls | Refused calls | Seconds |\n|---|---|---|---|---|");
for (const kind of kinds) {
  const own = done.filter(({ task }) => task === kind);
  const passed = own.filter(({ mistakes }) => mistakes.length === 0).length;
  const numbers = [own.map((r) => r.calls), own.map((r) => r.errors), own.map((r) => r.seconds)];
  print(
    `| ${KINDS[kind - 1]?.name} | ${passed} of ${own.length} | ${numbers.map(mean).join(" | ")} |`,
  );
}
print(`\nConversations: ${results}`);
print(`Cost: $${done.reduce((sum, { cost }) => sum + cost, 0).toFixed(2)}`);
process.exitCode = done.every(({ mistakes }) => mistakes.length === 0) ? 0 : 1;
