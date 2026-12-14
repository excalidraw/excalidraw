import {
  applyEditToText,
  diffText,
  mapOffsetThroughEdit,
} from "../../src/richText/textEdit";

import { codePointBoundaries, createRandom } from "./random";

import type { Random } from "./random";
import type { TextEdit } from "../../src/richText/types";

const PIECES = ["a", "b", "a", "\n", " ", "\u{1F600}", "\u{1F601}", "中"];

const randomString = (random: Random, maxPieces: number) => {
  let text = "";
  const count = random.int(0, maxPieces);
  for (let i = 0; i < count; i++) {
    text += random.pick(PIECES);
  }
  return text;
};

const randomEdit = (random: Random, text: string): TextEdit => {
  const boundaries = codePointBoundaries(text);
  const a = random.pick(boundaries);
  const b = random.pick(boundaries);
  return {
    start: Math.min(a, b),
    end: Math.max(a, b),
    insert: randomString(random, 3),
  };
};

describe("diffText", () => {
  it("returns null for equal strings", () => {
    expect(diffText("abc", "abc")).toBe(null);
    expect(diffText("", "")).toBe(null);
  });

  it("uses the caret to break ties", () => {
    expect(diffText("aa", "aaa", 1)).toEqual({ start: 0, end: 0, insert: "a" });
    expect(diffText("aa", "aaa", 3)).toEqual({ start: 2, end: 2, insert: "a" });
    // without a caret the suffix wins, so an ambiguous edit goes first
    expect(diffText("aa", "aaa")).toEqual({ start: 0, end: 0, insert: "a" });
    expect(diffText("aaa", "aa", 0)).toEqual({ start: 0, end: 1, insert: "" });
  });

  it("never widens an unambiguous edit to the caret", () => {
    // "teh" fixed while the caret is at the end: the edit is the fix alone
    expect(diffText("teh cat", "the cat", 7)).toEqual({
      start: 1,
      end: 3,
      insert: "he",
    });
    expect(diffText("teh cat", "the cat", 0)).toEqual({
      start: 1,
      end: 3,
      insert: "he",
    });
    // an ambiguous one is placed at the caret, as far as it can slide
    expect(diffText("ab cat", "abb cat", 7)).toEqual({
      start: 2,
      end: 2,
      insert: "b",
    });
    expect(diffText("ab cat", "abb cat", 0)).toEqual({
      start: 1,
      end: 1,
      insert: "b",
    });
  });

  it("never splits a surrogate pair", () => {
    // same high surrogate, different low surrogate
    expect(diffText("x\u{1F600}", "x\u{1F601}")).toEqual({
      start: 1,
      end: 3,
      insert: "\u{1F601}",
    });
    // different high surrogate, same low surrogate
    const prev = "😀y";
    const next = "🨀y";
    expect(diffText(prev, next)).toEqual({
      start: 0,
      end: 2,
      insert: "🨀",
    });
  });

  it("round-trips random edits with random (even wrong) hints", () => {
    const random = createRandom(0xd1ff);
    for (let i = 0; i < 5000; i++) {
      const prev = randomString(random, 10);
      const edit = randomEdit(random, prev);
      const next = applyEditToText(prev, edit);
      const hint =
        random.next() < 0.3 ? undefined : random.int(-2, next.length + 2);
      const diff = diffText(prev, next, hint);
      if (prev === next) {
        expect(diff).toBe(null);
        continue;
      }
      expect(diff).not.toBe(null);
      expect(applyEditToText(prev, diff!)).toBe(next);
      // never cuts a pair in either string
      for (const offset of [diff!.start, diff!.end]) {
        expect(codePointBoundaries(prev)).toContain(offset);
      }
    }
  });

  it("recovers the true edit given the correct caret", () => {
    const random = createRandom(0xca7e7);
    const textAlphabet = ["a", "b", "\n"];
    const insertAlphabet = ["X", "Y"];
    for (let i = 0; i < 5000; i++) {
      let prev = "";
      for (let n = random.int(0, 8); n > 0; n--) {
        prev += random.pick(textAlphabet);
      }
      const a = random.int(0, prev.length);
      const b = random.int(0, prev.length);
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      const kind = random.int(0, 2);
      let insert = "";
      if (kind === 0) {
        // insert: text from the same alphabet, so it is often ambiguous
        for (let n = random.int(1, 3); n > 0; n--) {
          insert += random.pick(textAlphabet);
        }
      } else if (kind === 2) {
        // replacement with text that cannot match what it replaces
        for (let n = random.int(1, 3); n > 0; n--) {
          insert += random.pick(insertAlphabet);
        }
      }
      const edit: TextEdit =
        kind === 0 ? { start, end: start, insert } : { start, end, insert };
      const next = applyEditToText(prev, edit);
      if (next === prev) {
        continue;
      }
      expect(diffText(prev, next, edit.start + insert.length)).toEqual(edit);
    }
  });
});

describe("mapOffsetThroughEdit", () => {
  const replace: TextEdit = { start: 2, end: 4, insert: "xyz" };
  const insert: TextEdit = { start: 2, end: 2, insert: "xyz" };

  it("keeps offsets before and shifts offsets after", () => {
    expect(mapOffsetThroughEdit(1, replace, "after")).toBe(1);
    expect(mapOffsetThroughEdit(5, replace, "before")).toBe(6);
    expect(mapOffsetThroughEdit(4, replace, "before")).toBe(5);
  });

  it("uses the bias inside the edit and at a collapsed edit", () => {
    expect(mapOffsetThroughEdit(2, replace, "before")).toBe(2);
    expect(mapOffsetThroughEdit(3, replace, "before")).toBe(2);
    expect(mapOffsetThroughEdit(3, replace, "after")).toBe(5);
    expect(mapOffsetThroughEdit(2, insert, "before")).toBe(2);
    expect(mapOffsetThroughEdit(2, insert, "after")).toBe(5);
    expect(mapOffsetThroughEdit(3, insert, "after")).toBe(6);
  });
});
