import { readFileSync } from "node:fs";
import path from "node:path";

import {
  applyDarkModeFilter,
  BOUND_TEXT_PADDING,
  FONT_FAMILY,
  FRAME_STYLE,
  TEXT_RENDERING,
  THEME,
} from "@excalidraw/common";

import { pointFrom } from "@excalidraw/math";

import type {
  ExcalidrawTextElement,
  FractionalIndex,
  NonDeleted,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import type { LocalPoint, Radians } from "@excalidraw/math";

import { getDefaultAppState } from "../../appState";
import * as staticSceneModule from "../../renderer/staticScene";
import { registerFontResolvers } from "../../fonts";
import {
  exportScene,
  getExportContentSize,
  serializeSvg,
} from "../../scene/export";

import { prepareElementsForExport } from "../../data";
import {
  diamondFixture,
  ellipseFixture,
  rectangleWithLinkFixture,
  textFixture,
} from "../fixtures/elementFixture";
import { API } from "../helpers/api";

import type { ExportSceneData } from "../../scene/export";

describe("exportToSvg", () => {
  const ELEMENT_HEIGHT = 100;
  const ELEMENT_WIDTH = 100;
  const ELEMENTS = [
    {
      ...diamondFixture,
      height: ELEMENT_HEIGHT,
      width: ELEMENT_WIDTH,
      index: "a0",
    },
    {
      ...ellipseFixture,
      height: ELEMENT_HEIGHT,
      width: ELEMENT_WIDTH,
      index: "a1",
    },
    {
      ...textFixture,
      height: ELEMENT_HEIGHT,
      width: ELEMENT_WIDTH,
      index: "a2",
    },
    {
      ...textFixture,
      fontFamily: FONT_FAMILY.Nunito, // test embedding external font
      height: ELEMENT_HEIGHT,
      width: ELEMENT_WIDTH,
      index: "a3",
    },
  ] as NonDeletedExcalidrawElement[];

  const DEFAULT_APP_STATE = {
    viewBackgroundColor: "#ffffff",
  };

  it("with default arguments", async () => {
    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: ELEMENTS,
        appState: DEFAULT_APP_STATE,
        files: {},
      },
      config: { canvasBackgroundColor: false },
    });

    expect(svgElement).toMatchSnapshot();
  });

  it("with a CJK font", async () => {
    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: [
          ...ELEMENTS,
          {
            ...textFixture,
            height: ELEMENT_HEIGHT,
            width: ELEMENT_WIDTH,
            text: "中国你好！这是一个测试。中国你好！日本こんにちは！これはテストです。한국 안녕하세요! 이것은 테스트입니다.",
            originalText:
              "中国你好！这是一个测试。中国你好！日本こんにちは！これはテストです。한국 안녕하세요! 이것은 테스트입니다.",
            index: "a4" as FractionalIndex,
          } as NonDeleted<ExcalidrawTextElement>,
        ],
        appState: DEFAULT_APP_STATE,
        files: {},
      },
      config: { canvasBackgroundColor: false },
    });

    expect(svgElement).toMatchSnapshot();
    // extend the timeout, as it needs to first load the fonts from disk and then perform whole woff2 decode, subset and encode (without workers)
  }, 30_000);

  it("with background color", async () => {
    const BACKGROUND_COLOR = "#abcdef";

    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: ELEMENTS,
        appState: {
          ...DEFAULT_APP_STATE,
          viewBackgroundColor: BACKGROUND_COLOR,
        },
        files: {},
      },
    });

    expect(svgElement.querySelector("rect")).toHaveAttribute(
      "fill",
      BACKGROUND_COLOR,
    );
  });

  it("with dark mode", async () => {
    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: ELEMENTS,
        appState: {
          ...DEFAULT_APP_STATE,
        },
        files: {},
      },
      config: {
        canvasBackgroundColor: false,
        theme: THEME.DARK,
      },
    });

    const textElements = svgElement.querySelectorAll("text");
    expect(textElements.length).toBeGreaterThan(0);

    textElements.forEach((textEl) => {
      // fill color should be inverted in dark mode
      expect(textEl.getAttribute("fill")).toBe(
        applyDarkModeFilter(textFixture.strokeColor),
      );
    });
  });

  it("with exportPadding", async () => {
    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: ELEMENTS,
        appState: DEFAULT_APP_STATE,
        files: {},
      },
      config: {
        canvasBackgroundColor: false,
        padding: 0,
      },
    });

    expect(svgElement).toHaveAttribute("height", ELEMENT_HEIGHT.toString());
    expect(svgElement).toHaveAttribute("width", ELEMENT_WIDTH.toString());
    expect(svgElement).toHaveAttribute(
      "viewBox",
      `0 0 ${ELEMENT_WIDTH} ${ELEMENT_HEIGHT}`,
    );
  });

  it("with scale", async () => {
    const SCALE = 2;

    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: ELEMENTS,
        appState: DEFAULT_APP_STATE,
        files: {},
      },
      config: {
        canvasBackgroundColor: false,
        padding: 0,
        scale: SCALE,
      },
    });

    expect(svgElement).toHaveAttribute(
      "height",
      (ELEMENT_HEIGHT * SCALE).toString(),
    );
    expect(svgElement).toHaveAttribute(
      "width",
      (ELEMENT_WIDTH * SCALE).toString(),
    );
  });

  it("with exportEmbedScene", async () => {
    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: ELEMENTS,
        appState: DEFAULT_APP_STATE,
        files: {},
      },
      config: { canvasBackgroundColor: false, embedScene: true },
    });
    expect(svgElement.innerHTML).toMatchSnapshot();
  });

  it("with elements that have a link", async () => {
    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: [rectangleWithLinkFixture] as NonDeletedExcalidrawElement[],
        appState: DEFAULT_APP_STATE,
        files: {},
      },
      config: { canvasBackgroundColor: false },
    });
    expect(svgElement.innerHTML).toMatchSnapshot();
  });

  // #11439: a perfectly horizontal/vertical arrow has a zero-size bounding box.
  // The bound-text "gap" mask must use userSpaceOnUse units, otherwise its
  // objectBoundingBox region collapses to zero area and the whole arrow line
  // disappears from the SVG export (only the label remains).
  it("keeps a horizontal arrow with a bound label visible (#11439)", async () => {
    const arrow = API.createElement({
      type: "arrow",
      id: "arrow-11439",
      width: 200,
      height: 0,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(200, 0)],
      boundElements: [{ type: "text", id: "label-11439" }],
    });
    const label = API.createElement({
      type: "text",
      id: "label-11439",
      text: "label",
      width: 50,
      height: 20,
      containerId: "arrow-11439",
    });

    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: [arrow, label] as NonDeletedExcalidrawElement[],
        appState: DEFAULT_APP_STATE,
        files: null,
      },
      config: { canvasBackgroundColor: false },
    });

    const mask = svgElement.querySelector("mask");
    expect(mask).not.toBeNull();
    expect(mask?.getAttribute("maskUnits")).toBe("userSpaceOnUse");
    // a degenerate (objectBoundingBox) region would be zero-area here
    expect(Number(mask?.getAttribute("width"))).toBeGreaterThan(0);
    expect(Number(mask?.getAttribute("height"))).toBeGreaterThan(0);

    // the masked arrow group still renders its line (not clipped away)
    expect(svgElement.querySelector("g[mask] path")).not.toBeNull();
  });

  it("cuts the same padded hole around an arrow label as the canvas", async () => {
    const arrow = API.createElement({
      type: "arrow",
      id: "arrow-hole",
      x: 100,
      y: 100,
      width: 200,
      height: 0,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(200, 0)],
      boundElements: [{ type: "text", id: "label-hole" }],
    });
    const label = API.createElement({
      type: "text",
      id: "label-hole",
      text: "label",
      width: 50,
      height: 20,
      containerId: "arrow-hole",
    });

    const svgElement = await exportScene({
      type: "svg",
      data: {
        elements: [arrow, label] as NonDeletedExcalidrawElement[],
        appState: DEFAULT_APP_STATE,
        files: null,
      },
      config: { padding: 0, canvasBackgroundColor: false },
    });

    // the mask's first rect is the visible region, sized to the arrow plus
    // its offset within the export; the second is the hole cut for the label
    const [visible, hole] = Array.from(
      svgElement.querySelectorAll("mask rect"),
    );
    expect(hole).toBeDefined();
    const offsetX = Number(visible.getAttribute("width")) - 100 - arrow.width;
    const offsetY = Number(visible.getAttribute("height")) - 100 - arrow.height;

    // the label sits centered on the arrow's midpoint; the hole is its box
    // grown by the padding on every side, in the mask's (arrow-relative)
    // coordinates
    const labelLeft = arrow.x + arrow.width / 2 - label.width / 2;
    const labelTop = arrow.y - label.height / 2;
    expect(Number(hole.getAttribute("x"))).toBe(
      offsetX + labelLeft - arrow.x - BOUND_TEXT_PADDING,
    );
    expect(Number(hole.getAttribute("y"))).toBe(
      offsetY + labelTop - arrow.y - BOUND_TEXT_PADDING,
    );
    expect(Number(hole.getAttribute("width"))).toBe(
      label.width + BOUND_TEXT_PADDING * 2,
    );
    expect(Number(hole.getAttribute("height"))).toBe(
      label.height + BOUND_TEXT_PADDING * 2,
    );
  });
});

describe("exporting an ellipse's wedge", () => {
  // a quarter of a 200x200 ellipse, from 3 o'clock to 6 o'clock: it draws in
  // the box's bottom-right quarter, (100, 100) to (200, 200)
  const createQuarterWedge = () =>
    API.createElement({
      type: "ellipse",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      arc: { start: 0 as Radians, sweep: (Math.PI / 2) as Radians },
    });

  it("sizes an SVG by the wedge, not its whole ellipse", async () => {
    const wedge = createQuarterWedge();

    const svgElement = await exportScene({
      type: "svg",
      data: { elements: [wedge], files: null },
      config: { padding: 0, canvasBackgroundColor: false },
    });

    expect(svgElement).toHaveAttribute("width", "100");
    expect(svgElement).toHaveAttribute("height", "100");
    expect(svgElement).toHaveAttribute("viewBox", "0 0 100 100");
    // moved up and left by the empty quarters, so it starts at the corner
    expect(svgElement.querySelector(`[data-id="${wedge.id}"]`)).toHaveAttribute(
      "transform",
      "translate(-100 -100) rotate(0 100 100)",
    );
  });

  it("sizes a canvas by the wedge, as the export dialog measures it", async () => {
    const elements = [createQuarterWedge()];

    const contentSize = getExportContentSize({ elements, padding: 0 });
    expect(contentSize).toEqual({ width: 100, height: 100, padding: 0 });

    const canvas = await exportScene({
      type: "canvas",
      data: { elements, files: null },
      config: { padding: 0 },
    });
    expect([canvas.width, canvas.height]).toEqual([100, 100]);
  });
});

describe("exportToCanvas", () => {
  it("does not paint over elements beneath a labeled arrow's label (#11591)", async () => {
    const rectangle = API.createElement({
      type: "rectangle",
      id: "rect-11591",
      x: 0,
      y: -50,
      width: 200,
      height: 100,
      backgroundColor: "#ffc9c9",
      fillStyle: "solid",
    });
    const arrow = API.createElement({
      type: "arrow",
      id: "arrow-11591",
      x: -50,
      y: 0,
      width: 300,
      height: 0,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(300, 0)],
      boundElements: [{ type: "text", id: "label-11591" }],
    });
    const label = API.createElement({
      type: "text",
      id: "label-11591",
      text: "label",
      x: 75,
      y: -10,
      width: 50,
      height: 20,
      containerId: "arrow-11591",
    });

    const canvas = await exportScene({
      type: "canvas",
      data: {
        elements: [rectangle, arrow, label],
        appState: { viewBackgroundColor: "#ffffff" },
        files: null,
      },
    });

    const context = canvas.getContext("2d") as any;
    const events = context.__getEvents();

    // the label "hole" must be cut out of the arrow's own strokes via an
    // even-odd clip — erasing (clearRect) or painting the background color
    // (fillRect) over the hole rect would destroy elements rendered beneath
    // the arrow
    expect(
      events.some(
        (event: any) =>
          event.type === "clip" && event.props.fillRule === "evenodd",
      ),
    ).toBe(true);

    const holeWidth = label.width + BOUND_TEXT_PADDING * 2;
    const holeHeight = label.height + BOUND_TEXT_PADDING * 2;
    expect(
      events.filter(
        (event: any) =>
          (event.type === "fillRect" || event.type === "clearRect") &&
          event.props.width === holeWidth &&
          event.props.height === holeHeight,
      ),
    ).toEqual([]);
  });

  it("renders on a CPU-backed canvas", async () => {
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");

    const canvas = await exportScene({
      type: "canvas",
      data: {
        elements: [API.createElement({ type: "rectangle" })],
        files: null,
      },
    });

    // only the first getContext() call's options take effect
    const firstCall = getContextSpy.mock.contexts.indexOf(canvas);
    expect(getContextSpy.mock.calls[firstCall]).toEqual([
      "2d",
      { willReadFrequently: true },
    ]);
    getContextSpy.mockRestore();
  });

  it("draws text with the setting it's measured with", async () => {
    const renderingWhenDrawn: string[] = [];
    const fillTextSpy = vi
      .spyOn(CanvasRenderingContext2D.prototype, "fillText")
      .mockImplementation(function (this: CanvasRenderingContext2D) {
        renderingWhenDrawn.push(this.textRendering);
      });

    await exportScene({
      type: "canvas",
      data: {
        elements: [API.createElement({ type: "text", text: "A V A T A R" })],
        files: null,
      },
    });

    expect(renderingWhenDrawn).toEqual([TEXT_RENDERING]);
    fillTextSpy.mockRestore();
  });
});

describe("registerFontResolvers", () => {
  const METADATA = {
    metrics: {
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
      lineHeight: 1.2,
    },
  };
  const createResolver = () =>
    vi.fn(async () => ({
      fontFaces: [{ uri: "https://example.com/font.woff2" }] as const,
      metadata: METADATA,
    }));

  const exportText = (
    fontFamily: string,
    fontResolvers?: Parameters<typeof registerFontResolvers>[0],
  ) =>
    exportScene({
      type: "svg",
      data: {
        elements: [
          API.createElement({
            type: "text",
            text: "a",
            fontFamily: fontFamily as `${string}:${string}`,
          }),
        ],
        appState: {},
        files: null,
      },
      config: { skipInliningFonts: true, fontResolvers },
    });

  it("resolves custom fonts in every export, until taken back", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resolver = createResolver();
    const unregister = registerFontResolvers({ "test.registered": resolver });

    await exportText("test.registered:First");
    expect(resolver).toHaveBeenCalledWith("First");
    expect(warn).not.toHaveBeenCalled();

    unregister();
    await exportText("test.registered:Second");
    expect(resolver).toHaveBeenCalledTimes(1);
    // nothing supplies the font any more - that isn't silent
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("doesn't resolve the font of a deleted element", async () => {
    const resolver = createResolver();

    await exportScene({
      type: "svg",
      data: {
        elements: [
          API.createElement({
            type: "text",
            text: "a",
            fontFamily: "test.deleted:Gone",
            isDeleted: true,
          }),
        ],
        appState: {},
        files: null,
      },
      config: {
        skipInliningFonts: true,
        fontResolvers: { "test.deleted": resolver },
      },
    });

    expect(resolver).not.toHaveBeenCalled();
  });

  it("lets a resolver passed to the export win", async () => {
    const registered = createResolver();
    const passed = createResolver();
    const unregister = registerFontResolvers({ "test.override": registered });

    await exportText("test.override:Font", { "test.override": passed });

    expect(passed).toHaveBeenCalledWith("Font");
    expect(registered).not.toHaveBeenCalled();
    unregister();
  });

  it("is shared with another copy of the package in the realm", async () => {
    const resolver = createResolver();
    const unregister = registerFontResolvers({ "test.shared": resolver });

    // i.e. `@excalidraw/utils`, or a second bundle - loaded later, at that
    vi.resetModules();
    const otherCopy = await import("../../fonts/resolvers");

    expect(otherCopy.registerFontResolvers).not.toBe(registerFontResolvers);
    expect(otherCopy.getExportFontResolvers()).toMatchObject({
      "test.shared": resolver,
    });
    unregister();
    expect(otherCopy.getExportFontResolvers()).not.toHaveProperty(
      "test.shared",
    );
  });

  it("rejects a provider key the editor wouldn't accept", () => {
    expect(() => registerFontResolvers({ acme: createResolver() })).toThrow(
      "Invalid font provider key",
    );
  });
});

describe("serializeSvg", () => {
  it("serializes a non-breaking space as XML can parse it", async () => {
    const svg = await exportScene({
      type: "svg",
      data: {
        // the entity typed out must survive as text
        elements: [
          API.createElement({ type: "text", text: "a\u00a0b &nbsp; c" }),
        ],
        appState: {},
        files: null,
      },
      config: { skipInliningFonts: true },
    });

    // HTML serialization writes `&nbsp;`, an entity XML doesn't define
    expect(svg.outerHTML).toContain("&nbsp;");

    const markup = serializeSvg(svg);
    expect(markup).toContain("a&#160;b &amp;nbsp; c");

    const parsed = new DOMParser().parseFromString(markup, "image/svg+xml");
    expect(parsed.querySelector("parsererror")).toBe(null);
    expect(parsed.querySelector("text")?.textContent).toBe("a\u00a0b &nbsp; c");
  });
});

describe("export background", () => {
  // an outline arrowhead fakes its hollow interior by filling it with the
  // background color — the arrow's shaft runs into the arrowhead
  const sceneWithOutlineArrow = (viewBackgroundColor = "#ffffff") => ({
    elements: [
      API.createElement({
        type: "arrow",
        width: 100,
        height: 0,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(100, 0)],
        endArrowhead: "triangle_outline",
      }),
    ],
    appState: { viewBackgroundColor },
    files: null,
  });
  const getBackgroundRects = (svg: SVGSVGElement) =>
    Array.from(svg.children).filter((child) => child.tagName === "rect");
  const getCanvasFillStyles = (canvas: HTMLCanvasElement) =>
    (canvas.getContext("2d") as any)
      .__getEvents()
      .filter((event: any) => event.type === "fillStyle")
      .map((event: any) => event.props.value);

  it("exportToSvg paints no background for `false` or a transparent scene background", async () => {
    const svg = await exportScene({
      type: "svg",
      data: sceneWithOutlineArrow(),
      config: { canvasBackgroundColor: false },
    });
    expect(getBackgroundRects(svg)).toEqual([]);

    const svgOfTransparentScene = await exportScene({
      type: "svg",
      data: sceneWithOutlineArrow("transparent"),
    });
    expect(getBackgroundRects(svgOfTransparentScene)).toEqual([]);
  });

  it("exportToSvg fills outline arrowheads with the configured background", async () => {
    const svg = await exportScene({
      type: "svg",
      data: sceneWithOutlineArrow(),
      config: { canvasBackgroundColor: "#000000" },
    });
    expect(getBackgroundRects(svg)[0]).toHaveAttribute("fill", "#000000");
    expect(svg.querySelector('g path[fill="#000000"]')).not.toBeNull();
  });

  it("transparent exports keep filling outline arrowheads with the scene background", async () => {
    const canvas = await exportScene({
      type: "canvas",
      data: sceneWithOutlineArrow(),
      config: { canvasBackgroundColor: false },
    });
    expect(getCanvasFillStyles(canvas)).toContain("#ffffff");

    const svg = await exportScene({
      type: "svg",
      data: sceneWithOutlineArrow(),
      config: { canvasBackgroundColor: false },
    });
    expect(svg.querySelector('g path[fill="#ffffff"]')).not.toBeNull();
  });

  it("JPEG export paints the default background instead of `false`", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const canvas = document.createElement("canvas");

    await exportScene({
      type: "jpeg",
      data: sceneWithOutlineArrow("#abcdef"),
      config: { environment: { createCanvas: () => canvas } },
    });
    // the default background needs no warning
    expect(warn).not.toHaveBeenCalled();

    const canvasWithoutBackground = document.createElement("canvas");
    await exportScene({
      type: "jpeg",
      data: sceneWithOutlineArrow("#abcdef"),
      config: {
        canvasBackgroundColor: false,
        environment: { createCanvas: () => canvasWithoutBackground },
      },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(getCanvasFillStyles(canvasWithoutBackground)).toContain("#abcdef");

    warn.mockRestore();
  });
});

describe("export inputs", () => {
  it("takes only the scene settings from data.appState", async () => {
    const renderSpy = vi.spyOn(staticSceneModule, "renderStaticScene");

    await exportScene({
      type: "canvas",
      data: {
        elements: [API.createElement({ type: "rectangle" })],
        // a live AppState, as JS callers (and the editor) may pass
        appState: {
          ...getDefaultAppState(),
          viewBackgroundColor: "#abcdef",
          openDialog: { name: "elementLinkSelector", sourceElementId: "x" },
          croppingElementId: "x",
        } as ExportSceneData["appState"],
      },
    });

    const { appState } = renderSpy.mock.calls[0][0];
    expect(appState.viewBackgroundColor).toBe("#abcdef");
    expect(appState.openDialog).toBe(null);
    expect(appState.croppingElementId).toBe(null);
    renderSpy.mockRestore();
  });

  it("loads fonts through environment.loadFonts", async () => {
    const loadFonts = vi.fn(async () => {});

    await exportScene({
      type: "svg",
      data: { elements: [API.createElement({ type: "text", text: "hi" })] },
      config: { environment: { loadFonts } },
    });

    expect(loadFonts).toHaveBeenCalledTimes(1);
  });

  it("measures text through environment.textMetrics", async () => {
    const getLineWidth = vi.fn((text: string) => text.length * 100);
    const frame = API.createElement({ type: "frame", width: 450 });

    const svg = await exportScene({
      type: "svg",
      data: { elements: [frame] },
      config: { environment: { textMetrics: { getLineWidth } } },
    });

    // "Frame" is 500 wide by these metrics, so the label is truncated to fit
    // the 450 wide frame
    expect(getLineWidth).toHaveBeenCalledWith("Frame", expect.any(String));
    expect(
      Array.from(svg.querySelectorAll("text")).map((text) => text.textContent),
    ).toContain("F...");
  });

  describe("without a document font set (e.g. a DOM shim like linkedom)", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("exports without loading fonts, warning once", async () => {
      const consoleWarn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => {});
      // jsdom implements no `document.fonts`; only the test document is mocked
      vi.stubGlobal("document", document.implementation.createHTMLDocument());

      // a local font is never loaded, so nothing is missing
      await exportScene({
        type: "svg",
        data: {
          elements: [
            API.createElement({
              type: "text",
              text: "hi",
              fontFamily: FONT_FAMILY.Helvetica,
            }),
          ],
        },
      });
      expect(consoleWarn).not.toHaveBeenCalled();

      for (let i = 0; i < 2; i++) {
        const svg = await exportScene({
          type: "svg",
          data: {
            elements: [API.createElement({ type: "text", text: "hi" })],
          },
        });
        expect(svg.querySelector("text")?.textContent).toBe("hi");
      }
      expect(consoleWarn).toHaveBeenCalledTimes(1);
      expect(consoleWarn).toHaveBeenCalledWith(
        expect.stringContaining("config.environment.loadFonts"),
      );
      consoleWarn.mockRestore();
    });

    it.each([
      ["a local font", FONT_FAMILY.Helvetica],
      ["a font of a provider nobody configured", "test.unconfigured:Brand"],
      ["a font a configured resolver supplies", "test.headless:Brand"],
    ] as const)("needs no `FontFace` either, for %s", async (_, fontFamily) => {
      const consoleWarn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => {});
      const ownerDocument = document.implementation.createHTMLDocument();
      vi.stubGlobal("document", ownerDocument);
      vi.stubGlobal("FontFace", undefined);
      const loadFonts = vi.fn(async () => {});

      // twice: the second export finds the resolved family registered
      for (let i = 0; i < 2; i++) {
        const svg = await exportScene({
          type: "svg",
          data: {
            elements: [
              API.createElement({ type: "text", text: "hi", fontFamily }),
            ],
          },
          config: {
            skipInliningFonts: true,
            fontResolvers: {
              "test.headless": async () => ({
                fontFaces: [{ uri: "https://example.com/font.woff2" }],
                metadata: {
                  metrics: {
                    unitsPerEm: 1000,
                    ascender: 800,
                    descender: -200,
                    lineHeight: 1.2,
                  },
                },
              }),
            },
            environment: { document: ownerDocument, loadFonts },
          },
        });

        expect(svg.querySelector("text")?.textContent).toBe("hi");
      }
      expect(loadFonts).toHaveBeenCalledTimes(2);
      consoleWarn.mockRestore();
    });

    it("embeds a resolved font with no `window`, `document` or `FontFace` at all (i.e. Node)", async () => {
      // the export is handed the document to build the SVG in
      const ownerDocument = document.implementation.createHTMLDocument();
      const font = readFileSync(
        path.resolve(__dirname, "../../fonts/Virgil/Virgil-Regular.woff2"),
      );
      const element = API.createElement({
        type: "text",
        text: "hi",
        fontFamily: "test.node:Virgil",
      });
      vi.stubGlobal("FontFace", undefined);
      vi.stubGlobal("window", undefined);
      vi.stubGlobal("document", undefined);
      vi.stubGlobal("self", undefined);

      const svg = await exportScene({
        type: "svg",
        data: { elements: [element] },
        config: {
          fontResolvers: {
            // a face without a `unicodeRange`
            "test.node": async () => ({
              fontFaces: [
                { uri: `data:font/woff2;base64,${font.toString("base64")}` },
              ],
              metadata: {
                metrics: {
                  unitsPerEm: 1000,
                  ascender: 800,
                  descender: -200,
                  lineHeight: 1.25,
                },
              },
            }),
          },
          environment: { document: ownerDocument, loadFonts: async () => {} },
        },
      });

      expect(svg.querySelector("text")?.textContent).toBe("hi");
      expect(svg.querySelector("style.style-fonts")?.textContent).toMatch(
        /@font-face.*url\(data:/,
      );
    });

    it("loads fonts into a worker's own font set", async () => {
      const fonts = {
        has: () => true,
        add: vi.fn(),
        check: () => false,
        load: vi.fn(async () => []),
      };
      vi.stubGlobal("document", document.implementation.createHTMLDocument());
      vi.stubGlobal("self", { fonts });

      await exportScene({
        type: "svg",
        data: { elements: [API.createElement({ type: "text", text: "hi" })] },
      });

      expect(fonts.load).toHaveBeenCalledWith(
        expect.stringContaining("Excalifont"),
        "hi",
      );
    });
  });

  it("loads fonts into the document it's given (e.g. a popout window's)", async () => {
    const ownerDocument = document.implementation.createHTMLDocument();
    const load = vi.fn(async () => []);
    Object.defineProperty(ownerDocument, "fonts", {
      value: { has: () => true, add: vi.fn(), check: () => false, load },
    });

    await exportScene({
      type: "svg",
      data: { elements: [API.createElement({ type: "text", text: "hi" })] },
      config: { environment: { document: ownerDocument } },
    });

    expect(load).toHaveBeenCalledWith(
      expect.stringContaining("Excalifont"),
      "hi",
    );
  });

  it("renders frame decorations per config.frames", async () => {
    const elements = [API.createElement({ type: "frame" })];
    const countFrameNames = (svg: SVGSVGElement) =>
      Array.from(svg.querySelectorAll("text")).filter(
        (text) => text.textContent === "Frame",
      ).length;

    const svg = await exportScene({ type: "svg", data: { elements } });
    const svgWithoutNames = await exportScene({
      type: "svg",
      data: { elements },
      config: { frames: { name: false } },
    });

    expect(countFrameNames(svg)).toBe(1);
    expect(countFrameNames(svgWithoutNames)).toBe(0);
  });
});

describe("exporting frames", () => {
  const getFrameNameHeight = (exportType: "canvas" | "svg") => {
    const height =
      FRAME_STYLE.nameFontSize * FRAME_STYLE.nameLineHeight +
      FRAME_STYLE.nameOffsetY;
    // canvas rounds dimensions to integers
    if (exportType === "canvas") {
      return Math.round(height);
    }
    return height;
  };

  // a few tests with exportToCanvas (where we can't inspect elements)
  // ---------------------------------------------------------------------------

  describe("exportToCanvas", () => {
    it("exporting canvas with a single frame shouldn't crop if not exporting frame directly", async () => {
      const elements = [
        API.createElement({
          type: "frame",
          width: 100,
          height: 100,
          x: 0,
          y: 0,
        }),
        API.createElement({
          type: "rectangle",
          width: 100,
          height: 100,
          x: 100,
          y: 0,
        }),
      ];

      const canvas = await exportScene({
        type: "canvas",
        data: {
          elements,
          appState: {},
          files: null,
        },
        config: {
          padding: 0,
        },
      });

      expect(canvas.width).toEqual(200);
      expect(canvas.height).toEqual(100 + getFrameNameHeight("canvas"));
    });

    it("exporting canvas with a single frame should crop when exporting frame directly", async () => {
      const frame = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
        x: 0,
        y: 0,
      });
      const elements = [
        frame,
        API.createElement({
          type: "rectangle",
          width: 100,
          height: 100,
          x: 100,
          y: 0,
        }),
      ];

      const canvas = await exportScene({
        type: "canvas",
        data: {
          elements,
          appState: {},
          files: null,
        },
        config: {
          padding: 0,
          exportingFrame: frame,
        },
      });

      expect(canvas.width).toEqual(frame.width);
      expect(canvas.height).toEqual(frame.height);
    });
  });

  // exportToSvg (so we can test for element existence)
  // ---------------------------------------------------------------------------
  describe("exportToSvg", () => {
    it("colors frame names like the editor in the configured theme", async () => {
      const frame = API.createElement({ type: "frame" });

      const svg = await exportScene({
        type: "svg",
        data: { elements: [frame], files: null },
        config: { theme: THEME.DARK },
      });

      const label = Array.from(svg.querySelectorAll("text")).find(
        (text) => text.textContent === "Frame",
      );
      expect(label).toHaveAttribute("fill", FRAME_STYLE.nameColorDarkTheme);
    });

    it("truncates frame names to what fits, down to no name at all", async () => {
      // 10px per character in tests, so "..." is 30 wide
      const svg = await exportScene({
        type: "svg",
        data: {
          elements: [
            API.createElement({ type: "frame", x: 0, width: 20 }),
            API.createElement({ type: "frame", x: 100, width: 35 }),
          ],
        },
      });

      expect(
        Array.from(svg.querySelectorAll("text"))
          .map((text) => text.textContent)
          .filter(Boolean),
      ).toEqual(["..."]);
    });

    it("clips a frame export larger than the frame to the frame", async () => {
      const frame = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
      });
      const child = API.createElement({
        type: "rectangle",
        x: 50,
        y: 20,
        width: 150,
        height: 40,
        frameId: frame.id,
      });
      const data = { elements: [frame, child] };
      const config = { exportingFrame: frame, width: 200, height: 100 };

      const svg = await exportScene({ type: "svg", data, config });
      expect(
        svg.querySelector(
          `g[clip-path="url(#${frame.id})"] [data-id="${child.id}"]`,
        ),
      ).not.toBeNull();

      const canvas = await exportScene({ type: "canvas", data, config });
      const clips = (canvas.getContext("2d") as any)
        .__getEvents()
        .filter((event: any) => event.type === "clip");
      expect(clips).toHaveLength(1);
    });

    it("exporting frame should include overlapping elements, but crop to frame", async () => {
      const frame = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
        x: 0,
        y: 0,
      });
      const frameChild = API.createElement({
        type: "rectangle",
        width: 100,
        height: 100,
        x: 0,
        y: 50,
        frameId: frame.id,
      });
      const rectOverlapping = API.createElement({
        type: "rectangle",
        width: 100,
        height: 100,
        x: 50,
        y: 0,
      });

      const svg = await exportScene({
        type: "svg",
        data: {
          elements: [rectOverlapping, frame, frameChild],
          appState: {},
          files: null,
        },
        config: {
          padding: 0,
          exportingFrame: frame,
        },
      });

      // frame itself isn't exported
      expect(svg.querySelector(`[data-id="${frame.id}"]`)).toBeNull();
      // frame child is exported
      expect(svg.querySelector(`[data-id="${frameChild.id}"]`)).not.toBeNull();
      // overlapping element is exported
      expect(
        svg.querySelector(`[data-id="${rectOverlapping.id}"]`),
      ).not.toBeNull();

      expect(svg.getAttribute("width")).toBe(frame.width.toString());
      expect(svg.getAttribute("height")).toBe(frame.height.toString());
    });

    it("should filter non-overlapping elements when exporting a frame", async () => {
      const frame = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
        x: 0,
        y: 0,
      });
      const frameChild = API.createElement({
        type: "rectangle",
        width: 100,
        height: 100,
        x: 0,
        y: 50,
        frameId: frame.id,
      });
      const elementOutside = API.createElement({
        type: "rectangle",
        width: 100,
        height: 100,
        x: 200,
        y: 0,
      });

      const svg = await exportScene({
        type: "svg",
        data: {
          elements: [frameChild, frame, elementOutside],
          appState: {},
          files: null,
        },
        config: {
          padding: 0,
          exportingFrame: frame,
        },
      });

      // frame itself isn't exported
      expect(svg.querySelector(`[data-id="${frame.id}"]`)).toBeNull();
      // frame child is exported
      expect(svg.querySelector(`[data-id="${frameChild.id}"]`)).not.toBeNull();
      // non-overlapping element is not exported
      expect(svg.querySelector(`[data-id="${elementOutside.id}"]`)).toBeNull();

      expect(svg.getAttribute("width")).toBe(frame.width.toString());
      expect(svg.getAttribute("height")).toBe(frame.height.toString());
    });

    it("should export multiple frames when selected, excluding overlapping elements", async () => {
      const frame1 = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
        x: 0,
        y: 0,
      });
      const frame2 = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
        x: 200,
        y: 0,
      });

      const frame1Child = API.createElement({
        type: "rectangle",
        width: 100,
        height: 100,
        x: 0,
        y: 50,
        frameId: frame1.id,
      });
      const frame2Child = API.createElement({
        type: "rectangle",
        width: 100,
        height: 100,
        x: 200,
        y: 0,
        frameId: frame2.id,
      });
      const frame2Overlapping = API.createElement({
        type: "rectangle",
        width: 100,
        height: 100,
        x: 350,
        y: 0,
      });

      // low-level exportToSvg api expects elements to be pre-filtered, so let's
      // use the filter we use in the editor
      const { exportedElements, exportingFrame } = prepareElementsForExport(
        [frame1Child, frame1, frame2Child, frame2, frame2Overlapping],
        {
          selectedElementIds: { [frame1.id]: true, [frame2.id]: true },
        },
        true,
      );

      const svg = await exportScene({
        type: "svg",
        data: {
          elements: exportedElements,
          appState: {},
          files: null,
        },
        config: {
          padding: 0,
          exportingFrame,
        },
      });

      // frames themselves should be exported when multiple frames selected
      expect(svg.querySelector(`[data-id="${frame1.id}"]`)).not.toBeNull();
      expect(svg.querySelector(`[data-id="${frame2.id}"]`)).not.toBeNull();
      // children should be epxorted
      expect(svg.querySelector(`[data-id="${frame1Child.id}"]`)).not.toBeNull();
      expect(svg.querySelector(`[data-id="${frame2Child.id}"]`)).not.toBeNull();
      // overlapping elements or non-overlapping elements should not be exported
      expect(
        svg.querySelector(`[data-id="${frame2Overlapping.id}"]`),
      ).toBeNull();

      expect(svg.getAttribute("width")).toBe(
        (frame2.x + frame2.width).toString(),
      );
      expect(svg.getAttribute("height")).toBe(
        (frame2.y + frame2.height + getFrameNameHeight("svg")).toString(),
      );
    });

    it("should render frame alone when not selected", async () => {
      const frame = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
        x: 0,
        y: 0,
      });

      // low-level exportToSvg api expects elements to be pre-filtered, so let's
      // use the filter we use in the editor
      const { exportedElements, exportingFrame } = prepareElementsForExport(
        [frame],
        {
          selectedElementIds: {},
        },
        false,
      );

      const svg = await exportScene({
        type: "svg",
        data: {
          elements: exportedElements,
          appState: {},
          files: null,
        },
        config: {
          padding: 0,
          exportingFrame,
        },
      });

      // frame itself isn't exported
      expect(svg.querySelector(`[data-id="${frame.id}"]`)).not.toBeNull();

      expect(svg.getAttribute("width")).toBe(frame.width.toString());
      expect(svg.getAttribute("height")).toBe(
        (frame.height + getFrameNameHeight("svg")).toString(),
      );
    });

    it("should not export frame-overlapping elements belonging to different frame", async () => {
      const frame1 = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
        x: 0,
        y: 0,
      });
      const frame2 = API.createElement({
        type: "frame",
        width: 100,
        height: 100,
        x: 200,
        y: 0,
      });

      const frame1Child = API.createElement({
        type: "rectangle",
        width: 150,
        height: 100,
        x: 0,
        y: 50,
        frameId: frame1.id,
      });
      const frame2Child = API.createElement({
        type: "rectangle",
        width: 150,
        height: 100,
        x: 50,
        y: 0,
        frameId: frame2.id,
      });

      // low-level exportToSvg api expects elements to be pre-filtered, so let's
      // use the filter we use in the editor
      const { exportedElements, exportingFrame } = prepareElementsForExport(
        [frame1Child, frame1, frame2Child, frame2],
        {
          selectedElementIds: { [frame1.id]: true },
        },
        true,
      );

      const svg = await exportScene({
        type: "svg",
        data: {
          elements: exportedElements,
          appState: {},
          files: null,
        },
        config: {
          padding: 0,
          exportingFrame,
        },
      });

      // frame shouldn't be exported
      expect(svg.querySelector(`[data-id="${frame1.id}"]`)).toBeNull();
      // frame1 child should be epxorted
      expect(svg.querySelector(`[data-id="${frame1Child.id}"]`)).not.toBeNull();
      // frame2 child should not be exported even if it physically overlaps with
      // frame1
      expect(svg.querySelector(`[data-id="${frame2Child.id}"]`)).toBeNull();

      expect(svg.getAttribute("width")).toBe(frame1.width.toString());
      expect(svg.getAttribute("height")).toBe(frame1.height.toString());
    });
  });
});
