import { Deflate } from "pako";

import { getFontString, MIME_TYPES } from "@excalidraw/common";
import {
  getBoundTextElement,
  getCommonBounds,
  measureText,
  withSavedContext,
} from "@excalidraw/element";

import type {
  ElementShape,
  ExcalidrawElement,
} from "@excalidraw/element/types";

import { encodePngChunk, pngEnd, pngHeader } from "../data/image";
import { CanvasError } from "../errors";
import { isOpaqueCanvasBackground } from "../renderer/helpers";
import { renderStaticScene } from "../renderer/staticScene";

import type { CompressedBand, PngBand } from "./png-worker.chunk";
import type { StaticSceneRenderConfig } from "./types";

// Drawing and encoding a single canvas is a bit faster, but blocks the UI for
// longer the more there is to draw. Tiles let it through between the bands.
const MAX_CANVAS_EDGE = 4096;

export const shouldTilePng = (width: number, height: number) =>
  Math.max(width, height) > MAX_CANVAS_EDGE;

// One band of scanlines holds at most 4 MiB of RGBA. A worker can be
// compressing one band while the renderer fills the next.
const MAX_BAND_PIXELS = 1024 ** 2;
// Guard against distant stray elements at 1×. Upscaling a smaller scene
// can exceed that area, but still needs a bound on total encoding work.
export const LARGE_PNG_PIXELS = 1_000_000_000;
const MAX_PNG_PIXELS = 2 ** 31;
// Draw past the cut so antialiasing and image sampling work at tile edges.
const BLEED = 16;
const TILE_SIZE = MAX_CANVAS_EDGE - 2 * BLEED;

export const isPngSizeSupported = (
  width: number,
  height: number,
  scale: number,
  allowLargeScene = false,
) => {
  // Undo only upscaling. Downscaling an oversized scene should still work.
  const upscale = Math.max(1, scale);
  const scenePixels =
    Math.round(width / upscale) * Math.round(height / upscale);
  return (
    Number.isSafeInteger(width * height) &&
    Math.max(width, height) <= MAX_BAND_PIXELS &&
    (allowLargeScene || scenePixels <= LARGE_PNG_PIXELS) &&
    width * height <= MAX_PNG_PIXELS
  );
};

const getDrawBounds = (scene: StaticSceneRenderConfig) =>
  scene.visibleElements.map((element) => {
    // The renderer draws bound text with its container, even when only
    // the text overlaps a tile. Keep the complete maps for bindings/clips.
    const label = getBoundTextElement(element, scene.elementsMap);
    const [x1, y1, x2, y2] = getCommonBounds(
      label ? [element, label] : [element],
      scene.elementsMap,
    );
    // Allow room for rough strokes, arrowheads and freedraw.
    let padding = Math.max(40, element.strokeWidth * 12);
    const text = element.type === "text" ? element : label;
    if (text) {
      // fillText isn't clipped to the stored box. A substituted font or
      // stale dimensions can put glyphs (and entire lines) in another tile.
      const { width, height } = measureText(
        text.text,
        getFontString(text),
        text.lineHeight,
        scene.renderConfig.renderEnvironment,
      );
      const overhang = Math.hypot(
        Math.max(0, width - text.width),
        Math.max(0, height - text.height),
      );
      padding = Math.max(padding, text.fontSize + overhang);
    }
    return {
      element,
      left: (x1 + scene.appState.scrollX - padding) * scene.scale,
      top: (y1 + scene.appState.scrollY - padding) * scene.scale,
      right: (x2 + scene.appState.scrollX + padding) * scene.scale,
      bottom: (y2 + scene.appState.scrollY + padding) * scene.scale,
    };
  });

type OwnerWindow = Window & typeof globalThis;

const createWorker = async (ownerWindow: OwnerWindow) => {
  if (!ownerWindow.Worker || !ownerWindow.CompressionStream) {
    return null;
  }
  try {
    const { workerUrl } = await import("./png-worker.chunk");
    // Some hosts bundle all the code into a single file.
    if (!workerUrl || workerUrl === import.meta.url) {
      return null;
    }
    return new ownerWindow.Worker(workerUrl, { type: "module" });
  } catch {
    return null;
  }
};

/** Resolves to null if the band couldn't be compressed. */
type Compress = (band: PngBand) => Promise<CompressedBand | null>;

const compressInWorker =
  (ownerWindow: OwnerWindow, worker: Worker): Compress =>
  (band) =>
    new Promise((resolve) => {
      // A host can swallow a blocked worker load without an error event.
      const timeout = ownerWindow.setTimeout(() => settle(null), 10000);
      const settle = (result: CompressedBand | null) => {
        ownerWindow.clearTimeout(timeout);
        resolve(result);
      };
      worker.onmessage = (event: MessageEvent<CompressedBand | null>) =>
        settle(event.data);
      worker.onerror = worker.onmessageerror = () => settle(null);
      try {
        worker.postMessage(band, [band.rows.buffer]);
      } catch {
        settle(null);
      }
    });

const compressLocally = (ownerWindow?: OwnerWindow | null): Compress => {
  const encoder = new Deflate({ level: 1, chunkSize: 256 * 1024 });
  let chunks: CompressedBand["chunks"] = [];
  encoder.onData = (chunk) => {
    chunks.push(chunk as CompressedBand["chunks"][number]);
  };
  return async ({ rows, last }) => {
    chunks = [];
    if (!encoder.push(rows, last)) {
      throw new CanvasError(encoder.msg);
    }
    if (ownerWindow) {
      // let the UI breathe between the bands
      await new Promise((resolve) => ownerWindow.setTimeout(resolve, 0));
    }
    return { buffer: rows.buffer, chunks };
  };
};

export const renderTiledPng = async ({
  scene,
  width,
  height,
  onProgress,
  allowLargeScene,
}: {
  scene: StaticSceneRenderConfig;
  width: number;
  height: number;
  onProgress?: (fraction: number) => void;
  allowLargeScene?: boolean;
}) => {
  if (!isPngSizeSupported(width, height, scene.scale, allowLargeScene)) {
    throw new CanvasError("Error: Canvas too big", "CANVAS_POSSIBLY_TOO_BIG");
  }

  onProgress?.(0);
  const { canvas, appState, scale } = scene;
  const ownerWindow = canvas.ownerDocument?.defaultView;
  const tileWidth = Math.min(width, TILE_SIZE);
  const bandHeight = Math.min(
    height,
    TILE_SIZE,
    Math.floor(MAX_BAND_PIXELS / width),
  );
  const bounds = getDrawBounds(scene);
  const shapes = new Map<ExcalidrawElement, ElementShape>();
  const renderConfig = { ...scene.renderConfig, exportTile: { shapes } };

  // The renderer fills the background before applying frame clips.
  // Skip every fourth byte when all pixels are known to be opaque.
  const channels = isOpaqueCanvasBackground(appState.viewBackgroundColor)
    ? 3
    : 4;
  // Each scanline starts with a zero byte (PNG filter None).
  const stride = 1 + width * channels;
  const bandSize = stride * bandHeight;
  canvas.width = tileWidth + BLEED * 2;
  canvas.height = bandHeight + BLEED * 2;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new CanvasError();
  }

  const drawBand = (y: number, buffer: ArrayBuffer): PngBand => {
    const h = Math.min(bandHeight, height - y);
    const rows = new Uint8Array(buffer, 0, h * stride);
    const band = bounds.filter((box) => box.top <= y + h && box.bottom >= y);
    for (let x = 0; x < width; x += tileWidth) {
      const w = Math.min(tileWidth, width - x);
      const visibleElements = band
        .filter((box) => box.left <= x + w && box.right >= x)
        .map(({ element }) => element);
      // Restore the clip as well as the transform when reusing the canvas.
      withSavedContext(context, () =>
        renderStaticScene({
          ...scene,
          renderConfig,
          visibleElements,
          appState: {
            ...appState,
            scrollX: appState.scrollX - (x - BLEED) / scale,
            scrollY: appState.scrollY - (y - BLEED) / scale,
          },
        }),
      );
      const { data } = context.getImageData(BLEED, BLEED, w, h);
      // Without memory, or once lost, a canvas can read as transparent rather
      // than throw. Check that a pixel drawn in the margin can be read back.
      if (!data[3]) {
        context.fillRect(0, 0, 1, 1);
        if (!context.getImageData(0, 0, 1, 1).data[3]) {
          throw new CanvasError();
        }
      }
      for (let row = 0; row < h; row++) {
        const start = row * w * 4;
        const end = start + w * 4;
        let offset = row * stride + 1 + x * channels;
        if (channels === 4) {
          rows.set(data.subarray(start, end), offset);
        } else {
          for (let i = start; i < end; i += 4) {
            rows[offset++] = data[i];
            rows[offset++] = data[i + 1];
            rows[offset++] = data[i + 2];
          }
        }
      }
    }
    // Keep only shapes that can be drawn again in the next band.
    for (const box of band) {
      if (box.bottom < y + h) {
        shapes.delete(box.element);
      }
    }
    return { rows, last: y + h === height };
  };

  const BlobConstructor = ownerWindow?.Blob ?? Blob;
  let encodedRows = 0;
  const encode = async (compress: Compress) => {
    const parts: Blob[] = [];
    let band = drawBand(0, new ArrayBuffer(bandSize));
    let spare = new ArrayBuffer(bandSize);
    for (let y = bandHeight; ; y += bandHeight) {
      // Overlap drawing and compression, but never queue raw bands. We get
      // the previous buffer back for the following draw.
      const pending = compress(band);
      const next = band.last ? null : drawBand(y, spare);
      const result = await pending;
      if (!result) {
        return null;
      }
      parts.push(
        new BlobConstructor(
          result.chunks.map((chunk) => encodePngChunk("IDAT", chunk)),
        ),
      );
      // Don't go back when starting over after a worker failure.
      if (y > encodedRows) {
        encodedRows = Math.min(y, height);
        onProgress?.(encodedRows / height);
      }
      if (!next) {
        return parts;
      }
      band = next;
      spare = result.buffer;
    }
  };

  const encodeInWorker = async () => {
    const worker = ownerWindow && (await createWorker(ownerWindow));
    try {
      return worker && (await encode(compressInWorker(ownerWindow, worker)));
    } finally {
      worker?.terminate();
    }
  };

  try {
    // If the worker was blocked or failed partway through, start a new
    // stream from the first row. Never mix output from the two encoders.
    const parts =
      (await encodeInWorker()) ?? (await encode(compressLocally(ownerWindow)));
    return new BlobConstructor(
      [...pngHeader(width, height, channels), ...parts!, pngEnd],
      {
        type: MIME_TYPES.png,
      },
    );
  } finally {
    canvas.width = canvas.height = 0;
  }
};
