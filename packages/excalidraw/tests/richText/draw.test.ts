import { rough } from "@excalidraw/sloppy";

import {
  arrayToMap,
  FONT_FAMILY,
  getFontFamilyString,
  getFontMetadata,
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
  TEXT_LINK_COLOR,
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
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
  NonDeletedSceneElementsMap,
  TextStyles,
} from "@excalidraw/element/types";

import { getDefaultAppState } from "../../appState";
import { API } from "../helpers/api";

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
  /** the rest of the scene (a label's container) */
  others: readonly ExcalidrawElement[] = [],
) => {
  const { context, calls } = createRecorder();
  const elementsMap = arrayToMap([element, ...others]);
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

/** the content area of a run of `size`: ascender above the baseline, descender below */
const contentArea = (size: number) => {
  const { unitsPerEm, ascender, descender } =
    getFontMetadata(fontFamily).metrics;
  return {
    top: -(ascender / unitsPerEm) * size,
    height: ((ascender - descender) / unitsPerEm) * size,
  };
};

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

  it("draws scaled runs in their size on their line's one baseline", () => {
    const element = createText("ab\ncd\nef", [
      { start: 1, end: 2, fontScale: 2 },
      { start: 3, end: 4, fontScale: 0.5 },
      { start: 6, end: 7, underline: true, fontScale: 1.5 },
    ]);
    const firstHeight = 2 * lineHeightPx;
    const firstBaseline = getVerticalOffset(fontFamily, 40, firstHeight);
    const secondBaseline = firstHeight + baseline;
    const thirdTop = firstHeight + lineHeightPx;
    const thirdBaseline =
      thirdTop + getVerticalOffset(fontFamily, 30, 1.5 * lineHeightPx);
    expect(element.height).toBe(firstHeight + lineHeightPx + 30 * lineHeight);

    const calls = renderText(element);
    const fillTexts = calls.filter((call) => call.method === "fillText");
    expect(fillTexts.map((call) => [...call.args, sizeOf(call.font)])).toEqual([
      ["a", 0, firstBaseline, 20],
      ["b", 10, firstBaseline, 40],
      ["c", 0, secondBaseline, 10],
      ["d", 5, secondBaseline, 20],
      ["e", 0, thirdBaseline, 30],
      ["f", 15, thirdBaseline, 20],
    ]);
    // the 1.5x run's underline is placed and sized by its own size
    expect(
      calls.filter((call) => call.method === "fillRect").map((c) => c.args),
    ).toEqual([
      [
        0,
        thirdBaseline + getUnderlineOffset(30),
        15,
        getDecorationThickness(30),
      ],
    ]);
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

describe("highlights on canvas", () => {
  const YELLOW = "#ffec99";

  it("fills each highlighted run's content area, before the glyphs", () => {
    const element = createText("aaa bbb ccc", [
      { start: 4, end: 7, highlight: YELLOW },
    ]);
    const calls = renderText(element);
    const area = contentArea(fontSize);

    expect(calls.map((call) => call.method)).toEqual(["fillRect", "fillText"]);
    expect(calls[0].args).toEqual([40, baseline + area.top, 30, area.height]);
    expect(calls[0].fill).toBe(YELLOW);
    // paint-only: the glyphs stay one piece
    expect(calls[1].args).toEqual(["aaa bbb ccc", 0, baseline]);
  });

  it("measures the highlight by the run's own width", () => {
    const element = createText("aaa bbb ccc", [
      { start: 4, end: 7, bold: true, highlight: YELLOW },
    ]);
    const rects = renderText(element).filter(
      (call) => call.method === "fillRect",
    );
    expect(rects.map((call) => [call.args[0], call.args[2]])).toEqual([
      [40, 45],
    ]);
  });

  it("joins neighbouring runs with the same highlight, and splits on a change", () => {
    const element = createText("aaa bbb ccc", [
      { start: 0, end: 4, highlight: YELLOW },
      { start: 4, end: 7, highlight: YELLOW, bold: true },
      { start: 7, end: 11, highlight: "#b2f2bb" },
    ]);
    const rects = renderText(element).filter(
      (call) => call.method === "fillRect",
    );
    expect(
      rects.map((call) => [call.args[0], call.args[2], call.fill]),
    ).toEqual([
      [0, 85, YELLOW],
      [85, 40, "#b2f2bb"],
    ]);
  });

  it("draws every line's highlights before any glyph", () => {
    const element = createText("aaa\nbbb", [
      { start: 0, end: 7, highlight: YELLOW },
    ]);
    const calls = renderText(element);
    expect(calls.map((call) => call.method)).toEqual([
      "fillRect",
      "fillRect",
      "fillText",
      "fillText",
    ]);
    expect(calls[1].args[1]).toBe(
      baseline + lineHeightPx + contentArea(fontSize).top,
    );
  });

  it("never highlights the whitespace hanging at a wrap", () => {
    const element = createText("aaa bbb", [
      { start: 0, end: 7, highlight: YELLOW },
    ]);
    const rects = renderText({ ...element, text: "aaa\nbbb" }).filter(
      (call) => call.method === "fillRect",
    );
    expect(rects.map((call) => [call.args[0], call.args[2]])).toEqual([
      [0, 30],
      [0, 30],
    ]);
  });

  it("follows the line's alignment", () => {
    const element = createText(
      "abc",
      [{ start: 1, end: 2, highlight: YELLOW }],
      { textAlign: "right", width: 100 },
    );
    const [rect] = renderText(element).filter(
      (call) => call.method === "fillRect",
    );
    expect(rect.args[0]).toBe(70 + 10);
  });

  it("filters run and highlight colors in dark mode", () => {
    const element = createText("abc", [
      { start: 0, end: 1, color: "#e03131" },
      { start: 1, end: 3, highlight: YELLOW },
    ]);
    const calls = renderText(element, { theme: THEME.DARK });
    expect(calls.find((call) => call.method === "fillRect")!.fill).toBe(
      applyDarkModeFilter(YELLOW),
    );
    const fillTexts = calls.filter((call) => call.method === "fillText");
    expect(fillTexts.map((call) => [call.args[0], call.fill])).toEqual([
      ["a", applyDarkModeFilter("#e03131")],
      ["bc", applyDarkModeFilter(element.strokeColor)],
    ]);
  });

  it("renders a highlight on a container's label", () => {
    const container = API.createElement({
      type: "rectangle",
      width: 200,
      height: 60,
      boundElements: [{ type: "text", id: "label" }],
    });
    const label = createText("abc", [{ start: 0, end: 3, highlight: YELLOW }], {
      id: "label",
      containerId: container.id,
      textAlign: "center",
      width: 30,
    });
    const rects = renderText(label, {}, [container]).filter(
      (call) => call.method === "fillRect",
    );
    expect(rects.map((call) => [call.args[2], call.fill])).toEqual([
      [30, YELLOW],
    ]);
  });

  it("renders a highlight on a sticky note's label", () => {
    const note = API.createElement({
      type: "stickynote",
      boundElements: [{ type: "text", id: "note-label" }],
    });
    const label = createText("abc", [{ start: 0, end: 3, highlight: YELLOW }], {
      id: "note-label",
      containerId: note.id,
      textAlign: "center",
      width: 30,
    });
    const rects = renderText(label, {}, [note]).filter(
      (call) => call.method === "fillRect",
    );
    expect(rects.map((call) => [call.args[2], call.fill])).toEqual([
      [30, YELLOW],
    ]);
  });
});

describe("links on canvas", () => {
  const link = "https://example.com";

  it("draws a link in the link color, underlined", () => {
    const element = createText("see docs now", [{ start: 4, end: 8, link }]);
    // a paint key: measured as plain text
    expect(element.width).toBe(120);
    const calls = renderText(element);
    expect(
      calls
        .filter((call) => call.method === "fillText")
        .map((call) => [...call.args, call.fill]),
    ).toEqual([
      ["see ", 0, baseline, element.strokeColor],
      ["docs", 40, baseline, TEXT_LINK_COLOR],
      [" now", 80, baseline, element.strokeColor],
    ]);
    expect(
      calls
        .filter((call) => call.method === "fillRect")
        .map((call) => [...call.args, call.fill]),
    ).toEqual([
      [
        40,
        baseline + getUnderlineOffset(fontSize),
        40,
        getDecorationThickness(fontSize),
        TEXT_LINK_COLOR,
      ],
    ]);
  });

  it("draws a link with a color of its own in it, not underlined", () => {
    const calls = renderText(
      createText("abc", [{ start: 0, end: 3, link, color: "#e03131" }]),
    );
    expect(
      calls
        .filter((call) => call.method === "fillText")
        .map((call) => call.fill),
    ).toEqual(["#e03131"]);
    expect(calls.filter((call) => call.method === "fillRect")).toEqual([]);
  });

  it("underlines it once when it's underlined too", () => {
    const rects = renderText(
      createText("abc", [{ start: 0, end: 3, link, underline: true }]),
    ).filter((call) => call.method === "fillRect");
    expect(rects.map((call) => call.fill)).toEqual([TEXT_LINK_COLOR]);
  });

  it("filters the link color in dark mode", () => {
    const calls = renderText(createText("abc", [{ start: 0, end: 3, link }]), {
      theme: THEME.DARK,
    });
    const dark = applyDarkModeFilter(TEXT_LINK_COLOR);
    expect(calls.find((call) => call.method === "fillText")!.fill).toBe(dark);
    expect(calls.find((call) => call.method === "fillRect")!.fill).toBe(dark);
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

  it("splits a link from what's around it, even in the same ink", () => {
    const element = createText("abcdef", [
      { start: 2, end: 4, link: "https://example.com", color: "#ff0000" },
      { start: 4, end: 6, color: "#ff0000" },
    ]);
    const layout = getTextElementLayout(element)!;
    expect(
      getLineGlyphPieces(element, layout.lines[0]).map((piece) => [
        piece.text,
        piece.style.link,
      ]),
    ).toEqual([
      ["ab", undefined],
      ["cd", "https://example.com"],
      ["ef", undefined],
    ]);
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

  it("is half the largest run's size, also when it's smaller than the base", () => {
    expect(
      getRichTextCanvasPadding(
        createText("abc", [
          { start: 0, end: 1, fontScale: 3 },
          { start: 1, end: 2, fontScale: 1.5 },
        ]),
      ),
    ).toBe((3 * fontSize) / 2);
    // (the strut: a line is never smaller than the base size)
    expect(
      getRichTextCanvasPadding(
        createText("abc", [{ start: 0, end: 3, fontScale: 0.5 }]),
      ),
    ).toBe(fontSize / 2);
  });

  it("adds the overhang of the largest italic run, at its own size", () => {
    expect(
      getRichTextCanvasPadding(
        createText("abc", [
          { start: 0, end: 1, fontScale: 2 },
          { start: 1, end: 2, fontScale: 0.5, italic: true },
        ]),
      ),
    ).toBe(fontSize + 0.25 * 0.5 * fontSize);
    expect(
      getRichTextCanvasPadding(
        createText("abc", [
          { start: 0, end: 1, fontScale: 2, italic: true },
          { start: 1, end: 2, italic: true },
        ]),
      ),
    ).toBe(fontSize + 0.25 * 2 * fontSize);
  });

  it("pads the cached bitmap of a text with a scaled run", () => {
    const renderToCache = (element: ExcalidrawTextElement) => {
      const { context } = createRecorder();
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
          isExporting: false,
          scale: 1,
          canvasBackgroundColor: "#fff",
          embedsValidationStatus: new Map(),
          elementsPendingErasure: new Set(),
          pendingFlowchartNodes: null,
          theme: THEME.LIGHT,
        },
        getDefaultAppState() as AppState as StaticCanvasAppState,
      );
      return elementWithCanvasCache.get(element)!.canvas;
    };
    const plain = createText("abc");
    const scaled = createText("abc", [{ start: 0, end: 1, fontScale: 2 }]);
    expect(renderToCache(plain).height).toBe(
      Math.floor(plain.height + fontSize),
    );
    expect(renderToCache(scaled).height).toBe(
      Math.floor(scaled.height + 2 * fontSize),
    );
    expect(renderToCache(scaled).width).toBe(
      Math.floor(scaled.width + 2 * fontSize),
    );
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
