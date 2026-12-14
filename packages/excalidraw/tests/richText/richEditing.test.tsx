import React from "react";

import { FONT_FAMILY, KEYS } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import { offsetToDom, readDomText } from "../../wysiwyg/surfaces/domOffsets";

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

/** a StaticRange over `[start, end)` of the surface's text */
const staticRange = (surface: RichSurface, start: number, end: number) => {
  const from = offsetToDom(surface.el, start, "downstream");
  const to = offsetToDom(surface.el, end, "upstream");
  return new StaticRange({
    startContainer: from.node,
    startOffset: from.offset,
    endContainer: to.node,
    endOffset: to.offset,
  });
};

/** dispatches a `beforeinput`, with its target ranges stubbed (jsdom has none) */
const beforeInput = (
  surface: RichSurface,
  inputType: string,
  {
    data = null,
    targetRange = null,
    cancelable = true,
  }: {
    data?: string | null;
    targetRange?: [number, number] | null;
    cancelable?: boolean;
  } = {},
) => {
  const event = new InputEvent("beforeinput", {
    inputType,
    data,
    cancelable,
    bubbles: true,
  });
  const ranges = targetRange
    ? [staticRange(surface, targetRange[0], targetRange[1])]
    : [];
  Object.defineProperty(event, "getTargetRanges", { value: () => ranges });
  act(() => {
    surface.el.dispatchEvent(event);
  });
  return event;
};

const select = (surface: RichSurface, start: number, end = start) => {
  act(() => {
    surface.setSelection(start, end, "none");
  });
};

/** the DOM shows the model, and the scene has it */
const expectInSync = (surface: RichSurface, id: string, text: string) => {
  expect(getSession().text).toBe(text);
  expect(surface.getValue()).toBe(text);
  expect(readDomText(surface.el)).toBe(text);
  expect(getText(id).originalText).toBe(text);
};

describe("rich surface editing (beforeinput)", () => {
  beforeEach(async () => {
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
  });

  it("checks that jsdom gives beforeinput its type", () => {
    const event = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "x",
    });
    expect(event.inputType).toBe("insertText");
    expect(event.data).toBe("x");
  });

  it("types into the model, never letting the browser edit", async () => {
    const { id, surface } = await openEditor("hello");
    select(surface, 5);

    const event = beforeInput(surface, "insertText", { data: "!" });
    expect(event.defaultPrevented).toBe(true);
    expectInSync(surface, id, "hello!");
    expect(surface.getSelection()).toMatchObject({ start: 6, end: 6 });

    beforeInput(surface, "insertText", { data: "?" });
    expectInSync(surface, id, "hello!?");

    // replacing the selection
    select(surface, 0, 5);
    beforeInput(surface, "insertText", { data: "bye" });
    expectInSync(surface, id, "bye!?");
    expect(surface.getSelection()).toMatchObject({ start: 3, end: 3 });
    // unstyled text stays unstyled (I6)
    expect("textStyles" in getText(id)).toBe(false);
  });

  it("normalizes what's inserted (tabs, line breaks)", async () => {
    const { id, surface } = await openEditor("ab");
    select(surface, 1);

    beforeInput(surface, "insertText", { data: "\t" });
    expectInSync(surface, id, "a        b");
    beforeInput(surface, "insertText", { data: "x\r\ny" });
    expectInSync(surface, id, "a        x\nyb");
  });

  it("inherits styles as typing in the textarea does", async () => {
    const { id, surface } = await openEditor("abcdef", {
      textStyles: [{ start: 0, end: 3, bold: true }],
    });

    // at the end of the bold range: bold
    select(surface, 3);
    beforeInput(surface, "insertText", { data: "x" });
    expect(getText(id).textStyles).toEqual([{ start: 0, end: 4, bold: true }]);
    // the DOM draws it bold
    const bold = Array.from(
      surface.el.querySelectorAll<HTMLElement>(".rt-line span"),
    ).find((span) => span.style.fontWeight === "bold")!;
    expect(bold.textContent).toBe("abcx");

    // after the plain part: plain
    select(surface, 7);
    beforeInput(surface, "insertText", { data: "y" });
    expect(getText(id).textStyles).toEqual([{ start: 0, end: 4, bold: true }]);
    expectInSync(surface, id, "abcxdefy");
  });

  it("composes styled text to NFC (I4)", async () => {
    const { id, surface } = await openEditor("cafe", {
      textStyles: [{ start: 0, end: 4, italic: true }],
    });
    select(surface, 4);

    beforeInput(surface, "insertText", { data: "́" });
    expectInSync(surface, id, "café");
    expect(getText(id).textStyles).toEqual([
      { start: 0, end: 4, italic: true },
    ]);
    expect(surface.getSelection()).toMatchObject({ start: 4, end: 4 });
  });

  it("breaks lines into new blocks", async () => {
    const { id, surface } = await openEditor("abcd");
    select(surface, 2);

    beforeInput(surface, "insertParagraph");
    expectInSync(surface, id, "ab\ncd");
    expect(surface.el.querySelectorAll(".rt-line")).toHaveLength(2);
    expect(surface.getSelection()).toMatchObject({ start: 3, end: 3 });

    beforeInput(surface, "insertLineBreak");
    expectInSync(surface, id, "ab\n\ncd");
    expect(surface.el.querySelectorAll(".rt-line")).toHaveLength(3);
    // the empty line holds a sentinel, and the caret is on the line after it
    expect(surface.getSelection()).toMatchObject({ start: 4, end: 4 });
  });

  it("deletes by character, both ways", async () => {
    const { id, surface } = await openEditor("ab\ncd");
    select(surface, 3);

    beforeInput(surface, "deleteContentBackward");
    expectInSync(surface, id, "abcd");
    expect(surface.el.querySelectorAll(".rt-line")).toHaveLength(1);
    expect(surface.getSelection()).toMatchObject({ start: 2, end: 2 });

    beforeInput(surface, "deleteContentForward");
    expectInSync(surface, id, "abd");
  });

  it("deletes by word and line, both ways", async () => {
    const { id, surface } = await openEditor("foo bar baz\nqux quux");
    select(surface, 7);

    beforeInput(surface, "deleteWordBackward");
    expectInSync(surface, id, "foo  baz\nqux quux");
    beforeInput(surface, "deleteWordForward");
    expectInSync(surface, id, "foo \nqux quux");

    select(surface, 8);
    beforeInput(surface, "deleteHardLineBackward");
    expectInSync(surface, id, "foo \n quux");
    beforeInput(surface, "deleteSoftLineForward");
    expectInSync(surface, id, "foo \n");
  });

  it("deletes what the target range says", async () => {
    const { id, surface } = await openEditor("one two three");
    select(surface, 13);

    // e.g. a platform's word rule that takes the space too
    beforeInput(surface, "deleteWordBackward", { targetRange: [7, 13] });
    expectInSync(surface, id, "one two");
  });

  it("takes a spellcheck replacement over its target range", async () => {
    const { id, surface } = await openEditor("teh cat", {
      textStyles: [{ start: 0, end: 3, underline: true }],
    });
    select(surface, 7);

    beforeInput(surface, "insertReplacementText", {
      data: "the",
      targetRange: [0, 3],
    });
    expectInSync(surface, id, "the cat");
    // what's replaced passes its style on
    expect(getText(id).textStyles).toEqual([
      { start: 0, end: 3, underline: true },
    ]);
  });

  it("deletes the selection on cut", async () => {
    const { id, surface } = await openEditor("abcdef");
    select(surface, 1, 4);

    beforeInput(surface, "deleteByCut");
    expectInSync(surface, id, "aef");
  });

  it("formats through the style actions", async () => {
    const { id, surface } = await openEditor("abcdef");
    select(surface, 1, 4);

    beforeInput(surface, "formatBold");
    expect(getText(id).textStyles).toEqual([{ start: 1, end: 4, bold: true }]);
    beforeInput(surface, "formatItalic");
    beforeInput(surface, "formatUnderline");
    expect(getText(id).textStyles).toEqual([
      { start: 1, end: 4, bold: true, italic: true, underline: true },
    ]);
    expectInSync(surface, id, "abcdef");
  });

  it("prevents what the model doesn't take: paste, drop, drag, the rest", async () => {
    const { id, surface } = await openEditor("abc");
    select(surface, 1);

    for (const inputType of [
      "insertFromPaste",
      "insertFromDrop",
      "deleteByDrag",
      "insertFromYank",
      "formatStrikeThrough",
    ]) {
      const event = beforeInput(surface, inputType, { data: "x" });
      expect(event.defaultPrevented).toBe(true);
    }
    expectInSync(surface, id, "abc");
  });

  it("leaves an IME's input, and what can't be cancelled, to the browser", async () => {
    const { id, surface } = await openEditor("abc");
    select(surface, 1);

    for (const inputType of [
      "insertCompositionText",
      "deleteCompositionText",
    ]) {
      expect(
        beforeInput(surface, inputType, { data: "x" }).defaultPrevented,
      ).toBe(false);
    }
    expect(
      beforeInput(surface, "insertText", { data: "x", cancelable: false })
        .defaultPrevented,
    ).toBe(false);
    expect(getSession().text).toBe("abc");
    expect(getText(id).originalText).toBe("abc");
  });

  it("submits what was typed", async () => {
    const { id, surface } = await openEditor("abc", {
      textStyles: [{ start: 0, end: 3, bold: true }],
    });
    select(surface, 3);
    beforeInput(surface, "insertText", { data: "d" });

    act(() => {
      Keyboard.exitTextEditor(surface.el as unknown as HTMLTextAreaElement);
    });
    expect(findTextEditorSurface(document)).toBe(null);
    expect(getText(id).originalText).toBe("abcd");
    expect(getText(id).textStyles).toEqual([{ start: 0, end: 4, bold: true }]);
  });
});
