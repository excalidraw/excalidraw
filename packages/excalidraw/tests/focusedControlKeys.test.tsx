import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { fireEvent, render } from "./test-utils";

const { h } = window;

describe("keys pressed on a focused button", () => {
  let button: HTMLElement;

  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally />);
    const rectangle = API.createElement({ type: "rectangle" });
    API.setElements([rectangle]);
    API.setSelectedElements([rectangle]);
    button = document.querySelector('button[aria-label="Duplicate"]')!;
    fireEvent.keyDown(document.body, { key: KEYS.TAB });
  });

  it.each([KEYS.ENTER, KEYS.SPACE, KEYS.DELETE, KEYS.BACKSPACE])(
    "%j doesn't act on the canvas after Tab",
    (key) => {
      // fireEvent returns false if preventDefault() was called
      expect(fireEvent.keyDown(button, { key })).toBe(true);
      expect(h.state.editingTextElement).toBe(null);
      expect(h.elements[0].isDeleted).toBe(false);
    },
  );

  it("Space and Delete still act on the canvas after a click", () => {
    fireEvent.pointerDown(button);
    expect(fireEvent.keyDown(button, { key: KEYS.SPACE })).toBe(false);
    fireEvent.keyDown(button, { key: KEYS.DELETE });
    expect(h.elements[0].isDeleted).toBe(true);
  });
});
