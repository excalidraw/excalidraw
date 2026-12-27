import React from "react";

import { Excalidraw } from "../index";

import { Pointer } from "./helpers/ui";
import { fireEvent, render } from "./test-utils";

const { h } = window;

describe("embedded editor focus on canvas pointer interaction", () => {
  let input: HTMLInputElement | null = null;

  const renderEmbedded = async () => {
    const { container } = await render(
      <Excalidraw handleKeyboardGlobally={false} autoFocus={false} />,
    );
    const doc = container.ownerDocument;
    input = doc.createElement("input");
    doc.body.appendChild(input);
    input.focus();
    expect(doc.activeElement).toBe(input);
    return {
      doc,
      input,
      editor: container.querySelector(".excalidraw-container") as HTMLElement,
    };
  };

  afterEach(() => {
    input?.remove();
    input = null;
  });

  it.each(["touch", "pen", "mouse"] as const)(
    "%s drag on canvas focuses the editor so shortcuts work",
    async (pointerType) => {
      const { doc, input, editor } = await renderEmbedded();
      const pointer = new Pointer(pointerType);
      pointer.down(10, 10);
      pointer.move(30, 30);
      pointer.up();

      expect(doc.activeElement).not.toBe(input);
      expect(editor.contains(doc.activeElement)).toBe(true);

      fireEvent.keyDown(doc.activeElement!, { key: "r" });
      expect(h.state.activeTool.type).toBe("rectangle");
    },
  );

  it("focuses the editor without scrolling the page", async () => {
    const { editor } = await renderEmbedded();
    const focusSpy = vi.spyOn(editor, "focus");
    const pointer = new Pointer("touch");
    pointer.down(10, 10);
    pointer.up();

    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    focusSpy.mockRestore();
  });

  it("does not steal host focus on mount", async () => {
    const { doc, input } = await renderEmbedded();
    expect(doc.activeElement).toBe(input);
  });
});
