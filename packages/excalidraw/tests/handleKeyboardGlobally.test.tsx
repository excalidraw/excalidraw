import React from "react";
import { vi } from "vitest";

import { KEYS } from "@excalidraw/common";

import { editorJotaiStore } from "../editor-jotai";
import { activeConfirmDialogAtom } from "../components/ActiveConfirmDialog";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { fireEvent, render, unmountComponent, waitFor } from "./test-utils";

import type { ExcalidrawImperativeAPI } from "../types";

vi.mock("@excalidraw/common", async (importOriginal) => {
  const module = await importOriginal<typeof import("@excalidraw/common")>();

  return {
    __esmodule: true,
    ...module,
    isDarwin: false,
    KEYS: {
      ...module.KEYS,
      CTRL_OR_CMD: "ctrlKey",
    },
  };
});

const renderTwoEditors = async () => {
  let apiA: ExcalidrawImperativeAPI | null = null;
  let apiB: ExcalidrawImperativeAPI | null = null;

  const renderResult = await render(
    <>
      <Excalidraw
        handleKeyboardGlobally
        initialData={{
          elements: [API.createElement({ type: "rectangle", id: "A" })],
        }}
        onExcalidrawAPI={(api) => {
          apiA = api;
        }}
      />
      <Excalidraw
        handleKeyboardGlobally
        initialData={{
          elements: [API.createElement({ type: "rectangle", id: "B" })],
        }}
        onExcalidrawAPI={(api) => {
          apiB = api;
        }}
      />
    </>,
  );

  await waitFor(() => {
    expect(apiA?.getAppState().isLoading).toBe(false);
    expect(apiB?.getAppState().isLoading).toBe(false);
    expect(apiA?.getSceneElements()).toHaveLength(1);
    expect(apiB?.getSceneElements()).toHaveLength(1);
  });

  return {
    ...renderResult,
    get apiA() {
      return apiA!;
    },
    get apiB() {
      return apiB!;
    },
  };
};

describe("handleKeyboardGlobally with multiple editors", () => {
  beforeEach(() => {
    unmountComponent();
    // the clear-canvas confirmation dialog state is shared across editors
    // on one page (#7798) — reset it so tests don't leak dialogs into each
    // other. This is unrelated to the keydown routing fixed here.
    editorJotaiStore.set(activeConfirmDialogAtom, null);
  });

  afterEach(() => {
    unmountComponent();
    editorJotaiStore.set(activeConfirmDialogAtom, null);
  });

  it("a shortcut pressed in one editor does not run in another editor", async () => {
    const { apiA, apiB, container } = await renderTwoEditors();

    // select-all from inside editor A: only A selects its element
    const canvasA = container.querySelectorAll("canvas.interactive")[0];
    fireEvent.keyDown(canvasA, { key: "a", ctrlKey: true });

    await waitFor(() => {
      expect(apiA.getAppState().selectedElementIds).toEqual({ A: true });
      expect(apiB.getAppState().selectedElementIds).toEqual({});
    });
  });

  it("a shortcut pressed inside one editor's dialog stays in that editor", async () => {
    const { apiA, apiB, container } = await renderTwoEditors();

    // open the clear-canvas dialog from editor A (its content is rendered
    // in a portal outside the editor's container)
    const canvasA = container.querySelectorAll("canvas.interactive")[0];
    fireEvent.keyDown(canvasA, { key: KEYS.DELETE, ctrlKey: true });

    await waitFor(() => {
      expect(
        document.querySelectorAll(".clear-canvas__content").length,
      ).toBeGreaterThan(0);
    });

    // select-all from inside A's dialog: only A selects its element
    const dialogContent = document.querySelector(".clear-canvas__content")!;
    fireEvent.keyDown(dialogContent, { key: "a", ctrlKey: true });

    await waitFor(() => {
      expect(apiA.getAppState().selectedElementIds).toEqual({ A: true });
      expect(apiB.getAppState().selectedElementIds).toEqual({});
    });
  });

  it("a shortcut pressed outside every editor still reaches the editors", async () => {
    const { apiA, apiB } = await renderTwoEditors();

    // with no editor focused, both editors still respond (unchanged
    // behaviour — the open question in #12908 is left as-is)
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true });

    await waitFor(() => {
      expect(apiA.getAppState().selectedElementIds).toEqual({ A: true });
      expect(apiB.getAppState().selectedElementIds).toEqual({ B: true });
    });
  });
});
