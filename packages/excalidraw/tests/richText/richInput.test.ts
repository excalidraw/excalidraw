import {
  getBeforeInputIntent,
  getWordEndAfter,
  getWordStartBefore,
} from "../../wysiwyg/surfaces/richInput";

import type { RichInputContext } from "../../wysiwyg/surfaces/richInput";

const intent = (
  inputType: string,
  text: string,
  selection: [number, number],
  extra: Partial<RichInputContext> = {},
) =>
  getBeforeInputIntent({
    inputType,
    data: null,
    text,
    selection: { start: selection[0], end: selection[1] },
    targetRange: null,
    lines: [{ start: 0, hangEnd: text.length }],
    ...extra,
  });

const edit = (start: number, end: number, insert = "") => ({
  type: "edit",
  edit: { start, end, insert },
});

describe("rich surface input (§12.5)", () => {
  describe("words", () => {
    it("deletes back to the start of the word before, past spaces", () => {
      expect(getWordStartBefore("foo bar", 7)).toBe(4);
      expect(getWordStartBefore("foo bar  ", 9)).toBe(4);
      expect(getWordStartBefore("foo bar", 5)).toBe(4);
      expect(getWordStartBefore("foo, bar", 8)).toBe(5);
      expect(getWordStartBefore("foo, ", 5)).toBe(0);
      expect(getWordStartBefore("foo", 0)).toBe(0);
      expect(getWordStartBefore("   ", 3)).toBe(0);
    });

    it("never crosses a line break, which goes on its own", () => {
      expect(getWordStartBefore("foo\nbar", 4)).toBe(3);
      expect(getWordStartBefore("foo\n  ", 6)).toBe(4);
      expect(getWordEndAfter("foo\nbar", 3)).toBe(4);
      expect(getWordEndAfter("  \nbar", 0)).toBe(2);
    });

    it("deletes forward to the end of the word after, past spaces", () => {
      expect(getWordEndAfter("foo bar", 0)).toBe(3);
      expect(getWordEndAfter("foo bar", 3)).toBe(7);
      expect(getWordEndAfter("foo bar", 1)).toBe(3);
      expect(getWordEndAfter("foo", 3)).toBe(3);
    });
  });

  describe("inserting", () => {
    it("inserts typed text at the selection, replacing it", () => {
      expect(intent("insertText", "abc", [1, 1], { data: "x" })).toEqual(
        edit(1, 1, "x"),
      );
      expect(intent("insertText", "abc", [0, 2], { data: "x" })).toEqual(
        edit(0, 2, "x"),
      );
    });

    it("takes the target range when there is one (a spellcheck replace)", () => {
      expect(
        intent("insertReplacementText", "teh cat", [7, 7], {
          data: "the",
          targetRange: { start: 0, end: 3 },
        }),
      ).toEqual(edit(0, 3, "the"));
    });

    it("breaks lines with a line break, either way", () => {
      expect(intent("insertParagraph", "ab", [1, 1])).toEqual(edit(1, 1, "\n"));
      expect(intent("insertLineBreak", "ab", [0, 2])).toEqual(edit(0, 2, "\n"));
    });

    it("does nothing for an empty insert at a caret", () => {
      expect(intent("insertText", "ab", [1, 1])).toEqual({ type: "none" });
    });
  });

  describe("deleting", () => {
    it("deletes a grapheme, an emoji whole", () => {
      const family = "👨‍👩‍👧";
      const text = `a${family}b`;
      const end = 1 + family.length;
      expect(intent("deleteContentBackward", text, [end, end])).toEqual(
        edit(1, end),
      );
      expect(intent("deleteContentForward", text, [1, 1])).toEqual(
        edit(1, end),
      );
      expect(intent("deleteContentBackward", text, [1, 1])).toEqual(edit(0, 1));
      // nothing before the start, or after the end
      expect(intent("deleteContentBackward", text, [0, 0])).toEqual({
        type: "none",
      });
      expect(
        intent("deleteContentForward", text, [text.length, text.length]),
      ).toEqual({ type: "none" });
    });

    it("deletes the selection, whatever the unit", () => {
      for (const inputType of [
        "deleteContentBackward",
        "deleteWordForward",
        "deleteSoftLineBackward",
        "deleteByCut",
        "deleteContent",
      ]) {
        expect(intent(inputType, "abcdef", [1, 4])).toEqual(edit(1, 4));
      }
    });

    it("takes a non-empty target range: the platform's own rules", () => {
      expect(
        intent("deleteWordBackward", "foo bar", [7, 7], {
          targetRange: { start: 3, end: 7 },
        }),
      ).toEqual(edit(3, 7));
      // a collapsed one says nothing
      expect(
        intent("deleteContentBackward", "foo", [3, 3], {
          targetRange: { start: 3, end: 3 },
        }),
      ).toEqual(edit(2, 3));
    });

    it("deletes words", () => {
      expect(intent("deleteWordBackward", "foo bar", [7, 7])).toEqual(
        edit(4, 7),
      );
      expect(intent("deleteWordForward", "foo bar", [0, 0])).toEqual(
        edit(0, 3),
      );
    });

    it("deletes to a soft line's start or end, as laid out", () => {
      // "hello world foo" wrapped after "world "
      const text = "hello world foo";
      const lines = [
        { start: 0, hangEnd: 12 },
        { start: 12, hangEnd: 15 },
      ];
      expect(
        intent("deleteSoftLineBackward", text, [14, 14], { lines }),
      ).toEqual(edit(12, 14));
      expect(intent("deleteSoftLineForward", text, [2, 2], { lines })).toEqual(
        edit(2, 12),
      );
      // at a line's start, the character before
      expect(
        intent("deleteSoftLineBackward", text, [12, 12], { lines }),
      ).toEqual(edit(11, 12));
      expect(intent("deleteEntireSoftLine", text, [13, 13], { lines })).toEqual(
        edit(12, 15),
      );
    });

    it("deletes to a hard line's start or end, then the line break", () => {
      const text = "ab\ncd\nef";
      expect(intent("deleteHardLineBackward", text, [5, 5])).toEqual(
        edit(3, 5),
      );
      expect(intent("deleteHardLineBackward", text, [3, 3])).toEqual(
        edit(2, 3),
      );
      expect(intent("deleteHardLineForward", text, [3, 3])).toEqual(edit(3, 5));
      expect(intent("deleteHardLineForward", text, [5, 5])).toEqual(edit(5, 6));
    });
  });

  it("maps history and formatting, and leaves paste, drop and drag out", () => {
    expect(intent("historyUndo", "a", [0, 0])).toEqual({
      type: "history",
      redo: false,
    });
    expect(intent("historyRedo", "a", [0, 0])).toEqual({
      type: "history",
      redo: true,
    });
    expect(intent("formatBold", "a", [0, 1])).toEqual({
      type: "format",
      format: "bold",
    });
    expect(intent("formatItalic", "a", [0, 1])).toEqual({
      type: "format",
      format: "italic",
    });
    expect(intent("formatUnderline", "a", [0, 1])).toEqual({
      type: "format",
      format: "underline",
    });
    for (const inputType of [
      "insertFromPaste",
      "insertFromDrop",
      "deleteByDrag",
      "insertFromYank",
      "formatStrikeThrough",
    ]) {
      expect(intent(inputType, "abc", [0, 1], { data: "x" })).toEqual({
        type: "none",
      });
    }
  });
});
