import React from "react";

import {
  CANVAS_SEARCH_TAB,
  CLASSES,
  DEFAULT_SIDEBAR,
  KEYS,
} from "@excalidraw/common";

import type {
  ExcalidrawFrameLikeElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { updateTextEditor } from "./queries/dom";
import { act, fireEvent, render, waitFor } from "./test-utils";

const { h } = window;

const querySearchInput = async () => {
  const input =
    h.app.excalidrawContainerValue.container?.querySelector<HTMLInputElement>(
      `.${CLASSES.SEARCH_MENU_INPUT_WRAPPER} input`,
    )!;
  await waitFor(() => expect(input).not.toBeNull());
  return input;
};

describe("search", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally />);
    API.setAppState({
      openSidebar: null,
    });
  });

  it("should refocus search input with cmd+f when search sidebar is still open", async () => {
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });

    const searchInput =
      h.app.excalidrawContainerValue.container?.querySelector<HTMLInputElement>(
        `.${CLASSES.SEARCH_MENU_INPUT_WRAPPER} input`,
      );

    act(() => {
      searchInput?.blur();
    });

    expect(h.app.state.openSidebar).not.toBeNull();
    expect(searchInput?.matches(":focus")).toBe(false);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(searchInput?.matches(":focus")).toBe(true);
  });

  it("should match text and cycle through matches on Enter", async () => {
    const scrollIntoViewMock = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    API.setElements([
      API.createElement({ type: "text", text: "test one" }),
      API.createElement({ type: "text", text: "test two" }),
    ]);

    expect(h.app.state.openSidebar).toBeNull();

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(h.app.state.openSidebar).not.toBeNull();
    expect(h.app.state.openSidebar?.name).toBe(DEFAULT_SIDEBAR.name);
    expect(h.app.state.openSidebar?.tab).toBe(CANVAS_SEARCH_TAB);

    const searchInput = await querySearchInput();

    expect(searchInput.matches(":focus")).toBe(true);

    updateTextEditor(searchInput, "test");

    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(2);
      expect(h.app.state.searchMatches?.matches[0].focus).toBe(true);
    });

    Keyboard.keyPress(KEYS.ENTER, searchInput);
    expect(h.app.state.searchMatches?.matches[0].focus).toBe(false);
    expect(h.app.state.searchMatches?.matches[1].focus).toBe(true);

    Keyboard.keyPress(KEYS.ENTER, searchInput);
    expect(h.app.state.searchMatches?.matches[0].focus).toBe(true);
    expect(h.app.state.searchMatches?.matches[1].focus).toBe(false);
  });

  it("should match text split across multiple lines", async () => {
    const scrollIntoViewMock = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    API.setElements([
      API.createElement({
        type: "text",
        text: "",
      }),
    ]);

    API.updateElement(h.elements[0] as ExcalidrawTextElement, {
      text: "t\ne\ns\nt \nt\ne\nx\nt \ns\np\nli\nt \ni\nn\nt\no\nm\nu\nlt\ni\np\nl\ne \nli\nn\ne\ns",
      originalText: "test text split into multiple lines",
    });

    expect(h.app.state.openSidebar).toBeNull();

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(h.app.state.openSidebar).not.toBeNull();
    expect(h.app.state.openSidebar?.name).toBe(DEFAULT_SIDEBAR.name);
    expect(h.app.state.openSidebar?.tab).toBe(CANVAS_SEARCH_TAB);

    const searchInput = await querySearchInput();

    expect(searchInput.matches(":focus")).toBe(true);

    updateTextEditor(searchInput, "test");

    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(1);
      expect(h.app.state.searchMatches?.matches[0]?.matchedLines?.length).toBe(
        4,
      );
    });

    updateTextEditor(searchInput, "ext spli");

    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(1);
      expect(h.app.state.searchMatches?.matches[0]?.matchedLines?.length).toBe(
        6,
      );
    });
  });

  it("should match frame names", async () => {
    const scrollIntoViewMock = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    API.setElements([
      API.createElement({
        type: "frame",
      }),
    ]);

    API.updateElement(h.elements[0] as ExcalidrawFrameLikeElement, {
      name: "Frame: name test for frame, yes, frame!",
    });

    expect(h.app.state.openSidebar).toBeNull();

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(h.app.state.openSidebar).not.toBeNull();
    expect(h.app.state.openSidebar?.name).toBe(DEFAULT_SIDEBAR.name);
    expect(h.app.state.openSidebar?.tab).toBe(CANVAS_SEARCH_TAB);

    const searchInput = await querySearchInput();

    expect(searchInput.matches(":focus")).toBe(true);

    updateTextEditor(searchInput, "frame");

    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(3);
    });
  });

  it("should keep the results order stable while elements move on canvas", async () => {
    window.HTMLElement.prototype.scrollIntoView = jest.fn();

    const first = API.createElement({ type: "text", text: "test 1", y: 0 });
    const second = API.createElement({ type: "text", text: "test 2", y: 100 });
    API.setElements([first, second]);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });

    const searchInput = await querySearchInput();
    updateTextEditor(searchInput, "test");

    const getMatchIds = () =>
      h.app.state.searchMatches?.matches.map((match) => match.id);

    await waitFor(() => {
      expect(getMatchIds()).toEqual([first.id, second.id]);
    });

    // move the first result below the second one and add a new match: the
    // results the user is already looking at must keep their order
    API.updateElement(h.elements[0], { y: 300 });
    const third = API.createElement({ type: "text", text: "test 3", y: 200 });
    API.setElements([...h.elements, third]);

    await waitFor(() => {
      expect(getMatchIds()).toEqual([first.id, second.id, third.id]);
    });

    // a new query starts over in canvas order
    updateTextEditor(searchInput, "tes");

    await waitFor(() => {
      expect(getMatchIds()).toEqual([second.id, third.id, first.id]);
    });
  });

  it("should keep result rows and focus in sync when a frame match appears mid-search", async () => {
    window.HTMLElement.prototype.scrollIntoView = jest.fn();

    const first = API.createElement({ type: "text", text: "test 1", y: 0 });
    const second = API.createElement({ type: "text", text: "test 2", y: 100 });
    API.setElements([first, second]);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });

    const searchInput = await querySearchInput();
    updateTextEditor(searchInput, "test");

    const getMatchIds = () =>
      h.app.state.searchMatches?.matches.map((match) => match.id);

    await waitFor(() => {
      expect(getMatchIds()).toEqual([first.id, second.id]);
    });

    // a frame matching the query shows up mid-search: frames render first, so
    // the combined list must stay grouped for the rows to map correctly
    const frame = API.createElement({ type: "frame", y: 50 });
    API.setElements([...h.elements, frame]);
    API.updateElement(frame as ExcalidrawFrameLikeElement, {
      name: "test frame",
    });

    await waitFor(() => {
      expect(getMatchIds()).toEqual([frame.id, first.id, second.id]);
    });

    // rows render as: frame, "test 1", "test 2" — clicking "test 1" must
    // focus "test 1" on canvas
    const rows = h.app.excalidrawContainerValue.container?.querySelectorAll(
      ".layer-ui__result-item",
    );
    expect(rows?.length).toBe(3);
    fireEvent.click(rows![1]);

    await waitFor(() => {
      expect(h.app.state.searchMatches?.focusedId).toBe(first.id);
    });
  });

  it("should return a match that disappeared and came back to its old slot", async () => {
    window.HTMLElement.prototype.scrollIntoView = jest.fn();

    const first = API.createElement({ type: "text", text: "test 1", y: 0 });
    const second = API.createElement({ type: "text", text: "test 2", y: 100 });
    API.setElements([first, second]);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });

    const searchInput = await querySearchInput();
    updateTextEditor(searchInput, "test");

    const getMatchIds = () =>
      h.app.state.searchMatches?.matches.map((match) => match.id);

    await waitFor(() => {
      expect(getMatchIds()).toEqual([first.id, second.id]);
    });

    // the first match disappears...
    API.setElements([second]);
    await waitFor(() => {
      expect(getMatchIds()).toEqual([second.id]);
    });

    // ...and comes back: it must return to its old slot, not to the end
    API.setElements([first, second]);
    await waitFor(() => {
      expect(getMatchIds()).toEqual([first.id, second.id]);
    });
  });
});
