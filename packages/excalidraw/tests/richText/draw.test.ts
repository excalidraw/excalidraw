import { rough } from "@excalidraw/sloppy";

import {
  arrayToMap,
  FONT_FAMILY,
  getFontFamilyString,
  getFontString,
  getLineHeight,
  getRunFontString,
  getVerticalOffset,
  THEME,
  applyDarkModeFilter,
} from "@excalidraw/common";

import { mutateElement } from "@excalidraw/element/mutateElement";
import { newTextElement } from "@excalidraw/element/newElement";
import {
  getDecorationThickness,
  getLineDecorationRects,
  getStrikethroughOffset,
  getUnderlineOffset,
} from "@excalidraw/element/richText/decorations";
import {
  drawRichTextOnCanvas,
  getLineGlyphPieces,
  getRichTextCanvasPadding,
} from "@excalidraw/element/richText/draw";
import { getTextElementLayout } from "@excalidraw/element/richText/layout";
import { elementWithCanvasCache } from "@excalidraw/element/renderCache";
import { renderElement } from "@excalidraw/element/renderElement";
import {
  charWidth,
  getTextMetricsEpoch,
  setCustomTextMetricsProvider,
} from "@excalidraw/element/textMeasurements";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  NonDeletedSceneElementsMap,
  TextStyles,
} from "@excalidraw/element/types";

import { getDefaultAppState } from "../../appState";

import type { AppState, StaticCanvasAppState } from "../../types";
import type {
  RenderableElementsMap,
  StaticCanvasRenderConfig,
} from "../../scene/types";

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const lineHeight = getLineHeight(fontFamily);
const lineHeightPx = fontSize * lineHeight;
const baseline = getVerticalOffset(fontFamily, fontSize, lineHeightPx);

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

/** weight- and size-aware, so bold tests can't pass vacuously (§15) */
const installProvider = () => {
  setCustomTextMetricsProvider({
    getLineWidth: (text, font) =>
      text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
  });
};

beforeEach(() => {
  charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));
  installProvider();
});

afterEach(() => {
  setCustomTextMetricsProvider(undefined);
  charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));
});

const createText = (
  text: string,
  textStyles?: TextStyles,
  extra: Partial<ExcalidrawTextElement> = {},
): ExcalidrawTextElement => ({
  ...newTextElement({ x: 0, y: 0, text, fontSize, fontFamily, textStyles }),
  ...extra,
});

type Call = { method: string; args: unknown[]; font: string; fill: string };

/** a recording 2d context: the calls, with the font and fill they ran with */
const createRecorder = () => {
  const context = document.createElement("canvas").getContext("2d")!;
  const calls: Call[] = [];
  for (const method of ["fillText", "fillRect"] as const) {
    const original = context[method].bind(context) as (...args: any[]) => void;
    (context as any)[method] = (...args: unknown[]) => {
      calls.push({
        method,
        args,
        font: context.font,
        fill: String(context.fillStyle),
      });
      original(...args);
    };
  }
  return { context, calls };
};

/** draws through `renderElement`'s export path (no bitmap cache) */
const renderText = (
  element: ExcalidrawTextElement,
  config: Partial<StaticCanvasRenderConfig> = {},
) => {
  const { context, calls } = createRecorder();
  const elementsMap = arrayToMap([element]);
  renderElement(
    element as NonDeleted<ExcalidrawTextElement>,
    elementsMap as unknown as RenderableElementsMap,
    elementsMap as unknown as NonDeletedSceneElementsMap,
    rough.canvas(context.canvas),
    context,
    {
      imageCache: new Map(),
      renderGrid: false,
      isExporting: true,
      scale: 1,
      canvasBackgroundColor: "#fff",
      embedsValidationStatus: new Map(),
      elementsPendingErasure: new Set(),
      pendingFlowchartNodes: null,
      theme: THEME.LIGHT,
      ...config,
    },
    getDefaultAppState() as AppState as StaticCanvasAppState,
  );
  return calls;
};

const BOLD_BBB: TextStyles = [{ start: 4, end: 7, bold: true }];

describe("rendering styled text on canvas", () => {
  it("still draws unstyled text with one fillText per line", () => {
    const calls = renderText(createText("hello"));
    const fillTexts = calls.filter((call) => call.method === "fillText");
    expect(fillTexts.map((call) => call.args)).toEqual([
      ["hello", 0, baseline],
    ]);
    expect(calls.filter((call) => call.method === "fillRect")).toEqual([]);
  });

  it("draws each run in its own font at its measured x", () => {
    const element = createText("aaa bbb ccc", BOLD_BBB);
    // the bold run measures 1.5x
    expect(element.width).toBe(40 + 45 + 40);

    const fillTexts = renderText(element).filter(
      (call) => call.method === "fillText",
    );
    expect(fillTexts.map((call) => call.args)).toEqual([
      ["aaa ", 0, baseline],
      ["bbb", 40, baseline],
      [" ccc", 85, baseline],
    ]);
    expect(fillTexts.map((call) => /\bbold\b/.test(call.font))).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("draws italic and bold-italic runs in their fonts", () => {
    const fillTexts = renderText(
      createText("ab", [
        { start: 0, end: 1, italic: true },
        { start: 1, end: 2, italic: true, bold: true },
      ]),
    ).filter((call) => call.method === "fillText");
    expect(fillTexts.map((call) => call.args[0])).toEqual(["a", "b"]);
    expect(/italic/.test(fillTexts[0].font)).toBe(true);
    expect(/bold/.test(fillTexts[0].font)).toBe(false);
    expect(/italic/.test(fillTexts[1].font)).toBe(true);
    expect(/bold/.test(fillTexts[1].font)).toBe(true);
  });

  it("draws an underline as a rect under the run", () => {
    const element = createText("aaa bbb ccc", [
      { start: 4, end: 7, underline: true },
    ]);
    const calls = renderText(element);
    // paint-only: one glyph piece, kerning kept
    expect(
      calls
        .filter((call) => call.method === "fillText")
        .map((call) => call.args),
    ).toEqual([["aaa bbb ccc", 0, baseline]]);
    expect(
      calls
        .filter((call) => call.method === "fillRect")
        .map((call) => call.args),
    ).toEqual([
      [
        40,
        baseline + getUnderlineOffset(fontSize),
        30,
        getDecorationThickness(fontSize),
      ],
    ]);
  });

  it("draws a strikethrough above the baseline, in the ink color", () => {
    const element = createText(
      "abc",
      [{ start: 0, end: 3, strikethrough: true }],
      { strokeColor: "#ff0000" },
    );
    const rects = renderText(element, { theme: THEME.DARK }).filter(
      (call) => call.method === "fillRect",
    );
    expect(rects.map((call) => call.args)).toEqual([
      [
        0,
        baseline + getStrikethroughOffset(fontSize),
        30,
        getDecorationThickness(fontSize),
      ],
    ]);
    expect(rects[0].fill).toBe(applyDarkModeFilter("#ff0000"));
  });

  it("places lines by the element's alignment", () => {
    const element = createText("aaa bbb ccc", BOLD_BBB, {
      textAlign: "center",
      width: 225,
    });
    const fillTexts = renderText(element).filter(
      (call) => call.method === "fillText",
    );
    expect(fillTexts.map((call) => call.args[1])).toEqual([50, 90, 135]);

    const right = renderText({ ...element, textAlign: "right" }).filter(
      (call) => call.method === "fillText",
    );
    expect(right.map((call) => call.args[1])).toEqual([100, 140, 185]);
  });

  it("draws plain when the styles fail the render gate", () => {
    // not NFC: "e" + combining acute
    const element = createText("café", [{ start: 0, end: 2, bold: true }]);
    const fillTexts = renderText(element).filter(
      (call) => call.method === "fillText",
    );
    expect(fillTexts.map((call) => call.args)).toEqual([["café", 0, baseline]]);
    expect(/bold/.test(fillTexts[0].font)).toBe(false);
  });

  it("draws plain when the stored text doesn't align", () => {
    const element = createText("aaa bbb", BOLD_BBB, { text: "zzz" });
    const fillTexts = renderText(element).filter(
      (call) => call.method === "fillText",
    );
    expect(fillTexts.map((call) => call.args)).toEqual([["zzz", 0, baseline]]);
  });

  it("never draws or decorates the whitespace hanging at a wrap", () => {
    const element = createText("aaa bbb", [
      { start: 0, end: 7, underline: true },
    ]);
    // wrapped as "aaa" / "bbb", the space hangs after "aaa"
    const wrapped = { ...element, text: "aaa\nbbb" };
    const calls = renderText(wrapped);
    expect(
      calls
        .filter((call) => call.method === "fillText")
        .map((call) => call.args),
    ).toEqual([
      ["aaa", 0, baseline],
      ["bbb", 0, baseline + lineHeightPx],
    ]);
    expect(
      calls
        .filter((call) => call.method === "fillRect")
        .map((call) => call.args[2]),
    ).toEqual([30, 30]);
  });
});

describe("getLineDecorationRects", () => {
  it("merges neighbouring runs with the same decoration, color and size", () => {
    const element = createText("aaa bbb ccc", [
      { start: 0, end: 4, underline: true },
      { start: 4, end: 7, underline: true, bold: true },
      { start: 7, end: 11, underline: true, color: "#00ff00" },
    ]);
    const layout = getTextElementLayout(element)!;
    const rects = getLineDecorationRects(
      layout.lines[0],
      0,
      (run) => run.style.color ?? element.strokeColor,
    );
    expect(rects.map(({ x, width, color }) => ({ x, width, color }))).toEqual([
      { x: 0, width: 85, color: element.strokeColor },
      { x: 85, width: 40, color: "#00ff00" },
    ]);
  });

  it("keeps underline and strikethrough apart", () => {
    const element = createText("abc", [
      { start: 0, end: 3, underline: true, strikethrough: true },
    ]);
    const layout = getTextElementLayout(element)!;
    const rects = getLineDecorationRects(layout.lines[0], 0, () => "#000");
    expect(rects.map((rect) => rect.kind)).toEqual([
      "underline",
      "strikethrough",
    ]);
  });
});

describe("getLineGlyphPieces", () => {
  it("joins runs that differ only in paint", () => {
    const element = createText("abcdef", [
      { start: 2, end: 4, underline: true },
    ]);
    const layout = getTextElementLayout(element)!;
    expect(
      getLineGlyphPieces(element, layout.lines[0]).map((piece) => piece.text),
    ).toEqual(["abcdef"]);
  });

  it("splits runs with a different ink", () => {
    const element = createText("abcdef", [
      { start: 2, end: 4, color: "#ff0000" },
    ]);
    const layout = getTextElementLayout(element)!;
    expect(
      getLineGlyphPieces(element, layout.lines[0]).map((piece) => [
        piece.text,
        piece.x,
        piece.color,
      ]),
    ).toEqual([
      ["ab", 0, element.strokeColor],
      ["cd", 20, "#ff0000"],
      ["ef", 40, element.strokeColor],
    ]);
  });
});

describe("drawRichTextOnCanvas", () => {
  it("draws left-aligned from the alphabetic baseline", () => {
    const { context } = createRecorder();
    context.textAlign = "center";
    const element = createText("ab", [{ start: 0, end: 1, bold: true }]);
    drawRichTextOnCanvas(
      context,
      element,
      getTextElementLayout(element)!,
      false,
    );
    expect(context.textAlign).toBe("left");
    expect(context.textBaseline).toBe("alphabetic");
  });
});

describe("canvas padding", () => {
  it("is half the font size for plain text", () => {
    expect(getRichTextCanvasPadding(createText("abc"))).toBe(fontSize / 2);
  });

  it("grows with the largest run and an italic overhang", () => {
    expect(
      getRichTextCanvasPadding(
        createText("abc", [{ start: 0, end: 1, fontScale: 2 }]),
      ),
    ).toBe(fontSize);
    expect(
      getRichTextCanvasPadding(
        createText("abc", [{ start: 0, end: 1, italic: true }]),
      ),
    ).toBe(fontSize / 2 + fontSize / 4);
  });
});

describe("bitmap cache", () => {
  it("drops an element's bitmap on a style-only mutation", () => {
    const element = createText("abc");
    const elementsMap = arrayToMap([element]);
    elementWithCanvasCache.set(element, {} as any);

    mutateElement(element, elementsMap, {
      textStyles: [{ start: 0, end: 1, bold: true }],
    });
    expect(elementWithCanvasCache.has(element)).toBe(false);

    elementWithCanvasCache.set(element, {} as any);
    mutateElement(element, elementsMap, { textStyles: null });
    expect(elementWithCanvasCache.has(element)).toBe(false);
  });

  it("keeps it on a change that doesn't touch the drawing's size or styles", () => {
    const element = createText("abc");
    const elementsMap = arrayToMap([element]);
    elementWithCanvasCache.set(element, {} as any);
    mutateElement(element, elementsMap, { locked: true });
    expect(elementWithCanvasCache.has(element)).toBe(true);
  });
});

describe("charWidth.clearCacheForFamily", () => {
  it("drops every size, weight and style of the family, and only those", () => {
    const family = getFontFamilyString({ fontFamily });
    const fonts = [
      getFontString({ fontSize, fontFamily }),
      getRunFontString({ fontSize, fontFamily, bold: true }),
      getRunFontString({ fontSize: 40, fontFamily, italic: true }),
    ];
    const other = getFontString({ fontSize, fontFamily: FONT_FAMILY.Nunito });
    [...fonts, other].forEach((font) => charWidth.calculate("a", font));

    charWidth.clearCacheForFamily(family);

    fonts.forEach((font) => expect(charWidth.getCache(font)).toBeUndefined());
    expect(charWidth.getCache(other)).toBeDefined();
    charWidth.clearCache(other);
  });
});

describe("text metrics epoch", () => {
  it("is bumped by a new metrics provider", () => {
    const before = getTextMetricsEpoch();
    installProvider();
    expect(getTextMetricsEpoch()).toBe(before + 1);
  });
});
