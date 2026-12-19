import React from "react";
import {
  act,
  fireEvent,
  render as renderReact,
  waitFor,
} from "@testing-library/react";
import { vi } from "vitest";

import { COLOR_PALETTE, FONT_FAMILY } from "@excalidraw/common";

import type { FontFamily } from "@excalidraw/common";

import { Excalidraw } from "../index";
import { useColorTopPicksDnD } from "../components/ColorPicker/colorTopPicksDnD";

import type { ExcalidrawImperativeAPI } from "../types";

const mountEditorInOwnDocument = (
  currentItemFontFamily?: FontFamily,
  devicePixelRatio?: number,
) => {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);

  const ownerDocument = iframe.contentDocument!;
  const ownerWindow = iframe.contentWindow! as Window & typeof globalThis;
  const mountNode = ownerDocument.createElement("div");
  ownerDocument.body.append(mountNode);

  const fonts = {
    load: vi.fn().mockResolvedValue([]),
    // pretend nothing is loaded yet, so that the editor actually goes
    // through `fonts.load()` for its scene & current item fonts
    check: vi.fn().mockReturnValue(false),
    has: vi.fn().mockReturnValue(true),
    add: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(ownerDocument, "fonts", { value: fonts });
  Object.defineProperties(ownerWindow, {
    addEventListener: { value: vi.fn() },
    removeEventListener: { value: vi.fn() },
    requestAnimationFrame: {
      value: window.requestAnimationFrame.bind(window),
    },
    ResizeObserver: { value: window.ResizeObserver },
    ...(devicePixelRatio && { devicePixelRatio: { value: devicePixelRatio } }),
  });
  Object.defineProperty(ownerDocument, "defaultView", { value: ownerWindow });
  Object.defineProperty(ownerWindow.HTMLCanvasElement.prototype, "getContext", {
    value: window.HTMLCanvasElement.prototype.getContext,
  });

  let api: ExcalidrawImperativeAPI | null = null;
  const { container, unmount } = renderReact(
    <Excalidraw
      ownerDocument={ownerDocument}
      initialData={{
        appState: currentItemFontFamily ? { currentItemFontFamily } : undefined,
      }}
      onExcalidrawAPI={(nextApi) => {
        api = nextApi;
      }}
    />,
    { container: mountNode, baseElement: ownerDocument.body },
  );

  return {
    fonts,
    container,
    getAPI: () => api,
    cleanup: () => {
      unmount();
      iframe.remove();
    },
  };
};

describe("cross-document rendering", () => {
  it("preserves color picker focus and keyboard shortcuts in its owning document", async () => {
    // Radix needs ResizeObserver, which JSDOM does not provide.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const editor = mountEditorInOwnDocument();
    const ownerDocument = editor.container.ownerDocument;

    try {
      await waitFor(() =>
        expect(editor.getAPI()?.getAppState().isLoading).toBe(false),
      );
      act(() => {
        editor.getAPI()!.setActiveTool({ type: "rectangle" });
        editor.getAPI()!.updateScene({
          appState: { currentItemStrokeColor: COLOR_PALETTE.red[4] },
        });
      });

      const canvas = editor.container.querySelector("canvas.exc-interactive")!;
      fireEvent.keyDown(canvas, { key: "s" });

      await waitFor(() => {
        const picker = ownerDocument.querySelector(".exc-color-picker-content");
        expect(picker).not.toBeNull();
        expect(picker!.contains(ownerDocument.activeElement)).toBe(true);
      });

      // Dispatch where a real key goes, rather than directly to the picker:
      // Radix must not move focus to the outer dialog after the picker focuses.
      fireEvent.keyDown(ownerDocument.activeElement!, { key: "s" });
      expect(editor.getAPI()!.getAppState().currentItemStrokeColor).toBe(
        COLOR_PALETTE.blue[4],
      );
      expect(editor.getAPI()!.getAppState().activeTool.type).toBe("rectangle");
    } finally {
      editor.cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("binds top-picks drag interactions to the source window", () => {
    const iframe = document.createElement("iframe");
    document.body.append(iframe);
    const ownerDocument = iframe.contentDocument!;
    const ownerWindow = iframe.contentWindow!;
    const mountNode = ownerDocument.createElement("div");
    ownerDocument.body.append(mountNode);
    const ownerAddEventListener = vi.fn();
    Object.defineProperties(ownerWindow, {
      addEventListener: { value: ownerAddEventListener },
      removeEventListener: { value: vi.fn() },
    });
    let startPickDrag:
      | ReturnType<typeof useColorTopPicksDnD>["startPickDrag"]
      | null = null;

    const Harness = () => {
      const drag = useColorTopPicksDnD({
        enabled: true,
        picks: ["#000000", "#ffffff"],
        onPicksChange: vi.fn(),
      });
      startPickDrag = drag.startPickDrag;
      return (
        <div ref={drag.setStripEl}>
          <button data-top-pick-index="0" />
          <button data-top-pick-index="1" />
        </div>
      );
    };

    const renderResult = renderReact(<Harness />, {
      container: mountNode,
      baseElement: ownerDocument.body,
    });
    const mainAddEventListener = vi.spyOn(window, "addEventListener");

    try {
      const sourceEl = ownerDocument.querySelector<HTMLElement>(
        "[data-top-pick-index='0']",
      )!;
      act(() =>
        startPickDrag!(
          {
            button: 0,
            pointerId: 1,
            clientX: 0,
            clientY: 0,
            currentTarget: sourceEl,
          } as unknown as React.PointerEvent,
          0,
          "#000000",
        ),
      );

      for (const eventName of [
        "pointermove",
        "pointerup",
        "pointercancel",
        "keydown",
      ]) {
        expect(ownerAddEventListener).toHaveBeenCalledWith(
          eventName,
          expect.any(Function),
          true,
        );
        expect(mainAddEventListener).not.toHaveBeenCalledWith(
          eventName,
          expect.any(Function),
          true,
        );
      }
    } finally {
      renderResult.unmount();
      mainAddEventListener.mockRestore();
      iframe.remove();
    }
  });

  it("scopes listeners, fonts, and portals to ownerDocument", async () => {
    const iframe = document.createElement("iframe");
    document.body.append(iframe);

    const ownerDocument = iframe.contentDocument!;
    const ownerWindow = iframe.contentWindow! as Window & typeof globalThis;
    const mountNode = ownerDocument.createElement("div");
    ownerDocument.body.append(mountNode);

    const fonts = {
      load: vi.fn().mockResolvedValue([]),
      check: vi.fn().mockReturnValue(true),
      has: vi.fn().mockReturnValue(true),
      add: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(ownerDocument, "fonts", { value: fonts });
    const addEventListener = vi.fn();
    Object.defineProperties(ownerWindow, {
      addEventListener: { value: addEventListener },
      removeEventListener: { value: vi.fn() },
      requestAnimationFrame: {
        value: window.requestAnimationFrame.bind(window),
      },
      ResizeObserver: { value: window.ResizeObserver },
    });
    Object.defineProperty(ownerDocument, "defaultView", {
      value: ownerWindow,
    });
    Object.defineProperty(
      ownerWindow.HTMLCanvasElement.prototype,
      "getContext",
      {
        value: window.HTMLCanvasElement.prototype.getContext,
      },
    );
    const addDocumentEventListener = vi.spyOn(
      ownerDocument,
      "addEventListener",
    );
    let unmount: (() => void) | null = null;
    try {
      let api: ExcalidrawImperativeAPI | null = null;
      const renderResult = renderReact(
        <Excalidraw
          ownerDocument={ownerDocument}
          handleKeyboardGlobally={true}
          onExcalidrawAPI={(nextApi) => {
            api = nextApi;
          }}
        />,
        { container: mountNode, baseElement: ownerDocument.body },
      );
      unmount = renderResult.unmount;
      const { container } = renderResult;

      await waitFor(() =>
        expect(
          container.querySelector("canvas.exc-interactive"),
        ).not.toBeNull(),
      );
      expect(api).not.toBeNull();
      await waitFor(() => expect(api!.getAppState().isLoading).toBe(false));
      expect(
        addDocumentEventListener.mock.calls.some(
          ([eventName]) => eventName === "pointermove",
        ),
      ).toBe(true);
      expect(
        addDocumentEventListener.mock.calls.some(
          ([eventName]) => eventName === "keydown",
        ),
      ).toBe(true);
      expect(
        addDocumentEventListener.mock.calls.some(
          ([eventName]) => eventName === "paste",
        ),
      ).toBe(true);
      expect(
        addEventListener.mock.calls.some(
          ([eventName]) => eventName === "message",
        ),
      ).toBe(true);
      const messageHandler = addEventListener.mock.calls.find(
        ([eventName]) => eventName === "message",
      )?.[1] as EventListener | undefined;
      expect(typeof messageHandler).toBe("function");
      expect(() =>
        messageHandler!(
          new ownerWindow.MessageEvent("message", {
            data: JSON.stringify({ method: "paused", value: true }),
            origin: "https://player.vimeo.com",
          }),
        ),
      ).not.toThrow();

      // overridden while the pointer is in the editor, then the host page's
      // own value again
      ownerDocument.documentElement.style.overscrollBehaviorX = "contain";
      const excalidrawContainer = container.querySelector(".excalidraw")!;
      fireEvent.pointerEnter(excalidrawContainer);
      expect(ownerDocument.documentElement.style.overscrollBehaviorX).toBe(
        "none",
      );
      fireEvent.pointerLeave(excalidrawContainer);
      expect(ownerDocument.documentElement.style.overscrollBehaviorX).toBe(
        "contain",
      );

      expect(fonts.addEventListener).toHaveBeenCalledWith(
        "loadingdone",
        expect.any(Function),
        { passive: false },
      );

      excalidrawContainer.classList.add("excalidraw-animations-disabled");
      act(() => {
        api!.updateScene({
          appState: { openDialog: { name: "imageExport" } },
        });
      });

      await waitFor(() =>
        expect(
          ownerDocument.querySelector(".excalidraw-modal-container"),
        ).not.toBeNull(),
      );
      expect(document.querySelector(".excalidraw-modal-container")).toBeNull();
      expect(ownerDocument.querySelector(".exc-modal")).toHaveClass(
        "exc-animations-disabled",
      );
    } finally {
      unmount?.();
      iframe.remove();
    }
  });

  it("loads each editor's current item font through its own ownerDocument.fonts", async () => {
    const defaultFontEditor = mountEditorInOwnDocument();
    const nunitoEditor = mountEditorInOwnDocument(FONT_FAMILY.Nunito);

    try {
      for (const editor of [defaultFontEditor, nunitoEditor]) {
        await waitFor(() =>
          expect(
            editor.container.querySelector("canvas.exc-interactive"),
          ).not.toBeNull(),
        );
        await waitFor(() =>
          expect(editor.getAPI()!.getAppState().isLoading).toBe(false),
        );
      }

      // each editor prewarms its own current item font (the default one
      // included) through its own document's font faces
      await waitFor(() =>
        expect(defaultFontEditor.fonts.load).toHaveBeenCalledWith(
          expect.stringContaining("Excalifont"),
          expect.stringContaining("Excalidr"),
        ),
      );
      await waitFor(() =>
        expect(nunitoEditor.fonts.load).toHaveBeenCalledWith(
          expect.stringContaining("Nunito"),
          expect.stringContaining("Excalidr"),
        ),
      );

      // ...and never through the other document's
      expect(defaultFontEditor.fonts.load).not.toHaveBeenCalledWith(
        expect.stringContaining("Nunito"),
        expect.anything(),
      );
      expect(nunitoEditor.fonts.load).not.toHaveBeenCalledWith(
        expect.stringContaining("Excalifont"),
        expect.anything(),
      );
    } finally {
      nunitoEditor.cleanup();
      defaultFontEditor.cleanup();
    }
  });

  it("defaults the export scale to its own window's pixel ratio", async () => {
    // e.g. a pop-out on a 150% display, opened from a 100% one
    expect(window.devicePixelRatio).toBe(1);
    const editor = mountEditorInOwnDocument(undefined, 1.5);

    try {
      await waitFor(() =>
        expect(editor.getAPI()?.getAppState().isLoading).toBe(false),
      );
      expect(editor.getAPI()!.getAppState().exportScale).toBe(1.5);
    } finally {
      editor.cleanup();
    }
  });
});
