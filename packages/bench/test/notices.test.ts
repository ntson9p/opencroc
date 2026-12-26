import type { EngineNotice } from "@lab/engine-client";
import { expect, test } from "vitest";
import { NoticeBoard } from "../src/notices.ts";

const notice = (code: string, part: string): EngineNotice => ({
  code: `circuit.${code}`,
  part,
  message: code,
});
const running = { started: true, running: true };
const paused = { started: true, running: false };
const shown = (board: NoticeBoard) => board.shown.map(({ code, part }) => `${part} ${code}`);

test("WB-23: a notice stays for a second, so that people can read it", () => {
  const board = new NoticeBoard();
  expect(board.update([notice("shortCircuit", "b")], 0, running)).toBe(true);
  // With alternating voltage the short circuit is not there all the time.
  expect(board.update([], 500, running)).toBe(false);
  expect(shown(board)).toEqual(["b circuit.shortCircuit"]);
  expect(board.update([], 1001, running)).toBe(true);
  expect(shown(board)).toEqual([]);
});

test("each part shows its most important notice", () => {
  const board = new NoticeBoard();
  board.update(
    [notice("overloaded", "a"), notice("broken", "a"), notice("overloaded", "b")],
    0,
    running,
  );
  expect(shown(board)).toEqual(["a circuit.broken", "b circuit.overloaded"]);
});

test("an open circuit is only explained once the lab has run", () => {
  const board = new NoticeBoard();
  board.update([notice("incomplete", "b"), notice("noGround", "r")], 0, {
    started: false,
    running: false,
  });
  expect(shown(board)).toEqual([]);
  board.update([notice("incomplete", "b"), notice("noGround", "r")], 100, running);
  // The most important one comes first.
  expect(shown(board)).toEqual(["r circuit.noGround", "b circuit.incomplete"]);
});

test("an open switch is no mistake, so nothing is said about it", () => {
  const board = new NoticeBoard();
  board.update([{ ...notice("incomplete", "b"), switched: true }], 0, running);
  expect(shown(board)).toEqual([]);
});

test("a broken part explains why no current flows", () => {
  const board = new NoticeBoard();
  board.update([notice("incomplete", "b"), notice("broken", "l")], 0, running);
  expect(shown(board)).toEqual(["l circuit.broken"]);
});

test("while the lab stands still, only what is true now is shown", () => {
  const board = new NoticeBoard();
  const broken = [notice("broken", "l")];
  board.update(broken, 0, running);
  // Pausing brings no news.
  board.update(broken, 5000, paused);
  expect(shown(board)).toEqual(["l circuit.broken"]);
  // After a reset or an edit there is no later moment at which the notice could go.
  expect(board.update([], 5010, paused)).toBe(true);
  expect(shown(board)).toEqual([]);
});
