import {
  getLineListMarker,
  isListOrdinalInRange,
  renumberListLineMarker,
} from "../../src/listMarker";
import {
  applyListEdits,
  getListBackspaceEdits,
  getListEnterEdits,
  getListItemInsertStyle,
  getListReindentEdits,
} from "../../src/richText/lists";
import { getStyleAt } from "../../src/richText/styles";

import type { TextStyles } from "../../src/types";

/** Enter at `[start, end)` (the caret where `|` is, without it) */
const enter = (
  textWithCaret: string,
  textStyles: TextStyles | null = null,
  typingStyle: Parameters<typeof getListEnterEdits>[3] = null,
) => {
  const start = textWithCaret.indexOf("|");
  let end = textWithCaret.indexOf("|", start + 1);
  end = end === -1 ? start : end - 1;
  const text = textWithCaret.replace(/\|/g, "");
  const result = getListEnterEdits(
    text,
    textStyles,
    { start, end },
    typingStyle,
  );
  if (!result) {
    return null;
  }
  const next = applyListEdits(text, textStyles, result.edits);
  const { start: caret } = result.selection;
  return {
    text: `${next.text.slice(0, caret)}|${next.text.slice(caret)}`,
    textStyles: next.textStyles,
    typingStyle: result.typingStyle,
  };
};

describe("list markers of a line", () => {
  it("recognizes bullets and numbers followed by a space", () => {
    expect(getLineListMarker("- foo")).toMatchObject({
      type: "bullet",
      start: 0,
      end: 1,
      contentStart: 2,
    });
    expect(getLineListMarker("  •   foo")).toMatchObject({
      type: "bullet",
      start: 2,
      end: 3,
      contentStart: 6,
    });
    expect(getLineListMarker("12. foo")).toMatchObject({
      type: "numbered",
      start: 0,
      end: 3,
      contentStart: 4,
      ordinal: 12,
      style: "decimal.",
    });
    expect(getLineListMarker("    3) ")).toMatchObject({
      type: "numbered",
      start: 4,
      end: 6,
      contentStart: 7,
      style: "decimal)",
    });
  });

  it("doesn't take what only looks like one", () => {
    for (const line of [
      "-foo",
      "-",
      "1.",
      "1.5 m",
      "e.g. this",
      "a. letter",
      "(1) paren",
      "[1] bracket",
      "iv. roman",
      "foo - bar",
    ]) {
      expect(getLineListMarker(line)).toBe(null);
    }
  });

  it("caps the numbers that start a list on their own, and renumbers past it", () => {
    expect(isListOrdinalInRange(getLineListMarker("42. foo")!)).toBe(true);
    expect(isListOrdinalInRange(getLineListMarker("2024. foo")!)).toBe(false);
    const marker = getLineListMarker("  09) foo")!;
    expect(renumberListLineMarker("  09) foo", marker, 10)).toBe("  10) foo");
    expect(renumberListLineMarker("  09) foo", marker, 100)).toBe("  100) foo");
  });
});

describe("Enter in a list item", () => {
  it("continues numbered and bulleted lists", () => {
    expect(enter("1. foo|")?.text).toBe("1. foo\n2. |");
    expect(enter("1) foo|")?.text).toBe("1) foo\n2) |");
    expect(enter("- foo|")?.text).toBe("- foo\n- |");
    expect(enter("• foo|")?.text).toBe("• foo\n• |");
    expect(enter("09. foo|")?.text).toBe("09. foo\n10. |");
  });

  it("keeps the indentation and the spaces after the marker", () => {
    expect(enter("a\n    -   foo|")?.text).toBe("a\n    -   foo\n    -   |");
    expect(enter("  3. foo|")?.text).toBe("  3. foo\n  4. |");
  });

  it("splits an item at the caret", () => {
    expect(enter("1. fo|o")?.text).toBe("1. fo\n2. |o");
    expect(enter("1. |foo")?.text).toBe("1. \n2. |foo");
    // a selection is replaced
    expect(enter("1. f|oo| bar")?.text).toBe("1. f\n2. | bar");
  });

  it("renumbers the items that follow", () => {
    expect(enter("1. a|\n2. b\n3. c")?.text).toBe("1. a\n2. |\n3. b\n4. c");
    // nested lines are skipped, and the list ends at anything else
    expect(enter("1. a|\n    - x\n2. b\ntext\n3. c")?.text).toBe(
      "1. a\n2. |\n    - x\n3. b\ntext\n3. c",
    );
    // only the same style counts
    expect(enter("1. a|\n2) b")?.text).toBe("1. a\n2. |\n2) b");
    // nor bullets
    expect(enter("- a|\n- b")?.text).toBe("- a\n- |\n- b");
  });

  it("ends the list on an empty item", () => {
    expect(enter("1. a\n2. |")?.text).toBe("1. a\n|");
    expect(enter("- a\n-  |  ")?.text).toBe("- a\n|");
    expect(enter("- a\n    - |")?.text).toBe("- a\n|");
    // the items after it count on without it
    expect(enter("1. a\n2. |\n3. b\n4. c")?.text).toBe("1. a\n|\n2. b\n3. c");
    // which isn't typing a line break (an undo step of its own)
    const range = { start: 8, end: 8 };
    expect(getListEnterEdits("1. a\n2. ", null, range)?.endsList).toBe(true);
    expect(getListEnterEdits("1. a\n2. b", null, range)?.endsList).toBe(
      undefined,
    );
  });

  it("counts on across blank lines, as ending an item does", () => {
    // the list an empty item ended, continued above the blank line it left
    const ended = enter("1. a\n2. |\n3. b")!.text;
    expect(ended).toBe("1. a\n|\n2. b");
    expect(enter("1. a|\n\n2. b")?.text).toBe("1. a\n2. |\n\n3. b");
    // several blank lines, and nested lines after them
    expect(enter("1. a|\n\n  \n    - x\n2. b\ntext\n3. c")?.text).toBe(
      "1. a\n2. |\n\n  \n    - x\n3. b\ntext\n3. c",
    );
  });

  it("is a plain line break anywhere else", () => {
    expect(enter("foo|")).toBe(null);
    expect(enter("-foo|")).toBe(null);
    expect(enter("1.|")).toBe(null);
    // inside the marker
    expect(enter("1|. foo")).toBe(null);
    expect(enter("  |- foo")).toBe(null);
    // a number too large to start a list on its own
    expect(enter("2024. was a year|")).toBe(null);
    // in a text that isn't a list
    expect(enter("- a\nfoo|")).toBe(null);
  });

  it("continues a long list past the numbers a list can start with", () => {
    const lines = Array.from({ length: 43 }, (_, i) => `${i + 1}. x`);
    expect(enter(`${lines.join("\n")}|`)?.text).toBe(
      `${lines.join("\n")}\n44. |`,
    );
  });

  it("handles RTL text (logical order)", () => {
    expect(enter("1. שלום|")?.text).toBe("1. שלום\n2. |");
    expect(enter("- مرحبا|")?.text).toBe("- مرحبا\n- |");
  });

  it("shifts the styles, the marker styled as the item's marker", () => {
    // "1. foo bar" with "1." red and "bar" bold
    const textStyles: TextStyles = [
      { start: 0, end: 2, color: "#f00" },
      { start: 7, end: 10, bold: true },
    ];
    const result = enter("1. foo| bar\n2. b", textStyles)!;
    expect(result.text).toBe("1. foo\n2. | bar\n3. b");
    // [0, 2) red; the new "2." red; " bar" moved; "3." (was "2.") unstyled
    expect(result.textStyles).toEqual([
      { start: 0, end: 2, color: "#f00" },
      { start: 7, end: 9, color: "#f00" },
      { start: 11, end: 14, bold: true },
    ]);
    // typing after the new marker gets the item's text style (plain here,
    // not the marker's red)
    expect(result.typingStyle).toEqual({});
  });

  it("gives typing in the new item the style of the item's text", () => {
    // "- foo" with "foo" bold and the marker plain
    const textStyles: TextStyles = [{ start: 2, end: 5, bold: true }];
    expect(enter("- foo|", textStyles)!.typingStyle).toEqual({ bold: true });
    // at the text's start: its first character, not the marker's space
    expect(enter("- |foo", textStyles)!.typingStyle).toEqual({ bold: true });
    // the caret's own typing style wins
    expect(enter("- foo|", textStyles, { italic: true })!.typingStyle).toEqual({
      italic: true,
    });
    // links don't carry on
    const linked: TextStyles = [{ start: 2, end: 5, link: "https://x.com" }];
    expect(enter("- foo|", linked)!.typingStyle).toEqual({});
  });

  it("re-keys the renumbered markers with the style of the ones they replace", () => {
    // "1. a\n9. b": "9" bold
    const textStyles: TextStyles = [{ start: 5, end: 6, bold: true }];
    const result = enter("1. a|\n9. b", textStyles)!;
    expect(result.text).toBe("1. a\n2. |\n3. b");
    expect(getStyleAt(result.textStyles, 9)).toEqual({ bold: true });
    expect(getStyleAt(result.textStyles, 10)).toEqual({});
  });
});

describe("typing at the start of an item's text", () => {
  // "• hello" with "hello" underlined and linked, the marker plain
  const textStyles: TextStyles = [
    { start: 2, end: 7, underline: true, link: "https://x.com" },
  ];
  const at = (text: string, start: number, end = start) =>
    getListItemInsertStyle(text, textStyles, { start, end, insert: "x" });

  it("gets the text's style, without its link", () => {
    expect(at("• hello", 2)).toEqual({ underline: true });
    // after an indentation and several spaces
    expect(
      getListItemInsertStyle(
        "a\n  1.  hello",
        [{ start: 8, end: 13, bold: true }],
        {
          start: 8,
          end: 8,
          insert: "x",
        },
      ),
    ).toEqual({ bold: true });
  });

  it("leaves every other edit to inherit as usual", () => {
    // in the text, in the marker, a selection, no list, an empty item
    expect(at("• hello", 3)).toBe(null);
    expect(at("• hello", 1)).toBe(null);
    expect(at("• hello", 2, 3)).toBe(null);
    expect(at("a hello", 2)).toBe(null);
    expect(at("• \nhello", 2)).toBe(null);
    expect(
      getListItemInsertStyle("• hello", null, {
        start: 2,
        end: 2,
        insert: "x",
      }),
    ).toBe(null);
  });
});

describe("Backspace at the start of an item's text", () => {
  /** Backspace at `|` */
  const backspace = (
    textWithCaret: string,
    textStyles: TextStyles | null = null,
  ) => {
    const caret = textWithCaret.indexOf("|");
    const text = textWithCaret.replace("|", "");
    const result = getListBackspaceEdits(text, textStyles, {
      start: caret,
      end: caret,
    });
    if (!result) {
      return null;
    }
    const next = applyListEdits(text, textStyles, result.edits);
    const { start } = result.selection;
    return {
      text: `${next.text.slice(0, start)}|${next.text.slice(start)}`,
      textStyles: next.textStyles,
    };
  };

  it("removes the marker and the spaces after it, keeping the indentation", () => {
    expect(backspace("• |abc")?.text).toBe("|abc");
    expect(backspace("a\n    ☑  |b")?.text).toBe("a\n    |b");
    expect(backspace("1. a\n2. |")?.text).toBe("1. a\n|");
  });

  it("renumbers the numbered items after it, counting on without it", () => {
    expect(backspace("1. a\n2. |b\n    1. x\n\n3. c\ntext\n4. d")?.text).toBe(
      "1. a\n|b\n    1. x\n\n2. c\ntext\n4. d",
    );
    // the renumbered number keeps its style
    const result = backspace("1. |a\n2. b", [
      { start: 5, end: 6, bold: true },
    ])!;
    expect(result.text).toBe("|a\n1. b");
    expect(result.textStyles).toEqual([{ start: 2, end: 3, bold: true }]);
  });

  it("is a plain Backspace anywhere else", () => {
    expect(backspace("• a|bc")).toBe(null);
    expect(backspace("•| abc")).toBe(null);
    expect(backspace("abc|")).toBe(null);
    expect(getListBackspaceEdits("• abc", null, { start: 2, end: 3 })).toBe(
      null,
    );
  });
});

describe("renumbering what Tab and Shift+Tab moved", () => {
  /** `previous` became `text` by moving the lines `[start, end]` touch */
  const reindent = (
    previous: string,
    text: string,
    start: number,
    end = start,
    textStyles: TextStyles | null = null,
  ) => {
    const edits = getListReindentEdits(previous, text, textStyles, {
      start,
      end,
    });
    return applyListEdits(text, textStyles, edits);
  };

  it("numbers the moved items at their new level, and the old level after them", () => {
    // Tab on "2. b"
    expect(reindent("1. a\n2. b\n3. c", "1. a\n    2. b\n3. c", 6).text).toBe(
      "1. a\n    1. b\n2. c",
    );
    // into a nested list that's there
    expect(
      reindent(
        "1. a\n    1. x\n2. b\n3. c",
        "1. a\n    1. x\n    2. b\n3. c",
        16,
      ).text,
    ).toBe("1. a\n    1. x\n    2. b\n2. c");
    // Shift+Tab out of one: the nested items after it start under it
    expect(
      reindent(
        "1. a\n    1. b\n    2. c\n2. d",
        "1. a\n1. b\n    2. c\n2. d",
        6,
      ).text,
    ).toBe("1. a\n2. b\n    1. c\n3. d");
  });

  it("numbers several moved lines per level, keeping each number's style", () => {
    // "1. a\n2. b\n3. c" with "3" bold, b and c moved
    const result = reindent(
      "1. a\n2. b\n3. c",
      "1. a\n    2. b\n    3. c",
      5,
      21,
      [{ start: 19, end: 20, bold: true }],
    );
    expect(result.text).toBe("1. a\n    1. b\n    2. c");
    expect(result.textStyles).toEqual([{ start: 19, end: 20, bold: true }]);
  });

  it("changes nothing for lines that aren't numbered", () => {
    expect(
      getListReindentEdits("• a\nb", "• a\n    b", null, { start: 6, end: 6 }),
    ).toEqual([]);
  });
});
