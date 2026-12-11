// ErrorDialog's focus on close (#7798 follow-up): it must not pull focus back
// to its editor when Dialog has just moved focus into another open modal
// (e.g. another editor's confirm dialog), and must still refocus its editor
// when it was the only modal.
import React from "react";

import { Excalidraw } from "../index";
import { act, fireEvent, render, waitFor } from "../tests/test-utils";

import { Dialog } from "./Dialog";

import type { ExcalidrawImperativeAPI } from "../types";

const getModals = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>(
      ".excalidraw-modal-container > .Modal",
    ),
  );

/** opens the editor's ErrorDialog the way the app does (appState.errorMessage) */
const renderEditorAndShowError = async (otherDialog: boolean) => {
  let api: ExcalidrawImperativeAPI | null = null;
  const { container } = await render(
    <Excalidraw onExcalidrawAPI={(value) => (api = value)}>
      {otherDialog && (
        <Dialog title="other dialog" onCloseRequest={() => {}}>
          <button>Cancel</button>
          <button>Confirm</button>
        </Dialog>
      )}
    </Excalidraw>,
  );
  await waitFor(() => expect(api).not.toBeNull());
  act(() => {
    api!.updateScene({ appState: { errorMessage: "boom" } });
  });
  const modals = await waitFor(() => {
    const modals = getModals();
    expect(modals).toHaveLength(otherDialog ? 2 : 1);
    return modals;
  });
  const errorModal = modals[modals.length - 1];
  expect(errorModal.textContent).toContain("boom");
  return {
    editorContainer: container.querySelector<HTMLElement>(
      ".excalidraw-container",
    )!,
    other: otherDialog ? modals[0] : null,
    errorModal,
  };
};

// Escape, as a keyboard user closes it (the close button exists only in the
// fullscreen layout)
const closeErrorDialog = (errorModal: HTMLElement) => {
  fireEvent.keyDown(errorModal, { key: "Escape" });
};

describe("ErrorDialog focus on close", () => {
  it("leaves focus in another open modal instead of refocusing its editor", async () => {
    const { editorContainer, other, errorModal } =
      await renderEditorAndShowError(true);

    closeErrorDialog(errorModal);

    await waitFor(() => expect(getModals()).toEqual([other]));
    // inside the remaining dialog, not on the editor behind it
    expect(document.activeElement).not.toBe(editorContainer);
    expect(document.activeElement?.closest(".Modal")).toBe(other);
  });

  it("with no other modal open, refocuses its editor (as before)", async () => {
    const { editorContainer, errorModal } = await renderEditorAndShowError(
      false,
    );

    closeErrorDialog(errorModal);

    await waitFor(() => expect(getModals()).toHaveLength(0));
    expect(document.activeElement).toBe(editorContainer);
  });
});
