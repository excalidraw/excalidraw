import React from "react";
import { vi } from "vitest";

import { MIME_TYPES, SVG_NS, THEME } from "@excalidraw/common";

import type { FileId, FractionalIndex } from "@excalidraw/element/types";

import {
  actionCopy,
  actionCopyAsPng,
  actionCopyAsSvg,
  copyText,
} from "../actions/actionClipboard";
import { getDefaultAppState } from "../appState";
import * as clipboardModule from "../clipboard";
import { exportCanvas, prepareElementsForExport } from "../data";
import { getDataURL } from "../data/blob";
import { decodeSvgBase64Payload } from "../data/encode";
import { encodePngMetadata } from "../data/image";
import { serializeAsJSON } from "../data/json";
import { CanvasError } from "../errors";
import { t } from "../i18n";
import { Excalidraw } from "../index";
import { encodeSvgBase64Payload, exportScene } from "../scene/export";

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

describe("clipboard export error handling and retry", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      writable: true,
      value: originalClipboard,
    });
  });

  const setupNavigatorClipboard = ({
    write = vi.fn().mockResolvedValue(undefined),
    writeText = vi.fn().mockResolvedValue(undefined),
  }: {
    write?: ReturnType<typeof vi.fn>;
    writeText?: ReturnType<typeof vi.fn>;
  } = {}) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      writable: true,
      value: { write, writeText },
    });
    vi.stubGlobal(
      "ClipboardItem",
      class MockClipboardItem {
        constructor(public items: Record<string, Blob | Promise<Blob>>) {}
      },
    );
    return { write, writeText };
  };

  it("preserves elements and state on ImageExportDialog clipboard failure and allows retry", async () => {
    const writeMock = vi
      .fn()
      .mockRejectedValueOnce(
        new DOMException("Permission denied", "NotAllowedError"),
      )
      .mockResolvedValueOnce(undefined);
    setupNavigatorClipboard({ write: writeMock });

    const rect = API.createElement({
      type: "rectangle",
      width: 100,
      height: 80,
    });
    const text = API.createElement({
      type: "text",
      text: "Keep me",
      width: 60,
      height: 20,
    });
    API.setElements([rect, text]);
    API.setAppState({
      theme: THEME.DARK,
      openDialog: { name: "imageExport" },
    });

    const copyBtn = await screen.findByLabelText(
      t("imageExportDialog.title.copyPngToClipboard"),
    );

    // First attempt fails
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(h.state.errorMessage).toBe(t("alerts.couldNotCopyToClipboard"));
    });

    // Elements and drawing state must remain completely intact
    expect(h.elements).toHaveLength(2);
    expect(h.elements.map((el) => el.id)).toEqual([rect.id, text.id]);
    expect(h.state.theme).toBe(THEME.DARK);
    expect(h.state.openDialog).toEqual({ name: "imageExport" });

    // Inline error feedback is displayed and Copy button is NOT marked as success/disabled
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(t("alerts.couldNotCopyToClipboard"));
    expect(copyBtn).not.toHaveClass("ExcButton--status-success");
    expect(copyBtn).not.toBeDisabled();

    // Dismiss ErrorDialog and retry
    fireEvent.keyDown(
      screen.getByText(t("errorDialog.title")).closest(".Modal")!,
      {
        key: "Escape",
      },
    );
    await waitFor(() => {
      expect(h.state.errorMessage).toBeNull();
    });

    // Retry succeeds
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(copyBtn).toHaveClass("ExcButton--status-success");
    });
    expect(writeMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(h.state.errorMessage).toBeNull();
    expect(h.elements).toHaveLength(2);
    expect(h.elements.map((el) => el.id)).toEqual([rect.id, text.id]);
  });

  it("shows canvas-too-big error when blob creation fails during clipboard export", async () => {
    setupNavigatorClipboard();
    vi.spyOn(clipboardModule, "copyBlobToClipboardAsPng").mockRejectedValueOnce(
      new CanvasError("Error: Canvas too big", "CANVAS_POSSIBLY_TOO_BIG"),
    );

    const rect = API.createElement({
      type: "rectangle",
      width: 50,
      height: 50,
    });
    API.setElements([rect]);
    API.setAppState({ openDialog: { name: "imageExport" } });

    const copyBtn = await screen.findByLabelText(
      t("imageExportDialog.title.copyPngToClipboard"),
    );
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(h.state.errorMessage).toBe(t("canvasError.canvasTooBig"));
    });
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(
        t("canvasError.canvasTooBig"),
      );
    });
    expect(copyBtn).not.toBeDisabled();
    expect(h.elements.map((el) => el.id)).toEqual([rect.id]);
  });

  it("handles actionCopyAsPng failure without resetting scene or state, and succeeds on retry", async () => {
    const writeMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("Clipboard write blocked"))
      .mockRejectedValueOnce(new Error("Clipboard write blocked"))
      .mockResolvedValueOnce(undefined);
    setupNavigatorClipboard({ write: writeMock });

    const rect = API.createElement({
      type: "rectangle",
      width: 100,
      height: 80,
    });
    API.setElements([rect]);
    API.setSelectedElements([rect]);
    API.setAppState({
      theme: THEME.DARK,
      zenModeEnabled: true,
    });

    API.executeAction(actionCopyAsPng);

    await waitFor(() => {
      expect(h.state.errorMessage).toBe(t("alerts.couldNotCopyToClipboard"));
    });
    expect(h.elements.map((el) => el.id)).toEqual([rect.id]);
    expect(h.state.theme).toBe(THEME.DARK);
    expect(h.state.zenModeEnabled).toBe(true);

    // Clear error and retry
    API.setAppState({ errorMessage: null });
    API.executeAction(actionCopyAsPng);

    await waitFor(() => {
      expect(h.state.toast?.message).toBeTruthy();
    });
    expect(h.state.errorMessage).toBeNull();
    expect(h.elements.map((el) => el.id)).toEqual([rect.id]);
    expect(h.state.theme).toBe(THEME.DARK);
    expect(h.state.zenModeEnabled).toBe(true);
  });

  it("handles actionCopyAsSvg failure without resetting appState or elements, and succeeds on retry", async () => {
    const copySpy = vi
      .spyOn(clipboardModule, "copyTextToSystemClipboard")
      .mockRejectedValueOnce(new Error("Clipboard unavailable"))
      .mockResolvedValueOnce(undefined);

    const rect = API.createElement({
      type: "rectangle",
      width: 100,
      height: 80,
    });
    API.setElements([rect]);
    API.setSelectedElements([rect]);
    API.setAppState({
      theme: THEME.DARK,
      zenModeEnabled: true,
      viewModeEnabled: true,
    });

    API.executeAction(actionCopyAsSvg);

    await waitFor(() => {
      expect(h.state.errorMessage).toBe(
        t("errors.copyToSystemClipboardFailed"),
      );
    });
    expect(h.elements.map((el) => el.id)).toEqual([rect.id]);
    expect(h.state.theme).toBe(THEME.DARK);
    expect(h.state.zenModeEnabled).toBe(true);
    expect(h.state.viewModeEnabled).toBe(true);

    // Clear error and retry
    API.setAppState({ errorMessage: null });
    API.executeAction(actionCopyAsSvg);

    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledTimes(2);
      expect(h.state.toast?.message).toBeTruthy();
    });
    expect(h.state.errorMessage).toBeNull();
    expect(h.elements.map((el) => el.id)).toEqual([rect.id]);
    expect(h.state.theme).toBe(THEME.DARK);
    expect(h.state.zenModeEnabled).toBe(true);
    expect(h.state.viewModeEnabled).toBe(true);
  });

  it("handles copyText and actionCopy clipboard failures gracefully and allows retry", async () => {
    const copyTextSpy = vi
      .fn()
      .mockRejectedValueOnce(new Error(""))
      .mockResolvedValueOnce(undefined);
    vi.spyOn(clipboardModule, "copyTextToSystemClipboard").mockImplementation(
      copyTextSpy,
    );

    const copyToClipboardSpy = vi
      .fn()
      .mockRejectedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    vi.spyOn(clipboardModule, "copyToClipboard").mockImplementation(
      copyToClipboardSpy,
    );

    const textEl = API.createElement({
      type: "text",
      text: "Hello Excalidraw",
      width: 120,
      height: 24,
    });
    API.setElements([textEl]);
    API.setSelectedElements([textEl]);

    // copyText failure -> sets meaningful errorMessage, keeps elements intact
    API.executeAction(copyText);
    await waitFor(() => {
      expect(h.state.errorMessage).toBe(
        t("errors.copyToSystemClipboardFailed"),
      );
    });
    expect(h.elements.map((el) => el.id)).toEqual([textEl.id]);

    // copyText retry -> succeeds
    API.setAppState({ errorMessage: null });
    API.executeAction(copyText);
    await waitFor(() => {
      expect(copyTextSpy).toHaveBeenCalledTimes(2);
    });
    expect(h.state.errorMessage).toBeNull();

    // actionCopy failure with undefined rejection -> sets fallback errorMessage
    API.executeAction(actionCopy);
    await waitFor(() => {
      expect(h.state.errorMessage).toBe(
        t("errors.copyToSystemClipboardFailed"),
      );
    });
    expect(h.elements.map((el) => el.id)).toEqual([textEl.id]);

    // actionCopy retry -> succeeds
    API.setAppState({ errorMessage: null });
    API.executeAction(actionCopy);
    await waitFor(() => {
      expect(copyToClipboardSpy).toHaveBeenCalledTimes(2);
    });
    expect(h.state.errorMessage).toBeNull();
    expect(h.elements.map((el) => el.id)).toEqual([textEl.id]);
  });
});
