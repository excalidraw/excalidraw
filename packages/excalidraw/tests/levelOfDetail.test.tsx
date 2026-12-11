import { rough } from "@excalidraw/sloppy";

import * as Element from "@excalidraw/element";
import { applyDarkModeFilter } from "@excalidraw/common";
import { pointFrom, type LocalPoint } from "@excalidraw/math";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import { getDefaultAppState } from "../appState";
import { renderStaticScene } from "../renderer/staticScene";
import * as TextStub from "../renderer/textStub";
import { Renderer } from "../scene/Renderer";

import { API } from "./helpers/api";

import type {
  AppState,
  ElementRenderOverrides,
  NormalizedZoomValue,
} from "../types";
import type { StaticCanvasRenderConfig } from "../scene/types";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("static scene level of detail", () => {
  // link icons are drawn only once their image decoded, which jsdom never
  // does on its own
  const renderEnvironment: Element.RenderEnvironment = {
    createCanvas: () => document.createElement("canvas"),
    createImage: () => {
      const image = document.createElement("img");
      Object.defineProperty(image, "complete", { value: true });
      Object.defineProperty(image, "naturalWidth", { value: 16 });
      return image;
    },
  };

  /** Rounded off the float noise of the zoom's scaling. */
  const round = (value: number) => Math.round(value * 1e6) / 1e6;

  /** A rendered rectangle, in CSS pixels. */
  type Fill = {
    x: number;
    y: number;
    width: number;
    height: number;
    color: string | CanvasGradient | CanvasPattern;
    alpha: number;
  };

  const setup = (elements: NonDeletedExcalidrawElement[]) => {
    const scene = new Element.Scene(elements, { skipValidation: true });
    const renderer = new Renderer(scene);
    const appState: AppState = {
      ...getDefaultAppState(),
      width: 1000,
      height: 1000,
      offsetLeft: 0,
      offsetTop: 0,
      scrollX: 0,
      scrollY: 0,
      // a transparent background clears the canvas instead of filling it, so
      // every fill recorded is an element's
      viewBackgroundColor: "transparent",
    };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1000;
    const context = canvas.getContext("2d")!;
    const renderConfig: StaticCanvasRenderConfig = {
      imageCache: new Map(),
      renderGrid: false,
      isExporting: false,
      scale: 1,
      renderEnvironment,
      canvasBackgroundColor: "#fff",
      embedsValidationStatus: new Map(),
      elementsPendingErasure: new Set(),
      pendingFlowchartNodes: null,
      theme: "light",
    };

    const fills: Fill[] = [];
    const fillRect = vi.mocked(context.fillRect).getMockImplementation()!;
    vi.spyOn(context, "fillRect").mockImplementation((x, y, width, height) => {
      const { a, d, e, f } = context.getTransform();
      fills.push({
        x: round(a * x + e),
        y: round(d * y + f),
        width: round(a * width),
        height: round(d * height),
        color: context.fillStyle,
        alpha: context.globalAlpha,
      });
      fillRect.call(context, x, y, width, height);
    });
    const drawImage = vi.spyOn(context, "drawImage");

    const draw = (
      zoom: number,
      config: Partial<StaticCanvasRenderConfig> = {},
      stateOverrides: Partial<AppState> = {},
    ) => {
      fills.length = 0;
      drawImage.mockClear();
      const state = {
        ...appState,
        ...stateOverrides,
        zoom: { value: zoom as NormalizedZoomValue },
      };
      const { elementsMap, visibleElements } = renderer.getRenderableElements({
        ...state,
        selectedElements: [],
      });
      renderStaticScene({
        canvas,
        rc: rough.canvas(canvas),
        scale: 1,
        elementsMap,
        allElementsMap: scene.getNonDeletedElementsMap(),
        visibleElements,
        appState: state,
        renderConfig: { ...renderConfig, ...config },
      });
      return { fills: [...fills], blits: drawImage.mock.calls.length };
    };

    return { context, draw };
  };

  /** A zoom gesture: bitmaps are kept at their old scale until it ends. */
  const zooming: Partial<AppState> = { shouldCacheIgnoreZoom: true };

  it("draws an element larger than the stub size from its bitmap", () => {
    const rect = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 100,
      height: 50,
      backgroundColor: "#ffc9c9",
    });
    const { draw } = setup([rect]);
    expect(draw(1)).toEqual({ fills: [], blits: 1 });
    expect(Element.elementWithCanvasCache.get(rect)).toBeDefined();
  });

  it("draws an element at most 2px thin on a side as a rectangle of its background, without a bitmap", () => {
    // 1 + a stroke of 1 is 2px thick at 100%; a hachure background still
    // counts as the background
    const rect = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 100,
      height: 1,
      strokeWidth: 1,
      strokeColor: "#1971c2",
      backgroundColor: "#ffc9c9",
      fillStyle: "hachure",
      opacity: 50,
    });
    const { draw } = setup([rect]);
    expect(draw(1)).toEqual({
      fills: [
        {
          x: 99.5,
          y: 99.5,
          width: 101,
          height: 2,
          color: "#ffc9c9",
          alpha: 0.5,
        },
      ],
      blits: 0,
    });
    expect(Element.elementWithCanvasCache.get(rect)).toBeUndefined();
  });

  it("draws a long element under 0.5px thick as a stub at its true thickness", () => {
    // 3 + a stroke of 1 is 0.4px thick at 10%, but 100px long
    const rect = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 1000,
      height: 3,
      strokeWidth: 1,
      backgroundColor: "#ffc9c9",
    });
    const { draw } = setup([rect]);
    expect(draw(0.1)).toEqual({
      fills: [
        {
          x: 9.95,
          y: 9.95,
          width: 100.1,
          height: 0.4,
          color: "#ffc9c9",
          alpha: 1,
        },
      ],
      blits: 0,
    });
  });

  it("draws nothing for an element under 0.5px on both sides, not even its link icon", () => {
    // 3 + a stroke of 1 is 0.4px square at 10%
    const rect = {
      ...API.createElement({
        type: "rectangle",
        x: 100,
        y: 100,
        width: 3,
        height: 3,
        strokeWidth: 1,
        backgroundColor: "#ffc9c9",
      }),
      link: "https://example.com",
    };
    const { draw } = setup([rect]);
    expect(draw(0.1)).toEqual({ fills: [], blits: 0 });
    expect(Element.elementWithCanvasCache.get(rect)).toBeUndefined();
    // a stub still has its link icon
    expect(draw(0.5)).toEqual({
      fills: [expect.objectContaining({ width: 2, height: 2 })],
      blits: 1,
    });
  });

  it("follows the zoom", () => {
    const rect = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 3,
      height: 3,
      strokeWidth: 1,
      backgroundColor: "#ffc9c9",
    });
    const { draw } = setup([rect]);
    // 3 + a stroke of 1 is 4px square at 100%, 2px at 50% and 0.4px at 10%
    expect(draw(1)).toEqual({ fills: [], blits: 1 });
    expect(draw(0.5)).toEqual({
      fills: [expect.objectContaining({ width: 2, height: 2 })],
      blits: 0,
    });
    expect(draw(0.1)).toEqual({ fills: [], blits: 0 });
    expect(draw(1)).toEqual({ fills: [], blits: 1 });
  });

  it("draws a text's stub at its bounds and opacity, textured in its color through the dark mode filter", () => {
    const text = API.createElement({
      type: "text",
      x: 100,
      y: 200,
      text: "hello",
      fontSize: 10,
      width: 30,
      height: 12.5,
      strokeColor: "#1971c2",
      opacity: 50,
    });
    const { draw } = setup([text]);
    const getTextStubPattern = vi.spyOn(TextStub, "getTextStubPattern");
    // 12.5 tall at 10% is 1.25px: a text has no stroke to add
    expect(draw(0.1)).toEqual({
      fills: [
        {
          x: 10,
          y: 20,
          width: 3,
          height: 1.25,
          color: expect.any(CanvasPattern),
          alpha: 0.5,
        },
      ],
      blits: 0,
    });
    expect(getTextStubPattern).toHaveBeenLastCalledWith(
      renderEnvironment,
      "#1971c2",
    );
    draw(0.1, { theme: "dark" });
    expect(getTextStubPattern).toHaveBeenLastCalledWith(
      renderEnvironment,
      applyDarkModeFilter("#1971c2"),
    );
  });

  it("shares one pattern per text color, anchored to the scene once per frame", () => {
    const text = (x: number, strokeColor: string) =>
      API.createElement({
        type: "text",
        x,
        y: 200,
        text: "hello",
        width: 30,
        height: 12.5,
        strokeColor,
      });
    const rect = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 100,
      height: 1,
      strokeWidth: 1,
      backgroundColor: "#ffc9c9",
    });
    const { draw } = setup([
      text(100, "#1971c2"),
      text(200, "#1971c2"),
      text(300, "#e03131"),
      rect,
    ]);
    const scroll = { scrollX: 30, scrollY: 20 };
    const [blue, otherBlue, red, solid] = draw(0.1, {}, scroll).fills.map(
      (fill) => fill.color,
    );
    expect(blue).toBeInstanceOf(CanvasPattern);
    expect(otherBlue).toBe(blue);
    expect(red).toBeInstanceOf(CanvasPattern);
    expect(red).not.toBe(blue);
    // other stubs stay solid
    expect(solid).toBe("#ffc9c9");

    const patterns = [blue, red] as CanvasPattern[];
    patterns.forEach((pattern) => vi.mocked(pattern.setTransform).mockClear());
    draw(0.1, {}, scroll);
    for (const pattern of patterns) {
      // a device pixel is 10 scene units at 10%, and the scene's origin is
      // at the scroll
      const texel = TextStub.TEXT_STUB_TEXEL_SIZE * 10;
      expect(pattern.setTransform).toHaveBeenCalledTimes(1);
      expect(pattern.setTransform).toHaveBeenCalledWith({
        a: texel,
        b: 0,
        c: 0,
        d: texel,
        e: 30,
        f: 20,
      });
    }
  });

  it("generates the same text-like texture every time, as light as small text", () => {
    const alpha = TextStub.generateTextStubAlpha();
    expect(TextStub.generateTextStubAlpha()).toEqual(alpha);
    const mean =
      alpha.reduce((sum, value) => sum + value, 0) / alpha.length / 255;
    expect(mean).toBeCloseTo(0.14, 2);
    // lines of words, not uniform grain: empty rows between the lines, and
    // gaps between the words of a line
    const side = Math.sqrt(alpha.length);
    const rows = Array.from({ length: side }, (_, y) =>
      alpha.subarray(y * side, (y + 1) * side),
    );
    const lines = rows.filter((row) => row.some((value) => value > 0));
    const leading = 1 - lines.length / rows.length;
    expect(leading).toBeGreaterThan(0.2);
    expect(leading).toBeLessThan(0.5);
    const gaps =
      lines.reduce(
        (sum, row) => sum + row.filter((value) => value === 0).length,
        0,
      ) /
      (lines.length * side);
    expect(gaps).toBeGreaterThan(0.1);
    expect(gaps).toBeLessThan(0.4);
  });

  it("draws an image's stub in the placeholder gray of the theme, whatever its colors", () => {
    const image = API.createElement({
      type: "image",
      x: 100,
      y: 100,
      width: 100,
      height: 15,
      backgroundColor: "#ffc9c9",
      strokeColor: "#1971c2",
    });
    const { draw } = setup([image]);
    // 15 tall at 10% is 1.5px
    expect(draw(0.1)).toEqual({
      fills: [
        expect.objectContaining({
          height: 1.5,
          color: Element.IMAGE_PLACEHOLDER_COLOR.light.toLowerCase(),
        }),
      ],
      blits: 0,
    });
    expect(draw(0.1, { theme: "dark" }).fills).toEqual([
      expect.objectContaining({
        color: Element.IMAGE_PLACEHOLDER_COLOR.dark.toLowerCase(),
      }),
    ]);
  });

  it("draws nothing for a stub whose background and stroke are transparent", () => {
    const rect = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 100,
      height: 1,
      strokeWidth: 1,
      backgroundColor: "transparent",
      strokeColor: "transparent",
    });
    const { draw } = setup([rect]);
    expect(draw(1)).toEqual({ fills: [], blits: 0 });
    expect(Element.elementWithCanvasCache.get(rect)).toBeUndefined();
  });

  it.each([
    ["line", { type: "line" as const }],
    ["arrow", { type: "arrow" as const }],
    ["elbow arrow", { type: "arrow" as const, elbowed: true }],
  ])("draws a thin %s in full, never as a stub", (_, props) => {
    const linear = API.createElement({
      ...props,
      x: 100,
      y: 100,
      strokeWidth: 1,
      roughness: 0,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(300, 0)],
    });
    const { draw } = setup([linear]);
    // a stroke of 1 is 0.5px thick at 50%
    expect(draw(0.5)).toEqual({ fills: [], blits: 1 });
    // nor during a zoom gesture without a bitmap
    Element.elementWithCanvasCache.delete(linear);
    expect(draw(0.4, {}, zooming)).toEqual({ fills: [], blits: 1 });
  });

  it("counts the stroke width toward whether a line is hidden", () => {
    const line = (strokeWidth: number) =>
      API.createElement({
        type: "line",
        x: 100,
        y: 100,
        strokeWidth,
        roughness: 0,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(3, 0)],
      });
    // at 10%, 3 long with a stroke of 4 is 0.7 × 0.4px, with 1 0.4 × 0.1px
    expect(setup([line(4)]).draw(0.1)).toEqual({ fills: [], blits: 1 });
    expect(setup([line(1)]).draw(0.1)).toEqual({ fills: [], blits: 0 });
  });

  it("evaluates a label apart from its container", () => {
    const container = API.createElement({
      type: "rectangle",
      id: "container",
      x: 100,
      y: 100,
      width: 300,
      height: 100,
      boundElements: [{ id: "label", type: "text" }],
    });
    const label = API.createElement({
      type: "text",
      id: "label",
      containerId: container.id,
      x: 200,
      y: 140,
      text: "label",
      fontSize: 10,
      width: 30,
      height: 12.5,
      strokeColor: "#1971c2",
    });
    const { draw } = setup([container, label]);
    // 100 is 10px tall at 10%, the label's 12.5 only 1.25px
    expect(draw(0.1)).toEqual({
      fills: [
        expect.objectContaining({
          y: 14,
          color: expect.any(CanvasPattern),
          alpha: 1,
        }),
      ],
      blits: 1,
    });
    expect(Element.elementWithCanvasCache.get(label)).toBeUndefined();
  });

  it("draws a stub where and as opaque as the element would be, inside its frame's clip", () => {
    const frame = API.createElement({
      type: "frame",
      id: "frame",
      x: 0,
      y: 0,
      width: 1000,
      height: 1000,
      opacity: 50,
    });
    const rect = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 100,
      height: 1,
      strokeWidth: 1,
      frameId: frame.id,
      backgroundColor: "#ffc9c9",
    });
    const { context, draw } = setup([rect, frame]);
    const order: string[] = [];
    vi.spyOn(context, "clip").mockImplementation(() => order.push("clip"));
    const overrides: ElementRenderOverrides = new Map([
      [rect.id, { offset: { x: 20, y: 10 }, opacity: 50 }],
    ]);
    const { fills } = draw(1, { elementRenderOverrides: overrides });
    order.push("fill");
    expect(order).toEqual(["clip", "fill"]);
    expect(fills).toEqual([
      expect.objectContaining({ x: 119.5, y: 109.5, alpha: 0.25 }),
    ]);
  });

  it("always draws frames in full", () => {
    const frame = API.createElement({
      type: "frame",
      x: 100,
      y: 100,
      width: 200,
      height: 10,
    });
    const { draw } = setup([frame]);
    const renderElement = vi.spyOn(Element, "renderElement");
    // 10 is 1px tall at 10%
    expect(draw(0.1, {}, zooming).fills).toEqual([]);
    expect(renderElement).toHaveBeenCalledWith(
      frame,
      ...Array(7).fill(expect.anything()),
    );
  });

  describe("during a zoom gesture", () => {
    const setupGesture = () => {
      // 102 × 22 and 100 × 25: at 30% 6.6px and 7.5px thick, at 40% 8.8px
      // and 10px
      const rect = API.createElement({
        type: "rectangle",
        x: 100,
        y: 100,
        width: 100,
        height: 20,
        strokeWidth: 2,
        backgroundColor: "#ffc9c9",
      });
      const text = API.createElement({
        type: "text",
        x: 100,
        y: 200,
        text: "hello",
        width: 100,
        height: 25,
        strokeColor: "#1971c2",
      });
      return { rect, text, ...setup([rect, text]) };
    };

    it("stubs an element up to 8px thick without a bitmap until it ends", () => {
      const { rect, text, draw } = setupGesture();
      expect(draw(0.3, {}, zooming)).toEqual({
        fills: [
          expect.objectContaining({
            height: 6.6,
            color: "#ffc9c9",
            alpha: 1,
          }),
          expect.objectContaining({
            height: 7.5,
            color: expect.any(CanvasPattern),
            alpha: 1,
          }),
        ],
        blits: 0,
      });
      expect(Element.elementWithCanvasCache.get(rect)).toBeUndefined();
      expect(Element.elementWithCanvasCache.get(text)).toBeUndefined();
      // once the gesture ends, the bitmaps are generated
      expect(draw(0.3)).toEqual({ fills: [], blits: 2 });
      expect(Element.elementWithCanvasCache.get(rect)).toBeDefined();
      expect(Element.elementWithCanvasCache.get(text)).toBeDefined();
      // and kept, at their old scale, through the next gesture
      expect(draw(0.25, {}, zooming)).toEqual({ fills: [], blits: 2 });
      // which still stubs what's at most 2px thick
      expect(draw(0.02, {}, zooming)).toEqual({
        fills: [expect.anything(), expect.anything()],
        blits: 0,
      });
    });

    it("draws an element over 8px thick in full, generating its bitmap", () => {
      const { rect, text, draw } = setupGesture();
      expect(draw(0.4, {}, zooming)).toEqual({ fills: [], blits: 2 });
      expect(Element.elementWithCanvasCache.get(rect)).toBeDefined();
      expect(Element.elementWithCanvasCache.get(text)).toBeDefined();
    });

    it("outlines an unfilled shape's stub instead of filling it", () => {
      // 102 × 22 with its stroke: at 30% 6.6px thick, at 5% 1.1px
      const box = API.createElement({
        type: "rectangle",
        x: 100,
        y: 100,
        width: 100,
        height: 20,
        strokeWidth: 2,
        strokeColor: "#1971c2",
        backgroundColor: "transparent",
      });
      const { context, draw } = setup([box]);
      const strokes: unknown[] = [];
      vi.spyOn(context, "strokeRect").mockImplementation(
        (x, y, width, height) => {
          strokes.push({
            rect: [x, y, width, height],
            color: context.strokeStyle,
            lineWidth: context.lineWidth,
          });
        },
      );

      // the stroke centered on the shape's outline, as it's drawn in full
      expect(draw(0.3, {}, zooming)).toEqual({ fills: [], blits: 0 });
      expect(strokes).toEqual([
        { rect: [100, 100, 100, 20], color: "#1971c2", lineWidth: 2 },
      ]);

      // at most 2px thick, its sides would merge: filled like any stub
      strokes.length = 0;
      expect(draw(0.05, {}, zooming)).toEqual({
        fills: [expect.objectContaining({ height: 1.1, color: "#1971c2" })],
        blits: 0,
      });
      expect(strokes).toEqual([]);
    });
  });

  it("leaves exports alone", () => {
    const rect = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 300,
      height: 1,
      strokeWidth: 1,
    });
    const text = API.createElement({
      type: "text",
      x: 100,
      y: 200,
      text: "hello",
      fontSize: 5,
      width: 15,
      height: 6.25,
    });
    const { context, draw } = setup([rect, text]);
    // on screen, both are stubs at 20%: 0.4px and 1.25px thick
    expect(draw(0.2).fills).toHaveLength(2);
    expect(draw(0.2, {}, zooming).fills).toHaveLength(2);
    const stroke = vi.spyOn(context, "stroke");
    const fillText = vi.spyOn(context, "fillText");
    // exports draw vectors, with no level of detail
    const exported = draw(0.2, { isExporting: true }, zooming);
    expect(exported.fills).toEqual([]);
    expect(stroke).toHaveBeenCalled();
    expect(fillText).toHaveBeenCalledWith("hello", 0, expect.any(Number));
  });
});
