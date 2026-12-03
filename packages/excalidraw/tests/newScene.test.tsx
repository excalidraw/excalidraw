import React from "react";

import { KEYS } from "@excalidraw/common";

import { actionNewScene } from "../actions";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { fireEvent, render, waitFor } from "./test-utils";

describe("actionNewScene", () => {
  it("should reset empty canvas immediately without prompting confirmation", async () => {
    await render(<Excalidraw handleKeyboardGlobally />);

    expect(window.h.elements.length).toBe(0);

    window.h.app.actionManager.executeAction(actionNewScene);

    const confirmDialog = document.querySelector(".OverwriteConfirm");
    expect(confirmDialog).toBe(null);
    expect(window.h.elements.length).toBe(0);
    expect(window.h.state.fileHandle).toBe(null);
    expect(window.h.state.name).toMatch(/^Untitled-/);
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

    await waitFor(() => {
      expect(document.querySelector(".OverwriteConfirm")).not.toBe(null);
    });
  });

  it("should preserve canvas elements when confirmation dialog is cancelled", async () => {
    await render(
      <Excalidraw
        initialData={{ elements: [API.createElement({ type: "rectangle" })] }}
        handleKeyboardGlobally
      />,
    );

    window.h.app.actionManager.executeAction(actionNewScene);

    await waitFor(() => {
      expect(document.querySelector(".OverwriteConfirm")).not.toBe(null);
    });

    const modalBg = document.querySelector(".Modal__background") as HTMLElement;
    if (modalBg) {
      fireEvent.click(modalBg);
    }

    await waitFor(() => {
      expect(document.querySelector(".OverwriteConfirm")).toBe(null);
    });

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

    await waitFor(() => {
      expect(document.querySelector(".OverwriteConfirm")).not.toBe(null);
    });

    const confirmButton = document.querySelector(
      ".OverwriteConfirm button",
    ) as HTMLElement;
    expect(confirmButton).not.toBe(null);
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(window.h.elements.filter((el) => !el.isDeleted).length).toBe(0);
      expect(window.h.state.fileHandle).toBe(null);
      expect(window.h.state.name).not.toBe("test-diagram");
      expect(window.h.state.name).toMatch(/^Untitled-/);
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

    await waitFor(() => {
      expect(document.querySelector(".OverwriteConfirm")).not.toBe(null);
    });

    const confirmButton = document.querySelector(
      ".OverwriteConfirm button",
    ) as HTMLElement;
    expect(confirmButton).not.toBe(null);
    fireEvent.click(confirmButton);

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

    fireEvent.keyDown(document, {
      key: "n",
      code: "KeyN",
      ctrlKey: true,
      altKey: true,
    });

    await waitFor(() => {
      expect(document.querySelector(".OverwriteConfirm")).not.toBe(null);
    });
  });
});
