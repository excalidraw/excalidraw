import { queryByTestId, queryByText } from "@testing-library/react";
import { vi } from "vitest";

import { pointFrom, pointRotateRads } from "@excalidraw/math";
import {
  getLineHeightInPx,
  getOriginalContainerHeightFromCache,
  isTextElement,
  newElementWith,
} from "@excalidraw/element";

import {
  CODES,
  colorToHex,
  CURSOR_TYPE,
  KEYS,
  FONT_FAMILY,
  TEXT_ALIGN,
  THEME,
  VERTICAL_ALIGN,
  applyDarkModeFilter,
  TEXT_VIEWPORT_PADDING,
  TEXT_MAX_WRAP_WIDTH,
  TEXT_MAX_WRAP_WIDTH_ZOOMED_OUT,
} from "@excalidraw/common";

import type { GlobalPoint, Radians } from "@excalidraw/math";

import type {
  ExcalidrawTextElement,
  ExcalidrawTextElementWithContainer,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { Keyboard, Pointer, UI } from "../tests/helpers/ui";
import { getTextEditor, updateTextEditor } from "../tests/queries/dom";
import { act, render, screen, unmountComponent } from "../tests/test-utils";
import { GlobalTestState } from "../tests/testState";
import {
  fireEvent,
  waitFor,
  mockBoundingClientRect,
  restoreOriginalGetBoundingClientRect,
} from "../tests/test-utils";
import * as dataModule from "../data";
import { actionBindText } from "../actions";
import { actionTextAutoResize } from "../actions/actionTextAutoResize";
import { getTextAutoResizeHandle } from "../textAutoResizeHandle";

import { CARET_FOLLOW_PADDING } from "./textWysiwyg";

const { h } = window;

unmountComponent();

const tab = "    ";
const mouse = new Pointer("mouse");

/**
 * where the editor is placed: its transform's first translate, in px — the
 * text's anchor (its top left, for left-aligned text)
 */
const getEditorOffset = (textarea: HTMLTextAreaElement) => {
  const [, left, top] = textarea.style.transform.match(
    /^translate\((\S+)px, (\S+)px\)/,
  )!;
  return { left: parseFloat(left), top: parseFloat(top) };
};

const exitTextEditorAndAssertSelection = async ({
  editor,
  selectedIds,
  nextText,
}: {
  editor: HTMLTextAreaElement;
  selectedIds: string[];
  nextText?: string;
}) => {
  if (nextText !== undefined) {
    updateTextEditor(editor, nextText);
  }

  Keyboard.exitTextEditor(editor);

  expect(await getTextEditor({ waitForEditor: false })).toBe(null);
  expect(window.h.state.editingTextElement).toBeNull();
  expect(API.getSelectedElements().map((element) => element.id)).toEqual(
    selectedIds,
  );
};

describe("textWysiwyg", () => {
  describe("start text editing", () => {
    const { h } = window;
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      API.setElements([]);
    });

    it("should prefer editing selected text element (non-bindable container present)", async () => {
      const line = API.createElement({
        type: "line",
        width: 100,
        height: 0,
        points: [pointFrom(0, 0), pointFrom(100, 0)],
      });
      const textSize = 20;
      const text = API.createElement({
        type: "text",
        text: "ola",
        x: line.width / 2 - textSize / 2,
        y: -textSize / 2,
        width: textSize,
        height: textSize,
      });
      API.setElements([text, line]);

      API.setSelectedElements([text]);

      Keyboard.keyPress(KEYS.ENTER);

      expect(h.state.editingTextElement?.id).toBe(text.id);
      expect(
        (h.state.editingTextElement as ExcalidrawTextElement).containerId,
      ).toBe(null);
    });

    it("should prefer editing selected text element (bindable container present)", async () => {
      const container = API.createElement({
        type: "rectangle",
        width: 100,
        boundElements: [],
      });
      const textSize = 20;

      const boundText = API.createElement({
        type: "text",
        text: "ola",
        x: container.width / 2 - textSize / 2,
        y: container.height / 2 - textSize / 2,
        width: textSize,
        height: textSize,
        containerId: container.id,
      });

      const boundText2 = API.createElement({
        type: "text",
        text: "ola",
        x: container.width / 2 - textSize / 2,
        y: container.height / 2 - textSize / 2,
        width: textSize,
        height: textSize,
        containerId: container.id,
      });

      API.setElements([container, boundText, boundText2]);

      API.updateElement(container, {
        boundElements: [{ type: "text", id: boundText.id }],
      });

      API.setSelectedElements([boundText2]);

      Keyboard.keyPress(KEYS.ENTER);

      expect(h.state.editingTextElement?.id).toBe(boundText2.id);
    });

    it("should not create bound text on ENTER if text exists at container center", () => {
      const container = API.createElement({
        type: "rectangle",
        width: 100,
      });
      const textSize = 20;
      const text = API.createElement({
        type: "text",
        text: "ola",
        x: container.width / 2 - textSize / 2,
        y: container.height / 2 - textSize / 2,
        width: textSize,
        height: textSize,
        containerId: container.id,
      });
      API.updateElement(container, {
        boundElements: [{ type: "text", id: text.id }],
      });

      API.setElements([container, text]);

      API.setSelectedElements([container]);

      Keyboard.keyPress(KEYS.ENTER);

      expect(h.state.editingTextElement?.id).toBe(text.id);
    });

    it("should edit existing bound text on ENTER even if higher z-index unbound text exists at container center", () => {
      const container = API.createElement({
        type: "rectangle",
        width: 100,
        boundElements: [],
      });
      const textSize = 20;

      const boundText = API.createElement({
        type: "text",
        text: "ola",
        x: container.width / 2 - textSize / 2,
        y: container.height / 2 - textSize / 2,
        width: textSize,
        height: textSize,
        containerId: container.id,
      });

      const boundText2 = API.createElement({
        type: "text",
        text: "ola",
        x: container.width / 2 - textSize / 2,
        y: container.height / 2 - textSize / 2,
        width: textSize,
        height: textSize,
        containerId: container.id,
      });

      API.setElements([container, boundText, boundText2]);

      API.updateElement(container, {
        boundElements: [{ type: "text", id: boundText.id }],
      });

      API.setSelectedElements([container]);

      Keyboard.keyPress(KEYS.ENTER);

      expect(h.state.editingTextElement?.id).toBe(boundText.id);
    });

    it("should edit text under cursor when clicked with text tool", async () => {
      const text = API.createElement({
        type: "text",
        text: "ola",
        x: 60,
        y: 0,
        width: 100,
        height: 100,
      });

      API.setElements([text]);
      UI.clickTool("text");

      mouse.clickAt(text.x + 50, text.y + 50);

      const editor = await getTextEditor();

      expect(editor).not.toBe(null);
      expect(h.state.editingTextElement?.id).toBe(text.id);
      expect(h.elements.length).toBe(1);
    });

    it("should vertically center newly created text on the cursor when clicked with text tool", async () => {
      API.setAppState({
        currentItemFontFamily: FONT_FAMILY.Cascadia,
        currentItemFontSize: 40,
      });
      UI.clickTool("text");

      mouse.clickAt(120, 80);

      const editor = await getTextEditor();
      const text = h.elements[0] as ExcalidrawTextElement;
      const lineHeightPx = getLineHeightInPx(text.fontSize, text.lineHeight);

      expect(editor).not.toBe(null);
      expect(text.y + lineHeightPx / 2).toBe(80);
    });

    it("should snap newly created text top-left to the current grid cell when clicked with text tool in grid mode", async () => {
      API.setAppState({
        currentItemFontFamily: FONT_FAMILY.Cascadia,
        currentItemFontSize: 40,
        gridModeEnabled: true,
        gridSize: 24,
      });
      UI.clickTool("text");

      mouse.clickAt(113, 86);

      const editor = await getTextEditor();
      const text = h.elements[0] as ExcalidrawTextElement;

      expect(editor).not.toBe(null);
      expect(text.x).toBe(96);
      expect(text.y).toBe(72);
    });

    it.each([
      { type: "rectangle", fromX: 220, toX: 380, y: 230 },
      { type: "rectangle", fromX: 380, toX: 220, y: 230 },
      { type: "rectangle", fromX: 350, toX: 510, y: 300 },
      { type: "ellipse", fromX: 350, toX: 510, y: 300 },
      { type: "diamond", fromX: 350, toX: 510, y: 300 },
      { type: "rectangle", fromX: 350, toX: 190, y: 300 },
      { type: "rectangle", fromX: 365, toX: 525, y: 300 },
    ] as const)(
      "should set a fixed text width when dragging inside a $type from $fromX to $toX",
      async ({ type, fromX, toX, y }) => {
        const container = API.createElement({
          type,
          x: 100,
          y: 100,
          width: 500,
          height: 400,
        });
        API.setElements([container]);
        UI.clickTool("text");

        mouse.downAt(fromX, y);
        for (let i = 1; i <= 4; i++) {
          mouse.moveTo(fromX + ((toX - fromX) * i) / 4, y);
        }
        mouse.upAt(toX, y);

        const editor = await getTextEditor();
        const originalText =
          "A label long enough to wrap within the dragged width";
        updateTextEditor(editor, originalText);
        Keyboard.exitTextEditor(editor);

        const text = h.elements[1] as ExcalidrawTextElement;
        expect(text.autoResize).toBe(false);
        expect(text.width).toBe(160);
        expect(text.x).toBe(Math.min(fromX, toX));
        expect(text.y).toBe(y);
        expect(text.containerId).toBe(null);
        expect(text.textAlign).toBe(TEXT_ALIGN.LEFT);
        expect(text.originalText).toBe(originalText);
        expect(text.text).toContain("\n");
        expect(container.boundElements).toBe(null);
      },
    );

    it.each([0, 10])(
      "should bind text on a center click with %s pixels of pointer movement",
      async (deltaX) => {
        const container = API.createElement({
          type: "rectangle",
          x: 100,
          y: 100,
          width: 500,
          height: 400,
        });
        API.setElements([container]);
        UI.clickTool("text");

        mouse.downAt(350, 300);
        expect(h.elements).toEqual([container]);
        expect(await getTextEditor({ waitForEditor: false })).toBe(null);
        // the pending click keeps advertising the bind until it resolves
        expect(h.state.textToolHover).toEqual({
          type: "container",
          elementId: container.id,
        });
        mouse.moveTo(350 + deltaX, 300);
        mouse.upAt(350 + deltaX, 300);

        const editor = await getTextEditor();
        updateTextEditor(editor, "Label");
        Keyboard.exitTextEditor(editor);

        const text = h.elements[1] as ExcalidrawTextElement;
        expect(text.containerId).toBe(container.id);
        expect(text.textAlign).toBe(TEXT_ALIGN.CENTER);
        expect(text.verticalAlign).toBe(VERTICAL_ALIGN.MIDDLE);
        expect(container.boundElements).toEqual([
          { id: text.id, type: "text" },
        ]);
      },
    );

    it("should not resize a small shape when dragging text from its center", async () => {
      const container = API.createElement({
        type: "rectangle",
        x: 100,
        y: 100,
        width: 10,
        height: 10,
      });
      API.setElements([container]);
      UI.clickTool("text");

      mouse.downAt(105, 105);
      mouse.moveTo(185, 105);
      mouse.moveTo(265, 105);
      mouse.upAt(265, 105);

      const editor = await getTextEditor();
      updateTextEditor(editor, "Free text");
      Keyboard.exitTextEditor(editor);

      expect(container.width).toBe(10);
      expect(container.height).toBe(10);
      expect(container.boundElements).toBe(null);
      const text = h.elements[1] as ExcalidrawTextElement;
      expect(text.containerId).toBe(null);
      expect(text.autoResize).toBe(false);
      expect(text.width).toBe(160);
    });

    it("should cancel a pending center click when switching tools", async () => {
      const container = API.createElement({ type: "rectangle" });
      API.setElements([container]);
      UI.clickTool("text");

      mouse.downAt(50, 50);
      Keyboard.keyPress(KEYS.ESCAPE);
      mouse.upAt(50, 50);

      expect(h.elements).toEqual([container]);
      expect(container.boundElements).toBe(null);
      expect(await getTextEditor({ waitForEditor: false })).toBe(null);
    });

    it("should clear binding highlights when a locked text tool starts a center drag", async () => {
      const container = API.createElement({
        type: "rectangle",
        width: 500,
        height: 400,
      });
      API.setElements([container]);
      API.setAppState({ zoom: { value: 2 as typeof h.state.zoom.value } });
      UI.clickTool("text");
      UI.clickTool("lock");

      mouse.moveTo(500, 400);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: container.id,
      });
      mouse.downAt(500, 400);
      // At 200% zoom the drag threshold is inside the center snap radius.
      mouse.moveTo(515, 400);
      mouse.moveTo(545, 400);
      expect(h.state.newElement?.type).toBe("text");
      expect(h.state.textToolHover).toBe(null);
      mouse.moveTo(660, 400);
      mouse.upAt(660, 400);

      const editor = await getTextEditor();
      updateTextEditor(editor, "Free text");
      Keyboard.exitTextEditor(editor);
      const text = h.elements[1] as ExcalidrawTextElement;
      expect(text.width).toBe(80);
      expect(text.containerId).toBe(null);
      expect(text.autoResize).toBe(false);
      expect(h.state.activeTool.type).toBe("text");
    });

    it("should set a fixed text width when ctrl/cmd-dragging at a shape's center", async () => {
      const container = API.createElement({
        type: "rectangle",
        x: 100,
        y: 100,
        width: 500,
        height: 400,
        backgroundColor: "#a5d8ff",
      });
      API.setElements([container]);
      UI.clickTool("text");

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        mouse.downAt(350, 300);
        for (let i = 1; i <= 4; i++) {
          mouse.moveTo(350 + i * 20, 300);
        }
        mouse.upAt(430, 300);
      });

      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello");
      Keyboard.exitTextEditor(editor);

      const text = h.elements[1] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(false);
      // one-sided from the origin (alt would resize from the center, as it
      // does for any tool)
      expect(text.width).toBe(80);
      expect(text.x).toBe(350);
      expect(text.containerId).toBe(null);
      expect(container.boundElements).toBe(null);
    });

    it.each([
      { location: "canvas", locked: false },
      { location: "canvas", locked: true },
      { location: "container center", locked: false },
      { location: "container center", locked: true },
    ])(
      "should redraw dashed text bounds while dragging from $location (tool locked: $locked)",
      async ({ location, locked }) => {
        if (location === "container center") {
          API.setElements([
            API.createElement({
              type: "rectangle",
              x: 100,
              y: 100,
              width: 500,
              height: 400,
            }),
          ]);
        }
        UI.clickTool("text");
        if (locked) {
          UI.clickTool("lock");
        }

        const context = GlobalTestState.interactiveCanvas.getContext("2d")!;
        const setLineDash = vi.spyOn(context, "setLineDash");
        const strokeRect = vi.spyOn(context, "strokeRect");

        mouse.downAt(350, 300);
        for (const width of [80, 160]) {
          setLineDash.mockClear();
          strokeRect.mockClear();
          mouse.moveTo(350 + width, 300);

          expect(setLineDash).toHaveBeenCalledWith([6, 4]);
          // The outline follows the dragged width, with 4px padding per side.
          expect(strokeRect).toHaveBeenCalledWith(
            expect.any(Number),
            expect.any(Number),
            width + 8,
            33,
          );
        }
        mouse.upAt(510, 300);

        const editor = await getTextEditor();
        updateTextEditor(editor, "Free text");
        Keyboard.exitTextEditor(editor);
        expect(h.state.activeTool.locked).toBe(locked);
        expect(h.state.activeTool.type).toBe(locked ? "text" : "selection");
        setLineDash.mockRestore();
        strokeRect.mockRestore();
      },
    );

    it("should reselect text after exiting wysiwyg with escape", async () => {
      const text = API.createElement({
        type: "text",
        text: "ola",
        x: 60,
        y: 0,
        width: 100,
        height: 100,
      });

      API.setElements([text]);
      API.setSelectedElements([text]);
      UI.clickTool("selection");

      Keyboard.keyPress(KEYS.ENTER);

      const editor = await getTextEditor();

      expect(editor).not.toBe(null);
      expect(h.state.editingTextElement?.id).toBe(text.id);

      await exitTextEditorAndAssertSelection({
        editor,
        selectedIds: [text.id],
      });
    });

    it("should edit selected bound text on single click", async () => {
      const container = API.createElement({
        type: "rectangle",
        width: 160,
        height: 70,
        boundElements: [],
      });
      const text = API.createElement({
        type: "text",
        text: "Hello World!",
        x: container.x + 20,
        y: container.y + 20,
        width: 120,
        height: 25,
        containerId: container.id,
      });

      API.setElements([container, text]);
      API.updateElement(container, {
        boundElements: [{ type: "text", id: text.id }],
      });
      API.setSelectedElements([container]);
      UI.clickTool("selection");

      mouse.clickAt(text.x + 26, text.y + 10);

      const editor = await getTextEditor();

      expect(editor).not.toBe(null);
    });

    it("should not edit selected bound text container when only the container was single-clicked", async () => {
      const container = API.createElement({
        type: "rectangle",
        width: 160,
        height: 70,
        boundElements: [],
      });
      const text = API.createElement({
        type: "text",
        text: "Hello World!",
        x: container.x + 20,
        y: container.y + 20,
        width: 120,
        height: 25,
        containerId: container.id,
      });

      API.setElements([container, text]);
      API.updateElement(container, {
        boundElements: [{ type: "text", id: text.id }],
      });
      API.setSelectedElements([container]);
      UI.clickTool("selection");

      mouse.clickAt(container.x + 5, container.y + 10);

      expect(h.state.editingTextElement).toBe(null);
      expect(await getTextEditor({ waitForEditor: false })).toBe(null);
    });

    // FIXME too flaky. No one knows why.
    it.skip("should bump the version of a labeled arrow when the label is updated", async () => {
      const arrow = UI.createElement("arrow", {
        width: 300,
        height: 0,
      });
      await UI.editText(arrow, "Hello");
      const { version } = arrow;

      await UI.editText(arrow, "Hello\nworld!");

      expect(arrow.version).toEqual(version + 1);
    });
  });

  describe("Test text wrapping", () => {
    const { h } = window;
    const dimensions = { height: 400, width: 800 };

    beforeAll(() => {
      mockBoundingClientRect(dimensions);
    });

    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      // @ts-ignore
      h.app.refreshEditorInterface();

      API.setElements([]);
    });

    afterAll(() => {
      restoreOriginalGetBoundingClientRect();
    });

    it("should keep width when editing a wrapped text", async () => {
      const text = API.createElement({
        type: "text",
        text: "Excalidraw\nEditor",
      });

      API.setElements([text]);

      const prevWidth = text.width;
      const prevHeight = text.height;
      const prevText = text.text;

      // text is wrapped
      UI.resize(text, "e", [-20, 0]);
      expect(text.width).not.toEqual(prevWidth);
      expect(text.height).not.toEqual(prevHeight);
      expect(text.text).not.toEqual(prevText);
      expect(text.autoResize).toBe(false);

      const wrappedWidth = text.width;
      const wrappedHeight = text.height;
      const wrappedText = text.text;

      // edit text
      UI.clickTool("selection");
      mouse.doubleClickAt(text.x + text.width / 2, text.y + text.height / 2);
      const editor = await getTextEditor();
      expect(editor).not.toBe(null);
      expect(h.state.editingTextElement?.id).toBe(text.id);
      expect(h.elements.length).toBe(1);

      const nextText = `${wrappedText} is great!`;
      updateTextEditor(editor, nextText);
      Keyboard.exitTextEditor(editor);

      expect(h.elements[0].width).toEqual(wrappedWidth);
      expect(h.elements[0].height).toBeGreaterThan(wrappedHeight);

      // remove all texts and then add it back editing
      updateTextEditor(editor, "");
      updateTextEditor(editor, nextText);
      Keyboard.exitTextEditor(editor);

      expect(h.elements[0].width).toEqual(wrappedWidth);
    });

    it("should restore original text after unwrapping a wrapped text", async () => {
      const originalText = "Excalidraw\neditor\nis great!";
      const text = API.createElement({
        type: "text",
        text: originalText,
      });
      API.setElements([text]);

      // wrap
      UI.resize(text, "e", [-40, 0]);
      // enter text editing mode
      UI.clickTool("selection");
      mouse.doubleClickAt(text.x + text.width / 2, text.y + text.height / 2);
      let editor = await getTextEditor();
      Keyboard.exitTextEditor(editor);
      // restore after unwrapping
      UI.resize(text, "e", [40, 0]);
      expect((h.elements[0] as ExcalidrawTextElement).text).toBe(originalText);

      // wrap again and add a new line
      UI.resize(text, "e", [-30, 0]);
      UI.clickTool("selection");
      mouse.doubleClickAt(text.x + text.width / 2, text.y + text.height / 2);
      editor = await getTextEditor();
      updateTextEditor(editor, `${originalText}\nA new line!`);
      Keyboard.exitTextEditor(editor);
      // remove the newly added line
      UI.clickTool("selection");
      mouse.doubleClickAt(text.x + text.width / 2, text.y + text.height / 2);
      editor = await getTextEditor();
      updateTextEditor(editor, originalText);
      Keyboard.exitTextEditor(editor);
      // unwrap
      UI.resize(h.elements[0], "e", [30, 0]);
      // expect the text to be restored the same
      expect((h.elements[0] as ExcalidrawTextElement).text).toBe(originalText);
    });
  });

  describe("Test container-unbound text", () => {
    const { h } = window;
    const dimensions = { height: 400, width: 800 };
    const domRect = (left: number, width: number) => () =>
      ({
        x: left,
        y: 0,
        left,
        top: 0,
        width,
        height: 400,
        right: left + width,
        bottom: 400,
        toJSON: () => {},
      } as DOMRect);
    const dockSidebar = (left: number, width: number) => {
      const root = textarea.closest<HTMLElement>(".excalidraw")!;
      root.getBoundingClientRect = domRect(0, 800);
      const sidebar = document.createElement("div");
      sidebar.className = "sidebar sidebar--docked";
      sidebar.dataset.viewportUi = "side";
      sidebar.dataset.viewportUiName = "sidebar";
      sidebar.getBoundingClientRect = domRect(left, width);
      root.appendChild(sidebar);
      return sidebar;
    };

    let textarea: HTMLTextAreaElement;
    let textElement: ExcalidrawTextElement;

    beforeAll(() => {
      mockBoundingClientRect(dimensions);
    });

    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      // @ts-ignore
      h.app.refreshEditorInterface();

      textElement = UI.createElement("text");

      mouse.clickOn(textElement);
      textarea = await getTextEditor();
    });

    afterAll(() => {
      restoreOriginalGetBoundingClientRect();
    });

    it("should add a tab at the start of the first line", () => {
      textarea.value = "Line#1\nLine#2";
      // cursor: "|Line#1\nLine#2"
      textarea.selectionStart = 0;
      textarea.selectionEnd = 0;
      fireEvent.keyDown(textarea, { key: KEYS.TAB });

      expect(textarea.value).toEqual(`${tab}Line#1\nLine#2`);
      // cursor: "    |Line#1\nLine#2"
      expect(textarea.selectionStart).toEqual(4);
      expect(textarea.selectionEnd).toEqual(4);
    });

    it("should add a tab at the start of the second line", () => {
      textarea.value = "Line#1\nLine#2";
      // cursor: "Line#1\nLin|e#2"
      textarea.selectionStart = 10;
      textarea.selectionEnd = 10;

      fireEvent.keyDown(textarea, { key: KEYS.TAB });

      expect(textarea.value).toEqual(`Line#1\n${tab}Line#2`);

      // cursor: "Line#1\n    Lin|e#2"
      expect(textarea.selectionStart).toEqual(14);
      expect(textarea.selectionEnd).toEqual(14);
    });

    it("should add a tab at the start of the first and second line", () => {
      textarea.value = "Line#1\nLine#2\nLine#3";
      // cursor: "Li|ne#1\nLi|ne#2\nLine#3"
      textarea.selectionStart = 2;
      textarea.selectionEnd = 9;

      fireEvent.keyDown(textarea, { key: KEYS.TAB });

      expect(textarea.value).toEqual(`${tab}Line#1\n${tab}Line#2\nLine#3`);

      // cursor: "    Li|ne#1\n    Li|ne#2\nLine#3"
      expect(textarea.selectionStart).toEqual(6);
      expect(textarea.selectionEnd).toEqual(17);
    });

    it("should remove a tab at the start of the first line", () => {
      textarea.value = `${tab}Line#1\nLine#2`;
      // cursor: "|    Line#1\nLine#2"
      textarea.selectionStart = 0;
      textarea.selectionEnd = 0;

      fireEvent.keyDown(textarea, {
        key: KEYS.TAB,
        shiftKey: true,
      });

      expect(textarea.value).toEqual(`Line#1\nLine#2`);

      // cursor: "|Line#1\nLine#2"
      expect(textarea.selectionStart).toEqual(0);
      expect(textarea.selectionEnd).toEqual(0);
    });

    it("should remove a tab at the start of the second line", () => {
      // cursor: "Line#1\n    Lin|e#2"
      textarea.value = `Line#1\n${tab}Line#2`;
      textarea.selectionStart = 15;
      textarea.selectionEnd = 15;

      fireEvent.keyDown(textarea, {
        key: KEYS.TAB,
        shiftKey: true,
      });

      expect(textarea.value).toEqual(`Line#1\nLine#2`);
      // cursor: "Line#1\nLin|e#2"
      expect(textarea.selectionStart).toEqual(11);
      expect(textarea.selectionEnd).toEqual(11);
    });

    it("should remove a tab at the start of the first and second line", () => {
      // cursor: "    Li|ne#1\n    Li|ne#2\nLine#3"
      textarea.value = `${tab}Line#1\n${tab}Line#2\nLine#3`;
      textarea.selectionStart = 6;
      textarea.selectionEnd = 17;

      fireEvent.keyDown(textarea, {
        key: KEYS.TAB,
        shiftKey: true,
      });

      expect(textarea.value).toEqual(`Line#1\nLine#2\nLine#3`);
      // cursor: "Li|ne#1\nLi|ne#2\nLine#3"
      expect(textarea.selectionStart).toEqual(2);
      expect(textarea.selectionEnd).toEqual(9);
    });

    it("should remove a tab at the start of the second line and cursor stay on this line", () => {
      // cursor: "Line#1\n  |  Line#2"
      textarea.value = `Line#1\n${tab}Line#2`;
      textarea.selectionStart = 9;
      textarea.selectionEnd = 9;
      fireEvent.keyDown(textarea, {
        key: KEYS.TAB,
        shiftKey: true,
      });

      // cursor: "Line#1\n|Line#2"
      expect(textarea.selectionStart).toEqual(7);
    });

    it("should remove partial tabs", () => {
      // cursor: "Line#1\n  Line#|2"
      textarea.value = `Line#1\n  Line#2`;
      textarea.selectionStart = 15;
      textarea.selectionEnd = 15;
      fireEvent.keyDown(textarea, {
        key: KEYS.TAB,
        shiftKey: true,
      });

      expect(textarea.value).toEqual(`Line#1\nLine#2`);
    });

    it("should remove nothing", () => {
      // cursor: "Line#1\n  Li|ne#2"
      textarea.value = `Line#1\nLine#2`;
      textarea.selectionStart = 9;
      textarea.selectionEnd = 9;
      fireEvent.keyDown(textarea, {
        key: KEYS.TAB,
        shiftKey: true,
      });

      expect(textarea.value).toEqual(`Line#1\nLine#2`);
    });

    it("should resize text via shortcuts while in wysiwyg", () => {
      textarea.value = "abc def";
      const origFontSize = textElement.fontSize;
      fireEvent.keyDown(textarea, {
        key: KEYS.CHEVRON_RIGHT,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(textElement.fontSize).toBe(origFontSize * 1.1);

      fireEvent.keyDown(textarea, {
        key: KEYS.CHEVRON_LEFT,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(textElement.fontSize).toBe(origFontSize);
    });

    it.each([
      { label: "Cmd/Ctrl+S", shiftKey: false },
      { label: "Cmd/Ctrl+Shift+S", shiftKey: true },
    ])("should commit text before saving via $label", ({ shiftKey }) => {
      let editingWhenSaved: unknown = "not saved";
      const saveSpy = vi
        .spyOn(dataModule, "saveAsJSON")
        .mockImplementation((async () => {
          editingWhenSaved = h.state.editingTextElement;
          return { fileHandle: null };
        }) as unknown as typeof dataModule.saveAsJSON);

      try {
        fireEvent.keyDown(textarea, { key: KEYS.S, ctrlKey: true, shiftKey });

        expect(saveSpy).toHaveBeenCalledTimes(1);
        expect(editingWhenSaved).toBe(null);
      } finally {
        saveSpy.mockRestore();
      }
    });

    it("zooming via keyboard should zoom canvas", () => {
      expect(h.state.zoom.value).toBe(1);
      fireEvent.keyDown(textarea, {
        code: CODES.MINUS,
        ctrlKey: true,
      });
      expect(h.state.zoom.value).toBe(0.9);
      fireEvent.keyDown(textarea, {
        code: CODES.NUM_SUBTRACT,
        ctrlKey: true,
      });
      expect(h.state.zoom.value).toBe(0.8);
      fireEvent.keyDown(textarea, {
        code: CODES.NUM_ADD,
        ctrlKey: true,
      });
      expect(h.state.zoom.value).toBe(0.9);
      fireEvent.keyDown(textarea, {
        code: CODES.EQUAL,
        ctrlKey: true,
      });
      expect(h.state.zoom.value).toBe(1);
    });

    it("should keep the caret in place when zooming via keyboard", () => {
      // "abc|def", 10px per character
      updateTextEditor(textarea, "abcdef");
      textarea.setSelectionRange(3, 3);
      const getCaretViewportCoords = () => {
        const text = h.elements.find(
          (element) => element.id === textElement.id,
        ) as ExcalidrawTextElement;
        return [
          (text.x + 30 + h.state.scrollX) * h.state.zoom.value,
          (text.y + text.height / 2 + h.state.scrollY) * h.state.zoom.value,
        ];
      };
      const [x, y] = getCaretViewportCoords();

      for (const code of [CODES.EQUAL, CODES.EQUAL, CODES.MINUS, CODES.ZERO]) {
        const zoom = h.state.zoom.value;
        fireEvent.keyDown(textarea, { code, ctrlKey: true });
        expect(h.state.zoom.value).not.toBe(zoom);
        const [nextX, nextY] = getCaretViewportCoords();
        expect(nextX).toBeCloseTo(x);
        expect(nextY).toBeCloseTo(y);
      }
    });

    it("should not cut the editor off at the viewport's edges", async () => {
      Keyboard.exitTextEditor(textarea);
      // already wider than the 800x400 viewport: such a text keeps growing
      const line =
        "Excalidraw is an opensource virtual collaborative whiteboard for sketching hand-drawn like diagrams!";
      const wide = API.createElement({ type: "text", text: line, width: 1000 });
      API.setElements([wide]);
      API.setSelectedElements([wide]);
      Keyboard.keyPress(KEYS.ENTER);
      textarea = await getTextEditor();
      // and taller, too
      updateTextEditor(textarea, `${line}${"\nline".repeat(20)}`);

      // the editor box is the text's: a caret past an edge pans the canvas
      // (see below) instead of scrolling inside a box cut to the viewport
      const text = h.elements[0] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(true);
      expect(text.width).toBe(1000);
      expect(text.height).toBeGreaterThan(400);
      expect(textarea.style.width).toBe(`${text.width}px`);
      expect(parseFloat(textarea.style.height)).toBeCloseTo(text.height * 1.05);
      expect(textarea.style.maxHeight).toBe("");
      Keyboard.exitTextEditor(textarea);
    });

    it("should keep a wrapping editor at its text's exact width", async () => {
      Keyboard.exitTextEditor(textarea);
      // fixed-width, fractionally wide: the editor wraps the text where the
      // canvas does only at the same width (a growing text's editor is a
      // whole px wide instead — see getEditorPlacement)
      const text = {
        ...API.createElement({
          type: "text",
          text: "Hello world",
          width: 98.46,
          textAlign: "center",
        }),
        autoResize: false,
      } as ExcalidrawTextElement;
      API.setElements([text]);
      API.setAppState({ selectedElementIds: { [text.id]: true } });
      Keyboard.keyPress(KEYS.ENTER);
      textarea = await getTextEditor();

      expect(textarea.style.whiteSpace).toBe("pre-wrap");
      expect(textarea.style.width).toBe("98.46px");
      // and centered on the text's center
      expect(textarea.style.transform).toContain("translate(-49.23px, 0px)");
      Keyboard.exitTextEditor(textarea);
    });

    it("should stop a growing text at the view's width and wrap it from there", () => {
      // the 800px wide view, less some room at each side
      const maxWidth = 800 - 2 * TEXT_VIEWPORT_PADDING;
      const line =
        "Excalidraw is an opensource virtual collaborative whiteboard for sketching hand-drawn like diagrams!";
      updateTextEditor(textarea, line);

      let text = h.elements[0] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(false);
      expect(text.width).toBe(maxWidth);
      expect(text.originalText).toBe(line);
      expect(text.text).toContain("\n");
      // the editor wraps along
      expect(textarea.style.whiteSpace).toBe("pre-wrap");
      expect(textarea.style.width).toBe(`${maxWidth}px`);

      // typing on wraps further; the width stays
      const { height } = text;
      updateTextEditor(textarea, `${line} ${line}`);
      text = h.elements[0] as ExcalidrawTextElement;
      expect(text.width).toBe(maxWidth);
      expect(text.height).toBeGreaterThan(height);
    });

    it("should stop a growing text at a width that follows the zoom and a docked sidebar", () => {
      const sidebar = dockSidebar(500, 300);
      API.setAppState({ zoom: { value: 2 as typeof h.state.zoom.value } });

      updateTextEditor(
        textarea,
        "Excalidraw is an opensource virtual collaborative whiteboard",
      );
      // the canvas left of the sidebar, less the room, in scene units
      expect(h.elements[0].width).toBe(
        (800 - 300 - 2 * TEXT_VIEWPORT_PADDING) / 2,
      );
      sidebar.remove();
    });

    it.each([
      // zoomed in: in scene units (the view would allow 980)
      { zoom: 2, width: TEXT_MAX_WRAP_WIDTH },
      // zoomed out: on screen...
      { zoom: 0.5, width: TEXT_MAX_WRAP_WIDTH / 0.5 },
      // ...up to a limit
      { zoom: 0.2, width: TEXT_MAX_WRAP_WIDTH_ZOOMED_OUT },
    ])(
      "should stop a growing text at TEXT_MAX_WRAP_WIDTH, scaled when zoomed out, however wide the view (zoom $zoom)",
      ({ zoom, width }) => {
        API.setAppState({
          width: 2000,
          zoom: { value: zoom as typeof h.state.zoom.value },
        });

        updateTextEditor(
          textarea,
          "Excalidraw is an opensource virtual collaborative whiteboard for sketching hand-drawn like diagrams! ".repeat(
            4,
          ),
        );
        const text = h.elements[0] as ExcalidrawTextElement;
        expect(text.autoResize).toBe(false);
        expect(text.width).toBe(width);
      },
    );

    describe("next to the side panels (desktop)", () => {
      beforeEach(async () => {
        // the 800x400 view is a phone's: make it a desktop's instead
        unmountComponent();
        await render(
          <Excalidraw
            handleKeyboardGlobally={true}
            UIOptions={{ getFormFactor: () => "desktop" }}
          />,
        );
        API.setAppState({ stats: { ...h.state.stats, open: true } });
      });

      const long =
        "Excalidraw is an opensource virtual collaborative whiteboard for sketching hand-drawn like diagrams!";

      /**
       * Types `text` as a new text started at (x, y), with the styles panel
       * at the view's left, up to 216px, and the stats panel from 500px,
       * over the view's top `statsHeight`.
       */
      const typeAt = async (
        x: number,
        y: number,
        text: string,
        statsHeight = 400,
      ) => {
        UI.clickTool("text");
        mouse.clickAt(x, y);
        textarea = await getTextEditor();
        const panel = (name: string) =>
          document.querySelector<HTMLElement>(
            `[data-viewport-ui="side"][data-viewport-ui-name="${name}"]`,
          )!;
        panel("stylesPanel").getBoundingClientRect = domRect(16, 200);
        panel("stats").getBoundingClientRect = () =>
          ({
            ...domRect(500, 204)(),
            height: statsHeight,
            bottom: statsHeight,
          } as DOMRect);
        updateTextEditor(textarea, text);
        // the canvas follows the caret once the update's in the app's state
        await act(() => new Promise((resolve) => setTimeout(resolve)));
        return h.app.scene.getElement(
          h.state.editingTextElement!.id,
        ) as ExcalidrawTextElement;
      };

      it("should keep a text being edited clear of the full styles panel and the stats panel", async () => {
        // starts under the styles panel's right edge
        const text = await typeAt(100, 300, long);
        expect(text.autoResize).toBe(false);
        // it wraps at the canvas between the panels, less the room, and is
        // brought in between them
        expect(text.width).toBe(500 - 216 - 2 * TEXT_VIEWPORT_PADDING);
        expect(text.x + h.state.scrollX).toBeCloseTo(
          216 + TEXT_VIEWPORT_PADDING,
        );
      });

      it("should keep a text being edited clear of the stats panel only beside it", async () => {
        // below it, the text runs on past it
        let text = await typeAt(236, 300, long, 200);
        expect(text.width).toBe(800 - 216 - 2 * TEXT_VIEWPORT_PADDING);
        Keyboard.exitTextEditor(textarea);

        text = await typeAt(236, 100, long, 200);
        expect(text.width).toBe(500 - 216 - 2 * TEXT_VIEWPORT_PADDING);
      });

      it("should pan the canvas while typing only once the caret is under the stats panel", async () => {
        // below it, the caret is in sight
        let text = await typeAt(400, 300, "Excalidraw is", 200);
        expect(text.x + text.width).toBeGreaterThan(500);
        expect(h.state.scrollX).toBe(0);
        Keyboard.exitTextEditor(textarea);

        // under it, it's brought out, with some room to spare
        text = await typeAt(400, 100, "Excalidraw is", 200);
        expect(h.state.scrollX).toBeLessThan(0);
        expect(
          (text.x + text.width + h.state.scrollX) * h.state.zoom.value,
        ).toBeCloseTo(500 - CARET_FOLLOW_PADDING);
      });

      it("should find the caret in a bidirectional line where the browser lays it out", async () => {
        // "א abcdef", a paragraph of its own, goes right to left, as
        // "abcdef א": the caret after the "f" is 60px in (not at the line's
        // left edge, where it'd be if all of it went right to left, nor its
        // right one, as the text's first paragraph goes), which jsdom can't
        // lay out
        const { getBoundingClientRect } = Range.prototype;
        Range.prototype.getBoundingClientRect = function (this: Range) {
          const isRTL =
            this.startContainer.parentElement?.getAttribute("dir") === "rtl";
          return { left: this.collapsed && isRTL ? 60 : 0 } as DOMRect;
        };
        try {
          // from 450px, 80px long: its caret's under the stats panel
          const text = await typeAt(450, 100, "hello\nא abcdef", 200);
          expect(
            (text.x + 60 + h.state.scrollX) * h.state.zoom.value,
          ).toBeCloseTo(500 - CARET_FOLLOW_PADDING);
        } finally {
          Range.prototype.getBoundingClientRect = getBoundingClientRect;
        }
      });
    });

    it("should bring a text that starts wrapping into view, with room at its right edge", async () => {
      Keyboard.exitTextEditor(textarea);
      UI.clickTool("text");
      mouse.clickAt(300, 100);
      textarea = await getTextEditor();
      const { scrollY } = h.state;
      // starts at 300px: it would stop growing well past the right edge
      updateTextEditor(
        textarea,
        "Excalidraw is an opensource virtual collaborative whiteboard for sketching hand-drawn like diagrams!",
      );

      const text = h.app.scene.getElement(
        h.state.editingTextElement!.id,
      ) as ExcalidrawTextElement;
      expect(text.autoResize).toBe(false);
      // as wide as the view less the room at each side, it now fills that
      const zoom = h.state.zoom.value;
      expect((text.x + h.state.scrollX) * zoom).toBeCloseTo(
        TEXT_VIEWPORT_PADDING,
      );
      expect((text.x + text.width + h.state.scrollX) * zoom).toBeCloseTo(
        800 - TEXT_VIEWPORT_PADDING,
      );
      // it fitted vertically already
      expect(h.state.scrollY).toBe(scrollY);
      // and the editor moved along
      expect(getEditorOffset(textarea).left).toBeCloseTo(TEXT_VIEWPORT_PADDING);
    });

    it("should leave the vertical to the caret when a text that starts wrapping is taller than the view", async () => {
      Keyboard.exitTextEditor(textarea);
      UI.clickTool("text");
      mouse.clickAt(300, 100);
      textarea = await getTextEditor();
      const { scrollY } = h.state;
      updateTextEditor(
        textarea,
        `${"line\n".repeat(
          20,
        )}Excalidraw is an opensource virtual collaborative whiteboard for sketching hand-drawn like diagrams!`,
      );

      const text = h.app.scene.getElement(
        h.state.editingTextElement!.id,
      ) as ExcalidrawTextElement;
      expect(text.autoResize).toBe(false);
      expect(text.height).toBeGreaterThan(400);
      // brought in horizontally…
      expect(
        (text.x + text.width + h.state.scrollX) * h.state.zoom.value,
      ).toBeCloseTo(800 - TEXT_VIEWPORT_PADDING);
      // …but not vertically: all of it can't be, and the caret is followed
      // as usual
      expect(h.state.scrollY).toBe(scrollY);
    });

    it("should keep a right-aligned text's right edge where it stops growing", () => {
      API.updateElement(h.elements[0] as ExcalidrawTextElement, {
        textAlign: "right",
      });
      updateTextEditor(textarea, "short");
      const { x, width } = h.elements[0];
      expect((h.elements[0] as ExcalidrawTextElement).textAlign).toBe("right");

      updateTextEditor(
        textarea,
        "Excalidraw is an opensource virtual collaborative whiteboard for sketching hand-drawn like diagrams!",
      );
      const text = h.elements[0] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(false);
      expect(text.x + text.width).toBeCloseTo(x + width);
    });

    it("should pan the canvas instead of scrolling the editor to reveal the caret", () => {
      API.setAppState({ zoom: { value: 2 as typeof h.state.zoom.value } });
      const editorBox = textarea.parentElement!;
      const root = textarea.closest<HTMLElement>(".excalidraw")!;
      const { scrollX, scrollY } = h.state;
      const editorTop = getEditorOffset(textarea).top;

      // what the browser does to reveal a caret below and right of the
      // editor's box (the canvas area)
      editorBox.scrollTop = 120;
      editorBox.scrollLeft = 40;
      fireEvent.scroll(editorBox);

      // the box is put back, and the canvas pans by the same screen
      // distance plus room to spare
      expect(editorBox.scrollTop).toBe(0);
      expect(editorBox.scrollLeft).toBe(0);
      expect(h.state.scrollX).toBe(scrollX - (40 + CARET_FOLLOW_PADDING) / 2);
      expect(h.state.scrollY).toBe(scrollY - (120 + CARET_FOLLOW_PADDING) / 2);
      // with the editor on it
      expect(getEditorOffset(textarea).top).toBe(
        editorTop - (120 + CARET_FOLLOW_PADDING),
      );
      // the reveal never reaches the root
      expect(root.scrollTop).toBe(0);

      // a reveal along one axis pans along that axis only
      const scrolledX = h.state.scrollX;
      editorBox.scrollTop = 30;
      fireEvent.scroll(editorBox);
      expect(h.state.scrollX).toBe(scrolledX);
      expect(h.state.scrollY).toBe(
        scrollY -
          (120 + CARET_FOLLOW_PADDING) / 2 -
          (30 + CARET_FOLLOW_PADDING) / 2,
      );

      // with no text being edited, the box is left alone
      const lastScrollY = h.state.scrollY;
      Keyboard.exitTextEditor(textarea);
      editorBox.scrollTop = 50;
      fireEvent.scroll(editorBox);
      expect(editorBox.scrollTop).toBe(50);
      expect(h.state.scrollY).toBe(lastScrollY);
      editorBox.scrollTop = 0;
    });

    it("should pan the canvas by a wheel-button drag on the editor and keep editing", async () => {
      // (the editor takes pointer downs from the next frame on)
      const nextFrame = () =>
        act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      await nextFrame();
      // in a later editing session, which the earlier ones don't pan too
      updateTextEditor(textarea, "Hello");
      Keyboard.exitTextEditor(textarea);
      Keyboard.keyPress(KEYS.ENTER);
      textarea = await getTextEditor();
      await nextFrame();
      const { scrollX, scrollY } = h.state;

      const pointer = {
        pointerId: 1,
        pointerType: "mouse",
        button: 1,
        buttons: 4,
        clientX: 100,
        clientY: 100,
      };
      fireEvent.pointerDown(textarea, pointer);
      const moved = { ...pointer, clientX: 140, clientY: 120 };
      fireEvent.pointerMove(window, moved);
      fireEvent.pointerUp(window, { ...moved, buttons: 0 });

      expect(h.state.scrollX).toBe(scrollX + 40);
      expect(h.state.scrollY).toBe(scrollY + 20);
      expect(h.state.editingTextElement?.id).toBe(textElement.id);
      await waitFor(() => expect(document.activeElement).toBe(textarea));
    });

    it("should keep the editor's box off a docked sidebar", () => {
      const editorBox = textarea.parentElement!;
      const sidebar = dockSidebar(500, 300);
      const editorLeft = getEditorOffset(textarea).left;

      // docked on the right: the box ends where the sidebar starts, so a
      // caret behind the sidebar is outside it (and revealed by a pan)
      updateTextEditor(textarea, "Hello");
      expect(editorBox.style.right).toBe("300px");
      expect(editorBox.style.left).toBe("0px");
      expect(getEditorOffset(textarea).left).toBe(editorLeft);

      // docked on the left (RTL): the box starts where the sidebar ends, and
      // the editor keeps its place on the canvas
      sidebar.getBoundingClientRect = domRect(0, 300);
      updateTextEditor(textarea, "Hello!");
      expect(editorBox.style.left).toBe("300px");
      expect(editorBox.style.right).toBe("0px");
      expect(getEditorOffset(textarea).left).toBe(editorLeft - 300);

      // not docked: the whole canvas
      sidebar.remove();
      updateTextEditor(textarea, "Hello");
      expect(editorBox.style.left).toBe("0px");
      expect(editorBox.style.right).toBe("0px");

      // the insets go with the editor
      Keyboard.exitTextEditor(textarea);
      expect(editorBox.style.left).toBe("");
      expect(editorBox.style.right).toBe("");
    });
  });

  describe("Test container-bound text", () => {
    let rectangle: any;
    const { h } = window;

    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      API.setElements([]);

      rectangle = UI.createElement("rectangle", {
        x: 10,
        y: 20,
        width: 90,
        height: 75,
      });
    });

    it("should not add bound text to a frame when its container is not a frame child", async () => {
      const frame = API.createElement({
        type: "frame",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
      });
      const rectangle = API.createElement({
        type: "rectangle",
        x: 10,
        y: 20,
        width: 90,
        height: 75,
        backgroundColor: "red",
      });
      API.setElements([frame, rectangle]);

      mouse.doubleClickAt(rectangle.x + 10, rectangle.y + 10);

      const text = h.elements[2] as ExcalidrawTextElementWithContainer;
      expect(text.type).toBe("text");
      expect(text.containerId).toBe(rectangle.id);
      expect(text.frameId).toBe(null);
    });

    it("should bind text to a frame child container when single clicking its center", async () => {
      const frame = API.createElement({
        type: "frame",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
      });
      const rectangle = API.createElement({
        type: "rectangle",
        x: 10,
        y: 20,
        width: 90,
        height: 75,
        backgroundColor: "red",
        frameId: frame.id,
      });
      API.setElements([rectangle, frame]);

      UI.clickTool("text");
      mouse.clickAt(
        rectangle.x + rectangle.width / 2,
        rectangle.y + rectangle.height / 2,
      );

      const text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.type).toBe("text");
      expect(text.containerId).toBe(rectangle.id);
      expect(text.frameId).toBe(frame.id);
    });

    it.each(["text tool click", "double-click"] as const)(
      "should bind text to a shape nested in a transparent one above it on a %s at its center",
      async (via) => {
        const inner = API.createElement({
          type: "rectangle",
          x: 100,
          y: 100,
          width: 200,
          height: 100,
        });
        // on top, with the same center
        const outer = API.createElement({
          type: "rectangle",
          x: 50,
          y: 50,
          width: 300,
          height: 200,
        });
        API.setElements([inner, outer]);

        if (via === "text tool click") {
          UI.clickTool("text");
          mouse.moveTo(200, 150);
          expect(h.state.textToolHover).toEqual({
            type: "container",
            elementId: inner.id,
          });
          mouse.clickAt(200, 150);
        } else {
          mouse.doubleClickAt(200, 150);
        }
        const editor = await getTextEditor();
        updateTextEditor(editor, "Label");
        Keyboard.exitTextEditor(editor);

        const text = h.elements.find(isTextElement)!;
        expect(text.containerId).toBe(inner.id);
        expect(outer.boundElements).toBe(null);
      },
    );

    it("should not reach a shape below a filled one at its center", () => {
      const inner = API.createElement({
        type: "rectangle",
        x: 100,
        y: 100,
        width: 200,
        height: 100,
      });
      const outer = API.createElement({
        type: "rectangle",
        x: 50,
        y: 50,
        width: 300,
        height: 200,
        backgroundColor: "#ffc9c9",
        fillStyle: "solid",
      });
      API.setElements([inner, outer]);

      UI.clickTool("text");
      mouse.moveTo(200, 150);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: outer.id,
      });
    });

    it("should not let an arrow below a shape take its label off the arrow's path", () => {
      // midpoint (200, 200), off the path at the shape's center
      const arrow = API.createElement({
        type: "arrow",
        x: 100,
        y: 100,
        width: 200,
        height: 200,
        points: [pointFrom(0, 0), pointFrom(200, 200)],
      });
      const shape = API.createElement({
        type: "rectangle",
        x: 65,
        y: 35,
        width: 300,
        height: 300,
      });
      API.setElements([arrow, shape]);

      UI.clickTool("text");
      mouse.moveTo(215, 185);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: shape.id,
      });
    });

    it("should not bind to a frame child's clipped-off part", () => {
      const frame = API.createElement({
        type: "frame",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
      });
      // centered outside the frame, where it is clipped
      const child = API.createElement({
        type: "rectangle",
        x: 160,
        y: 60,
        width: 100,
        height: 80,
        frameId: frame.id,
      });
      const shape = API.createElement({
        type: "rectangle",
        x: 110,
        y: 0,
        width: 200,
        height: 200,
      });
      API.setElements([child, frame, shape]);

      UI.clickTool("text");
      mouse.moveTo(210, 100);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: shape.id,
      });
    });

    it("should label an arrow below a transparent shape when clicking its midpoint", async () => {
      const arrow = API.createElement({
        type: "arrow",
        x: 100,
        y: 200,
        width: 150,
        height: 0,
        points: [pointFrom(0, 0), pointFrom(150, 0)],
      });
      const shape = API.createElement({
        type: "rectangle",
        x: 50,
        y: 50,
        width: 300,
        height: 200,
      });
      API.setElements([arrow, shape]);

      UI.clickTool("text");
      mouse.moveTo(175, 200);
      expect(h.state.textToolHover).toEqual({
        type: "arrow",
        elementId: arrow.id,
        anchor: "label",
      });
      mouse.clickAt(175, 200);
      const editor = await getTextEditor();
      updateTextEditor(editor, "Label");
      Keyboard.exitTextEditor(editor);

      const text = h.elements.find(isTextElement)!;
      expect(text.containerId).toBe(arrow.id);
    });

    it("should set the text element angle to same as container angle when binding to rotated container", async () => {
      const rectangle = API.createElement({
        type: "rectangle",
        width: 90,
        height: 75,
        angle: 45,
      });
      API.setElements([rectangle]);
      mouse.doubleClickAt(rectangle.x + 10, rectangle.y + 10);
      const text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.type).toBe("text");
      expect(text.containerId).toBe(rectangle.id);
      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
      expect(text.angle).toBe(rectangle.angle);
      mouse.down();
      const editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");

      Keyboard.exitTextEditor(editor);
      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
    });

    it("should compute the container height correctly and not throw error when height is updated while editing the text", async () => {
      const diamond = API.createElement({
        type: "diamond",
        x: 10,
        y: 20,
        width: 90,
        height: 75,
      });
      API.setElements([diamond]);

      expect(h.elements.length).toBe(1);
      expect(h.elements[0].id).toBe(diamond.id);

      API.setSelectedElements([diamond]);
      Keyboard.keyPress(KEYS.ENTER);

      const editor = await getTextEditor();

      const value = new Array(1000).fill("1").join("\n");

      // Pasting large text to simulate height increase
      expect(() =>
        fireEvent.input(editor, { target: { value } }),
      ).not.toThrow();

      expect(diamond.height).toBe(50020);

      // Clearing text to simulate height decrease
      expect(() => updateTextEditor(editor, "")).not.toThrow();

      expect(diamond.height).toBe(70);
    });

    it("should shrink a bound-text container using a custom font", async () => {
      API.setAppState({ currentItemFontFamily: "provider:Custom" });
      const diamond = API.createElement({
        type: "diamond",
        x: 10,
        y: 20,
        width: 90,
        height: 75,
      });
      API.setElements([diamond]);
      API.setSelectedElements([diamond]);
      Keyboard.keyPress(KEYS.ENTER);

      const editor = await getTextEditor();
      const value = new Array(1000).fill("1").join("\n");

      fireEvent.input(editor, { target: { value } });
      expect(diamond.height).toBe(50020);

      updateTextEditor(editor, "");
      expect(diamond.height).toBe(70);
    });

    it("should bind text to container when double clicked inside of the transparent container", async () => {
      const rectangle = API.createElement({
        type: "rectangle",
        x: 10,
        y: 20,
        width: 90,
        height: 75,
        backgroundColor: "transparent",
      });
      API.setElements([rectangle]);

      mouse.doubleClickAt(rectangle.x + 10, rectangle.y + 10);
      expect(h.elements.length).toBe(2);
      let text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.type).toBe("text");
      expect(text.containerId).toBe(null);
      mouse.down();
      let editor = await getTextEditor();
      Keyboard.exitTextEditor(editor);

      mouse.doubleClickAt(
        rectangle.x + rectangle.width / 2,
        rectangle.y + rectangle.height / 2,
      );
      expect(h.elements.length).toBe(3);

      text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.type).toBe("text");
      expect(text.containerId).toBe(rectangle.id);

      mouse.down();
      editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");
      Keyboard.exitTextEditor(editor);

      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
    });

    it("should bind text to container when double clicked on container stroke", async () => {
      const rectangle = API.createElement({
        type: "rectangle",
        x: 10,
        y: 20,
        width: 90,
        height: 75,
        strokeWidth: 4,
      });
      API.setElements([rectangle]);

      expect(h.elements.length).toBe(1);
      expect(h.elements[0].id).toBe(rectangle.id);

      mouse.doubleClickAt(rectangle.x + 2, rectangle.y + 2);
      expect(h.elements.length).toBe(2);

      const text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.type).toBe("text");
      expect(text.containerId).toBe(rectangle.id);
      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
      mouse.down();
      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello World!");

      Keyboard.exitTextEditor(editor);
      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
    });

    it("shouldn't bind to non-text-bindable containers", async () => {
      const freedraw = API.createElement({
        type: "freedraw",
        width: 100,
        height: 0,
      });
      API.setElements([freedraw]);

      UI.clickTool("text");

      mouse.clickAt(
        freedraw.x + freedraw.width / 2,
        freedraw.y + freedraw.height / 2,
      );

      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello World!");
      Keyboard.exitTextEditor(editor);

      expect(freedraw.boundElements).toBe(null);
      expect(h.elements[1].type).toBe("text");
      expect((h.elements[1] as ExcalidrawTextElement).containerId).toBe(null);
    });

    ["freedraw", "line"].forEach((type: any) => {
      it(`shouldn't create text element when pressing 'Enter' key on ${type} `, async () => {
        API.setElements([]);
        const element = UI.createElement(type, {
          width: 100,
          height: 50,
        });
        API.setSelectedElements([element] as NonDeletedExcalidrawElement[]);
        Keyboard.keyPress(KEYS.ENTER);
        expect(h.elements.length).toBe(1);
      });
    });

    it("should'nt bind text to container when not double clicked on center", async () => {
      expect(h.elements.length).toBe(1);
      expect(h.elements[0].id).toBe(rectangle.id);

      // clicking somewhere on top left
      mouse.doubleClickAt(rectangle.x + 20, rectangle.y + 20);
      expect(h.elements.length).toBe(2);

      const text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.type).toBe("text");
      expect(text.containerId).toBe(null);
      mouse.down();
      const editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");

      Keyboard.exitTextEditor(editor);
      expect(rectangle.boundElements).toBe(null);
    });

    it("should bind text to container when triggered via context menu", async () => {
      expect(h.elements.length).toBe(1);
      expect(h.elements[0].id).toBe(rectangle.id);

      UI.clickTool("text");
      mouse.clickAt(20, 30);
      const editor = await getTextEditor();

      updateTextEditor(
        editor,
        "Excalidraw is an opensource virtual collaborative whiteboard",
      );
      expect(h.elements.length).toBe(2);
      expect(h.elements[1].type).toBe("text");

      API.setSelectedElements([
        h.elements[0],
        h.elements[1],
      ] as NonDeletedExcalidrawElement[]);
      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 20,
        clientY: 30,
      });
      const contextMenu = document.querySelector(".context-menu");
      fireEvent.click(
        queryByText(contextMenu as HTMLElement, "Bind text to the container")!,
      );
      const text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(rectangle.boundElements).toStrictEqual([
        { id: h.elements[1].id, type: "text" },
      ]);
      expect(text.containerId).toBe(rectangle.id);
      expect(text.verticalAlign).toBe(VERTICAL_ALIGN.MIDDLE);
      expect(text.textAlign).toBe(TEXT_ALIGN.CENTER);
      expect(text.x).toBe(
        h.elements[0].x + h.elements[0].width / 2 - text.width / 2,
      );
      expect(text.y).toBe(
        h.elements[0].y + h.elements[0].height / 2 - text.height / 2,
      );
    });

    it("should update font family correctly on undo/redo by selecting bounded text when font family was updated", async () => {
      expect(h.elements.length).toBe(1);

      mouse.doubleClickAt(
        rectangle.x + rectangle.width / 2,
        rectangle.y + rectangle.height / 2,
      );

      const text = h.elements[1] as ExcalidrawTextElementWithContainer;
      const editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");

      Keyboard.exitTextEditor(editor);

      expect(await getTextEditor({ waitForEditor: false })).toBe(null);

      expect(h.state.editingTextElement).toBe(null);

      expect(text.fontFamily).toEqual(FONT_FAMILY.Excalifont);

      fireEvent.click(screen.getByTitle(/code/i));

      expect(
        (h.elements[1] as ExcalidrawTextElementWithContainer).fontFamily,
      ).toEqual(FONT_FAMILY["Comic Shanns"]);

      //undo
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.Z);
      });
      expect(
        (h.elements[1] as ExcalidrawTextElementWithContainer).fontFamily,
      ).toEqual(FONT_FAMILY.Excalifont);

      //redo
      Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
        Keyboard.keyPress(KEYS.Z);
      });
      expect(
        (h.elements[1] as ExcalidrawTextElementWithContainer).fontFamily,
      ).toEqual(FONT_FAMILY["Comic Shanns"]);
    });

    it("should wrap text and vertcially center align once text submitted", async () => {
      expect(h.elements.length).toBe(1);

      Keyboard.keyDown(KEYS.ENTER);
      let text = h.elements[1] as ExcalidrawTextElementWithContainer;
      let editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");

      Keyboard.exitTextEditor(editor);
      text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.text).toBe("Hello\nWorld!");
      expect(text.originalText).toBe("Hello World!");
      expect(text.y).toBe(
        rectangle.y + h.elements[0].height / 2 - text.height / 2,
      );
      expect(text.x).toBe(25);
      expect(text.height).toBe(50);
      expect(text.width).toBe(60);

      // Edit and text by removing second line and it should
      // still vertically align correctly
      mouse.select(rectangle);
      Keyboard.keyPress(KEYS.ENTER);

      editor = await getTextEditor();
      updateTextEditor(editor, "Hello");

      Keyboard.exitTextEditor(editor);
      text = h.elements[1] as ExcalidrawTextElementWithContainer;

      expect(text.text).toBe("Hello");
      expect(text.originalText).toBe("Hello");
      expect(text.height).toBe(25);
      expect(text.width).toBe(50);
      expect(text.y).toBe(
        rectangle.y + h.elements[0].height / 2 - text.height / 2,
      );
      expect(text.x).toBe(30);
    });

    it("should unbind bound text when unbind action from context menu is triggered", async () => {
      expect(h.elements.length).toBe(1);
      expect(h.elements[0].id).toBe(rectangle.id);

      Keyboard.keyPress(KEYS.ENTER);

      expect(h.elements.length).toBe(2);

      const text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.containerId).toBe(rectangle.id);

      const editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");
      Keyboard.exitTextEditor(editor);
      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
      mouse.reset();
      UI.clickTool("selection");
      mouse.clickAt(10, 20);
      mouse.down();
      mouse.up();
      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 20,
        clientY: 30,
      });
      const contextMenu = document.querySelector(".context-menu");
      fireEvent.click(queryByText(contextMenu as HTMLElement, "Unbind text")!);
      expect(h.elements[0].boundElements).toEqual([]);
      expect((h.elements[1] as ExcalidrawTextElement).containerId).toEqual(
        null,
      );
      expect(h.state.selectedElementIds).toEqual({
        [rectangle.id]: true,
        [text.id]: true,
      });
    });

    it("should respect text alignment when resizing", async () => {
      Keyboard.keyPress(KEYS.ENTER);

      let editor = await getTextEditor();
      updateTextEditor(editor, "Hello");
      Keyboard.exitTextEditor(editor);

      // should center align horizontally and vertically by default
      UI.resize(rectangle, "ne", [rectangle.x + 100, rectangle.y - 100]);
      expect([h.elements[1].x, h.elements[1].y]).toMatchInlineSnapshot(`
        [
          85,
          "5.00000",
        ]
      `);

      mouse.select(rectangle);
      Keyboard.keyPress(KEYS.ENTER);

      editor = await getTextEditor();

      editor.select();

      fireEvent.click(screen.getByTitle("Left"));
      fireEvent.click(screen.getByTitle("Align bottom"));
      Keyboard.exitTextEditor(editor);

      // should left align horizontally and bottom vertically after resize
      UI.resize(rectangle, "ne", [rectangle.x + 100, rectangle.y - 100]);
      expect([h.elements[1].x, h.elements[1].y]).toMatchInlineSnapshot(`
        [
          15,
          65,
        ]
      `);

      mouse.select(rectangle);
      Keyboard.keyPress(KEYS.ENTER);
      editor = await getTextEditor();

      editor.select();

      fireEvent.click(screen.getByTitle("Right"));
      fireEvent.click(screen.getByTitle("Align top"));

      Keyboard.exitTextEditor(editor);

      // should right align horizontally and top vertically after resize
      UI.resize(rectangle, "ne", [rectangle.x + 100, rectangle.y - 100]);
      expect([h.elements[1].x, h.elements[1].y]).toMatchInlineSnapshot(`
        [
          "375.00000",
          "-535.00000",
        ]
      `);
    });

    it("should always bind to selected container and insert it in correct position", async () => {
      const rectangle2 = UI.createElement("rectangle", {
        x: 5,
        y: 10,
        width: 120,
        height: 100,
      });

      API.setSelectedElements([rectangle]);
      Keyboard.keyPress(KEYS.ENTER);

      expect(h.elements.length).toBe(3);
      expect(h.elements[1].type).toBe("text");
      const text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.type).toBe("text");
      expect(text.containerId).toBe(rectangle.id);
      mouse.down();
      const editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");

      Keyboard.exitTextEditor(editor);
      expect(rectangle2.boundElements).toBeNull();
      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
    });

    it("should scale font size correctly when resizing using shift", async () => {
      Keyboard.keyPress(KEYS.ENTER);

      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello");
      Keyboard.exitTextEditor(editor);
      const textElement = h.elements[1] as ExcalidrawTextElement;
      expect(rectangle.width).toBe(90);
      expect(rectangle.height).toBe(75);
      expect(textElement.fontSize).toBe(20);

      UI.resize(rectangle, "ne", [rectangle.x + 100, rectangle.y - 50], {
        shift: true,
      });
      expect(rectangle.width).toBe(200);
      expect(rectangle.height).toBe(166.66666666666669);
      expect(textElement.fontSize).toBe(47.5);
    });

    it("should bind text correctly when container duplicated with alt-drag", async () => {
      Keyboard.keyPress(KEYS.ENTER);

      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello");
      Keyboard.exitTextEditor(editor);
      expect(h.elements.length).toBe(2);

      mouse.select(rectangle);
      Keyboard.withModifierKeys({ alt: true }, () => {
        mouse.down(rectangle.x + 10, rectangle.y + 10);
        mouse.up(rectangle.x + 10, rectangle.y + 10);
      });
      expect(h.elements.length).toBe(4);
      const duplicatedRectangle = h.elements[0];
      const duplicatedText = h
        .elements[1] as ExcalidrawTextElementWithContainer;
      const originalRect = h.elements[2];
      const originalText = h.elements[3] as ExcalidrawTextElementWithContainer;
      expect(originalRect.boundElements).toStrictEqual([
        { id: originalText.id, type: "text" },
      ]);

      expect(originalText.containerId).toBe(originalRect.id);

      expect(duplicatedRectangle.boundElements).toStrictEqual([
        { id: duplicatedText.id, type: "text" },
      ]);

      expect(duplicatedText.containerId).toBe(duplicatedRectangle.id);
    });

    it("undo should work", async () => {
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello");
      Keyboard.exitTextEditor(editor);
      expect(rectangle.boundElements).toStrictEqual([
        { id: h.elements[1].id, type: "text" },
      ]);
      let text = h.elements[1] as ExcalidrawTextElementWithContainer;
      const originalRectX = rectangle.x;
      const originalRectY = rectangle.y;
      const originalTextX = text.x;
      const originalTextY = text.y;
      UI.resize(rectangle, "nw", [100, 50]);
      // The NW handle crossed the right edge, so the container flips past it.
      expect(rectangle.x).toBe(100);
      expect(rectangle.y).toBe(-40);
      expect(text.x).toBe(105);
      expect(text.y).toBe(-35);

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.Z);
      });
      expect(rectangle.x).toBe(originalRectX);
      expect(rectangle.y).toBe(originalRectY);
      text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.x).toBe(originalTextX);
      expect(text.y).toBe(originalTextY);
      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
      expect(text.containerId).toBe(rectangle.id);
    });

    it("should not allow bound text with only whitespaces", async () => {
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();

      updateTextEditor(editor, "   ");
      Keyboard.exitTextEditor(editor);
      expect(rectangle.boundElements).toStrictEqual([]);
      expect(h.elements[1]).toEqual(
        expect.objectContaining({
          isDeleted: true,
        }),
      );
    });

    it.each([
      {
        label: "container",
        createElements: () => API.createTextContainer(),
      },
      {
        label: "arrow",
        createElements: () => API.createLabeledArrow(),
      },
    ])(
      "should reselect $label after deleting bound text with escape",
      async ({ createElements }) => {
        const [selectedElement, text] = createElements();
        API.setElements([selectedElement, text]);
        API.setSelectedElements([selectedElement]);

        Keyboard.keyPress(KEYS.ENTER);
        const editor = await getTextEditor();

        await exitTextEditorAndAssertSelection({
          editor,
          nextText: "",
          selectedIds: [selectedElement.id],
        });

        expect(selectedElement.boundElements).toStrictEqual([]);
        expect(h.elements[1]).toEqual(
          expect.objectContaining({
            isDeleted: true,
          }),
        );
      },
    );

    it("should restore original container height and clear cache once text is unbind", async () => {
      const container = API.createElement({
        type: "rectangle",
        height: 75,
        width: 90,
      });
      const originalRectHeight = container.height;
      expect(container.height).toBe(originalRectHeight);

      const text = API.createElement({
        type: "text",
        text: "Online whiteboard collaboration made easy",
      });

      API.setElements([container, text]);
      API.setSelectedElements([container, text]);
      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 20,
        clientY: 30,
      });
      let contextMenu = document.querySelector(".context-menu");

      fireEvent.click(
        queryByText(contextMenu as HTMLElement, "Bind text to the container")!,
      );

      expect((h.elements[1] as ExcalidrawTextElementWithContainer).text).toBe(
        "Online\nwhiteboa\nrd\ncollabor\nation\nmade\neasy",
      );
      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 20,
        clientY: 30,
      });
      contextMenu = document.querySelector(".context-menu");
      fireEvent.click(queryByText(contextMenu as HTMLElement, "Unbind text")!);
      expect(h.elements[0].boundElements).toEqual([]);
      expect(getOriginalContainerHeightFromCache(container.id)).toBe(null);

      expect(container.height).toBe(originalRectHeight);
    });

    it("should reset the container height cache when resizing", async () => {
      Keyboard.keyPress(KEYS.ENTER);
      expect(getOriginalContainerHeightFromCache(rectangle.id)).toBe(75);
      let editor = await getTextEditor();
      updateTextEditor(editor, "Hello");
      Keyboard.exitTextEditor(editor);

      UI.resize(rectangle, "ne", [rectangle.x + 100, rectangle.y - 100]);
      expect(rectangle.height).toBeCloseTo(155, 8);
      expect(getOriginalContainerHeightFromCache(rectangle.id)).toBe(null);

      mouse.select(rectangle);
      Keyboard.keyPress(KEYS.ENTER);

      editor = await getTextEditor();

      Keyboard.exitTextEditor(editor);
      expect(rectangle.height).toBeCloseTo(155, 8);
      // cache updated again
      expect(getOriginalContainerHeightFromCache(rectangle.id)).toBeCloseTo(
        155,
        8,
      );
    });

    it("should reset the container height cache when font properties updated", async () => {
      Keyboard.keyPress(KEYS.ENTER);
      expect(getOriginalContainerHeightFromCache(rectangle.id)).toBe(75);

      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello World!");
      Keyboard.exitTextEditor(editor);

      mouse.select(rectangle);
      Keyboard.keyPress(KEYS.ENTER);

      fireEvent.click(screen.getByTitle(/code/i));

      expect(
        (h.elements[1] as ExcalidrawTextElementWithContainer).fontFamily,
      ).toEqual(FONT_FAMILY["Comic Shanns"]);
      expect(getOriginalContainerHeightFromCache(rectangle.id)).toBe(75);

      fireEvent.click(screen.getByTitle(/Very large/i));
      expect(
        (h.elements[1] as ExcalidrawTextElementWithContainer).fontSize,
      ).toEqual(36);
      expect(getOriginalContainerHeightFromCache(rectangle.id)).toBe(100);
    });

    describe("should align correctly", () => {
      let editor: HTMLTextAreaElement;

      beforeEach(async () => {
        Keyboard.keyPress(KEYS.ENTER);
        editor = await getTextEditor();
        updateTextEditor(editor, "Hello");
        Keyboard.exitTextEditor(editor);
        mouse.select(rectangle);
        Keyboard.keyPress(KEYS.ENTER);
        editor = await getTextEditor();
        editor.select();
      });

      it("when top left", async () => {
        fireEvent.click(screen.getByTitle("Left"));
        fireEvent.click(screen.getByTitle("Align top"));
        expect([h.elements[1].x, h.elements[1].y]).toMatchInlineSnapshot(`
          [
            15,
            25,
          ]
        `);
      });

      it("when top center", async () => {
        fireEvent.click(screen.getByTitle("Center"));
        fireEvent.click(screen.getByTitle("Align top"));
        expect([h.elements[1].x, h.elements[1].y]).toMatchInlineSnapshot(`
          [
            30,
            25,
          ]
        `);
      });

      it("when top right", async () => {
        fireEvent.click(screen.getByTitle("Right"));
        fireEvent.click(screen.getByTitle("Align top"));

        expect([h.elements[1].x, h.elements[1].y]).toMatchInlineSnapshot(`
          [
            45,
            25,
          ]
        `);
      });

      it("when center left", async () => {
        fireEvent.click(screen.getByTitle("Center vertically"));
        fireEvent.click(screen.getByTitle("Left"));
        expect([h.elements[1].x, h.elements[1].y]).toMatchInlineSnapshot(`
          [
            15,
            45,
          ]
        `);
      });

      it("when bottom right", async () => {
        fireEvent.click(screen.getByTitle("Right"));
        fireEvent.click(screen.getByTitle("Align bottom"));
        expect([h.elements[1].x, h.elements[1].y]).toMatchInlineSnapshot(`
          [
            45,
            65,
          ]
        `);
      });
    });

    it("should wrap text in a container when wrap text in container triggered from context menu", async () => {
      UI.clickTool("text");
      mouse.clickAt(20, 30);
      const editor = await getTextEditor();

      updateTextEditor(
        editor,
        "Excalidraw is an opensource virtual collaborative whiteboard",
      );

      editor.select();
      fireEvent.click(screen.getByTitle("Left"));

      Keyboard.exitTextEditor(editor);

      const textElement = h.elements[1] as ExcalidrawTextElement;
      expect(textElement.width).toBe(600);
      expect(textElement.height).toBe(25);
      expect(textElement.textAlign).toBe(TEXT_ALIGN.LEFT);
      expect((textElement as ExcalidrawTextElement).text).toBe(
        "Excalidraw is an opensource virtual collaborative whiteboard",
      );

      API.setSelectedElements([textElement] as NonDeletedExcalidrawElement[]);

      fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
        button: 2,
        clientX: 20,
        clientY: 30,
      });

      const contextMenu = document.querySelector(".context-menu");
      fireEvent.click(
        queryByText(contextMenu as HTMLElement, "Wrap text in a container")!,
      );
      expect(h.elements.length).toBe(3);

      expect(h.elements[1]).toEqual(
        expect.objectContaining({
          angle: 0,
          backgroundColor: "transparent",
          boundElements: [
            {
              id: h.elements[2].id,
              type: "text",
            },
          ],
          fillStyle: "solid",
          groupIds: [],
          height: 35,
          isDeleted: false,
          link: null,
          locked: false,
          opacity: 100,
          roughness: 1,
          roundness: null,
          strokeColor: "#1e1e1e",
          strokeStyle: "solid",
          strokeWidth: 2,
          type: "rectangle",
          updated: 1,
          version: 2,
          width: 610,
          x: 15,
          y: 12.5,
        }),
      );
      expect(h.elements[2] as ExcalidrawTextElement).toEqual(
        expect.objectContaining({
          text: "Excalidraw is an opensource virtual collaborative whiteboard",
          verticalAlign: VERTICAL_ALIGN.MIDDLE,
          textAlign: TEXT_ALIGN.CENTER,
          boundElements: null,
        }),
      );
    });

    it("shouldn't bind to container if container has bound text not centered and text tool is used", async () => {
      expect(h.elements.length).toBe(1);

      Keyboard.keyPress(KEYS.ENTER);

      expect(h.elements.length).toBe(2);

      // Bind first text
      let text = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(text.containerId).toBe(rectangle.id);
      let editor = await getTextEditor();
      updateTextEditor(editor, "Hello!");
      expect(
        (h.elements[1] as ExcalidrawTextElementWithContainer).verticalAlign,
      ).toBe(VERTICAL_ALIGN.MIDDLE);

      fireEvent.click(screen.getByTitle("Align bottom"));

      Keyboard.exitTextEditor(editor);

      expect(rectangle.boundElements).toStrictEqual([
        { id: text.id, type: "text" },
      ]);
      expect(
        (h.elements[1] as ExcalidrawTextElementWithContainer).verticalAlign,
      ).toBe(VERTICAL_ALIGN.BOTTOM);
      // Attempt to Bind 2nd text using text tool
      UI.clickTool("text");
      mouse.clickAt(
        rectangle.x + rectangle.width / 2,
        rectangle.y + rectangle.height / 2,
      );
      editor = await getTextEditor();
      updateTextEditor(editor, "Excalidraw");
      Keyboard.exitTextEditor(editor);

      expect(h.elements.length).toBe(3);
      expect(rectangle.boundElements).toStrictEqual([
        { id: h.elements[1].id, type: "text" },
      ]);
      text = h.elements[2] as ExcalidrawTextElementWithContainer;
      expect(text.containerId).toBe(null);
      expect(text.text).toBe("Excalidraw");
    });

    it("shouldn't inherit groupIds or angle when creating unbound text inside a grouped/rotated container", async () => {
      const groupedRectangle = API.createElement({
        type: "rectangle",
        x: 10,
        y: 20,
        width: 90,
        height: 75,
        groupIds: ["group1"],
        angle: 0.3,
      });
      API.setElements([groupedRectangle]);

      UI.clickTool("text");
      // click inside the container but away from its center so the text
      // doesn't bind to it
      mouse.clickAt(90, 57.5);

      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello");
      Keyboard.exitTextEditor(editor);

      expect(h.elements.length).toBe(2);
      const text = h.elements[1] as ExcalidrawTextElement;
      expect(text.containerId).toBe(null);
      expect(text.groupIds).toEqual([]);
      expect(text.angle).toBe(0);
    });

    it("should edit the existing label only when clicking on the label itself", async () => {
      // create a centered label ("Hello!" → 60x25 label centered in the
      // 90x75 rectangle at (10, 20), so the label bbox is (25, 45)-(85, 70))
      Keyboard.keyPress(KEYS.ENTER);
      let editor = await getTextEditor();
      updateTextEditor(editor, "Hello!");
      Keyboard.exitTextEditor(editor);

      expect(h.elements.length).toBe(2);
      const label = h.elements[1] as ExcalidrawTextElementWithContainer;
      expect(label.containerId).toBe(rectangle.id);

      // clicking on the label itself should edit it
      UI.clickTool("text");
      mouse.clickAt(55, 57.5);
      editor = await getTextEditor();
      expect(h.state.editingTextElement?.id).toBe(label.id);
      Keyboard.exitTextEditor(editor);
      expect(h.elements.length).toBe(2);

      // clicking inside the container but off the label should create
      // a free text at the clicked position instead
      UI.clickTool("text");
      mouse.clickAt(20, 30);
      editor = await getTextEditor();
      expect(h.state.editingTextElement?.id).not.toBe(label.id);
      updateTextEditor(editor, "Excalidraw");
      Keyboard.exitTextEditor(editor);

      expect(h.elements.length).toBe(3);
      expect(rectangle.boundElements).toStrictEqual([
        { id: label.id, type: "text" },
      ]);
      const text = h.elements[2] as ExcalidrawTextElement;
      expect(text.containerId).toBe(null);
      expect(text.text).toBe("Excalidraw");
      // created at the clicked position (first line box centered on cursor),
      // not warped to the container or label center
      expect(text.x).toBe(20);
      expect(text.y).toBe(17.5);
    });

    it.each(["mouse", "touch"] as const)(
      "should allow dragging a free text box inside a labeled container with %s",
      async (pointerType) => {
        API.updateElement(rectangle, { width: 500, height: 400 });
        Keyboard.keyPress(KEYS.ENTER);
        let editor = await getTextEditor();
        updateTextEditor(editor, "Hello!");
        Keyboard.exitTextEditor(editor);

        expect(h.elements.length).toBe(2);
        const label = h.elements[1] as ExcalidrawTextElementWithContainer;

        UI.clickTool("text");
        const pointer = new Pointer(pointerType);
        pointer.downAt(110, 120);
        pointer.moveTo(175, 120);
        pointer.moveTo(240, 120);
        pointer.up();

        editor = await getTextEditor();
        expect(h.state.editingTextElement?.id).not.toBe(label.id);
        updateTextEditor(editor, "Excalidraw");
        Keyboard.exitTextEditor(editor);

        expect(h.elements.length).toBe(3);
        expect(rectangle.boundElements).toStrictEqual([
          { id: label.id, type: "text" },
        ]);
        const text = h.elements[2] as ExcalidrawTextElement;
        expect(text.containerId).toBe(null);
        expect(text.autoResize).toBe(false);
        expect(text.width).toBe(130);
        expect(text.x).toBe(110);
        expect(text.y).toBe(120);
        expect(label.originalText).toBe("Hello!");
      },
    );

    it("should highlight an empty container the text tool would bind to on hover", async () => {
      UI.clickTool("text");

      // near the container center → click would bind to it, shown with the
      // same binding highlight as arrow binding
      mouse.moveTo(55, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });

      // ctrl/cmd opts out of binding, so no highlight either
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        mouse.moveTo(54, 57.5);
        expect(h.state.textToolHover).toBe(null);
      });

      // off-center → click would create a free text
      mouse.moveTo(20, 30);
      expect(h.state.textToolHover).toBe(null);
    });

    it("should edit the arrow label when clicking on the label with the text tool", async () => {
      const arrow = API.createElement({
        type: "arrow",
        x: 200,
        y: 200,
        width: 300,
        height: 0,
        points: [pointFrom(0, 0), pointFrom(300, 0)],
      });
      const label = API.createElement({
        type: "text",
        text: "label",
        x: 325,
        y: 187.5,
        width: 50,
        height: 25,
        containerId: arrow.id,
      });
      API.setElements([arrow, label]);
      API.updateElement(arrow, {
        boundElements: [{ type: "text", id: label.id }],
      });

      // clicking the label itself should edit it
      UI.clickTool("text");
      mouse.clickAt(350, 200);
      let editor = await getTextEditor();
      expect(h.state.editingTextElement?.id).toBe(label.id);
      Keyboard.exitTextEditor(editor);

      // Click off the label and outside the endpoint hit circles.
      UI.clickTool("text");
      mouse.clickAt(300, 200);
      editor = await getTextEditor();
      expect(h.state.editingTextElement?.id).not.toBe(label.id);
      updateTextEditor(editor, "free");
      Keyboard.exitTextEditor(editor);

      expect(h.elements.length).toBe(3);
      expect((h.elements[2] as ExcalidrawTextElement).containerId).toBe(null);
      expect(arrow.boundElements).toStrictEqual([
        { id: label.id, type: "text" },
      ]);
      expect(arrow.startBinding).toBe(null);
      expect(arrow.endBinding).toBe(null);
    });

    it.each([null, 0.75])(
      "should hit the arrow label at its derived position after the arrow moves (labelPosition: %s)",
      async (labelPosition) => {
        const arrow = API.createElement({
          type: "arrow",
          x: 200,
          y: 200,
          width: 400,
          height: 0,
          points: [pointFrom(0, 0), pointFrom(400, 0)],
        });
        // Stored at the original midpoint; moved labels derive their position.
        const label = API.createElement({
          type: "text",
          text: "label",
          x: 375,
          y: 187.5,
          width: 50,
          height: 25,
          containerId: arrow.id,
        });
        API.setElements([arrow, label]);
        API.updateElement(arrow, {
          boundElements: [{ type: "text", id: label.id }],
        });
        API.updateElement(label, { labelPosition });

        // move the arrow; like dragging, this doesn't update the label's
        // stored coords — its position is derived from the arrow at render
        API.updateElement(arrow, { x: 300, y: 250 });

        UI.clickTool("text");

        const labelCenterX = 300 + 400 * (labelPosition ?? 0.5);
        mouse.moveTo(labelCenterX, 250);
        expect(h.state.textToolHover).toEqual({
          type: "text",
          elementId: label.id,
        });

        // hovering at the label's stale stored position
        mouse.moveTo(400, 200);
        expect(h.state.textToolHover).toBe(null);

        // clicking at the derived position should edit the label
        mouse.clickAt(labelCenterX, 250);
        const editor = await getTextEditor();
        expect(h.state.editingTextElement?.id).toBe(label.id);
        Keyboard.exitTextEditor(editor);
      },
    );

    it("should clear the hover highlights when the text tool is canceled", async () => {
      const text = API.createElement({
        type: "text",
        text: "free",
        x: 500,
        y: 500,
        width: 40,
        height: 25,
      });
      API.setElements([...h.elements, text]);

      // text hover highlight is cleared on Escape
      UI.clickTool("text");
      mouse.moveTo(520, 512);
      expect(h.state.textToolHover).toEqual({
        type: "text",
        elementId: text.id,
      });
      Keyboard.keyPress(KEYS.ESCAPE);
      expect(h.state.activeTool.type).not.toBe("text");
      expect(h.state.textToolHover).toBe(null);

      // container binding highlight is cleared on Escape
      UI.clickTool("text");
      mouse.moveTo(55, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });
      Keyboard.keyPress(KEYS.ESCAPE);
      expect(h.state.textToolHover).toBe(null);
    });

    it("should highlight the text the text tool would edit on hover", async () => {
      // create a centered label (60x25 label bbox: (25, 45)-(85, 70))
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello!");
      Keyboard.exitTextEditor(editor);
      const label = h.elements[1] as ExcalidrawTextElementWithContainer;

      UI.clickTool("text");

      // over the label → click would edit it
      mouse.moveTo(55, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "text",
        elementId: label.id,
      });

      // inside the container but off the label → click would create a free
      // text, so neither the label nor the labeled container is highlighted
      mouse.moveTo(20, 30);
      expect(h.state.textToolHover).toBe(null);
    });

    it("should refresh the container hover when ctrl/cmd is pressed or released without moving", () => {
      UI.clickTool("text");
      mouse.moveTo(55, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });

      // ctrl/cmd opts out of binding: the outline goes with no pointermove...
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyDown("Control");
        expect(h.state.textToolHover).toBe(null);
      });
      // ...and comes back on release
      Keyboard.keyUp("Control");
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });
    });

    it("should create free text on a ctrl/cmd click at an empty container's center", async () => {
      UI.clickTool("text");
      mouse.moveTo(55, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        mouse.moveTo(54, 57.5);
        mouse.clickAt(54, 57.5);
      });
      const editor = await getTextEditor();
      updateTextEditor(editor, "free");
      Keyboard.exitTextEditor(editor);

      const text = h.elements[1] as ExcalidrawTextElement;
      expect(text.containerId).toBe(null);
      expect(rectangle.boundElements).toBe(null);
    });
    it("should not advertise a label on an empty arrow's midpoint while ctrl/cmd is held", async () => {
      const arrow = API.createElement({
        type: "arrow",
        x: 200,
        y: 200,
        width: 300,
        height: 0,
        points: [pointFrom(0, 0), pointFrom(300, 0)],
      });
      API.setElements([arrow]);
      UI.clickTool("text");

      mouse.moveTo(350, 200);
      expect(h.state.textToolHover).toEqual({
        type: "arrow",
        elementId: arrow.id,
        anchor: "label",
      });

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        mouse.moveTo(351, 200);
        expect(h.state.textToolHover).toBe(null);
        mouse.clickAt(351, 200);
      });
      const editor = await getTextEditor();
      updateTextEditor(editor, "free");
      Keyboard.exitTextEditor(editor);

      expect(h.elements.length).toBe(2);
      expect((h.elements[1] as ExcalidrawTextElement).containerId).toBe(null);
      expect(arrow.boundElements).toBe(null);
    });

    it("should show the text cursor over a label the text tool would edit", async () => {
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();
      updateTextEditor(editor, "Hello!");
      Keyboard.exitTextEditor(editor);

      UI.clickTool("text");
      // over the label (60x25, centered in the rectangle)
      mouse.moveTo(55, 57.5);
      expect(GlobalTestState.interactiveCanvas.style.cursor).toBe(
        CURSOR_TYPE.TEXT,
      );
      // inside the rectangle but off the label: a click creates free text
      mouse.moveTo(20, 30);
      expect(GlobalTestState.interactiveCanvas.style.cursor).toBe(
        CURSOR_TYPE.CROSSHAIR,
      );
    });

    it("should not edit a host-selected text when the text tool clicks elsewhere", async () => {
      const text = API.createElement({
        type: "text",
        text: "selected",
        x: 300,
        y: 300,
        width: 80,
        height: 25,
      });
      API.setElements([...h.elements, text]);
      UI.clickTool("text");
      // a host can select through the API after the tool is active
      API.setSelectedElements([text]);
      expect(h.state.selectedElementIds[text.id]).toBe(true);

      mouse.moveTo(500, 500);
      expect(h.state.textToolHover).toBe(null);
      mouse.clickAt(500, 500);
      const editor = await getTextEditor();
      expect(h.state.editingTextElement?.id).not.toBe(text.id);
      updateTextEditor(editor, "new");
      Keyboard.exitTextEditor(editor);

      expect(text.text).toBe("selected");
      expect(h.elements.length).toBe(3);
    });

    it("should not label a host-selected container when the text tool clicks elsewhere", async () => {
      UI.clickTool("text");
      API.setSelectedElements([rectangle]);
      expect(h.state.selectedElementIds[rectangle.id]).toBe(true);

      mouse.moveTo(400, 400);
      expect(h.state.textToolHover).toBe(null);
      mouse.clickAt(400, 400);
      const editor = await getTextEditor();
      updateTextEditor(editor, "free");
      Keyboard.exitTextEditor(editor);

      const text = h.elements[1] as ExcalidrawTextElement;
      expect(text.containerId).toBe(null);
      expect(rectangle.boundElements).toBe(null);
    });

    it("should end the text tool's turn when the pending container is deleted before pointerup", () => {
      UI.clickTool("text");
      mouse.downAt(55, 57.5);
      expect(h.elements.length).toBe(1);

      // a collaborator deletes the container mid-press
      API.setElements([newElementWith(rectangle, { isDeleted: true })]);
      mouse.upAt(55, 57.5);

      expect(h.elements.filter((el) => !el.isDeleted)).toEqual([]);
      expect(h.state.editingTextElement).toBe(null);
      expect(h.state.activeTool.type).toBe("selection");
    });

    it("should not revive a pending center click when the text tool is left and picked again mid-press", async () => {
      UI.clickTool("text");
      mouse.downAt(55, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });

      Keyboard.keyPress(KEYS.ESCAPE);
      expect(h.state.activeTool.type).toBe("selection");
      UI.clickTool("text");
      // the press belonged to the tool that was left
      mouse.moveTo(175, 57.5);
      expect(h.elements.map((el) => el.type)).toEqual(["rectangle"]);
      mouse.upAt(175, 57.5);
      expect(h.elements.map((el) => el.type)).toEqual(["rectangle"]);
      expect(h.state.editingTextElement).toBe(null);

      // a fresh center click still binds (the release above counted as a
      // click of the re-picked tool and reverted it, as any tool's would)
      UI.clickTool("text");
      mouse.clickAt(55, 57.5);
      const editor = await getTextEditor();
      updateTextEditor(editor, "Label");
      Keyboard.exitTextEditor(editor);
      expect((h.elements[1] as ExcalidrawTextElement).containerId).toBe(
        rectangle.id,
      );
    });

    it("should drop a pending center click when the browser cancels the pointer", async () => {
      UI.clickTool("text");
      const touch = new Pointer("touch", 7);
      touch.downAt(55, 57.5);
      // finger jitter, well under the drag threshold — and what makes the
      // finger, not the mouse that drew the rectangle, the last pointer to
      // have moved, as in a touch-only session
      touch.moveTo(56, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });

      // scroll / palm rejection: no pointerup will follow
      fireEvent.pointerCancel(GlobalTestState.interactiveCanvas, {
        pointerId: 7,
        pointerType: "touch",
        clientX: 55,
        clientY: 57.5,
      });
      // the outline was the armed click's: it goes with it, before any other
      // pointer moves (no finger is left to refresh it)
      expect(h.state.textToolHover).toBe(null);
      // the gesture is gone with the pointer: nothing listens for movement
      // any more, and the tool is still the user's
      mouse.moveTo(175, 57.5);
      expect(h.elements.map((el) => el.type)).toEqual(["rectangle"]);
      expect(h.state.editingTextElement).toBe(null);
      expect(h.state.activeTool.type).toBe("text");

      // the next center click is an ordinary one — nothing of the canceled
      // press replays into it
      mouse.clickAt(55, 57.5);
      const editor = await getTextEditor();
      updateTextEditor(editor, "Label");
      Keyboard.exitTextEditor(editor);
      expect((h.elements[1] as ExcalidrawTextElement).containerId).toBe(
        rectangle.id,
      );
    });

    it("should clear the armed outline when a second finger discards a pending center click", () => {
      UI.clickTool("text");
      const first = new Pointer("touch", 7);
      const second = new Pointer("touch", 8);
      first.downAt(55, 57.5);
      // jitter: the finger is the last pointer to have moved (see above)
      first.moveTo(56, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });

      // pinch/pan intent: the first press is torn down unresolved, and its
      // outline with it — no finger hovers to refresh it later
      second.downAt(300, 300);
      expect(h.state.textToolHover).toBe(null);
      first.upAt(55, 57.5);
      second.upAt(300, 300);
      expect(h.state.textToolHover).toBe(null);
      expect(h.elements.map((el) => el.type)).toEqual(["rectangle"]);
    });

    it("should not refresh the hover from a lifted finger's position when the viewport moves", async () => {
      const text = API.createElement({
        type: "text",
        text: "free",
        x: 300,
        y: 300,
        width: 40,
        height: 25,
      });
      API.setElements([...h.elements, text]);
      UI.clickTool("text");
      UI.clickTool("lock");
      const touch = new Pointer("touch", 7);

      // a tap on the text (with some finger jitter) edits it
      touch.downAt(320, 312);
      touch.moveTo(322, 312);
      touch.upAt(322, 312);
      let editor = await getTextEditor();
      expect(h.state.editingTextElement?.id).toBe(text.id);
      Keyboard.exitTextEditor(editor);
      expect(h.state.activeTool.type).toBe("text");
      expect(h.state.textToolHover).toBe(null);
      // a finger doesn't hover: a viewport change has nothing to re-resolve,
      // not even where it lifted, over the text
      API.setAppState({ scrollY: h.state.scrollY - 1 });
      expect(h.state.textToolHover).toBe(null);
      API.setAppState({ scrollY: h.state.scrollY + 1 });
      expect(h.state.textToolHover).toBe(null);

      // a short drag from an empty container's center still binds a label;
      // once its editor closes, the lifted finger doesn't bring the outline
      // back either
      touch.downAt(55, 57.5);
      touch.moveTo(65, 57.5);
      touch.upAt(65, 57.5);
      editor = await getTextEditor();
      expect(h.state.editingTextElement?.containerId).toBe(rectangle.id);
      Keyboard.exitTextEditor(editor);
      expect(h.state.textToolHover).toBe(null);
      API.setAppState({ scrollY: h.state.scrollY - 1 });
      expect(h.state.textToolHover).toBe(null);
      API.setAppState({ zoom: { value: 2 as typeof h.state.zoom.value } });
      API.setAppState({ zoom: { value: 1 as typeof h.state.zoom.value } });
      expect(h.state.textToolHover).toBe(null);
    });
    it("should refresh the hover when the viewport scrolls or zooms under a still pointer", async () => {
      const text = API.createElement({
        type: "text",
        text: "free",
        x: 300,
        y: 300,
        width: 40,
        height: 25,
      });
      API.setElements([...h.elements, text]);
      UI.clickTool("text");

      // container target, scrolled away and back
      mouse.moveTo(55, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });
      fireEvent.wheel(GlobalTestState.interactiveCanvas, { deltaY: 400 });
      await waitFor(() => expect(h.state.scrollY).not.toBe(0));
      expect(h.state.textToolHover).toBe(null);
      fireEvent.wheel(GlobalTestState.interactiveCanvas, { deltaY: -400 });
      await waitFor(() => expect(h.state.scrollY).toBe(0));
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });

      // text target
      mouse.moveTo(320, 312);
      expect(h.state.textToolHover).toEqual({
        type: "text",
        elementId: text.id,
      });
      fireEvent.wheel(GlobalTestState.interactiveCanvas, { deltaY: 400 });
      await waitFor(() => expect(h.state.scrollY).not.toBe(0));
      expect(h.state.textToolHover).toBe(null);
      fireEvent.wheel(GlobalTestState.interactiveCanvas, { deltaY: -400 });
      await waitFor(() => expect(h.state.scrollY).toBe(0));
      expect(h.state.textToolHover).toEqual({
        type: "text",
        elementId: text.id,
      });

      // a zoom about the viewport origin (as from the keyboard) moves the
      // rectangle's center away from the still pointer
      mouse.moveTo(55, 57.5);
      expect(h.state.textToolHover).toEqual({
        type: "container",
        elementId: rectangle.id,
      });
      API.setAppState({ zoom: { value: 2 as typeof h.state.zoom.value } });
      expect(h.state.textToolHover).toBe(null);
    });

    it("should reset the text element angle to the container's when binding to rotated non-arrow container", async () => {
      const text = API.createElement({
        type: "text",
        text: "Hello World!",
        angle: 45,
      });
      const rectangle = API.createElement({
        type: "rectangle",
        width: 90,
        height: 75,
        angle: 30,
      });

      API.setElements([rectangle, text]);

      API.setSelectedElements([rectangle, text]);

      h.app.actionManager.executeAction(actionBindText);

      expect(text.angle).toBe(30);
      expect(rectangle.angle).toBe(30);
    });

    it("should reset the text element angle to 0 when binding to rotated arrow container", async () => {
      const text = API.createElement({
        type: "text",
        text: "Hello World!",
        angle: 45,
      });
      const arrow = API.createElement({
        type: "arrow",
        width: 90,
        height: 75,
        angle: 30,
      });

      API.setElements([arrow, text]);

      API.setSelectedElements([arrow, text]);

      h.app.actionManager.executeAction(actionBindText);

      expect(text.angle).toBe(0);
      expect(arrow.angle).toBe(30);
    });

    it("should keep the text label at 0 degrees when used as an arrow label", async () => {
      const arrow = API.createElement({
        type: "arrow",
        width: 90,
        height: 75,
        angle: 30,
      });

      API.setElements([arrow]);
      API.setSelectedElements([arrow]);

      mouse.doubleClickAt(
        arrow.x + arrow.width / 2,
        arrow.y + arrow.height / 2,
      );

      const editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");

      Keyboard.exitTextEditor(editor);

      expect(h.elements[1].angle).toBe(0);
    });

    it("should keep the text label at the same degrees when used as a non-arrow label", async () => {
      const rectangle = API.createElement({
        type: "rectangle",
        width: 90,
        height: 75,
        angle: 30,
      });

      API.setElements([rectangle]);
      API.setSelectedElements([rectangle]);

      mouse.doubleClickAt(
        rectangle.x + rectangle.width / 2,
        rectangle.y + rectangle.height / 2,
      );

      const editor = await getTextEditor();

      updateTextEditor(editor, "Hello World!");

      Keyboard.exitTextEditor(editor);

      expect(h.elements[1].angle).toBe(30);
    });
  });

  describe("Test theme change", () => {
    const { h } = window;

    // Helper to compare colors (browser may return rgb format)
    const colorsAreEqual = (color1: string, color2: string) => {
      return colorToHex(color1) === colorToHex(color2);
    };

    beforeEach(async () => {
      await render(
        <Excalidraw
          handleKeyboardGlobally={true}
          initialData={{
            appState: {
              theme: THEME.LIGHT,
            },
          }}
        />,
      );
      API.setElements([]);
    });

    it("should update textarea color when theme changes to dark mode and back", async () => {
      const originalColor = "#ff0000";

      const textElement = API.createElement({
        type: "text",
        text: "test",
        strokeColor: originalColor,
      });

      API.setElements([textElement]);

      mouse.doubleClickOn(textElement as ExcalidrawTextElement);

      const editor = await getTextEditor({ waitForEditor: true });

      expect(colorsAreEqual(editor.style.color, originalColor)).toBe(true);

      act(() => {
        h.setState({ theme: THEME.DARK });
        // Trigger element mutation to fire onChange callback
        h.app.scene.mutateElement(textElement, {});
      });
      expect(
        colorsAreEqual(editor.style.color, applyDarkModeFilter(originalColor)),
      ).toBe(true);

      act(() => {
        h.setState({ theme: THEME.LIGHT });
        h.app.scene.mutateElement(textElement, {});
      });
      expect(colorsAreEqual(editor.style.color, originalColor)).toBe(true);
    });
  });

  describe("autoResize handle", () => {
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      API.setElements([]);
    });

    /**
     * a fixed-width text wrapped onto two lines. `originalText`/`autoResize`
     * are set after the fact — `API.createElement` accepts neither, and would
     * otherwise leave an autogrowing element whose `originalText` still holds
     * the line break.
     */
    const wrappedText = (
      overrides: Partial<ExcalidrawTextElement> = {},
    ): ExcalidrawTextElement =>
      ({
        ...API.createElement({
          type: "text",
          id: "text",
          x: 100,
          y: 100,
          width: 300,
          height: 50,
          text: "this is it my friends\nald aksdl askdlasdk",
        }),
        originalText: "this is it my friends ald aksdl askdlasdk",
        autoResize: false,
        ...overrides,
      } as ExcalidrawTextElement);

    // unwrapping resizes the box, so whichever edge the alignment pins has to
    // stay put — otherwise the text slides out from under itself
    it.each([
      { textAlign: "left" as const, edge: (t: ExcalidrawTextElement) => t.x },
      {
        textAlign: "right" as const,
        edge: (t: ExcalidrawTextElement) => t.x + t.width,
      },
      {
        textAlign: "center" as const,
        edge: (t: ExcalidrawTextElement) => t.x + t.width / 2,
      },
    ])("keeps the $textAlign anchor when unwrapping", ({ textAlign, edge }) => {
      API.setElements([wrappedText({ textAlign })]);
      API.setAppState({ selectedElementIds: { text: true } });
      expect((h.elements[0] as ExcalidrawTextElement).autoResize).toBe(false);
      const before = edge(h.elements[0] as ExcalidrawTextElement);

      API.executeAction(actionTextAutoResize);

      const text = h.elements[0] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(true);
      // the box really did change size, so the assertion isn't vacuous
      expect(text.width).not.toBeCloseTo(300, 0);
      expect(edge(text)).toBeCloseTo(before, 4);
    });

    it.each([
      {
        verticalAlign: "top" as const,
        edge: (t: ExcalidrawTextElement) => t.y,
      },
      {
        verticalAlign: "bottom" as const,
        edge: (t: ExcalidrawTextElement) => t.y + t.height,
      },
      {
        verticalAlign: "middle" as const,
        edge: (t: ExcalidrawTextElement) => t.y + t.height / 2,
      },
    ])(
      "keeps the $verticalAlign anchor when unwrapping",
      ({ verticalAlign, edge }) => {
        API.setElements([wrappedText({ verticalAlign })]);
        API.setAppState({ selectedElementIds: { text: true } });
        expect((h.elements[0] as ExcalidrawTextElement).autoResize).toBe(false);
        const before = edge(h.elements[0] as ExcalidrawTextElement);

        API.executeAction(actionTextAutoResize);

        const text = h.elements[0] as ExcalidrawTextElement;
        expect(edge(text)).toBeCloseTo(before, 4);
      },
    );

    // a rotated text turns about the center of its box, which (un)wrapping
    // moves: the anchor has to stay put where it's drawn
    it.each(["left", "center", "right"] as const)(
      "keeps the anchor of a rotated %s text where it's drawn when (un)wrapping",
      (textAlign) => {
        API.setElements([
          wrappedText({ textAlign, angle: (Math.PI / 3) as Radians }),
        ]);
        API.setAppState({ selectedElementIds: { text: true } });
        const getDrawnAnchor = () => {
          const text = h.elements[0] as ExcalidrawTextElement;
          const ratio =
            textAlign === "left" ? 0 : textAlign === "right" ? 1 : 0.5;
          return pointRotateRads(
            pointFrom<GlobalPoint>(text.x + text.width * ratio, text.y),
            pointFrom<GlobalPoint>(
              text.x + text.width / 2,
              text.y + text.height / 2,
            ),
            text.angle,
          );
        };
        const [x, y] = getDrawnAnchor();

        API.executeAction(actionTextAutoResize);
        expect((h.elements[0] as ExcalidrawTextElement).autoResize).toBe(true);
        expect(getDrawnAnchor()[0]).toBeCloseTo(x, 4);
        expect(getDrawnAnchor()[1]).toBeCloseTo(y, 4);

        API.executeAction(actionTextAutoResize);
        expect((h.elements[0] as ExcalidrawTextElement).autoResize).toBe(false);
        expect(getDrawnAnchor()[0]).toBeCloseTo(x, 4);
        expect(getDrawnAnchor()[1]).toBeCloseTo(y, 4);
      },
    );

    it("unwraps a text clicked on its handle", async () => {
      // the handle's shown on desktop only
      unmountComponent();
      await render(
        <Excalidraw
          handleKeyboardGlobally={true}
          UIOptions={{ getFormFactor: () => "desktop" }}
        />,
      );
      API.setElements([wrappedText()]);
      API.setAppState({ selectedElementIds: { text: true } });
      const [x, y] = getTextAutoResizeHandle(
        h.elements[0] as ExcalidrawTextElement,
        h.state.zoom.value,
        "desktop",
      )!.center;

      mouse.moveTo(x, y);
      expect(GlobalTestState.interactiveCanvas.style.cursor).toBe(
        CURSOR_TYPE.POINTER,
      );

      mouse.clickAt(x, y);
      const text = h.elements[0] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(true);
      expect(text.text).toBe(text.originalText);
    });

    it("unwraps the text being edited clicked on its handle, still editing it", async () => {
      unmountComponent();
      await render(
        <Excalidraw
          handleKeyboardGlobally={true}
          UIOptions={{ getFormFactor: () => "desktop" }}
        />,
      );
      API.setElements([wrappedText()]);
      mouse.doubleClickAt(110, 110);
      const editor = await getTextEditor();
      // the editor listens for presses outside it from the next frame on
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const [x, y] = getTextAutoResizeHandle(
        h.elements[0] as ExcalidrawTextElement,
        h.state.zoom.value,
        "desktop",
      )!.center;

      mouse.downAt(x, y);
      // (as the browser does, the press on the canvas taking the focus)
      fireEvent.blur(editor);
      mouse.upAt(x, y);

      const text = h.elements[0] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(true);
      expect(h.state.editingTextElement?.id).toBe(text.id);
      expect(editor.style.whiteSpace).toBe("pre");
    });

    it("toggles auto-resizing of the selected texts with Alt+W, wrapping at the max width at most", () => {
      const line = "Excalidraw is an opensource virtual collaborative ";
      // (10px a character in tests)
      API.setElements([
        API.createElement({
          type: "text",
          id: "long",
          text: line.repeat(5).trim(),
          width: 2490,
          height: 25,
        }),
        API.createElement({
          type: "text",
          id: "short",
          text: "short",
          y: 200,
          width: 50,
          height: 25,
        }),
      ]);
      API.setAppState({ selectedElementIds: { long: true, short: true } });
      const texts = () => h.elements as ExcalidrawTextElement[];
      const [longWidth, shortWidth] = texts().map((text) => text.width);

      const toggle = () =>
        Keyboard.withModifierKeys({ alt: true }, () => Keyboard.keyPress("w"));

      toggle();
      expect(texts().map((text) => text.autoResize)).toEqual([false, false]);
      // (a text keeping its width gets a pixel to spare, not to be on the
      // verge of wrapping)
      expect(texts().map((text) => text.width)).toEqual([
        TEXT_MAX_WRAP_WIDTH,
        shortWidth + 1,
      ]);
      expect(texts()[0].text).toContain("\n");

      toggle();
      expect(texts().map((text) => text.autoResize)).toEqual([true, true]);
      expect(texts().map((text) => text.width)).toEqual([
        longWidth,
        shortWidth,
      ]);
    });

    // Alt shortcuts go by the key's letter where the layout gives one, and
    // by its (QWERTY) position otherwise — e.g. on macOS, where Alt changes
    // the character
    it.each([
      { layout: "AZERTY", w: { key: "w", code: "KeyZ" } },
      { layout: "AZERTY", z: { key: "z", code: "KeyW" } },
      { layout: "macOS", w: { key: "∑", code: "KeyW" } },
      { layout: "macOS", z: { key: "Ω", code: "KeyZ" } },
    ])(
      "tells Alt+W from Alt+Z (zen mode) on $layout ($w.key$z.key)",
      ({ w, z }) => {
        API.setElements([wrappedText()]);
        API.setAppState({ selectedElementIds: { text: true } });

        fireEvent.keyDown(document, { ...(w ?? z), altKey: true });

        expect((h.elements[0] as ExcalidrawTextElement).autoResize).toBe(!!w);
        expect(h.state.zenModeEnabled).toBe(!!z);
      },
    );

    it("hints at Alt+W for a selected wrapped text, and while editing a text", async () => {
      const hint = () =>
        h.app.ownerDocument.querySelector(".HintViewer")?.textContent ?? "";
      const toggleHint = "to toggle text auto-resize";

      API.setElements([wrappedText()]);
      API.setAppState({ selectedElementIds: { text: true } });
      await waitFor(() => expect(hint()).toContain(toggleHint));

      // not for a text that doesn't wrap...
      API.executeAction(actionTextAutoResize);
      await waitFor(() => expect(hint()).toContain("to edit text"));
      expect(hint()).not.toContain(toggleHint);

      // ...until it's edited
      mouse.doubleClickAt(110, 110);
      await getTextEditor();
      await waitFor(() => expect(hint()).toContain("to finish editing"));
      expect(hint()).toContain(toggleHint);
    });

    it("toggles auto-resizing of the text being edited with Alt+W", async () => {
      API.setElements([wrappedText()]);
      mouse.doubleClickAt(110, 110);
      const editor = await getTextEditor();
      expect(editor.style.whiteSpace).toBe("pre-wrap");

      fireEvent.keyDown(editor, { key: "w", altKey: true });
      let text = h.elements[0] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(true);
      expect(text.text).toBe(text.originalText);
      expect(h.state.editingTextElement?.id).toBe(text.id);
      expect(editor.style.whiteSpace).toBe("pre");

      fireEvent.keyDown(editor, { key: "w", altKey: true });
      text = h.elements[0] as ExcalidrawTextElement;
      expect(text.autoResize).toBe(false);
      expect(editor.style.whiteSpace).toBe("pre-wrap");
    });

    it("leaves the canvas no cursor of the text's own while it's edited", async () => {
      API.setElements([wrappedText()]);
      const canvas = GlobalTestState.interactiveCanvas;

      // selected: the move cursor over it, a resize cursor over its handles
      mouse.clickAt(110, 110);
      expect(canvas.style.cursor).toBe(CURSOR_TYPE.MOVE);

      // edited: neither would show until the pointer next moves over the
      // canvas, flashing once it leaves the editor
      mouse.clickAt(110, 110);
      await getTextEditor();
      expect(canvas.style.cursor).not.toBe(CURSOR_TYPE.MOVE);

      // nor has the edited text the transform handles it isn't drawn with
      // (it is selected here, as a text just created is)
      API.setAppState({ selectedElementIds: { text: true } });
      const text = h.elements[0] as ExcalidrawTextElement;
      mouse.moveTo(text.x + text.width / 2, text.y - 4);
      expect(canvas.style.cursor).not.toContain("resize");
    });

    it("gives the canvas, from over the editor, the cursor of where the pointer would leave it", async () => {
      API.setElements([wrappedText()]);
      const canvas = GlobalTestState.interactiveCanvas;
      mouse.doubleClickAt(110, 110);
      const editor = await getTextEditor();
      const text = h.elements[0] as ExcalidrawTextElement;
      const y = text.y + text.height / 2;

      // nearest a side: its handle's, which the canvas would otherwise only
      // set a frame after the pointer got there
      fireEvent.pointerMove(editor, {
        clientX: text.x + text.width - 5,
        clientY: y,
      });
      expect(canvas.style.cursor).toBe("ew-resize");

      // nearest the top or bottom: the canvas' own
      fireEvent.pointerMove(editor, {
        clientX: text.x + text.width / 2,
        clientY: y,
      });
      expect(canvas.style.cursor).not.toContain("resize");
    });

    it("resizes a text dragged by its side while editing it", async () => {
      API.setElements([
        API.createElement({
          type: "text",
          text: "Excalidraw editor is great!",
          x: 100,
          y: 100,
        }),
      ]);
      mouse.doubleClickAt(110, 110);
      const editor = await getTextEditor();
      // the editor listens for presses outside it from the next frame on
      await new Promise((resolve) => requestAnimationFrame(resolve));

      const text = h.elements[0] as ExcalidrawTextElement;
      const { width, height } = text;
      const x = text.x + text.width + 4;
      const y = text.y + text.height / 2;
      mouse.downAt(x, y);
      mouse.moveTo(x - 40, y);
      mouse.moveTo(x - 80, y);
      mouse.upAt(x - 80, y);

      const resized = h.elements[0] as ExcalidrawTextElement;
      expect(resized.autoResize).toBe(false);
      expect(resized.width).toBeCloseTo(width - 80);
      expect(resized.height).toBeGreaterThan(height);
      // still editing
      expect(h.state.editingTextElement?.id).toBe(text.id);
      expect(await getTextEditor({ waitForEditor: false })).toBe(editor);

      // a click on the side submits, as anywhere else on the canvas
      mouse.clickAt(resized.x + resized.width + 4, y);
      expect(h.state.editingTextElement).toBe(null);
    });

    it("snaps the dragged side of a text being edited to other elements", async () => {
      API.setElements([
        API.createElement({
          type: "text",
          text: "Excalidraw editor is great!",
          x: 100,
          y: 100,
        }),
        API.createElement({
          type: "rectangle",
          x: 300,
          y: 200,
          width: 100,
          height: 100,
        }),
      ]);
      API.setAppState({
        objectsSnapModeEnabled: true,
        // (elements are snapped to only if in the viewport)
        width: 1000,
        height: 1000,
      });
      mouse.doubleClickAt(110, 110);
      await getTextEditor();
      // the editor listens for presses outside it from the next frame on
      await new Promise((resolve) => requestAnimationFrame(resolve));

      const text = h.elements[0] as ExcalidrawTextElement;
      const x = text.x + text.width + 4;
      const y = text.y + text.height / 2;
      mouse.downAt(x, y);
      // 3px short of the rectangle's left edge
      mouse.moveTo(307, y);
      expect(text.x + text.width).toBe(300);
      // the guide line follows the snapped side
      mouse.moveTo(306, y);
      expect(h.state.snapLines.length).toBe(1);

      mouse.upAt(306, y);
      expect(h.state.snapLines.length).toBe(0);
      expect(text.x + text.width).toBe(300);
    });
  });

  describe("history", () => {
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      API.setElements([]);
    });

    // Creating a text used to land in two history entries — the empty element,
    // then its content — so the first undo restored a live, zero-content
    // element. For a text bound to an arrow endpoint that also left the
    // endpoint occupied by something invisible.
    //
    // The invariant behind the single-undo behaviour is that creating the
    // element must not be captured on its own. Pointerup has more than one
    // capture site and they don't all fire in every environment, so assert the
    // stack directly rather than only the observable undo.
    it("does not open a history entry until the text is submitted", async () => {
      const stackSize = () => (h.history as any).undoStack.length;

      UI.clickTool("text");
      const before = stackSize();

      mouse.clickAt(400, 400);
      const editor = await getTextEditor();
      expect(stackSize()).toBe(before);

      updateTextEditor(editor, "plain");
      Keyboard.exitTextEditor(editor);
      expect(stackSize()).toBe(before + 1);
    });

    it("removes a plain text in a single undo", async () => {
      UI.clickTool("text");
      mouse.clickAt(400, 400);
      const editor = await getTextEditor();
      updateTextEditor(editor, "plain");
      Keyboard.exitTextEditor(editor);

      Keyboard.undo();

      expect(h.elements.filter((el) => !el.isDeleted)).toHaveLength(0);
    });
  });

  describe("bullet and checklist editing", () => {
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      API.setElements([]);
    });

    it("auto-converts markdown prefixes while ignoring mid-line triggers, deletes, and IME composition", async () => {
      UI.clickTool("text");
      mouse.clickAt(200, 200);
      const editor = await getTextEditor();

      // `- ` -> `• `
      editor.value = "- ";
      editor.selectionStart = 2;
      editor.selectionEnd = 2;
      fireEvent.input(editor);
      expect(editor.value).toBe("• ");
      expect(editor.selectionStart).toBe(2);

      // `* ` -> `• `
      editor.value = "* item";
      editor.selectionStart = 2;
      editor.selectionEnd = 2;
      fireEvent.input(editor);
      expect(editor.value).toBe("• item");
      expect(editor.selectionStart).toBe(2);

      // `[] ` -> `[ ] `
      editor.value = "[] task";
      editor.selectionStart = 3;
      editor.selectionEnd = 3;
      fireEvent.input(editor);
      expect(editor.value).toBe("[ ] task");
      expect(editor.selectionStart).toBe(4);

      // Mid-line `- ` is left alone
      editor.value = "hello - world";
      editor.selectionStart = 8;
      editor.selectionEnd = 8;
      fireEvent.input(editor);
      expect(editor.value).toBe("hello - world");

      // Delete inputType should not convert `- ` back into `• `
      editor.value = "- ";
      editor.selectionStart = 2;
      editor.selectionEnd = 2;
      fireEvent(
        editor,
        new InputEvent("input", {
          bubbles: true,
          inputType: "deleteContentBackward",
        }),
      );
      expect(editor.value).toBe("- ");

      // IME composition guards against conversion until composition ends
      fireEvent.compositionStart(editor);
      editor.value = "- ";
      editor.selectionStart = 2;
      editor.selectionEnd = 2;
      fireEvent.input(editor);
      expect(editor.value).toBe("- ");
      fireEvent.compositionEnd(editor);

      fireEvent.input(editor);
      expect(editor.value).toBe("• ");
    });

    it("converts `-` followed by Space across separate input events and subsequent typing", async () => {
      UI.clickTool("text");
      mouse.clickAt(200, 200);
      const editor = await getTextEditor();

      const typeSequential = (target: HTMLTextAreaElement, text: string) => {
        for (const ch of text) {
          const start = target.selectionStart;
          const end = target.selectionEnd;
          const nextValue =
            target.value.slice(0, start) + ch + target.value.slice(end);
          const nextCaret = start + ch.length;

          Keyboard.keyDown(ch, target);
          target.value = nextValue;
          target.selectionStart = nextCaret;
          target.selectionEnd = nextCaret;
          fireEvent(
            target,
            new InputEvent("input", {
              bubbles: true,
              inputType: "insertText",
              data: ch,
            }),
          );
          Keyboard.keyUp(ch, target);
        }
      };

      typeSequential(editor, "-");
      expect(editor.value).toBe("-");
      expect(editor.selectionStart).toBe(1);

      typeSequential(editor, " ");
      expect(editor.value).toBe("• ");
      expect(editor.selectionStart).toBe(2);

      typeSequential(editor, "first space");
      expect(editor.value).toBe("• first space");
      expect(editor.selectionStart).toBe(13);

      Keyboard.exitTextEditor(editor);
      expect((h.elements[0] as ExcalidrawTextElement).originalText).toBe(
        "• first space",
      );

      // Separate input events also preserve `* `, `[] `, mid-line spacing, and delete
      UI.clickTool("text");
      mouse.clickAt(300, 300);
      const secondEditor = await getTextEditor();

      typeSequential(secondEditor, "* star");
      expect(secondEditor.value).toBe("• star");

      secondEditor.value = "";
      secondEditor.selectionStart = 0;
      secondEditor.selectionEnd = 0;
      typeSequential(secondEditor, "[] task");
      expect(secondEditor.value).toBe("[ ] task");

      secondEditor.value = "";
      secondEditor.selectionStart = 0;
      secondEditor.selectionEnd = 0;
      typeSequential(secondEditor, "mid - dash");
      expect(secondEditor.value).toBe("mid - dash");

      // Deleting back to `- ` does not reconvert
      secondEditor.value = "- ";
      secondEditor.selectionStart = 2;
      secondEditor.selectionEnd = 2;
      fireEvent(
        secondEditor,
        new InputEvent("input", {
          bubbles: true,
          inputType: "deleteContentBackward",
        }),
      );
      expect(secondEditor.value).toBe("- ");
    });

    it("converts committed list prefixes on compositionend without trailing input, while preserving delete suppression", async () => {
      UI.clickTool("text");
      mouse.clickAt(200, 200);
      const editor = await getTextEditor();

      // Composition sequence matching Chromium/WebKit browsers: input fires
      // with isComposing: true, followed by compositionend with no extra input.
      fireEvent.compositionStart(editor);

      editor.value = "-";
      editor.selectionStart = 1;
      editor.selectionEnd = 1;
      fireEvent(
        editor,
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertCompositionText",
          data: "-",
          isComposing: true,
        }),
      );
      expect(editor.value).toBe("-");

      editor.value = "- ";
      editor.selectionStart = 2;
      editor.selectionEnd = 2;
      fireEvent(
        editor,
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertCompositionText",
          data: "- ",
          isComposing: true,
        }),
      );
      expect(editor.value).toBe("- ");

      fireEvent.compositionEnd(editor);
      expect(editor.value).toBe("• ");
      expect(editor.selectionStart).toBe(2);
      expect(editor.selectionEnd).toBe(2);
      expect((h.elements[0] as ExcalidrawTextElement).originalText).toBe("• ");

      // Continue typing normal text after composition commits
      editor.value = `${editor.value}first space`;
      editor.selectionStart = editor.value.length;
      editor.selectionEnd = editor.value.length;
      fireEvent(
        editor,
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "first space",
        }),
      );
      expect(editor.value).toBe("• first space");

      // Deletion inside composition should not convert `- ` on compositionend
      fireEvent.compositionStart(editor);
      editor.value = "- ";
      editor.selectionStart = 2;
      editor.selectionEnd = 2;
      fireEvent(
        editor,
        new InputEvent("input", {
          bubbles: true,
          inputType: "deleteCompositionText",
          isComposing: true,
        }),
      );
      fireEvent.compositionEnd(editor);
      expect(editor.value).toBe("- ");

      Keyboard.exitTextEditor(editor);
      expect((h.elements[0] as ExcalidrawTextElement).originalText).toBe("- ");
    });

    it("continues list items on Enter, preserves Tab indentation, and exits on empty item", async () => {
      UI.clickTool("text");
      mouse.clickAt(200, 200);
      const editor = await getTextEditor();

      updateTextEditor(editor, "• first");
      editor.selectionStart = 7;
      editor.selectionEnd = 7;

      const listEnterEvent = new KeyboardEvent("keydown", {
        key: KEYS.ENTER,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        editor.dispatchEvent(listEnterEvent);
      });
      expect(listEnterEvent.defaultPrevented).toBe(true);
      expect(editor.value).toBe("• first\n• ");
      expect(editor.selectionStart).toBe(10);

      // Indent second item with Tab, then press Enter to preserve indent
      fireEvent.keyDown(editor, { key: KEYS.TAB });
      expect(editor.value).toBe("• first\n    • ");
      editor.value = "• first\n    • nested";
      editor.selectionStart = editor.value.length;
      editor.selectionEnd = editor.value.length;
      fireEvent.keyDown(editor, { key: KEYS.ENTER });
      expect(editor.value).toBe("• first\n    • nested\n    • ");

      // Outdent and test empty-item exit
      fireEvent.keyDown(editor, { key: KEYS.TAB, shiftKey: true });
      expect(editor.value).toBe("• first\n    • nested\n• ");
      fireEvent.keyDown(editor, { key: KEYS.ENTER });
      expect(editor.value).toBe("• first\n    • nested\n");

      // Shift+Enter does not intercept as list continuation
      updateTextEditor(editor, "[x] checked");
      editor.selectionStart = editor.value.length;
      editor.selectionEnd = editor.value.length;
      const shiftEnterEvent = new KeyboardEvent("keydown", {
        key: KEYS.ENTER,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        editor.dispatchEvent(shiftEnterEvent);
      });
      expect(shiftEnterEvent.defaultPrevented).toBe(false);
      expect(editor.value).toBe("[x] checked");

      // Plain Enter on checked item continues as unchecked `[ ] `
      fireEvent.keyDown(editor, { key: KEYS.ENTER });
      expect(editor.value).toBe("[x] checked\n[ ] ");

      // Ctrl/Cmd+Enter still submits and exits the editor
      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyDown(KEYS.ENTER, editor);
      });
      expect(h.state.editingTextElement).toBeNull();
      expect((h.elements[0] as ExcalidrawTextElement).originalText).toBe(
        "[x] checked\n[ ] ",
      );
    });

    it("edits existing list text and preserves caret and focus on toolbar actions and shortcuts", async () => {
      const text = API.createElement({
        type: "text",
        text: "alpha\nbeta",
        x: 100,
        y: 100,
      });
      API.setElements([text]);

      mouse.doubleClickAt(text.x + 5, text.y + 5);
      const editor = await getTextEditor();
      editor.setSelectionRange(1, 8);

      const bulletBtn = queryByTestId(document.body, "toggle-bullet-list")!;
      const checklistBtn = queryByTestId(document.body, "toggle-checklist")!;
      expect(bulletBtn).not.toBeNull();
      expect(checklistBtn).not.toBeNull();
      expect(bulletBtn).toHaveAttribute("aria-pressed", "false");

      // Click toolbar button -> applies bullets and preserves focus & updated selection
      fireEvent.click(bulletBtn);
      await waitFor(() => expect(editor.value).toBe("• alpha\n• beta"));
      expect(editor.selectionStart).toBe(3);
      expect(editor.selectionEnd).toBe(12);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.activeElement).toBe(editor);
      expect(
        queryByTestId(document.body, "toggle-bullet-list"),
      ).toHaveAttribute("aria-pressed", "true");

      // Switch to checklist via Ctrl/Cmd+Shift+9 shortcut while editing
      fireEvent.keyDown(editor, {
        code: CODES.NINE,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(editor.value).toBe("[ ] alpha\n[ ] beta");
      expect(editor.selectionStart).toBe(5);
      expect(editor.selectionEnd).toBe(16);
      expect(queryByTestId(document.body, "toggle-checklist")).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // Toggle off via Ctrl/Cmd+Shift+8 -> bullet -> off
      fireEvent.keyDown(editor, {
        code: CODES.EIGHT,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(editor.value).toBe("• alpha\n• beta");
      fireEvent.keyDown(editor, {
        code: CODES.EIGHT,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(editor.value).toBe("alpha\nbeta");

      Keyboard.exitTextEditor(editor);
      expect(
        (API.getSelectedElements()[0] as ExcalidrawTextElement).originalText,
      ).toBe("alpha\nbeta");
    });

    it("supports sticky notes and single-step undo/redo when creating lists", async () => {
      UI.clickTool("text");
      mouse.clickAt(300, 300);
      const editor = await getTextEditor();
      editor.value = "- ";
      editor.selectionStart = 2;
      editor.selectionEnd = 2;
      fireEvent.input(editor);
      editor.value = "• item 1";
      editor.selectionStart = 8;
      editor.selectionEnd = 8;
      fireEvent.input(editor);
      fireEvent.keyDown(editor, { key: KEYS.ENTER });
      updateTextEditor(editor, "• item 1\n• item 2");
      Keyboard.exitTextEditor(editor);

      expect(h.elements.filter((el) => !el.isDeleted)).toHaveLength(1);
      expect((h.elements[0] as ExcalidrawTextElement).originalText).toBe(
        "• item 1\n• item 2",
      );

      Keyboard.undo();
      expect(h.elements.filter((el) => !el.isDeleted)).toHaveLength(0);

      Keyboard.redo();
      expect(
        (
          h.elements.find((el) => !el.isDeleted) as
            | ExcalidrawTextElement
            | undefined
        )?.originalText,
      ).toBe("• item 1\n• item 2");

      // Sticky note list editing updates container and label geometry cleanly
      const note = API.createElement({
        type: "stickynote",
        x: 100,
        y: 100,
        width: 200,
        height: 200,
      });
      API.setElements([note]);
      mouse.doubleClickAt(note.x + 100, note.y + 100);
      const noteEditor = await getTextEditor();
      updateTextEditor(noteEditor, "[ ] step 1");
      noteEditor.selectionStart = noteEditor.value.length;
      noteEditor.selectionEnd = noteEditor.value.length;
      fireEvent.keyDown(noteEditor, { key: KEYS.ENTER });
      expect(noteEditor.value).toBe("[ ] step 1\n[ ] ");
      Keyboard.exitTextEditor(noteEditor);

      const label = h.elements.find((el) =>
        isTextElement(el),
      ) as ExcalidrawTextElement;
      expect(label.containerId).toBe(note.id);
      expect(label.originalText).toBe("[ ] step 1\n[ ] ");
    });

    it("guards list keyboard shortcuts against IME composition and keyCode 229", async () => {
      UI.clickTool("text");
      mouse.clickAt(200, 200);
      const editor = await getTextEditor();

      updateTextEditor(editor, "item");
      editor.setSelectionRange(4, 4);

      // Active composition via compositionstart/end
      fireEvent.compositionStart(editor);
      fireEvent.keyDown(editor, {
        code: CODES.EIGHT,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(editor.value).toBe("item");

      fireEvent.keyDown(editor, {
        code: CODES.NINE,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(editor.value).toBe("item");
      fireEvent.compositionEnd(editor);

      // Event-level isComposing flag
      fireEvent.keyDown(editor, {
        code: CODES.EIGHT,
        ctrlKey: true,
        shiftKey: true,
        isComposing: true,
      });
      expect(editor.value).toBe("item");

      fireEvent.keyDown(editor, {
        code: CODES.NINE,
        ctrlKey: true,
        shiftKey: true,
        isComposing: true,
      });
      expect(editor.value).toBe("item");

      // keyCode 229 IME sentinel
      fireEvent.keyDown(editor, {
        code: CODES.EIGHT,
        ctrlKey: true,
        shiftKey: true,
        keyCode: 229,
      });
      expect(editor.value).toBe("item");

      fireEvent.keyDown(editor, {
        code: CODES.NINE,
        ctrlKey: true,
        shiftKey: true,
        keyCode: 229,
      });
      expect(editor.value).toBe("item");

      // Both shortcuts work normally once composition has ended
      fireEvent.keyDown(editor, {
        code: CODES.EIGHT,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(editor.value).toBe("• item");

      fireEvent.keyDown(editor, {
        code: CODES.NINE,
        ctrlKey: true,
        shiftKey: true,
      });
      expect(editor.value).toBe("[ ] item");
    });
  });
});
