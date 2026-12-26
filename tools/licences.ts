// Collects the licences of everything that ends up in our programs, for a list in each of them.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** Something that somebody has made, and the terms under which we may use it. */
export interface Work {
  readonly name: string;
  readonly version: string;
  /** Such as "MIT OR Apache-2.0". */
  readonly licence: string;
  readonly text: string;
}

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(path, "utf8");
const run = (program: string, ...args: string[]) =>
  execFileSync(program, args, { cwd: root, encoding: "utf8", maxBuffer: 2 ** 28 });

const LICENCE = /^(licen[cs]e|copying|unlicense|notice)/i;
/** Where the author lets us choose, we take the MIT licence. These are the others. */
const ALTERNATIVE = /^(unlicense|licen[cs]e([-_.](apache|zlib|0bsd|bsd)[^/]*|\.md|\.txt)?)$/i;

function textIn(folder: string, name: string): string {
  const all = readdirSync(folder).filter((file) => LICENCE.test(file));
  const canChoose = all.some((file) => /mit/i.test(file));
  const files = all.filter((file) => !canChoose || !ALTERNATIVE.test(file));
  if (files.length === 0) throw new Error(`${name} comes without the text of its licence.`);
  return files.map((file) => read(`${folder}/${file}`).trim()).join("\n\n");
}

interface Entry {
  readonly version?: string;
  readonly license?: string;
  readonly link?: boolean;
  readonly resolved?: string;
  readonly dependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

/** Everything from npm that one of our programs needs while it runs. */
export function packages(program: string): Work[] {
  const lock: Record<string, Entry> = JSON.parse(read(`${root}/package-lock.json`)).packages;
  /** Node.js looks in the own folder first, then in each one above. */
  const place = (from: string, name: string): string => {
    for (let folder = from; ; folder = folder.replace(/(^|\/)[^/]+$/, "")) {
      const path = `${folder && `${folder}/`}node_modules/${name}`;
      if (lock[path]) return path;
      if (folder === "") throw new Error(`${name} is not in package-lock.json.`);
    }
  };
  const found = new Set<string>();
  const add = (path: string) => {
    if (found.has(path)) return;
    found.add(path);
    const { link, resolved = "", dependencies, ...entry } = lock[path] ?? {};
    if (link) return add(resolved);
    const { peerDependencies = {}, peerDependenciesMeta: about = {} } = entry;
    const others = Object.keys(peerDependencies).filter((name) => !about[name]?.optional);
    for (const name of [...Object.keys(dependencies ?? {}), ...others]) add(place(path, name));
  };
  add(program);
  return [...found]
    .filter((path) => path.includes("node_modules/") && !lock[path]?.link)
    .map((path) => {
      const { version = "", license = "" } = lock[path] ?? {};
      const name = path.replace(/^.*node_modules\//, "");
      return { name, version, licence: license, text: textIn(`${root}/${path}`, name) };
    });
}

interface Metadata {
  readonly packages: readonly {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly license: string | null;
    readonly source: string | null;
    readonly manifest_path: string;
  }[];
  readonly resolve: {
    readonly nodes: readonly {
      readonly id: string;
      readonly deps: readonly {
        readonly pkg: string;
        readonly dep_kinds: readonly { readonly kind: string | null }[];
      }[];
    }[];
  };
}

/** Everything in the WebAssembly files of these crates that is not our own. */
export function crates(...programs: string[]): Work[] {
  const target = ["--filter-platform", "wasm32-unknown-unknown"];
  const metadata: Metadata = JSON.parse(
    run("cargo", "metadata", "--format-version", "1", "--locked", ...target),
  );
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const found = new Set<string>();
  const add = (id: string) => {
    if (found.has(id)) return;
    found.add(id);
    for (const { pkg, dep_kinds } of nodes.get(id)?.deps ?? []) {
      // Not what is only needed for tests or for building.
      if (dep_kinds.some(({ kind }) => kind === null)) add(pkg);
    }
  };
  for (const program of programs) {
    const crate = metadata.packages.find(({ name }) => name === program);
    if (!crate) throw new Error(`There is no crate ${program}.`);
    add(crate.id);
  }
  return metadata.packages
    .filter(({ id, source }) => found.has(id) && source !== null)
    .map(({ name, version, license, manifest_path }) => ({
      name,
      version,
      licence: (license ?? "").replaceAll("/", " OR "),
      text: textIn(dirname(manifest_path), name),
    }));
}

/** What the standard library of Rust itself uses in WebAssembly. */
const IN_STANDARD_LIBRARY = ["cfg-if", "dlmalloc", "foldhash", "hashbrown", "rustc-demangle"];

/** The standard library of Rust is a part of every WebAssembly file. */
export function standardLibrary(): Work[] {
  const folder = `${run("rustc", "--print", "sysroot").trim()}/share/doc/rust`;
  const [, version = ""] = run("rustc", "--version").split(" ");
  const notices = read(`${folder}/COPYRIGHT-library.html`);
  const plain = (html: string) =>
    html
      .replace(/<[^>]*>/g, "")
      .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
      .trim();
  const [, inside = "", outside = ""] = notices.split(/<h2 id="(?:in|out-of)-tree[^>]*>/);
  const holders = [...inside.matchAll(/<b>Copyright:<\/b>([^<]*)/g)].map(([, name]) =>
    plain(name ?? ""),
  );
  const licences = ["MIT", "Unicode-3.0"].map((name) => read(`${folder}/licenses/${name}.txt`));
  const own: Work = {
    name: "Rust standard library",
    version,
    licence: "(MIT OR Apache-2.0) AND Unicode-3.0",
    text: [
      [...new Set(holders)].map((name) => `Copyright ${name}`).join("\n"),
      ...licences.map((text) => text.trim()),
    ].join("\n\n"),
  };
  const others = IN_STANDARD_LIBRARY.map((name) => {
    const section = outside.split("<h3>").find((text) => text.startsWith(`📦 ${name}-`)) ?? "";
    const texts = [...section.matchAll(/<code>([^<]*)<\/code><\/summary>\s*<pre>(.*?)<\/pre>/gs)];
    const [, , text] = texts.find(([, file]) => file === "LICENSE-MIT") ?? texts[0] ?? [];
    const [, licence = ""] = /<b>License:<\/b>([^<]*)/.exec(section) ?? [];
    if (!text) throw new Error(`Rust says nothing about the licence of ${name}.`);
    return {
      name,
      version: section.slice(`📦 ${name}-`.length, section.indexOf("<")),
      licence: plain(licence).replaceAll("/", " OR "),
      text: plain(text),
    };
  });
  return [own, ...others];
}

/** One of the licences in our folder LICENSES. */
export const ourLicence = (name: string): string => read(`${root}/LICENSES/${name}.txt`).trim();

/** Works that have the same licence, word for word. */
export interface Terms {
  /** Such as "react 19.3.1". */
  readonly names: readonly string[];
  readonly licence: string;
  readonly text: string;
}

/** Sorted by name. The same text is only given once. */
export function terms(works: readonly Work[]): Terms[] {
  const groups = new Map<string, { names: Set<string>; licence: string; text: string }>();
  const byName = [...works].sort((a, b) => a.name.localeCompare(b.name, "en"));
  for (const { name, version, licence, text } of byName) {
    const key = `${licence}\n${text.replace(/\s+/g, " ")}`;
    const group = groups.get(key) ?? { names: new Set(), licence, text };
    groups.set(key, group);
    group.names.add(`${name} ${version}`);
  }
  return [...groups.values()].map(({ names, ...group }) => ({ ...group, names: [...names] }));
}
