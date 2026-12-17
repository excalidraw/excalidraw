// Cache of rasterized element canvases. Its own module so the shape cache can
// invalidate it without importing the renderer.

import type { ExcalidrawElement } from "./types";
import type { RenderEnvironment } from "./renderEnvironment";
import type { ExcalidrawTextElement, ExcalidrawImageElement } from "./types";
import type { ElementsState } from "./types";

export const elementWithCanvasCache = new WeakMap<
  ExcalidrawElement,
  ExcalidrawElementWithCanvas
>();

export interface ExcalidrawElementWithCanvas {
  element: ExcalidrawElement | ExcalidrawTextElement;
  canvas: HTMLCanvasElement;
  theme: ElementsState["theme"];
  scale: number;
  /** backing-store scale the bitmap was rasterized at, see StaticCanvasRenderConfig["scale"] */
  deviceScale: number;
  environment: RenderEnvironment;
  zoomValue: ElementsState["zoom"]["value"];
  canvasOffsetX: number;
  canvasOffsetY: number;
  imageCrop: ExcalidrawImageElement["crop"] | null;
  containingFrameOpacity: number;
  /** the image drawn, `null` for a placeholder or an element that isn't an image */
  image: HTMLImageElement | null;
}

/**
 * One additional resolution per canvas. Key by the current bitmap so
 * invalidating it (shape edits, fonts, image decode, etc.) also invalidates
 * its alternate without a second set of cache-invalidation rules.
 */
export class ZoomBitmaps {
  private readonly entries = new WeakMap<
    ExcalidrawElementWithCanvas,
    ExcalidrawElementWithCanvas
  >();

  // Limit both backing-store pixels (~16 MiB RGBA) and tiny canvas objects.
  private pixelsLeft = 4 * 1024 * 1024;
  private entriesLeft = 2048;
  zoomValue?: ExcalidrawElementWithCanvas["zoomValue"];

  get(key: ExcalidrawElementWithCanvas) {
    return this.entries.get(key);
  }

  canFit(pixels: number) {
    return this.entriesLeft > 0 && pixels <= this.pixelsLeft;
  }

  remember(
    key: ExcalidrawElementWithCanvas,
    value: ExcalidrawElementWithCanvas,
  ) {
    const pixels = value.canvas.width * value.canvas.height;
    if (
      !this.canFit(pixels) ||
      (this.zoomValue !== undefined && this.zoomValue !== value.zoomValue)
    ) {
      return;
    }
    this.zoomValue = value.zoomValue;
    this.pixelsLeft -= pixels;
    this.entriesLeft--;
    this.entries.set(key, value);
  }
}

export type ZoomBitmapFrame = {
  prepared: ZoomBitmaps;
  // During motion, only prepare more bitmaps if the paint leaves time.
  prepare?: (element: ExcalidrawElement, draw: () => void) => void;
  // At the destination, keep showing the current bitmap if drawing a new
  // one would exceed this frame's budget.
  defer?: (element: ExcalidrawElement, draw: () => void) => boolean;
  previous?: ZoomBitmaps;
};
