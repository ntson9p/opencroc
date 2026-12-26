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

  test("says why there is no picture", () => {
    expect(() => painter.draw("nonsense", 100)).toThrow(/cannot be read/);
    // It still works afterwards.
    expect(
      painter.draw('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>', 9).length,
    ).toBeGreaterThan(50);
  });
});
