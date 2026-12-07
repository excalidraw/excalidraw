import { queryByTestId, fireEvent } from "@testing-library/react";
import React from "react";

import { CaptureUpdateAction, isTextElement } from "@excalidraw/element";

import type { ExcalidrawTextElement } from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { Keyboard, Pointer, UI } from "../tests/helpers/ui";
import { render } from "../tests/test-utils";

import {
  actionTextToLowerCase,
  actionTextToTitleCase,
  actionTextToUpperCase,
  toTitleCase,
} from "./actionTextCase";

const { h } = window;
const mouse = new Pointer("mouse");

const getText = (id: string) =>
  h.elements.find((element) => element.id === id) as ExcalidrawTextElement;

describe("toTitleCase()", () => {
  it("capitalizes each word and lowercases the rest", () => {
    expect(toTitleCase("hello WORLD fOO")).toBe("Hello World Foo");
  });

  it("handles accented letters", () => {
    expect(toTitleCase("ação rápida ÉTICA")).toBe("Ação Rápida Ética");
  });

  it("keeps spaces and line breaks", () => {
    expect(toTitleCase("one  two\nthree")).toBe("One  Two\nThree");
  });

  it("returns an empty text unchanged", () => {
    expect(toTitleCase("")).toBe("");
  });
});

describe("text case actions", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("changes the selected text to uppercase from the context menu", async () => {
    const text = API.createElement({ type: "text", text: "Hello world" });
    API.setElements([text]);
    API.setSelectedElements([text]);

    mouse.rightClickAt(text.x + 5, text.y + 5);
    const item = queryByTestId(UI.queryContextMenu()!, "textToUpperCase");
    expect(item).not.toBe(null);
    fireEvent.click(item!.querySelector("button")!);

    expect(getText(text.id).text).toBe("HELLO WORLD");
    expect(getText(text.id).originalText).toBe("HELLO WORLD");
  });

  it("changes every selected text and leaves the others alone", () => {
    const first = API.createElement({ type: "text", text: "First TEXT" });
    const second = API.createElement({ type: "text", text: "second text" });
    const other = API.createElement({ type: "text", text: "Not Selected" });
    API.setElements([first, second, other]);
    API.setSelectedElements([first, second]);

    API.executeAction(actionTextToLowerCase);
    expect(getText(first.id).text).toBe("first text");
    expect(getText(second.id).text).toBe("second text");

    API.executeAction(actionTextToTitleCase);
    expect(getText(first.id).text).toBe("First Text");
    expect(getText(second.id).text).toBe("Second Text");
    expect(getText(other.id).text).toBe("Not Selected");
  });

  it("changes the text of a selected container", () => {
    const [container, label] = API.createTextContainer({
      label: { text: "label text" },
    });
    API.setElements([container, label]);
    API.setSelectedElements([container]);

    API.executeAction(actionTextToUpperCase);

    const nextLabel = getText(label.id);
    // the label is wrapped to fit its container
    expect(nextLabel.originalText).toBe("LABEL TEXT");
    expect(nextLabel.text.replace(/\n/g, " ")).toBe("LABEL TEXT");
    expect(nextLabel.containerId).toBe(container.id);
  });

  it("is not offered when no text is selected", () => {
    const rectangle = API.createElement({ type: "rectangle" });
    API.setElements([rectangle]);
    API.setSelectedElements([rectangle]);

    mouse.rightClickAt(rectangle.x + 5, rectangle.y + 5);
    const menu = UI.queryContextMenu()!;
    expect(queryByTestId(menu, "textToUpperCase")).toBe(null);
    expect(queryByTestId(menu, "textToLowerCase")).toBe(null);
    expect(queryByTestId(menu, "textToTitleCase")).toBe(null);
  });

  it("can be undone", () => {
    const text = API.createElement({ type: "text", text: "Mixed Case" });
    // recorded in the history, so that undoing goes back to it
    API.updateScene({
      elements: [text],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    API.setSelectedElements([text]);

    API.executeAction(actionTextToUpperCase);
    expect(getText(text.id).text).toBe("MIXED CASE");

    Keyboard.undo();
    expect(getText(text.id).text).toBe("Mixed Case");
    expect(h.elements.filter(isTextElement)).toHaveLength(1);
  });
});
