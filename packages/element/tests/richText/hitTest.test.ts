import {
  FONT_FAMILY,
  getFontString,
  getLineHeight,
  getRunFontString,
} from "@excalidraw/common";

import {
  getCaretRect,
  getOffsetAtPoint,
  getSelectionRects,
  getTextLinkAtPoint,
} from "../../src/richText/hitTest";
import { getGraphemeBoundaries } from "../../src/richText/graphemes";
import {
  alignWrappedText,
  getLineX,
  positionRichTextLines,
  wrapTextElement,
} from "../../src/richText/layout";
import {
  charWidth,
  setCustomTextMetricsProvider,
} from "../../src/textMeasurements";

import type { RichTextLayout } from "../../src/richText/layout";
import type { FontString, TextAlign, TextStyles } from "../../src/types";

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const lineHeight = getLineHeight(fontFamily);
const base = { fontSize, fontFamily, lineHeight };
/** 25 */
const lineHeightPx = fontSize * lineHeight;

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

/** weight- and size-aware, so bold and size tests can't pass vacuously (§15) */
const installProvider = (kerning = false) => {
  setCustomTextMetricsProvider({
    getLineWidth: (text, font) =>
      (text.length * 10 - (kerning ? text.split("ab").length - 1 : 0) * 2) *
      (/bold/.test(font) ? 1.5 : 1) *
      (sizeOf(font) / 20),
  });
};

const FONTS = [
  getFontString(base),
  getRunFontString({ ...base, bold: true }),
  getRunFontString({ ...base, fontSize: 80 }),
] as FontString[];

const clearCharWidths = () =>
  FONTS.forEach((font) => charWidth.clearCache(font));

beforeEach(() => {
  clearCharWidths();
  installProvider();
});

afterEach(() => {
  setCustomTextMetricsProvider(undefined);
  clearCharWidths();
});

/** the layout of `source`, unwrapped (only its hard breaks) */
const layoutOf = (source: string, styles: TextStyles | null = null) =>
  positionRichTextLines(
    source,
    alignWrappedText(source, source)!,
    styles,
    base,
  );

/** the layout of `source`, wrapped at `maxWidth` as the element would be */
const wrappedLayoutOf = (
  source: string,
  styles: TextStyles | null,
  maxWidth: number,
) => {
  const wrapped = wrapTextElement(base, source, styles, maxWidth);
  return positionRichTextLines(
    source,
    alignWrappedText(source, wrapped)!,
    styles,
    base,
  );
};

const offsetAt = (
  layout: RichTextLayout,
  x: number,
  y: number,
  textAlign: TextAlign = "left",
  boxWidth = layout.width,
) => getOffsetAtPoint(layout, textAlign, boxWidth, x, y);

describe("getOffsetAtPoint", () => {
  it("finds the nearest grapheme boundary on the line", () => {
    const layout = layoutOf("hello");
    expect(offsetAt(layout, 23, 10).offset).toBe(2);
    expect(offsetAt(layout, 26, 10).offset).toBe(3);
    // a tie goes to the earlier boundary
    expect(offsetAt(layout, 25, 10).offset).toBe(2);
    expect(offsetAt(layout, -5, 10).offset).toBe(0);
    expect(offsetAt(layout, 500, 10)).toEqual({
      offset: 5,
      affinity: "downstream",
    });
  });

  it("measures each run in its own font", () => {
    // "a" is 15 wide in bold, "b" 10: boundaries at 0, 15, 30, 40, 50
    const layout = layoutOf("aabb", [{ start: 0, end: 2, bold: true }]);
    expect(offsetAt(layout, 7, 10).offset).toBe(0);
    expect(offsetAt(layout, 8, 10).offset).toBe(1);
    expect(offsetAt(layout, 31, 10).offset).toBe(2);
    expect(offsetAt(layout, 36, 10).offset).toBe(3);
    expect(offsetAt(layout, 46, 10).offset).toBe(4);
  });

  it("finds the line by its own top and height", () => {
    // lines 100, 25 and 25 high
    const layout = layoutOf("aa\nbb\ncc", [{ start: 0, end: 2, fontScale: 4 }]);
    expect(layout.lines.map(({ top }) => top)).toEqual([0, 100, 125]);

    // in the large line, "a" is 40 wide
    expect(offsetAt(layout, 45, 99).offset).toBe(1);
    expect(offsetAt(layout, 12, 100).offset).toBe(4);
    expect(offsetAt(layout, 12, 124.9).offset).toBe(4);
    expect(offsetAt(layout, 12, 125).offset).toBe(7);
    // above and below the text: the first and the last line
    expect(offsetAt(layout, 45, -20).offset).toBe(1);
    expect(offsetAt(layout, 12, 1000).offset).toBe(7);
  });

  it("puts an empty line's caret at its start", () => {
    const layout = layoutOf("ab\n\ncd");
    expect(offsetAt(layout, 50, lineHeightPx * 1.5)).toEqual({
      offset: 3,
      affinity: "downstream",
    });
  });

  it("offsets by the line's alignment", () => {
    // "ab" is 20 wide, in a 100 wide box
    const layout = layoutOf("ab");
    expect(offsetAt(layout, 40, 10, "center", 100).offset).toBe(0);
    expect(offsetAt(layout, 49, 10, "center", 100).offset).toBe(1);
    expect(offsetAt(layout, 69, 10, "center", 100).offset).toBe(2);
    expect(offsetAt(layout, 81, 10, "right", 100).offset).toBe(0);
    expect(offsetAt(layout, 91, 10, "right", 100).offset).toBe(1);
  });

  it("never lands inside a grapheme cluster", () => {
    // one cluster of 8 code units, 80 wide, then "a"
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
    const layout = layoutOf(`${family}a`);
    expect(offsetAt(layout, 30, 10).offset).toBe(0);
    expect(offsetAt(layout, 50, 10).offset).toBe(family.length);
    expect(offsetAt(layout, 86, 10).offset).toBe(family.length + 1);
  });

  it("lands after a soft-wrapped line's dropped space, upstream, past its end", () => {
    // "aaa bbb" wraps at 50: "aaa" (and its dropped " "), then "bbb"
    const layout = wrappedLayoutOf("aaa bbb", null, 50);
    expect(layout.lines.map(({ start, end, hangEnd }) => [start, end, hangEnd]))
      .toMatchInlineSnapshot(`
        [
          [
            0,
            3,
            4,
          ],
          [
            4,
            7,
            7,
          ],
        ]
      `);
    expect(offsetAt(layout, 200, 10)).toEqual({
      offset: 4,
      affinity: "upstream",
    });
    expect(offsetAt(layout, 29, 10)).toEqual({
      offset: 3,
      affinity: "downstream",
    });
    expect(offsetAt(layout, 0, lineHeightPx + 10)).toEqual({
      offset: 4,
      affinity: "downstream",
    });
  });
});

describe("getCaretRect", () => {
  it("is on the caret's line, at its x", () => {
    const layout = layoutOf("aa\nbb\ncc", [{ start: 0, end: 2, fontScale: 4 }]);
    const [first, second, third] = layout.lines;

    expect(getCaretRect(layout, "left", 100, 1, "downstream")).toEqual({
      x: 40,
      top: 0,
      height: 100,
      baseline: first.baseline,
    });
    // at the "\n": the end of its line
    expect(getCaretRect(layout, "left", 100, 2, "downstream").x).toBe(80);
    expect(getCaretRect(layout, "left", 100, 4, "downstream")).toEqual({
      x: 10,
      top: 100,
      height: 25,
      baseline: second.baseline,
    });
    expect(getCaretRect(layout, "left", 100, 8, "downstream")).toEqual({
      x: 20,
      top: 125,
      height: 25,
      baseline: third.baseline,
    });
    // past the text: the end of the last line
    expect(getCaretRect(layout, "left", 100, 50, "downstream").x).toBe(20);
  });

  it("shows a soft break's offset on the line its affinity says", () => {
    const layout = wrappedLayoutOf("aaa bbb", null, 50);

    // after the dropped space, at the end of the first line
    expect(getCaretRect(layout, "left", 50, 4, "upstream")).toMatchObject({
      x: 40,
      top: 0,
    });
    // at the start of the next
    expect(getCaretRect(layout, "left", 50, 4, "downstream")).toMatchObject({
      x: 0,
      top: lineHeightPx,
    });
  });

  it("offsets by the line's alignment", () => {
    const layout = layoutOf("ab\nabcd");
    expect(getCaretRect(layout, "center", 100, 1, "downstream").x).toBe(50);
    expect(getCaretRect(layout, "right", 100, 3, "downstream").x).toBe(60);
  });

  it("measures within a run's metric segment, as the layout places it", () => {
    // "ab" kerns 2px tighter: across the color change, as the canvas draws it
    installProvider(true);
    const layout = layoutOf("abcd", [{ start: 1, end: 3, color: "red" }]);
    const run = layout.lines[0].runs[1];
    expect([run.x, run.x + run.width]).toEqual([10, 28]);

    expect(getCaretRect(layout, "left", 100, 2, "downstream").x).toBe(18);
    expect(getOffsetAtPoint(layout, "left", 100, 19, 10).offset).toBe(2);
  });

  it("round-trips every caret offset of a wrapped, styled text", () => {
    const source = "lorem ipsum  dolor\n\nsit amet, consectetur adip";
    const styles: TextStyles = [
      { start: 2, end: 9, bold: true },
      { start: 20, end: 24, fontScale: 4 },
      { start: 30, end: 33, color: "red" },
    ];
    for (const textAlign of ["left", "center", "right"] as const) {
      const layout = wrappedLayoutOf(source, styles, 90);
      expect(layout.lines.length).toBeGreaterThan(4);
      const boxWidth = 120;
      for (const offset of getGraphemeBoundaries(source)) {
        for (const affinity of ["upstream", "downstream"] as const) {
          const rect = getCaretRect(
            layout,
            textAlign,
            boxWidth,
            offset,
            affinity,
          );
          const hit = getOffsetAtPoint(
            layout,
            textAlign,
            boxWidth,
            rect.x,
            rect.top + rect.height / 2,
          );
          expect(hit.offset).toBe(offset);
          // an offset where a soft break leaves its line comes back with
          // the line it was shown on
          const shownOn = layout.lines.findIndex(({ top }) => top === rect.top);
          const softBreak =
            !layout.lines[shownOn].hardBreak &&
            offset === layout.lines[shownOn].hangEnd &&
            shownOn < layout.lines.length - 1;
          expect(hit.affinity).toBe(softBreak ? "upstream" : "downstream");
        }
      }
    }
  });
});

describe("getSelectionRects", () => {
  it("paints a box per line, the line's height", () => {
    const layout = layoutOf("aa\nbb\ncc", [{ start: 0, end: 2, fontScale: 4 }]);

    expect(getSelectionRects(layout, "left", 100, 1, 4)).toEqual([
      { x: 40, y: 0, width: 40, height: 100 },
      { x: 0, y: 100, width: 10, height: 25 },
    ]);
    // either way round
    expect(getSelectionRects(layout, "left", 100, 4, 1)).toEqual(
      getSelectionRects(layout, "left", 100, 1, 4),
    );
    expect(getSelectionRects(layout, "left", 100, 3, 3)).toEqual([]);
  });

  it("offsets by the line's alignment", () => {
    const layout = layoutOf("ab\nabcd");
    expect(getSelectionRects(layout, "center", 100, 0, 5)).toEqual([
      { x: 40, y: 0, width: 20, height: lineHeightPx },
      { x: 30, y: lineHeightPx, width: 20, height: lineHeightPx },
    ]);
  });

  it("paints an empty line inside the selection by its width", () => {
    const layout = layoutOf("a\n\nb");
    const spaceWidth = layout.lines[1].width;
    expect(spaceWidth).toBe(10);

    expect(getSelectionRects(layout, "left", 100, 0, 4)).toEqual([
      { x: 0, y: 0, width: 10, height: lineHeightPx },
      { x: 0, y: lineHeightPx, width: spaceWidth, height: lineHeightPx },
      { x: 0, y: lineHeightPx * 2, width: 10, height: lineHeightPx },
    ]);
    // ending at the empty line's start doesn't select it
    expect(getSelectionRects(layout, "left", 100, 0, 2)).toHaveLength(1);
    // a last empty line is selected from the "\n" before it
    const trailing = layoutOf("a\n");
    expect(getSelectionRects(trailing, "left", 100, 1, 2)).toEqual([
      { x: 0, y: lineHeightPx, width: 10, height: lineHeightPx },
    ]);
  });

  it("covers the whitespace dropped at a wrap", () => {
    const layout = wrappedLayoutOf("aaa bbb", null, 50);
    expect(getSelectionRects(layout, "left", 50, 2, 5)).toEqual([
      { x: 20, y: 0, width: 20, height: lineHeightPx },
      { x: 0, y: lineHeightPx, width: 10, height: lineHeightPx },
    ]);
    expect(getLineX(layout.lines[0], "left", 50)).toBe(0);
  });
});

describe("getTextLinkAtPoint", () => {
  const link = "https://example.com";

  it("finds the link whose glyphs are under the point", () => {
    // "aaa " 0-40, "bb" 40-60, "b" (bold) 60-75, " ccc" 75-115
    const layout = layoutOf("aaa bbb ccc\nddd", [
      { start: 4, end: 6, link },
      { start: 6, end: 7, link, bold: true },
    ]);
    expect(getTextLinkAtPoint(layout, "left", 200, 39, 10)).toBeNull();
    expect(getTextLinkAtPoint(layout, "left", 200, 40, 10)).toEqual({
      offset: 4,
      link,
    });
    expect(getTextLinkAtPoint(layout, "left", 200, 70, 0)).toEqual({
      offset: 6,
      link,
    });
    expect(getTextLinkAtPoint(layout, "left", 200, 75, 10)).toBeNull();
    // on the next line, above and below the text
    expect(getTextLinkAtPoint(layout, "left", 200, 45, 30)).toBeNull();
    expect(getTextLinkAtPoint(layout, "left", 200, 45, -1)).toBeNull();
    expect(
      getTextLinkAtPoint(layout, "left", 200, 45, lineHeightPx * 2),
    ).toBeNull();
  });

  it("follows the line's alignment", () => {
    const layout = layoutOf("ab", [{ start: 1, end: 2, link }]);
    // centered in 100: "ab" spans 40-60, its link 50-60
    expect(getTextLinkAtPoint(layout, "center", 100, 45, 10)).toBeNull();
    expect(getTextLinkAtPoint(layout, "center", 100, 55, 10)).toEqual({
      offset: 1,
      link,
    });
  });

  it("never hits the whitespace hanging at a wrap", () => {
    const layout = wrappedLayoutOf("aaa bbb", [{ start: 0, end: 7, link }], 50);
    // "aaa" 0-30, its dropped space 30-40
    expect(getTextLinkAtPoint(layout, "left", 50, 20, 10)).toEqual({
      offset: 0,
      link,
    });
    expect(getTextLinkAtPoint(layout, "left", 50, 35, 10)).toBeNull();
  });
});
