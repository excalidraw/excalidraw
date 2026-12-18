import { inflateSync } from "node:zlib";

import extractChunks from "png-chunks-extract";

import { MIME_TYPES } from "@excalidraw/common";
import { getRenderEnvironment, ShapeCache } from "@excalidraw/element";
import { pointFrom } from "@excalidraw/math";

import { getDefaultAppState } from "../../appState";
import * as clipboard from "../../clipboard";
import { exportCanvas, prepareElementsForExport } from "../../data";
import { blobToArrayBuffer } from "../../data/arrayBuffer";
import * as filesystem from "../../data/filesystem";
import * as image from "../../data/image";
import { decodePngMetadata, encodePngMetadata } from "../../data/image";
import * as renderer from "../../renderer/staticScene";
import {
  exportScene,
  exportToClipboard,
  fitsPngClipboard,
  getReducedClipboardSize,
} from "../../scene/export";
import { isPngSizeSupported, shouldTilePng } from "../../scene/tiledPng";
import { API } from "../helpers/api";

import type { PngBand } from "../../scene/png-worker.chunk";
import type { BinaryFiles } from "../../types";

const readPng = async (blob: Blob) => {
  expect(blob.type).toBe(MIME_TYPES.png);
  const bytes = new Uint8Array(await blobToArrayBuffer(blob));
  const chunks = extractChunks(bytes);
  expect(chunks[0].name).toBe("IHDR");
  expect(chunks.at(-1)?.name).toBe("IEND");
  const header = new DataView(chunks[0].data.buffer);
  const idat = chunks.filter(({ name }) => name === "IDAT");
  return {
    width: header.getUint32(0),
    height: header.getUint32(4),
    colorType: header.getUint8(9),
    rows: inflateSync(Buffer.concat(idat.map(({ data }) => data))),
    chunks,
  };
};

describe("large PNG exports", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("tiles anything over 4096 px on a side", () => {
    expect(shouldTilePng(7249, 9616)).toBe(true);
    expect(shouldTilePng(4097, 50)).toBe(true);
    expect(shouldTilePng(50, 4097)).toBe(true);
    expect(shouldTilePng(4096, 4096)).toBe(false);
    expect(shouldTilePng(3840, 2160)).toBe(false);
  });

  it("limits the scene and scaled output independently", () => {
    expect(isPngSizeSupported(43000, 37000, 1)).toBe(false);
    expect(isPngSizeSupported(43000, 37000, 1, true)).toBe(true);
    expect(isPngSizeSupported(43000, 37000, 1.1)).toBe(false);
    expect(isPngSizeSupported(43000, 37000, 1.5)).toBe(true);
    expect(isPngSizeSupported(43000, 37000, 2)).toBe(true);
    expect(isPngSizeSupported(31000, 31000, 0.5)).toBe(true);
    expect(isPngSizeSupported(65536, 32768, 2)).toBe(true);
    expect(isPngSizeSupported(65536, 32769, 2)).toBe(false);
    expect(isPngSizeSupported(65536, 32769, 2, true)).toBe(false);
    expect(isPngSizeSupported(1048577, 1, 3)).toBe(false);
  });

  it("accepts 43,000 × 37,000 at 2× and rejects runaway dimensions before drawing", async () => {
    const render = vi.spyOn(renderer, "renderStaticScene");
    const exportRectangle = (width: number, height: number, scale: number) =>
      exportScene({
        type: "png",
        data: {
          elements: [API.createElement({ type: "rectangle", width, height })],
        },
        config: { scale, padding: 0 },
      });
    // Stop at the first tile so the test needn't compress gigabytes of pixels.
    const firstTile = new Error("Reached the first tile");
    render.mockImplementation(() => {
      throw firstTile;
    });
    await expect(exportRectangle(21500, 18500, 2)).rejects.toBe(firstTile);
    render.mockClear();
    for (const [width, height, scale] of [
      [43000, 37000, 1],
      [25000, 25000, 2],
      [600000, 10, 2],
    ]) {
      await expect(exportRectangle(width, height, scale)).rejects.toMatchObject(
        {
          name: "CANVAS_POSSIBLY_TOO_BIG",
        },
      );
    }
    expect(render).not.toHaveBeenCalled();
  });

  it("retries a null native PNG at full resolution, but propagates unrelated errors", async () => {
    const canvas = getRenderEnvironment().createCanvas();
    const toBlob = vi
      .spyOn(canvas, "toBlob")
      .mockImplementationOnce((callback) => callback(null));
    const config = { padding: 0, environment: { createCanvas: () => canvas } };
    const data = {
      elements: [
        API.createElement({ type: "rectangle", width: 3500, height: 5 }),
      ],
    };
    const png = await exportScene({ type: "png", data, config });
    expect(await readPng(png)).toMatchObject({ width: 3500, height: 5 });
    expect(toBlob).toHaveBeenCalledTimes(1);
    toBlob.mockImplementationOnce(() => {
      throw new Error("tainted canvas");
    });
    await expect(exportScene({ type: "png", data, config })).rejects.toThrow(
      "tainted canvas",
    );
    await expect(
      encodePngMetadata({ blob: png.slice(0, -1), metadata: "{}" }),
    ).rejects.toThrow("Missing PNG end chunk");
  });

  it("fails rather than saving a blank PNG if the canvas got no memory", async () => {
    const canvas = getRenderEnvironment().createCanvas();
    const context = canvas.getContext("2d")!;
    vi.spyOn(context, "getImageData").mockImplementation((x, y, w, h) =>
      context.createImageData(w, h),
    );
    await expect(
      exportScene({
        type: "png",
        data: {
          elements: [
            API.createElement({ type: "rectangle", width: 5000, height: 5 }),
          ],
        },
        config: {
          canvasBackgroundColor: false,
          environment: { createCanvas: () => canvas },
        },
      }),
    ).rejects.toMatchObject({ name: "CANVAS_ERROR" });
  });

  // jsdom doesn't load images. Decoded, each of these takes 48 MB, so seven
  // side by side are more than a browser is expected to keep.
  const exportImages = (
    count: number,
    {
      beside = 0,
      onProgress,
      prepare,
    }: {
      /** more images, next to the exported area */
      beside?: number;
      onProgress?: () => void;
      prepare?: (canvas: HTMLCanvasElement, index: number) => void;
    } = {},
  ) => {
    const canvases: HTMLCanvasElement[] = [];
    const fileIds = Array.from(
      { length: count + beside },
      (_, i) => `image${i}`,
    );
    const png = exportScene({
      type: "png",
      data: {
        elements: fileIds.map((fileId, i) =>
          API.createElement({
            type: "image",
            fileId,
            x: (i < count ? 10.5 : 400) + i * 295,
            y: 10.25,
            width: 280,
            height: 130,
          }),
        ),
        files: Object.fromEntries(
          fileIds.map((id) => [id, { id, mimeType: MIME_TYPES.jpg }]),
        ) as unknown as BinaryFiles,
      },
      config: {
        x: 0,
        y: 0,
        width: 2100,
        height: 150,
        scale: 2,
        padding: 0,
        onProgress,
        environment: {
          createCanvas: () => {
            const canvas = document.createElement("canvas");
            prepare?.(canvas, canvases.length);
            canvases.push(canvas);
            return canvas;
          },
          createImage: () => {
            const image = new Image();
            Object.defineProperties(image, {
              naturalWidth: { value: 4000 },
              naturalHeight: { value: 3000 },
              src: {
                set: () =>
                  queueMicrotask(() => image.onload!(new Event("load"))),
              },
            });
            return image;
          },
        },
      },
    });
    return { canvases, png };
  };
  const drawnImages = (canvas: HTMLCanvasElement) =>
    (canvas.getContext("2d") as any)
      .__getDrawCalls()
      .filter(({ type }: { type: string }) => type === "drawImage");

  it("draws each image once when a band has too many to keep decoded", async () => {
    const render = vi.spyOn(renderer, "renderStaticScene");
    const few = exportImages(6, { beside: 3 });
    await few.png;
    expect(few.canvases.length).toBe(1);

    render.mockClear();
    const { canvases, png } = exportImages(7);
    await png;
    const [tile, ...copies] = canvases;
    expect(copies.length).toBe(7);
    for (const copy of copies) {
      expect(
        drawnImages(copy).map(({ props }: any) => props.img instanceof Image),
      ).toEqual([true]);
      expect(copy.width).toBe(0);
    }
    const copied = drawnImages(tile);
    expect(copied.every(({ props }: any) => copies.includes(props.img))).toBe(
      true,
    );
    // pixel for pixel, where the image is in the first tile
    expect(copied[0]).toMatchObject({
      transform: [1, 0, 0, 1, 0, 0],
      props: { img: copies[0], dx: 35, dy: 34 },
    });
    // every other band is drawn right to left
    expect(
      render.mock.calls
        .filter(([scene]) => scene.canvas === tile)
        .map(([scene]) => scene.appState.scrollX),
    ).toEqual([8, -2024, -2024, 8]);
  });

  it("can be stopped between the copies of images", async () => {
    // slow enough for a pause after each copy
    let time = 0;
    vi.spyOn(window.performance, "now").mockImplementation(() => (time += 20));
    let reports = 0;
    const { canvases, png } = exportImages(7, {
      onProgress: () => {
        if (reports++) {
          throw new Error("stopped");
        }
      },
      // a copy which fails takes time as well
      prepare: (canvas, index) => {
        if (index) {
          canvas.getContext = () => null;
        }
      },
    });
    await expect(png).rejects.toThrow("stopped");
    // the export's canvas and a single copy, both released
    expect(canvases.map((canvas) => canvas.width)).toEqual([0, 0]);
  });

  it("draws an image itself when its copy fails or loses its content", async () => {
    let refused = false;
    const { canvases, png } = exportImages(7, {
      prepare: (canvas, index) => {
        if (index === 1) {
          canvas.getContext = () => {
            throw new Error("no memory");
          };
        } else if (index === 3 && !refused) {
          refused = true;
          throw new Error("no more canvases");
        } else if (index === 2) {
          const context: any = canvas.getContext("2d");
          const read = context.getImageData.bind(context);
          let reads = 0;
          context.getImageData = (...args: unknown[]) =>
            reads++ ? new ImageData(1, 1) : read(...args);
        }
      },
    });
    await png;
    const [tile, ...copies] = canvases;
    const sources = [
      ...new Set(drawnImages(tile).map(({ props }: any) => props.img)),
    ];
    expect(sources.filter((source) => source instanceof Image).length).toBe(3);
    expect(
      sources.filter((source) => copies.includes(source as HTMLCanvasElement))
        .length,
    ).toBe(4);
    expect(canvases.every((canvas) => canvas.width === 0)).toBe(true);
  });

  it("reuses a shape across tiles without sharing it with another export", async () => {
    const draw = vi.spyOn(ShapeCache, "generateElementShape");
    const data = {
      elements: [
        API.createElement({ type: "rectangle", width: 17000, height: 10 }),
      ],
    };
    const config = { padding: 0 };
    await exportScene({ type: "png", data, config });
    const shapes = draw.mock.results.map((result) => result.value);
    expect(shapes.length).toBeGreaterThan(1);
    expect(new Set(shapes).size).toBe(1);
    draw.mockClear();
    await exportScene({ type: "png", data, config });
    expect(draw.mock.results[0].value).not.toBe(shapes[0]);
  });

  it("keeps overflowing text on the next tile and skips distant elements", async () => {
    const render = vi.spyOn(renderer, "renderStaticScene");
    const elements = [
      API.createElement({ type: "rectangle", id: "left", x: 10, y: 0 }),
      API.createElement({
        type: "text",
        id: "wide-text",
        text: "wider than its saved box",
        x: 3800,
        y: 0,
        width: 35,
        height: 20,
      }),
    ];
    await exportScene({
      type: "png",
      data: { elements },
      config: {
        x: 0,
        y: 0,
        width: 4300,
        height: 40,
        padding: 0,
        environment: { textMetrics: { getLineWidth: () => 480 } },
      },
    });
    expect(
      render.mock.calls.map(([scene]) =>
        scene.visibleElements.map((element) => element.id),
      ),
    ).toEqual([["left", "wide-text"], ["wide-text"]]);
  });

  it.each([
    { background: false as const, channels: 4 },
    { background: "#ffffff80", channels: 4 },
    { background: "#fff", channels: 3 },
  ])(
    "joins partial tiles at fractional scale on background $background",
    async ({ background, channels }) => {
      const canvas = getRenderEnvironment().createCanvas();
      const context = canvas.getContext("2d")!;
      const toBlob = vi.spyOn(canvas, "toBlob");
      const createCanvas = vi.fn(() => canvas);
      const loadFonts = vi.fn(async () => {});
      const scale = 1.5;
      const origin = { x: -420.25, y: 1.25 };
      let left = 0;
      let top = 0;
      vi.spyOn(renderer, "renderStaticScene").mockImplementation((scene) => {
        expect(scene.canvas.width).toBeLessThanOrEqual(4096);
        expect(scene.canvas.height).toBeLessThanOrEqual(4096);
        expect(scene.appState.viewBackgroundColor).toBe(
          background || "transparent",
        );
        left = Math.round((-scene.appState.scrollX - origin.x) * scale);
        top = Math.round((-scene.appState.scrollY - origin.y) * scale);
      });

      // jsdom doesn't rasterize. Color every pixel by its absolute position
      // and check the whole decompressed stream, including alpha and row filters.
      const paint = (
        bytes: Uint8Array | Uint8ClampedArray,
        i: number,
        x: number,
        y: number,
      ) => {
        bytes[i] = x & 255;
        bytes[i + 1] = x >> 8;
        bytes[i + 2] = y;
        if (channels === 4) {
          bytes[i + 3] = (x + y) & 255;
        }
      };
      vi.spyOn(context, "getImageData").mockImplementation((sx, sy, w, h) => {
        const tile = context.createImageData(w, h);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            paint(tile.data, (y * w + x) * 4, left + sx + x, top + sy + y);
            if (channels === 3) {
              tile.data[(y * w + x) * 4 + 3] = 255;
            }
          }
        }
        return tile;
      });

      const progress: number[] = [];
      const png = await exportScene({
        type: "png",
        data: {
          elements: [API.createElement({ type: "rectangle", id: "original" })],
        },
        config: {
          ...origin,
          onProgress: (value) => progress.push(value),
          width: 11401,
          height: 49,
          padding: 0,
          scale,
          canvasBackgroundColor: background,
          embedScene: true,
          environment: { createCanvas, loadFonts },
        },
      });

      const { width, height, rows, chunks, colorType } = await readPng(png);
      expect([width, height]).toEqual([17102, 74]);
      expect(progress).toEqual([0, 61 / 74, 1]);
      expect(colorType).toBe(channels === 3 ? 2 : 6);
      const stride = 1 + width * channels;
      const expected = Buffer.alloc(height * stride);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          paint(expected, y * stride + 1 + x * channels, x, y);
        }
      }
      expect(rows.equals(expected)).toBe(true);
      expect(
        chunks.filter(({ name }) => name === "IDAT").length,
      ).toBeGreaterThan(1);
      expect(JSON.parse(await decodePngMetadata(png)).elements[0].id).toBe(
        "original",
      );
      expect(toBlob).not.toHaveBeenCalled();
      expect(createCanvas).toHaveBeenCalledTimes(1);
      expect(loadFonts).toHaveBeenCalledTimes(1);
      expect(canvas.width).toBe(0);
    },
  );

  it("discards a failed worker's partial output and re-encodes from row zero", async () => {
    const progress: number[] = [];
    const terminate = vi.fn();
    const post = vi.fn();
    vi.stubGlobal("CompressionStream", class {});
    vi.stubGlobal(
      "Worker",
      class {
        terminate = terminate;
        onmessage!: (event: { data: unknown }) => void;
        postMessage({ rows, last }: PngBand) {
          post();
          this.onmessage({
            data: last
              ? null
              : { buffer: rows.buffer, chunks: [new Uint8Array([0xff])] },
          });
        }
      },
    );
    const blob = await exportScene({
      type: "png",
      data: {
        elements: [
          API.createElement({ type: "rectangle", width: 17000, height: 64 }),
        ],
      },
      config: { padding: 0, onProgress: (value) => progress.push(value) },
    });
    // The local retry must not reset or count the first band twice.
    expect(progress).toEqual([0, 61 / 64, 1]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(terminate).toHaveBeenCalledTimes(1);
    const { rows, colorType } = await readPng(blob);
    expect(colorType).toBe(2);
    expect(rows.length).toBe((1 + 3 * 17000) * 64);
  });

  it("limits clipboard bitmaps after scale and rounding, including very long drawings", () => {
    expect(fitsPngClipboard({ width: 7680, height: 4320 })).toBe(true);
    expect(fitsPngClipboard({ width: 8000, height: 5000 })).toBe(true);
    expect(fitsPngClipboard({ width: 8000, height: 5001 })).toBe(false);
    expect(
      getReducedClipboardSize({ width: 3980, height: 2980, padding: 10 }, 2),
    ).toEqual({ width: 4000, height: 3000, scale: 1 });
    for (const [width, height] of [
      [7229, 9596],
      [39999, 1234],
      [3000000, 1],
    ]) {
      const copy = getReducedClipboardSize({ width, height, padding: 10 }, 1)!;
      expect(copy.scale).toBeGreaterThan(0);
      expect(copy.scale).toBeLessThan(1);
      expect(fitsPngClipboard(copy)).toBe(true);
    }
  });

  it("rejects oversized clipboard PNGs in the public and editor APIs before rendering", async () => {
    const render = vi.spyOn(renderer, "renderStaticScene");
    vi.spyOn(clipboard, "copyBlobToClipboardAsPng").mockImplementation(
      async (blob) => {
        await blob;
      },
    );
    const data = {
      elements: [
        API.createElement({ type: "rectangle", width: 8000, height: 5001 }),
      ],
    };
    await expect(
      exportToClipboard({
        type: "png",
        data,
        config: { padding: 0, allowLargeScene: true },
      }),
    ).rejects.toMatchObject({ name: "CLIPBOARD_IMAGE_TOO_BIG" });
    const appState = {
      ...getDefaultAppState(),
      width: 800,
      height: 600,
      offsetLeft: 0,
      offsetTop: 0,
      exportScale: 1,
    };
    const { exportedElements, exportingFrame } = prepareElementsForExport(
      data.elements,
      appState,
      false,
    );
    await expect(
      exportCanvas(
        "clipboard",
        exportedElements,
        appState,
        {},
        { exportingFrame },
      ),
    ).rejects.toThrow("40 megapixels");
    expect(render).not.toHaveBeenCalled();
  });

  it("uses tiled PNGs for editor files and clipboard, embedding only in the file", async () => {
    const appState = {
      ...getDefaultAppState(),
      width: 800,
      height: 600,
      offsetLeft: 0,
      offsetTop: 0,
      exportEmbedScene: true,
      exportScale: 1,
    };
    const { exportedElements } = prepareElementsForExport(
      [API.createElement({ type: "rectangle", width: 20000, height: 5 })],
      appState,
      false,
    );
    const copy = vi
      .spyOn(clipboard, "copyBlobToClipboardAsPng")
      .mockResolvedValue();
    let saved!: Blob;
    vi.spyOn(filesystem, "stoppableFileSave").mockImplementation(
      async (encode) => {
        saved = await encode();
        return null;
      },
    );
    const onPngProgress = vi.fn();
    const options = { exportingFrame: null, exportPadding: 0 };
    await exportCanvas(
      "png",
      exportedElements,
      appState,
      {},
      {
        ...options,
        pngExport: {
          onProgress: onPngProgress,
          ownerWindow: window,
          signal: new AbortController().signal,
          onFileSelected: vi.fn(),
          onCommit: vi.fn(),
        },
      },
    );
    await exportCanvas("clipboard", exportedElements, appState, {}, options);
    const copied = await copy.mock.calls[0][0];
    expect(onPngProgress.mock.calls).toEqual([[null], [0], [1]]);
    expect((await readPng(saved)).width).toBe(20000);
    expect(JSON.parse(await decodePngMetadata(saved)).elements).toEqual(
      exportedElements,
    );
    expect((await readPng(copied)).width).toBe(20000);
    await expect(decodePngMetadata(copied)).rejects.toThrow("INVALID");
  });

  const exportEmbeddedPng = async (
    onEncoded?: (controller: AbortController) => void,
  ) => {
    const controller = new AbortController();
    const canvas = getRenderEnvironment().createCanvas();
    const png = await API.loadFile("./fixtures/smiley.png");
    vi.spyOn(canvas, "toBlob").mockImplementation((callback) => {
      onEncoded?.(controller);
      callback(png);
    });
    const appState = {
      ...getDefaultAppState(),
      width: 800,
      height: 600,
      offsetLeft: 0,
      offsetTop: 0,
      exportEmbedScene: true,
    };
    const { exportedElements } = prepareElementsForExport(
      [
        API.createElement({ type: "rectangle", width: 10, height: 10 }),
        // rendering drops lines this long, but the saved scene must keep them
        API.createElement({
          type: "line",
          width: 80000,
          height: 0,
          points: [pointFrom(0, 0), pointFrom(80000, 0)],
        }),
      ],
      appState,
      false,
    );
    let saved!: Blob;
    vi.spyOn(filesystem, "stoppableFileSave").mockImplementation(
      async (encode) => {
        saved = await encode();
        return null;
      },
    );
    await exportCanvas(
      "png",
      exportedElements,
      appState,
      {},
      {
        exportingFrame: null,
        renderEnvironment: {
          ...getRenderEnvironment(),
          createCanvas: () => canvas,
        },
        pngExport: {
          ownerWindow: window,
          signal: controller.signal,
          onProgress: () => {},
          onFileSelected: () => {},
          onCommit: async () => {},
        },
      },
    );
    return { saved, exportedElements };
  };

  it("embeds the scene as it is, not as restored for rendering", async () => {
    const { saved, exportedElements } = await exportEmbeddedPng();
    expect(JSON.parse(await decodePngMetadata(saved)).elements).toEqual(
      exportedElements,
    );
  });

  it("doesn't embed the scene when stopped during native encoding", async () => {
    const embed = vi.spyOn(image, "encodePngMetadata");
    await expect(
      exportEmbeddedPng((controller) => controller.abort()),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(embed).not.toHaveBeenCalled();
  });

  it("keeps ordinary PNGs, JPEGs and direct canvas requests on the native path", async () => {
    const canvas = getRenderEnvironment().createCanvas();
    const toBlob = vi.spyOn(canvas, "toBlob");
    const config = { padding: 0, environment: { createCanvas: () => canvas } };
    const data = {
      elements: [
        API.createElement({ type: "rectangle", width: 10, height: 10 }),
      ],
    };
    await exportScene({ type: "png", config, data });
    expect(toBlob.mock.calls[0][1]).toBe(MIME_TYPES.png);
    await exportScene({
      type: "jpeg",
      config: { ...config, quality: 0.6 },
      data,
    });
    expect(toBlob.mock.calls[1].slice(1)).toEqual([MIME_TYPES.jpg, 0.6]);
    const direct = await exportScene({
      type: "canvas",
      config: { ...config, width: 18000, height: 10 },
      data,
    });
    expect(direct.width).toBe(18000);
    expect(toBlob).toHaveBeenCalledTimes(2);
  });
});
