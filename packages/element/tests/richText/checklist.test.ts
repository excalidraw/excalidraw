import { FONT_FAMILY, getLineHeight } from "@excalidraw/common";

import { getLineListMarker } from "../../src/listMarker";
import { getChecklistBoxAtPoint } from "../../src/richText/hitTest";
import {
  alignWrappedText,
  positionRichTextLines,
} from "../../src/richText/layout";
import {
  applyListEdits,
  getChecklistBoxes,
  getChecklistTickEdits,
  getListEnterEdits,
  getListToggleEdits,
  getListToggleState,
} from "../../src/richText/lists";
import { getStyleAt } from "../../src/richText/styles";

import type { ListType } from "../../src/richText/lists";
import type { TextAlign, TextStyles } from "../../src/types";

const enter = (text: string, caret: number) => {
  const result = getListEnterEdits(text, null, { start: caret, end: caret });
  if (!result) {
    return null;
  }
  const next = applyListEdits(text, null, result.edits).text;
  const at = result.selection.start;
  return `${next.slice(0, at)}|${next.slice(at)}`;
};

const toggle = (text: string, type: ListType) => {
  const result = getListToggleEdits(text, null, type, null);
  return result ? applyListEdits(text, null, result.edits).text : null;
};

const tick = (
  text: string,
  range: { start: number; end: number },
  textStyles: TextStyles | null = null,
) => {
  const result = getChecklistTickEdits(text, textStyles, range);
  return (
    result && { ...applyListEdits(text, textStyles, result.edits), result }
  );
};

describe("checklist markers", () => {
  it("are a box, then at least one space, after any indentation", () => {
    expect(getLineListMarker("☐ todo")).toMatchObject({
      type: "checklist",
      start: 0,
      end: 1,
      contentStart: 2,
      checked: false,
    });
    expect(getLineListMarker("  ☑   done")).toMatchObject({
      type: "checklist",
      start: 2,
      end: 3,
      contentStart: 6,
      checked: true,
    });
    for (const line of ["☐todo", "☐", "a ☐ b", "☒ no"]) {
      expect(getLineListMarker(line)).toBe(null);
    }
    // the other markers aren't checklist items
    expect(getLineListMarker("- a")?.checked).toBe(null);
    expect(getLineListMarker("1. a")?.checked).toBe(null);
  });

  it("lists the boxes of a text", () => {
    expect(getChecklistBoxes("☐ a\nb\n  ☑ c\n• d")).toEqual([
      { offset: 0, checked: false },
      { offset: 8, checked: true },
    ]);
  });
});

describe("Enter in a checklist item", () => {
  it("continues it with an unticked box, keeping the indentation", () => {
    expect(enter("☐ a", 3)).toBe("☐ a\n☐ |");
    expect(enter("  ☑ done", 8)).toBe("  ☑ done\n  ☐ |");
    // in the middle of the item's text
    expect(enter("☑ ab", 3)).toBe("☑ a\n☐ |b");
  });

  it("ends the list on an empty item", () => {
    expect(enter("☐ a\n☐ ", 6)).toBe("☐ a\n|");
    expect(enter("☑ ", 2)).toBe("|");
  });

  it("is a plain line break inside the box", () => {
    expect(enter("☐ a", 0)).toBe(null);
  });
});

describe("the checklist toggle", () => {
  it("adds unticked boxes, skipping blank lines, then removes them", () => {
    expect(toggle("a\n\nb", "checklist")).toBe("☐ a\n\n☐ b");
    expect(getListToggleState("☐ a\n\n☑ b", "checklist", null)).toBe("on");
    expect(toggle("☐ a\n\n☑ b", "checklist")).toBe("a\n\nb");
  });

  it("converts the other lists, and keeps the ticks already there", () => {
    expect(toggle("• a\n1. b\n☑ c\nd", "checklist")).toBe("☐ a\n☐ b\n☑ c\n☐ d");
    expect(getListToggleState("☑ a\nb", "checklist", null)).toBe("mixed");
    expect(toggle("☑ a\n  ☐ b", "bullet")).toBe("• a\n  • b");
    expect(toggle("☑ a\n☐ b", "numbered")).toBe("1. a\n2. b");
  });
});

describe("ticking a checklist", () => {
  it("flips the item on the line of a caret, and only it", () => {
    expect(tick("☐ a\n☐ b", { start: 2, end: 2 })?.text).toBe("☑ a\n☐ b");
    expect(tick("☑ a\n☐ b", { start: 4, end: 4 })?.text).toBe("☑ a\n☑ b");
    expect(tick("☑ a\n☐ b", { start: 0, end: 0 })?.text).toBe("☐ a\n☐ b");
  });

  it("ticks every item a selection touches, unless they're all ticked", () => {
    expect(tick("☑ a\n☐ b\nc", { start: 0, end: 9 })?.text).toBe("☑ a\n☑ b\nc");
    expect(tick("☑ a\n☑ b\nc", { start: 0, end: 9 })?.text).toBe("☐ a\n☐ b\nc");
  });

  it("does nothing outside a checklist", () => {
    expect(tick("• a\nb", { start: 0, end: 5 })).toBe(null);
  });

  it("keeps the offsets, the selection and the box's style", () => {
    const textStyles: TextStyles = [
      { start: 0, end: 1, bold: true },
      { start: 2, end: 3, italic: true },
    ];
    const result = tick("☐ a", { start: 3, end: 2 }, textStyles)!;
    expect(result.text).toBe("☑ a");
    expect(result.result.selection).toEqual({ start: 2, end: 3 });
    expect(result.textStyles).toEqual(textStyles);
    expect(getStyleAt(result.textStyles, 0)).toEqual({ bold: true });
  });
});

describe("the checklist box under a point", () => {
  const fontFamily = FONT_FAMILY.Excalifont;
  const base = {
    fontSize: 20,
    fontFamily,
    lineHeight: getLineHeight(fontFamily),
  };
  // (10px a character in tests, 25px a line)
  const hit = (
    text: string,
    x: number,
    y: number,
    textAlign: TextAlign = "left",
    boxWidth = 100,
  ) =>
    getChecklistBoxAtPoint(
      positionRichTextLines(text, alignWrappedText(text, text)!, null, base),
      text,
      textAlign,
      boxWidth,
      x,
      y,
    );

  it("is the box character's own glyph box", () => {
    const text = "☐ ab\n  ☑ c";
    expect(hit(text, 5, 12)).toEqual({ offset: 0, checked: false });
    expect(hit(text, 25, 40)).toEqual({ offset: 7, checked: true });
    // the space after it, the item's text, the indentation before it
    expect(hit(text, 15, 12)).toBe(null);
    expect(hit(text, 35, 12)).toBe(null);
    expect(hit(text, 5, 40)).toBe(null);
    // below the text
    expect(hit(text, 25, 60)).toBe(null);
  });

  it("follows the line's alignment", () => {
    // "☐ ab" is 40 wide, centered in 100: from 30
    expect(hit("☐ ab", 5, 12, "center")).toBe(null);
    expect(hit("☐ ab", 35, 12, "center")).toEqual({
      offset: 0,
      checked: false,
    });
    expect(hit("☐ ab", 65, 12, "right")).toEqual({
      offset: 0,
      checked: false,
    });
  });

  it("isn't a box that isn't a marker", () => {
    expect(hit("a ☐ b", 25, 12)).toBe(null);
  });
});
