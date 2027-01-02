import React from "react";

import { vi } from "vitest";

import { KEYS } from "@excalidraw/common";

import { Excalidraw, MainMenu } from "../index";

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

  it("marks a menu used by keyboard, for its focus ring", async () => {
    const trigger = screen.getByRole("button", { name: "Menu" });
    act(() => trigger.focus());
    keyDown(trigger, KEYS.ENTER);

    const menu = await screen.findByTestId("dropdown-menu");
    expect(menu.hasAttribute("data-keyboard")).toBe(true);

    fireEvent.pointerMove(menu);
    expect(menu.hasAttribute("data-keyboard")).toBe(false);
  });

  it("moves between the buttons of a row with the arrows", () => {
    selectRectangle();
    const duplicate = getDuplicateButton();
    const remove = screen.getByRole("button", { name: "Delete" });
    expect([duplicate.tabIndex, remove.tabIndex]).toEqual([0, -1]);

    act(() => duplicate.focus());
    keyDown(duplicate, KEYS.ARROW_RIGHT);

    expect(document.activeElement).toBe(remove);
    expect([duplicate.tabIndex, remove.tabIndex]).toEqual([-1, 0]);
    expect(h.elements[0].x).toBe(0);
  });

  it("exposes each row as a toolbar named like its fieldset", () => {
    selectRectangle();

    for (const name of ["Stroke width", "Sloppiness", "Layers", "Actions"]) {
      expect(screen.getByRole("toolbar", { name })).toBeTruthy();
    }
  });

  it("moves through radios clicked with a pointer without checking them", () => {
    selectRectangle();
    const toolbar = screen.getByRole("toolbar", { name: "Stroke width" });
    const radios = Array.from(
      toolbar.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    const index = radios.findIndex((radio) => radio.checked);
    const { strokeWidth } = h.elements[0];

    fireEvent.pointerDown(radios[index]);
    act(() => radios[index].focus());
    // false: the browser mustn't check the next radio either
    expect(keyDown(radios[index], KEYS.ARROW_RIGHT)).toBe(false);

    expect(document.activeElement).toBe(radios[index + 1]);
    expect(h.elements[0]).toMatchObject({ strokeWidth, x: 0 });
  });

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

describe("keyboard access in the main menu", () => {
  it("moves through all rows with the arrows, without activating", async () => {
    const onThemeChange = vi.fn();
    await render(
      <Excalidraw handleKeyboardGlobally={true} onThemeChange={onThemeChange}>
        <MainMenu>
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ToggleTheme allowSystemTheme theme="light" />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
      </Excalidraw>,
    );
    const trigger = screen.getByRole("button", { name: "Menu" });
    act(() => trigger.focus());
    keyDown(trigger, KEYS.ENTER);
    const menu = await screen.findByTestId("dropdown-menu");
    await waitFor(() =>
      expect(menu.contains(document.activeElement)).toBe(true),
    );
    const press = (key: string) => keyDown(document.activeElement!, key);
    const [light, dark] = Array.from(
      menu.querySelectorAll<HTMLInputElement>('input[name="theme"]'),
    );

    press(KEYS.ARROW_DOWN);
    expect(document.activeElement).toBe(light);
    press(KEYS.ARROW_RIGHT);
    expect(document.activeElement).toBe(dark);
    expect(onThemeChange).not.toHaveBeenCalled();

    press(KEYS.ENTER);
    expect(onThemeChange).toHaveBeenCalledWith("dark");

    press(KEYS.ARROW_DOWN);
    expect(document.activeElement!.matches(".color-picker__button")).toBe(true);
  });
});
