import { elementWithCanvasCache } from "@excalidraw/element";

import type { StaticSceneRenderConfig } from "../../scene/types";
import type { BloodScene } from "./bloodScene";

type Loading = { isLoading: true };

const isReady = (
  scene: BloodScene | Loading | null | undefined,
): scene is BloodScene => !!scene && !("isLoading" in scene);

/** Browsers only have it on secure pages. That there is a graphics card for it turns out later. */
export const hasWebGPU = (ownerWindow: Window) =>
  !!(ownerWindow.navigator as Navigator & { gpu?: unknown }).gpu;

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
    return false;
  }
  let scene = scenes.get(canvas);
  if (isReady(scene) && scene.isWorn) {
    dropBlood(canvas);
    scene = undefined;
  }
  if (scene === undefined) {
    // what the user prefers isn't known before the scene is there
    if (
      appState.isLoading ||
      !hasWebGPU(canvas.ownerDocument.defaultView ?? window)
    ) {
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
      .catch((error) => {
        console.error(error);
        return null;
      })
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
          const fall = (why: unknown) => {
            if (scenes.get(canvas) === made) {
              console.error("The Blood renderer stopped:", why);
              const last = latest.get(canvas);
              giveUp(canvas, made);
              last && redraw?.(last);
            }
          };
          made.gpu.device.lost.then((info: any) => fall(info.message));
          made.gpu.device.addEventListener("uncapturederror", (event: any) =>
            fall(event.error.message),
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
