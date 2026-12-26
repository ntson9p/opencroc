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
  const world = {
    delay,
    alarms: [] as { at: number; ring: () => void }[],
    /** So many calls fail before the program knows of them. */
    failures: 0,
    /** So many calls are carried out, but then something happens to the answer. */
    lost: 0,
    /** Whether the chat app says that something has failed. */
    tells: true,
  };
  const calls: PlayInput[] = [];
  let busy = 0;
  /** Lets everything happen that does not need time in this world. */
  const settle = async () => {
    do await setImmediate();
    while (busy > 0);
    await setImmediate();
  };
  const players: Player[] = [];
  /** One more view of the same lab. */
  const view = () => {
    const one = new Player({
      ...{ parts: standardParts, changed: () => {}, call },
      clock: () => now,
      wait: (time) => new Promise((ring) => world.alarms.push({ at: now + time, ring })),
    });
    players.push(one);
    return one;
  };
  async function call(input: PlayInput): Promise<PlayReply> {
    calls.push(input);
    const fail = (): Promise<PlayReply> => {
      if (world.tells) throw new Error("The chat app is busy.");
      return new Promise(() => {});
    };
    if (world.failures > 0) {
      world.failures -= 1;
      return fail();
    }
    busy += 1;
    const reply = (await ask("play_lab", { lab, ...input }).finally(() => {
      busy -= 1;
    })) as PlayReply;
    if (world.lost > 0) {
      world.lost -= 1;
      return fail();
    }
    const { delay } = world;
    if (delay > 0) {
      await new Promise<void>((ring) => world.alarms.push({ at: now + delay, ring }));
    }
    return reply;
  }
  const player = view();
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
      for (const one of players) one.tick();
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
  return { player, view, pass, value, ask, lab, calls, world, measured };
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
    expect(player.gone).toBe(true);
    expect(player.running).toBe(false);
  });

  test("a call without an answer is not the end", async () => {
    const { player, pass, world, value } = await scene(SWITCHED);
    player.play();
    await pass(300);
    world.failures = 1;
    await pass(3000);
    expect(player.silent).toBe(false);
    expect(player.running).toBe(true);
    expect(player.time / 1e9).toBeGreaterThan(2.5);

    // Now for longer.
    world.failures = 1000;
    await pass(3000);
    expect(player.silent).toBe(true);
    expect(player.running).toBe(false);
    const { time } = player;
    player.change([set("sw", "closed", true)]);
    await pass(100);
    expect(player.silent).toBe(true);

    world.failures = 0;
    player.refresh();
    await pass(100);
    expect(player.silent).toBe(false);
    expect(player.time).toBe(time);
    // What the user has done is not forgotten.
    expect(value("r1.current")).toBeCloseTo(0.06, 4);
  });

  /** The lab runs, then something is lost, and the user sees all of what follows. */
  const LOST = [
    ["the question fails", { failures: 1 }],
    ["the question gets lost", { failures: 1, tells: false }],
    ["the answer fails", { lost: 1 }],
    ["the answer gets lost", { lost: 1, tells: false }],
  ] as const;

  test.each(LOST)("nothing jumps if %s", async (_, trouble) => {
    const { player, pass, world, measured } = await scene(SWITCHED, 60);
    player.play();
    const seen = await pass(300);
    Object.assign(world, trouble);
    seen.push(...(await pass(20_000)));
    expect([player.silent, player.running]).toEqual([false, true]);
    const steps = seen.slice(1).map(({ time }, i) => time - (seen[i]?.time ?? 0));
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...steps)).toBeLessThanOrEqual(0.0201);
    // It has waited for the answer, but not longer.
    const waited = "tells" in trouble ? 15 : 0;
    expect(player.time / 1e9).toBeGreaterThan(20.2 - waited - 0.2);
    await Promise.all([player.pause(), pass(300)]);
    expect((await measured()).time).toBeCloseTo(player.time / 1e9, 9);
  });

  test.each(LOST)("a switch acts at its moment if %s", async (_, trouble) => {
    const { player, pass, world, measured, calls } = await scene(SWITCHED, 60);
    player.play();
    await pass(500);
    const before = player.time / 1e9;
    Object.assign(world, trouble);
    player.change([set("sw", "closed", true)]);
    const seen = await pass(20_000);
    const steps = seen.slice(1).map(({ time }, i) => time - (seen[i]?.time ?? 0));
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...steps)).toBeLessThanOrEqual(0.0201);
    const sent = calls.filter(({ commands }) => commands);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ ...sent[0], again: true });
    // It acts exactly when the view has said. There, the picture waits for the answer.
    const moment = (sent[0]?.now ?? 0) / 1e9;
    expect(moment - before).toBeLessThan(0.1);
    for (const { time, current } of seen.filter((one) => one.time !== moment)) {
      expect(current, `${time} s`).toBeCloseTo(time < moment ? 0 : 0.06, 4);
    }
    await Promise.all([player.pause(), pass(300)]);
    expect((await measured()).time).toBeCloseTo(player.time / 1e9, 9);
  });

  test("a change that was never answered does not undo what the agent has done since", async () => {
    const { player, pass, world, ask, lab } = await scene(SWITCHED);
    const change = async () => {
      player.change([set("r1", "resistance", 200)]);
      await pass(100);
      expect(player.silent).toBe(true);
      expect(player.scene?.parts[2]?.props.resistance).toBe(200);
    };
    const again = async () => {
      world.failures = 0;
      world.lost = 0;
      player.refresh();
      await pass(100);
      expect(player.silent).toBe(false);
      return player.scene?.parts[2]?.props.resistance;
    };
    world.failures = 2;
    await change();
    const commands = [{ command: "setProp", part: "r1", name: "resistance", value: 300 }];
    await ask("edit_lab", { lab, commands });
    expect(await again()).toBe(300);
    // But if there is nothing newer, it counts, whether the program knows it or not.
    world.failures = 2;
    await change();
    expect(await again()).toBe(200);
    await ask("edit_lab", { lab, commands });
    player.refresh();
    await pass(100);
    world.lost = 2;
    await change();
    expect(await again()).toBe(200);
    // What is done afterwards is new.
    world.failures = 2;
    await change();
    await ask("edit_lab", { lab, commands });
    world.failures = 0;
    player.change([set("r1", "resistance", 250)]);
    await pass(100);
    expect(player.scene?.parts[2]?.props.resistance).toBe(250);
  });

  test("nothing is asked before the chat app has told which lab it is", async () => {
    const { view, pass, calls } = await scene(SWITCHED);
    const other = view();
    calls.length = 0;
    other.refresh();
    await pass(100);
    expect(calls).toHaveLength(0);
    other.start();
    await pass(100);
    expect(other.scene?.parts).toHaveLength(3);
  });

  test("using a part that the agent has removed only shows the new scene", async () => {
    const { player, pass, ask, lab } = await scene(SWITCHED);
    await ask("edit_lab", { lab, commands: [{ command: "removePart", part: "sw" }] });
    player.change([set("sw", "closed", true)]);
    await pass(200);
    expect(player.gone || player.silent).toBe(false);
    expect(player.scene?.parts.map(({ id }) => id)).toEqual(["b1", "r1"]);
    player.play();
    await pass(500);
    expect(player.running).toBe(true);
  });

  test("an older view never sets the clock back", async () => {
    const { player: old, view, pass, measured } = await scene(SWITCHED, 60);
    old.play();
    await pass(1000);
    await Promise.all([old.pause(), pass(300)]);
    const newer = view();
    newer.start();
    await pass(300);
    expect(newer.time).toBe(old.time);
    newer.play();
    await pass(3000);
    await Promise.all([newer.pause(), pass(300)]);
    const { time } = newer;
    // Somebody moves the pointer over the older one, and then uses it.
    old.refresh();
    await pass(300);
    expect(old.time).toBe(time);
    expect((await measured()).time).toBeCloseTo(time / 1e9, 9);
    old.play();
    await pass(500);
    expect(old.time).toBeGreaterThan(time);
  });

  test("only one view at a time lets the clock run", async () => {
    const { player: first, view, pass, measured } = await scene(SWITCHED, 60);
    const second = view();
    second.start();
    await pass(300);
    first.play();
    await pass(1000);
    second.play();
    await pass(3000);
    expect([first.running, second.running]).toEqual([false, true]);
    await Promise.all([second.pause(), pass(300)]);
    // The first piece of the first view was calculated for up to 1.6 s ahead.
    expect((await measured()).time).toBeLessThan(1 + 1.7 + 3.1);
    expect(second.time / 1e9).toBeCloseTo((await measured()).time, 9);
  });

  test("time never goes back by a part of a nanosecond", async () => {
    const { player, pass } = await scene(SWITCHED, 7);
    for (let i = 0; i < 8; i += 1) {
      player.play();
      await pass(133 + 7.3 * i);
      const shown = player.time;
      expect(Number.isInteger(shown)).toBe(true);
      await Promise.all([player.pause(), pass(40)]);
      expect(player.time).toBe(shown);
    }
  });

  test("the time for the first piece does not make it slow", async () => {
    const { player, pass } = await scene(SWITCHED, 400);
    player.play();
    const speeds: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      await pass(50);
      speeds.push(player.achieved);
    }
    expect(Math.min(...speeds)).toBeGreaterThan(0.95);
  });

  test("tells what is wrong when it happens, neither sooner nor much later", async () => {
    const { player, pass } = await scene([
      add("b1", "battery", { voltage: 12 }),
      add("sw", "switch"),
      add("r1", "resistor", { resistance: 10, maxPower: 10 }),
      wire("b1.plus", "sw.a"),
      wire("sw.b", "r1.a"),
      wire("r1.b", "b1.minus"),
    ]);
    player.play();
    await pass(300);
    player.change([set("sw", "closed", true)]);
    let [broken, told] = [0, 0];
    for (let i = 0; i < 100 && told === 0; i += 1) {
      await pass(20);
      const { names, values } = player.numbers;
      if (broken === 0 && values[names.indexOf("r1.broken")] === 1) broken = player.time;
      if (player.notices.some(({ code }) => code === "circuit.broken")) told = player.time;
    }
    expect(broken).toBeGreaterThan(0);
    expect(told).toBeGreaterThanOrEqual(broken - 45e6);
    expect(told - broken).toBeLessThan(150e6);
  });

  test("what would have happened without a change is forgotten", async () => {
    const { player, pass } = await scene([
      add("b1", "battery", { voltage: 12 }),
      add("sw", "switch", { closed: true }),
      // Breaks after about half a second.
      add("r1", "resistor", { resistance: 10, maxPower: 6 }),
      wire("b1.plus", "sw.a"),
      wire("sw.b", "r1.a"),
      wire("r1.b", "b1.minus"),
    ]);
    player.play();
    await pass(200);
    player.change([set("sw", "closed", false)]);
    const codes = new Set<string>();
    for (let i = 0; i < 100; i += 1) {
      await pass(20);
      for (const { code } of player.notices) codes.add(code);
    }
    expect([...codes]).not.toContain("circuit.broken");
  });

  test("knows when the program has heard everything", async () => {
    const { player, pass } = await scene(SWITCHED, 100);
    expect(player.settled).toBe(true);
    player.restart();
    expect(player.settled).toBe(false);
    await pass(50);
    expect(player.settled).toBe(false);
    await pass(200);
    expect(player.settled).toBe(true);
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
