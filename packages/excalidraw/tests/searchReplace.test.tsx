import React from "react";

import { CLASSES, KEYS } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawFrameLikeElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import { getReplacedElements, replaceInText } from "../searchReplace";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { updateTextEditor } from "./queries/dom";
import { act, render, waitFor } from "./test-utils";

const { h } = window;

const texts = () =>
  h.elements
    .filter(
      (element): element is ExcalidrawTextElement =>
        element.type === "text" && !element.isDeleted,
    )
    .map((element) => element.originalText);

describe("replaceInText", () => {
  it("replaces every match, ignoring case like search", () => {
    expect(replaceInText("Cat sat; the cat ran", "cat", "dog")).toEqual({
      text: "dog sat; the dog ran",
      count: 2,
    });
  });

  it("can replace only the match at an index", () => {
    expect(replaceInText("cat cat cat", "cat", "dog", 4)).toEqual({
      text: "cat dog cat",
      count: 1,
    });
    expect(replaceInText("cat cat", "cat", "dog", 2).count).toBe(0);
  });

  it("treats the query as plain text, not a pattern", () => {
    expect(replaceInText("a.b axb (c)", "a.b", "-").text).toBe("- axb (c)");
    expect(replaceInText("cost $5 (est.)", "(est.)", "").text).toBe("cost $5 ");
    // `$&` in the replacement is inserted as is
    expect(replaceInText("price", "price", "$&").text).toBe("$&");
  });

  it("does nothing for an empty query", () => {
    expect(replaceInText("abc", "", "x")).toEqual({ text: "abc", count: 0 });
  });
});

describe("getReplacedElements", () => {
  it("replaces in texts and frame names, but not in locked elements", () => {
    const text = API.createElement({ type: "text", text: "Q3 plan" });
    const locked = API.createElement({
      type: "text",
      text: "Q3 locked",
      locked: true,
    });
    const frame = {
      ...API.createElement({ type: "frame" }),
      name: "Q3 goals",
    } as ExcalidrawFrameLikeElement;

    const result = getReplacedElements([text, locked, frame], "q3", "Q4");

    expect(result.count).toBe(2);
    const [nextText, nextLocked, nextFrame] = result.elements;
    expect((nextText as ExcalidrawTextElement).originalText).toBe("Q4 plan");
    expect((nextText as ExcalidrawTextElement).text).toBe("Q4 plan");
    expect(nextText.version).toBeGreaterThan(text.version);
    expect(nextLocked).toBe(locked);
    expect((nextFrame as ExcalidrawFrameLikeElement).name).toBe("Q4 goals");
  });

  it("replaces only the target match", () => {
    const first = API.createElement({ type: "text", text: "todo todo" });
    const second = API.createElement({ type: "text", text: "todo" });

    const result = getReplacedElements([first, second], "todo", "done", {
      elementId: first.id,
      index: 5,
    });

    expect(result.count).toBe(1);
    expect(
      result.elements.map(
        (element) => (element as ExcalidrawTextElement).originalText,
      ),
    ).toEqual(["todo done", "todo"]);
    expect(result.elements[1]).toBe(second);
  });

  it("leaves elements without matches untouched", () => {
    const text = API.createElement({ type: "text", text: "nothing here" });
    const result = getReplacedElements([text], "missing", "x");
    expect(result.count).toBe(0);
    expect(result.elements[0]).toBe(text);
  });
});

describe("replace in the search menu", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally />);
    API.setAppState({ openSidebar: null });
    window.HTMLElement.prototype.scrollIntoView = jest.fn();
  });

  const openSearch = async (query: string, replacement: string) => {
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    const container = h.app.excalidrawContainerValue.container!;
    const searchInput = await waitFor(() => {
      const input = container.querySelector<HTMLInputElement>(
        `.${CLASSES.SEARCH_MENU_INPUT_WRAPPER} input`,
      );
      expect(input).not.toBeNull();
      return input!;
    });
    updateTextEditor(searchInput, query);
    const replaceInput = container.querySelector<HTMLInputElement>(
      ".layer-ui__search-replace input",
    )!;
    updateTextEditor(replaceInput, replacement);
    const [replaceButton, replaceAllButton] = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".layer-ui__search-replace-btn",
      ),
    );
    return { replaceInput, replaceButton, replaceAllButton };
  };

  it("replaces all matches as one undo step", async () => {
    // inserted as their own undo step, as if drawn
    act(() => {
      h.app.updateScene({
        elements: [
          API.createElement({ type: "text", text: "draft one" }),
          API.createElement({ type: "text", text: "Draft two, draft" }),
        ],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    });

    const { replaceAllButton } = await openSearch("draft", "final");
    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(3);
    });

    act(() => {
      replaceAllButton.click();
    });

    expect(texts()).toEqual(["final one", "final two, final"]);

    Keyboard.undo();
    expect(texts()).toEqual(["draft one", "Draft two, draft"]);
  });

  it("replaces the match in focus, then moves on to the next one", async () => {
    API.setElements([
      API.createElement({ type: "text", text: "bug" }),
      API.createElement({ type: "text", text: "bug", y: 100 }),
    ]);

    const { replaceButton, replaceInput } = await openSearch("bug", "bugfix");
    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(2);
      expect(h.app.state.searchMatches?.matches[0].focus).toBe(true);
    });

    act(() => {
      replaceButton.click();
    });
    expect(texts()).toEqual(["bugfix", "bug"]);

    // "bugfix" still matches, so focus moves past it to the second text
    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches[1].focus).toBe(true);
    });

    // Enter in the replace field replaces the match in focus
    Keyboard.keyPress(KEYS.ENTER, replaceInput);
    expect(texts()).toEqual(["bugfix", "bugfix"]);
  });

  it("grows a box to fit a longer label", async () => {
    const [box, label] = API.createTextContainer({ label: { text: "Hi" } });
    API.setElements([box, label]);
    const heightBefore = h.elements[0].height;

    const { replaceAllButton } = await openSearch(
      "hi",
      "a much longer label that has to wrap over several lines",
    );
    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(1);
    });

    act(() => {
      replaceAllButton.click();
    });

    const nextLabel = h.elements.find(
      (element) => element.id === label.id,
    ) as ExcalidrawTextElement;
    expect(nextLabel.originalText).toBe(
      "a much longer label that has to wrap over several lines",
    );
    expect(nextLabel.text).toContain("\n");
    const nextBox = h.elements.find((element) => element.id === box.id)!;
    expect(nextBox.height).toBeGreaterThan(heightBefore);
    expect(nextBox.height).toBeGreaterThanOrEqual(nextLabel.height);
  });
});
