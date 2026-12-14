import React from "react";
import encodePng from "png-chunks-encode";
import decodePng from "png-chunks-extract";

import { MIME_TYPES, SVG_NS } from "@excalidraw/common";

import type { FileId, FractionalIndex } from "@excalidraw/element/types";

import {
  getDefaultAppState,
  getDeviceExportScale,
  getExportScales,
} from "../appState";
import * as clipboardModule from "../clipboard";
import { exportCanvas, prepareElementsForExport } from "../data";
import { blobToArrayBuffer, getDataURL } from "../data/blob";
import * as filesystem from "../data/filesystem";
import { decodePngMetadata, encodePngMetadata } from "../data/image";
import { serializeAsJSON } from "../data/json";
import { TOOLTIP_CLASS, TOOLTIP_VISIBLE_CLASS } from "../components/Tooltip";
import { Excalidraw } from "../index";
import {
  encodeSvgBase64Payload,
  exportScene,
  getExportContentSize,
  getExportSize,
} from "../scene/export";
import { decodeSvgBase64Payload } from "../data/encode";

import { API } from "./helpers/api";
import { fireEvent, render, screen, waitFor } from "./test-utils";

const { h } = window;

const testElements = [
  {
    ...API.createElement({
      type: "text",
      id: "A",
      text: "😀",
      // a valid index, as in a real scene (restoring on export would
      // otherwise re-index it, bumping its version with a random nonce)
      index: "a0" as FractionalIndex,
    }),
    // can't get jsdom text measurement to work so this is a temp hack
    // to ensure the element isn't stripped as invisible
    width: 16,
    height: 16,
  },
];

// tiny polyfill for TextDecoder.decode on which we depend
Object.defineProperty(window, "TextDecoder", {
  value: class TextDecoder {
    decode(ab: ArrayBuffer) {
      return new Uint8Array(ab).reduce(
        (acc, c) => acc + String.fromCharCode(c),
        "",
      );
    }
  },
});

describe("export", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  it("export embedded png and reimport", async () => {
    const pngBlob = await API.loadFile("./fixtures/smiley.png");
    const pngBlobEmbedded = await encodePngMetadata({
      blob: pngBlob,
      metadata: serializeAsJSON(testElements, h.state, {}, "local"),
    });
    await API.drop([{ kind: "file", file: pngBlobEmbedded }]);

    await waitFor(() => {
      expect(h.elements).toEqual([
        expect.objectContaining({ type: "text", text: "😀" }),
      ]);
    });
  });

  it.each([
    { exportScale: 1, exportEmbedScene: false, pixelsPerMeter: 2835 },
    { exportScale: 2, exportEmbedScene: false, pixelsPerMeter: 5669 },
    { exportScale: 3, exportEmbedScene: true, pixelsPerMeter: 8504 },
  ])(
    "sets downloaded PNG density at $exportScale× (embedded scene: $exportEmbedScene)",
    async ({ exportScale, exportEmbedScene, pixelsPerMeter }) => {
      const png = await API.loadFile("./fixtures/smiley.png");
      const originalChunks = decodePng(
        new Uint8Array(await blobToArrayBuffer(png)),
      );
      const canvasChunks = [...originalChunks];
      if (exportScale > 1) {
        const density = new DataView(new ArrayBuffer(9));
        density.setUint32(0, 3780);
        density.setUint32(4, 3780);
        density.setUint8(8, 1);
        canvasChunks.splice(1, 0, {
          name: "pHYs",
          data: new Uint8Array(density.buffer),
        });
      }
      const toBlob = vi
        .spyOn(HTMLCanvasElement.prototype, "toBlob")
        .mockImplementation((callback) =>
          callback(new Blob([encodePng(canvasChunks)], { type: png.type })),
        );
      const save = vi.spyOn(filesystem, "fileSave").mockResolvedValue(null);
      try {
        const appState = { ...h.state, exportScale, exportEmbedScene };
        const { exportedElements, exportingFrame } = prepareElementsForExport(
          testElements,
          appState,
          false,
        );

        await exportCanvas(
          "png",
          exportedElements,
          appState,
          {},
          {
            exportingFrame,
          },
        );

        const download = await save.mock.lastCall![0];
        const chunks = decodePng(
          new Uint8Array(await blobToArrayBuffer(download)),
        );
        const densityChunks = chunks.filter(({ name }) => name === "pHYs");
        expect(densityChunks).toHaveLength(1);
        expect(chunks.indexOf(densityChunks[0])).toBeLessThan(
          chunks.findIndex(({ name }) => name === "IDAT"),
        );
        const { data } = densityChunks[0];
        const density = new DataView(
          data.buffer,
          data.byteOffset,
          data.byteLength,
        );
        expect(density.getUint32(0)).toBe(pixelsPerMeter);
        expect(density.getUint32(4)).toBe(pixelsPerMeter);
        expect(density.getUint8(8)).toBe(1);
        expect(
          chunks.filter(({ name }) => name !== "pHYs" && name !== "tEXt"),
        ).toEqual(originalChunks);
        if (exportEmbedScene) {
          const scene = JSON.parse(await decodePngMetadata(download));
          expect(scene.elements).toEqual([
            expect.objectContaining({ type: "text", text: "😀" }),
          ]);
        } else {
          expect(chunks.some(({ name }) => name === "tEXt")).toBe(false);
        }
      } finally {
        toBlob.mockRestore();
        save.mockRestore();
      }
    },
  );

  it("test encoding/decoding scene for SVG export", async () => {
    const metadataElement = document.createElementNS(SVG_NS, "metadata");

    encodeSvgBase64Payload({
      metadataElement,
      payload: serializeAsJSON(testElements, h.state, {}, "local"),
    });

    const decoded = JSON.parse(
      decodeSvgBase64Payload({ svg: metadataElement.innerHTML }),
    );
    expect(decoded.elements).toEqual([
      expect.objectContaining({ type: "text", text: "😀" }),
    ]);
  });

  it("decodes an SVG payload padded with whitespace", async () => {
    const metadataElement = document.createElementNS(SVG_NS, "metadata");

    encodeSvgBase64Payload({
      metadataElement,
      payload: serializeAsJSON(testElements, h.state, {}, "local"),
    });

    const svg = metadataElement.innerHTML
      .replace("<!-- payload-start -->", "<!-- payload-start -->\n  ")
      .replace("<!-- payload-end -->", " \n<!-- payload-end -->");

    expect(JSON.parse(decodeSvgBase64Payload({ svg })).elements).toEqual([
      expect.objectContaining({ type: "text", text: "😀" }),
    ]);
  });

  it("rejects malformed SVG payloads in linear time", () => {
    const whitespace = " ".repeat(200_000);
    const prefix = `<!-- payload-type:${MIME_TYPES.excalidraw} --><!-- payload-start -->`;

    const start = performance.now();
    for (const svg of [
      `${prefix}${whitespace}`,
      `${prefix}a${whitespace}`,
      `${prefix}${whitespace}<!-- payload-end -->`,
    ]) {
      expect(() => decodeSvgBase64Payload({ svg })).toThrow("INVALID");
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("exports SVG at the export scale", async () => {
    const copySpy = vi
      .spyOn(clipboardModule, "copyTextToSystemClipboard")
      .mockResolvedValue();
    const exportedWidthAt = async (exportScale: number) => {
      const appState = { ...h.state, exportScale };
      const { exportedElements } = prepareElementsForExport(
        testElements,
        appState,
        false,
      );
      await exportCanvas(
        "clipboard-svg",
        exportedElements,
        appState,
        {},
        { exportingFrame: null },
      );
      const svg = copySpy.mock.lastCall![0] as string;
      return Number(/<svg[^>]* width="([\d.]+)"/.exec(svg)![1]);
    };

    expect(await exportedWidthAt(2)).toBe((await exportedWidthAt(1)) * 2);
    copySpy.mockRestore();
  });

  it("export svg-embedded scene", async () => {
    const svg = await exportScene({
      type: "svg",
      data: {
        elements: testElements,
        appState: getDefaultAppState(),
        files: {},
      },
      config: { embedScene: true },
    });
    const svgText = svg.outerHTML;

    expect(svgText).toMatchSnapshot(`svg-embdedded scene export output`);
  });

  it("import embedded png (legacy v1)", async () => {
    await API.drop([
      {
        kind: "file",
        file: await API.loadFile("./fixtures/test_embedded_v1.png"),
      },
    ]);
    await waitFor(() => {
      expect(h.elements).toEqual([
        expect.objectContaining({ type: "text", text: "test" }),
      ]);
    });
  });

  it("import embedded png (v2)", async () => {
    await API.drop([
      {
        kind: "file",
        file: await API.loadFile("./fixtures/smiley_embedded_v2.png"),
      },
    ]);
    await waitFor(() => {
      expect(h.elements).toEqual([
        expect.objectContaining({ type: "text", text: "😀" }),
      ]);
    });
  });

  it("import embedded svg (legacy v1)", async () => {
    await API.drop([
      {
        kind: "file",
        file: await API.loadFile("./fixtures/test_embedded_v1.svg"),
      },
    ]);
    await waitFor(() => {
      expect(h.elements).toEqual([
        expect.objectContaining({ type: "text", text: "test" }),
      ]);
    });
  });

  it("import embedded svg (v2)", async () => {
    await API.drop([
      {
        kind: "file",
        file: await API.loadFile("./fixtures/smiley_embedded_v2.svg"),
      },
    ]);
    await waitFor(() => {
      expect(h.elements).toEqual([
        expect.objectContaining({ type: "text", text: "😀" }),
      ]);
    });
  });

  it("exporting svg containing transformed images", async () => {
    const normalizeAngle = (angle: number) => (angle / 180) * Math.PI;

    const elements = [
      API.createElement({
        type: "image",
        fileId: "file_A",
        x: 0,
        y: 0,
        scale: [1, 1],
        width: 100,
        height: 100,
        angle: normalizeAngle(315),
      }),
      API.createElement({
        type: "image",
        fileId: "file_A",
        x: 100,
        y: 0,
        scale: [-1, 1],
        width: 50,
        height: 50,
        angle: normalizeAngle(45),
      }),
      API.createElement({
        type: "image",
        fileId: "file_A",
        x: 0,
        y: 100,
        scale: [1, -1],
        width: 100,
        height: 100,
        angle: normalizeAngle(45),
      }),
      API.createElement({
        type: "image",
        fileId: "file_A",
        x: 100,
        y: 100,
        scale: [-1, -1],
        width: 50,
        height: 50,
        angle: normalizeAngle(315),
      }),
    ];
    const appState = getDefaultAppState();
    const files = {
      file_A: {
        id: "file_A" as FileId,
        dataURL: await getDataURL(await API.loadFile("./fixtures/deer.png")),
        mimeType: "image/png",
        created: Date.now(),
        lastRetrieved: Date.now(),
      },
    } as const;

    const svg = await exportScene({
      type: "svg",
      data: {
        elements,
        appState,
        files,
      },
      config: { canvasBackgroundColor: false },
    });

    const svgText = svg.outerHTML;

    // expect 1 <image> element (deduped)
    expect(svgText.match(/<image/g)?.length).toBe(1);
    // expect 4 <use> elements (one for each excalidraw image element)
    expect(svgText.match(/<use/g)?.length).toBe(4);

    // in case of regressions, save the SVG to a file and visually compare to:
    // src/tests/fixtures/svg-image-exporting-reference.svg
    expect(svgText).toMatchSnapshot(`svg export output`);
  });
});

describe("export scale & image export dialog", () => {
  const originalDpr = Object.getOwnPropertyDescriptor(
    window,
    "devicePixelRatio",
  );

  const setDevicePixelRatio = (dpr: number) => {
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: dpr,
    });
  };

  afterEach(() => {
    if (originalDpr) {
      Object.defineProperty(window, "devicePixelRatio", originalDpr);
    }
  });

  it("normalizes devicePixelRatio and inserts dynamic scale in sorted order", () => {
    setDevicePixelRatio(1.5);
    expect(getDeviceExportScale(window)).toBe(1.5);
    expect(getDefaultAppState().exportScale).toBe(1.5);
    expect(getExportScales(1.5, 1.5)).toEqual([1, 1.5, 2, 3]);

    setDevicePixelRatio(1.100000023841858);
    expect(getDeviceExportScale(window)).toBe(1.1);
    expect(getExportScales(1.1, 1)).toEqual([1, 1.1, 2, 3]);

    setDevicePixelRatio(2);
    expect(getDeviceExportScale(window)).toBe(2);
    expect(getExportScales(2, 2)).toEqual([1, 2, 3]);

    // out of [1, 3] range -> no dynamic scale added, default falls back to 1
    setDevicePixelRatio(0.75);
    expect(getDeviceExportScale(window)).toBeNull();
    expect(getDefaultAppState().exportScale).toBe(1);
    expect(getExportScales(null, 1)).toEqual([1, 2, 3]);

    setDevicePixelRatio(4);
    expect(getDeviceExportScale(window)).toBeNull();
    expect(getDefaultAppState().exportScale).toBe(1);

    // preserves a persisted non-default scale even on a different monitor
    expect(getExportScales(1, 1.5)).toEqual([1, 1.5, 2, 3]);
  });

  it("getExportSize matches exportScene canvas dimensions", async () => {
    const rect = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 200,
    });
    const elements = [rect];

    const contentSize = getExportContentSize({ elements });
    for (const scale of [1, 1.5, 2, 3]) {
      const expected = getExportSize(contentSize, scale);
      const canvas = await exportScene({
        type: "canvas",
        data: { elements },
        config: { scale },
      });
      expect(expected).toEqual({ width: canvas.width, height: canvas.height });
    }

    const frame = API.createElement({
      type: "frame",
      x: 0,
      y: 0,
      width: 1000,
      height: 1000,
    });
    expect(
      getExportSize(
        getExportContentSize({ elements: [frame], exportingFrame: frame }),
        1.5,
      ),
    ).toEqual({ width: 1500, height: 1500 });
  });

  it("shows dynamic dPR scale with a display marker and live export dimensions in dialog", async () => {
    setDevicePixelRatio(1.5);
    await render(<Excalidraw />);

    const rect = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 200,
    });
    const smallRect = API.createElement({
      type: "rectangle",
      x: 200,
      y: 0,
      width: 40,
      height: 60,
    });
    API.setElements([rect, smallRect]);
    API.setSelectedElements([smallRect]);
    API.setAppState({ openDialog: { name: "imageExport" } });

    const scaleInputs = await waitFor(() => {
      const inputs = Array.from(
        document.querySelectorAll<HTMLInputElement>(
          'input[type="radio"][name="exportScale"]',
        ),
      );
      expect(inputs).toHaveLength(4);
      return inputs;
    });

    const choices = scaleInputs.map((input) => input.parentElement!);
    expect(choices.map((el) => el.textContent)).toEqual([
      "1×",
      "1.5×",
      "2×",
      "3×",
    ]);

    // 1.5× matches dPR, is highlighted, and is active by default
    expect(
      choices[1].classList.contains("ImageExportModal__scale__display"),
    ).toBe(true);
    expect(choices[1].classList.contains("active")).toBe(true);
    expect(
      choices[0].classList.contains("ImageExportModal__scale__display"),
    ).toBe(false);
    const caption = document.querySelector<HTMLElement>(
      ".ImageExportModal__scale__caption",
    )!;
    expect(caption.textContent).toBe("your display");

    // hovering the caption explains the display scale
    fireEvent.pointerEnter(caption);
    const tooltip = await waitFor(() => {
      const el = document.querySelector<HTMLDivElement>(`.${TOOLTIP_CLASS}`);
      expect(el?.classList.contains(TOOLTIP_VISIBLE_CLASS)).toBe(true);
      return el;
    });
    expect(tooltip?.textContent).toBe(
      "Matches your display scaling (150%), so it looks like your canvas at 100% zoom.",
    );
    fireEvent.pointerLeave(caption);

    // initial dimensions: onlySelected is true (smallRect 40x60 + 20px padding = 60x80) at 1.5× -> 90 × 120 px
    const dimensions = screen.getByTestId("image-export-dimensions");
    expect(dimensions.textContent).toBe("90 × 120 px");

    // switching scale to 2× updates dimensions immediately -> 120 × 160 px
    fireEvent.click(scaleInputs[2]);
    expect(dimensions.textContent).toBe("120 × 160 px");
    // 1.5× stays highlighted even when inactive
    expect(
      choices[1].classList.contains("ImageExportModal__scale__display"),
    ).toBe(true);
    expect(choices[1].classList.contains("active")).toBe(false);

    // toggling "Only selected" off expands bounds to both rects (240x200 + 20px padding = 260x220) at 2× -> 520 × 440 px
    const onlySelectedSwitch = document.querySelector<HTMLInputElement>(
      'input[name="exportOnlySelected"]',
    )!;
    fireEvent.click(onlySelectedSwitch);
    expect(dimensions.textContent).toBe("520 × 440 px");
  });
});
