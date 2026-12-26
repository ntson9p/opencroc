import { standardParts } from "@lab/model";
import { describe, expect, test } from "vitest";
import { type Data, desk } from "./helpers.ts";

const { ask, refused } = desk();
const typesOf = ({ parts }: Data): string[] => parts.map(({ type }: Data) => type);

describe("find_parts", () => {
  test("finds parts by name, by other words and by symbol, best match first", async () => {
    expect(typesOf(await ask("find_parts", { text: "lamp" }))[0]).toBe("circuit.lamp");
    expect(typesOf(await ask("find_parts", { text: "light bulb" }))).toContain("circuit.lamp");
    expect(typesOf(await ask("find_parts", { text: "LED" }))[0]).toBe("circuit.led");
  });

  test("searches in Vietnamese at the same time, with or without accents", async () => {
    expect(typesOf(await ask("find_parts", { text: "điện trở" }))).toContain("circuit.resistor");
    expect(typesOf(await ask("find_parts", { text: "dien tro" }))).toContain("circuit.resistor");
  });

  test("tells how to connect and what to measure", async () => {
    const { parts } = await ask("find_parts", { text: "battery" });
    expect(parts[0]).toMatchObject({
      type: "circuit.battery",
      name: "Battery",
      points: ["plus", "minus"],
    });
    expect(parts[0].measures).toEqual(
      expect.arrayContaining(["voltage", "current", "power", "energy"]),
    );
  });

  test("names are in the wanted language", async () => {
    const { parts } = await ask("find_parts", { text: "resistor", language: "vi" });
    expect(parts[0].name).toBe("Điện trở");
  });

  test("without a text, it lists every type once and briefly", async () => {
    const all = await ask("find_parts");
    const known = standardParts.all.filter(({ group }) => group).map(({ type }) => type);
    expect(typesOf(all).sort()).toEqual(known.sort());
    expect(Object.keys(all.parts[0]).sort()).toEqual(["group", "name", "type"]);
    expect(JSON.stringify(all).length).toBeLessThan(12_000);
  });

  test("a level includes the easier ones", async () => {
    const levels = async (level: string) =>
      typesOf(await ask("find_parts", { level })).map((type) => standardParts.find(type)?.level);
    expect(new Set(await levels("starter"))).toEqual(new Set(["starter"]));
    expect(new Set(await levels("standard"))).toEqual(new Set(["starter", "standard"]));
  });

  test("nothing found is no error, but says how to go on", async () => {
    const { parts, notes } = await ask("find_parts", { text: "flux capacitor xyz" });
    expect(parts).toEqual([]);
    expect(notes.join()).toMatch(/without "text"/);
  });

  test("a subject that does not exist yet says which ones do", async () => {
    expect(await refused("find_parts", { subject: "chemistry" })).toMatch(/circuit/);
    expect(typesOf(await ask("find_parts", { subject: "circuit" })).length).toBeGreaterThan(70);
  });
});

describe("describe_part", () => {
  test("gives everything that is needed to use a part", async () => {
    const { parts } = await ask("describe_part", { type: "circuit.resistor" });
    const [resistor] = parts;
    expect(resistor).toMatchObject({ type: "circuit.resistor", name: "Resistor", symbol: "R" });
    expect(resistor.points.map(({ name }: Data) => name)).toEqual(["a", "b"]);
    const resistance = resistor.settings.find(({ name }: Data) => name === "resistance");
    expect(resistance).toMatchObject({ unit: "Ω", min: 0.001, max: 1e12, default: 100 });
    expect(resistor.measures).toContainEqual(
      expect.objectContaining({ name: "current", unit: "A" }),
    );
  });

  test("choices are listed", async () => {
    const { parts } = await ask("describe_part", { type: "circuit.led" });
    const colour = parts[0].settings.find(({ name }: Data) => name === "colour");
    expect(colour.choices).toEqual(["red", "orange", "yellow", "green", "blue", "white"]);
  });

  test("says in which direction values count as positive", async () => {
    const { parts } = await ask("describe_part", {
      type: ["circuit.battery", "circuit.resistor", "circuit.npn", "circuit.pnp"],
    });
    const [battery, resistor, npn, pnp] = parts.map(({ signs }: Data) => signs);
    expect(battery).toMatch(/out of .*plus/);
    expect(resistor).toMatch(/from .*a.* to .*b/);
    expect(npn).toMatch(/into/);
    expect(pnp).toMatch(/baseCurrent/);
  });

  test("several types at once, and a short type works too", async () => {
    const { parts } = await ask("describe_part", { type: ["lamp", "circuit.switch"] });
    expect(parts.map(({ type }: Data) => type)).toEqual(["circuit.lamp", "circuit.switch"]);
  });

  test("an unknown type names the closest ones", async () => {
    expect(await refused("describe_part", { type: "circuit.bulb" })).toMatch(/circuit\.lamp/);
    expect(await refused("describe_part", { type: "circuit.resitor" })).toMatch(
      /circuit\.resistor/,
    );
  });

  test("every part can be described", async () => {
    const types = standardParts.all.filter(({ group }) => group).map(({ type }) => type);
    for (let i = 0; i < types.length; i += 20) {
      const { parts } = await ask("describe_part", { type: types.slice(i, i + 20) });
      for (const part of parts) expect(part.signs === "" && part.measures.length > 0).toBe(false);
    }
  });
});
