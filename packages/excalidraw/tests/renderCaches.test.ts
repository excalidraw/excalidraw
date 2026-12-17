// @vitest-environment-options {"url": "http://localhost/"}

import { RoughCanvas } from "@excalidraw/sloppy";

import * as Common from "@excalidraw/common";
import { MIME_TYPES } from "@excalidraw/common";
import {
  Scene,
  ShapeCache,
  elementWithCanvasCache,
  newArrowElement,
  newElement,
  newFreeDrawElement,
  newImageElement,
  newTextElement,
} from "@excalidraw/element";
import { pointFrom } from "@excalidraw/math";

import { vi } from "vitest";

import type { RenderEnvironment } from "@excalidraw/element/renderEnvironment";

import type { LocalPoint } from "@excalidraw/math";

import type {
  ElementsMap,
  ExcalidrawElement,
  FileId,
  ImageCache,
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
} from "@excalidraw/element/types";

import { getDefaultAppState } from "../appState";
import {
  cancelStaticSceneThrottle,
  renderStaticScene,
  renderStaticSceneInBatches,
} from "../renderer/staticScene";
import { getNormalizedZoom } from "../scene/normalize";

import type { StaticCanvasAppState } from "../types";
import type {
  RenderableElementsMap,
  StaticSceneRenderConfig,
} from "../scene/types";

/** already decoded, so a link icon bakes in the first render with no tick */
const makeDecodedImage = () => {
  const image = document.createElement("img");
  Object.defineProperty(image, "complete", { value: true });
  Object.defineProperty(image, "naturalWidth", { value: 16 });
  return image;
};

const makeEnv = () => {
  const canvases: HTMLCanvasElement[] = [];
  const env: RenderEnvironment = {
    createCanvas: () => {
      const canvas = document.createElement("canvas");
      canvases.push(canvas);
      return canvas;
    },
    createImage: makeDecodedImage,
  };
  return { env, canvases };
};

const getDrawImageSources = (canvas: HTMLCanvasElement) =>
  (
    canvas.getContext("2d") as unknown as {
      drawImage: { mock: { calls: unknown[][] } };
    }
  ).drawImage.mock.calls.map((args) => args[0]);

const appState = {
  ...getDefaultAppState(),
  width: 1000,
  height: 1000,
  offsetLeft: 0,
  offsetTop: 0,
} as StaticCanvasAppState;

const makeScene = () =>
  Object.assign(document.createElement("canvas"), {
    width: 1000,
    height: 1000,
  });

const makeConfig = (
  elements: NonDeletedExcalidrawElement[],
  {
    scale,
    renderEnvironment,
    canvas = makeScene(),
    imageCache = new Map(),
  }: {
    scale: number;
    renderEnvironment: RenderEnvironment;
    canvas?: HTMLCanvasElement;
    imageCache?: ImageCache;
  },
): StaticSceneRenderConfig => {
  const elementsMap = new Map(
    elements.map((element) => [element.id, element]),
  ) as unknown as ElementsMap;

  return {
    canvas,
    rc: new RoughCanvas(canvas),
    elementsMap: elementsMap as unknown as RenderableElementsMap,
    allElementsMap: elementsMap as unknown as NonDeletedSceneElementsMap,
    visibleElements: elements,
    scale,
    appState,
    renderConfig: {
      canvasBackgroundColor: "",
      scale,
      imageCache,
      renderGrid: false,
      renderLinks: true,
      isExporting: false,
      embedsValidationStatus: new Map(),
      elementsPendingErasure: new Set(),
      pendingFlowchartNodes: null,
      theme: appState.theme,
      renderEnvironment,
    },
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * The element bitmap is rasterized at the backing-store scale
 * (renderConfig.scale, i.e. the owner window's devicePixelRatio in the editor)
 * in a specific realm's canvas. Reusing it across either would blit the wrong
 * scene size, or a canvas belonging to another document.
 */
describe("element canvas cache", () => {
  const rect = () =>
    newElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 50,
    }) as NonDeletedExcalidrawElement;

  it.each([true, false])(
    "yields between preview elements and respects cancellation (abort: %s)",
    async (abort) => {
      const { env } = makeEnv();
      const config = makeConfig([rect(), rect()], {
        scale: 1,
        renderEnvironment: env,
      });
      config.renderConfig.isExporting = true;
      const controller = new AbortController();
      const draw = vi.spyOn(ShapeCache, "generateElementShape");
      // Simulate the first element using up the time budget.
      vi.spyOn(window.performance, "now").mockImplementation(() =>
        draw.mock.calls.length ? 20 : 0,
      );
      const done = renderStaticSceneInBatches(
        config,
        window,
        controller.signal,
      );
      expect(draw).toHaveBeenCalledTimes(1);
      if (abort) {
        controller.abort();
      }
      await done;
      expect(draw.mock.calls.map(([element]) => element.id)).toEqual(
        config.visibleElements.slice(0, abort ? 1 : 2).map((el) => el.id),
      );
    },
  );

  it("doesn't repaint a stale scene after an immediate draw on the same canvas", async () => {
    // The global test stub runs throttled paints immediately.
    const { throttleRAF } = await vi.importActual<typeof Common>(
      "@excalidraw/common",
    );
    vi.spyOn(Common, "throttleRAF").mockImplementation(throttleRAF);
    const canvas = makeScene();
    const options = { scale: 1, renderEnvironment: makeEnv().env, canvas };
    renderStaticScene(makeConfig([rect()], options), true);
    renderStaticScene(makeConfig([], options), false);
    await new Promise((resolve) =>
      canvas.ownerDocument.defaultView!.requestAnimationFrame(resolve),
    );
    expect(getDrawImageSources(canvas)).toHaveLength(0);
  });

  const zoomScene = (
    element = rect(),
    ...other: NonDeletedExcalidrawElement[]
  ) => {
    const clock = vi.spyOn(window.performance, "now").mockReturnValue(0);
    const { env, canvases } = makeEnv();
    const canvas = makeScene();
    const draw = (zoom: number, target?: number, scale = 1) => {
      const config = makeConfig([element, ...other], {
        scale,
        renderEnvironment: env,
        canvas,
      });
      renderStaticScene({
        ...config,
        appState: {
          ...config.appState,
          zoom: { value: getNormalizedZoom(zoom) },
          shouldCacheIgnoreZoom: target !== undefined,
        },
        renderConfig: {
          ...config.renderConfig,
          zoomTarget:
            target === undefined
              ? null
              : {
                  scrollX: 0,
                  scrollY: 0,
                  zoom: { value: getNormalizedZoom(target) },
                },
        },
      });
      return getDrawImageSources(canvas).at(-1);
    };
    const original = draw(1);
    return { element, canvases, original, draw, clock, canvas };
  };

  it("prepares the final resolution without swapping mid-step, then reuses both on reversal", () => {
    const { canvases, original, draw } = zoomScene();
    expect(draw(1.02, 1.1)).toBe(original);
    expect(canvases).toHaveLength(1);
    expect(draw(1.07, 1.1)).toBe(original);
    expect(canvases).toHaveLength(2);
    const prepared = canvases[1];
    expect(draw(1.1)).toBe(prepared);
    expect(draw(1.05, 1)).toBe(prepared);
    expect(draw(1)).toBe(original);
    draw(1.03, 1.1);
    expect(draw(1.1)).toBe(prepared);
    expect(canvases).toHaveLength(2);
  });

  it("only prepares bitmaps if painting the current view leaves time", () => {
    const { canvases, canvas, clock, draw } = zoomScene();
    draw(1.02, 1.1);
    // The third paint consumes the entire frame just blitting the scene.
    clock.mockImplementation(() =>
      getDrawImageSources(canvas).length === 3 ? 20 : 0,
    );
    draw(1.05, 1.1);
    expect(canvases).toHaveLength(1);
    clock.mockReturnValue(40);
    draw(1.08, 1.1);
    expect(canvases).toHaveLength(2);
    expect(draw(1.1)).toBe(canvases[1]);
  });

  it("only prepares elements still visible at the destination", () => {
    const edge = newElement({
      type: "rectangle",
      x: 930,
      y: 0,
      width: 40,
      height: 40,
    }) as NonDeletedExcalidrawElement;
    const { canvases, draw } = zoomScene(edge, rect());
    draw(1.01, 1.1);
    draw(1.03, 1.1);
    // The edge is visible at 103%, but outside the first 909 scene units.
    expect(canvases).toHaveLength(3);
    expect(canvases[2].width).toBe(Math.floor((100 + 40) * 1.1));
  });

  describe("progressive sharpening", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const land = () => {
      const scene = zoomScene(rect(), rect(), rect());
      const { canvases, canvas, draw, clock } = scene;
      draw(1.05, 1.1);
      // Each rasterization consumes the entire budget. The first draw at
      // the destination still shows all three elements.
      clock.mockImplementation(() => (canvases.length - 3) * 20);
      draw(1.1);
      expect(canvases).toHaveLength(4);
      expect(getDrawImageSources(canvas).slice(-3)).toEqual([
        canvases[3],
        canvases[1],
        canvases[2],
      ]);
      return scene;
    };

    it("yields between batches and repaints with every bitmap sharp", () => {
      const { canvases, canvas, draw } = land();
      vi.advanceTimersToNextTimer();
      expect(canvases).toHaveLength(5);
      vi.runAllTimers();
      expect(canvases).toHaveLength(6);
      expect(getDrawImageSources(canvas).slice(-3)).toEqual(canvases.slice(3));
      draw(1.05, 1);
      draw(1);
      expect(getDrawImageSources(canvas).slice(-3)).toEqual(
        canvases.slice(0, 3),
      );
      expect(canvases).toHaveLength(6);
    });

    it.each(["new zoom", "unmount"])("cancels work on %s", (reason) => {
      const { canvases, canvas, draw } = land();
      if (reason === "new zoom") {
        draw(1.12, 1.2);
      } else {
        cancelStaticSceneThrottle(canvas);
      }
      const paints = getDrawImageSources(canvas).length;
      vi.runAllTimers();
      expect(getDrawImageSources(canvas)).toHaveLength(paints);
      expect(canvases).toHaveLength(4);
    });
  });

  it("discards a superseded target and drops the preparation on interruption", () => {
    const { element, canvases, draw } = zoomScene();
    draw(1.02, 1.1);
    draw(1.07, 1.1);
    expect(canvases).toHaveLength(2);
    draw(1.09, 1.2);
    const interrupted = draw(1.09);
    expect(interrupted).not.toBe(canvases[1]);
    expect(elementWithCanvasCache.get(element)?.zoomValue).toBe(1.09);
  });

  it("cannot bring back a stale bitmap after an edit during the reverse step", () => {
    const { element, original, draw } = zoomScene();
    draw(1.02, 1.1);
    draw(1.1);
    draw(1.03, 1);
    ShapeCache.delete(element);
    const edited = draw(1);
    expect(edited).not.toBe(original);
    expect(elementWithCanvasCache.get(element)?.canvas).toBe(edited);
  });

  it("rejects prepared bitmaps after changing device scale", () => {
    const { canvases, draw } = zoomScene();
    draw(1.02, 1.1);
    draw(1.07, 1.1);
    const displayed = draw(1.1, undefined, 2);
    expect(displayed).not.toBe(canvases[1]);
    expect(displayed).toMatchObject({
      width: Math.floor((100 * 2 + 40) * 1.1),
    });
  });

  it("skips oversized speculative canvases and still draws sharply at the destination", () => {
    const { canvases, draw } = zoomScene(
      newElement({
        type: "rectangle",
        width: 800,
        height: 800,
        x: 0,
        y: 0,
      }) as NonDeletedExcalidrawElement,
    );
    draw(1.02, 1.1);
    draw(1.07, 1.1);
    expect(canvases).toHaveLength(1);
    expect(draw(1.1)).toMatchObject({ width: Math.floor((800 + 40) * 1.1) });
  });

  it("regenerates when the backing-store scale changes", () => {
    const { env, canvases } = makeEnv();
    const elements = [rect()];

    // bitmap width is elementWidth * deviceScale + padding * 2
    renderStaticScene(
      makeConfig(elements, { scale: 1, renderEnvironment: env }),
    );
    expect(canvases).toHaveLength(1);
    expect(canvases[0].width).toBe(100 * 1 + 40);

    // same element identity, backing-store scale changes (e.g. the window
    // moved to a higher-DPI monitor): the stale bitmap must not be reused
    renderStaticScene(
      makeConfig(elements, { scale: 2, renderEnvironment: env }),
    );
    expect(canvases).toHaveLength(2);
    expect(canvases[1].width).toBe(100 * 2 + 40);
  });

  it("regenerates when the environment changes, and reuses within one", () => {
    const a = makeEnv();
    const b = makeEnv();
    const elements = [rect()];

    renderStaticScene(
      makeConfig(elements, { scale: 1, renderEnvironment: a.env }),
    );
    expect(a.canvases).toHaveLength(1);

    // a second instance (e.g. a popout) renders the very same element object
    // in its own environment: it must mint its own canvas rather than blit a
    // bitmap belonging to env A's realm
    renderStaticScene(
      makeConfig(elements, { scale: 1, renderEnvironment: b.env }),
    );
    expect(b.canvases).toHaveLength(1);
    expect(a.canvases).toHaveLength(1);

    // re-rendering under the same environment reuses the cached canvas
    renderStaticScene(
      makeConfig(elements, { scale: 1, renderEnvironment: b.env }),
    );
    expect(b.canvases).toHaveLength(1);

    // NOTE going back to env A regenerates rather than restoring env A's
    // earlier bitmap: the cache holds one entry per element, not one per
    // element per environment. An element object alternating between two
    // editors frame after frame does not happen in practice, so the extra
    // per-element map is not worth its allocation and lookup.
    renderStaticScene(
      makeConfig(elements, { scale: 1, renderEnvironment: a.env }),
    );
    expect(a.canvases).toHaveLength(2);
    expect(b.canvases).toHaveLength(1);
  });
});

describe("link icon cache", () => {
  const linkedRect = () =>
    newElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      link: "https://excalidraw.com",
    }) as NonDeletedExcalidrawElement;

  // the icon canvas bakes at the fixed link icon size while the element
  // bitmap is element-width + padding, so filter on width to isolate the
  // icon blits
  const iconBlits = (scene: HTMLCanvasElement, canvases: HTMLCanvasElement[]) =>
    getDrawImageSources(scene).filter(
      (source): source is HTMLCanvasElement =>
        canvases.includes(source as HTMLCanvasElement) &&
        (source as HTMLCanvasElement).width < 64,
    );

  it("bakes a separate icon per backing-store scale", () => {
    const { env, canvases } = makeEnv();
    const elements = [linkedRect()];

    const config1 = makeConfig(elements, { scale: 1, renderEnvironment: env });
    renderStaticScene(config1);
    const [firstBake] = iconBlits(config1.canvas, canvases);
    expect(firstBake).toBeDefined();

    // another window at the same zoom but a different backing-store scale
    // must not reuse the first bake
    const config2 = makeConfig(elements, { scale: 2, renderEnvironment: env });
    renderStaticScene(config2);
    const [secondBake] = iconBlits(config2.canvas, canvases);
    expect(secondBake).toBeDefined();
    expect(secondBake).not.toBe(firstBake);
    expect(secondBake.width).toBe(firstBake.width * 2);
    expect(secondBake.height).toBe(firstBake.height * 2);
  });

  it("bakes an icon only for the environment whose image decoded", () => {
    const makeUndecodedEnv = () => {
      const canvases: HTMLCanvasElement[] = [];
      const images: HTMLImageElement[] = [];
      const env: RenderEnvironment = {
        createCanvas: () => {
          const canvas = document.createElement("canvas");
          canvases.push(canvas);
          return canvas;
        },
        createImage: () => {
          const image = document.createElement("img");
          let src = "";
          Object.defineProperty(image, "src", {
            get: () => src,
            // jsdom never decodes, so the load is settled by hand below
            set: (value: string) => {
              src = value;
            },
          });
          images.push(image);
          return image;
        },
      };
      return { env, canvases, images };
    };

    const a = makeUndecodedEnv();
    const b = makeUndecodedEnv();
    const elements = [linkedRect()];
    const sceneA = makeScene();
    const sceneB = makeScene();
    const configA = makeConfig(elements, {
      scale: 1,
      renderEnvironment: a.env,
      canvas: sceneA,
    });
    const configB = makeConfig(elements, {
      scale: 1,
      renderEnvironment: b.env,
      canvas: sceneB,
    });

    renderStaticScene(configA);
    renderStaticScene(configB);
    expect(a.images).toHaveLength(1);
    expect(b.images).toHaveLength(1);
    // nothing is baked while the image is undecoded -- the bake is memoized
    // under a key with no notion of load state, so a blank one would stick
    expect(iconBlits(sceneA, a.canvases)).toHaveLength(0);
    expect(iconBlits(sceneB, b.canvases)).toHaveLength(0);

    // environment A's image decodes; environment B's does not
    a.images[0].onload?.({} as Event);

    renderStaticScene(configA);
    const aBlits = iconBlits(sceneA, a.canvases);
    expect(aBlits).toHaveLength(1);
    expect(getDrawImageSources(aBlits[0])).toContain(a.images[0]);

    // decode state is per environment: B still bakes nothing
    renderStaticScene(configB);
    expect(iconBlits(sceneB, b.canvases)).toHaveLength(0);
  });
});

/**
 * A remote update or a restored delta replaces an element with another object.
 * What is cached for an element is relative to its own position, so an object
 * that only is somewhere else keeps it, instead of being drawn from scratch
 * every time a collaborator moves it.
 */
describe("a replaced element", () => {
  const drawings = {
    rectangle: () =>
      newElement({ type: "rectangle", x: 10, y: 20, width: 100, height: 50 }),
    "grouped diamond": () =>
      newElement({
        type: "diamond",
        x: 10,
        y: 20,
        width: 100,
        height: 50,
        groupIds: ["group"],
        boundElements: [{ type: "arrow", id: "arrow" }],
      }),
    text: () => newTextElement({ text: "label", x: 10, y: 20 }),
    arrow: () =>
      newArrowElement({
        type: "arrow",
        x: 10,
        y: 20,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(120, 40)],
      }),
    freedraw: () =>
      newFreeDrawElement({
        type: "freedraw",
        x: 10,
        y: 20,
        simulatePressure: true,
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(30, 20),
          pointFrom<LocalPoint>(60, 5),
        ],
      }),
    "cropped image": () =>
      newImageElement({
        type: "image",
        x: 10,
        y: 20,
        width: 100,
        height: 50,
        fileId: "file" as FileId,
        crop: {
          x: 0,
          y: 0,
          width: 100,
          height: 50,
          naturalWidth: 200,
          naturalHeight: 100,
        },
      }),
  };

  /** another object for the element, the way an update brings it */
  const replacementOf = <T extends ExcalidrawElement>(
    element: T,
    updates: Partial<T> = {},
  ): T => ({
    ...JSON.parse(JSON.stringify(element)),
    version: element.version + 1,
    versionNonce: element.versionNonce + 1,
    updated: element.updated + 1,
    ...updates,
  });

  const draw = (scene: Scene, renderEnvironment: RenderEnvironment) =>
    renderStaticScene(
      makeConfig([...scene.getNonDeletedElements()], {
        scale: 1,
        renderEnvironment,
      }),
    );

  // indices are not what these tests are about
  const replace = (scene: Scene, elements: ExcalidrawElement[]) =>
    scene.replaceAllElements(elements, { skipValidation: true });

  const setup = (element: ExcalidrawElement) => {
    const { env, canvases } = makeEnv();
    const scene = new Scene([element], { skipValidation: true });
    draw(scene, env);
    const bitmap = elementWithCanvasCache.get(element)?.canvas;
    expect(bitmap).toBeDefined();
    return {
      scene,
      bitmap,
      shape: ShapeCache.get(element, null),
      canvases,
      redraw: () => draw(scene, env),
    };
  };

  it.each(Object.keys(drawings) as (keyof typeof drawings)[])(
    "keeps what is cached for a %s that only moved",
    (name) => {
      const element = drawings[name]();
      const { scene, bitmap, shape, canvases, redraw } = setup(element);
      const drawn = canvases.length;

      const moved = replacementOf<ExcalidrawElement>(element, {
        x: element.x + 40,
        y: element.y - 15,
        index: null,
      });
      replace(scene, [moved]);
      redraw();

      expect(canvases).toHaveLength(drawn);
      // drawn where the element is now
      expect(elementWithCanvasCache.get(moved)).toMatchObject({
        canvas: bitmap,
        element: moved,
      });
      expect(ShapeCache.get(moved, null)).toBe(shape);
    },
  );

  it.each([
    ["another color", "rectangle", { strokeColor: "#e03131" }],
    ["another size", "rectangle", { width: 240 }],
    ["another angle", "rectangle", { angle: 1 }],
    ["another text", "text", { text: "other", originalText: "other" }],
    [
      "other points",
      "arrow",
      { points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(90, 70)] },
    ],
    ["another group", "grouped diamond", { groupIds: ["other"] }],
    [
      "another crop",
      "cropped image",
      {
        crop: {
          x: 10,
          y: 0,
          width: 100,
          height: 50,
          naturalWidth: 200,
          naturalHeight: 100,
        },
      },
    ],
  ] as [string, keyof typeof drawings, Partial<ExcalidrawElement>][])(
    "draws an element with %s again",
    (_, name, updates) => {
      const element = drawings[name]();
      const { scene, bitmap, shape, canvases, redraw } = setup(element);
      const drawn = canvases.length;

      const changed = replacementOf<ExcalidrawElement>(element, updates);
      replace(scene, [changed]);
      expect(elementWithCanvasCache.has(changed)).toBe(false);
      expect(ShapeCache.get(changed, null)).toBeUndefined();
      redraw();

      expect(canvases).toHaveLength(drawn + 1);
      expect(elementWithCanvasCache.get(changed)?.canvas).not.toBe(bitmap);
      if (shape) {
        expect(ShapeCache.get(changed, null)).not.toBe(shape);
      }
    },
  );

  it("draws an element that lost a property again", () => {
    // one this version doesn't know (a newer client's, say) may show
    const element: ExcalidrawElement & { fromNewerClient?: unknown } = {
      ...drawings.rectangle(),
      fromNewerClient: { shown: true },
    };
    const { scene, canvases, redraw } = setup(element);
    const drawn = canvases.length;

    const { fromNewerClient, ...rest } = replacementOf(element);
    replace(scene, [rest]);
    redraw();

    expect(canvases).toHaveLength(drawn + 1);
  });

  it("keeps what is cached when only the host's data changed, whatever it holds", () => {
    const element = {
      ...drawings.rectangle(),
      customData: { reviewed: true } as ExcalidrawElement["customData"],
    };
    const { scene, bitmap, canvases, redraw } = setup(element);
    const drawn = canvases.length;

    // JSON can't hold a bigint: comparing by it would throw
    const moved = replacementOf(element, {
      x: element.x + 40,
      customData: { reviewed: false, revision: BigInt(2) },
    });
    replace(scene, [moved]);
    redraw();

    expect(canvases).toHaveLength(drawn);
    expect(elementWithCanvasCache.get(moved)?.canvas).toBe(bitmap);
  });

  it("leaves alone what is already cached for the replacement", () => {
    const element = drawings.rectangle();
    const { scene } = setup(element);
    const moved = replacementOf(element, { x: element.x + 40 });
    const own = setup(moved);

    replace(scene, [moved]);

    expect(elementWithCanvasCache.get(moved)?.canvas).toBe(own.bitmap);
    expect(ShapeCache.get(moved, null)).toBe(own.shape);
  });

  it("keeps nothing for an element that was not replaced", () => {
    const element = drawings.rectangle();
    const { scene, bitmap } = setup(element);
    const other = { ...replacementOf(element), id: "other" };

    replace(scene, [element, other]);

    expect(elementWithCanvasCache.get(element)?.canvas).toBe(bitmap);
    expect(elementWithCanvasCache.has(other)).toBe(false);
  });

  it("draws a moved placeholder again once its image has loaded", () => {
    const element = newImageElement({
      type: "image",
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      fileId: "file" as FileId,
    });
    const { env } = makeEnv();
    const imageCache: ImageCache = new Map();
    const scene = new Scene([element], { skipValidation: true });
    const redraw = () =>
      renderStaticScene(
        makeConfig([...scene.getNonDeletedElements()], {
          scale: 1,
          renderEnvironment: env,
          imageCache,
        }),
      );

    // drawn as a placeholder while its file loads...
    redraw();
    const placeholder = elementWithCanvasCache.get(element)?.canvas;
    expect(placeholder).toBeDefined();

    // ...and a collaborator moves it meanwhile
    const moved = replacementOf(element, { x: element.x + 40 });
    replace(scene, [moved]);
    redraw();
    expect(elementWithCanvasCache.get(moved)?.canvas).toBe(placeholder);

    const image = makeDecodedImage();
    imageCache.set("file" as FileId, { image, mimeType: MIME_TYPES.png });
    redraw();

    const bitmap = elementWithCanvasCache.get(moved)?.canvas;
    expect(bitmap).not.toBe(placeholder);
    expect(getDrawImageSources(bitmap!)).toContain(image);
  });
});
