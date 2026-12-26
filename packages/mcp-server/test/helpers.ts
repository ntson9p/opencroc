import { standardParts } from "@lab/model";
import { expect } from "vitest";
import { engineLoader } from "../../engine-client/src/node.ts";
import { createTools, type Reply, type ToolOptions } from "../src/index.ts";

// biome-ignore lint/suspicious/noExplicitAny: tests look into replies of all kinds.
export type Data = any;
type Input = Record<string, unknown>;

/** The tools as an agent sees them, without the protocol around them. */
export function desk(options: Partial<ToolOptions> = {}) {
  const tools = createTools({ engines: engineLoader(), parts: standardParts, ...options });
  const call = (name: string, input: Input = {}, signal?: AbortSignal): Promise<Reply> =>
    tools.call(name, input, signal);
  /** The answer of a tool that must succeed. */
  const ask = async (name: string, input: Input = {}): Promise<Data> => {
    const reply = await call(name, input);
    expect(reply.isError, reply.text).toBe(false);
    return reply.data;
  };
  /** The message of a tool that must refuse. */
  const refused = async (name: string, input: Input = {}): Promise<string> => {
    const reply = await call(name, input);
    expect(reply.isError, reply.text).toBe(true);
    expect(reply.data).toBeUndefined();
    return reply.text;
  };
  /** A new lab with these commands. */
  const build = async (commands: Input[]): Promise<Data> => {
    const { lab } = await ask("create_lab");
    return { ...(await ask("edit_lab", { lab, commands })), lab };
  };
  return { tools, call, ask, refused, build };
}

export const add = (id: string, type: string, props: Input = {}): Input => ({
  command: "addPart",
  id,
  type: `circuit.${type}`,
  props,
});
export const wire = (from: string, to: string): Input => ({ command: "connect", from, to });
/** Wires around a loop: each text is the beginning of the next wire. */
export const wires = (...pairs: string[]): Input[] =>
  pairs.map((pair) => {
    const [from = "", to = ""] = pair.split(" - ");
    return wire(from, to);
  });

/** A battery and a resistor. */
export const LOOP = [
  add("b1", "battery", { voltage: 6 }),
  add("r1", "resistor", { resistance: 100 }),
  ...wires("b1.plus - r1.a", "r1.b - b1.minus"),
];

/** A capacitor that is charged with a time constant of 1 s. */
export const CHARGING = [
  add("b1", "battery", { voltage: 10, internalResistance: 0 }),
  add("r1", "resistor", { resistance: "10 kΩ" }),
  add("c1", "capacitor", { capacitance: "100 µF" }),
  ...wires("b1.plus - r1.a", "r1.b - c1.a", "c1.b - b1.minus"),
];
