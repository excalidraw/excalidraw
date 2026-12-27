import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";
import { Modal } from "../components/Modal";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, fireEvent, render, togglePopover, waitFor } from "./test-utils";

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

  it("Esc closes HelpDialog when opened while ColorPicker is open (#6189)", async () => {
    await render(
      <Excalidraw
        initialData={{
          elements: [API.createElement({ type: "rectangle", id: "r1" })],
          appState: { selectedElementIds: { r1: true } },
        }}
        handleKeyboardGlobally
      />,
    );

    togglePopover("Background");
    expect(window.h.state.openPopup).toBe("elementBackground");

    const picker = document.querySelector(
      ".color-picker-content",
    ) as HTMLElement;
    expect(picker).not.toBeNull();

    fireEvent.keyDown(picker, { key: KEYS.QUESTION_MARK });

    await waitFor(() => {
      expect(window.h.state.openDialog?.name).toBe("help");
    });
    expect(window.h.state.openPopup).toBeNull();

    // Allow Dialog's autofocus timeout to run
    await new Promise((resolve) => setTimeout(resolve, 20));

    const active = document.activeElement || document;
    fireEvent.keyDown(active, { key: KEYS.ESCAPE });

    await waitFor(() => {
      expect(window.h.state.openDialog).toBeNull();
    });
    expect(window.h.state.selectedElementIds).toEqual({ r1: true });
  });

  it("Esc closes HelpDialog even when focus is outside Modal without deselecting elements", async () => {
    await render(
      <Excalidraw
        initialData={{
          elements: [API.createElement({ type: "rectangle", id: "r1" })],
          appState: { selectedElementIds: { r1: true } },
        }}
        handleKeyboardGlobally
      />,
    );

    act(() => {
      window.h.app.setState({ openDialog: { name: "help" } });
    });

    await waitFor(() => {
      expect(document.querySelector(".Modal.HelpDialog")).not.toBeNull();
    });

    const container = document.querySelector(".excalidraw") as HTMLElement;
    container.focus();
    expect(document.activeElement).toBe(container);

    fireEvent.keyDown(container, { key: KEYS.ESCAPE });

    await waitFor(() => {
      expect(window.h.state.openDialog).toBeNull();
    });
    expect(window.h.state.selectedElementIds).toEqual({ r1: true });
  });

  it("Modal Esc only closes the topmost modal and respects inner stopPropagation", async () => {
    const onCloseFirst = vi.fn();
    const onCloseSecond = vi.fn();

    await render(
      <Excalidraw>
        <Modal labelledBy="first" onCloseRequest={onCloseFirst}>
          <div>first</div>
        </Modal>
        <Modal labelledBy="second" onCloseRequest={onCloseSecond}>
          <input
            data-testid="inner-input"
            onKeyDown={(e) => {
              if (e.key === KEYS.ESCAPE) {
                e.stopPropagation();
              }
            }}
          />
        </Modal>
      </Excalidraw>,
    );

    await waitFor(() => {
      expect(
        document.querySelectorAll(".excalidraw-modal-container .Modal"),
      ).toHaveLength(2);
    });

    // Inner child stopping propagation prevents closing even the topmost modal
    const input = document.querySelector(
      '[data-testid="inner-input"]',
    ) as HTMLInputElement;
    fireEvent.keyDown(input, { key: KEYS.ESCAPE });
    expect(onCloseSecond).not.toHaveBeenCalled();
    expect(onCloseFirst).not.toHaveBeenCalled();

    // Escape outside modals only closes the topmost modal
    fireEvent.keyDown(document.body, { key: KEYS.ESCAPE });
    expect(onCloseSecond).toHaveBeenCalledTimes(1);
    expect(onCloseFirst).not.toHaveBeenCalled();
  });
});
