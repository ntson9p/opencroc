import { existsSync, readdirSync, readFileSync } from "node:fs";
import { FOLDERS, type Folder, type RawChemistry } from "./check.ts";

/** All files of `data/chemistry`. */
export function readChemistry(root = "data/chemistry"): RawChemistry {
  const json = (path: string): unknown => JSON.parse(readFileSync(`${root}/${path}`, "utf8"));
  const folders = Object.fromEntries(
    FOLDERS.map((folder) => {
      const files = existsSync(`${root}/${folder}`) ? readdirSync(`${root}/${folder}`).sort() : [];
      return [folder, new Map(files.map((file) => [file, json(`${folder}/${file}`)]))];
    }),
  ) as unknown as Record<Folder, Map<string, unknown>>;
  return {
    sources: json("sources.json"),
    elements: json("elements.json"),
    shelf: json("shelf.json"),
    salts: json("salts.json"),
    folders,
  };
}
