import React from "react";
import { fireEvent, screen } from "@testing-library/react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { render } from "./test-utils";

const { h } = window;

const selectRectangle = () => {
  const rectangle = API.createElement({ type: "rectangle" });
  API.setElements([rectangle]);
  API.setSelectedElements([rectangle]);
};

const getContainer = () =>
  document.querySelector<HTMLElement>(".excalidraw-container")!;

// fireEvent returns false when a listener called preventDefault()
const pressOn = (target: HTMLElement, key: string) => {
  const notPrevented = fireEvent.keyDown(target, { key });
  fireEvent.keyUp(target, { key });
  return notPrevented;
};

describe("Enter/Space on a focused button (#12963)", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    selectRectangle();
  });

  it("Enter on a properties-panel button doesn't start text editing", () => {
    const button = screen.getByRole("button", { name: "Duplicate" });
    button.focus();

    expect(pressOn(button, KEYS.ENTER)).toBe(true);
    expect(h.state.editingTextElement).toBe(null);
  });

  it("Space on a properties-panel button doesn't start panning", () => {
    const button = screen.getByRole("button", { name: "Duplicate" });
    button.focus();

    expect(fireEvent.keyDown(button, { key: KEYS.SPACE })).toBe(true);
    expect(h.app.pan.isSpaceHeld()).toBe(false);
    fireEvent.keyUp(button, { key: KEYS.SPACE });
  });

  it("Enter on the canvas still edits the selected shape's text", () => {
    const container = getContainer();
    container.focus();

    pressOn(container, KEYS.ENTER);
    expect(h.state.editingTextElement).not.toBe(null);
  });

  it("Space on the canvas still starts panning", () => {
    const container = getContainer();
    container.focus();

    expect(fireEvent.keyDown(container, { key: KEYS.SPACE })).toBe(false);
    expect(h.app.pan.isSpaceHeld()).toBe(true);
    fireEvent.keyUp(container, { key: KEYS.SPACE });
  });
});
