import {
  applyDarkModeFilter,
  FONT_FAMILY,
  getFontFamilyString,
  getFontMetadata,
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
  TEXT_LINK_COLOR,
} from "@excalidraw/element";

import type {
  ExcalidrawTextElement,
  FractionalIndex,
  NonDeletedExcalidrawElement,
  TextStyles,
} from "@excalidraw/element/types";

import { exportScene } from "../../scene/export";
import { API } from "../helpers/api";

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
  others: readonly NonDeletedExcalidrawElement[] = [],
) =>
  exportScene({
    type: "svg",
    data: {
      elements: [...others, element],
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

  it("places scaled runs on their lines' baselines, in their sizes", async () => {
    const lineHeight = getLineHeight(fontFamily);
    const element = createText("ab\ncd", [
      { start: 1, end: 2, fontScale: 2 },
      { start: 3, end: 4, fontScale: 0.5, underline: true },
    ]);
    const svg = await exportSvg(element);
    const texts = [...svg.querySelectorAll("text")];
    const firstHeight = 40 * lineHeight;
    const firstBaseline = getVerticalOffset(fontFamily, 40, firstHeight);
    const secondBaseline = firstHeight + baseline;
    expect(texts.map((text) => text.getAttribute("y"))).toEqual([
      `${firstBaseline}`,
      `${secondBaseline}`,
    ]);
    expect(
      texts.map((text) =>
        [...text.querySelectorAll("tspan")].map((tspan) => [
          tspan.textContent,
          tspan.getAttribute("x"),
          tspan.getAttribute("font-size"),
        ]),
      ),
    ).toEqual([
      [
        ["a", "0", null],
        ["b", "10", "40px"],
      ],
      [
        ["c", "0", "10px"],
        ["d", "5", null],
      ],
    ]);
    const underline = getTextGroup(svg).querySelector("rect")!;
    expect(underline.getAttribute("y")).toBe(
      `${secondBaseline + getUnderlineOffset(10)}`,
    );
    expect(underline.getAttribute("width")).toBe("5");
    expect(getTextGroup(svg).outerHTML).toMatchSnapshot();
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

  describe("highlights", () => {
    const YELLOW = "#ffec99";
    const { unitsPerEm, ascender, descender } =
      getFontMetadata(fontFamily).metrics;
    const ascent = (ascender / unitsPerEm) * fontSize;
    const contentHeight = ((ascender - descender) / unitsPerEm) * fontSize;

    it("puts a rect over the content area before the text", async () => {
      const svg = await exportSvg(
        createText("aaa bbb ccc", [{ start: 4, end: 7, highlight: YELLOW }]),
      );
      const group = getTextGroup(svg);
      expect([...group.children].map((child) => child.tagName)).toEqual([
        "rect",
        "text",
      ]);
      const rect = group.children[0];
      expect(
        ["x", "y", "width", "height", "fill"].map((name) =>
          rect.getAttribute(name),
        ),
      ).toEqual([
        "40",
        `${baseline - ascent}`,
        "30",
        `${contentHeight}`,
        YELLOW,
      ]);
      // a paint-only key: no tspan split, no fill on the text
      expect(group.querySelectorAll("tspan")).toHaveLength(1);
    });

    it("puts every line's highlights before any text", async () => {
      const svg = await exportSvg(
        createText("aaa\nbbb", [{ start: 0, end: 7, highlight: YELLOW }]),
      );
      expect(
        [...getTextGroup(svg).children].map((child) => child.tagName),
      ).toEqual(["rect", "rect", "text", "text"]);
    });

    it("filters run and highlight colors in dark mode", async () => {
      const svg = await exportSvg(
        createText("abc", [
          { start: 0, end: 1, color: "#1971c2" },
          { start: 1, end: 3, highlight: YELLOW },
        ]),
        THEME.DARK,
      );
      const group = getTextGroup(svg);
      expect(group.querySelector("rect")!.getAttribute("fill")).toBe(
        applyDarkModeFilter(YELLOW),
      );
      expect(group.querySelector("tspan")!.getAttribute("fill")).toBe(
        applyDarkModeFilter("#1971c2"),
      );
    });

    it("renders a highlight on a container's label", async () => {
      const container = API.createElement({
        type: "rectangle",
        width: 200,
        height: 60,
        boundElements: [{ type: "text", id: "styled-text" }],
      });
      const svg = await exportSvg(
        createText("abc", [{ start: 0, end: 3, highlight: YELLOW }], {
          containerId: container.id,
          textAlign: "center",
          width: 30,
        }),
        THEME.LIGHT,
        [container as NonDeletedExcalidrawElement],
      );
      const group = getTextGroup(svg);
      expect(group.firstElementChild!.tagName).toBe("rect");
      expect(group.firstElementChild!.getAttribute("fill")).toBe(YELLOW);
    });

    it("renders a highlight on a sticky note's label", async () => {
      const note = API.createElement({
        type: "stickynote",
        boundElements: [{ type: "text", id: "styled-text" }],
        created: null,
      });
      const svg = await exportSvg(
        createText("abc", [{ start: 0, end: 3, highlight: YELLOW }], {
          containerId: note.id,
          textAlign: "center",
          width: 30,
        }),
        THEME.LIGHT,
        [note as NonDeletedExcalidrawElement],
      );
      const group = [...svg.querySelectorAll("text")]
        .map((text) => text.parentElement!)
        .find((parent) => parent.getAttribute("data-id") === "styled-text")!;
      expect(group.firstElementChild!.tagName).toBe("rect");
      expect(group.firstElementChild!.getAttribute("fill")).toBe(YELLOW);
    });
  });

  describe("links", () => {
    const link = "https://example.com/?a=1&b=2";

    it("wraps a link's tspan in an <a> inside the <text>", async () => {
      const svg = await exportSvg(
        createText("see docs now", [{ start: 4, end: 8, link }]),
      );
      const group = getTextGroup(svg);
      const text = group.querySelector("text")!;
      expect([...text.children].map((child) => child.tagName)).toEqual([
        "tspan",
        "a",
        "tspan",
      ]);
      const anchor = text.querySelector("a")!;
      expect(anchor.getAttribute("href")).toBe(link);
      const tspan = anchor.querySelector("tspan")!;
      expect(tspan.textContent).toBe("docs");
      expect(tspan.getAttribute("x")).toBe("40");
      expect(tspan.getAttribute("fill")).toBe(TEXT_LINK_COLOR);
      // underlined, in the link color, as a rect
      const rect = group.querySelector("rect")!;
      expect(
        ["x", "y", "width", "fill"].map((name) => rect.getAttribute(name)),
      ).toEqual([
        "40",
        `${baseline + getUnderlineOffset(fontSize)}`,
        "40",
        TEXT_LINK_COLOR,
      ]);
      // the href is escaped in the markup
      expect(group.outerHTML).toContain(
        'href="https://example.com/?a=1&amp;b=2"',
      );
      expect(group.outerHTML).toMatchSnapshot();
    });

    it("filters the link color in dark mode", async () => {
      const svg = await exportSvg(
        createText("abc", [{ start: 0, end: 3, link }]),
        THEME.DARK,
      );
      const group = getTextGroup(svg);
      const dark = applyDarkModeFilter(TEXT_LINK_COLOR);
      expect(group.querySelector("tspan")!.getAttribute("fill")).toBe(dark);
      expect(group.querySelector("rect")!.getAttribute("fill")).toBe(dark);
    });

    it("keeps a link's own color, without an underline", async () => {
      const svg = await exportSvg(
        createText("abc", [{ start: 0, end: 3, link, color: "#e03131" }]),
      );
      const group = getTextGroup(svg);
      expect(group.querySelector("tspan")!.getAttribute("fill")).toBe(
        "#e03131",
      );
      expect(group.querySelector("a")).not.toBeNull();
      expect(group.querySelector("rect")).toBeNull();
    });

    it("writes only http(s) and mailto hrefs", async () => {
      const svg = await exportSvg(
        createText("abcd", [
          { start: 0, end: 1, link: "mailto:a@example.com" },
          { start: 1, end: 2, link: "ftp://example.com" },
          { start: 2, end: 3, link: "www.example.com" },
          { start: 3, end: 4, link: "http://example.com" },
        ]),
      );
      expect(
        [...svg.querySelectorAll("a")].map((a) => a.getAttribute("href")),
      ).toEqual(["mailto:a@example.com", "http://example.com"]);
      // the others still look like links
      expect(
        [...svg.querySelectorAll("tspan")].map((tspan) =>
          tspan.getAttribute("fill"),
        ),
      ).toEqual([
        TEXT_LINK_COLOR,
        TEXT_LINK_COLOR,
        TEXT_LINK_COLOR,
        TEXT_LINK_COLOR,
      ]);
    });

    it("never writes a script link, even one stored unsanitized", async () => {
      const element = createText("abc", [{ start: 0, end: 3, link }]);
      const svg = await exportSvg({
        ...element,
        textStyles: [
          // eslint-disable-next-line no-script-url
          { start: 0, end: 3, link: "javascript:alert(1)" },
        ],
      } as NonDeletedExcalidrawElement);
      expect(svg.querySelector("text a")).toBeNull();
      expect(svg.innerHTML).not.toContain("javascript");
    });

    it("keeps the whole element's link, with no <a> inside it", async () => {
      const svg = await exportSvg(
        createText("abc", [{ start: 0, end: 3, link }], {
          link: "https://excalidraw.com",
        }),
      );
      const anchors = [...svg.querySelectorAll("a")];
      expect(anchors.map((a) => a.getAttribute("href"))).toEqual([
        "https://excalidraw.com",
      ]);
      expect(anchors[0].querySelector("text")).not.toBeNull();
    });
  });
});
