import React from "react";

import {
  CODES,
  FONT_FAMILY,
  KEYS,
  getFontFamilyString,
  getLineHeight,
} from "@excalidraw/common";
import {
  charWidth,
  getBoundTextMaxWidth,
  getTextElementLayout,
  measureTextElement,
  setCustomTextMetricsProvider,
  wrapTextElement,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import {
  actionChangeFontSize,
  actionDecreaseFontSize,
  actionIncreaseFontSize,
} from "../../actions/actionProperties";
import {
  getFontScalePatch,
  getRangeFontSize,
  getSteppedFontSize,
} from "../../actions/textFontSize";
import { Excalidraw } from "../../index";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import { setTextEditorMode } from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard, Pointer, UI } from "../helpers/ui";
import { getTextEditor } from "../queries/dom";
import { act, fireEvent, render, waitFor } from "../test-utils";

const { h } = window;

const mouse = new Pointer("mouse");

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const lineHeight = getLineHeight(fontFamily);

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

const clearCharWidths = () =>
  charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));

const getElement = <T extends ExcalidrawElement = ExcalidrawTextElement>(
  id: string,
) => h.app.scene.getElement(id) as NonDeleted<T>;

/** a text measured with its styles (`API.createElement` sizes it 100x100) */
const createText = (text: string, textStyles?: TextStyles) => {
  const element = API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    textStyles,
  }) as NonDeleted<ExcalidrawTextElement>;
  return {
    ...element,
    ...measureTextElement(
      element,
      element.text,
      element.originalText,
      element.textStyles,
    ),
  };
};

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

const pickFontSize = (size: number) => {
  act(() => {
    h.app.actionManager.executeAction(actionChangeFontSize, "ui", size);
  });
};

/** Cmd+Shift+> (1) or Cmd+Shift+< (-1) in the editor */
const stepFontSize = (editor: HTMLTextAreaElement, direction: 1 | -1) => {
  fireEvent.keyDown(editor, {
    key: direction > 0 ? KEYS.CHEVRON_RIGHT : KEYS.CHEVRON_LEFT,
    ctrlKey: true,
    shiftKey: true,
  });
};

const getCheckedFontSize = () =>
  document
    .querySelector<HTMLInputElement>('input[name="font-size"]:checked')
    ?.getAttribute("data-testid") ?? null;

describe("range font size helpers", () => {
  it("shows a stored scale as the size it was picked as", () => {
    // 16 / 28 is stored as 0.571
    expect(getRangeFontSize(28, 0.571)).toBe(16);
    expect(getRangeFontSize(20, 1.4)).toBe(28);
    expect(getRangeFontSize(20)).toBe(20);
    expect(getRangeFontSize(20, 1.23)).toBeCloseTo(24.6);
  });

  it("makes the patch for a size: a clamped scale, or none at the base", () => {
    expect(getFontScalePatch(28, 20)).toEqual({ fontScale: 1.4 });
    expect(getFontScalePatch(16, 28)).toEqual({ fontScale: 0.571 });
    expect(getFontScalePatch(20, 20)).toEqual({ fontScale: null });
    expect(getFontScalePatch(200, 20)).toEqual({ fontScale: 4 });
    expect(getFontScalePatch(1, 20)).toEqual({ fontScale: 0.25 });
  });

  it("steps through the presets, then by 10%", () => {
    expect(getSteppedFontSize(20, 1)).toBe(28);
    expect(getSteppedFontSize(21, 1)).toBe(28);
    expect(getSteppedFontSize(36, 1)).toBe(40);
    expect(getSteppedFontSize(20, -1)).toBe(16);
    expect(getSteppedFontSize(21, -1)).toBe(20);
    expect(getSteppedFontSize(16, -1)).toBe(15);
  });
});

describe("per-range font size (§11)", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    clearCharWidths();
    // weight- and size-aware, so size tests can't pass vacuously (§15)
    setCustomTextMetricsProvider({
      getLineWidth: (text, font) =>
        text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
    });
  });

  afterEach(() => {
    setCustomTextMetricsProvider(undefined);
    clearCharWidths();
  });

  describe("layout", () => {
    it("lays a scaled run's line out taller", () => {
      const text = createText("aa\nbb", [{ start: 3, end: 5, fontScale: 2 }]);
      expect(text.height).toBe(3 * fontSize * lineHeight);
      expect(text.width).toBe(40);
    });

    it("keeps the ratios on a corner resize", () => {
      const styles: TextStyles = [{ start: 3, end: 5, fontScale: 2 }];
      const text = createText("aa\nbb", styles);
      setScene([text]);

      UI.resize(text, "se", [text.width, text.height]);

      const resized = getElement(text.id);
      expect(resized.fontSize).toBeCloseTo(2 * fontSize);
      // the scale is relative to the element's size: nothing to rewrite
      expect(resized.textStyles).toEqual(styles);
      expect(resized.height / resized.fontSize).toBeCloseTo(
        text.height / text.fontSize,
      );
      // and the canvas lays it out at that height, the scaled line at 2x
      const layout = getTextElementLayout(resized)!;
      expect(layout.height).toBeCloseTo(resized.height);
      expect(layout.lines[1].fontSize).toBeCloseTo(2 * resized.fontSize);
    });

    it("keeps a narrowed container wide enough for a label's largest run", () => {
      const container = API.createElement({
        type: "rectangle",
        width: 200,
        height: 100,
        boundElements: [{ type: "text", id: "label" }],
      });
      const label = API.createElement({
        type: "text",
        id: "label",
        text: "aWa",
        fontSize,
        fontFamily,
        containerId: container.id,
        textAlign: "center",
        verticalAlign: "middle",
        textStyles: [{ start: 1, end: 2, bold: true, fontScale: 4 }],
      });
      setScene([container, label], [container]);

      UI.resize(container, "e", [-195, 0]);

      const resized = getElement(container.id);
      const resizedLabel = getElement(label.id);
      // the bold W at 80px is 60 wide, plus the padding on both sides
      expect(resized.width).toBe(70);
      expect(resizedLabel.width).toBeLessThanOrEqual(
        getBoundTextMaxWidth(resized, resizedLabel),
      );
      expect(resizedLabel.x).toBeGreaterThanOrEqual(resized.x);
      expect(resizedLabel.x + resizedLabel.width).toBeLessThanOrEqual(
        resized.x + resized.width,
      );
    });

    it("narrows a container to its unstyled label's widest character, as before", () => {
      const container = API.createElement({
        type: "rectangle",
        width: 200,
        height: 100,
        boundElements: [{ type: "text", id: "label" }],
      });
      const label = API.createElement({
        type: "text",
        id: "label",
        text: "aWa",
        fontSize,
        fontFamily,
        containerId: container.id,
        textAlign: "center",
        verticalAlign: "middle",
      });
      setScene([container, label], [container]);

      UI.resize(container, "e", [-195, 0]);

      expect(getElement(container.id).width).toBe(20);
      expect(getElement(label.id).width).toBe(10);
    });
  });

  describe("click to caret", () => {
    it("puts the caret on the line clicked, below a taller line", async () => {
      // lines 100, 25 and 25 high: "bb" is at y 100-125
      const text = createText("aa\nbb\ncc", [
        { start: 0, end: 2, fontScale: 4 },
      ]);
      setScene([text]);

      mouse.clickAt(text.x + 5, text.y + 112.5);
      const editor = await getTextEditor();
      expect(editor.selectionStart).toBe(3);
      expect(editor.selectionEnd).toBe(3);
    });

    it("puts the caret by the run's own font within the line", async () => {
      // "a" is 40 wide at 80px, "b" 10 at 20px
      const text = createText("aabb", [{ start: 0, end: 2, fontScale: 4 }]);
      setScene([text]);

      mouse.clickAt(text.x + 45, text.y + 50);
      expect((await getTextEditor()).selectionStart).toBe(1);
    });

    it("puts the caret by a smaller run's font after a larger run", async () => {
      // "a" is 40 wide at 80px, "b" 10 at 20px: 92 is nearest 90, after a "b"
      const text = createText("aabb", [{ start: 0, end: 2, fontScale: 4 }]);
      setScene([text]);

      mouse.clickAt(text.x + 92, text.y + 50);
      expect((await getTextEditor()).selectionStart).toBe(3);
    });

    it("keeps a click past a soft-wrapped line's end on that line", async () => {
      // wraps at 50 as "aaa" (its " " dropped, 30-40) and "bbb"
      const element = API.createElement({
        type: "text",
        text: "aaa bbb",
        fontSize,
        fontFamily,
        textStyles: [{ start: 4, end: 7, underline: true }],
      }) as NonDeleted<ExcalidrawTextElement>;
      const wrapped = wrapTextElement(
        element,
        element.originalText,
        element.textStyles,
        50,
      );
      expect(wrapped).toBe("aaa\nbbb");
      const text = {
        ...element,
        text: wrapped,
        autoResize: false,
        width: 50,
        height: 2 * fontSize * lineHeight,
      };
      setScene([text]);

      // the textarea can't show a caret after the dropped " " (offset 4) at
      // the end of the first line: it goes before it
      mouse.clickAt(text.x + 45, text.y + 12.5);
      const editor = await getTextEditor();
      expect(editor.selectionStart).toBe(3);
      expect(editor.selectionEnd).toBe(3);
    });
  });

  describe("caret on screen", () => {
    // lines 100, 25 and 25 high as drawn: "cc" is at y 125-150; the textarea
    // shows every line in the base font, 25 high: "cc" at y 50-75
    const textWithTallFirstLine = () =>
      createText("aa\nbb\ncc", [{ start: 0, end: 2, fontScale: 4 }]);

    /** keyboard zoom keeps the caret's middle where it is on screen */
    const expectZoomAnchoredAt = (
      target: HTMLElement,
      id: string,
      caretX: number,
      caretY: number,
    ) => {
      // (only when on screen: give the canvas a size)
      act(() => {
        h.setState({ width: 800, height: 400 });
      });
      const getCaretViewportCoords = () => {
        const { x, y } = getElement(id);
        const { scrollX, scrollY, zoom } = h.state;
        return [
          (x + caretX + scrollX) * zoom.value,
          (y + caretY + scrollY) * zoom.value,
        ];
      };
      const [x, y] = getCaretViewportCoords();
      for (const code of [CODES.EQUAL, CODES.EQUAL, CODES.MINUS]) {
        const zoom = h.state.zoom.value;
        fireEvent.keyDown(target, { code, ctrlKey: true });
        expect(h.state.zoom.value).not.toBe(zoom);
        const [nextX, nextY] = getCaretViewportCoords();
        expect(nextX).toBeCloseTo(x);
        expect(nextY).toBeCloseTo(y);
      }
    };

    it("is on the caret's line as the textarea shows it, in one font", async () => {
      const text = textWithTallFirstLine();
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      act(() => {
        // "aa\nbb\nc|c"
        editor.setSelectionRange(7, 7);
      });

      expectZoomAnchoredAt(editor, text.id, 10, 62.5);
    });

    it("is on the caret's line of the drawn layout in the rich editor, below a taller line", async () => {
      setTextEditorMode("rich");
      try {
        const text = textWithTallFirstLine();
        setScene([text]);
        Keyboard.keyPress(KEYS.ENTER);
        await waitFor(() =>
          expect(findTextEditorSurface(document)).not.toBe(null),
        );
        const surface = findTextEditorSurface(document)!;
        await waitFor(() => expect(document.activeElement).toBe(surface.el));
        act(() => {
          surface.setSelection(7, 7);
        });

        expectZoomAnchoredAt(surface.el, text.id, 10, 137.5);
      } finally {
        setTextEditorMode("textarea");
      }
    });
  });

  describe("the size picker while editing", () => {
    it("sizes the editor's selection, as one undo step with the edit on submit", async () => {
      const text = createText("hello world");
      setScene([text]);
      const editor = await editWithSelection(6, 11);
      const undoSteps = h.history.undoStack.length;

      pickFontSize(28);
      const sized = getElement(text.id);
      expect(sized.fontSize).toBe(fontSize);
      expect(sized.textStyles).toEqual([{ start: 6, end: 11, fontScale: 1.4 }]);
      // laid out with it: the line is 1.4x as tall
      expect(sized.height).toBeCloseTo(28 * lineHeight);
      // the default for new text stays, and nothing is recorded yet
      expect(h.state.currentItemFontSize).not.toBe(28);
      expect(h.history.undoStack.length).toBe(undoSteps);

      Keyboard.exitTextEditor(editor);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 6, end: 11, fontScale: 1.4 },
      ]);
      expect(h.history.undoStack.length).toBe(undoSteps + 1);

      Keyboard.undo();
      expect(getElement(text.id).textStyles ?? null).toBe(null);
      expect(getElement(text.id).height).toBeCloseTo(fontSize * lineHeight);
    });

    it("clears a range's scale when it's picked at the base size", async () => {
      const text = createText("hello world", [
        { start: 0, end: 11, fontScale: 2 },
      ]);
      setScene([text]);
      await editWithSelection(0, 5);

      pickFontSize(fontSize);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 5, end: 11, fontScale: 2 },
      ]);
    });

    it("clamps the scale to [0.25, 4]", async () => {
      const text = createText("hello world");
      setScene([text]);
      await editWithSelection(0, 5);

      pickFontSize(1000);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 5, fontScale: 4 },
      ]);
      pickFontSize(1);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 5, fontScale: 0.25 },
      ]);
    });

    it("sizes the whole element at a collapsed caret, as before", async () => {
      const text = createText("hello world");
      setScene([text]);
      const editor = await editWithSelection(3, 3);

      pickFontSize(28);
      expect(getElement(text.id).fontSize).toBe(28);
      expect(h.state.currentItemFontSize).toBe(28);
      Keyboard.exitTextEditor(editor);
      expect("textStyles" in getElement(text.id)).toBe(false);
    });

    it("sizes the whole element, keeping its ranges' ratios, when all of it is selected", async () => {
      const styles: TextStyles = [{ start: 0, end: 5, fontScale: 2 }];
      const text = createText("hello world", styles);
      setScene([text]);
      await editWithSelection(0, 11);

      pickFontSize(28);
      expect(getElement(text.id).fontSize).toBe(28);
      expect(getElement(text.id).textStyles).toEqual(styles);
      expect(getElement(text.id).height).toBeCloseTo(56 * lineHeight);
    });

    it("shows the selection's size, and no size when it's mixed", async () => {
      const text = createText("hello world", [
        { start: 0, end: 5, fontScale: 1.4 },
      ]);
      setScene([text]);
      // outside editing: the element's size, as before
      expect(getCheckedFontSize()).toBe("fontSize-medium");

      await editWithSelection(0, 5);
      expect(getCheckedFontSize()).toBe("fontSize-large");

      act(() => {
        h.app.text.textEditorSession!.setSelection({
          start: 3,
          end: 8,
          direction: "none",
        });
      });
      expect(getCheckedFontSize()).toBe(null);

      // all of it selected: the element's size again
      act(() => {
        h.app.text.textEditorSession!.setSelection({
          start: 0,
          end: 11,
          direction: "none",
        });
      });
      expect(getCheckedFontSize()).toBe("fontSize-medium");
    });

    it("sizes the selection from the panel, and shows it", async () => {
      const text = createText("hello world");
      setScene([text]);
      await editWithSelection(0, 5);

      fireEvent.click(
        document.querySelector('[data-testid="fontSize-veryLarge"]')!,
      );
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 5, fontScale: 1.8 },
      ]);
      expect(getCheckedFontSize()).toBe("fontSize-veryLarge");
    });

    it("gives the focus back to the editor after a pick that changes nothing", async () => {
      // at 100px, a range at the smallest scale (0.25) shows 25: picking 16
      // is clamped to the scale it has
      const styles: TextStyles = [{ start: 0, end: 5, fontScale: 0.25 }];
      const text = API.createElement({
        type: "text",
        text: "hello world",
        fontSize: 100,
        fontFamily,
        textStyles: styles,
      });
      setScene([text]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      editor.focus();
      act(() => {
        editor.setSelectionRange(0, 5);
        h.app.text.textEditorSession!.setSelection({
          start: 0,
          end: 5,
          direction: "none",
        });
      });
      // (the editor listens for presses from the frame after it opens)
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

      expect(getCheckedFontSize()).toBe(null);
      const small = document.querySelector<HTMLInputElement>(
        '[data-testid="fontSize-small"]',
      )!;
      fireEvent.pointerDown(small);
      small.focus();
      fireEvent.pointerUp(small);
      fireEvent.click(small);
      await waitFor(() => expect(document.activeElement).toBe(editor));
      expect(editor.selectionStart).toBe(0);
      expect(editor.selectionEnd).toBe(5);
      expect(getElement(text.id).textStyles).toEqual(styles);
    });

    it("picks a sticky note label's range against the note's font size", async () => {
      const note = API.createElement({
        type: "stickynote",
        boundElements: [{ type: "text", id: "note-label" }],
        created: null,
      });
      const label = API.createElement({
        type: "text",
        id: "note-label",
        text: "hello world",
        fontSize: 28,
        fontFamily,
        containerId: note.id,
        strokeColor: note.strokeColor,
        textAlign: "center",
        verticalAlign: "middle",
      });
      setScene([note, label], [note]);
      act(() => {
        h.app.scene.mutateElement(getElement(label.id), {
          baseFontSize: 28,
        });
      });
      const noteHeight = getElement(note.id).height;
      await editWithSelection(0, 5);
      const fittedSize = getElement(label.id).fontSize;

      pickFontSize(36);
      const sized = getElement(label.id);
      expect(sized.textStyles).toEqual([
        { start: 0, end: 5, fontScale: 1.286 },
      ]);
      // refit: the label fits the note, with the range at its scale
      // refit: the label's fitted size goes down to make room for the
      // larger range, which keeps its scale of it
      expect(sized.fontSize).toBeLessThan(fittedSize);
      const layout = getTextElementLayout(sized)!;
      expect(layout.lines[0].fontSize).toBeCloseTo(1.286 * sized.fontSize);
      expect(layout.height).toBeCloseTo(sized.height);
      expect(getElement(note.id).height).toBe(noteHeight);
      expect(getCheckedFontSize()).toBe("fontSize-veryLarge");
    });

    it("grows a container for a label's larger range", async () => {
      const container = API.createElement({
        type: "rectangle",
        width: 200,
        height: 40,
        boundElements: [{ type: "text", id: "label" }],
      });
      const label = API.createElement({
        type: "text",
        id: "label",
        text: "hello world",
        fontSize,
        fontFamily,
        containerId: container.id,
        textAlign: "center",
        verticalAlign: "middle",
      });
      setScene([container, label], [container]);
      await editWithSelection(0, 5);
      const before = getElement(container.id).height;

      pickFontSize(36);
      expect(getElement(label.id).height).toBeCloseTo(36 * lineHeight);
      expect(getElement(container.id).height).toBeGreaterThan(before);
      expect(getElement(container.id).height).toBeGreaterThanOrEqual(
        getElement(label.id).height,
      );
    });

    it("sizes the whole of a text with RTL characters", async () => {
      const text = createText("abc שלום");
      setScene([text]);
      await editWithSelection(0, 2);

      pickFontSize(28);
      expect(getElement(text.id).fontSize).toBe(28);
      expect("textStyles" in getElement(text.id)).toBe(false);
    });
  });

  describe("the font size shortcuts while editing", () => {
    it("step the selection through the presets, then by 10%", async () => {
      const text = createText("hello world");
      setScene([text]);
      const editor = await editWithSelection(0, 5);
      const scaleOf = () => getElement(text.id).textStyles?.[0]?.fontScale;

      stepFontSize(editor, 1);
      expect(scaleOf()).toBe(1.4);
      stepFontSize(editor, 1);
      expect(scaleOf()).toBe(1.8);
      // past the last preset: 36 * 1.1, rounded
      stepFontSize(editor, 1);
      expect(scaleOf()).toBe(2);
      expect(getElement(text.id).fontSize).toBe(fontSize);

      stepFontSize(editor, -1);
      expect(scaleOf()).toBe(1.8);
      stepFontSize(editor, -1);
      stepFontSize(editor, -1);
      expect(getElement(text.id).textStyles ?? null).toBe(null);
      stepFontSize(editor, -1);
      expect(scaleOf()).toBe(0.8);
      // below the first preset: 16 / 1.1, rounded
      stepFontSize(editor, -1);
      expect(scaleOf()).toBe(0.75);
    });

    it("step a mixed selection from its largest size up and its smallest down", async () => {
      const text = createText("hello world", [
        { start: 0, end: 5, fontScale: 1.4 },
        { start: 6, end: 11, fontScale: 0.8 },
      ]);
      setScene([text]);
      const editor = await editWithSelection(3, 8);

      stepFontSize(editor, 1);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 3, fontScale: 1.4 },
        { start: 3, end: 8, fontScale: 1.8 },
        { start: 8, end: 11, fontScale: 0.8 },
      ]);

      act(() => {
        editor.setSelectionRange(0, 9);
      });
      stepFontSize(editor, -1);
      // from 16, the smallest, down to 15 (16 / 1.1, rounded)
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 9, fontScale: 0.75 },
        { start: 9, end: 11, fontScale: 0.8 },
      ]);
    });

    it("count the size of a line break that sizes an empty line", async () => {
      // the empty line is 36px, from the "\n" at 3 that ends it
      const text = createText("ab\n\ncd", [
        { start: 3, end: 4, fontScale: 1.8 },
      ]);
      setScene([text]);
      const editor = await editWithSelection(1, 5);
      expect(getCheckedFontSize()).toBe(null);

      // from 36, the largest, up to 40 (36 * 1.1, rounded): never smaller
      stepFontSize(editor, 1);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 1, end: 5, fontScale: 2 },
      ]);

      // only the line breaks selected: the empty line's size
      act(() => {
        editor.setSelectionRange(2, 4);
        h.app.text.textEditorSession!.setSelection({
          start: 2,
          end: 4,
          direction: "none",
        });
      });
      stepFontSize(editor, -1);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 1, end: 2, fontScale: 2 },
        { start: 2, end: 4, fontScale: 1.8 },
        { start: 4, end: 5, fontScale: 2 },
      ]);
      expect(getCheckedFontSize()).toBe("fontSize-veryLarge");
    });

    it("stop at the scale's limits", async () => {
      const text = createText("hello world", [
        { start: 0, end: 5, fontScale: 4 },
      ]);
      setScene([text]);
      const editor = await editWithSelection(0, 5);
      const styles = getElement(text.id).textStyles;

      stepFontSize(editor, 1);
      expect(getElement(text.id).textStyles).toBe(styles);
    });

    it("size the whole element at a collapsed caret, as before", async () => {
      const text = createText("hello world");
      setScene([text]);
      const editor = await editWithSelection(3, 3);

      stepFontSize(editor, 1);
      expect(getElement(text.id).fontSize).toBe(fontSize * 1.1);
      expect("textStyles" in getElement(text.id)).toBe(false);
    });

    it("size the whole element through the actions outside editing, as before", () => {
      const text = createText("hello world", [
        { start: 0, end: 5, fontScale: 2 },
      ]);
      setScene([text]);

      act(() => {
        h.app.actionManager.executeAction(actionIncreaseFontSize);
      });
      expect(getElement(text.id).fontSize).toBe(22);
      act(() => {
        h.app.actionManager.executeAction(actionDecreaseFontSize);
      });
      expect(getElement(text.id).fontSize).toBe(20);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 5, fontScale: 2 },
      ]);
    });
  });
});
