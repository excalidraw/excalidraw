import { render as renderReact } from "@testing-library/react";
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
import { act, render, waitFor } from "./test-utils";

import type { ExcalidrawImperativeAPI } from "../types";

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

  it("should toggle search on cmd+f", async () => {
    expect(h.app.state.openSidebar).toBeNull();

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(h.app.state.openSidebar).not.toBeNull();
    expect(h.app.state.openSidebar?.name).toBe(DEFAULT_SIDEBAR.name);
    expect(h.app.state.openSidebar?.tab).toBe(CANVAS_SEARCH_TAB);

    const searchInput = await querySearchInput();
    expect(searchInput.matches(":focus")).toBe(true);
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

  it("should not restore search matches after closing search before the debounced search runs", async () => {
    API.setElements([API.createElement({ type: "text", text: "test one" })]);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });

    const searchInput = await querySearchInput();
    updateTextEditor(searchInput, "test");

    // close search before the debounced search has had a chance to run
    act(() => {
      API.setAppState({ openSidebar: null });
    });
    expect(h.app.state.openSidebar).toBeNull();

    // wait past the search debounce
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));

    expect(h.app.state.searchMatches).toBeNull();
  });
});

describe("search with two editors on the page", () => {
  it("should not cancel another editor's pending search when closing search", async () => {
    const apis: Record<"a" | "b", ExcalidrawImperativeAPI | null> = {
      a: null,
      b: null,
    };
    const { unmount } = renderReact(
      <>
        {(["a", "b"] as const).map((key) => (
          <div key={key} data-testid={`editor-${key}`}>
            <Excalidraw
              initialData={{
                elements: [
                  API.createElement({ type: "text", text: "test one" }),
                ],
              }}
              onExcalidrawAPI={(api) => {
                apis[key] = api;
              }}
            />
          </div>
        ))}
      </>,
    );

    try {
      await waitFor(() => {
        expect(apis.a?.getAppState().isLoading).toBe(false);
        expect(apis.b?.getAppState().isLoading).toBe(false);
      });
      const a = apis.a!;
      const b = apis.b!;

      act(() => {
        for (const api of [a, b]) {
          api.toggleSidebar({
            name: DEFAULT_SIDEBAR.name,
            tab: CANVAS_SEARCH_TAB,
            force: true,
          });
        }
      });

      const getSearchInput = (key: "a" | "b") =>
        document.querySelector<HTMLInputElement>(
          `[data-testid="editor-${key}"] .${CLASSES.SEARCH_MENU_INPUT_WRAPPER} input`,
        );
      await waitFor(() => {
        expect(getSearchInput("a")).not.toBeNull();
        expect(getSearchInput("b")).not.toBeNull();
      });
      // the search query is shared between editors on the page, so start from
      // an empty one (an earlier test may have left a query behind) and let
      // the searches queued on open settle
      updateTextEditor(getSearchInput("b")!, "");
      await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
      expect(b.getAppState().searchMatches).toBeNull();

      // queue a search in editor B, then close search in editor A before
      // B's debounced search has run
      updateTextEditor(getSearchInput("b")!, "test");
      act(() => {
        a.toggleSidebar({ name: DEFAULT_SIDEBAR.name, force: false });
      });
      expect(a.getAppState().openSidebar).toBeNull();

      // wait past the search debounce
      await act(() => new Promise((resolve) => setTimeout(resolve, 500)));

      expect(b.getAppState().searchMatches?.matches.length).toBe(1);
      expect(a.getAppState().searchMatches).toBeNull();
    } finally {
      unmount();
    }
  });
});
