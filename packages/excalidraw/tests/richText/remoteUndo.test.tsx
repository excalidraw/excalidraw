import React from "react";

import { FONT_FAMILY } from "@excalidraw/common";
import { newElementWith } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { actionToggleTextItalic } from "../../actions/actionTextStyles";
import { Excalidraw } from "../../index";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { render } from "../test-utils";

const { h } = window;

const getText = (id: string) =>
  h.app.scene.getElement(id) as ExcalidrawTextElement;

const createText = (text: string, textStyles?: TextStyles) => {
  const element = API.createElement({
    type: "text",
    text,
    fontSize: 20,
    fontFamily: FONT_FAMILY.Excalifont,
    textStyles,
  }) as NonDeleted<ExcalidrawTextElement>;
  API.updateScene({
    elements: [element],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return element;
};

/** a change to the text, as this user's (an undo step) or a collaborator's */
const updateText = (
  id: string,
  originalText: string,
  textStyles: TextStyles | null,
  captureUpdate: "local" | "remote",
) => {
  API.updateScene({
    elements: [
      newElementWith(getText(id), {
        originalText,
        text: originalText,
        textStyles,
      }),
    ],
    captureUpdate:
      captureUpdate === "local"
        ? CaptureUpdateAction.IMMEDIATELY
        : CaptureUpdateAction.NEVER,
  });
};

describe("undo after a collaborator's change to a styled text", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("re-keys the styles a style change restores to the collaborator's text", () => {
    const text = createText("hello world", [{ start: 6, end: 11, bold: true }]);
    API.setSelectedElements([text]);
    API.executeAction(actionToggleTextItalic);
    expect(getText(text.id).textStyles).toEqual([
      { start: 0, end: 6, italic: true },
      { start: 6, end: 11, bold: true, italic: true },
    ]);

    updateText(
      text.id,
      "Hey, hello world",
      [
        { start: 5, end: 11, italic: true },
        { start: 11, end: 16, bold: true, italic: true },
      ],
      "remote",
    );
    Keyboard.undo();
    // the italic is undone, the bold stays on "world"
    expect(getText(text.id).originalText).toBe("Hey, hello world");
    expect(getText(text.id).textStyles).toEqual([
      { start: 11, end: 16, bold: true },
    ]);

    Keyboard.redo();
    expect(getText(text.id).originalText).toBe("Hey, hello world");
    expect(getText(text.id).textStyles).toEqual([
      { start: 5, end: 11, italic: true },
      { start: 11, end: 16, bold: true, italic: true },
    ]);
  });

  it("never leaves the restored styles past a shorter text", () => {
    const text = createText("hello world", [{ start: 6, end: 11, bold: true }]);
    API.setSelectedElements([text]);
    API.executeAction(actionToggleTextItalic);
    updateText(text.id, "hi", [{ start: 0, end: 2, italic: true }], "remote");
    Keyboard.undo();
    const { originalText, textStyles } = getText(text.id);
    expect(originalText).toBe("hi");
    for (const range of textStyles ?? []) {
      expect(range.end).toBeLessThanOrEqual(2);
    }
  });

  it("restores a text edit's text and styles together", () => {
    const text = createText("hello world", [{ start: 6, end: 11, bold: true }]);
    // (the styles don't change: only the text is in the undo step)
    updateText(text.id, "hello world!", getText(text.id).textStyles!, "local");
    updateText(
      text.id,
      "hello world!",
      [
        { start: 0, end: 5, italic: true },
        { start: 6, end: 11, bold: true },
        { start: 11, end: 12, italic: true },
      ],
      "remote",
    );
    Keyboard.undo();
    expect(getText(text.id).originalText).toBe("hello world");
    expect(getText(text.id).textStyles).toEqual([
      { start: 6, end: 11, bold: true },
    ]);
  });

  it("re-keys a collaborator's styles to the text an undo restores", () => {
    const text = createText("hello");
    updateText(text.id, "Oh, hello", null, "local");
    updateText(
      text.id,
      "Oh, hello",
      [{ start: 4, end: 9, bold: true }],
      "remote",
    );
    Keyboard.undo();
    expect(getText(text.id).originalText).toBe("hello");
    expect(getText(text.id).textStyles).toEqual([
      { start: 0, end: 5, bold: true },
    ]);
  });
});
