import React from "react";

import {
  FONT_FAMILY,
  KEYS,
  deriveStylesPanelMode,
  getFontString,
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
  NonDeletedExcalidrawElement,
  TextStyles,
} from "@excalidraw/element/types";

import {
  TEXT_HIGHLIGHT_PICKS,
  actionChangeTextHighlight,
} from "../../actions/actionTextStyles";
import { getTextStyleToolbarState } from "../../actions/textStyleState";
import { Excalidraw } from "../../index";
import { exportScene } from "../../scene/export";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { getTextEditor } from "../queries/dom";
import { act, fireEvent, render, waitFor } from "../test-utils";

const { h } = window;

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const YELLOW = TEXT_HIGHLIGHT_PICKS[1];
const GREEN = TEXT_HIGHLIGHT_PICKS[2];

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

const getElement = <T extends ExcalidrawElement = ExcalidrawTextElement>(
  id: string,
) => h.app.scene.getElement(id) as NonDeleted<T>;

const createText = (text: string, textStyles?: TextStyles, x = 0) =>
  API.createElement({
    type: "text",
    text,
    x,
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

const highlight = (color?: string | null) => {
  act(() => {
    h.app.actionManager.executeAction(
      actionChangeTextHighlight,
      "ui",
      color === undefined ? {} : { color },
    );
  });
};

const select = (
  editor: HTMLTextAreaElement,
  start: number,
  end: number = start,
) => {
  act(() => {
    editor.setSelectionRange(start, end);
    // (the editor reports selection moves a frame later)
    h.app.text.textEditorSession!.setSelection({
      start,
      end,
      direction: "none",
    });
  });
};

const getHighlightTrigger = () =>
  document.querySelector<HTMLButtonElement>(
    '.color-picker__button[data-openpopup="textHighlight"]',
  );

/** the SVG `<g>` of the text `id` */
const exportTextGroup = async (id: string) => {
  const svg = await exportScene({
    type: "svg",
    data: {
      elements: h.elements as NonDeletedExcalidrawElement[],
      appState: { viewBackgroundColor: "#ffffff" },
      files: {},
    },
    config: { canvasBackgroundColor: false },
  });
  return svg.querySelector(`g[data-id="${id}"]`)!;
};

describe("text highlight (§10)", () => {
  beforeAll(() => {
    // radix popovers (the color picker) need a ResizeObserver; jsdom has none
    (global as any).ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    charWidth.clearCache(getFontString({ fontSize, fontFamily }));
    setCustomTextMetricsProvider({
      getLineWidth: (text, font) =>
        text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
    });
  });

  afterEach(() => {
    setCustomTextMetricsProvider(undefined);
    charWidth.clearCache(getFontString({ fontSize, fontFamily }));
  });

  describe("changeTextHighlight", () => {
    it("highlights all of a selected text as one undo step, without re-laying it out", () => {
      const text = createText("hello", [{ start: 0, end: 2, bold: true }]);
      setScene([text]);
      const before = getElement(text.id);
      const undoSteps = h.history.undoStack.length;

      highlight(YELLOW);
      expect(getElement(text.id)).toMatchObject({
        textStyles: [
          { start: 0, end: 2, bold: true, highlight: YELLOW },
          { start: 2, end: 5, highlight: YELLOW },
        ],
        // paint-only
        width: before.width,
        height: before.height,
      });
      expect(h.history.undoStack.length).toBe(undoSteps + 1);

      Keyboard.undo();
      expect(getElement(text.id).textStyles).toEqual(text.textStyles);
    });

    it("removes a highlight with null or transparent, writing null when nothing's left", () => {
      const text = createText("abc", [{ start: 0, end: 3, highlight: GREEN }]);
      setScene([text]);
      highlight("transparent");
      expect(getElement(text.id).textStyles).toBe(null);

      highlight(YELLOW);
      highlight(null);
      expect(getElement(text.id).textStyles).toBe(null);
    });

    it("never writes the key when removing a highlight from unstyled text", () => {
      const text = createText("abc");
      setScene([text]);
      const undoSteps = h.history.undoStack.length;
      highlight(null);
      expect("textStyles" in getElement(text.id)).toBe(false);
      expect(h.history.undoStack.length).toBe(undoSteps);
    });

    it("is an appState-only update without a color", () => {
      const text = createText("abc");
      setScene([text]);
      const undoSteps = h.history.undoStack.length;
      act(() => {
        h.app.actionManager.executeAction(actionChangeTextHighlight, "ui", {
          openPopup: "textHighlight",
        });
      });
      expect(h.state.openPopup).toBe("textHighlight");
      // the picker's popup is open
      expect(document.querySelector(".color-picker-content")).not.toBe(null);
      expect("textStyles" in getElement(text.id)).toBe(false);
      expect(h.history.undoStack.length).toBe(undoSteps);
    });

    it("highlights only the editor's selection while editing, as one undo step on submit", async () => {
      const text = createText("hello world");
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      select(editor, 6, 11);
      const undoSteps = h.history.undoStack.length;

      highlight(YELLOW);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 6, end: 11, highlight: YELLOW },
      ]);
      expect(h.history.undoStack.length).toBe(undoSteps);

      Keyboard.exitTextEditor(editor);
      expect(h.history.undoStack.length).toBe(undoSteps + 1);
      Keyboard.undo();
      expect(hasTextStyles(getElement(text.id).textStyles)).toBe(false);
    });

    it("highlights what's typed next at a collapsed caret", async () => {
      const text = createText("ab");
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      select(editor, 2);

      highlight(YELLOW);
      expect(h.app.text.textEditorSession!.typingStyle).toEqual({
        highlight: YELLOW,
      });
      editor.value = "abcd";
      editor.setSelectionRange(4, 4);
      fireEvent.input(editor);
      Keyboard.exitTextEditor(editor);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 2, end: 4, highlight: YELLOW },
      ]);
    });

    it("highlights a selected container's label, which renders it", async () => {
      const container = API.createElement({
        type: "rectangle",
        width: 200,
        height: 60,
        boundElements: [{ type: "text", id: "label" }],
      });
      const label = API.createElement({
        type: "text",
        id: "label",
        text: "abc",
        fontSize,
        fontFamily,
        containerId: container.id,
        textAlign: "center",
        verticalAlign: "middle",
      });
      setScene([container, label], [container]);

      highlight(YELLOW);
      expect(getElement(label.id).textStyles).toEqual([
        { start: 0, end: 3, highlight: YELLOW },
      ]);
      const group = await exportTextGroup(label.id);
      expect(group.firstElementChild!.tagName).toBe("rect");
      expect(group.firstElementChild!.getAttribute("fill")).toBe(YELLOW);
      expect(group.querySelector("text")).not.toBe(null);
    });

    it("highlights a selected sticky note's label, which renders it", async () => {
      const note = API.createElement({
        type: "stickynote",
        boundElements: [{ type: "text", id: "note-label" }],
        created: null,
      });
      const label = API.createElement({
        type: "text",
        id: "note-label",
        text: "abc",
        fontSize: 28,
        fontFamily,
        containerId: note.id,
        strokeColor: note.strokeColor,
        textAlign: "center",
        verticalAlign: "middle",
      });
      setScene([note, label], [note]);

      highlight(GREEN);
      expect(getElement(label.id).textStyles).toEqual([
        { start: 0, end: 3, highlight: GREEN },
      ]);
      const group = await exportTextGroup(label.id);
      expect(group.firstElementChild!.tagName).toBe("rect");
      expect(group.firstElementChild!.getAttribute("fill")).toBe(GREEN);
    });

    it("leaves text with RTL characters alone", () => {
      const text = createText("שלום");
      setScene([text]);
      highlight(YELLOW);
      expect("textStyles" in getElement(text.id)).toBe(false);
    });
  });

  describe("the highlight picker", () => {
    it("is hidden without a text to style, and on RTL text", () => {
      setScene([API.createElement({ type: "rectangle" })]);
      expect(getHighlightTrigger()).toBe(null);
      setScene([createText("שלום")]);
      expect(getHighlightTrigger()).toBe(null);
    });

    it("shows no highlight as the transparent swatch, and highlights from its top picks", () => {
      const text = createText("abc");
      setScene([text]);
      const trigger = getHighlightTrigger()!;
      expect(trigger.classList).toContain("is-transparent");
      expect(trigger.title).toBe("Highlight");

      const container = trigger.closest(".color-picker-container")!;
      fireEvent.click(
        container.querySelector(`[data-testid="color-top-pick-${YELLOW}"]`)!,
      );
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 3, highlight: YELLOW },
      ]);
      expect(
        getHighlightTrigger()!.style.getPropertyValue("--swatch-color"),
      ).toBe(YELLOW);
    });

    /** a click as a browser makes it: the top pick takes the focus */
    const clickTopPick = async (
      type: "textHighlight" | "elementStroke",
      color: string,
    ) => {
      // (the editor listens for presses from the frame after it opens)
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const pick = document
        .querySelector(`.color-picker__button[data-openpopup="${type}"]`)!
        .closest(".color-picker-container")!
        .querySelector<HTMLButtonElement>(
          `[data-testid="color-top-pick-${color}"]`,
        )!;
      fireEvent.pointerDown(pick);
      pick.focus();
      fireEvent.pointerUp(pick);
      fireEvent.click(pick);
    };

    it("gives the focus back to the editor after a top pick at a collapsed caret", async () => {
      expect(deriveStylesPanelMode(h.app.editorInterface)).toBe("full");
      const text = createText("abc");
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      editor.focus();
      select(editor, 3);

      // only sets the typing style: no scene update refocuses the editor
      await clickTopPick("textHighlight", YELLOW);
      expect(h.app.text.textEditorSession!.typingStyle).toEqual({
        highlight: YELLOW,
      });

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
      expect(getElement(text.id).textStyles).toEqual([
        { start: 3, end: 4, highlight: YELLOW },
      ]);
    });

    it("gives the focus back to the editor after a top pick that changes nothing", async () => {
      const text = createText("hello world", [
        { start: 0, end: 5, highlight: YELLOW },
      ]);
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      editor.focus();
      select(editor, 0, 5);

      await clickTopPick("textHighlight", YELLOW);
      await waitFor(() => expect(document.activeElement).toBe(editor));
      expect(editor.selectionStart).toBe(0);
      expect(editor.selectionEnd).toBe(5);
      Keyboard.exitTextEditor(editor);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 5, highlight: YELLOW },
      ]);
    });

    it("shows the mixed state across a selection with two highlights", async () => {
      const text = createText("aaa bbb", [
        { start: 0, end: 3, highlight: YELLOW },
        { start: 4, end: 7, highlight: GREEN },
      ]);
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();

      select(editor, 0, 7);
      expect(getHighlightTrigger()!.classList).toContain("is-mixed");
      expect(getHighlightTrigger()!.title).toBe("Highlight (Mixed)");

      select(editor, 4, 7);
      expect(getHighlightTrigger()!.classList).not.toContain("is-mixed");
      expect(
        getHighlightTrigger()!.style.getPropertyValue("--swatch-color"),
      ).toBe(GREEN);
      Keyboard.exitTextEditor(editor);
    });

    it("shows the mixed state across selected texts with different highlights", () => {
      const a = createText("ab", [{ start: 0, end: 2, highlight: YELLOW }]);
      const b = createText("cd", [{ start: 0, end: 2, highlight: GREEN }], 100);
      setScene([a, b]);
      expect(getTextStyleToolbarState(h.app)!.highlight).toEqual({
        mixed: true,
      });
      expect(getHighlightTrigger()!.classList).toContain("is-mixed");
    });
  });
});
