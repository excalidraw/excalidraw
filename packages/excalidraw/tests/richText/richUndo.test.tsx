import React from "react";

import { FONT_FAMILY, KEYS } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import { readDomText } from "../../wysiwyg/surfaces/domOffsets";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import { setTextEditorMode } from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { act, render, waitFor } from "../test-utils";

import type { RichSurface } from "../../wysiwyg/surfaces/richSurface";

const { h } = window;

const openEditor = async (
  text: string,
  extra: { textStyles?: TextStyles } = {},
) => {
  const element = API.createElement({
    type: "text",
    text,
    fontSize: 20,
    fontFamily: FONT_FAMILY.Excalifont,
    ...extra,
  }) as NonDeleted<ExcalidrawTextElement>;
  API.updateScene({
    elements: [element],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  API.setSelectedElements([element]);
  Keyboard.keyPress(KEYS.ENTER);
  await waitFor(() => expect(findTextEditorSurface(document)).not.toBe(null));
  const surface = findTextEditorSurface(document) as RichSurface;
  await waitFor(() => expect(document.activeElement).toBe(surface.el));
  return { id: element.id, surface };
};

const getText = (id: string) =>
  h.app.scene.getElement(id) as ExcalidrawTextElement;

const getSession = () => h.app.text.textEditorSession!;

const beforeInput = (
  surface: RichSurface,
  inputType: string,
  data: string | null = null,
) => {
  const event = new InputEvent("beforeinput", {
    inputType,
    data,
    cancelable: true,
    bubbles: true,
  });
  Object.defineProperty(event, "getTargetRanges", { value: () => [] });
  act(() => {
    surface.el.dispatchEvent(event);
  });
  return event;
};

const typeText = (surface: RichSurface, text: string) => {
  for (const char of text) {
    beforeInput(surface, "insertText", char);
  }
};

const select = (surface: RichSurface, start: number, end = start) => {
  act(() => {
    surface.setSelection(start, end, "none");
  });
};

const pressUndo = (surface: RichSurface) =>
  Keyboard.withModifierKeys({ ctrl: true }, () => {
    Keyboard.keyDown(KEYS.Z, surface.el);
  });

const pressRedo = (surface: RichSurface) =>
  Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
    Keyboard.keyDown(KEYS.Z, surface.el);
  });

const expectText = (surface: RichSurface, id: string, text: string) => {
  expect(getSession().text).toBe(text);
  expect(surface.getValue()).toBe(text);
  expect(readDomText(surface.el)).toBe(text);
  expect(getText(id).originalText).toBe(text);
};

describe("rich editor undo stack", () => {
  let now = 0;
  beforeEach(async () => {
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
    vi.restoreAllMocks();
  });

  it("undoes and redoes typing a word at a time, with the caret", async () => {
    // (opened with all of it selected: typing replaces it)
    const { id, surface } = await openEditor("test");
    typeText(surface, "hello world");
    expectText(surface, id, "hello world");

    pressUndo(surface);
    expectText(surface, id, "hello");
    expect(surface.getSelection()).toMatchObject({ start: 5, end: 5 });

    pressUndo(surface);
    expectText(surface, id, "test");
    expect(surface.getSelection()).toMatchObject({ start: 0, end: 4 });

    pressRedo(surface);
    expectText(surface, id, "hello");
    pressRedo(surface);
    expectText(surface, id, "hello world");
    expect(surface.getSelection()).toMatchObject({ start: 11, end: 11 });

    // an unstyled text never gets the key (I6)
    expect("textStyles" in getText(id)).toBe(false);
  });

  it("starts a step after a pause, and on deleting after typing", async () => {
    const { id, surface } = await openEditor("test");
    typeText(surface, "ab");
    now += 1500;
    typeText(surface, "cd");
    beforeInput(surface, "deleteContentBackward");
    beforeInput(surface, "deleteContentBackward");
    beforeInput(surface, "deleteContentBackward");
    expectText(surface, id, "a");

    pressUndo(surface);
    expectText(surface, id, "abcd");
    pressUndo(surface);
    expectText(surface, id, "ab");
    pressUndo(surface);
    expectText(surface, id, "test");
  });

  it("starts a step when the caret moves", async () => {
    const { id, surface } = await openEditor("test");
    typeText(surface, "abc");
    select(surface, 0);
    typeText(surface, "x");

    pressUndo(surface);
    expectText(surface, id, "abc");
    expect(surface.getSelection()).toMatchObject({ start: 0, end: 0 });
    pressUndo(surface);
    expectText(surface, id, "test");
  });

  it("undoes styles as well as text", async () => {
    const { id, surface } = await openEditor("abc");
    select(surface, 0, 2);
    act(() => {
      h.app.text.textEditorSession!.applyStylePatch({ bold: true });
    });
    select(surface, 3);
    typeText(surface, "d");
    expect(getText(id).textStyles).toEqual([{ start: 0, end: 2, bold: true }]);
    expectText(surface, id, "abcd");

    pressUndo(surface);
    expectText(surface, id, "abc");
    expect(getText(id).textStyles).toEqual([{ start: 0, end: 2, bold: true }]);

    pressUndo(surface);
    expectText(surface, id, "abc");
    // (styled in this session: no styles are written as none)
    expect(getText(id).textStyles).toBe(null);
    expect(surface.getSelection()).toMatchObject({ start: 0, end: 2 });
    expect(getSession().getStyleState().bold).toBe("off");

    pressRedo(surface);
    expect(getText(id).textStyles).toEqual([{ start: 0, end: 2, bold: true }]);
    expect(getSession().getStyleState().bold).toBe("on");
  });

  it("takes undo and redo from beforeinput, and Ctrl+Y", async () => {
    const { id, surface } = await openEditor("test");
    typeText(surface, "ab");

    expect(beforeInput(surface, "historyUndo").defaultPrevented).toBe(true);
    expectText(surface, id, "test");
    beforeInput(surface, "historyRedo");
    expectText(surface, id, "ab");

    beforeInput(surface, "historyUndo");
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyDown(KEYS.Y, surface.el);
    });
    expectText(surface, id, "ab");
  });

  it("makes an indent one step", async () => {
    const { id, surface } = await openEditor("a\nb");
    select(surface, 0, 3);
    act(() => {
      Keyboard.keyDown(KEYS.TAB, surface.el);
    });
    expectText(surface, id, "    a\n    b");

    pressUndo(surface);
    expectText(surface, id, "a\nb");
    pressRedo(surface);
    expectText(surface, id, "    a\n    b");
  });

  it("keeps the canvas' history out while editing, and makes the edit one step there", async () => {
    const { id, surface } = await openEditor("abc");
    const undoSteps = h.history.undoStack.length;
    select(surface, 3);
    typeText(surface, "d");
    pressUndo(surface);
    pressRedo(surface);
    // the editor is still open, on the same text
    expect(findTextEditorSurface(document)).toBe(surface);
    expect(h.history.undoStack.length).toBe(undoSteps);

    act(() => {
      Keyboard.exitTextEditor(surface.el as unknown as HTMLTextAreaElement);
    });
    expect(getText(id).originalText).toBe("abcd");
    expect(h.history.undoStack.length).toBe(undoSteps + 1);

    Keyboard.undo();
    expect(getText(id).originalText).toBe("abc");
  });

  it("does nothing with nothing to undo", async () => {
    const { id, surface } = await openEditor("abc");
    pressUndo(surface);
    pressRedo(surface);
    expectText(surface, id, "abc");
  });
});
