import {
  applyListEdits,
  getListToggleEdits,
  getListToggleState,
} from "../../src/richText/lists";
import { getStyleAt } from "../../src/richText/styles";

import type { ListType } from "../../src/richText/lists";
import type { TextStyles } from "../../src/types";

/**
 * Toggles over the selection between the `|`s (one `|`: a caret; none: the
 * whole text). Returns the text with the selection after it marked.
 */
const toggle = (
  textWithSelection: string,
  type: ListType,
  textStyles: TextStyles | null = null,
) => {
  const marks = [...textWithSelection.matchAll(/\|/g)].map(
    (match, i) => match.index! - i,
  );
  const text = textWithSelection.replace(/\|/g, "");
  const range = marks.length
    ? { start: marks[0], end: marks[marks.length - 1] }
    : null;
  const result = getListToggleEdits(text, textStyles, type, range);
  if (!result) {
    return null;
  }
  const next = applyListEdits(text, textStyles, result.edits);
  const { start, end } = result.selection;
  return {
    text: range
      ? start === end
        ? `${next.text.slice(0, start)}|${next.text.slice(start)}`
        : `${next.text.slice(0, start)}|${next.text.slice(
            start,
            end,
          )}|${next.text.slice(end)}`
      : next.text,
    textStyles: next.textStyles,
  };
};

describe("toggling lists", () => {
  it("adds bullets to every line the selection touches", () => {
    expect(toggle("a|b\nc|d\ne", "bullet")?.text).toBe("• a|b\n• c|d\ne");
    // a caret: its line
    expect(toggle("a\nb|", "bullet")?.text).toBe("a\n• b|");
    // the whole text
    expect(toggle("a\nb", "bullet")?.text).toBe("• a\n• b");
  });

  it("leaves out a line the selection only reaches the start of", () => {
    // (a selection starting where a marker goes starts after it)
    expect(toggle("|a\n|b", "bullet")?.text).toBe("• |a\n|b");
  });

  it("numbers 1..n, per indentation level", () => {
    expect(toggle("|a\nb\nc|", "numbered")?.text).toBe("1. |a\n2. b\n3. c|");
    expect(toggle("a\n    b\n    c\nd", "numbered")?.text).toBe(
      "1. a\n    1. b\n    2. c\n2. d",
    );
  });

  it("removes the markers when every line is an item of the type", () => {
    expect(toggle("|• a\n- b|", "bullet")?.text).toBe("|a\nb|");
    expect(toggle("1. a\n  2)   b", "numbered")?.text).toBe("a\n  b");
    // a caret in the marker goes to where the text starts
    expect(toggle("1|. a", "numbered")?.text).toBe("|a");
  });

  it("adds to the lines that aren't items when some are", () => {
    expect(toggle("|- a\nb|", "bullet")?.text).toBe("|- a\n• b|");
    // numbers are made to count
    expect(toggle("|1. a\nb\n7. c|", "numbered")?.text).toBe(
      "|1. a\n2. b\n3. c|",
    );
  });

  it("counts on from the numbered item above, at each level", () => {
    expect(toggle("1. a\n2. b\nc|", "numbered")?.text).toBe(
      "1. a\n2. b\n3. c|",
    );
    expect(toggle("1. a\n\n|b\n    c\nd|", "numbered")?.text).toBe(
      "1. a\n\n2. |b\n    1. c\n3. d|",
    );
    expect(toggle("1. a\n    1. x\n    |y", "numbered")?.text).toBe(
      "1. a\n    1. x\n    2. |y",
    );
    // not from another list, or past a line that isn't an item
    expect(toggle("1. a\n• b\nc|", "numbered")?.text).toBe("1. a\n• b\n1. c|");
    expect(toggle("1. a\ntext\nc|", "numbered")?.text).toBe(
      "1. a\ntext\n1. c|",
    );
  });

  it("renumbers the numbered items after the lines it toggles", () => {
    // off, or converted: the items after count on without them
    expect(toggle("1. a\n2. |b\n3. c", "numbered")?.text).toBe(
      "1. a\n|b\n2. c",
    );
    expect(toggle("1. a\n2. |b\n3. c", "bullet")?.text).toBe(
      "1. a\n• |b\n2. c",
    );
    expect(toggle("1. a\n|2. b\n3. c|\n4. d", "checklist")?.text).toBe(
      "1. a\n☐ |b\n☐ c|\n2. d",
    );
    // on: they count on from them
    expect(toggle("1. a\n• |b\n2. c", "numbered")?.text).toBe(
      "1. a\n2. |b\n3. c",
    );
    // at each level the toggle touched, past blank and nested lines (a
    // nested list under a toggled line still starts under it)
    expect(
      toggle("1. a\n    1. x\n    2. |y\n\n2. b|\n    1. z\n3. c", "bullet")
        ?.text,
    ).toBe("1. a\n    1. x\n    • |y\n\n• b|\n    1. z\n2. c");
    expect(
      toggle("1. a\n    1. x\n    2. |y\n    3. z\n2. b", "numbered")?.text,
    ).toBe("1. a\n    1. x\n    |y\n    2. z\n2. b");
    // only around numbered lines: lists the toggle didn't number stay apart
    expect(toggle("1. a\n• |b\n1. c", "bullet")?.text).toBe("1. a\n|b\n1. c");
    // the list ends at a line that isn't an item
    expect(toggle("1. a\n2. |b\ntext\n5. c", "numbered")?.text).toBe(
      "1. a\n|b\ntext\n5. c",
    );
  });

  it("keeps the renumbered numbers' styles, and maps the selection", () => {
    // "1. a\n2. b\n3. c": "3" bold
    const result = toggle("1. a\n|2. b\n3. c", "numbered", [
      { start: 10, end: 11, bold: true },
    ])!;
    expect(result.text).toBe("1. a\n|b\n2. c");
    expect(getStyleAt(result.textStyles, 7)).toEqual({ bold: true });
    expect(getStyleAt(result.textStyles, 8)).toEqual({});
  });

  it("converts the other type's markers", () => {
    expect(toggle("- a\n• b", "numbered")?.text).toBe("1. a\n2. b");
    expect(toggle("1. a\n2) b", "bullet")?.text).toBe("• a\n• b");
  });

  it("skips empty lines, unless there's nothing else", () => {
    expect(toggle("|a\n\n  \nb|", "numbered")?.text).toBe("1. |a\n\n  \n2. b|");
    expect(toggle("a\n|\nb", "bullet")?.text).toBe("a\n• |\nb");
  });

  it("works on RTL text (logical order)", () => {
    expect(toggle("שלום\nעולם", "numbered")?.text).toBe("1. שלום\n2. עולם");
    expect(toggle("1. שלום\n2. עולם", "numbered")?.text).toBe("שלום\nעולם");
  });

  it("shifts the styles, a new marker styled as its line's first character", () => {
    // "ab\ncd": "b" bold, "cd" red and underlined
    const textStyles: TextStyles = [
      { start: 1, end: 2, bold: true },
      { start: 3, end: 5, color: "#f00", underline: true },
    ];
    const result = toggle("ab\ncd", "bullet", textStyles)!;
    expect(result.text).toBe("• ab\n• cd");
    expect(result.textStyles).toEqual([
      { start: 3, end: 4, bold: true },
      // the marker red, but not underlined
      { start: 5, end: 7, color: "#f00" },
      { start: 7, end: 9, color: "#f00", underline: true },
    ]);
    // and back
    expect(toggle(result.text, "bullet", result.textStyles)).toEqual({
      text: "ab\ncd",
      textStyles: [
        { start: 1, end: 2, bold: true },
        { start: 3, end: 5, color: "#f00", underline: true },
      ],
    });
  });

  it("converts a marker in the style of the one it replaces", () => {
    // "- a": "-" bold
    const result = toggle("- a", "numbered", [
      { start: 0, end: 1, bold: true },
    ])!;
    expect(result.text).toBe("1. a");
    expect(getStyleAt(result.textStyles, 0)).toEqual({ bold: true });
    expect(getStyleAt(result.textStyles, 3)).toEqual({});
  });

  it("changes nothing when there's nothing to change", () => {
    expect(
      getListToggleEdits("1. a", null, "numbered", null, { remove: false }),
    ).toBe(null);
    expect(
      getListToggleEdits("a", null, "bullet", null, { remove: true }),
    ).toBe(null);
  });
});

describe("list toggle state", () => {
  it("is on, off or mixed over the lines a toggle acts on", () => {
    expect(getListToggleState("- a\n• b", "bullet", null)).toBe("on");
    expect(getListToggleState("- a\nb", "bullet", null)).toBe("mixed");
    expect(getListToggleState("- a\nb", "numbered", null)).toBe("off");
    expect(getListToggleState("- a\nb", "bullet", { start: 0, end: 0 })).toBe(
      "on",
    );
    expect(getListToggleState("- a\nb", "bullet", { start: 5, end: 5 })).toBe(
      "off",
    );
    // empty lines don't count
    expect(getListToggleState("1. a\n\n2. b", "numbered", null)).toBe("on");
    // a number too large to start a list isn't an item
    expect(getListToggleState("2024. a", "numbered", null)).toBe("off");
  });
});
