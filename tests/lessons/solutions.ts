import type { Student } from "./student.ts";

/**
 * What makes a number in a text true: a quantity that is measured, a value, or something to
 * work out. With a share, such as `["lamp1.current", 0.05]`, the text says "about".
 */
export type Fact = Source | readonly [Source, number];
type Source = string | number | ((me: Student) => number);

type Work = (me: Student) => Promise<void>;

export interface Solution {
  /** What the step asks for. Only steps without a check can do without it. */
  readonly does?: Work;
  /** Nothing has to be done, except to press "Run". */
  readonly onlyRun?: boolean;
  /** Other right ways. */
  readonly also?: readonly Work[];
  /** What students might do instead. It must not count. */
  readonly wrong?: readonly Work[];
  /** Every number with a unit that is not a setting of the lab. */
  readonly says?: Readonly<Record<string, Fact>>;
  /** Problems that the app reports on the way, such as "broken lamp1". */
  readonly problems?: readonly string[];
}

/** In which light an LDR with 10 kΩ at 10 lx and 1 MΩ in the dark has this resistance. */
const lightFor = (resistance: number) => 10 * (10e3 * (1 / resistance - 1 / 1e6)) ** (1 / 0.7);

/** One way through each activity, and what is true on the way. */
export const SOLUTIONS: Readonly<Record<string, readonly Solution[]>> = {
  "light-a-lamp": [
    {
      does: (me) =>
        me.wire("battery1.plus switch1.a", "switch1.b lamp1.a", "lamp1.b battery1.minus"),
      also: [
        // The other way round
        (me) => me.wire("battery1.minus switch1.a", "switch1.b lamp1.a", "lamp1.b battery1.plus"),
        (me) => me.wire("battery1.plus switch1.b", "switch1.a lamp1.b", "lamp1.a battery1.minus"),
      ],
      wrong: [
        // Past the switch
        (me) => me.wire("battery1.plus lamp1.a", "lamp1.b battery1.minus"),
        (me) => me.wire("battery1.plus switch1.a", "switch1.b lamp1.a"),
        // A wire too many, which lets the current go past the lamp
        (me) =>
          me.wire(
            "battery1.plus switch1.a",
            "switch1.b lamp1.a",
            "lamp1.b battery1.minus",
            "lamp1.a lamp1.b",
          ),
      ],
    },
    {
      does: async (me) => {
        await me.run(0.5);
        await me.click("switch1");
        await me.run(1);
      },
      wrong: [(me) => me.run(1)],
    },
    {
      does: async (me) => {
        await me.click("switch1");
        await me.run(0.2);
      },
    },
    {
      does: async (me) => {
        await me.insert("lamp2", "lamp", "switch1.b lamp1.a");
        await me.click("switch1");
        await me.run(1);
      },
      wrong: [
        // Side by side
        async (me) => {
          await me.add("lamp2", "lamp", [50, -100]);
          await me.wire("lamp1.a lamp2.a", "lamp1.b lamp2.b");
          await me.click("switch1");
          await me.run(1);
        },
      ],
    },
    {
      does: async (me) => {
        await me.remove("lamp2");
        await me.run(0.5);
      },
      problems: ["incomplete battery1"],
    },
  ],
  "ohms-law": [
    {
      does: async (me) => {
        await me.set("dcSupply1", "voltage", 2);
        await me.run(0.2);
      },
    },
    {
      does: async (me) => {
        await me.record();
        for (const voltage of [4, 6, 8, 10]) {
          await me.set("dcSupply1", "voltage", voltage);
          await me.run(0.2);
          await me.record();
        }
      },
      wrong: [
        // The same row again and again
        async (me) => {
          await me.set("dcSupply1", "voltage", 10);
          await me.run(0.2);
          for (let row = 0; row < 5; row += 1) await me.record();
        },
        // Nothing written down
        async (me) => {
          await me.record();
          await me.set("dcSupply1", "voltage", 10);
          await me.run(0.2);
        },
      ],
      says: { "4 V": 4, "6 V": 6, "8 V": 8 },
    },
    {},
    {
      does: async (me) => {
        await me.set("resistor1", "resistance", 240);
        await me.set("dcSupply1", "voltage", 6);
        await me.run(0.2);
      },
      wrong: [
        async (me) => {
          await me.set("resistor1", "resistance", 60);
          await me.set("dcSupply1", "voltage", 6);
          await me.run(0.2);
        },
      ],
    },
    {
      does: async (me) => {
        await me.replace("resistor1", "lamp", "lamp1");
        const resistances: number[] = [];
        for (const voltage of [2, 4, 6, 8]) {
          await me.set("dcSupply1", "voltage", voltage);
          await me.run(5);
          resistances.push(me.read("voltmeter1.voltage") / me.read("ammeter1.current"));
        }
        const [first = 0, , , last = 0] = resistances;
        if (last < 1.5 * first) throw new Error(`${first} Ω became only ${last} Ω.`);
      },
      // The lamp withstands it
      says: { "8 V": "dcSupply1.voltage" },
    },
  ],
  "discharging-a-capacitor": [
    { does: (me) => me.run(6), onlyRun: true, wrong: [(me) => me.run(3)] },
    {
      says: {
        "37%": () => Math.exp(-1),
        "2.2 V": (me) => me.at("capacitor1.voltage", 1),
      },
    },
    { says: { "6 mC": () => 0.001 * 6, "1 A": () => 1, "1 C": () => 1 } },
    {
      does: async (me) => {
        await me.reset();
        await me.set("resistor1", "resistance", 2000);
        await me.run(2.2);
      },
      wrong: [
        // Without starting again
        async (me) => {
          await me.set("resistor1", "resistance", 2000);
          await me.run(0.5);
        },
      ],
      says: { "2.2 V": (me) => me.at("capacitor1.voltage", 2) },
    },
    { says: { "2 s": () => 2000 * 0.001 } },
  ],
  "two-lamps-two-switches": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(1);
      },
    },
    {
      does: async (me) => {
        await me.wire("battery1.plus switch2.a", "switch2.b lamp2.a", "lamp2.b battery1.minus");
        await me.click("switch2");
        await me.run(1);
      },
      also: [
        // Beginning at the wires that are there, and the lamp before the switch
        async (me) => {
          await me.wire("switch1.a lamp2.a", "lamp2.b switch2.a", "switch2.b lamp1.b");
          await me.click("switch2");
          await me.run(1);
        },
      ],
      wrong: [
        // Behind switch 1 and lamp 1, in one loop
        async (me) => {
          await me.unwire("lamp1.b battery1.minus");
          await me.wire("lamp1.b switch2.a", "switch2.b lamp2.a", "lamp2.b battery1.minus");
          await me.click("switch2");
          await me.run(1);
        },
        // Lamp 2 beside lamp 1, where switch 2 does nothing
        async (me) => {
          await me.wire("lamp1.a lamp2.a", "lamp2.b lamp1.b", "switch2.a switch2.b");
          await me.click("switch2");
          await me.run(1);
        },
        // Lamp 2 behind switch 1 as well
        async (me) => {
          await me.wire("switch1.b switch2.a", "switch2.b lamp2.a", "lamp2.b battery1.minus");
          await me.click("switch2");
          await me.run(1);
        },
        // Switch 2 left open
        async (me) => {
          await me.wire("battery1.plus switch2.a", "switch2.b lamp2.a", "lamp2.b battery1.minus");
          await me.run(1);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("switch1");
        await me.run(1);
      },
      wrong: [
        async (me) => {
          await me.click("switch2");
          await me.run(1);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("switch1");
        await me.do(
          ...["switch1.a", "switch2.a"].map((to) => ({
            command: "disconnect" as const,
            scene: "scene1",
            from: "battery1.plus",
            to,
          })),
        );
        await me.add("switch3", "switch");
        await me.wire("battery1.plus switch3.a", "switch3.b switch1.a", "switch3.b switch2.a");
        await me.click("switch3");
        await me.run(1);
        await me.click("switch3");
        await me.run(1);
      },
      also: [
        async (me) => {
          await me.click("switch1");
          await me.unwire("lamp1.b battery1.minus", "lamp2.b battery1.minus");
          await me.add("switch3", "switch");
          await me.wire("lamp1.b switch3.a", "lamp2.b switch3.a", "switch3.b battery1.minus");
          await me.run(1);
        },
        // First at a wrong place, and closed again
        async (me) => {
          await me.click("switch1");
          await me.insert("switch3", "switch", "battery1.plus switch1.a");
          await me.run(1);
          await me.click("switch3");
          await me.unwire("battery1.plus switch3.a", "battery1.plus switch2.a");
          await me.add("switch4", "switch");
          await me.wire("battery1.plus switch4.a", "switch4.b switch3.a", "switch4.b switch2.a");
          await me.run(1);
        },
        // One lies beside the circuit, and another one is used.
        async (me) => {
          await me.click("switch1");
          await me.add("switch3", "switch");
          await me.unwire("battery1.plus switch1.a", "battery1.plus switch2.a");
          await me.add("switch4", "switch");
          await me.wire("battery1.plus switch4.a", "switch4.b switch1.a", "switch4.b switch2.a");
          await me.run(1);
        },
      ],
      wrong: [
        // Only in the loop of lamp 1
        async (me) => {
          await me.click("switch1");
          await me.insert("switch3", "switch", "battery1.plus switch1.a");
          await me.run(1);
        },
        // One switch more for each lamp
        async (me) => {
          await me.click("switch1");
          await me.insert("switch3", "switch", "battery1.plus switch1.a");
          await me.insert("switch4", "switch", "battery1.plus switch2.a");
          await me.run(1);
        },
        // The switch lies there, and nothing leads to it yet.
        async (me) => {
          await me.click("switch1");
          await me.add("switch3", "switch");
          await me.unwire("battery1.plus switch1.a", "battery1.plus switch2.a");
          await me.run(1);
        },
      ],
      // While the wires are missing
      problems: ["incomplete battery1"],
    },
    {},
  ],
  "is-current-used-up": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(1);
      },
    },
    {
      does: async (me) => {
        await me.wire("ammeter3.b lamp2.a", "ammeter3.a lamp1.a", "lamp2.b lamp1.b");
        await me.run(1);
      },
      also: [
        // The ammeter the other way round shows a negative current. That is right as well.
        async (me) => {
          await me.wire("ammeter3.a lamp2.b", "ammeter3.b lamp1.b", "lamp2.a lamp1.a");
          await me.run(1);
        },
        async (me) => {
          await me.wire("ammeter3.b lamp2.b", "ammeter3.a lamp1.a", "lamp2.a lamp1.b");
          await me.run(1);
        },
      ],
      wrong: [
        // Into the same loop
        async (me) => {
          await me.unwire("lamp1.b ammeter2.a");
          await me.wire("lamp1.b ammeter3.a", "ammeter3.b lamp2.a", "lamp2.b ammeter2.a");
          await me.run(1);
        },
        // The ammeter alone beside lamp 1 is a short circuit.
        async (me) => {
          await me.wire("ammeter3.a lamp1.a", "ammeter3.b lamp1.b");
          await me.run(1);
        },
      ],
      says: { "200 mA": "ammeter2.current" },
    },
    {
      does: async (me) => {
        await me.add("lamp3", "lamp");
        await me.wire("lamp3.a lamp1.a", "lamp3.b lamp1.b");
        await me.run(1);
      },
      also: [
        // Beside everything, at the battery and the switch
        async (me) => {
          await me.add("lamp3", "lamp");
          await me.wire("lamp3.a ammeter3.a", "lamp3.b lamp2.b");
          await me.run(1);
        },
      ],
      wrong: [
        async (me) => {
          await me.insert("lamp3", "lamp", "lamp2.b lamp1.b");
          await me.run(1);
        },
      ],
      says: { "400 mA": "ammeter1.current", "200 mA": "ammeter3.current" },
    },
    { says: { "600 mA": "ammeter1.current", "200 mA": "ammeter3.current" } },
  ],
  "cells-in-a-row": [
    { does: (me) => me.run(1), says: { "1.5 V": "voltmeter1.voltage" } },
    {
      does: async (me) => {
        await me.insert("cell2", "cell", "cell1.minus lamp1.b", ["plus", "minus"]);
        await me.run(1);
      },
      wrong: [
        async (me) => {
          await me.insert("cell2", "cell", "cell1.minus lamp1.b", ["minus", "plus"]);
          await me.run(1);
        },
        // Side by side
        async (me) => {
          await me.add("cell2", "cell");
          await me.wire("cell2.plus cell1.plus", "cell2.minus cell1.minus");
          await me.run(1);
        },
      ],
      // Against each other
      says: { "0 V": () => 1.5 - 1.5 },
    },
    {
      does: async (me) => {
        await me.insert("cell3", "cell", "cell2.minus lamp1.b", ["plus", "minus"]);
        await me.run(1);
      },
      says: { "3 V": "voltmeter1.voltage" },
    },
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(1);
        await me.remove("cell2");
        await me.add("cell4", "cell");
        await me.wire("cell1.minus cell4.plus", "cell4.minus cell3.plus");
        await me.run(1);
      },
      also: [
        async (me) => {
          await me.click("switch1");
          await me.unwire("cell1.minus cell2.minus", "cell2.plus cell3.plus");
          await me.wire("cell1.minus cell2.plus", "cell2.minus cell3.plus");
          await me.run(1);
        },
      ],
      problems: ["incomplete cell1", "incomplete cell3", "incomplete cell4"],
    },
    { says: { "3 V": () => 2 * 1.5, "1.5 V": () => 2 * 1.5 - 1.5 } },
  ],
  "dim-a-lamp": [
    {
      does: async (me) => {
        await me.run(1);
        await me.set("variableResistor1", "position", 0.2);
        await me.run(1);
      },
    },
    {
      does: async (me) => {
        await me.set("variableResistor1", "position", 0);
        await me.run(1);
      },
    },
    {
      does: async (me) => {
        await me.set("variableResistor1", "position", 0.45);
        await me.run(1);
      },
      says: { "200 mA": "ammeter1.current", "100 mA": ["ammeter1.current", 0.05] },
    },
    {},
  ],
  "reverse-a-motor": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(2);
      },
    },
    {
      does: async (me) => {
        await me.unwire("battery1.plus switch1.a", "motor1.minus battery1.minus");
        await me.wire("battery1.minus switch1.a", "motor1.minus battery1.plus");
        await me.run(2);
      },
      wrong: [
        // Turning the motor on the bench changes nothing.
        async (me) => {
          await me.do({ command: "movePart", scene: "scene1", part: "motor1", rotation: 180 });
          await me.run(2);
        },
      ],
      problems: ["incomplete battery1"],
    },
    {
      does: async (me) => {
        await me.set("battery1", "voltage", 3);
        await me.run(2);
      },
    },
    {
      does: async (me) => {
        await me.run(1);
        await me.click("switchSpdt1", "switchSpdt2");
        await me.run(2);
      },
      wrong: [
        async (me) => {
          await me.run(1);
          await me.click("switchSpdt1");
          await me.run(2);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("switchSpdt1");
        await me.run(1);
        const speed = me.read("motor1.speed");
        if (Math.abs(speed) > 1) throw new Error(`The motor still turns: ${speed}`);
      },
    },
  ],
  "one-way-light": [
    { does: (me) => me.run(1) },
    {
      does: async (me) => {
        await me.unwire("ammeter1.b led1.cathode", "led1.anode battery1.minus");
        await me.wire("ammeter1.b led1.anode", "led1.cathode battery1.minus");
        await me.run(1);
      },
      also: [
        // The battery the other way round
        async (me) => {
          await me.unwire("battery1.plus resistor1.a", "led1.anode battery1.minus");
          await me.wire("battery1.minus resistor1.a", "led1.anode battery1.plus");
          await me.run(1);
        },
        // A new LED
        async (me) => {
          await me.remove("led1");
          await me.add("led2", "led");
          await me.wire("ammeter1.b led2.anode", "led2.cathode battery1.minus");
          await me.run(1);
        },
      ],
      wrong: [
        async (me) => {
          await me.do({ command: "movePart", scene: "scene1", part: "led1", rotation: 0 });
          await me.run(1);
        },
        // Past the LED
        async (me) => {
          await me.wire("led1.anode led1.cathode");
          await me.run(1);
        },
        async (me) => {
          await me.remove("led1");
          await me.wire("ammeter1.b battery1.minus");
          await me.run(1);
        },
      ],
      problems: ["incomplete battery1"],
    },
    {
      does: async (me) => {
        await me.set("resistor1", "resistance", 20);
        await me.run(1);
      },
      says: { "17 mA": "ammeter1.current" },
      problems: ["broken led1"],
    },
    {
      does: async (me) => {
        await me.reset();
        await me.set("resistor1", "resistance", 150);
        await me.run(1);
      },
      also: [
        async (me) => {
          await me.set("resistor1", "resistance", 220);
          await me.reset();
          await me.run(1);
        },
        // It shines with less current as well.
        ...[100, 600, 1000].map((resistance) => async (me: Student) => {
          await me.set("resistor1", "resistance", resistance);
          await me.reset();
          await me.run(1);
        }),
      ],
      wrong: [
        // Whole again, but only for a moment
        async (me) => {
          await me.reset();
          await me.run(1);
        },
        async (me) => {
          await me.set("resistor1", "resistance", 150);
          await me.run(1);
        },
        // Bright, but a little too small for this LED
        async (me) => {
          await me.set("resistor1", "resistance", 80);
          await me.reset();
          await me.run(5);
        },
        // Past the LED
        async (me) => {
          await me.set("resistor1", "resistance", 150);
          await me.wire("led1.anode led1.cathode");
          await me.reset();
          await me.run(1);
        },
        // Nobody can see this light.
        async (me) => {
          await me.set("resistor1", "resistance", 1e5);
          await me.reset();
          await me.run(1);
        },
      ],
      problems: ["broken led1"],
    },
    {},
  ],
  "light-on-the-stairs": [
    {
      does: (me) => me.wire("switchSpdt1.a switchSpdt2.a", "switchSpdt1.b switchSpdt2.b"),
      wrong: [
        (me) => me.wire("switchSpdt1.a switchSpdt2.a"),
        (me) => me.wire("switchSpdt1.common switchSpdt2.common"),
      ],
    },
    {
      does: async (me) => {
        await me.run(1);
        await me.click("switchSpdt1");
        await me.run(1);
      },
      wrong: [
        // Upstairs instead of downstairs
        async (me) => {
          await me.click("switchSpdt2");
          await me.run(1);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("switchSpdt2");
        await me.run(1);
      },
      wrong: [
        async (me) => {
          await me.click("switchSpdt1");
          await me.run(1);
        },
      ],
    },
    {},
    {
      does: async (me) => {
        await me.unwire("switchSpdt1.b switchSpdt2.b");
        await me.run(0.5);
      },
    },
  ],
  "three-curves": [
    { does: (me) => me.run(20), says: { "−6 V": () => -6, "20 s": () => 1 / 0.05 } },
    { does: (me) => me.run(20), says: { "20 s": () => 1 / 0.05 } },
    {
      does: async (me) => {
        // A line without a hump: whenever the voltage grows, the current grows too.
        const currents = me.line("ammeter1.current", 0, 4.9);
        const falls = currents.filter((value, i) => value < (currents[i - 1] ?? 0) - 1e-3);
        if (falls.length > 0) throw new Error(`The current falls ${falls.length} times.`);
      },
      says: { "2 V": () => 2 },
    },
    {
      does: (me) => me.run(20),
      says: {
        "2 V": () => 2,
        "6 V": () => 6,
        "18 Ω": () => 6 / 0.2 / 3 ** 0.45,
        "30 Ω": () => 6 / 0.2,
        "20 s": () => 1 / 0.05,
      },
    },
    {
      does: async (me) => {
        await me.replace("diode1", "led", "led1");
        await me.run(20);
      },
      wrong: [
        // Beside the diode, which takes nearly all of the current
        async (me) => {
          await me.add("led1", "led");
          await me.wire("led1.anode diode1.anode", "led1.cathode diode1.cathode");
          await me.run(20);
        },
      ],
      // At 10 mA, by the setting of the diode
      says: { "0.7 V": () => 0.7, "20 s": () => 1 / 0.05 },
    },
    {},
  ],
  "combined-resistance": [
    {
      does: (me) =>
        me.wire("ohmmeter1.a resistor1.a", "resistor1.b resistor2.a", "resistor2.b ohmmeter1.b"),
      also: [
        (me) =>
          me.wire("ohmmeter1.a resistor2.a", "resistor2.b resistor1.a", "resistor1.b ohmmeter1.b"),
      ],
      wrong: [(me) => me.wire("ohmmeter1.a resistor1.a", "resistor1.b ohmmeter1.b")],
    },
    {
      does: async (me) => {
        await me.unwire("resistor1.b resistor2.a");
        await me.wire("resistor1.a resistor2.a", "resistor1.b resistor2.b");
      },
      wrong: [
        // R3 has the same resistance.
        async (me) => {
          await me.unwire("ohmmeter1.a resistor1.a", "resistor2.b ohmmeter1.b");
          await me.wire("ohmmeter1.a resistor3.a", "resistor3.b ohmmeter1.b");
        },
        // The wire between R1 and R2 is still there.
        (me) => me.wire("resistor1.a resistor2.a", "resistor1.b resistor2.b"),
      ],
      says: { "250 Ω": "ohmmeter1.resistance" },
    },
    {
      does: (me) => me.wire("resistor3.a resistor1.a", "resistor3.b resistor1.b"),
      wrong: [
        // In series with the other two
        async (me) => {
          await me.unwire("resistor2.b ohmmeter1.b");
          await me.wire("resistor2.b resistor3.a", "resistor3.b ohmmeter1.b");
        },
      ],
      says: { "60 Ω": "ohmmeter1.resistance" },
    },
    {
      does: (me) =>
        me.wire(
          "resistor1.a resistor2.a",
          "resistor1.b resistor2.b",
          "resistor1.b resistor3.a",
          "ohmmeter1.a resistor1.a",
          "ohmmeter1.b resistor3.b",
        ),
      wrong: [
        (me) =>
          me.wire(
            "ohmmeter1.a resistor1.a",
            "resistor1.b resistor2.a",
            "resistor2.b resistor3.a",
            "resistor3.b ohmmeter1.b",
          ),
      ],
      says: { "50 Ω": () => 100 / 2, "150 Ω": () => 100 / 2 + 100 },
    },
    {
      does: async (me) => {
        await me.unwire("resistor1.a resistor2.a");
        await me.wire("resistor2.a ohmmeter1.b");
        await me.unwire("ohmmeter1.a resistor1.a", "ohmmeter1.b resistor3.b");
        await me.wire("ohmmeter1.a resistor1.a", "resistor1.a resistor3.b");
        // Now R1 lies beside R3, and R2 behind both. That is 150 Ω once more. Start again.
        await me.unwire(
          "resistor1.b resistor2.b",
          "resistor1.b resistor3.a",
          "resistor1.a resistor3.b",
        );
        await me.wire(
          "resistor1.b resistor2.b",
          "resistor3.a resistor1.a",
          "resistor3.b resistor2.a",
        );
      },
      says: { "67 Ω": () => (200 * 100) / 300 },
    },
    // Three equal resistors: 300 Ω, 150 Ω, 66.7 Ω and 33.3 Ω
    {},
  ],
  "share-a-voltage": [
    {
      does: (me) => me.set("resistor2", "resistance", 2000),
      wrong: [(me) => me.set("resistor1", "resistance", 500)],
      says: { "6 V": "voltmeter1.voltage" },
    },
    {
      does: (me) => me.set("resistor2", "resistance", 3000),
      also: [
        async (me) => {
          await me.set("resistor2", "resistance", 1500);
          await me.set("resistor1", "resistance", 500);
        },
      ],
      wrong: [(me) => me.set("battery1", "voltage", 13.5)],
      says: { "8 V": "voltmeter1.voltage", "9 V": () => 9 },
    },
    {
      does: (me) => me.set("potentiometer1", "position", 0.25),
      says: { "3 V": () => 3 },
    },
    {
      does: async (me) => {
        await me.wire("lamp1.a potentiometer1.wiper", "lamp1.b corner2.point");
        await me.run(1);
      },
      also: [
        async (me) => {
          await me.wire("lamp1.b voltmeter1.a", "lamp1.a voltmeter1.b");
          await me.run(1);
        },
      ],
      wrong: [
        // Straight to the battery: far too much
        async (me) => {
          await me.wire("lamp1.a corner1.point", "lamp1.b corner2.point");
          await me.run(1);
        },
      ],
      says: { "3 V": "voltmeter1.voltage" },
    },
    {},
  ],
  "light-in-the-dark": [
    {
      does: async (me) => {
        await me.run(0.5);
        await me.set("ldr1", "illuminance", 10);
        await me.run(0.5);
      },
    },
    {
      does: async (me) => {
        await me.wire("schmittInverter1.out resistor2.a");
        await me.set("ldr1", "illuminance", 5.55);
        await me.run(0.5);
        if (me.read("led1.current") > 1e-4) throw new Error("On at 5.55 lx.");
        await me.set("ldr1", "illuminance", 5.4);
        await me.run(0.5);
      },
      wrong: [
        // Not dark enough
        async (me) => {
          await me.wire("schmittInverter1.out resistor2.a");
          await me.set("ldr1", "illuminance", 7);
          await me.run(0.5);
        },
        // Dark, but not connected
        async (me) => {
          await me.set("ldr1", "illuminance", 5);
          await me.run(0.5);
        },
      ],
      says: {
        "2.5 V": "voltmeter1.voltage",
        "5 V": "dcSupply1.voltage",
        "2 V": () => 0.4 * 5,
      },
    },
    {
      does: async (me) => {
        for (const light of [10, 15, 17, 17.6]) {
          await me.set("ldr1", "illuminance", light);
          await me.run(0.2);
          if (me.read("led1.current") < 0.005) throw new Error(`Out at ${light} lx.`);
        }
        await me.set("ldr1", "illuminance", 17.8);
        await me.run(0.2);
        if (me.read("led1.current") > 1e-4) throw new Error("Still on at 17.8 lx.");
      },
      wrong: [
        async (me) => {
          await me.set("ldr1", "illuminance", 15);
          await me.run(0.5);
        },
      ],
    },
    {
      does: async (me) => {
        await me.set("ldr1", "illuminance", 20);
        await me.set("resistor1", "resistance", 3900);
        await me.run(0.5);
      },
      wrong: [
        async (me) => {
          await me.set("ldr1", "illuminance", 20);
          await me.set("resistor1", "resistance", 22000);
          await me.run(0.5);
        },
        // It still shines because it was darker before.
        ...[6000, 9000].map((resistance) => async (me: Student) => {
          await me.set("resistor1", "resistance", resistance);
          await me.set("ldr1", "illuminance", 4);
          await me.run(0.5);
          await me.set("ldr1", "illuminance", 20);
          await me.run(0.5);
        }),
        async (me) => {
          await me.set("ldr1", "illuminance", 5);
          await me.run(0.5);
        },
      ],
      says: {
        // Where R1 (10 kΩ) gets 2 V and 3 V of 5 V. In the dark, the LDR has 1 MΩ.
        "5.5 lx": [() => lightFor(15e3), 0.005],
        "17.7 lx": [() => lightFor(20e3 / 3), 0.005],
        "2 V": () => 0.4 * 5,
        "3 V": () => 0.6 * 5,
      },
    },
    {
      does: async (me) => {
        await me.set("ldr1", "illuminance", 200);
        await me.run(0.5);
        if (me.read("led1.current") > 1e-4) throw new Error("The LED shines in bright light.");
      },
    },
  ],
  "boil-water": [
    {
      does: async (me) => {
        await me.run(0.5);
        await me.click("switch1");
        await me.run(1);
      },
      says: { "20 °C": () => 20 },
    },
    {
      does: async (me) => {
        await me.reset();
        await me.run(168, 10);
      },
      wrong: [
        async (me) => {
          await me.reset();
          await me.run(100, 10);
        },
      ],
      says: {
        "4200 J": (me) => me.prop("kettle.heatCapacity"),
        "2000 W": ["kettle.power", 0.002],
        "100 °C": () => 100,
        "80 °C": () => 80,
      },
    },
    {
      says: {
        "336 kJ": "joulemeter1.energy",
        "168 s": () => (4200 * 80) / 2000,
        "0.336 MJ": "joulemeter1.energy",
        "3.6 MJ": () => 1000 * 3600,
        "1 kWh": () => 1000 * 3600,
      },
    },
    {
      does: async (me) => {
        await me.set("kettle", "heatCapacity", 2100);
        await me.reset();
        await me.run(84, 10);
      },
      wrong: [
        // The water is still hot from the run before.
        async (me) => {
          await me.set("kettle", "heatCapacity", 2100);
          await me.run(1);
        },
      ],
      says: { "100 °C": () => 100 },
    },
    { says: { "100 °C": () => 100 } },
  ],
  "why-fuses-blow": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(2);
      },
    },
    {
      does: async (me) => {
        await me.click("switch2");
        await me.run(5);
      },
      wrong: [
        // Only the radiator
        async (me) => {
          await me.click("switch1", "switch2");
          await me.run(5);
        },
      ],
      says: { "8.7 A": "kettle.current", "5.2 A": () => 230 / 44 },
      problems: ["broken fuse1"],
    },
    {
      does: async (me) => {
        await me.click("switch1");
        await me.run(0.5);
        await me.click("switch2");
        await me.run(0.5);
      },
      says: { "13.9 A": () => 230 / 26.45 + 230 / 44 },
      problems: ["broken fuse1"],
    },
    {
      does: async (me) => {
        await me.click("switch2");
        await me.set("fuse1", "ratedCurrent", 500);
        await me.reset();
        await me.run(0.5);
        await me.click("switch2");
        await me.run(1);
      },
      problems: ["broken fuse1", "broken cable"],
    },
    { problems: ["broken cable"] },
  ],
  "seat-belt-warning": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("a", "b");
        await me.run(0.3);
      },
      wrong: [
        async (me) => {
          await me.click("a");
          await me.run(0.3);
        },
      ],
    },
    {
      does: async (me) => {
        await me.add("not1", "not");
        await me.add("and1", "and");
        await me.wire(
          "belt.out not1.in1",
          "not1.out and1.in2",
          "seated.out and1.in1",
          "and1.out warning.in1",
        );
        await me.click("seated");
        await me.run(0.3);
      },
      wrong: [
        // Without the NOT gate
        async (me) => {
          await me.add("and1", "and");
          await me.wire("belt.out and1.in2", "seated.out and1.in1", "and1.out warning.in1");
          await me.click("seated");
          await me.run(0.3);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("belt");
        await me.run(0.3);
      },
    },
    {
      does: async (me) => {
        await me.click("seated");
        await me.run(0.3);
      },
    },
    {
      does: async (me) => {
        await me.click("belt");
        await me.run(0.3);
      },
      wrong: [
        // Looks only at the belt. The three cases before are right with that too.
        async (me) => {
          await me.unwire("and1.out warning.in1");
          await me.wire("not1.out warning.in1");
          await me.click("belt");
          await me.run(0.3);
        },
      ],
    },
    {
      does: async (me) => {
        await me.unwire("and1.out warning.in1");
        await me.add("and2", "and");
        await me.wire("engine.out and2.in1", "and1.out and2.in2", "and2.out warning.in1");
        await me.click("seated");
        await me.run(0.3);
      },
      also: [
        async (me) => {
          await me.set("and1", "inputs", "three");
          await me.wire("engine.out and1.in3");
          await me.click("seated");
          await me.run(0.3);
        },
      ],
      wrong: [
        // The engine is not in the circuit
        async (me) => {
          await me.click("seated");
          await me.run(0.3);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("engine");
        await me.run(0.3);
      },
    },
    {
      does: async (me) => {
        await me.click("belt");
        await me.run(0.3);
        if (me.read("warning.lit") > 0) throw new Error("It warns although the belt is fastened.");
        for (const input of ["seated", "belt"]) {
          await me.click(input);
          await me.run(0.3);
          if (me.read("warning.lit") > 0) throw new Error("It warns although nobody sits there.");
        }
      },
      wrong: [
        // Whoever looks only at the engine was right in both cases before.
        async (me) => {
          await me.unwire("and2.out warning.in1");
          await me.wire("engine.out warning.in1");
          await me.click("seated");
          await me.run(0.3);
        },
        // The engine instead of the person
        async (me) => {
          await me.unwire("seated.out and1.in1");
          await me.wire("engine.out and1.in1");
          await me.click("seated");
          await me.run(0.3);
        },
        // Only one of the two cases
        async (me) => {
          await me.click("belt");
          await me.run(0.3);
        },
      ],
    },
    {},
  ],
  "internal-resistance": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(0.5);
      },
    },
    {
      does: async (me) => {
        await me.record();
        for (const position of [0.3, 0.2, 0.15, 0.1]) {
          await me.set("variableResistor1", "position", position);
          await me.run(0.3);
          await me.record();
        }
      },
      wrong: [
        // Without recording
        async (me) => {
          await me.set("variableResistor1", "position", 0.1);
          await me.run(0.3);
        },
      ],
      says: { "2 Ω": () => 0.1 * 20 },
    },
    {},
    {
      does: async (me) => {
        for (const position of [0.05, 0.06]) {
          await me.set("variableResistor1", "position", position);
          await me.run(0.3);
          await me.record();
        }
      },
      also: [0.05, 0.07].map((position) => async (me) => {
        await me.set("variableResistor1", "position", position);
        await me.run(0.3);
      }),
      wrong: [
        async (me) => {
          await me.set("variableResistor1", "position", 0.04);
          await me.run(0.3);
        },
        async (me) => {
          await me.set("variableResistor1", "position", 0.09);
          await me.run(0.3);
        },
      ],
      says: {
        "2 Ω": () => 0.1 * 20,
        // The straight line through the recorded points
        "1.2 Ω": (me) => {
          const [first, last] = [me.row(0), me.row(4)];
          const fall = Number(first?.c2) - Number(last?.c2);
          return fall / (Number(last?.c1) - Number(first?.c1));
        },
      },
    },
    {
      says: {
        "4.2 W": "variableResistor1.power",
        "50%": () => 1.2 / (1.2 + 1.2),
        "10 Ω": () => 0.5 * 20,
      },
    },
  ],
  "kirchhoffs-laws": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(0.5);
      },
      wrong: [
        async (me) => {
          await me.click("switch2");
          await me.run(0.5);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("switch2");
        await me.run(0.5);
      },
      says: { "22.5 mA": "ammeter1.current" },
    },
    {
      says: {
        "30 mA": "ammeter1.current",
        "−10 mA": "ammeter2.current",
        "20 mA": "ammeter3.current",
        "270 mW": "battery1.power",
      },
    },
    {
      does: async (me) => {
        await me.set("battery2", "voltage", 6.75);
        await me.run(0.5);
        const rest = Math.abs(me.read("ammeter2.current"));
        if (rest > 1e-7) throw new Error(`A2 shows ${rest} A.`);
      },
      wrong: [
        async (me) => {
          await me.click("switch2");
          await me.run(0.5);
        },
      ],
      says: {
        "40 mW": () => 4 * 0.01,
        "90 mW": "resistor1.power",
        "20 mW": "resistor2.power",
        "120 mW": "resistor3.power",
      },
    },
    {
      says: {
        "6.75 V": "resistor3.voltage",
        // What the closed switch 1 (1 mΩ) takes away from battery 1
        "61 nA": () => (0.0225 * 0.001 * 0.75) / (200 + 75),
      },
    },
  ],
  "compare-voltages": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.set("potentiometer1", "position", 0.6);
        await me.run(0.3);
      },
      wrong: [
        async (me) => {
          await me.set("potentiometer1", "position", 0.59);
          await me.run(0.3);
        },
        // Without a cell there is no current either.
        async (me) => {
          await me.set("battery1", "voltage", 2.5);
          await me.run(0.3);
        },
        ...["potentiometer1.wiper galvanometer1.a", "galvanometer1.b corner5.point"].map(
          (wire) => async (me: Student) => {
            await me.unwire(wire);
            await me.run(0.3);
          },
        ),
      ],
    },
    {
      does: async (me) => {
        await me.run(0.3);
        await me.set("potentiometer1", "position", 0.44);
        await me.run(0.3);
      },
      wrong: [
        async (me) => {
          await me.set("potentiometer1", "position", 0.43);
          await me.run(0.3);
        },
      ],
      says: { "1.5 V": () => 1.5, "2.5 V": (me) => -me.read("potentiometer1.voltage") },
    },
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(0.3);
      },
    },
    {
      does: async (me) => {
        await me.set("voltmeter1", "internalResistance", 1e6);
        await me.run(0.3);
      },
      also: [
        // Shows 1.099 V as well
        async (me) => {
          await me.set("voltmeter1", "internalResistance", 4e5);
          await me.run(0.3);
        },
      ],
      wrong: [
        async (me) => {
          await me.set("voltmeter1", "internalResistance", 1e4);
          await me.run(0.3);
        },
        async (me) => {
          await me.set("voltmeter1", "internalResistance", 1e5);
          await me.run(0.3);
        },
        // A better cell does not answer the question.
        async (me) => {
          await me.set("cell1", "internalResistance", 0.01);
          await me.run(0.3);
        },
      ],
      says: {
        "0.73 V": "voltmeter1.voltage",
        "1.099 V": [() => (1.1 * 1e6) / (1e6 + 500), 0.0005],
        // Values to try
        "10 kΩ": () => 1e4,
        "100 kΩ": () => 1e5,
      },
    },
    {},
  ],
  "energy-in-a-capacitor": [
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("switch1");
        await me.run(10);
      },
      says: { "6 mC": () => 1e-3 * 6 },
    },
    {
      does: async (me) => {
        await me.set("resistor1", "resistance", 100);
        await me.reset();
        await me.run(2);
      },
      wrong: [
        // Nothing new: the capacitor is still full from the first run.
        async (me) => {
          await me.set("resistor1", "resistance", 100);
          await me.run(1);
        },
      ],
      says: { "36 mJ": "battery1.energy", "18 mJ": "capacitor1.energy" },
    },
    {},
    {
      does: async (me) => {
        await me.set("battery1", "voltage", 12);
        await me.reset();
        await me.run(2);
      },
      wrong: [
        async (me) => {
          await me.reset();
          await me.run(2);
        },
      ],
      says: {
        // The answers to choose from. The last one is right.
        "18 mJ": () => 0.018,
        "36 mJ": () => 0.036,
        "72 mJ": "capacitor1.energy",
      },
    },
    {},
  ],
  "peak-and-effective-values": [
    {
      does: (me) => me.run(0.03, 0.01),
      wrong: [(me) => me.run(1)],
    },
    {
      does: async (me) => {
        await me.set("dcSupply1", "voltage", 12);
        await me.run(3);
      },
      wrong: [
        async (me) => {
          await me.set("dcSupply1", "voltage", 17);
          await me.run(3);
        },
      ],
      says: {
        "17 V": (me) => Math.max(...me.line("acSupply1.voltage", 0, 0.03)),
        "20 ms": () => 1 / 50,
        "0 V": () => 0,
      },
    },
    {
      does: async (me) => {
        await me.run(0.03, 0.01);
        const power = me.line("resistor1.power");
        const [least, most] = [Math.min(...power), Math.max(...power)];
        if (least < 0 || least > 0.05 || Math.abs(most - 12) > 0.05) {
          throw new Error(`The power goes from ${least} W to ${most} W.`);
        }
      },
    },
    {
      does: async (me) => {
        await me.run(0.5);
        await me.set("signalGenerator1", "waveform", "square");
        await me.run(0.5);
      },
      wrong: [
        async (me) => {
          await me.set("signalGenerator1", "waveform", "triangle");
          await me.run(0.5);
        },
      ],
      says: {
        // As the graph before has shown
        "0 W": () => 0,
        "12 W": () => (12 * Math.SQRT2) ** 2 / 24,
        "6 W": () => 12 ** 2 / 24,
      },
    },
    { says: { "230 V": () => 230 } },
  ],
  "from-ac-to-dc": [
    { does: (me) => me.run(0.05, 0.01) },
    { does: (me) => me.run(0.05, 0.01) },
    {
      does: async (me) => {
        await me.wire("capacitor1.a resistor1.a", "capacitor1.b resistor1.b");
        await me.run(0.05, 0.01);
      },
      also: [
        async (me) => {
          await me.wire("capacitor1.b resistor1.a", "capacitor1.a resistor1.b");
          await me.run(0.05, 0.01);
        },
      ],
      wrong: [
        // In series with the load
        async (me) => {
          await me.unwire("top2.point resistor1.a");
          await me.wire("top2.point capacitor1.a", "capacitor1.b resistor1.a");
          await me.run(0.005, 0.01);
        },
        // Before the diodes
        async (me) => {
          await me.wire("capacitor1.a left.point", "capacitor1.b right.point");
          await me.run(0.05, 0.01);
        },
      ],
    },
    {
      does: async (me) => {
        await me.set("capacitor1", "capacitance", 2.2e-3);
        await me.run(0.05, 0.01);
      },
    },
    {
      does: async (me) => {
        const ripple = () => {
          const { time } = me.workbench.runner.state;
          const values = me.line("resistor1.voltage", time / 1e9 - 0.02);
          return Math.max(...values) - Math.min(...values);
        };
        const before = ripple();
        await me.set("resistor1", "resistance", 50);
        await me.run(0.05, 0.01);
        if (ripple() < 1.6 * before) throw new Error(`${before} V became ${ripple()} V.`);
      },
    },
  ],
  "adding-with-gates": [
    {
      does: async (me) => {
        await me.add("xor1", "xor");
        await me.add("and1", "and");
        await me.wire("a.out xor1.in1", "b.out xor1.in2", "xor1.out sum.in1");
        await me.wire("a.out and1.in1", "b.out and1.in2", "and1.out carry.in1");
        await me.click("a", "b");
        await me.run(0.3);
      },
      wrong: [
        // OR is no sum.
        async (me) => {
          await me.add("or1", "or");
          await me.add("and1", "and");
          await me.wire("a.out or1.in1", "b.out or1.in2", "or1.out sum.in1");
          await me.wire("a.out and1.in1", "b.out and1.in2", "and1.out carry.in1");
          await me.click("a", "b");
          await me.run(0.3);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("b");
        await me.run(0.3);
        await me.click("a", "b");
        await me.run(0.3);
      },
    },
    {
      does: async (me) => {
        await me.click("b");
        await me.run(0.3);
      },
      wrong: [
        // NAND is right in the three cases before.
        async (me) => {
          await me.replace("xor1", "nand", "nand1");
          await me.click("b");
          await me.run(0.3);
        },
      ],
    },
    {
      does: async (me) => {
        await me.add("xor2", "xor");
        await me.add("and2", "and");
        await me.add("or1", "or");
        await me.wire("xor1.out xor2.in1", "c.out xor2.in2", "xor2.out sum.in1");
        await me.wire("xor1.out and2.in1", "c.out and2.in2");
        await me.wire("and1.out or1.in1", "and2.out or1.in2", "or1.out carry.in1");
        await me.click("a", "b", "c");
        await me.run(0.3);
      },
      also: [
        // The two carries never come together, so XOR works as well.
        async (me) => {
          await me.add("xor2", "xor");
          await me.add("and2", "and");
          await me.add("xor3", "xor");
          await me.wire("xor1.out xor2.in1", "c.out xor2.in2", "xor2.out sum.in1");
          await me.wire("xor1.out and2.in1", "c.out and2.in2");
          await me.wire("and1.out xor3.in1", "and2.out xor3.in2", "xor3.out carry.in1");
          await me.click("a", "b", "c");
          await me.run(0.3);
        },
      ],
    },
    {
      does: async (me) => {
        await me.click("a");
        await me.run(0.3);
      },
    },
    {
      does: async (me) => {
        await me.click("b");
        await me.run(0.3);
      },
      wrong: [
        // C straight to the carry
        async (me) => {
          await me.unwire("or1.out carry.in1");
          await me.wire("c.out carry.in1");
          await me.click("b");
          await me.run(0.3);
        },
      ],
    },
    {
      does: async (me) => {
        await me.run(0.3);
        await me.click("a1", "a2", "b0", "b1", "b2");
        await me.run(0.3);
      },
    },
    {
      does: async (me) => {
        await me.click("a0", "a1", "a2", "a3", "b0", "b1", "b2", "b3");
        await me.run(0.3);
      },
    },
    {},
  ],
};
