import { elementWithCanvasCache } from "@excalidraw/element";

import { trackEvent } from "../../analytics";

import type { StaticSceneRenderConfig } from "../../scene/types";
import type { BloodScene } from "./bloodScene";

type Loading = { isLoading: true };

const isReady = (
  scene: BloodScene | Loading | null | undefined,
): scene is BloodScene => !!scene && !("isLoading" in scene);

/** Browsers only have it on secure pages. That there is a graphics card for it turns out later. */
export const hasWebGPU = (ownerWindow: Window) =>
  !!(ownerWindow.navigator as Navigator & { gpu?: unknown }).gpu;

/** One page load in ten tells how it went, which is enough to count with. */
const isSampled = Math.random() < 0.1;
const tracked = new Set<string>();

const track = (
  what:
    | "on"
    /** the user doesn't want it */
    | "off"
    | "no_webgpu"
    /** there is WebGPU, but no graphics card for it, or only one made of software */
    | "no_gpu"
    | "load_failed"
    | "gpu_lost"
    | "error",
) => {
  if (isSampled && !tracked.has(what)) {
    tracked.add(what);
    // in the name too, for that is all that the list of events shows
    trackEvent("blood-renderer", `blood_renderer_${what}`);
  }
};

/**
 * `window.EXCALIDRAW_BLOOD_DEBUG` keeps the renderer at `window.blood`, and lets it use a graphics card that is slow.
 * One renderer for each static canvas; null when it can't be used.
 */
const scenes = new WeakMap<HTMLCanvasElement, BloodScene | Loading | null>();

/**
 * Draws the scene with the Blood renderer, which is loaded when it's first needed. False: draw it in 2D, for it isn't there
 * yet, or can't be.
 */
export const drawWithBlood = (config: StaticSceneRenderConfig): boolean => {
  // Exports also run where there is no window.
  if (config.renderConfig.isExporting || typeof window === "undefined") {
    return false;
  }
  const { canvas, appState } = config;
  if (!canvas?.classList.contains("static")) {
    return false;
  }
  if (!appState.gpuRenderingEnabled) {
    // After an error, turning it off and on again is also how to have another try.
    dropBlood(canvas);
    track("off");
    return false;
  }
  let scene = scenes.get(canvas);
  if (isReady(scene) && scene.isWorn) {
    dropBlood(canvas);
    scene = undefined;
  }
  if (scene === undefined) {
    // what the user prefers isn't known before the scene is there
    if (appState.isLoading) {
      return false;
    }
    if (!hasWebGPU(canvas.ownerDocument.defaultView ?? window)) {
      track("no_webgpu");
      return false;
    }
    const loading = { isLoading: true } as const;
    scenes.set(canvas, loading);
    import("./bloodScene")
      .then(({ BloodScene }) =>
        BloodScene.open(
          canvas,
          () => {
            const last = latest.get(canvas);
            if (last && isReady(scenes.get(canvas))) {
              redraw?.(last);
            }
          },
          window.EXCALIDRAW_BLOOD_DEBUG,
        ),
      )
      .then(
        (made) => {
          track(made ? "on" : "no_gpu");
          return made;
        },
        (error) => {
          console.error(error);
          track("load_failed");
          return null;
        },
      )
      .then((made) => {
        if (scenes.get(canvas) !== loading) {
          // the editor is gone, or has started over
          made?.destroy();
          return;
        }
        scenes.set(canvas, made);
        if (made) {
          if (window.EXCALIDRAW_BLOOD_DEBUG) {
            window.blood = made;
          }
          // The 2D canvas is good for everything this can't do.
          const fall = (what: "gpu_lost" | "error", why: unknown) => {
            if (scenes.get(canvas) === made) {
              console.error("The Blood renderer stopped:", why);
              track(what);
              const last = latest.get(canvas);
              giveUp(canvas, made);
              last && redraw?.(last);
            }
          };
          made.gpu.device.lost.then((info: any) =>
            fall("gpu_lost", info.message),
          );
          made.gpu.device.addEventListener("uncapturederror", (event: any) =>
            fall("error", event.error.message),
          );
          const next = latest.get(canvas);
          if (next && drawWithBlood(next)) {
            dropElementCanvases(next);
          }
        }
      });
  }
  latest.set(canvas, config);
  if (!isReady(scene)) {
    return false;
  }
  try {
    scene.draw(config);
    return true;
  } catch (error) {
    console.error(error);
    track("error");
    giveUp(canvas, scene);
    return false;
  }
};

/**
 * The 2D canvas keeps a canvas for each element it has drawn. Nobody needs them once this renderer has taken over, and
 * thousands of them make every frame of the browser slower.
 */
export const dropElementCanvases = ({
  allElementsMap,
}: StaticSceneRenderConfig) => {
  for (const element of allElementsMap.values()) {
    elementWithCanvasCache.delete(element);
  }
};

/** Draws a scene again as it was given to `drawWithBlood`, from staticScene.ts, which this can't import. */
let redraw: ((config: StaticSceneRenderConfig) => void) | null = null;
export const setRedraw = (f: typeof redraw) => {
  redraw = f;
};

const latest = new WeakMap<HTMLCanvasElement, StaticSceneRenderConfig>();

const giveUp = (canvas: HTMLCanvasElement, scene: BloodScene) => {
  scenes.set(canvas, null);
  scene.destroy();
};

/** For when the editor goes away. */
export const dropBlood = (canvas: HTMLCanvasElement) => {
  const scene = scenes.get(canvas);
  if (isReady(scene)) {
    scene.destroy();
  }
  scenes.delete(canvas);
};

const caughtUp = new WeakMap<HTMLCanvasElement, StaticSceneRenderConfig>();

/** What the 2D canvas has to draw to show the same, or null when it does already. */
export const missedByStaticCanvas = (canvas: HTMLCanvasElement) => {
  const scene = scenes.get(canvas);
  const last = latest.get(canvas);
  if (!isReady(scene) || !last || caughtUp.get(canvas) === last) {
    return null;
  }
  caughtUp.set(canvas, last);
  return last;
};
