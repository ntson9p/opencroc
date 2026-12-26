import type { PartDefinition } from "@lab/model";

/** What a positive value means. The tests compare this with the engine. */
export type Sign =
  | { readonly kind: "current"; readonly point: string; readonly way: "into" | "out of" }
  /** Without a second point, the voltage is measured against 0 V. */
  | { readonly kind: "voltage"; readonly from: string; readonly to?: string };

const into = (point: string): Sign => ({ kind: "current", point, way: "into" });
const outOf = (point: string): Sign => ({ kind: "current", point, way: "out of" });
const between = (from: string, to?: string): Sign => ({
  kind: "voltage",
  from,
  ...(to === undefined ? {} : { to }),
});

const SCOPE = { channel1: between("channel1", "gnd"), channel2: between("channel2", "gnd") };
const NPN = {
  current: into("collector"),
  voltage: between("collector", "emitter"),
  baseCurrent: into("base"),
};
const AMPLIFIER = {
  inputDifference: between("inPlus", "inMinus"),
  outputVoltage: between("out"),
};
const COIL = { coilCurrent: into("coilA"), coilVoltage: between("coilA", "coilB") };

/** See "Conventions" and the notes on each group in docs/spec/04a-circuit-models.md. */
const SPECIAL: Readonly<Record<string, Readonly<Record<string, Sign>>>> = {
  "circuit.npn": NPN,
  "circuit.darlington": NPN,
  "circuit.pnp": {
    current: outOf("collector"),
    voltage: between("emitter", "collector"),
    baseCurrent: outOf("base"),
  },
  "circuit.nmos": {
    current: into("drain"),
    voltage: between("drain", "source"),
    gateVoltage: between("gate", "source"),
  },
  "circuit.pmos": {
    current: outOf("drain"),
    voltage: between("source", "drain"),
    gateVoltage: between("source", "gate"),
  },
  "circuit.bridgeRectifier": { current: outOf("plus"), voltage: between("plus", "minus") },
  "circuit.voltageRegulator": { current: outOf("output"), voltage: between("output", "gnd") },
  "circuit.rail": { current: outOf("out"), voltage: between("out") },
  "circuit.transformer": {
    primaryCurrent: into("primaryA"),
    primaryVoltage: between("primaryA", "primaryB"),
    secondaryCurrent: into("secondaryA"),
    secondaryVoltage: between("secondaryA", "secondaryB"),
  },
  "circuit.relaySpdt": COIL,
  "circuit.relayDpdt": COIL,
  "circuit.opAmp": AMPLIFIER,
  "circuit.opAmpIdeal": AMPLIFIER,
  "circuit.comparator": AMPLIFIER,
  "circuit.oscilloscope": SCOPE,
};

/** Direction and polarity of what a part measures. */
export function signsOf({
  type,
  group,
  ports,
  quantities,
}: PartDefinition): Readonly<Record<string, Sign>> {
  const special = SPECIAL[type];
  if (special) return special;
  const [first, second] = Object.keys(ports);
  if (first === undefined) return {};
  const isSupply = group === "supplies" && first === "plus";
  return {
    ...(Object.hasOwn(quantities, "current")
      ? { current: isSupply ? outOf(first) : into(first) }
      : {}),
    ...(Object.hasOwn(quantities, "voltage") && second !== undefined
      ? { voltage: between(first, second) }
      : {}),
  };
}

/** Yes/no quantities, apart from outputs of logic parts. */
const YES_NO = new Set(["broken", "closed", "attracted", "pulled", "tripped", "lit", "overRange"]);

/** The same for an agent, in as few words as possible. */
export function signsText(definition: PartDefinition): string {
  const { type, group, ports, quantities } = definition;
  const names = Object.keys(ports);
  const [first, second] = names;
  if (first === undefined) return "";
  const signs = Object.entries(signsOf(definition)).map(([name, sign]) => {
    if (sign.kind === "voltage") return `${name}: ${sign.from} minus ${sign.to ?? "0 V"}.`;
    const through = names.length === 2 && name === "current" && sign.way === "into";
    return through
      ? `${name}: from ${first} to ${second} through the part.`
      : `${name}: ${sign.way} ${sign.point}.`;
  });
  const known = Object.keys(quantities);
  if (type === "circuit.wattmeter" || type === "circuit.joulemeter") {
    signs.push("power: current from in to out, times the voltage plus minus minus.");
  } else if (group === "supplies" && known.includes("power")) {
    signs.push("power: delivered to the circuit. All are positive in normal use.");
  }
  if (known.some((name) => YES_NO.has(name))) signs.push("Yes/no quantities: 1 is yes, 0 is no.");
  if (group === "logic" || group === "blocks" || known.includes("out")) {
    signs.push("Outputs: 1 is high, 0 is low.");
  }
  signs.push(
    `Every point also has a potential and a current into the part: ${first}Potential, ${first}Current.`,
  );
  return signs.join(" ");
}
