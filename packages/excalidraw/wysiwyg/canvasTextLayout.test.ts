import { getRenderEnvironment, newTextElement } from "@excalidraw/element";

import { CanvasTextLayout, getCanvasTextLines } from "./canvasTextLayout";
import * as nativeLine from "./measureNativeLine";

const graphemes = new Intl.Segmenter();
const layout = (
  value: string,
  rendered = value,
  align: "center" | "left" | "right" = "left",
  getLineWidth = (str: string) =>
    Array.from(graphemes.segment(str)).length * 10,
) => {
  const element = newTextElement({
    x: 0,
    y: 0,
    text: rendered,
    originalText: value,
    fontSize: 20,
    textAlign: align,
  });
  return new CanvasTextLayout(
    {
      ownerDocument: document,
      renderEnvironment: {
        ...getRenderEnvironment(),
        textMetrics: { getLineWidth },
      },
    },
    { ...element, width: 100 },
    graphemes,
  );
};

describe("canvas text layout", () => {
  it("maps saved rows to authored offsets with trimmed spaces and hard and soft breaks", () => {
    expect(
      getCanvasTextLines("\n  a  bcd \n\nz\n", "\n  a\nbc\nd\n\nz\n"),
    ).toEqual([
      { start: 0, end: 0, text: "" },
      { start: 1, end: 4, text: "  a" },
      { start: 6, end: 8, text: "bc" },
      { start: 8, end: 9, text: "d" },
      { start: 11, end: 11, text: "" },
      { start: 12, end: 13, text: "z" },
      { start: 14, end: 14, text: "" },
    ]);
  });

  it("keeps the original UTF-16 indices after the wrapper composed combining marks", () => {
    const text = layout("e\u0301 a\u0301b\u00a0xyz", "é\náb\nxyz");
    expect(text.rows.map(({ start, end }) => [start, end])).toEqual([
      [0, 2],
      [3, 6],
      [7, 10],
    ]);
    expect(text.hitTest(10, text.lineHeight)).toEqual({ offset: 5, row: 1 });
  });

  it("preserves the stop before an emoji next to a decomposed accent", () => {
    const text = layout("a🍕e\u0301 ☃️", "a\n🍕é\n☃️");
    expect(text.rows[1]).toEqual({ start: 1, end: 5, text: "🍕é" });
    expect(text.hitTest(0, text.lineHeight)).toEqual({ row: 1, offset: 1 });
    expect(text.hitTest(10, text.lineHeight)).toEqual({ row: 1, offset: 3 });
  });

  it("keeps later characters in place when a normalized mark wraps by itself", () => {
    // The dot below is composed before the acute, reversing their order.
    const text = layout("e\u0301\u0323xy", "ẹ\n\u0301\nx\ny");
    expect(text.rows[2]).toEqual({ start: 3, end: 4, text: "x" });
    expect(text.hitTest(10, 0).offset).toBe(3);
    // A single code point can also expand into two when normalized.
    expect(getCanvasTextLines("क़ x", "क\n़\nx")[2]).toEqual({
      start: 2,
      end: 3,
      text: "x",
    });
  });

  it("includes trailing spaces at hard line ends without selecting a word separator at a soft break", () => {
    const text = layout("ab  cd   \nef   ", "ab\ncd\nef");
    expect(text.endOfLine(0)).toBe(2);
    expect(text.endOfLine(1)).toBe(9);
    expect(text.endOfLine(2)).toBe(15);
  });

  it("has two hit targets at a soft break inside a word", () => {
    const text = layout("abcd", "ab\ncd");
    const above = text.hitTest(90, 0);
    const below = text.hitTest(0, text.lineHeight);
    expect(above).toEqual({ offset: 2, row: 0 });
    expect(below).toEqual({ offset: 2, row: 1 });
    expect(text.pointAt(above)).toEqual({ x: 20, y: 0 });
    expect(text.pointAt(below)).toEqual({ x: 0, y: text.lineHeight });
    expect(text.position(2)).toEqual(below);
    expect(text.position(2, 0)).toEqual(above);
  });

  it("shares kerning across the boundary of a pair", () => {
    const text = layout("AV", "AV", "left", (str) =>
      str === "AV" ? 16 : str.length * 10,
    );
    expect(text.pointAt(text.position(1))).toEqual({ x: 8, y: 0 });
    expect(text.hitTest(4.5, 0).offset).toBe(1);
    expect(text.selection(1, 2)).toEqual([{ left: 8, right: 16, top: 0 }]);
  });

  it("only lands on grapheme boundaries even for emoji and complex scripts", () => {
    const value = "e\u0301👨‍👩‍👧‍👦🇨🇿क्ष";
    const text = layout(value);
    const offsets = Array.from(graphemes.segment(value), ({ index }) => index);
    offsets.push(value.length);
    for (let i = 0; i < offsets.length; i++) {
      const target = text.hitTest(i * 10 + 3, 0);
      expect(target.offset).toBe(offsets[i]);
      expect(text.pointAt(target).x).toBe(i * 10);
    }
  });

  it("uses the canvas direction and scales partial bidi selections to the row advance", () => {
    // The second row paints the Hebrew letters in reverse order, then a
    // space and x. The native run is twice as wide as our 40 px canvas row.
    const native = vi
      .spyOn(nativeLine, "measureNativeLineCaretPositions")
      .mockReturnValue({
        left: 100,
        width: 80,
        positions: [140, 120, 100, 160, 180],
        spans: [
          { left: 120, right: 140 },
          { left: 100, right: 120 },
          { left: 140, right: 160 },
          { left: 160, right: 180 },
        ],
      });
    try {
      const text = layout("hi\nאב x");
      const top = text.lineHeight;
      expect(text.selection(0, 7)).toHaveLength(2);
      expect(native).not.toHaveBeenCalled();
      expect(text.pointAt(text.position(4))).toEqual({ x: 10, y: top });
      expect(native).toHaveBeenCalledWith(
        expect.objectContaining({ direction: "ltr", text: "אב x" }),
      );
      expect(text.selection(4, 7)).toEqual([
        { left: 0, right: 10, top },
        { left: 20, right: 40, top },
      ]);
      expect(text.hitTest(19, top, "character")).toEqual({ row: 1, offset: 3 });
      expect(native).toHaveBeenCalledTimes(1);
    } finally {
      native.mockRestore();
    }
  });

  it.each([
    ["left", 0],
    ["center", 35],
    ["right", 70],
  ] as const)("aligns a short %s row to its own advance", (align, x) => {
    const text = layout("0123456789\nabc", undefined, align);
    expect(text.pointAt(text.position(11))).toEqual({ x, y: text.lineHeight });
    expect(text.hitTest(x + 19, text.lineHeight).offset).toBe(13);
    expect(text.selection(11, 13)).toEqual([
      { left: x, right: x + 20, top: text.lineHeight },
    ]);
  });

  it("shows a selectable break on empty lines and no synthetic character inside a word", () => {
    const text = layout("ab\n\ncd", "a\nb\n\ncd");
    const lh = text.lineHeight;
    expect(text.selection(0, 5)).toEqual([
      { left: 0, right: 10, top: 0 },
      { left: 0, right: 10 + lh / 4, top: lh },
      { left: 0, right: lh / 4, top: 2 * lh },
      { left: 0, right: 10, top: 3 * lh },
    ]);
  });
});
