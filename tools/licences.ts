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

const LICENCE = /^(licen[cs]e|copying|unlicense|notice|copyright|authors)/i;
/** Where the author lets us choose, we take the MIT licence. These are the others. */
const ALTERNATIVE = /^(unlicense|licen[cs]e([-_.](apache|zlib|0bsd|bsd)[^/]*|\.md|\.txt)?)$/i;

function textIn(folder: string, name: string, licence: string): string {
  const all = readdirSync(folder).filter((file) => LICENCE.test(file));
  const canChoose =
    /\bOR\b/.test(licence) && !/\bAND\b/.test(licence) && all.some((file) => /mit/i.test(file));
  const files = all.filter((file) => !canChoose || !ALTERNATIVE.test(file));
  if (files.length === 0) throw new Error(`${name} comes without the text of its licence.`);
  return files.map((file) => read(`${folder}/${file}`).trim()).join("\n\n");
}

/** Notices at the top of single files, for example if they come from somebody else. Each one once. */
function noticesIn(folder: string): string[] {
  const found = new Set<string>();
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".rs")) continue;
    const comments =
      read(`${folder}/${file}`).match(/(?:^[ \t]*\/\/.*\n?)+|\/\*[\s\S]*?\*\//gm) ?? [];
    for (const comment of comments) {
      if (!/[Cc]opyright ?(\([Cc]\)|©|\d{4}|[A-Z])/.test(comment)) continue;
      found.add(comment.replace(/^[ \t]*(\/\/[/!]?|\/?\*+!?\/?) ?|\s*\*\/$/gm, "").trim());
    }
  }
  return [...found].sort();
}

/**
 * Libraries that others have built into their own package. npm knows nothing about them, so
 * their texts are in LICENSES/built-in, as they came with these versions.
 */
const BUILT_IN: Readonly<Record<string, string>> = {
  "ajv@8.18.0": "MIT",
  "ajv-formats@3.0.1": "MIT",
  "content-type@1.0.5": "MIT",
  "fast-deep-equal@3.1.3": "MIT",
  "fast-uri@3.1.9": "BSD-3-Clause",
  "json-schema-traverse@1.0.0": "MIT",
};

/** What the comments in these files of JavaScript say about where their contents come from. */
export function builtInto(files: Iterable<string>): Work[] {
  const found = new Set<string>();
  for (const file of files) {
    for (const [, name = ""] of read(file).matchAll(
      /^\s*\/[/*].*node_modules\/((?:@[^/\s]+\/)?[^@./\s][^/\s]*)\//gm,
    )) {
      const path = `${name.replace("/", "+")}@`;
      const [, version = ""] =
        read(file)
          .split(`.pnpm/${path}`)[1]
          ?.match(/^([\w.-]+?)[_/]/) ?? [];
      found.add(`${name}@${version}`);
    }
  }
  return [...found].map((one) => {
    const licence = BUILT_IN[one];
    if (!licence) throw new Error(`${one} is built into our program, but its licence is missing.`);
    const at = one.lastIndexOf("@");
    const text = read(`${root}/LICENSES/built-in/${one.replace("/", "+")}.txt`).trim();
    return { name: one.slice(0, at), version: one.slice(at + 1), licence, text };
  });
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
      return { name, version, licence: license, text: textIn(`${root}/${path}`, name, license) };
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
    .map(({ name, version, license, manifest_path }) => {
      const licence = (license ?? "").replaceAll("/", " OR ");
      const text = textIn(dirname(manifest_path), name, licence);
      const notices = noticesIn(dirname(manifest_path)).filter((notice) => !text.includes(notice));
      return { name, version, licence, text: [text, ...notices].join("\n\n") };
    });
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
