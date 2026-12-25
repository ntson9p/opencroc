// Fails if the first download grows past its budget (docs/spec/02-architecture.md).
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const BUDGET = 1.5 * 1024 * 1024;
const folder = "apps/web/dist";
const sizes = readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => gzipSync(readFileSync(`${entry.parentPath}/${entry.name}`)).length);
const total = sizes.reduce((sum, size) => sum + size, 0);
const share = Math.round((total / BUDGET) * 100);
process.stdout.write(`First download: ${Math.round(total / 1024)} KB, ${share}% of the budget\n`);
process.exitCode = total <= BUDGET ? 0 : 1;
