import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { fireEvent, render, waitFor } from "./test-utils";
import { actionNewScene } from "../actions";

describe("actionNewScene", () => {
  it("should reset empty canvas immediately without prompting confirmation", async () => {
    await render(<Excalidraw handleKeyboardGlobally />);

    expect(window.h.elements.length).toBe(0);

    window.h.app.actionManager.executeAction(actionNewScene);

    const confirmDialog = document.querySelector(".confirm-dialog");
    expect(confirmDialog).toBe(null);
    expect(window.h.elements.length).toBe(0);
    expect(window.h.state.fileHandle).toBe(null);
    expect(window.h.state.name).toBe(null);
  });

  it("should display confirm dialog when active elements exist on canvas", async () => {
    await render(
      <Excalidraw
        initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
        handleKeyboardGlobally
      />,
    );

    expect(window.h.elements.length).toBe(1);

    window.h.app.actionManager.executeAction(actionNewScene);

    const confirmDialog = document.querySelector(".confirm-dialog");
    expect(confirmDialog).not.toBe(null);
  });

  it("should preserve canvas elements when confirmation dialog is cancelled", async () => {
    await render(
      <Excalidraw
        initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
        handleKeyboardGlobally
      />,
    );

    window.h.app.actionManager.executeAction(actionNewScene);

    const confirmDialog = document.querySelector(".confirm-dialog")!;
    expect(confirmDialog).not.toBe(null);

    const cancelButton =
      confirmDialog.querySelector('[aria-label="Cancel"]') ||
      confirmDialog.querySelector(".Dialog__close") ||
      confirmDialog.querySelector(".close");
    if (cancelButton) {
      fireEvent.click(cancelButton);
    }

    expect(window.h.elements.filter((el) => !el.isDeleted).length).toBe(1);
  });

  it("should wipe elements, disassociate fileHandle and clear name when confirmed", async () => {
    await render(
      <Excalidraw
        initialData={{
          elements: [API.createElement({ type: "rectangle" })],
          appState: { fileHandle: {} as any, name: "test-diagram" },
        }}
        handleKeyboardGlobally
      />,
    );

    expect(window.h.elements.length).toBe(1);

    window.h.app.actionManager.executeAction(actionNewScene);

    const confirmDialog = document.querySelector(".confirm-dialog")!;
    expect(confirmDialog).not.toBe(null);

    const confirmButton =
      confirmDialog.querySelector('[aria-label="Confirm"]') ||
      confirmDialog.querySelector(".confirm-dialog-confirm");
    if (confirmButton) {
      fireEvent.click(confirmButton);
    }

    await waitFor(() => {
      expect(window.h.elements.filter((el) => !el.isDeleted).length).toBe(0);
      expect(window.h.state.fileHandle).toBe(null);
      expect(window.h.state.name).toBe(null);
    });
  });

  it("should purge undo history so Ctrl+Z does not restore discarded drawings", async () => {
    await render(
      <Excalidraw
        initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
        handleKeyboardGlobally
      />,
    );

    window.h.app.actionManager.executeAction(actionNewScene);

    const confirmDialog = document.querySelector(".confirm-dialog")!;
    if (confirmDialog) {
      const confirmButton =
        confirmDialog.querySelector('[aria-label="Confirm"]') ||
        confirmDialog.querySelector(".confirm-dialog-confirm");
      if (confirmButton) {
        fireEvent.click(confirmButton);
      }
    }

    await waitFor(() => {
      expect(window.h.elements.filter((el) => !el.isDeleted).length).toBe(0);
    });

    // Try to undo
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.Z);
    });

    // Canvas should remain empty
    expect(window.h.elements.filter((el) => !el.isDeleted).length).toBe(0);
  });

  it("should trigger confirmation via Ctrl+Alt+N shortcut", async () => {
    await render(
      <Excalidraw
        initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
        handleKeyboardGlobally
      />,
    );

    Keyboard.withModifierKeys({ ctrl: true, alt: true }, () => {
      Keyboard.keyDown(KEYS.N);
    });

    const confirmDialog = document.querySelector(".confirm-dialog");
    expect(confirmDialog).not.toBe(null);
  });
});
