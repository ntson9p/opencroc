import { describe, expect, test } from "vitest";
import { help, readOptions } from "../src/options.ts";

const nothing = { folder: undefined, app: undefined, help: false, version: false };

describe("options of the program", () => {
  test("none are needed", () => {
    expect(readOptions([])).toEqual(nothing);
  });

  test("a folder and an address", () => {
    const wanted = { ...nothing, folder: "/home/me/my labs", app: "https://example.org/lab/" };
    expect(readOptions(["--folder", wanted.folder, "--app", wanted.app])).toEqual(wanted);
    expect(readOptions([`--folder=${wanted.folder}`, `--app=${wanted.app}`])).toEqual(wanted);
  });

  test("help and version", () => {
    expect(readOptions(["--help"]).help).toBe(true);
    expect(readOptions(["--version"]).version).toBe(true);
    for (const option of ["--folder", "--app", "--help", "--version"]) {
      expect(help("Name")).toContain(option);
    }
  });

  test.each([
    [["--foldr", "x"], '"--foldr" is not an option'],
    [["-f"], '"-f" is not an option'],
    [["labs"], '"labs" is not an option'],
    [["--", "labs"], '"labs" is not an option'],
    [["--no-help"], '"--no-help" is not an option'],
    [["--toString"], '"--toString" is not an option'],
    [["--folder"], "--folder needs a value"],
    [["--folder", "--app", "https://example.org"], "--folder needs a value"],
    [["--folder="], "--folder needs a value"],
    [["--folder", "a", "--folder", "b"], "--folder is given twice"],
    [["--help=yes"], "--help takes no value"],
    [["--app", "example.org"], "must begin with http:// or https://"],
    [["--app", "file:///lab"], "must begin with http:// or https://"],
    [["--app", "https://"], "is not an address"],
  ])("%j ends with a message in plain words", (args, message) => {
    expect(() => readOptions(args)).toThrow(message);
  });
});
