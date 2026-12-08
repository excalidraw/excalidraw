import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import type { ExcalidrawImperativeAPI } from "../types";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { fireEvent, render, waitFor } from "./test-utils";

describe("shortcuts", () => {
  it("Clear canvas shortcut should display confirm dialog", async () => {
    await render(
      <Excalidraw
        initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
        handleKeyboardGlobally
      />,
    );

    expect(window.h.elements.length).toBe(1);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.DELETE);
    });
    const confirmDialog = document.querySelector(".confirm-dialog")!;
    expect(confirmDialog).not.toBe(null);

    fireEvent.click(confirmDialog.querySelector('[aria-label="Confirm"]')!);

    await waitFor(() => {
      expect(window.h.elements[0].isDeleted).toBe(true);
    });
  });

  it("only handles global shortcuts from its own editor, including portals", async () => {
    let editorA: ExcalidrawImperativeAPI | null = null;
    let editorB: ExcalidrawImperativeAPI | null = null;

    const { container } = await render(
      <>
        <Excalidraw
          initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
          handleKeyboardGlobally
          onInitialize={(api) => {
            editorA = api;
          }}
        />
        <Excalidraw
          initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
          handleKeyboardGlobally
          onInitialize={(api) => {
            editorB = api;
          }}
        />
      </>,
    );

    await waitFor(() => {
      expect(editorA).not.toBeNull();
      expect(editorB).not.toBeNull();
    });

    const [editorAContainer] = container.querySelectorAll<HTMLDivElement>(
      ".excalidraw-container",
    );
    const editorARoot = editorAContainer.querySelector(
      "[data-excalidraw-id]",
    )!;

    fireEvent.keyDown(editorARoot, {
      key: KEYS.DELETE,
      ctrlKey: true,
    });

    await waitFor(() => {
      expect(document.querySelectorAll(".confirm-dialog")).toHaveLength(1);
    });

    const modalRoot = document.querySelector<HTMLDivElement>(
      ".excalidraw-modal-container",
    )!;
    expect(modalRoot.dataset.excalidrawId).toBe(
      editorAContainer.dataset.excalidrawId,
    );

    // A portal belongs to its editor even though it is mounted under body.
    const modalContent = modalRoot.querySelector<HTMLDivElement>(
      ".Modal__content",
    )!;
    fireEvent.keyDown(modalContent, { key: "r" });

    await waitFor(() => {
      expect(editorA!.getAppState().activeTool.type).toBe("rectangle");
    });
    expect(editorB!.getAppState().activeTool.type).not.toBe("rectangle");

    fireEvent.click(modalRoot.querySelector('[aria-label="Confirm"]')!);

    await waitFor(() => {
      expect(editorA!.getSceneElements()).toHaveLength(0);
    });
    expect(editorB!.getSceneElements()).toHaveLength(1);
  });
});
