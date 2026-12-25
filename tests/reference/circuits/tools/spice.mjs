// Runs ngspice netlists. Usage: node spice.mjs <folder of the package eecircuit-engine>
// Reads a JSON list of netlists from standard input and writes a JSON list of results:
// { "vectors": { "v(out)": [...], ... } }, or { "error": "..." }. Vector names are in lower case.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const folder = resolve(process.argv[2] ?? "");
const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
const { Simulation } = await import(pathToFileURL(join(folder, manifest.module)).href);
const engine = new Simulation();
await engine.start();
const banner = (engine.getInitInfo() ?? "").match(/ngspice-[\w.]+/)?.[0] ?? "ngspice";
const program = `${banner} (${manifest.name} ${manifest.version})`;

const results = [];
for (const netlist of JSON.parse(readFileSync(0, "utf8"))) {
  engine.setNetList(netlist);
  try {
    const { data } = await engine.runSim();
    const messages = engine.getError?.() ?? [];
    if (messages.some((line) => /error|fatal|aborted/i.test(line))) {
      throw new Error(messages.join("\n"));
    }
    const vectors = {};
    for (const { name, values } of data) vectors[name.toLowerCase()] = [...values];
    results.push({ vectors });
  } catch (error) {
    results.push({ error: String(error?.message ?? error) });
  }
}
process.stdout.write(JSON.stringify({ program, results }), () => process.exit(0));
