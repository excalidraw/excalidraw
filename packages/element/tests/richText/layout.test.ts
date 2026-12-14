import {
  FONT_FAMILY,
  getFontString,
  getLineHeight,
  getRunFontString,
  getVerticalOffset,
} from "@excalidraw/common";

import { newTextElement } from "../../src/newElement";
import {
  alignWrappedText,
  breakRichTextLines,
  computeTextElementLayout,
  createStyledMeasurer,
  getLineOffsetX,
  getLineX,
  getTextElementLayout,
  measureTextElement,
  positionRichTextLines,
  wrapTextElement,
} from "../../src/richText/layout";
import {
  applyTextEdit,
  getInsertStyle,
  normalizeTextStyles,
} from "../../src/richText/styles";
import {
  charWidth,
  getTextMetricsEpoch,
  measureText,
  setCustomTextMetricsProvider,
} from "../../src/textMeasurements";
import { getWrappedTextLines, wrapText } from "../../src/textWrapping";

import { createRandom } from "./random";

import type {
  ExcalidrawTextElement,
  FontString,
  TextStyleRange,
  TextStyles,
} from "../../src/types";

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const lineHeight = getLineHeight(fontFamily);
const base = { fontSize, fontFamily };
const baseWithLineHeight = { fontSize, fontFamily, lineHeight };

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

/** weight- and size-aware, so bold tests can't pass vacuously (§15) */
const installProvider = () => {
  setCustomTextMetricsProvider({
    getLineWidth: (text, font) =>
      text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
  });
};

const FONTS = [
  getFontString(base),
  getRunFontString({ ...base, bold: true }),
  getRunFontString({ ...base, italic: true }),
  getRunFontString({ ...base, bold: true, italic: true }),
  ...[10, 30, 40, 60].map((size) =>
    getRunFontString({ ...base, fontSize: size }),
  ),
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

const createText = (
  text: string,
  textStyles?: TextStyles | null,
  extra: Partial<ExcalidrawTextElement> = {},
): ExcalidrawTextElement => {
  const element = newTextElement({
    x: 0,
    y: 0,
    text,
    fontSize,
    fontFamily,
  });
  return {
    ...element,
    ...(textStyles !== undefined ? { textStyles } : {}),
    ...extra,
  };
};

describe("createStyledMeasurer", () => {
  it("measures each run in its own font", () => {
    const source = "aaa bbb ccc";
    const measurer = createStyledMeasurer(
      source,
      [{ start: 4, end: 7, bold: true }],
      base,
    );
    expect(measurer.width("aaa ", 0)).toBe(40);
    expect(measurer.width("bbb", 4)).toBe(45);
    expect(measurer.width("aaa bbb ccc", 0)).toBe(40 + 45 + 40);
    expect(measurer.width("b c", 6)).toBe(15 + 20);
    expect(measurer.char("b", 5)).toBe(15);
    expect(measurer.char("c", 8)).toBe(10);
  });

  it("a paint-only text measures like an unstyled one", () => {
    const source = "hello colorful world";
    const measurer = createStyledMeasurer(
      source,
      [
        { start: 0, end: 5, color: "#f00" },
        { start: 6, end: 14, underline: true },
      ],
      base,
    );
    expect(measurer.width(source, 0)).toBe(source.length * 10);
    expect(measurer.width("lo col", 3)).toBe(60);
  });

  it("doesn't split on a link (a paint key, D8)", () => {
    const source = "see the docs here";
    const measurer = createStyledMeasurer(
      source,
      [{ start: 8, end: 12, link: "https://example.com" }],
      base,
    );
    expect(measurer.width(source, 0)).toBe(source.length * 10);
    expect(measurer.width("e do", 6)).toBe(40);
  });

  it("throws in tests when a piece isn't the source at its offset", () => {
    const measurer = createStyledMeasurer(
      "abc",
      [{ start: 0, end: 1, bold: true }],
      base,
    );
    expect(() => measurer.width("bc", 0)).toThrow();
  });
});

describe("breakRichTextLines", () => {
  it("bold wraps earlier than unbolded", () => {
    const source = "aaa bbb ccc";
    const font = getFontString(base);
    expect(wrapText(source, font, 80)).toBe("aaa bbb\nccc");
    expect(
      breakRichTextLines(
        source,
        [{ start: 4, end: 7, bold: true }],
        base,
        80,
      ).map((line) => line.text),
    ).toEqual(["aaa", "bbb", "ccc"]);
  });

  it("splits only hard breaks for a null width", () => {
    expect(
      breakRichTextLines(
        "aaa bbb\nccc",
        [{ start: 4, end: 7, bold: true }],
        base,
        null,
      ),
    ).toEqual([
      { text: "aaa bbb", start: 0, end: 7 },
      { text: "ccc", start: 8, end: 11 },
    ]);
  });

  it("a linked text wraps exactly like an unstyled one", () => {
    const source = "the quick brown fox jumps over the lazy dog";
    const styles: TextStyles = [
      { start: 4, end: 19, link: "https://example.com" },
    ];
    for (const maxWidth of [0, 30, 55, 90, 140, 500]) {
      expect(breakRichTextLines(source, styles, base, maxWidth)).toEqual(
        getWrappedTextLines(source, getFontString(base), maxWidth),
      );
    }
  });

  it("a color-only text wraps exactly like an unstyled one", () => {
    const source = "the quick brown fox jumps over the lazy dog";
    const styles: TextStyles = [{ start: 4, end: 15, color: "#f00" }];
    for (const maxWidth of [0, 30, 55, 90, 140, 500]) {
      expect(breakRichTextLines(source, styles, base, maxWidth)).toEqual(
        getWrappedTextLines(source, getFontString(base), maxWidth),
      );
    }
  });
});

describe("alignWrappedText", () => {
  it("aligns soft breaks, dropped spaces and indented hard lines", () => {
    const source = "aaa   bbb\n  ccc ";
    expect(alignWrappedText(source, "aaa\nbbb\n  ccc")).toEqual([
      { start: 0, end: 3, hangEnd: 6, hardBreak: false },
      { start: 6, end: 9, hangEnd: 9, hardBreak: true },
      { start: 10, end: 15, hangEnd: 16, hardBreak: false },
    ]);
  });

  it("aligns empty lines", () => {
    expect(alignWrappedText("a\n\nb\n", "a\n\nb\n")).toEqual([
      { start: 0, end: 1, hangEnd: 1, hardBreak: true },
      { start: 2, end: 2, hangEnd: 2, hardBreak: true },
      { start: 3, end: 4, hangEnd: 4, hardBreak: true },
      { start: 5, end: 5, hangEnd: 5, hardBreak: false },
    ]);
  });

  it("returns null for text that isn't a wrapping of the source", () => {
    expect(alignWrappedText("hello world", "hello\nword")).toBeNull();
    expect(alignWrappedText("hello world", "hello")).toBeNull();
    expect(alignWrappedText("hello", "hello\nworld")).toBeNull();
    // non-NFC source, NFC text
    expect(alignWrappedText("é", "é")).toBeNull();
  });

  it("round-trips getWrappedTextLines on random text and widths", () => {
    const random = createRandom(7);
    const pieces = [
      "a",
      "bb",
      "ccc",
      "W",
      " ",
      "   ",
      "\n",
      "\n\n",
      "-",
      "世界",
      "😀",
      "👨‍👩‍👧‍👦",
      "é",
      "longlonglongword",
    ];
    const font = getFontString(base);
    for (let i = 0; i < 2000; i++) {
      let source = "";
      const count = random.int(0, 20);
      for (let j = 0; j < count; j++) {
        source += random.pick(pieces);
      }
      const maxWidth = random.int(0, 200);
      // half of them wrapped with random bold and scaled runs
      const styles: TextStyleRange[] = [];
      if (source.length && random.next() < 0.5) {
        for (let k = random.int(1, 3); k > 0; k--) {
          const a = random.int(0, source.length);
          const b = random.int(0, source.length);
          styles.push({
            start: Math.min(a, b),
            end: Math.max(a, b),
            ...(random.next() < 0.5 ? { bold: true } : { fontScale: 2 }),
          });
        }
      }
      const normalized = normalizeTextStyles(styles, source);
      const lines = normalized
        ? breakRichTextLines(source, normalized, base, maxWidth)
        : getWrappedTextLines(source, font, maxWidth);
      const wrapped = lines.map((line) => line.text).join("\n");
      const aligned = alignWrappedText(source, wrapped);
      expect(aligned).not.toBeNull();
      expect(aligned!.map(({ start, end }) => ({ start, end }))).toEqual(
        lines.map(({ start, end }) => ({ start, end })),
      );
      for (const line of aligned!) {
        expect(line.hangEnd).toBeGreaterThanOrEqual(line.end);
        expect(source.slice(line.end, line.hangEnd).trim()).toBe("");
        expect(line.hardBreak).toBe(source[line.hangEnd] === "\n");
      }

      if (wrapped.length) {
        // corrupt one character: "#" is in no source
        const at = random.int(0, wrapped.length - 1);
        const corrupted = `${wrapped.slice(0, at)}#${wrapped.slice(at + 1)}`;
        expect(alignWrappedText(source, corrupted)).toBeNull();
      }
    }
  });
});

describe("positionRichTextLines", () => {
  const layoutOf = (source: string, wrapped: string, styles: TextStyles) =>
    positionRichTextLines(
      source,
      alignWrappedText(source, wrapped)!,
      styles,
      baseWithLineHeight,
    );

  it("places runs, keeping one segment across paint changes", () => {
    const source = "aaa bbb ccc";
    const layout = layoutOf(source, source, [
      { start: 2, end: 5, color: "#f00" },
      { start: 5, end: 7, bold: true },
    ]);
    const [line] = layout.lines;
    expect(
      line.runs.map(({ text, x, width, hang }) => ({ text, x, width, hang })),
    ).toEqual([
      { text: "aa", x: 0, width: 20, hang: false },
      { text: "a b", x: 20, width: 30, hang: false },
      { text: "bb", x: 50, width: 30, hang: false },
      { text: " ccc", x: 80, width: 40, hang: false },
    ]);
    expect(line.runs[2].font).toBe(getRunFontString({ ...base, bold: true }));
    expect(line.width).toBe(120);
    expect(layout.width).toBe(120);
  });

  it("places a link's runs in the one segment of their font", () => {
    const source = "aaa bbb ccc";
    const link = "https://example.com";
    const layout = layoutOf(source, source, [
      { start: 4, end: 6, link },
      { start: 6, end: 7, link, bold: true },
    ]);
    const [line] = layout.lines;
    expect(
      line.runs.map(({ text, x, width, style }) => ({ text, x, width, style })),
    ).toEqual([
      { text: "aaa ", x: 0, width: 40, style: {} },
      { text: "bb", x: 40, width: 20, style: { link } },
      { text: "b", x: 60, width: 15, style: { link, bold: true } },
      { text: " ccc", x: 75, width: 40, style: {} },
    ]);
    expect(line.width).toBe(115);
  });

  it("marks whitespace dropped at a wrap as hanging, out of the width", () => {
    const source = "aaa   bbb";
    const layout = layoutOf(source, "aaa\nbbb", [
      { start: 0, end: 3, underline: true },
    ]);
    const [first, second] = layout.lines;
    expect(first.runs.map(({ text, hang }) => ({ text, hang }))).toEqual([
      { text: "aaa", hang: false },
      { text: "   ", hang: true },
    ]);
    expect(first.width).toBe(30);
    expect(first.runs[1].x).toBe(30);
    expect(second.runs.map((run) => run.text)).toEqual(["bbb"]);
  });

  it("an empty line measures a space, like measureText", () => {
    const layout = layoutOf("a\n\nb", "a\n\nb", [
      { start: 0, end: 1, underline: true },
    ]);
    expect(layout.lines[1].width).toBe(10);
    expect(layout.lines[1].runs).toEqual([]);
  });

  it("sizes the empty last line with the style typing there gets", () => {
    for (const styles of [
      [{ start: 0, end: 4, bold: true }],
      [{ start: 0, end: 4, fontScale: 2 }],
    ] as TextStyles[]) {
      const before = layoutOf("abc\n", "abc\n", styles);
      const edit = { start: 4, end: 4, insert: "d" };
      const after = applyTextEdit(
        styles,
        "abc\n",
        "abc\nd",
        edit,
        getInsertStyle(styles, "abc\n", edit),
      )!;
      const typed = layoutOf("abc\nd", "abc\nd", after);
      // the line keeps its font: same height, and "d" is as wide as the
      // empty line's measured space
      expect(typed.lines[1].height).toBe(before.lines[1].height);
      expect(typed.height).toBe(before.height);
      expect(typed.lines[1].width).toBe(before.lines[1].width);
    }
  });

  it("uses uniform tops and heights, bit-identical to getTextHeight", () => {
    const layout = layoutOf("a\nb\nc", "a\nb\nc", [
      { start: 0, end: 1, bold: true },
    ]);
    const lineHeightPx = fontSize * lineHeight;
    expect(layout.lines.map((line) => line.top)).toEqual([
      0,
      lineHeightPx,
      2 * lineHeightPx,
    ]);
    expect(layout.height).toBe(
      measureText("a\nb\nc", getFontString(base), lineHeight).height,
    );
    expect(layout.lines[0].baseline).toBe(
      getVerticalOffset(fontFamily, fontSize, lineHeightPx),
    );
  });

  it("a scaled run sets its own line's height and baseline (strut)", () => {
    const layout = layoutOf("aa\nbb\ncc", "aa\nbb\ncc", [
      { start: 3, end: 4, fontScale: 2 },
      { start: 6, end: 8, fontScale: 0.5 },
    ]);
    const lineHeightPx = fontSize * lineHeight;
    const [first, second, third] = layout.lines;
    expect(first.height).toBe(lineHeightPx);
    expect(second.height).toBe(2 * fontSize * lineHeight);
    expect(second.top).toBe(lineHeightPx);
    expect(second.baseline).toBe(
      lineHeightPx +
        getVerticalOffset(fontFamily, 2 * fontSize, 2 * fontSize * lineHeight),
    );
    // a smaller run never shrinks its line
    expect(third.height).toBe(lineHeightPx);
    expect(layout.height).toBe(4 * lineHeightPx);
    expect(layout.maxFontSize).toBe(40);
  });

  it("puts mixed sizes on one line on one baseline, set by the largest", () => {
    const layout = layoutOf("aab", "aab", [
      { start: 1, end: 2, fontScale: 2 },
      { start: 2, end: 3, fontScale: 0.5 },
    ]);
    const [line] = layout.lines;
    expect(
      line.runs.map(({ text, x, width, fontSize, font }) => ({
        text,
        x,
        width,
        fontSize,
        font,
      })),
    ).toEqual([
      { text: "a", x: 0, width: 10, fontSize, font: getFontString(base) },
      {
        text: "a",
        x: 10,
        width: 20,
        fontSize: 40,
        font: getRunFontString({ ...base, fontSize: 40 }),
      },
      {
        text: "b",
        x: 30,
        width: 5,
        fontSize: 10,
        font: getRunFontString({ ...base, fontSize: 10 }),
      },
    ]);
    expect(line.width).toBe(35);
    expect(line.fontSize).toBe(40);
    expect(line.height).toBe(40 * lineHeight);
    // every run is drawn on the line's one baseline, the 2x run's
    expect(line.baseline).toBe(
      getVerticalOffset(fontFamily, 40, 40 * lineHeight),
    );
  });

  it("accumulates the tops of lines of different heights", () => {
    const layout = layoutOf("aa\nbb\ncc\ndd", "aa\nbb\ncc\ndd", [
      { start: 0, end: 1, fontScale: 1.5 },
      { start: 6, end: 8, fontScale: 3 },
    ]);
    const heights = [30, 20, 60, 20].map((size) => size * lineHeight);
    expect(layout.lines.map((line) => line.height)).toEqual(heights);
    expect(layout.lines.map((line) => line.top)).toEqual([
      0,
      heights[0],
      heights[0] + heights[1],
      heights[0] + heights[1] + heights[2],
    ]);
    layout.lines.forEach((line) =>
      expect(line.baseline).toBe(
        line.top + getVerticalOffset(fontFamily, line.fontSize, line.height),
      ),
    );
    expect(layout.height).toBe(
      heights[0] + heights[1] + heights[2] + heights[3],
    );
    expect(layout.maxFontSize).toBe(60);
  });

  it("sizes an empty line by the scale of its line break", () => {
    const layout = layoutOf("a\n\nb", "a\n\nb", [
      { start: 2, end: 3, fontScale: 2 },
    ]);
    expect(layout.lines.map((line) => line.height)).toEqual([
      fontSize * lineHeight,
      2 * fontSize * lineHeight,
      fontSize * lineHeight,
    ]);
  });

  it("reports italic", () => {
    expect(
      layoutOf("ab", "ab", [{ start: 0, end: 1, italic: true }]).hasItalic,
    ).toBe(true);
    expect(
      layoutOf("ab", "ab", [{ start: 0, end: 1, bold: true }]).hasItalic,
    ).toBe(false);
  });
});

describe("getLineX", () => {
  it("aligns left, center and right", () => {
    const layout = positionRichTextLines(
      "abc",
      alignWrappedText("abc", "abc")!,
      [{ start: 0, end: 1, bold: true }],
      baseWithLineHeight,
    );
    const [line] = layout.lines;
    expect(line.width).toBe(35);
    expect(getLineX(line, "left", 100)).toBe(0);
    expect(getLineX(line, "center", 100)).toBe(32.5);
    expect(getLineX(line, "right", 100)).toBe(65);
  });
});

describe("getLineOffsetX", () => {
  it("places an offset by the widths of the runs before it, in their fonts", () => {
    const source = "aaaa bbbb\ncc";
    const layout = positionRichTextLines(
      source,
      alignWrappedText(source, source)!,
      [{ start: 2, end: 7, bold: true }],
      baseWithLineHeight,
    );
    const [line, next] = layout.lines;
    // "aa" 20, "aa bb" bold 75, "bb" 20
    expect(getLineOffsetX(line, 0)).toBe(0);
    expect(getLineOffsetX(line, 2)).toBe(20);
    expect(getLineOffsetX(line, 4)).toBe(50);
    expect(getLineOffsetX(line, 7)).toBe(95);
    expect(getLineOffsetX(line, 8)).toBe(105);
    expect(getLineOffsetX(line, 9)).toBe(115);
    // past the line's end: its end
    expect(getLineOffsetX(line, 12)).toBe(115);
    expect(getLineOffsetX(next, 11)).toBe(10);
  });
});

describe("drop-in helpers", () => {
  const SOURCES = [
    "hello world",
    "the quick brown fox\njumps over\n\nthe lazy dog   ",
    "   indented\n",
    "",
  ];

  it("unstyled: exactly wrapText and measureText", () => {
    const el = createText("x");
    const font = getFontString(el);
    for (const source of SOURCES) {
      for (const maxWidth of [0, 45, 100, 1000]) {
        const wrapped = wrapTextElement(el, source, undefined, maxWidth);
        expect(wrapped).toBe(wrapText(source, font, maxWidth));
        expect(wrapTextElement(el, source, null, maxWidth)).toBe(wrapped);
        expect(wrapTextElement(el, source, [], maxWidth)).toBe(wrapped);
        expect(measureTextElement(el, wrapped, source, undefined)).toEqual(
          measureText(wrapped, font, el.lineHeight),
        );
      }
    }
  });

  it("a color- or underline-only element measures === measureText", () => {
    const el = createText("x");
    const font = getFontString(el);
    for (const source of SOURCES) {
      for (const styles of [
        [{ start: 0, end: 3, color: "#f00" }],
        [{ start: 1, end: Math.max(2, source.length), underline: true }],
      ] as TextStyles[]) {
        for (const maxWidth of [0, 45, 100, 1000]) {
          const wrapped = wrapTextElement(el, source, styles, maxWidth);
          expect(wrapped).toBe(wrapText(source, font, maxWidth));
          const measured = measureTextElement(el, wrapped, source, styles);
          const expected = measureText(wrapped, font, el.lineHeight);
          expect(measured.width).toBe(expected.width);
          expect(measured.height).toBe(expected.height);
        }
      }
    }
  });

  it("bold measures wider and wraps earlier", () => {
    const el = createText("x");
    const styles: TextStyles = [{ start: 4, end: 7, bold: true }];
    expect(measureTextElement(el, "aaa bbb", "aaa bbb", styles).width).toBe(85);
    expect(wrapTextElement(el, "aaa bbb ccc", styles, 80)).toBe(
      "aaa\nbbb\nccc",
    );
  });

  it("a scaled run wraps earlier, and only its line grows", () => {
    const el = createText("x");
    const styles: TextStyles = [{ start: 4, end: 7, fontScale: 2 }];
    const wrapped = wrapTextElement(el, "aaa bbb ccc", styles, 80);
    expect(wrapped).toBe("aaa\nbbb\nccc");
    const lineHeightPx = fontSize * lineHeight;
    expect(measureTextElement(el, wrapped, "aaa bbb ccc", styles)).toEqual({
      width: 60,
      height: 4 * lineHeightPx,
    });
  });

  it("scales with the element's font size, keeping the ratios", () => {
    const styles: TextStyles = [{ start: 3, end: 5, fontScale: 2 }];
    const source = "aa\nbb\ncc";
    const small = measureTextElement(createText("x"), source, source, styles);
    const large = measureTextElement(
      createText("x", undefined, { fontSize: 2 * fontSize }),
      source,
      source,
      styles,
    );
    expect(large.width).toBe(2 * small.width);
    expect(large.height).toBe(2 * small.height);
  });

  it("falls back to plain for RTL, non-NFC and misaligned text", () => {
    const el = createText("x");
    const styles: TextStyles = [{ start: 0, end: 3, bold: true }];
    const font = getFontString(el);
    for (const source of ["abc שלום", "abé cd"]) {
      expect(wrapTextElement(el, source, styles, 50)).toBe(
        wrapText(source, font, 50),
      );
      expect(measureTextElement(el, source, source, styles)).toEqual(
        measureText(source, font, el.lineHeight),
      );
    }
    expect(measureTextElement(el, "stale", "abc def", styles)).toEqual(
      measureText("stale", font, el.lineHeight),
    );
  });
});

describe("getTextElementLayout", () => {
  it("is null for unstyled, RTL, non-NFC and misaligned text", () => {
    expect(getTextElementLayout(createText("abc"))).toBeNull();
    const styles: TextStyles = [{ start: 0, end: 1, bold: true }];
    expect(getTextElementLayout(createText("abc שלום", styles))).toBeNull();
    expect(getTextElementLayout(createText("éx", styles))).toBeNull();
    expect(
      getTextElementLayout(createText("abc", styles, { originalText: "xyz" })),
    ).toBeNull();
  });

  it("lays out styled text, cached until a dependency changes", () => {
    const el = createText("aaa bbb", [{ start: 4, end: 7, bold: true }]);
    const layout = getTextElementLayout(el)!;
    expect(layout.width).toBe(85);
    expect(getTextElementLayout(el)).toBe(layout);

    // mutated in place, as scene.mutateElement does
    const mutable = el as { -readonly [K in keyof typeof el]: typeof el[K] };
    mutable.textStyles = [{ start: 0, end: 3, bold: true }];
    const restyled = getTextElementLayout(el)!;
    expect(restyled).not.toBe(layout);
    expect(restyled.width).toBe(85);

    mutable.fontSize = 40;
    expect(getTextElementLayout(el)!.width).toBe(170);
  });

  it("is recomputed when the metrics provider changes", () => {
    const el = createText("ab", [{ start: 0, end: 1, bold: true }]);
    const layout = getTextElementLayout(el)!;
    const epoch = getTextMetricsEpoch();
    setCustomTextMetricsProvider({
      getLineWidth: (text) => text.length * 100,
    });
    expect(getTextMetricsEpoch()).toBe(epoch + 1);
    const next = getTextElementLayout(el)!;
    expect(next).not.toBe(layout);
    expect(next.width).toBe(200);
  });
});

describe("computeTextElementLayout", () => {
  it("lays out unstyled LTR text, matching measureText", () => {
    const el = createText("hello\n\nworld");
    const layout = computeTextElementLayout(el)!;
    const expected = measureText(el.text, getFontString(el), el.lineHeight);
    expect(layout.width).toBe(expected.width);
    expect(layout.height).toBe(expected.height);
    expect(
      layout.lines.map((line) => line.runs.map((run) => run.text)),
    ).toEqual([["hello"], [], ["world"]]);
  });

  it("is null for RTL text", () => {
    expect(computeTextElementLayout(createText("שלום"))).toBeNull();
  });
});
