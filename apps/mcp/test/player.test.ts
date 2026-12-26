import { setImmediate } from "node:timers/promises";
import { engineLoader } from "@lab/engine-client/node";
import { createTools } from "@lab/mcp-server";
import { type Command, standardParts } from "@lab/model";
import { describe, expect, test } from "vitest";
import { Player, type PlayInput, type PlayReply } from "../view/player.ts";

type Input = Record<string, unknown>;
const add = (id: string, type: string, props: Input = {}) => ({
  command: "addPart",
  id,
  type: `circuit.${type}`,
  props,
});
const wire = (from: string, to: string) => ({ command: "connect", from, to });

/** 6 V, a switch, and a resistor of 100 Ω: 60 mA if it is closed. */
const SWITCHED = [
  add("b1", "battery", { voltage: 6 }),
  add("sw", "switch"),
  add("r1", "resistor", { resistance: 100 }),
  wire("b1.plus", "sw.a"),
  wire("sw.b", "r1.a"),
  wire("r1.b", "b1.minus"),
];
const set = (part: string, name: string, value: number | boolean): Command => ({
  command: "setProp",
  scene: "s1",
  part,
  name,
  value,
});

/** A player with the real tools behind it, in a world where time only goes on if told to. */
async function scene(commands: readonly Input[], delay = 0) {
  const tools = createTools({ engines: engineLoader(), parts: standardParts });
  const ask = async (name: string, input: Input = {}) => {
    const { isError, text, data } = await tools.call(name, input);
    if (isError) throw new Error(text);
    // biome-ignore lint/suspicious/noExplicitAny: replies of all kinds.
    return data as any;
  };
  const { lab } = await ask("create_lab");
  await ask("edit_lab", { lab, commands });

  let now = 0;
  const world = { delay, alarms: [] as { at: number; ring: () => void }[] };
  const calls: PlayInput[] = [];
  let busy = 0;
  /** Lets everything happen that does not need time in this world. */
  const settle = async () => {
    do await setImmediate();
    while (busy > 0);
    await setImmediate();
  };
  const player = new Player({
    parts: standardParts,
    clock: () => now,
    changed: () => {},
    async call(input) {
      calls.push(input);
      busy += 1;
      const reply = (await ask("play_lab", { lab, ...input }).finally(() => {
        busy -= 1;
      })) as PlayReply;
      const { delay } = world;
      if (delay > 0) {
        await new Promise<void>((ring) => world.alarms.push({ at: now + delay, ring }));
      }
      return reply;
    },
  });
  /** Real time goes on, picture by picture. Gives what was shown. */
  const pass = async (milliseconds: number) => {
    const seen: { time: number; current: number }[] = [];
    const end = now + milliseconds;
    while (now < end) {
      now = Math.min(now + 20, end);
      for (const alarm of world.alarms.filter(({ at }) => at <= now)) {
        world.alarms.splice(world.alarms.indexOf(alarm), 1);
        alarm.ring();
      }
      await settle();
      player.tick();
      await settle();
      seen.push({ time: player.time / 1e9, current: value("r1.current") });
    }
    return seen;
  };
  const value = (name: string): number => {
    const { names, values } = player.numbers;
    return values[names.indexOf(name)] ?? Number.NaN;
  };
  const measured = async () => {
    const { time, quantities } = await ask("measure", { lab, quantities: ["r1.current"] });
    return { time, current: quantities["r1.current"].value };
  };
  player.start();
  await pass(3 * delay + 20);
  return { player, pass, value, ask, lab, calls, world, measured };
}

describe("the player of the live view", () => {
  test("shows the present moment first", async () => {
    const { player, value } = await scene(SWITCHED);
    expect(player.running).toBe(false);
    expect(player.scene?.parts).toHaveLength(3);
    expect(value("b1.voltage")).toBeCloseTo(6, 6);
  });

  test("time goes on as fast as real time", async () => {
    const { player, pass } = await scene(SWITCHED, 60);
    player.play();
    // The first piece has to be calculated.
    await pass(100);
    const begin = player.time;
    await pass(3000);
    expect((player.time - begin) / 1e9).toBeCloseTo(3, 1);
    expect(player.achieved).toBeCloseTo(1, 2);
  });

  test("asks ahead, but not more than needed", async () => {
    const { player, pass, calls } = await scene(SWITCHED, 60);
    calls.length = 0;
    player.play();
    await pass(4000);
    expect(calls.length).toBeGreaterThanOrEqual(4);
    expect(calls.length).toBeLessThanOrEqual(6);
  });

  test("plays slowly if the answers come late, and never jumps", async () => {
    const { player, pass } = await scene(SWITCHED, 1500);
    player.play();
    const seen = await pass(8000);
    const steps = seen.slice(1).map(({ time }, i) => time - (seen[i]?.time ?? 0));
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...steps)).toBeLessThanOrEqual(0.0201);
    expect(player.time / 1e9).toBeLessThan(6);
    expect(player.time / 1e9).toBeGreaterThan(3);
  });

  test("stops exactly where the user has stopped it", async () => {
    const { player, pass, measured } = await scene(SWITCHED, 60);
    player.play();
    await pass(730);
    const shown = player.time;
    const paused = player.pause();
    await pass(200);
    await paused;
    expect(player.time).toBe(shown);
    expect((await measured()).time).toBeCloseTo(shown / 1e9, 9);
  });

  test("a switch acts once, a moment later, without a jump", async () => {
    const { player, pass, measured } = await scene(SWITCHED, 60);
    player.play();
    await pass(500);
    const before = player.time / 1e9;
    player.change([set("sw", "closed", true)]);
    // The lever moves at once.
    expect(player.scene?.parts[1]?.props.closed).toBe(true);
    const seen = await pass(1000);
    const steps = seen.slice(1).map(({ time }, i) => time - (seen[i]?.time ?? 0));
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    const closed = seen.find(({ current }) => current > 0.05);
    expect(closed?.time).toBeGreaterThan(before);
    expect(closed?.time).toBeLessThan(before + 0.2);
    // From then on it stays so.
    expect(seen.slice(-40).every(({ current }) => Math.abs(current - 0.06) < 1e-3)).toBe(true);
    const paused = player.pause();
    await pass(200);
    await paused;
    expect((await measured()).current).toBeCloseTo(0.06, 4);
  });

  test("two quick clicks open the switch again", async () => {
    const { player, pass, measured } = await scene(SWITCHED, 60);
    player.change([set("sw", "closed", true)]);
    player.change([set("sw", "closed", false)]);
    await pass(400);
    expect(player.scene?.parts[1]?.props.closed).toBe(false);
    expect((await measured()).current).toBe(0);
  });

  test("a short tap on a button is never lost", async () => {
    const { player, pass } = await scene(SWITCHED, 60);
    player.play();
    await pass(400);
    player.change([set("sw", "closed", true)]);
    player.change([set("sw", "closed", false)]);
    const seen = await pass(600);
    expect(seen.some(({ current }) => current > 0.05)).toBe(true);
    expect(seen.at(-1)?.current).toBeCloseTo(0, 6);
  });

  test("a moving slider only sends its newest value", async () => {
    const { player, pass, calls } = await scene(SWITCHED, 100);
    calls.length = 0;
    for (let value = 101; value <= 150; value += 1) {
      player.change([set("r1", "resistance", value)], true);
    }
    await pass(500);
    const sent = calls.flatMap(({ commands = [] }) => commands);
    expect(sent.length).toBeLessThanOrEqual(2);
    expect(sent.at(-1)).toMatchObject({ value: 150 });
    expect(player.scene?.parts[2]?.props.resistance).toBe(150);
  });

  test("goes back to 0 and stays there", async () => {
    const { player, pass, measured } = await scene(SWITCHED, 60);
    player.play();
    await pass(1000);
    player.restart();
    await pass(300);
    expect(player.time).toBe(0);
    expect(player.running).toBe(false);
    expect((await measured()).time).toBe(0);
  });

  test("follows the agent if it has used the clock", async () => {
    const { player, pass, ask, lab } = await scene(SWITCHED, 60);
    player.play();
    await pass(500);
    await ask("run_lab", { lab, seconds: 10, quantities: ["r1.current"] });
    await pass(1500);
    expect(player.time / 1e9).toBeGreaterThan(10);
  });

  test("shows no zeros while it learns what the agent has changed", async () => {
    const { player, pass, ask, lab } = await scene(SWITCHED, 60);
    player.change([set("sw", "closed", true)]);
    await pass(300);
    player.play();
    await pass(500);
    await ask("edit_lab", {
      lab,
      commands: [{ command: "setProp", part: "r1", name: "resistance", value: 50 }],
    });
    const seen = await pass(2000);
    expect(Math.min(...seen.map(({ current }) => current))).toBeGreaterThan(0.05);
    expect(seen.at(-1)?.current).toBeCloseTo(0.12, 3);
    expect(player.running).toBe(true);
  });

  test("knows what to measure after the agent has added parts", async () => {
    const { player, pass, ask, lab, value } = await scene(SWITCHED, 60);
    await ask("edit_lab", { lab, commands: [add("b2", "battery", { voltage: 9 })] });
    player.refresh();
    await pass(300);
    expect(player.scene?.parts).toHaveLength(4);
    expect(value("b2.voltage")).toBeCloseTo(9, 6);
  });

  test("ends quietly if the program does not answer any more", async () => {
    const { player, pass, ask, lab } = await scene(SWITCHED);
    // Fifty newer labs push this one out.
    for (let i = 0; i < 50; i += 1) await ask("create_lab");
    await expect(ask("measure", { lab, quantities: ["r1.current"] })).rejects.toThrow();
    player.play();
    await pass(100);
    expect(player.lost).toBe(true);
    expect(player.running).toBe(false);
  });

  test("a circuit that contradicts itself does not run, until it is changed", async () => {
    const { player, pass } = await scene([
      add("b1", "battery", { voltage: 6, internalResistance: 0 }),
      add("b2", "battery", { voltage: 9, internalResistance: 0 }),
      wire("b1.plus", "b2.plus"),
      wire("b1.minus", "b2.minus"),
    ]);
    expect(player.problem?.code).toBe("circuit.conflict");
    player.play();
    expect(player.running).toBe(false);
    player.change([set("b2", "internalResistance", 1)]);
    await pass(100);
    expect(player.problem?.code).toBeUndefined();
  });
});
