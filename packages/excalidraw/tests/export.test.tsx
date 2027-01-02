import React from "react";
import * as browserFs from "browser-fs-access";
import { onTestFinished } from "vitest";

import {
  KEYS,
  MIME_TYPES,
  resolvablePromise,
  SVG_NS,
} from "@excalidraw/common";

import type { FileId, FractionalIndex } from "@excalidraw/element/types";

import {
  getDefaultAppState,
  getDeviceExportScale,
  getExportScales,
} from "../appState";
import * as clipboardModule from "../clipboard";
import { actionCopyAsPng } from "../actions/actionClipboard";
import { actionSaveToActiveFile } from "../actions/actionExport";
import * as data from "../data";
import { exportCanvas, prepareElementsForExport } from "../data";
import { getDataURL } from "../data/blob";
import * as filesystem from "../data/filesystem";
import * as restore from "../data/restore";
import { encodePngMetadata } from "../data/image";
import { serializeAsJSON } from "../data/json";
import { Excalidraw } from "../index";
import {
  encodeSvgBase64Payload,
  exportScene,
  createExportPreview,
  getExportSize,
} from "../scene/export";
import { decodeSvgBase64Payload } from "../data/encode";
import * as tiledPng from "../scene/tiledPng";

import { API } from "./helpers/api";
import { act, fireEvent, render, screen, waitFor } from "./test-utils";

const { h } = window;

vi.mock("browser-fs-access", async (importOriginal) => ({
  ...(await importOriginal<typeof browserFs>()),
  fileSave: vi.fn(),
}));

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

    const contentSize = createExportPreview({ elements }).getSize();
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
        createExportPreview(
          { elements: [frame] },
          { exportingFrame: frame },
        ).getSize(),
        1.5,
      ),
    ).toEqual({ width: 1500, height: 1500 });
  });

  it("measures lazily and reuses the layout when redrawing the preview", async () => {
    const normalize = vi.spyOn(restore, "restoreElements");
    const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob");
    onTestFinished(() => {
      normalize.mockRestore();
      encode.mockRestore();
    });
    const preview = createExportPreview({
      elements: [
        API.createElement({ type: "rectangle", width: 980, height: 490 }),
      ],
    });
    expect(normalize).not.toHaveBeenCalled();
    expect(getExportSize(preview.getSize(), 2)).toEqual({
      width: 2000,
      height: 1020,
    });
    for (const withBackground of [true, false]) {
      const canvas = await preview.render({
        ownerWindow: window,
        signal: new AbortController().signal,
        maxWidthOrHeight: 320,
        withBackground,
      });
      expect(canvas).toMatchObject({ width: 320, height: 170 });
    }
    expect(normalize).toHaveBeenCalledTimes(1);
    expect(encode).not.toHaveBeenCalled();
  });

  it("shows no dimensions for an empty canvas", async () => {
    // without a layout there's no room to draw the preview in
    const layout = vi
      .spyOn(HTMLElement.prototype, "offsetWidth", "get")
      .mockReturnValue(320);
    onTestFinished(() => layout.mockRestore());
    await render(<Excalidraw />);
    API.setAppState({ openDialog: { name: "imageExport" } });
    await waitFor(() =>
      expect(
        document.querySelector(".ImageExportModal__preview__content canvas"),
      ).toBeTruthy(),
    );
    expect(screen.queryByTestId("image-export-dimensions")).toBeNull();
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

    // 1.5× matches the display, is marked, and is active by default
    const marked = () => choices.filter((el) => el.querySelector("svg"));
    expect(marked()).toEqual([choices[1]]);
    expect(choices[1]).toHaveClass("active");
    expect(screen.getByText("1.5× matches this screen")).toBeTruthy();

    // initial dimensions: onlySelected is true (smallRect 40x60 + 20px padding = 60x80) at 1.5× -> 90 × 120 px
    const dimensions = await screen.findByTestId("image-export-dimensions");
    expect(dimensions.textContent).toBe("90 × 120 px");

    // switching scale to 2× updates dimensions immediately -> 120 × 160 px
    fireEvent.click(scaleInputs[2]);
    expect(dimensions.textContent).toBe("120 × 160 px");
    // 1.5× stays marked even when inactive
    expect(marked()).toEqual([choices[1]]);
    expect(choices[1]).not.toHaveClass("active");

    // toggling "Only selected" off expands bounds to both rects (240x200 + 20px padding = 260x220) at 2× -> 520 × 440 px
    const onlySelectedSwitch = document.querySelector<HTMLInputElement>(
      'input[name="exportOnlySelected"]',
    )!;
    fireEvent.click(onlySelectedSwitch);
    await waitFor(() => expect(dimensions.textContent).toBe("520 × 440 px"));
  });

  it("focuses the dialog itself and keeps its keys away from the canvas", async () => {
    await render(<Excalidraw />);
    const rect = API.createElement({ type: "rectangle" });
    API.setElements([rect]);
    API.setSelectedElements([rect]);
    API.setAppState({ openDialog: { name: "imageExport" } });
    const before = { ...h.elements[0] };

    const content = await waitFor(() => {
      const content = document.querySelector<HTMLElement>(
        ".ImageExportDialog .Modal__content",
      )!;
      expect(content).toHaveFocus();
      return content;
    });
    fireEvent.keyDown(content, { key: KEYS.DELETE });
    fireEvent.keyDown(content, { key: KEYS.ARROW_RIGHT });
    expect(h.elements).toEqual([before]);

    fireEvent.keyDown(content, { key: KEYS.TAB, shiftKey: true });
    expect(content).toContainElement(document.activeElement as HTMLElement);
    expect(content).not.toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: KEYS.ESCAPE });
    expect(h.state.openDialog).toBeNull();
  });

  it("downloads and copies the picked file type, and remembers it", async () => {
    await render(<Excalidraw />);
    const run = vi.spyOn(h.app, "onExportImage").mockResolvedValue(true);
    onTestFinished(() => run.mockRestore());
    API.setElements([API.createElement({ type: "rectangle" })]);
    API.setAppState({ openDialog: { name: "imageExport" } });

    expect(await screen.findByRole("radio", { name: "PNG" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "SVG" }));
    expect(screen.queryByRole("button", { name: "Export to PNG" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export to SVG" }));
    const copy = screen.getByRole("button", { name: "Copy SVG to clipboard" });
    fireEvent.click(copy);
    await waitFor(() => expect(copy).toHaveClass("ExcButton--status-success"));
    expect(run.mock.calls.map(([type]) => type)).toEqual([
      "svg",
      "clipboard-svg",
    ]);

    API.setAppState({ openDialog: null });
    API.setAppState({ openDialog: { name: "imageExport" } });
    expect(await screen.findByRole("radio", { name: "SVG" })).toBeChecked();
  });

  it("exports PDF from dialog without copy or embed-scene controls and remembers selection", async () => {
    await render(<Excalidraw />);
    const run = vi.spyOn(h.app, "onExportImage").mockResolvedValue(true);
    onTestFinished(() => run.mockRestore());
    API.setElements([API.createElement({ type: "rectangle" })]);
    API.setAppState({
      exportEmbedScene: true,
      openDialog: { name: "imageExport" },
    });

    fireEvent.click(await screen.findByRole("radio", { name: "PDF" }));
    expect(
      screen.queryByRole("button", { name: /Copy .* to clipboard/ }),
    ).toBeNull();
    expect(document.querySelector('input[name="exportEmbedSwitch"]')).toBeNull();
    expect(screen.queryByText(/\.excalidraw\.pdf/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Export to PDF" }));
    expect(run.mock.calls.map(([type]) => type)).toEqual(["pdf"]);

    fireEvent.click(screen.getByRole("radio", { name: "PNG" }));
    expect(
      document.querySelector('input[name="exportEmbedSwitch"]'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "PDF" }));
    API.setAppState({ openDialog: null });
    API.setAppState({ openDialog: { name: "imageExport" } });
    expect(await screen.findByRole("radio", { name: "PDF" })).toBeChecked();
  });

  it("saves PDF files through exportCanvas with pdf extension and mime type", async () => {
    const save = vi.mocked(browserFs.fileSave).mockResolvedValue(null);
    onTestFinished(() => save.mockReset());

    const rect = API.createElement({ type: "rectangle", width: 80, height: 40 });
    const appState = { ...getDefaultAppState(), name: "diagram" };
    const { exportedElements } = prepareElementsForExport(
      [rect],
      appState,
      false,
    );

    await exportCanvas(
      "pdf",
      exportedElements,
      appState,
      {},
      { exportingFrame: null },
    );

    expect(save).toHaveBeenCalledTimes(1);
    const [blobOrPromise, options] = save.mock.calls[0];
    const blob = await blobOrPromise;
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe(MIME_TYPES.pdf);
    expect(options).toMatchObject({
      fileName: "diagram.pdf",
      extensions: [".pdf"],
      mimeTypes: [MIME_TYPES.pdf],
    });
  });
});

describe("PNG export button", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const openDialog = async (width: number, height = 75) => {
    await render(<Excalidraw />);
    API.setElements([API.createElement({ type: "rectangle", width, height })]);
    API.setAppState({ openDialog: { name: "imageExport" }, exportScale: 1 });
    return screen.findByRole("button", { name: "Export to PNG" });
  };

  const runInBackground = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    fireEvent.click(screen.getByRole("button", { name: "Run in background" }));
    vi.useRealTimers();
  };

  // Exercise the real export layout and metadata path without encoding a
  // multi-gigapixel image or writing to disk.
  const mockPngSave = async (handle: FileSystemFileHandle) => {
    const png = await API.loadFile("./fixtures/smiley.png");
    const renderPng = vi
      .spyOn(tiledPng, "renderTiledPng")
      .mockResolvedValue(png);
    const save = vi.spyOn(filesystem, "stoppableFileSave");
    const resave = vi.mocked(browserFs.fileSave).mockResolvedValue(handle);
    onTestFinished(() => {
      renderPng.mockRestore();
      save.mockRestore();
      resave.mockReset();
    });
    return { renderPng, resave, save };
  };

  it("rejects oversized drawings before opening a file picker", async () => {
    const button = await openDialog(50980, 50980);
    const save = vi
      .spyOn(filesystem, "stoppableFileSave")
      .mockResolvedValue(null);
    onTestFinished(() => save.mockRestore());
    fireEvent.click(button);
    expect(await screen.findByText(/This PNG is too large/)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("checks the new selection's size even before its preview starts", async () => {
    await render(<Excalidraw />);
    const small = API.createElement({
      type: "rectangle",
      width: 100,
      height: 100,
    });
    const large = API.createElement({
      type: "rectangle",
      width: 35000,
      height: 35000,
    });
    API.setElements([small, large]);
    API.setSelectedElements([small]);
    API.setAppState({ openDialog: { name: "imageExport" }, exportScale: 1 });
    await screen.findByTestId("image-export-dimensions");
    const save = vi
      .spyOn(filesystem, "stoppableFileSave")
      .mockResolvedValue(null);
    onTestFinished(() => save.mockRestore());
    vi.useFakeTimers();
    fireEvent.click(
      document.querySelector('input[name="exportOnlySelected"]')!,
    );
    fireEvent.click(screen.getByRole("button", { name: "Export to PNG" }));
    expect(screen.getByText("Export a very large PNG?")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("asks first and offers a one-time 1× export without changing the saved scale", async () => {
    await render(<Excalidraw />);
    const run = vi.spyOn(h.app, "onExportImage").mockResolvedValue(false);
    onTestFinished(() => run.mockRestore());
    API.setElements([
      API.createElement({ type: "rectangle", width: 21480, height: 18480 }),
    ]);
    API.setAppState({ openDialog: { name: "imageExport" }, exportScale: 2 });
    const button = await screen.findByRole("button", { name: "Export to PNG" });
    fireEvent.click(button);
    expect(await screen.findByText("Export a very large PNG?")).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(
      await screen.findByRole("button", { name: /Export at 1×/ }),
    );
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0][2]).toMatchObject({ exportScale: 1 });
    expect(h.state.exportScale).toBe(2);
    fireEvent.click(button);
    fireEvent.click(
      await screen.findByRole("button", { name: "Export anyway" }),
    );
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1][2]).toMatchObject({
      exportScale: 2,
      allowLargeScene: true,
    });
  });

  it("moves progress into the toolbar and cancels the same export there", async () => {
    const button = await openDialog(17000);
    const write = resolvablePromise<null>();
    const save = vi
      .spyOn(filesystem, "stoppableFileSave")
      .mockImplementation(async (encode, _opts, controls) => {
        controls.onFileSelected(null);
        await encode();
        return write;
      });
    onTestFinished(() => save.mockRestore());
    vi.useFakeTimers();
    fireEvent.click(button);
    expect(screen.queryByText("Run in background")).toBeNull();
    expect(button.querySelector(".ProgressRing__ring")).toBeTruthy();
    await runInBackground();
    const stop = await screen.findByRole("button", {
      name: "Cancel PNG export",
    });
    expect(stop.closest(".exc-region-top-right-content")).toBeTruthy();
    expect(stop).toHaveAttribute("title", "Cancel PNG export");
    expect(stop.textContent).toBe("");
    expect(stop.querySelector(".ProgressRing__arc")).toHaveAttribute(
      "stroke-dashoffset",
      "10",
    );
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "90",
    );
    const signal = save.mock.calls[0][2].signal;
    expect(signal.aborted).toBe(false);
    fireEvent.click(stop);
    expect(signal.aborted).toBe(true);
    await act(async () => {
      write.resolve(null);
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText("PNG exported")).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("ignores an encoder failure that arrives after the user stopped the PNG", async () => {
    const button = await openDialog(100);
    const write = resolvablePromise<null>();
    const save = vi
      .spyOn(data, "exportCanvas")
      .mockImplementation((_type, _elements, _appState, _files, options) => {
        options.pngExport!.onProgress(null);
        return write;
      });
    onTestFinished(() => save.mockRestore());
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Cancel PNG export" }));
    expect(save.mock.calls[0][4].pngExport!.signal.aborted).toBe(true);
    await act(async () => {
      write.reject(new Error("Late encoding failure"));
    });
    expect(h.state.errorMessage).toBeNull();
    expect(button).toBeEnabled();
  });

  it.each([
    { first: 0.19, later: 0.95, delay: 1000 },
    { first: 0.2, later: 0.66, delay: 3000 },
    { first: 0.2, later: 0.67, delay: 5000 },
    { first: 0.9, later: 1, delay: 5000 },
  ])(
    "offers Run in background at $delay ms for tiled progress from $first to $later",
    async ({ first, later, delay }) => {
      const button = await openDialog(17000);
      const write = resolvablePromise<null>();
      const save = vi
        .spyOn(data, "exportCanvas")
        .mockImplementation((_type, _elements, _appState, _files, options) => {
          options.pngExport!.onFileSelected(null);
          options.pngExport!.onProgress(first);
          return write;
        });
      onTestFinished(() => save.mockRestore());
      vi.useFakeTimers();
      fireEvent.click(button);
      const controls = save.mock.calls[0][4].pngExport!;
      const checkAt = (ms: number) => {
        act(() => {
          vi.advanceTimersByTime(ms - elapsed);
        });
        elapsed = ms;
        expect(!!screen.queryByText("Run in background")).toBe(ms >= delay);
      };
      let elapsed = 0;
      checkAt(999);
      checkAt(1000);
      await act(async () => {
        controls.onProgress(later);
        if (later === 1) {
          await controls.onCommit();
        }
      });
      checkAt(2999);
      checkAt(3000);
      checkAt(4999);
      checkAt(5000);
      await act(async () => {
        write.resolve(null);
      });
      expect(screen.queryByText("Run in background")).toBeNull();
    },
  );

  it.each(["quick", "slow"])(
    "times progress from file selection for a %s native PNG save",
    async (speed) => {
      const button = await openDialog(100);
      const picked = resolvablePromise<undefined>();
      const write = resolvablePromise<null>();
      const save = vi
        .spyOn(data, "exportCanvas")
        .mockImplementation(
          async (_type, _elements, _appState, _files, options) => {
            const controls = options.pngExport!;
            await picked;
            controls.onFileSelected("drawing.png");
            controls.onProgress(null);
            await controls.onCommit();
            return write;
          },
        );
      onTestFinished(() => save.mockRestore());
      vi.useFakeTimers();
      fireEvent.click(button);
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(button).toHaveClass("ProgressRing--choosing");
      await act(async () => {
        picked.resolve();
      });
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(button).toHaveClass("ProgressRing--choosing");
      expect(screen.queryByText("Run in background")).toBeNull();
      expect(screen.queryByText("PNG exported")).toBeNull();
      if (speed === "slow") {
        act(() => {
          vi.advanceTimersByTime(100);
        });
        expect(button).toHaveClass("ProgressRing--finishing");
        expect(button).toBeDisabled();
        act(() => {
          vi.advanceTimersByTime(3000 - 250 - 1);
        });
        expect(screen.queryByText("Run in background")).toBeNull();
        act(() => {
          vi.advanceTimersByTime(1);
        });
        expect(screen.getByText("Run in background")).toBeTruthy();
      }
      await act(async () => {
        write.resolve(null);
      });
      expect(screen.getByText("PNG exported")).toBeTruthy();
      expect(screen.queryByText("Run in background")).toBeNull();
      expect(button.querySelector(".ProgressRing__check")).toBeTruthy();
      const ring = button.querySelector(".ProgressRing__ring");
      if (speed === "quick") {
        expect(ring).toBeNull();
      } else {
        expect(ring).toBeTruthy();
      }
      act(() => {
        vi.advanceTimersByTime(1200);
      });
      expect(button).toHaveClass("ProgressRing--idle");
      expect(button).toBeEnabled();
    },
  );

  it.each(["Keep exporting", "Stop export"])(
    "waits for the native stop decision even when encoding finishes first (%s)",
    async (choice) => {
      const button = await openDialog(17000);
      const picker = resolvablePromise<undefined>();
      const encoded = resolvablePromise<undefined>();
      const release = resolvablePromise<undefined>();
      const commit = vi.fn();
      const save = vi
        .spyOn(filesystem, "stoppableFileSave")
        .mockImplementation(async (encode, _opts, controls) => {
          await picker;
          controls.onFileSelected("drawing.png");
          await encode();
          await release;
          encoded.resolve();
          await controls.onCommit();
          if (controls.signal.aborted) {
            throw new DOMException("Cancelled", "AbortError");
          }
          commit();
          return null;
        });
      onTestFinished(() => save.mockRestore());
      fireEvent.click(button);
      expect(button).toHaveClass("ProgressRing--choosing");
      expect(button).toBeDisabled();
      expect(screen.queryByRole("progressbar")).toBeNull();
      const background = choice === "Stop export";
      if (background) {
        vi.useFakeTimers();
      }
      await act(async () => {
        picker.resolve();
      });
      if (background) {
        await runInBackground();
      } else {
        await screen.findByRole("progressbar");
      }
      const stop = await screen.findByRole("button", {
        name: "Cancel PNG export",
      });
      if (background) {
        expect(stop).not.toHaveAttribute("data-ignore-hover");
      } else {
        expect(stop).toHaveAttribute("data-ignore-hover");
        fireEvent.pointerMove(stop);
        expect(stop).not.toHaveAttribute("data-ignore-hover");
      }
      fireEvent.click(stop);
      expect(await screen.findByText("Stop PNG export?")).toBeTruthy();
      expect(screen.getByText("drawing.png").closest("p")).toHaveTextContent(
        "The new PNG isn't finished. If you're replacing drawing.png, its old contents are already gone.",
      );
      const keep = screen.getByRole("button", { name: "Keep exporting" });
      expect(keep).toHaveFocus();
      fireEvent.keyDown(keep, { key: "Escape" });
      expect(screen.queryByText("Stop PNG export?")).toBeNull();
      expect(stop).toHaveFocus();
      fireEvent.click(stop);
      await act(async () => {
        release.resolve();
        await encoded;
      });
      expect(commit).not.toHaveBeenCalled();
      expect(save.mock.calls[0][2].signal.aborted).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: choice }));
      await waitFor(() =>
        expect(screen.queryByText("Stop PNG export?")).toBeNull(),
      );
      if (background) {
        await waitFor(() => expect(stop).not.toBeInTheDocument());
        expect(save.mock.calls[0][2].signal.aborted).toBe(true);
        expect(commit).not.toHaveBeenCalled();
        expect(screen.queryByText("PNG exported")).toBeNull();
      } else {
        expect(await screen.findByText("PNG exported")).toBeTruthy();
        expect(commit).toHaveBeenCalledTimes(1);
      }
      expect(save).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { gone: true, switchFiles: false },
    { gone: true, switchFiles: true },
    { gone: false, switchFiles: false },
  ])(
    "unlinks the open file only once it is deleted (%o)",
    async ({ gone, switchFiles }) => {
      const button = await openDialog(100);
      const lookup = resolvablePromise<File>();
      const active = {
        name: "drawing.png",
        getFile: () => lookup,
      } as unknown as FileSystemFileHandle;
      const other = { name: "drawing.png" } as FileSystemFileHandle;
      API.setAppState({ fileHandle: active });
      const save = vi
        .spyOn(filesystem, "stoppableFileSave")
        .mockRejectedValue(new DOMException("Cancelled", "AbortError"));
      onTestFinished(() => save.mockRestore());
      fireEvent.click(button);
      await act(async () => {});
      // not ready for another export until the link is settled
      expect(button).toBeDisabled();
      if (switchFiles) {
        API.setAppState({ fileHandle: other });
      }
      await act(async () => {
        gone
          ? lookup.reject(new DOMException("Gone", "NotFoundError"))
          : lookup.resolve(new File([], "drawing.png"));
      });
      expect(h.state.fileHandle).toBe(
        switchFiles ? other : gone ? null : active,
      );
      expect(h.elements).toHaveLength(1);
      expect(h.state.errorMessage).toBeNull();
    },
  );

  it("starts indeterminate progress immediately and caps it at 90%", async () => {
    const button = await openDialog(100);
    const write = resolvablePromise<null>();
    const save = vi
      .spyOn(data, "exportCanvas")
      .mockImplementation((_type, _elements, _appState, _files, options) => {
        options.pngExport?.onProgress(null);
        return write;
      });
    onTestFinished(() => save.mockRestore());
    vi.useFakeTimers();
    fireEvent.click(button);
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(
      false,
    );
    expect(
      button
        .querySelector(".ProgressRing__arc")
        ?.getAttribute("stroke-dashoffset"),
    ).toBe("10");
    await act(async () => {
      write.resolve(null);
    });
    expect(screen.getByText("PNG exported")).toBeTruthy();
  });

  it("never moves progress backwards or starts from the previous export", async () => {
    const button = await openDialog(100);
    let controls!: data.PngExportControls;
    let write = resolvablePromise<null>();
    const save = vi
      .spyOn(data, "exportCanvas")
      .mockImplementation((_type, _elements, _appState, _files, options) => {
        controls = options.pngExport!;
        return write;
      });
    onTestFinished(() => save.mockRestore());
    const arc = button.querySelector(".ProgressRing__arc")!;
    const offset = () => Number(arc.getAttribute("stroke-dashoffset"));
    vi.useFakeTimers();
    const exportOnce = async () => {
      write = resolvablePromise<null>();
      const observer = new MutationObserver(() => {});
      observer.observe(arc, { attributes: true, attributeOldValue: true });
      fireEvent.click(button);
      act(() => controls.onProgress(null));
      // includes the values replaced before they could be read
      const seen = observer.takeRecords().map(({ oldValue }) => oldValue);
      observer.disconnect();
      expect([...seen, String(offset())]).not.toContain("10");
      expect(offset()).toBeGreaterThan(90);
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      const simulated = offset();
      expect(simulated).toBeLessThan(60);
      act(() => {
        controls.onProgress(0);
        vi.advanceTimersByTime(200);
      });
      expect(offset()).toBe(simulated);
      act(() => {
        controls.onProgress(1);
        vi.advanceTimersByTime(200);
      });
      expect(offset()).toBe(10);
      await act(async () => {
        write.resolve(null);
      });
      act(() => {
        vi.advanceTimersByTime(1200);
      });
    };
    await exportOnce();
    await exportOnce();
  });

  const enablePngClipboard = () => {
    const supported = vi
      .spyOn(clipboardModule, "probablySupportsClipboardBlob", "get")
      .mockReturnValue(true);
    onTestFinished(() => supported.mockRestore());
  };

  it("copies a 1920 × 1080 drawing at 3× with padding without prompting", async () => {
    enablePngClipboard();
    await render(<Excalidraw />);
    const run = vi.spyOn(h.app, "onExportImage").mockResolvedValue(true);
    onTestFinished(() => run.mockRestore());
    API.setElements([
      API.createElement({ type: "rectangle", width: 1920, height: 1080 }),
    ]);
    API.setAppState({ openDialog: { name: "imageExport" }, exportScale: 3 });
    expect(
      await screen.findByTestId("image-export-dimensions"),
    ).toHaveTextContent("5820 × 3300 px");
    fireEvent.click(
      screen.getByRole("button", { name: "Copy PNG to clipboard" }),
    );
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0][0]).toBe("clipboard");
    expect(run.mock.calls[0][2].exportScale).toBe(3);
  });

  it("only shows a copy as done while the options it was made with are picked", async () => {
    enablePngClipboard();
    await render(<Excalidraw />);
    const write = resolvablePromise<null>();
    const run = vi.spyOn(data, "exportCanvas").mockReturnValue(write);
    onTestFinished(() => run.mockRestore());
    const rect = API.createElement({ type: "rectangle" });
    API.setElements([rect]);
    API.setSelectedElements([rect]);
    API.setAppState({ openDialog: { name: "imageExport" } });
    await screen.findByRole("button", { name: "Export to PNG" });
    const copyButton = (type: string) =>
      screen.getByRole("button", { name: `Copy ${type} to clipboard` });

    // the type changes while the copy is still running
    fireEvent.click(screen.getByRole("radio", { name: "SVG" }));
    fireEvent.click(copyButton("SVG"));
    fireEvent.click(screen.getByRole("radio", { name: "PNG" }));
    await act(async () => {
      write.resolve(null);
    });
    expect(copyButton("PNG")).not.toHaveClass("ExcButton--status-success");

    // an option changes afterwards
    fireEvent.click(copyButton("PNG"));
    await waitFor(() =>
      expect(copyButton("PNG")).toHaveClass("ExcButton--status-success"),
    );
    fireEvent.click(
      document.querySelector('input[name="exportOnlySelected"]')!,
    );
    expect(copyButton("PNG")).toBeEnabled();
  });

  it("offers a smaller copy from the copy-as-PNG shortcut", async () => {
    await render(<Excalidraw />);
    const copy = vi
      .spyOn(clipboardModule, "copyBlobToClipboardAsPng")
      .mockImplementation(async (blob) => {
        await blob;
      });
    onTestFinished(() => copy.mockRestore());
    API.setElements([
      API.createElement({ type: "rectangle", width: 3980, height: 3980 }),
    ]);
    API.setAppState({ exportScale: 2 });
    API.executeAction(actionCopyAsPng);
    const reduced = await screen.findByRole("button", {
      name: "Copy at 4000 × 4000",
    });
    expect(screen.getByRole("button", { name: "Save PNG" })).not.toHaveFocus();
    expect(reduced).toHaveFocus();
    expect(h.state.errorMessage).toBeNull();
  });

  it("shows a spinner and prevents duplicate actions until the smaller copy finishes", async () => {
    enablePngClipboard();
    await openDialog(9980, 9980);
    const write = resolvablePromise<null>();
    const run = vi.spyOn(data, "exportCanvas").mockReturnValue(write);
    onTestFinished(() => run.mockRestore());
    const copy = screen.getByRole("button", { name: "Copy PNG to clipboard" });
    fireEvent.click(copy);
    const reduced = await screen.findByRole("button", {
      name: "Copy at 6324 × 6324",
    });
    expect(reduced).toHaveFocus();
    expect(screen.getByText(/40 megapixels/)).toHaveTextContent(
      "10000 × 10000 px Large images",
    );
    expect(screen.getByText(/save a PNG for full resolution/)).toBeTruthy();
    fireEvent.click(reduced);
    expect(reduced).toBeDisabled();
    expect(reduced.querySelector(".Spinner")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save PNG" })).toBeDisabled();
    fireEvent.click(reduced);
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => {
      write.resolve(null);
    });
    expect(reduced).not.toBeInTheDocument();
    expect(copy).toHaveClass("ExcButton--status-success");
  });

  it("only suggests actions available for an oversized clipboard image", async () => {
    enablePngClipboard();
    await openDialog(49980, 49980);
    fireEvent.click(
      screen.getByRole("button", { name: "Copy PNG to clipboard" }),
    );
    expect(await screen.findByText(/40 megapixels/)).toBeTruthy();
    expect(screen.queryByText(/save a PNG for full resolution/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save PNG" })).toBeNull();
    expect(screen.getByRole("button", { name: /Copy at/ })).toHaveFocus();
  });

  it("offers a smaller clipboard copy even at 1× and keeps the configured scale", async () => {
    enablePngClipboard();
    await render(<Excalidraw />);
    const run = vi.spyOn(h.app, "onExportImage").mockResolvedValue(false);
    onTestFinished(() => run.mockRestore());
    API.setElements([
      API.createElement({ type: "rectangle", width: 7229, height: 9596 }),
    ]);
    API.setAppState({ openDialog: { name: "imageExport" }, exportScale: 1 });
    fireEvent.click(
      await screen.findByRole("button", { name: "Copy PNG to clipboard" }),
    );
    expect(await screen.findByText(/40 megapixels/)).toBeTruthy();
    expect(screen.queryByText("Export anyway")).toBeNull();
    expect(run).not.toHaveBeenCalled();
    const copy = screen.getByRole("button", { name: /Copy at/ });
    fireEvent.click(copy);
    await waitFor(() => expect(copy).not.toBeInTheDocument());
    const scale = run.mock.calls[0][2].exportScale!;
    const size = getExportSize(
      { width: 7229, height: 9596, padding: 10 },
      scale,
    );
    expect(copy).toHaveTextContent(`Copy at ${size.width} × ${size.height}`);
    expect(size.width * size.height).toBeGreaterThan(39_980_000);
    expect(size.width * size.height).toBeLessThanOrEqual(40_000_000);
    expect(run.mock.calls[0][0]).toBe("clipboard");
    expect(h.state.exportScale).toBe(1);
  });

  it.each([
    { size: 16000, scale: 3, choice: /Export at 1×/ },
    { size: 20000, scale: 2, choice: /Export at 1×/ },
    { size: 32000, scale: 1, choice: /Export anyway/ },
  ])(
    "reuses the approved PNG settings on Ctrl+S for a $size px scene",
    async ({ size, scale, choice }) => {
      await render(<Excalidraw />);
      const handle = { name: "drawing.excalidraw.png" } as FileSystemFileHandle;
      const { renderPng, resave, save } = await mockPngSave(handle);
      save.mockImplementationOnce(async (encode) => {
        await encode();
        return handle;
      });
      API.setElements([
        API.createElement({
          type: "rectangle",
          width: size - 20,
          height: size - 20,
        }),
      ]);
      API.setAppState({
        openDialog: { name: "imageExport" },
        exportScale: scale,
        exportEmbedScene: true,
      });
      fireEvent.click(
        await screen.findByRole("button", { name: "Export to PNG" }),
      );
      fireEvent.click(await screen.findByRole("button", { name: choice }));
      await waitFor(() => expect(h.state.fileHandle).toBe(handle));
      API.setAppState({ openDialog: null });
      API.executeAction(actionSaveToActiveFile);
      await waitFor(() => expect(h.state.toast?.message).toMatch(/Saved to/));
      expect(renderPng).toHaveBeenCalledTimes(2);
      expect(renderPng.mock.calls[1][0]).toMatchObject({
        width: size,
        height: size,
      });
      expect(resave.mock.calls[0][2]).toBe(handle);
      expect(resave.mock.calls[0][1]).toMatchObject({
        extensions: [".excalidraw.png"],
      });
      expect(document.querySelector(".ProgressRing--active")).toBeNull();
      expect(h.state.exportScale).toBe(scale);
    },
  );

  it.each([
    { size: 32000, scale: 1, output: 32000 },
    { size: 16000, scale: 3, output: 16000 },
    { size: 20000, scale: 2, output: 40000 },
  ])(
    "re-saves a reopened $size px PNG at $scale× or falls back to 1×",
    async ({ size, scale, output }) => {
      await render(<Excalidraw />);
      const handle = {
        name: "reopened.excalidraw.png",
      } as FileSystemFileHandle;
      const { renderPng } = await mockPngSave(handle);
      API.setElements([
        API.createElement({
          type: "rectangle",
          width: size - 20,
          height: size - 20,
        }),
      ]);
      API.setAppState({ fileHandle: handle, exportScale: scale });
      API.executeAction(actionSaveToActiveFile);
      await waitFor(() => expect(h.state.toast?.message).toMatch(/Saved to/));
      expect(renderPng.mock.calls[0][0]).toMatchObject({
        width: output,
        height: output,
        allowLargeScene: true,
      });
      expect(h.state.exportScale).toBe(scale);
      expect(h.state.errorMessage).toBeNull();
    },
  );

  it.each(["saved", "switched", "cancelled", "failed"])(
    "shows progress in the toolbar during a slow Ctrl+S PNG save (%s)",
    async (outcome) => {
      await render(<Excalidraw />);
      const handle = { name: "drawing.png" } as FileSystemFileHandle;
      API.setElements([API.createElement({ type: "rectangle", width: 5000 })]);
      API.setAppState({ fileHandle: handle, exportScale: 1 });
      const { renderPng, resave } = await mockPngSave(handle);
      const png = await API.loadFile("./fixtures/smiley.png");
      const encoding = resolvablePromise<Blob>();
      renderPng.mockImplementationOnce(({ onProgress }) => {
        onProgress?.(0.5);
        return encoding;
      });
      const write = resolvablePromise<FileSystemFileHandle>();
      resave.mockReturnValueOnce(write);
      vi.useFakeTimers();
      await act(async () => {
        API.executeAction(actionSaveToActiveFile);
      });
      act(() => {
        vi.advanceTimersByTime(299);
      });
      expect(screen.queryByRole("progressbar")).toBeNull();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(h.state.toast).toBeNull();
      const button = screen.getByRole("button", { name: "Cancel PNG save" });
      expect(button.closest(".exc-region-top-right-content")).toBeTruthy();
      expect(button.textContent).toBe("");
      const arc = button.querySelector(".ProgressRing__arc");
      expect(arc).toHaveAttribute("stroke-dashoffset", "55");
      expect(screen.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        "45",
      );
      if (outcome === "switched") {
        API.setAppState({ fileHandle: null });
        expect(screen.queryByRole("progressbar")).toBeNull();
      } else if (outcome === "cancelled") {
        fireEvent.click(button);
        expect(screen.queryByRole("progressbar")).toBeNull();
      }
      vi.useRealTimers();
      await act(async () => {
        encoding.resolve(png);
      });
      if (outcome === "cancelled") {
        expect(resave).not.toHaveBeenCalled();
        expect(h.state.fileHandle).toBe(handle);
        expect(h.state.errorMessage).toBeNull();
        expect(h.state.toast).toBeNull();
        return;
      }
      await waitFor(() => expect(resave).toHaveBeenCalledTimes(1));
      if (outcome !== "switched") {
        expect(button).toBeDisabled();
        expect(arc).toHaveAttribute("stroke-dashoffset", "10");
      }
      if (outcome === "failed") {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        onTestFinished(() => log.mockRestore());
        await act(async () => write.reject(new Error("Disk full")));
        expect(h.state.errorMessage).toBe("Disk full");
        expect(document.querySelector(".ProgressRing--compact")).toBeNull();
        return;
      }
      await act(async () => write.resolve(handle));
      if (outcome === "switched") {
        expect(h.state.toast).toBeNull();
        expect(document.querySelector(".ProgressRing--compact")).toBeNull();
      } else {
        expect(h.state.toast?.message).toMatch(/Saved to/);
        expect(button).toHaveClass("ProgressRing--success");
        expect(arc).toHaveAttribute("stroke-dashoffset", "0");
      }
    },
  );

  it("keeps the absolute size limit when even a 1× re-save would be too large", async () => {
    await render(<Excalidraw />);
    const handle = {
      name: "drawing.excalidraw.png",
      createWritable: vi.fn(),
    } as unknown as FileSystemFileHandle;
    API.setElements([
      API.createElement({ type: "rectangle", width: 50000, height: 50000 }),
    ]);
    API.setAppState({ fileHandle: handle, exportScale: 2 });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => log.mockRestore());
    API.executeAction(actionSaveToActiveFile);
    await waitFor(() =>
      expect(h.state.errorMessage).toMatch(/This PNG is too large/),
    );
    expect(handle.createWritable).not.toHaveBeenCalled();
    expect(h.state.toast).toBeNull();
  });

  it("surfaces Ctrl+S write failures", async () => {
    await render(<Excalidraw />);
    API.setElements([API.createElement({ type: "rectangle" })]);
    API.setAppState({
      fileHandle: { name: "drawing.png" } as FileSystemFileHandle,
    });
    const save = vi
      .spyOn(data, "exportCanvas")
      .mockRejectedValue(new Error("Disk full"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => {
      save.mockRestore();
      log.mockRestore();
    });
    API.executeAction(actionSaveToActiveFile);
    await waitFor(() => expect(h.state.errorMessage).toBe("Disk full"));
  });

  it.each(["reset", "reset and reuse", "replace", "edit"])(
    "only links a completed background export to the original drawing (%s)",
    async (operation) => {
      const button = await openDialog(100);
      API.setAppState({ exportEmbedScene: true });
      const write = resolvablePromise<FileSystemFileHandle>();
      const save = vi
        .spyOn(data, "exportCanvas")
        .mockImplementation((_type, _elements, _appState, _files, options) => {
          options.pngExport?.onFileSelected(null);
          options.pngExport?.onProgress(null);
          return write;
        });
      onTestFinished(() => save.mockRestore());
      vi.useFakeTimers();
      fireEvent.click(button);
      await runInBackground();
      await waitFor(() => expect(save).toHaveBeenCalled());
      const original = h.elements;
      if (operation === "edit") {
        API.setElements([...original, API.createElement({ type: "ellipse" })]);
      } else if (operation === "replace") {
        API.setElements([
          API.createElement({ type: "rectangle", id: original[0].id }),
        ]);
      } else {
        act(() => h.app.api.resetScene());
        if (operation === "reset and reuse") {
          // a different drawing that shares an element with the original
          API.setElements([
            ...original,
            API.createElement({ type: "ellipse" }),
          ]);
        }
      }
      const handle = { name: "old.png" } as FileSystemFileHandle;
      await act(async () => {
        write.resolve(handle);
      });
      expect(h.state.fileHandle).toBe(operation === "edit" ? handle : null);
    },
  );
});
