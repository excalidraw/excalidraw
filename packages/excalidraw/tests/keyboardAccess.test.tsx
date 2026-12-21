import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, render, screen, waitFor } from "./test-utils";

const { h } = window;

const getContainer = () =>
  document.querySelector<HTMLElement>(".excalidraw-container")!;

// fireEvent returns false when a listener called preventDefault()
const keyDown = (target: Element, key: string) =>
  fireEvent.keyDown(target, { key });

describe("keyboard access", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  const selectRectangle = () => {
    const rectangle = API.createElement({ type: "rectangle" });
    API.setElements([rectangle]);
    API.setSelectedElements([rectangle]);
  };

  const getDuplicateButton = () =>
    screen.getByRole("button", { name: "Duplicate" });

  it("leaves Tab alone unless the selection can change type", () => {
    act(() => getContainer().focus());
    expect(keyDown(getContainer(), KEYS.TAB)).toBe(true);

    selectRectangle();
    expect(keyDown(getContainer(), KEYS.TAB)).toBe(false);
  });

  it("leaves Enter and Space to a focused button", () => {
    selectRectangle();
    const button = getDuplicateButton();
    act(() => button.focus());

    expect(keyDown(button, KEYS.ENTER)).toBe(true);
    expect(keyDown(button, KEYS.SPACE)).toBe(true);
    expect(h.state.editingTextElement).toBe(null);
    expect(h.app.pan.isSpaceHeld()).toBe(false);
  });

  it("doesn't edit the drawing from a focused button", () => {
    selectRectangle();
    const button = getDuplicateButton();
    act(() => button.focus());

    for (const key of [KEYS.DELETE, KEYS.BACKSPACE, KEYS.ARROW_RIGHT]) {
      keyDown(button, key);
    }

    expect(h.elements[0]).toMatchObject({ isDeleted: false, x: 0 });
  });

  it("leaves letters, digits and ? to the canvas from a focused button", () => {
    const button = screen.getByRole("button", { name: "Menu" });
    act(() => button.focus());

    keyDown(button, KEYS.R);
    expect(h.state.activeTool.type).toBe("rectangle");
    act(() => button.focus());
    keyDown(button, "1");
    expect(h.state.activeTool.type).toBe("selection");
    act(() => button.focus());
    keyDown(button, KEYS.QUESTION_MARK);
    expect(h.state.openDialog).toEqual({ name: "help" });
  });

  it("moves focus to the editor when a tool is chosen by key", () => {
    const button = screen.getByRole("button", { name: "Menu" });
    act(() => button.focus());
    keyDown(button, KEYS.R);
    expect(document.activeElement).toBe(getContainer());

    // but not from outside the editor
    const hostButton = document.createElement("button");
    document.body.append(hostButton);
    act(() => hostButton.focus());
    keyDown(hostButton, KEYS.O);
    expect(h.state.activeTool.type).toBe("ellipse");
    expect(document.activeElement).toBe(hostButton);
    hostButton.remove();
  });

  it("keeps canvas keys after a button was clicked with a pointer", () => {
    selectRectangle();
    const button = getDuplicateButton();
    fireEvent.pointerDown(button);
    act(() => button.focus());

    expect(keyDown(button, KEYS.SPACE)).toBe(false);
    expect(h.app.pan.isSpaceHeld()).toBe(true);
    fireEvent.keyUp(button, { key: KEYS.SPACE });
  });

  it.each([KEYS.ENTER, KEYS.SPACE, KEYS.ARROW_DOWN])(
    "opens the main menu with %j and returns focus on Escape",
    async (key) => {
      const trigger = screen.getByRole("button", { name: "Menu" });
      act(() => trigger.focus());

      keyDown(trigger, key);
      expect(h.state.openMenu).toBe("canvas");

      await waitFor(() =>
        expect(document.activeElement).not.toBe(document.body),
      );
      keyDown(document.activeElement!, KEYS.ESCAPE);

      await waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(h.state.openMenu).toBe(null);
    },
  );

  it("names dialogs by their title", async () => {
    API.setAppState({ openDialog: { name: "help" } });

    expect(await screen.findByRole("dialog", { name: "Help" })).not.toBe(null);
  });

  it("names the editor", () => {
    expect(screen.getByRole("group", { name: "Excalidraw editor" })).toBe(
      getContainer(),
    );
  });

  it("doesn't mark closed pickers as dialogs", () => {
    selectRectangle();

    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
  });
});
