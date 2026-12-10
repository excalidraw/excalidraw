import {
  applyDarkModeFilter,
  FONT_FAMILY,
  getFontFamilyString,
  getLineHeight,
  getVerticalOffset,
  THEME,
} from "@excalidraw/common";
import {
  charWidth,
  getDecorationThickness,
  getStrikethroughOffset,
  getUnderlineOffset,
  newTextElement,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";

import type {
  ExcalidrawTextElement,
  FractionalIndex,
  NonDeletedExcalidrawElement,
  TextStyles,
} from "@excalidraw/element/types";

import { exportScene } from "../../scene/export";

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const baseline = getVerticalOffset(
  fontFamily,
  fontSize,
  fontSize * getLineHeight(fontFamily),
);

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

beforeEach(() => {
  charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));
  // weight- and size-aware, so bold tests can't pass vacuously (§15)
  setCustomTextMetricsProvider({
    getLineWidth: (text, font) =>
      text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
  });
});

afterEach(() => {
  setCustomTextMetricsProvider(undefined);
  charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));
});

const createText = (
  text: string,
  textStyles?: TextStyles,
  extra: Partial<ExcalidrawTextElement> = {},
) =>
  ({
    ...newTextElement({
      x: 0,
      y: 0,
      text,
      fontSize,
      fontFamily,
      textStyles,
    }),
    id: "styled-text",
    index: "a0" as FractionalIndex,
    seed: 1,
    ...extra,
  } as NonDeletedExcalidrawElement);

const exportSvg = (
  element: NonDeletedExcalidrawElement,
  theme: "light" | "dark" = THEME.LIGHT,
) =>
  exportScene({
    type: "svg",
    data: {
      elements: [element],
      appState: { viewBackgroundColor: "#ffffff" },
      files: {},
    },
    config: { canvasBackgroundColor: false, theme },
  });

/** the text element's `<g>` */
const getTextGroup = (svg: SVGSVGElement) =>
  svg.querySelector("text")!.parentElement!;

describe("styled text in SVG export", () => {
  it("emits tspans for the runs and rects for the decorations", async () => {
    const svg = await exportSvg(
      createText("aaa bbb ccc\nddd", [
        { start: 4, end: 7, bold: true, underline: true },
        { start: 8, end: 11, italic: true, strikethrough: true },
        { start: 12, end: 15, color: "#1971c2" },
      ]),
    );
    expect(getTextGroup(svg).outerHTML).toMatchSnapshot();
  });

  it("pins each run to its measured x, with only the differing attributes", async () => {
    const element = createText("aaa bbb ccc", [
      { start: 4, end: 7, bold: true },
    ]);
    const svg = await exportSvg(element);
    const texts = svg.querySelectorAll("text");
    expect(texts).toHaveLength(1);
    expect(texts[0].getAttribute("y")).toBe(`${baseline}`);
    expect(texts[0].getAttribute("text-anchor")).toBe("start");
    expect(texts[0].getAttribute("direction")).toBe("ltr");

    const tspans = [...texts[0].querySelectorAll("tspan")];
    expect(
      tspans.map((tspan) => [
        tspan.textContent,
        tspan.getAttribute("x"),
        tspan.getAttribute("font-weight"),
        tspan.getAttribute("fill"),
      ]),
    ).toEqual([
      ["aaa ", "0", null, null],
      ["bbb", "40", "bold", null],
      [" ccc", "85", null, null],
    ]);
  });

  it("draws underline and strikethrough as rects, not text-decoration", async () => {
    const svg = await exportSvg(
      createText("abc", [
        { start: 0, end: 3, underline: true, strikethrough: true },
      ]),
    );
    const rects = [...getTextGroup(svg).querySelectorAll("rect")];
    expect(
      rects.map((rect) => [
        rect.getAttribute("x"),
        rect.getAttribute("y"),
        rect.getAttribute("width"),
        rect.getAttribute("height"),
      ]),
    ).toEqual([
      [
        "0",
        `${baseline + getUnderlineOffset(fontSize)}`,
        "30",
        `${getDecorationThickness(fontSize)}`,
      ],
      [
        "0",
        `${baseline + getStrikethroughOffset(fontSize)}`,
        "30",
        `${getDecorationThickness(fontSize)}`,
      ],
    ]);
    expect(svg.innerHTML).not.toContain("text-decoration");
  });

  it("filters run and decoration colors in dark mode", async () => {
    const svg = await exportSvg(
      createText("abc", [{ start: 1, end: 2, underline: true }], {
        strokeColor: "#e03131",
      }),
      THEME.DARK,
    );
    const group = getTextGroup(svg);
    const dark = applyDarkModeFilter("#e03131");
    expect(group.querySelector("text")!.getAttribute("fill")).toBe(dark);
    expect(group.querySelector("rect")!.getAttribute("fill")).toBe(dark);
  });

  it("aligns lines by their own width", async () => {
    const svg = await exportSvg(
      createText("aaa bbb ccc", [{ start: 4, end: 7, bold: true }], {
        textAlign: "right",
        width: 225,
      }),
    );
    const text = svg.querySelector("text")!;
    expect(text.getAttribute("x")).toBe("100");
    expect(text.querySelector("tspan")!.getAttribute("x")).toBe("100");
  });

  it("exports text that fails the render gate as before", async () => {
    // (RTL: restore can't bring it through the gate, as it does non-NFC)
    const svg = await exportSvg(
      createText("שלום", [{ start: 0, end: 2, bold: true }]),
    );
    expect(svg.querySelector("tspan")).toBeNull();
    expect(svg.querySelector("text")!.textContent).toBe("שלום");
  });

  it("exports styled text that isn't NFC normalized, with its styles", async () => {
    // restore NFC-normalizes styled text (I4), re-keying its styles
    const svg = await exportSvg(
      createText("café", [{ start: 0, end: 2, bold: true }]),
    );
    const tspans = svg.querySelectorAll("tspan");
    expect(Array.from(tspans, (tspan) => tspan.textContent)).toEqual([
      "ca",
      "fé",
    ]);
    expect(tspans[0].getAttribute("font-weight")).toBe("bold");
  });
});
