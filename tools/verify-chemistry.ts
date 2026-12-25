// Looks up every quoted text of the chemistry data in its source, over the network.
// Usage: node tools/verify-chemistry.ts <empty folder for downloads> [record …]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { sourcesSchema } from "./chemistry/schema.ts";

const [folder, ...only] = process.argv.slice(2);
if (!folder) throw new Error("Name a folder for the downloads.");
mkdirSync(folder, { recursive: true });
const root = "data/chemistry";
const { sources } = sourcesSchema.parse(JSON.parse(readFileSync(`${root}/sources.json`, "utf8")));

/** Only letters and digits, because files break lines and spaces differently. */
const plain = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}.]/gu, "")
    .toLowerCase();

async function load(url: string, name: string): Promise<string> {
  const path = `${folder}/${name}`;
  if (!existsSync(path)) {
    const response = await fetch(url, { headers: { "User-Agent": "lab-data-check/1.0" } });
    if (!response.ok) throw new Error(`${url} answers ${response.status}.`);
    writeFileSync(path, new Uint8Array(await response.arrayBuffer()));
    // PubChem asks for at most five requests a second.
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return path;
}

const files = new Map<string, string>();
async function contentOf(source: string, place: string): Promise<string | undefined> {
  const cid = /\bCID (\d+)/.exec(place)?.[1];
  const key = cid ? `pubchem-${cid}` : source;
  const known = files.get(key);
  if (known !== undefined) return known;
  const entry = sources[source];
  let text: string;
  if (cid) {
    const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/data/compound/${cid}/JSON`;
    text = JSON.stringify(JSON.parse(readFileSync(await load(url, `${key}.json`), "utf8")));
  } else {
    if (!entry?.file) return undefined;
    const path = await load(entry.file, `${key}.${entry.format}`);
    if (entry.sha256) {
      const sum = createHash("sha256").update(readFileSync(path)).digest("hex");
      if (sum !== entry.sha256) process.stdout.write(`! ${source} has changed since we used it.\n`);
    }
    const options = { encoding: "utf8", maxBuffer: 2 ** 28 } as const;
    text =
      entry.format === "pdf"
        ? execFileSync("pdftotext", ["-layout", path, "-"], options)
        : readFileSync(path, "utf8");
  }
  if (entry?.format === "html") text = text.replace(/<[^>]*>/g, "").replace(/&(nbsp|#160);/g, " ");
  files.set(key, plain(text));
  return files.get(key);
}

let [found, scans] = [0, 0];
const lost: string[] = [];
for (const kind of readdirSync(root, { withFileTypes: true })) {
  if (["sources.json", "shelf.json"].includes(kind.name) || kind.name.endsWith(".md")) continue;
  const name = kind.isDirectory() ? `${kind.name}/` : "";
  for (const file of kind.isDirectory() ? readdirSync(`${root}/${kind.name}`) : [kind.name]) {
    if (only.length > 0 && !only.includes(file.replace(".json", ""))) continue;
    const quotes: { source: string; place: string; text: string; note?: string }[] = [];
    const collect = (value: unknown): void => {
      if (typeof value !== "object" || value === null) return;
      if ("source" in value && "text" in value && "place" in value) quotes.push(value as never);
      for (const child of Object.values(value)) collect(child);
    };
    collect(JSON.parse(readFileSync(`${root}/${name}${file}`, "utf8")));
    for (const { source, place, text, note = "" } of quotes) {
      // Automatic text recognition fails on some old pages. A person or AI read the picture.
      if (note.includes("read from the scan")) {
        scans += 1;
        continue;
      }
      const content = await contentOf(source, place);
      // JSON writes "°" and the like as they are, but quotes with a backslash.
      if (content?.includes(plain(text))) found += 1;
      else lost.push(`${name}${file} ${source}, ${place}: "${text}"`);
    }
  }
}
for (const line of lost) process.stdout.write(`- not found: ${line}\n`);
process.stdout.write(
  `Quotes found: ${found}, read from scans: ${scans}, not found: ${lost.length}\n`,
);
process.exitCode = lost.length ? 1 : 0;
