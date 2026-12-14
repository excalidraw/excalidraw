import React from "react";

import {
  DEFAULT_STICKY_NOTE_SIZE,
  FONT_FAMILY,
  KEYS,
  deriveStylesPanelMode,
  getFontString,
  getRunFontString,
} from "@excalidraw/common";
import {
  charWidth,
  getStickyNoteLayout,
  hasTextStyles,
  redrawTextBoundingBox,
  setCustomTextMetricsProvider,
  updateStickyNoteLayout,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawStickyNoteElement,
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { activeEyeDropperAtom } from "../components/EyeDropper";
import { editorJotaiStore } from "../editor-jotai";
import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { Keyboard } from "../tests/helpers/ui";
import { getTextEditor } from "../tests/queries/dom";
import { act, fireEvent, render, waitFor } from "../tests/test-utils";

import {
  actionToggleTextBold,
  actionToggleTextItalic,
  actionToggleTextUnderline,
} from "./actionTextStyles";
import {
  getTextStyleStateOfElements,
  getTextStyleToolbarState,
} from "./textStyleState";

const { h } = window;

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

/** char widths are cached per font string, whatever the provider */
const clearCharWidths = () => {
  for (const size of [fontSize, 28]) {
    charWidth.clearCache(getFontString({ fontSize: size, fontFamily }));
    charWidth.clearCache(
      getRunFontString({ fontSize: size, fontFamily, bold: true }),
    );
  }
};

const getElement = <T extends ExcalidrawElement = ExcalidrawTextElement>(
  id: string,
) => h.app.scene.getElement(id) as NonDeleted<T>;

const createText = (
  text: string,
  opts: { textStyles?: TextStyles; x?: number } = {},
) =>
  API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    ...opts,
  }) as NonDeleted<ExcalidrawTextElement>;

/** sets the scene (captured, as undo's baseline) and the selection */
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

describe("text style toggle actions", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    clearCharWidths();
    // weight-aware, so bold measuring can't pass vacuously (§15)
    setCustomTextMetricsProvider({
      getLineWidth: (text, font) =>
        text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
    });
  });

  afterEach(() => {
    setCustomTextMetricsProvider(undefined);
    clearCharWidths();
  });

  it("bolds all of a selected text as one undo step, which undo restores", () => {
    const text = createText("hello");
    setScene([text]);
    const undoSteps = h.history.undoStack.length;

    API.executeAction(actionToggleTextBold);

    expect(getElement(text.id)).toMatchObject({
      textStyles: [{ start: 0, end: 5, bold: true }],
      width: 5 * 15,
    });
    expect(h.history.undoStack.length).toBe(undoSteps + 1);

    Keyboard.undo();
    expect(hasTextStyles(getElement(text.id).textStyles)).toBe(false);
    expect(getElement(text.id).width).toBe(text.width);

    Keyboard.redo();
    expect(getElement(text.id).textStyles).toEqual([
      { start: 0, end: 5, bold: true },
    ]);
  });

  it("styles only the editor's selection while editing, with no undo step until submit", async () => {
    const text = createText("hello world");
    setScene([text]);
    Keyboard.keyPress(KEYS.ENTER);
    const editor = await getTextEditor();
    const undoSteps = h.history.undoStack.length;

    editor.setSelectionRange(2, 5);
    API.executeAction(actionToggleTextBold);
    expect(getElement(text.id).textStyles).toEqual([
      { start: 2, end: 5, bold: true },
    ]);
    expect(h.history.undoStack.length).toBe(undoSteps);
    expect(getTextStyleToolbarState(h.app)).toMatchObject({ bold: "on" });

    Keyboard.exitTextEditor(editor);
    expect(getElement(text.id).textStyles).toEqual([
      { start: 2, end: 5, bold: true },
    ]);
    expect(h.history.undoStack.length).toBe(undoSteps + 1);
  });

  it("turns a style that's on everywhere off, writing null", () => {
    const text = createText("hello", {
      textStyles: [{ start: 0, end: 5, italic: true, underline: true }],
    });
    setScene([text]);

    API.executeAction(actionToggleTextItalic);
    expect(getElement(text.id).textStyles).toEqual([
      { start: 0, end: 5, underline: true },
    ]);

    API.executeAction(actionToggleTextUnderline);
    expect(getElement(text.id).textStyles).toBe(null);
  });

  it("turns a mixed style on over every selected text", () => {
    const bold = createText("abc", {
      textStyles: [{ start: 0, end: 3, bold: true }],
    });
    const partly = createText("abcd", {
      x: 100,
      textStyles: [{ start: 1, end: 2, bold: true }],
    });
    const plain = createText("xy", { x: 200 });
    setScene([bold, partly, plain]);

    expect(getTextStyleToolbarState(h.app)).toMatchObject({
      bold: "mixed",
      italic: "off",
      rtl: false,
    });

    API.executeAction(actionToggleTextBold);
    expect(getElement(bold.id).textStyles).toBe(bold.textStyles);
    expect(getElement(partly.id).textStyles).toEqual([
      { start: 0, end: 4, bold: true },
    ]);
    expect(getElement(plain.id).textStyles).toEqual([
      { start: 0, end: 2, bold: true },
    ]);
    expect(getTextStyleToolbarState(h.app)).toMatchObject({ bold: "on" });
  });

  it("reports value keys and mixed values across texts", () => {
    const a = createText("ab", {
      textStyles: [{ start: 0, end: 2, color: "#f00" }],
    });
    const b = createText("cd", {
      textStyles: [{ start: 0, end: 2, color: "#f00", fontScale: 2 }],
    });
    expect(getTextStyleStateOfElements([a, b])).toMatchObject({
      color: { mixed: false, value: "#f00" },
      fontScale: { mixed: true },
      highlight: { mixed: false, value: undefined },
    });
    expect(getTextStyleStateOfElements([])).toBe(null);
  });

  it("leaves text with RTL characters alone", () => {
    const rtl = createText("שלום");
    setScene([rtl]);
    expect(getTextStyleToolbarState(h.app)).toMatchObject({ rtl: true });

    API.executeAction(actionToggleTextBold);
    expect("textStyles" in getElement(rtl.id)).toBe(false);

    const ltr = createText("hi", { x: 100 });
    setScene([rtl, ltr]);
    expect(getTextStyleToolbarState(h.app)).toMatchObject({
      rtl: false,
      bold: "off",
    });
    API.executeAction(actionToggleTextBold);
    expect("textStyles" in getElement(rtl.id)).toBe(false);
    expect(getElement(ltr.id).textStyles).toEqual([
      { start: 0, end: 2, bold: true },
    ]);
  });

  it("normalizes text that isn't NFC before styling it", () => {
    const text = createText("café x");
    setScene([text]);

    API.executeAction(actionToggleTextUnderline);
    expect(getElement(text.id)).toMatchObject({
      originalText: "café x",
      text: "café x",
      textStyles: [{ start: 0, end: 6, underline: true }],
    });
  });

  it("keeps the styles between non-NFC graphemes when normalizing", () => {
    // "abc" is italic, between two decomposed "é"
    const text = createText("x");
    setScene([
      {
        ...text,
        text: "e\u0301abce\u0301",
        originalText: "e\u0301abce\u0301",
        textStyles: [{ start: 2, end: 5, italic: true }],
      },
    ]);

    API.executeAction(actionToggleTextBold);
    expect(getElement(text.id)).toMatchObject({
      originalText: "\u00e9abc\u00e9",
      textStyles: [
        { start: 0, end: 1, bold: true },
        { start: 1, end: 4, bold: true, italic: true },
        { start: 4, end: 5, bold: true },
      ],
    });
  });

  it("never writes the key when a toggle changes nothing", () => {
    const text = createText("hello");
    setScene([]);
    API.executeAction(actionToggleTextBold);
    expect(h.elements).toEqual([]);

    setScene([text]);
    API.executeAction(actionToggleTextBold);
    API.executeAction(actionToggleTextBold);
    expect(getElement(text.id).textStyles).toBe(null);
  });

  it("grows a bound label's container when bolding wraps the label", () => {
    const container = API.createElement({
      type: "rectangle",
      width: 100,
      height: 50,
      boundElements: [{ type: "text", id: "label" }],
    });
    const label = API.createElement({
      type: "text",
      id: "label",
      text: "aaaa bbbb",
      fontSize,
      fontFamily,
      containerId: container.id,
      textAlign: "center",
      verticalAlign: "middle",
    }) as NonDeleted<ExcalidrawTextElement>;
    setScene([container, label], [container]);
    act(() => {
      redrawTextBoundingBox(
        getElement(label.id),
        getElement(container.id),
        h.app.scene,
      );
    });
    // (fits on one line: 9 chars × 10 in 100 − 2 × 5 padding)
    expect(getElement(label.id).text).toBe("aaaa bbbb");
    expect(getElement(container.id).height).toBe(50);

    API.executeAction(actionToggleTextBold);

    const bolded = getElement(label.id);
    expect(bolded.textStyles).toEqual([{ start: 0, end: 9, bold: true }]);
    expect(bolded.text).toBe("aaaa\nbbbb");
    expect(bolded.height).toBe(2 * fontSize * bolded.lineHeight);
    expect(getElement(container.id).height).toBeGreaterThan(50);
    expect(getElement(container.id).height).toBeGreaterThanOrEqual(
      bolded.height + 10,
    );
  });

  it("refits a sticky note's label when bolding it", () => {
    const note = API.createElement({
      type: "stickynote",
      width: DEFAULT_STICKY_NOTE_SIZE,
      height: DEFAULT_STICKY_NOTE_SIZE,
      baseHeight: DEFAULT_STICKY_NOTE_SIZE,
      boundElements: [{ type: "text", id: "note-label" }],
    }) as NonDeleted<ExcalidrawStickyNoteElement>;
    const label = API.createElement({
      type: "text",
      id: "note-label",
      // 14 chars × 10 × 28/20 = 196 fits the 218 the note leaves; bold doesn't
      text: "abcdefghijklmn",
      fontSize: 28,
      fontFamily,
      containerId: note.id,
      textAlign: "center",
      verticalAlign: "middle",
    }) as NonDeleted<ExcalidrawTextElement>;
    setScene([note, label], [note]);
    act(() => {
      updateStickyNoteLayout(
        getElement<ExcalidrawStickyNoteElement>(note.id),
        h.app.scene,
      );
    });
    const before = getElement(label.id);
    expect(before.text).toBe("abcdefghijklmn");
    expect(before.fontSize).toBe(28);

    API.executeAction(actionToggleTextBold);

    const after = getElement(label.id);
    expect(after.textStyles).toEqual([{ start: 0, end: 14, bold: true }]);
    // the fit is redone with bold widths
    expect(after.width).toBeLessThanOrEqual(DEFAULT_STICKY_NOTE_SIZE - 32);
    expect([after.text, after.fontSize]).not.toEqual([before.text, 28]);
    const expected = getStickyNoteLayout(
      getElement<ExcalidrawStickyNoteElement>(note.id),
      after,
    );
    expect(after).toMatchObject({
      text: expected.text!.text,
      fontSize: expected.text!.fontSize,
      width: expected.text!.width,
      height: expected.text!.height,
    });
    expect(getElement(note.id).height).toBe(expected.container.height);
  });

  describe("in the properties panel", () => {
    const getToggle = (key: string) =>
      document.querySelector<HTMLButtonElement>(
        `[data-testid="textStyle-${key}"]`,
      )!;

    it("shows a style some selected texts have as mixed, and turns it on", () => {
      const bold = createText("abc", {
        textStyles: [{ start: 0, end: 3, bold: true }],
      });
      const plain = createText("xyz", { x: 100 });
      setScene([bold, plain]);

      expect(getToggle("bold").getAttribute("aria-pressed")).toBe("mixed");
      expect(getToggle("bold").classList.contains("is-mixed")).toBe(true);
      expect(getToggle("italic").getAttribute("aria-pressed")).toBe("false");

      fireEvent.click(getToggle("bold"));
      expect(getElement(plain.id).textStyles).toEqual([
        { start: 0, end: 3, bold: true },
      ]);
      expect(getToggle("bold").getAttribute("aria-pressed")).toBe("true");
      expect(getToggle("bold").classList.contains("active")).toBe(true);

      fireEvent.click(getToggle("strikethrough"));
      expect(getElement(bold.id).textStyles).toEqual([
        { start: 0, end: 3, bold: true, strikethrough: true },
      ]);
    });

    it("shows the toggles for a container's label", () => {
      const container = API.createElement({
        type: "rectangle",
        boundElements: [{ type: "text", id: "label" }],
      });
      const label = API.createElement({
        type: "text",
        id: "label",
        text: "abc",
        containerId: container.id,
      });
      setScene([container, label], [container]);
      expect(getToggle("underline").getAttribute("aria-pressed")).toBe("false");
    });

    it("hides the toggles without a text to style", () => {
      setScene([API.createElement({ type: "rectangle" })]);
      expect(getToggle("bold")).toBe(null);
    });

    it("disables the toggles on text with RTL characters", () => {
      setScene([createText("שלום")]);
      expect(getToggle("bold").disabled).toBe(true);
      expect(getToggle("bold").title).toBe(
        "Text styles aren't available for text with right-to-left characters",
      );
    });

    it("follows the editor's selection while editing", async () => {
      const text = createText("hello world", {
        textStyles: [{ start: 0, end: 5, italic: true }],
      });
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();

      act(() => {
        editor.setSelectionRange(0, 5);
        h.app.text.textEditorSession!.setSelection({
          start: 0,
          end: 5,
          direction: "none",
        });
      });
      expect(getToggle("italic").getAttribute("aria-pressed")).toBe("true");

      act(() => {
        editor.setSelectionRange(3, 8);
        h.app.text.textEditorSession!.setSelection({
          start: 3,
          end: 8,
          direction: "none",
        });
      });
      expect(getToggle("italic").getAttribute("aria-pressed")).toBe("mixed");

      fireEvent.click(getToggle("bold"));
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 3, italic: true },
        { start: 3, end: 5, italic: true, bold: true },
        { start: 5, end: 8, bold: true },
      ]);
      expect(getToggle("bold").getAttribute("aria-pressed")).toBe("true");
      Keyboard.exitTextEditor(editor);
    });

    it("gives the focus back to the editor after a toggle at a collapsed caret", async () => {
      expect(deriveStylesPanelMode(h.app.editorInterface)).toBe("full");
      const text = createText("abc");
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      editor.focus();
      editor.setSelectionRange(3, 3);

      // a click as a browser makes it: the button takes the focus
      // (the editor listens for presses from the frame after it opens)
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const bold = getToggle("bold");
      fireEvent.pointerDown(bold);
      bold.focus();
      fireEvent.pointerUp(bold);
      fireEvent.click(bold);
      expect(h.app.text.textEditorSession!.typingStyle).toEqual({ bold: true });

      await waitFor(() => expect(document.activeElement).toBe(editor));
      expect(editor.selectionStart).toBe(3);
      expect(editor.selectionEnd).toBe(3);
      // keys go to the editor, not to the canvas's shortcuts
      fireEvent.keyDown(document.activeElement!, { key: KEYS.R });
      expect(h.state.activeTool.type).toBe("selection");

      editor.value = "abcd";
      editor.setSelectionRange(4, 4);
      fireEvent.input(editor);
      Keyboard.exitTextEditor(editor);
      expect(getElement(text.id)).toMatchObject({
        originalText: "abcd",
        textStyles: [{ start: 3, end: 4, bold: true }],
      });
    });
  });

  describe("shortcuts", () => {
    const withCtrl = (key: string, shift = false) =>
      Keyboard.withModifierKeys({ ctrl: true, shift }, () => {
        Keyboard.keyPress(key);
      });

    it("Cmd+B bolds all of a selected text on the canvas, as one undo step", () => {
      const text = createText("hello");
      setScene([text]);
      const undoSteps = h.history.undoStack.length;

      withCtrl(KEYS.B);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 5, bold: true },
      ]);
      expect(h.history.undoStack.length).toBe(undoSteps + 1);

      Keyboard.undo();
      expect(hasTextStyles(getElement(text.id).textStyles)).toBe(false);
    });

    it("Cmd+U and Cmd+I style a selected container's label", () => {
      const container = API.createElement({
        type: "rectangle",
        width: 200,
        height: 100,
        boundElements: [{ type: "text", id: "label" }],
      });
      const label = API.createElement({
        type: "text",
        id: "label",
        text: "abc",
        fontSize,
        fontFamily,
        containerId: container.id,
      });
      setScene([container, label], [container]);

      withCtrl(KEYS.U);
      withCtrl(KEYS.I);
      expect(getElement(label.id).textStyles).toEqual([
        { start: 0, end: 3, underline: true, italic: true },
      ]);
      expect(editorJotaiStore.get(activeEyeDropperAtom)).toBe(null);
    });

    it("leaves Cmd+B, I and U alone without a text to style", () => {
      const rectangle = API.createElement({ type: "rectangle" });
      setScene([rectangle]);
      withCtrl(KEYS.B);
      withCtrl(KEYS.U);
      expect("textStyles" in getElement(rectangle.id)).toBe(false);
      expect(h.history.undoStack.length).toBe(1);
    });

    it("Cmd+I with nothing selected still opens the eye dropper", () => {
      setScene([createText("hello")], []);
      withCtrl(KEYS.I);
      expect(editorJotaiStore.get(activeEyeDropperAtom)).not.toBe(null);
    });

    it("Cmd+I with a text selected italicizes it instead of opening the eye dropper", () => {
      const text = createText("hello");
      setScene([text]);
      withCtrl(KEYS.I);
      expect(editorJotaiStore.get(activeEyeDropperAtom)).toBe(null);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 5, italic: true },
      ]);
    });

    it("Cmd+Shift+X strikes a selected text through on the canvas (Shift+X isn't cut)", () => {
      const text = createText("hello");
      setScene([text]);
      withCtrl(KEYS.X, true);
      expect(getElement(text.id).isDeleted).toBe(false);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 5, strikethrough: true },
      ]);
      // (CapsLock on: the key comes lower-cased with Shift)
      fireEvent.keyDown(document, { key: "x", ctrlKey: true, shiftKey: true });
      expect(getElement(text.id).textStyles).toBe(null);
      // plain Cmd+X still cuts
      withCtrl(KEYS.X);
      expect(getElement(text.id).isDeleted).toBe(true);
    });

    it("Cmd+B in the editor bolds only the selection, and prevents the browser's", async () => {
      const text = createText("hello world");
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      const undoSteps = h.history.undoStack.length;

      editor.setSelectionRange(2, 5);
      expect(fireEvent.keyDown(editor, { key: KEYS.B, ctrlKey: true })).toBe(
        false,
      );
      expect(getElement(text.id).textStyles).toEqual([
        { start: 2, end: 5, bold: true },
      ]);
      expect(h.history.undoStack.length).toBe(undoSteps);

      editor.setSelectionRange(0, 11);
      expect(
        fireEvent.keyDown(editor, {
          key: KEYS.X,
          ctrlKey: true,
          shiftKey: true,
        }),
      ).toBe(false);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 2, strikethrough: true },
        { start: 2, end: 5, bold: true, strikethrough: true },
        { start: 5, end: 11, strikethrough: true },
      ]);

      Keyboard.exitTextEditor(editor);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 2, strikethrough: true },
        { start: 2, end: 5, bold: true, strikethrough: true },
        { start: 5, end: 11, strikethrough: true },
      ]);
      expect(h.history.undoStack.length).toBe(undoSteps + 1);
    });

    it("a collapsed Cmd+I in the editor italicizes what's typed next", async () => {
      const text = createText("ab");
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();

      editor.setSelectionRange(2, 2);
      fireEvent.keyDown(editor, { key: KEYS.I, ctrlKey: true });
      expect(editorJotaiStore.get(activeEyeDropperAtom)).toBe(null);
      editor.value = "abcd";
      editor.setSelectionRange(4, 4);
      fireEvent.input(editor);
      Keyboard.exitTextEditor(editor);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 2, end: 4, italic: true },
      ]);
    });
  });
});
