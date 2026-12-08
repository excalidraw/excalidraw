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

    const [editorARoot] = container.querySelectorAll<HTMLDivElement>(
      "[data-excalidraw-id]",
    );

    const editorRoots = container.querySelectorAll<HTMLDivElement>(
      "[data-excalidraw-id]",
    );
    expect(editorRoots).toHaveLength(2);
    expect(editorRoots[0].dataset.excalidrawId).not.toBe(
      editorRoots[1].dataset.excalidrawId,
    );

    let eventPathIds: string[] = [];
    const capturePath = (event: KeyboardEvent) => {
      eventPathIds = event
        .composedPath()
        .filter(
          (target): target is HTMLElement =>
            !!target &&
            typeof target === "object" &&
            "nodeType" in target &&
            target.nodeType === 1 &&
            (target as HTMLElement).hasAttribute("data-excalidraw-id"),
        )
        .map((target) => target.getAttribute("data-excalidraw-id")!);
    };
    document.addEventListener("keydown", capturePath, true);

    fireEvent.keyDown(editorARoot, {
      key: KEYS.DELETE,
      ctrlKey: true,
    });

    document.removeEventListener("keydown", capturePath, true);
    expect(eventPathIds).toContain(editorARoot.dataset.excalidrawId);

    await waitFor(() => {
      expect(document.querySelectorAll(".confirm-dialog")).toHaveLength(1);
    });

    const modalRoot = document.querySelector<HTMLDivElement>(
      ".excalidraw-modal-container",
    )!;
    expect(modalRoot.dataset.excalidrawId).toBe(
      editorARoot.dataset.excalidrawId,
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
