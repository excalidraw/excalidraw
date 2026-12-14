import React from "react";

import {
  DEFAULT_ELEMENT_STROKE_PICKS,
  FONT_FAMILY,
  KEYS,
  getFontString,
  getRunFontString,
} from "@excalidraw/common";
import {
  charWidth,
  hasTextStyles,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { actionChangeStrokeColor } from "../../actions/actionProperties";
import {
  actionCopyStyles,
  actionPasteStyles,
} from "../../actions/actionStyles";
import { activeEyeDropperAtom } from "../../components/EyeDropper";
import { editorJotaiStore } from "../../editor-jotai";
import { Excalidraw } from "../../index";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { getTextEditor } from "../queries/dom";
import { act, fireEvent, render } from "../test-utils";

const { h } = window;

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const RED = "#e03131";
const BLUE = "#1971c2";

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

const clearCharWidths = () => {
  charWidth.clearCache(getFontString({ fontSize, fontFamily }));
  charWidth.clearCache(getRunFontString({ fontSize, fontFamily, bold: true }));
};

const getElement = <T extends ExcalidrawElement = ExcalidrawTextElement>(
  id: string,
) => h.app.scene.getElement(id) as NonDeleted<T>;

/** like `toMatchObject`, but each listed property, `textStyles` included, is
 * compared whole: a range that kept a stray `color` doesn't match */
const expectText = (
  id: string,
  expected: Partial<Record<keyof ExcalidrawTextElement, unknown>>,
) => {
  const element = getElement(id);
  for (const [key, value] of Object.entries(expected)) {
    expect(element[key as keyof ExcalidrawTextElement]).toEqual(value);
  }
};

const createText = (text: string, textStyles?: TextStyles) =>
  API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    textStyles,
  }) as NonDeleted<ExcalidrawTextElement>;

const setScene = (
  elements: ExcalidrawElement[],
  selected: ExcalidrawElement[] = elements,
) => {
  API.updateScene({
    elements,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  API.setSelectedElements(selected as NonDeleted<ExcalidrawElement>[]);
};

const pickStrokeColor = (color: string) => {
  act(() => {
    h.app.actionManager.executeAction(actionChangeStrokeColor, "ui", {
      color,
    });
  });
};

/** opens the editor on the selected text, with `[start, end)` selected */
const editWithSelection = async (start: number, end: number) => {
  Keyboard.keyPress(KEYS.ENTER);
  const editor = await getTextEditor();
  act(() => {
    editor.setSelectionRange(start, end);
    // (the editor reports selection moves a frame later)
    h.app.text.textEditorSession!.setSelection({
      start,
      end,
      direction: "none",
    });
  });
  return editor;
};

const getStrokeTrigger = () =>
  document.querySelector<HTMLButtonElement>(
    '.color-picker__button[data-openpopup="elementStroke"]',
  )!;

describe("range text color (§10)", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    clearCharWidths();
    setCustomTextMetricsProvider({
      getLineWidth: (text, font) =>
        text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
    });
  });

  afterEach(() => {
    setCustomTextMetricsProvider(undefined);
    clearCharWidths();
  });

  it("colors the editor's selection, as one undo step with the edit on submit", async () => {
    const text = createText("hello world");
    setScene([text]);
    const editor = await editWithSelection(0, 5);
    const undoSteps = h.history.undoStack.length;

    pickStrokeColor(RED);
    expectText(text.id, {
      strokeColor: text.strokeColor,
      textStyles: [{ start: 0, end: 5, color: RED }],
    });
    // the default for new elements stays
    expect(h.state.currentItemStrokeColor).not.toBe(RED);
    expect(h.history.undoStack.length).toBe(undoSteps);

    Keyboard.exitTextEditor(editor);
    expect(getElement(text.id).textStyles).toEqual([
      { start: 0, end: 5, color: RED },
    ]);
    expect(h.history.undoStack.length).toBe(undoSteps + 1);

    Keyboard.undo();
    expect(hasTextStyles(getElement(text.id).textStyles)).toBe(false);
    Keyboard.redo();
    expect(getElement(text.id).textStyles).toEqual([
      { start: 0, end: 5, color: RED },
    ]);
  });

  it("colors the selection from the picker's top picks", async () => {
    const color = DEFAULT_ELEMENT_STROKE_PICKS[1];
    const text = createText("hello world");
    setScene([text]);
    await editWithSelection(6, 11);

    fireEvent.click(
      document.querySelector(`[data-testid="color-top-pick-${color}"]`)!,
    );
    expect(getElement(text.id).textStyles).toEqual([
      { start: 6, end: 11, color },
    ]);
  });

  it("clears a range's color with a transparent pick", async () => {
    const text = createText("hello world", [{ start: 0, end: 11, color: RED }]);
    setScene([text]);
    await editWithSelection(0, 5);

    pickStrokeColor("transparent");
    expectText(text.id, {
      strokeColor: text.strokeColor,
      textStyles: [{ start: 5, end: 11, color: RED }],
    });
  });

  it("strips range colors when a selected text's whole color is set (I8), which undo restores", () => {
    const styles: TextStyles = [
      { start: 0, end: 3, color: RED, bold: true },
      { start: 4, end: 7, color: BLUE },
    ];
    const text = createText("aaa bbb", styles);
    setScene([text]);
    const undoSteps = h.history.undoStack.length;

    pickStrokeColor(BLUE);
    expectText(text.id, {
      strokeColor: BLUE,
      textStyles: [{ start: 0, end: 3, bold: true }],
    });
    expect(h.history.undoStack.length).toBe(undoSteps + 1);

    Keyboard.undo();
    expectText(text.id, {
      strokeColor: text.strokeColor,
      textStyles: styles,
    });
  });

  it("writes null when only range colors were left", () => {
    const text = createText("abc", [{ start: 0, end: 3, color: RED }]);
    setScene([text]);
    pickStrokeColor(BLUE);
    expect(getElement(text.id).textStyles).toBe(null);
  });

  it("leaves unstyled text without the key", () => {
    const text = createText("abc");
    setScene([text]);
    pickStrokeColor(BLUE);
    expect(getElement(text.id).strokeColor).toBe(BLUE);
    expect("textStyles" in getElement(text.id)).toBe(false);
  });

  it("colors the whole text at a collapsed caret, and the editor doesn't bring the range colors back", async () => {
    const text = createText("hello", [
      { start: 0, end: 5, color: RED, underline: true },
    ]);
    setScene([text]);
    const editor = await editWithSelection(2, 2);

    pickStrokeColor(BLUE);
    expectText(text.id, {
      strokeColor: BLUE,
      textStyles: [{ start: 0, end: 5, underline: true }],
    });

    // typing after it, then submit, keeps them stripped
    editor.value = "hello!";
    editor.setSelectionRange(6, 6);
    fireEvent.input(editor);
    Keyboard.exitTextEditor(editor);
    expectText(text.id, {
      originalText: "hello!",
      strokeColor: BLUE,
      textStyles: [{ start: 0, end: 6, underline: true }],
    });
  });

  it("colors the whole text when all of it is selected, as the editor opens", async () => {
    const text = createText("hello", [{ start: 0, end: 2, color: RED }]);
    setScene([text]);
    await editWithSelection(0, 5);

    pickStrokeColor(BLUE);
    expectText(text.id, {
      strokeColor: BLUE,
      textStyles: null,
    });
  });

  it("strips range colors on a keyboard eyedropper stroke pick", () => {
    const text = createText("abc", [
      { start: 0, end: 3, color: RED, bold: true },
    ]);
    setScene([text]);
    Keyboard.withModifierKeys({ shift: true }, () => {
      Keyboard.keyPress("s");
    });
    const eyeDropper = editorJotaiStore.get(activeEyeDropperAtom);
    act(() => {
      eyeDropper!.onSelect(BLUE, { altKey: false } as PointerEvent);
    });
    expectText(text.id, {
      strokeColor: BLUE,
      textStyles: [{ start: 0, end: 3, bold: true }],
    });
  });

  it("colors the whole of a text with RTL characters, which can't show ranges", async () => {
    const text = createText("שלום");
    setScene([text]);
    await editWithSelection(0, 2);
    pickStrokeColor(BLUE);
    expect(getElement(text.id).strokeColor).toBe(BLUE);
    expect("textStyles" in getElement(text.id)).toBe(false);
  });

  it("strips a sticky note label's range colors when the note is recolored", () => {
    const note = API.createElement({
      type: "stickynote",
      boundElements: [{ type: "text", id: "note-label" }],
    });
    const label = API.createElement({
      type: "text",
      id: "note-label",
      text: "abc",
      fontSize,
      fontFamily,
      containerId: note.id,
      strokeColor: note.strokeColor,
      textStyles: [{ start: 0, end: 3, color: RED, italic: true }],
    });
    setScene([note, label], [note]);

    pickStrokeColor(BLUE);
    expectText(label.id, {
      strokeColor: BLUE,
      textStyles: [{ start: 0, end: 3, italic: true }],
    });
  });

  it("strips a sticky note label's range colors when pasted styles recolor the note", () => {
    // the copied styles carry no label: the label takes the note's new ink
    const source = API.createElement({
      type: "text",
      text: "src",
      fontSize,
      fontFamily,
      strokeColor: BLUE,
    });
    const note = API.createElement({
      type: "stickynote",
      x: 300,
      boundElements: [{ type: "text", id: "note-label" }],
    });
    const label = API.createElement({
      type: "text",
      id: "note-label",
      text: "abc",
      fontSize,
      fontFamily,
      containerId: note.id,
      strokeColor: note.strokeColor,
      textStyles: [{ start: 0, end: 3, color: RED, italic: true }],
    });
    setScene([source, note, label], [source]);
    act(() => {
      h.app.actionManager.executeAction(actionCopyStyles);
    });
    API.setSelectedElements([getElement(note.id)]);
    act(() => {
      h.app.actionManager.executeAction(actionPasteStyles);
    });

    expect(getElement(note.id).strokeColor).toBe(BLUE);
    expectText(label.id, {
      strokeColor: BLUE,
      textStyles: [{ start: 0, end: 3, italic: true }],
    });
  });

  describe("the stroke picker", () => {
    it("shows the mixed state across a selection with two colors", async () => {
      const text = createText("aaa bbb", [
        { start: 0, end: 3, color: RED },
        { start: 4, end: 7, color: BLUE },
      ]);
      setScene([text]);
      const editor = await editWithSelection(0, 7);

      expect(getStrokeTrigger().classList).toContain("is-mixed");
      expect(getStrokeTrigger().title).toContain("Mixed");

      act(() => {
        editor.setSelectionRange(4, 7);
        h.app.text.textEditorSession!.setSelection({
          start: 4,
          end: 7,
          direction: "none",
        });
      });
      expect(getStrokeTrigger().classList).not.toContain("is-mixed");
      expect(getStrokeTrigger().style.getPropertyValue("--swatch-color")).toBe(
        BLUE,
      );
    });

    it("shows a selected text's range colors as mixed, and a single one as itself", () => {
      const partly = createText("aaa bbb", [{ start: 0, end: 3, color: RED }]);
      setScene([partly]);
      expect(getStrokeTrigger().classList).toContain("is-mixed");

      const all = createText("aaa", [{ start: 0, end: 3, color: RED }]);
      setScene([all]);
      expect(getStrokeTrigger().classList).not.toContain("is-mixed");
      expect(getStrokeTrigger().style.getPropertyValue("--swatch-color")).toBe(
        RED,
      );
    });

    it("shows the ink the characters show: a range color equal to the stroke isn't mixed", async () => {
      const text = API.createElement({
        type: "text",
        text: "abcdef",
        fontSize,
        fontFamily,
        strokeColor: RED,
        textStyles: [{ start: 0, end: 3, color: RED }],
      });
      setScene([text]);
      expect(getStrokeTrigger().classList).not.toContain("is-mixed");
      expect(getStrokeTrigger().style.getPropertyValue("--swatch-color")).toBe(
        RED,
      );

      // and over a selection across both while editing
      await editWithSelection(1, 6);
      expect(getStrokeTrigger().classList).not.toContain("is-mixed");
      expect(getStrokeTrigger().style.getPropertyValue("--swatch-color")).toBe(
        RED,
      );
    });

    it("shows one ink across texts, one red through its ranges and one through its stroke", () => {
      const ranged = createText("abc", [{ start: 0, end: 3, color: RED }]);
      const stroked = API.createElement({
        type: "text",
        text: "def",
        y: 100,
        fontSize,
        fontFamily,
        strokeColor: RED,
      });
      setScene([ranged, stroked]);
      expect(getStrokeTrigger().classList).not.toContain("is-mixed");
      expect(getStrokeTrigger().style.getPropertyValue("--swatch-color")).toBe(
        RED,
      );
    });

    it("counts a selected RTL text's stroke", () => {
      const ranged = createText("abc", [{ start: 0, end: 3, color: RED }]);
      const rtl = API.createElement({
        type: "text",
        text: "שלום",
        y: 100,
        fontSize,
        fontFamily,
        strokeColor: BLUE,
      });
      setScene([ranged, rtl]);
      expect(getStrokeTrigger().classList).toContain("is-mixed");
    });

    it("shows a plain text's stroke as before", () => {
      setScene([createText("abc")]);
      expect(getStrokeTrigger().classList).not.toContain("is-mixed");
      expect(getStrokeTrigger().style.getPropertyValue("--swatch-color")).toBe(
        h.state.currentItemStrokeColor,
      );
    });
  });
});
