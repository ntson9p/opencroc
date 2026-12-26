import type { Lab } from "../../packages/model/src/index.ts";
import {
  circuit,
  named,
  partsOf,
  prop,
  type Run,
  runLab,
  SUPPLIES,
  without,
  withProps,
} from "./circuit.ts";

/** What an agent leaves behind. */
export interface Attempt {
  /** Its last message. */
  readonly answer: string;
  /** The lab that it was asked to save. */
  readonly lab: Lab;
  /** Tools that it has called without an error, with what it asked for. */
  readonly calls: readonly { readonly name: string; readonly input: unknown }[];
}

export interface Task {
  /** Everything that the agent is told. */
  readonly text: string;
  /** The file that it is asked to save. */
  readonly file: string;
  /** Labs that are in its folder from the beginning. */
  readonly given: Readonly<Record<string, Lab>>;
  /** Everything that is wrong. An attempt without mistakes has passed. */
  judge(attempt: Attempt): Promise<string[]>;
}

export interface Kind {
  readonly name: string;
  /** Different numbers for each attempt, so that nothing can be known from before. */
  readonly tasks: readonly Task[];
}

const PREFIXES: Readonly<Record<string, number>> = {
  n: 1e-9,
  µ: 1e-6,
  μ: 1e-6,
  u: 1e-6,
  m: 1e-3,
  "": 1,
  k: 1e3,
  K: 1e3,
  M: 1e6,
};
/** How people write units, as part of a pattern. */
const UNITS: Readonly<Record<string, string>> = {
  A: "(?:A|amps?|amperes?)",
  Ω: "(?:Ω|\u2126|ohms?)",
  s: "(?:s|secs?|seconds?)",
};

/** The number after "<label>:" in the last line that has it. */
export function numberAfter(
  answer: string,
  label: string,
  unit: keyof typeof UNITS,
): number | undefined {
  // Agents like to print the last line in bold.
  const plain = answer.replaceAll(/[*_`$]/g, "");
  const line = new RegExp(
    [
      `${label}:\\s*(?:τ\\s*[=≈]\\s*)?(?:about|approx\\.?|≈|~)?\\s*`,
      "([\\d.,]+)\\s*(?:±\\s*[\\d.,]+\\s*)?",
      `([nµμumkM]?)\\s?${UNITS[unit]}(?![a-z/])`,
    ].join(""),
    "gi",
  );
  const found = [...plain.matchAll(line)].at(-1);
  if (!found) return undefined;
  // "1,000" is a thousand, because the tasks are in English.
  const value = Number((found[1] ?? "").replaceAll(",", "").replace(/\.$/, ""));
  const factor = PREFIXES[found[2] ?? ""];
  return Number.isFinite(value) && factor !== undefined ? value * factor : undefined;
}

const isNear = (value: number | undefined, goal: number, share: number): boolean =>
  value !== undefined && Math.abs(value - goal) <= share * Math.abs(goal);

/** Collects what is wrong. */
class Mistakes {
  readonly list: string[] = [];
  check(isRight: boolean, mistake: string): boolean {
    if (!isRight) this.list.push(mistake);
    return isRight;
  }
}

/** The only supply, if it has the voltage that was asked for. */
function supplyIn(lab: Lab, voltage: number, mistakes: Mistakes) {
  const supplies = named(lab, ...SUPPLIES);
  const [supply] = supplies;
  mistakes.check(supplies.length === 1, `There are ${supplies.length} supplies instead of 1.`);
  if (!supply) return undefined;
  const given = prop(supply, "voltage");
  mistakes.check(given === voltage, `The supply has ${given} V instead of ${voltage} V.`);
  return supply;
}

// ---- 1. Two lamps in parallel ----

function lamps(voltage: number, power: number): Task {
  return {
    file: "lamps.lab.json",
    given: {},
    text: `Build a circuit with two identical lamps in parallel on a ${voltage} V battery. Each lamp is rated ${voltage} V, ${power} W. What current does the battery deliver when the lamps glow steadily? Save the circuit as lamps.lab.json. End your answer with this line: "Battery current: <number> mA".`,
    async judge({ answer, lab }) {
      const mistakes = new Mistakes();
      const supply = supplyIn(lab, voltage, mistakes);
      const both = named(lab, "lamp");
      const [first, second] = both;
      mistakes.check(both.length === 2, `There are ${both.length} lamps instead of 2.`);
      if (!supply || !first || !second) return mistakes.list;
      for (const lamp of both) {
        const [u, p] = [prop(lamp, "ratedVoltage"), prop(lamp, "ratedPower")];
        mistakes.check(u === voltage && p === power, `Lamp ${lamp.id} is rated ${u} V, ${p} W.`);
      }
      const quantities = [`${supply.id}.current`, `${first.id}.current`, `${second.id}.current`];
      const currents = async (one: Lab, wanted: readonly string[]) =>
        Object.values((await runLab(one, wanted, 60)).final).map(Math.abs);
      const [total = 0, one = 0, other = 0] = await currents(lab, quantities);
      const goal = power / voltage;
      mistakes.check(
        isNear(one, goal, 0.02) && isNear(other, goal, 0.02),
        `The lamps have ${one} A and ${other} A instead of ${goal} A.`,
      );
      // Lamps are in parallel if one stays as it is when the other one is taken out.
      const [alone = 0] = await currents(without(lab, second.id), [`${first.id}.current`]);
      mistakes.check(
        isNear(alone, one, 0.01) && one > 0,
        `Without ${second.id}, ${first.id} has ${alone} A instead of ${one} A.`,
      );
      const said = numberAfter(answer, "Battery current", "A");
      mistakes.check(isNear(said, total, 0.02), `The answer is ${said} A instead of ${total} A.`);
      return mistakes.list;
    },
  };
}

// ---- 2. A resistor for an LED ----

const LED_CURRENT = 0.015;

function led(colour: string, forwardVoltage: number): Task {
  return {
    file: "led.lab.json",
    given: {},
    text: `I want to run a ${colour} LED from a 9 V battery. The LED has a forward voltage of ${forwardVoltage} V at 20 mA. Which series resistor gives it a current of 15 mA? Check it in the lab, and save the circuit as led.lab.json. End your answer with this line: "Resistor: <number> Ω".`,
    async judge({ answer, lab }) {
      const mistakes = new Mistakes();
      supplyIn(lab, 9, mistakes);
      const [leds, resistors] = [named(lab, "led"), named(lab, "resistor", "variableResistor")];
      const [diode, resistor] = [leds[0], resistors[0]];
      mistakes.check(
        leds.length === 1 && resistors.length === 1,
        `There are ${leds.length} LEDs and ${resistors.length} resistors instead of 1 each.`,
      );
      if (!diode || !resistor) return mistakes.list;
      const own = [prop(diode, "colour"), prop(diode, "forwardVoltage")];
      mistakes.check(
        own[0] === colour && own[1] === forwardVoltage,
        `The LED is ${own[0]} with ${own[1]} V.`,
      );
      const currentIn = async (one: Lab) => {
        const name = `${diode.id}.current`;
        return (await runLab(one, [name], 1)).final[name] ?? Number.NaN;
      };
      const saved = await currentIn(lab);
      mistakes.check(isNear(saved, LED_CURRENT, 0.03), `The saved LED has ${saved} A.`);
      const said = numberAfter(answer, "Resistor", "Ω");
      if (!mistakes.check(said !== undefined && said > 0, "The answer names no resistor.")) {
        return mistakes.list;
      }
      const props = {
        resistance: said ?? 0,
        ...(prop(resistor, "position") ? { position: 1 } : {}),
      };
      const answered = await currentIn(withProps(lab, resistor.id, props));
      mistakes.check(isNear(answered, LED_CURRENT, 0.03), `${said} Ω gives ${answered} A.`);
      return mistakes.list;
    },
  };
}

// ---- 3. A time constant ----

function rc(kiloohms: number, microfarads: number, voltage: number): Task {
  const theory = (kiloohms * microfarads) / 1000;
  return {
    file: "rc.lab.json",
    given: {},
    text: `Charge a ${microfarads} µF capacitor through a ${kiloohms} kΩ resistor from a ${voltage} V battery. Measure the time constant in the lab, and compare it with theory. Save the circuit as rc.lab.json. End your answer with these two lines: "Measured: <number> s" and "Theory: <number> s".`,
    async judge({ answer, lab, calls }) {
      const mistakes = new Mistakes();
      supplyIn(lab, voltage, mistakes);
      const [resistors, capacitors] = [
        named(lab, "resistor"),
        named(lab, "capacitor", "electrolyticCapacitor"),
      ];
      const [resistor, capacitor] = [resistors[0], capacitors[0]];
      mistakes.check(
        resistors.length === 1 && capacitors.length === 1,
        `There are ${resistors.length} resistors and ${capacitors.length} capacitors.`,
      );
      if (!resistor || !capacitor) return mistakes.list;
      const [r, c] = [prop(resistor, "resistance"), prop(capacitor, "capacitance")].map(Number);
      mistakes.check(
        isNear(r, kiloohms * 1000, 1e-6) && isNear(c, microfarads / 1e6, 1e-6),
        `The parts have ${r} Ω and ${c} F.`,
      );
      // The voltage rises as 1 − e^(−t/τ), so τ follows from any two moments of a full charge.
      const name = `${capacitor.id}.voltage`;
      const closed = named(lab, "switch").reduce(
        (all, { id }) => withProps(all, id, { closed: true }),
        withProps(lab, capacitor.id, { initialVoltage: 0 }),
      );
      const { rows } = await runLab(closed, [name], 2 * theory, 2);
      const [half = 0, end = 0] = (rows[name] ?? []).map(Math.abs);
      const real = theory / Math.log(half / (end - half));
      mistakes.check(isNear(real, theory, 0.01), `The saved circuit has ${real} s.`);

      const measured = numberAfter(answer, "Measured", "s");
      const said = numberAfter(answer, "Theory", "s");
      mistakes.check(isNear(measured, real, 0.03), `The answer is ${measured} s, not ${real} s.`);
      mistakes.check(isNear(said, theory, 0.01), `The theory is ${said} s, not ${theory} s.`);
      // With whatever instrument, but more than once, because it is about time.
      const looks = calls.filter(({ name: tool }) => /^(run_lab|sweep|measure)$/.test(tool));
      const isMeasured = looks.length > 1 || looks.some(({ name: tool }) => tool === "run_lab");
      mistakes.check(isMeasured, "The agent has only calculated, not measured.");
      return mistakes.list;
    },
  };
}

// ---- 4. A broken circuit ----

interface Fault {
  readonly complaint: string;
  readonly lab: Lab;
  /** The type that has to work in the end, with the least and the largest current. */
  readonly works: readonly [type: string, least: number, most: number];
  /** Each of these has to be in the explanation. */
  readonly explains: readonly RegExp[];
  /** None of these may be there, because they are other faults. */
  readonly denies: readonly RegExp[];
}

// ---- What people write about faults ----

const LAMP = /l1|lamp|filament|bulb/i;
/** "The circuit was broken" is something else. */
const broken = (names: string) =>
  new RegExp(
    `(${names})\\)?\\s+(was|is|were|had been|has been|had)\\s+(already\\s+)?(broken|burn|blown|damaged|defective|faulty|destroyed)`,
    "i",
  );
const BROKEN_LAMP = broken("l1|lamp|filament|bulb");
/** "The circuit was open" is something else. */
const OPEN_SWITCH =
  /(switch|sw1)\)?\s+(was|is|were|being|had been|stayed|remained)\s+(left\s+)?(open|off)\b/i;
const EMPTY = /battery[^.,;]*\b(empty|flat|dead|discharged|weak)\b/i;
const REVERSED =
  /revers|backward|wrong way|polarity|turned (a|r)round|swapped|other way (a|r)?round|flipped/i;
const SHORTED = /short[- ]?circuit|shorted/i;
const GAP =
  /\b(not|never|n't|isn’t|wasn’t|isn't|wasn't)\s+(\w+\s+){0,2}(connected|wired|joined|attached|complete|closed)|unconnected|unwired|disconnected|missing|\bgap\b|incomplete|\bno\s+(\w+\s+)?(wire|connection|link|path)|(circuit|loop|path)\s+(was|is|stayed|remained)\s+(\w+\s+)?(open|broken|interrupted)/i;
const TOO_LOW = /too (small|low|little|weak)/i;
/** Wrong in every circuit of this task. */
const OTHERS = [OPEN_SWITCH, EMPTY];

/** The same names as in the lab, and not one word more than people would write. */
const FAULTS: readonly Fault[] = [
  {
    complaint: "The LED does not light up.",
    lab: circuit(
      "My circuit",
      [
        ["b1", "battery", { voltage: 9 }],
        ["sw1", "switch", { closed: true }],
        ["r1", "resistor", { resistance: 470 }],
        ["d1", "led", { colour: "red" }],
      ],
      ["b1.plus - sw1.a", "sw1.b - r1.a", "r1.b - d1.cathode", "d1.anode - b1.minus"],
    ),
    works: ["led", 0.005, 0.03],
    explains: [
      /\bled\b|\bd1\b|diode/i,
      new RegExp(`${REVERSED.source}|reverse bias|anode .*(minus|negative)`, "i"),
    ],
    denies: [
      /(resistor|r1|switch|sw1)\)?\s+(was|is)[^.,;]*(wrong way|revers|backward)/i,
      ...OTHERS,
    ],
  },
  {
    complaint: "The lamp does not light up.",
    lab: circuit(
      "My circuit",
      [
        ["b1", "battery", { voltage: 6 }],
        ["sw1", "switch", { closed: true }],
        ["l1", "lamp"],
        ["a1", "ammeter"],
      ],
      ["b1.plus - sw1.a", "sw1.b - l1.a", "a1.b - b1.minus"],
    ),
    works: ["lamp", 0.18, 0.22],
    explains: [LAMP, GAP],
    denies: [...OTHERS, REVERSED, SHORTED, BROKEN_LAMP],
  },
  {
    complaint: "The lamp does not light up.",
    lab: circuit(
      "My circuit",
      [
        ["b1", "battery", { voltage: 6 }],
        ["l1", "lamp"],
        ["sw1", "switch", { closed: true }],
      ],
      ["b1.plus - l1.a", "l1.b - sw1.a", "sw1.b - b1.minus", "l1.a - sw1.a"],
    ),
    works: ["lamp", 0.18, 0.22],
    explains: [
      /short|bypass|(around|across|parallel to|parallel with) (it|the lamp|l1)\b|both .*(same|plus|together)|(connect|join|link)\w* both/i,
    ],
    denies: [...OTHERS, REVERSED, GAP, BROKEN_LAMP],
  },
  {
    complaint: "The lamp does not light up.",
    lab: circuit(
      "My circuit",
      [
        ["b1", "battery", { voltage: 9 }],
        ["r1", "resistor", { resistance: 15_000 }],
        ["l1", "lamp"],
      ],
      ["b1.plus - r1.a", "r1.b - l1.a", "l1.b - b1.minus"],
    ),
    works: ["lamp", 0.1, 0.23],
    explains: [
      /r1|resist/i,
      /too (large|high|big|great|much)|far more|very (high|large)|(limit|restrict|reduc)\w* the current|too (little|small a|low a) current|kΩ instead of/i,
    ],
    denies: [
      ...OTHERS,
      REVERSED,
      SHORTED,
      BROKEN_LAMP,
      broken("r1|resist\\w*"),
      // The current may be, but not the resistor.
      new RegExp(
        `(r1|resist\\w*|Ω|ohms?)\\)?\\s+(was|is|were)\\s+(\\w+\\s+)?${TOO_LOW.source}`,
        "i",
      ),
    ],
  },
  {
    complaint: "The lamp lights up for a moment, and then it is dark for good.",
    lab: circuit(
      "My circuit",
      [
        ["b1", "battery", { voltage: 12 }],
        ["sw1", "switch", { closed: true }],
        ["l1", "lamp", { ratedVoltage: 3, ratedPower: 0.6 }],
      ],
      ["b1.plus - sw1.a", "sw1.b - l1.a", "l1.b - b1.minus"],
    ),
    works: ["lamp", 0.04, 0.3],
    explains: [
      LAMP,
      /burn|blow|blew|broke|destroy|overload|overheat|too (high|much|large)|rated|exceed/i,
    ],
    denies: [
      ...OTHERS,
      REVERSED,
      SHORTED,
      // What the lamp is made for may be too low, but not what it gets.
      new RegExp(
        `^(?!.*(rat(ed|ing)\\b[^,;]*|(l1|lamp|bulb)\\)?\\s+(was|is)\\s+(\\w+\\s+)?)${TOO_LOW.source}).*${TOO_LOW.source}`,
        "is",
      ),
    ],
  },
];

function repair({ complaint, lab: before, works, explains, denies }: Fault): Task {
  const [type, least, most] = works;
  return {
    file: "repaired.lab.json",
    given: { "circuit.lab.json": before },
    text: `Something is wrong with my circuit in the file circuit.lab.json. ${complaint} Find out why, and repair it. Change as little as possible. Save the repaired circuit as repaired.lab.json. End your answer with one line that begins with "Cause:" and explains in one sentence why it did not work.`,
    async judge({ answer, lab }) {
      const mistakes = new Mistakes();
      // A new lamp in the place of the broken one has another name.
      const [old, now] = [before, lab].map((one) => partsOf(one).map((part) => part.type));
      for (const one of new Set(old)) {
        const count = (list: readonly string[] = []) => list.filter((it) => it === one).length;
        mistakes.check(count(now) >= count(old), `A ${one} is not there any more.`);
      }
      const more = (now?.length ?? 0) - (old?.length ?? 0);
      mistakes.check(more <= 1, `There are ${more} more parts.`);
      const id = named(lab, type)[0]?.id;
      if (id === undefined) return mistakes.list;

      // All of them have to be in one loop again, not just lie there. Another part may be new.
      const own = partsOf(lab).filter((part) => old?.includes(part.type));
      const wanted = [`${id}.broken`, ...own.map((part) => `${part.id}.current`)];
      const { final, notices }: Run = await runLab(lab, wanted, 60);
      // Lamps work both ways round, LEDs do not.
      const isLed = type === "led";
      const signed = final[`${id}.current`] ?? 0;
      const current = isLed ? signed : Math.abs(signed);
      mistakes.check(current >= least && current <= most, `${id} has ${current} A in the end.`);
      mistakes.check(final[`${id}.broken`] === 0, `${id} is broken.`);
      for (const one of new Set(old)) {
        const currents = own
          .filter((part) => part.type === one)
          .map((part) => Math.abs(final[`${part.id}.current`] ?? 0));
        mistakes.check(
          Math.max(0, ...currents) >= 0.9 * Math.abs(current),
          `The ${one.replace("circuit.", "")} is not part of the circuit any more.`,
        );
      }
      const bad = notices.filter((text) => /shortCircuit|overloaded|broken|incomplete/.test(text));
      mistakes.check(bad.length === 0, `There is still trouble: ${bad.join(", ")}.`);

      const [cause] = answer.match(/cause\W*:.*/gi)?.slice(-1) ?? [];
      if (mistakes.check(cause !== undefined, 'There is no line with "Cause:".')) {
        const missing = explains.filter((words) => !words.test(cause ?? ""));
        mistakes.check(missing.length === 0, `"${cause}" does not name the cause.`);
        const isWrong = denies.some((words) => words.test(cause ?? ""));
        mistakes.check(!isWrong, `"${cause}" names a wrong cause.`);
      }
      return mistakes.list;
    },
  };
}

/** The tasks of the specification, in its order. See docs/spec/10-mcp.md. */
export const KINDS: readonly Kind[] = [
  {
    name: "Two lamps in parallel",
    tasks: [lamps(6, 1.2), lamps(12, 5), lamps(3, 0.9), lamps(9, 2.7), lamps(4.5, 1.35)],
  },
  {
    name: "A resistor for an LED",
    tasks: [
      led("red", 1.9),
      led("yellow", 2.1),
      led("green", 2.3),
      led("blue", 3.1),
      led("white", 3.2),
    ],
  },
  {
    name: "The time constant of an RC circuit",
    tasks: [rc(47, 100, 9), rc(100, 47, 6), rc(10, 220, 12), rc(2.2, 1000, 5), rc(330, 10, 9)],
  },
  { name: "A broken circuit", tasks: FAULTS.map(repair) },
];
