// Writes the lab file description that other programs can use.
import { mkdirSync, writeFileSync } from "node:fs";
import { jsonSchema } from "../packages/model/src/index.ts";

mkdirSync("packages/model/schema", { recursive: true });
const text = `${JSON.stringify(jsonSchema(), null, 2)}\n`;
writeFileSync("packages/model/schema/lab-1.schema.json", text);
