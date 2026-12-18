// restoreFocusAfterDialog (#7798 follow-up): where keyboard focus goes after
// a dialog closes, on plain DOM fixtures shaped like Modal/Dialog's markup
// (and one real Dialog for autofocus={false}).
import React from "react";

import { Excalidraw } from "../index";
import { render, waitFor } from "../tests/test-utils";

import { Dialog, restoreFocusAfterDialog } from "./Dialog";

/** a portaled modal as Modal + Dialog render it (appended = on top) */
const addModal = ({
  buttons,
  dialog = true,
  portal = true,
}: {
  buttons: string[];
  dialog?: boolean;
  portal?: boolean;
}) => {
  const container = document.createElement("div");
  if (portal) {
    container.className = "excalidraw excalidraw-modal-container";
  }
  const modal = document.createElement("div");
  modal.className = dialog ? "Modal Dialog" : "Modal";
  const content = document.createElement("div");
  content.className = "Modal__content";
  content.tabIndex = 0;
  const island = document.createElement("div");
  island.className = dialog ? "Island" : "not-an-island";
  for (const label of buttons) {
    const button = document.createElement("button");
    button.textContent = label;
    island.appendChild(button);
  }
  content.appendChild(island);
  modal.appendChild(content);
  container.appendChild(modal);
  document.body.appendChild(container);
  const button = (label: string) =>
    Array.from(modal.querySelectorAll("button")).find(
      (b) => b.textContent === label,
    )!;
  return { modal, content, button };
};

const addEditor = () => {
  const editor = document.createElement("div");
  editor.tabIndex = 0;
  document.body.appendChild(editor);
  return editor;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("restoreFocusAfterDialog", () => {
  it("with no other modal open, focuses returnTo (as before)", () => {
    const editor = addEditor();
    const closing = addModal({ buttons: ["Cancel", "Confirm"] });
    closing.button("Confirm").focus();

    restoreFocusAfterDialog({ returnTo: editor, closingModal: closing.modal });
    expect(document.activeElement).toBe(editor);
  });

  it("moves focus into the remaining modal, on the button Dialog autofocuses", () => {
    const editor = addEditor();
    const remaining = addModal({ buttons: ["Cancel", "Confirm"] });
    const closing = addModal({ buttons: ["Cancel", "Confirm"] });

    restoreFocusAfterDialog({ returnTo: editor, closingModal: closing.modal });
    expect(document.activeElement).toBe(remaining.button("Confirm"));
  });

  it("skips a fullscreen dialog's close button, like Dialog's autofocus (phone layout)", () => {
    const editor = addEditor();
    const remaining = addModal({ buttons: ["Close", "Cancel", "Confirm"] });
    const closing = addModal({ buttons: ["Close", "Cancel", "Confirm"] });

    restoreFocusAfterDialog({ returnTo: editor, closingModal: closing.modal });
    expect(document.activeElement).toBe(remaining.button("Cancel"));
  });

  it("picks the top-most (last) remaining modal", () => {
    const editor = addEditor();
    addModal({ buttons: ["Cancel", "Bottom"] });
    const middle = addModal({ buttons: ["Cancel", "Middle"] });
    const closing = addModal({ buttons: ["Cancel", "Confirm"] });

    restoreFocusAfterDialog({ returnTo: editor, closingModal: closing.modal });
    expect(document.activeElement).toBe(middle.button("Middle"));
  });

  it("keeps returnTo when it is inside the remaining modal (a dialog opened from another dialog)", () => {
    const opener = addModal({ buttons: ["Export", "Save"] });
    const closing = addModal({ buttons: ["Close"] });

    // "Export" is not the button the opener would autofocus ("Save" is)
    restoreFocusAfterDialog({
      returnTo: opener.button("Export"),
      closingModal: closing.modal,
    });
    expect(document.activeElement).toBe(opener.button("Export"));
  });

  it("focuses a non-Dialog modal's content", () => {
    const editor = addEditor();
    const remaining = addModal({ buttons: ["A", "B"], dialog: false });
    const closing = addModal({ buttons: ["Cancel", "Confirm"] });

    restoreFocusAfterDialog({ returnTo: editor, closingModal: closing.modal });
    expect(document.activeElement).toBe(remaining.content);
  });

  it("ignores host-page elements that merely use the .Modal class", () => {
    const editor = addEditor();
    addModal({ buttons: ["Host", "Button"], portal: false });
    const closing = addModal({ buttons: ["Cancel", "Confirm"] });

    restoreFocusAfterDialog({ returnTo: editor, closingModal: closing.modal });
    expect(document.activeElement).toBe(editor);
  });

  it("does not throw without returnTo", () => {
    const closing = addModal({ buttons: ["Cancel", "Confirm"] });
    expect(() =>
      restoreFocusAfterDialog({ returnTo: null, closingModal: closing.modal }),
    ).not.toThrow();
  });

  it("respects autofocus={false} on the remaining dialog (focuses its content, not a control)", async () => {
    await render(
      <Excalidraw>
        <Dialog
          title="no autofocus"
          autofocus={false}
          onCloseRequest={() => {}}
        >
          <button>First</button>
          <button>Second</button>
        </Dialog>
      </Excalidraw>,
    );
    const remaining = await waitFor(() => {
      const modal = document.querySelector<HTMLElement>(
        ".excalidraw-modal-container > .Modal",
      );
      expect(modal).not.toBeNull();
      return modal!;
    });
    const editor = addEditor();
    const closing = addModal({ buttons: ["Cancel", "Confirm"] });

    restoreFocusAfterDialog({ returnTo: editor, closingModal: closing.modal });
    expect(document.activeElement).toBe(
      remaining.querySelector(".Modal__content"),
    );
  });
});
