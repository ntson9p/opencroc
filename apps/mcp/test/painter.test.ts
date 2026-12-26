import { crc32, deflateSync } from "node:zlib";
import { Problem } from "@lab/mcp-server";
import { describe, expect, test } from "vitest";
import { Painter } from "../src/painter.ts";

const load = () =>
  Painter.load(
    new URL("../dist/picture.wasm", import.meta.url),
    new URL("../fonts/", import.meta.url),
  );
const painter = await load();

/** How different two pictures are is hard to say. Whether they differ is easy. */
const letters = (text: string, bold = false) =>
  Buffer.from(
    painter.draw(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20" width="40" height="20"><text x="2" y="15" font-size="14" font-weight="${bold ? 600 : 400}">${text}</text></svg>`,
      200,
    ),
  ).toString("base64");

/** Draws a photo of this size, which is black. */
function photo(width: number, height: number): Buffer {
  const block = (name: string, data: Uint8Array) => {
    const all = Buffer.concat([Buffer.from(name), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(all));
    return Buffer.concat([size, all, sum]);
  };
  const about = Buffer.alloc(13);
  about.writeUInt32BE(width, 0);
  about.writeUInt32BE(height, 4);
  // One bit for each pixel.
  about[8] = 1;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
    block("IHDR", about),
    block("IDAT", deflateSync(Buffer.alloc((1 + Math.ceil(width / 8)) * height))),
    block("IEND", new Uint8Array()),
  ]);
  const address = `data:image/png;base64,${png.toString("base64")}`;
  return Buffer.from(
    painter.draw(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20" width="40" height="20"><image width="40" height="20" href="${address}"/></svg>`,
      100,
    ),
  );
}

/** What the fonts draw for a letter that they do not have. */
const BOX = letters("中");

describe("pictures of texts", () => {
  test("knows how wide letters are", () => {
    // As written in the font: 1,000 units per letter height.
    expect(painter.width("0", false)).toBeCloseTo(0.572, 3);
    expect(painter.width("00", false)).toBeCloseTo(2 * 0.572, 3);
    expect(painter.width("i", false)).toBeLessThan(painter.width("m", false) / 2);
    expect(painter.width("Volt", true)).toBeGreaterThan(painter.width("Volt", false));
    expect(painter.width("", false)).toBeCloseTo(0, 9);
  });

  test("has every letter of our languages, and of quantities and units", () => {
    const texts = "ăâđêôơưẤẫỆịỚữỲỹ" + "ΩμαβλπθΔ°" + "₀₁₂²³⁻" + "≈≤≥·×÷−±→≥1&=“”…";
    for (const letter of texts) {
      const text = letter === "&" ? "&amp;" : letter;
      for (const bold of [false, true]) {
        expect(letters(text, bold), letter).not.toBe(BOX);
        expect(letters(text, bold), letter).not.toBe(letters(" "));
      }
    }
  });

  test("shows a box for a letter that is missing", () => {
    expect(BOX).not.toBe(letters(" "));
    expect(letters("文")).toBe(BOX);
  });

  test("a photo is drawn, and its memory is given back", () => {
    const usual = painter.memory;
    expect(photo(2000, 1000).slice(1, 4).toString()).toBe("PNG");
    const large = photo(9000, 9000);
    // Black, because every bit of the photo is 0.
    expect(large.length).toBeGreaterThan(50);
    expect(painter.memory).toBeLessThan(2 * usual);
    expect(letters("文")).toBe(BOX);
  });

  test("too large photos are refused in words for the agent", () => {
    expect(() => photo(11_000, 11_000)).toThrow(Problem);
    expect(() => photo(11_000, 11_000)).toThrow(/121 million pixels.*"svg"/);
  });

  test("says why there is no picture", () => {
    expect(() => painter.draw("nonsense", 100)).toThrow(/cannot be read/);
    // It still works afterwards.
    expect(
      painter.draw('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>', 9).length,
    ).toBeGreaterThan(50);
  });
});
