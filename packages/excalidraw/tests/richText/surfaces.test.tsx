import React from "react";

import { KEYS } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
} from "@excalidraw/element/types";

import {
  restoreCaretPosition,
  saveCaretPosition,
  temporarilyDisableTextEditorBlur,
} from "../../hooks/useTextEditorFocus";
import { Excalidraw } from "../../index";
import { TextareaSurface } from "../../wysiwyg/surfaces/textareaSurface";
import {
  TEXT_EDITOR_CLASS,
  findTextEditorSurface,
  getTextEditorSurface,
  getTextEditorSurfaceOf,
  registerSurface,
  unregisterSurface,
} from "../../wysiwyg/surfaces/types";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { getTextEditor } from "../queries/dom";
import { act, fireEvent, render, waitFor } from "../test-utils";

import type { TextEditorSurface } from "../../wysiwyg/surfaces/types";

const { h } = window;

const openEditor = async (text = "hello world") => {
  const element = API.createElement({
    type: "text",
    text,
  }) as NonDeleted<ExcalidrawTextElement>;
  API.updateScene({
    elements: [element],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  API.setSelectedElements([element]);
  Keyboard.keyPress(KEYS.ENTER);
  return getTextEditor();
};

/** a stand-in rich surface: a div root with a text node inside */
const createDivSurface = (): TextEditorSurface => {
  const el = document.createElement("div");
  el.classList.add(TEXT_EDITOR_CLASS);
  el.append(document.createElement("span"));
  el.firstChild!.appendChild(document.createTextNode("text"));
  const surface: TextEditorSurface = {
    kind: "rich",
    el,
    getValue: () => "text",
    setValue: () => {},
    getSelection: () => ({ start: 0, end: 0, direction: "none" }),
    setSelection: () => {},
    selectAll: () => {},
    focus: () => {},
    contains: (node) => el.contains(node),
    getContentHeight: () => 0,
    applyBaseStyle: () => {},
    render: () => {},
    destroy: () => {
      unregisterSurface(surface);
      el.remove();
    },
  };
  registerSurface(surface);
  return surface;
};

describe("text editor surfaces", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  describe("registry", () => {
    it("finds a surface by its root and by any node inside it", () => {
      const surface = createDivSurface();
      const textNode = surface.el.firstChild!.firstChild!;

      expect(getTextEditorSurface(surface.el)).toBe(surface);
      // only the root itself
      expect(getTextEditorSurface(surface.el.firstChild as Element)).toBe(null);
      expect(getTextEditorSurfaceOf(textNode)).toBe(surface);
      expect(getTextEditorSurfaceOf(surface.el.firstChild)).toBe(surface);
      expect(getTextEditorSurfaceOf(document.body)).toBe(null);
      expect(getTextEditorSurfaceOf(null)).toBe(null);
      expect(getTextEditorSurfaceOf(window)).toBe(null);

      surface.destroy();
      expect(getTextEditorSurface(surface.el)).toBe(null);
    });

    it("ignores an element with the class that no surface owns", () => {
      const div = document.createElement("div");
      div.classList.add(TEXT_EDITOR_CLASS);
      document.body.append(div);

      expect(getTextEditorSurfaceOf(div)).toBe(null);
      expect(findTextEditorSurface(document)).toBe(null);
      div.remove();
    });
  });

  describe("the textarea surface", () => {
    it("is what the editor types into", async () => {
      const editor = await openEditor();
      const surface = findTextEditorSurface(document);

      expect(surface).toBeInstanceOf(TextareaSurface);
      expect(surface!.kind).toBe("textarea");
      expect(surface!.el).toBe(editor);
      expect(getTextEditorSurfaceOf(editor)).toBe(surface);
      expect(surface!.getValue()).toBe("hello world");
      expect(surface!.contains(editor)).toBe(true);
      expect(surface!.contains(document.body)).toBe(false);
    });

    it("reads and writes the value and selection", async () => {
      const editor = await openEditor();
      const surface = getTextEditorSurface(editor)!;

      surface.setValue("abcdef", { start: 1, end: 4, direction: "backward" });
      expect(editor.value).toBe("abcdef");
      expect(surface.getSelection()).toEqual({
        start: 1,
        end: 4,
        direction: "backward",
      });

      // the direction is kept unless given, as with `selectionStart`
      surface.setSelection(2, 3);
      expect(surface.getSelection()).toEqual({
        start: 2,
        end: 3,
        direction: "backward",
      });
      surface.setSelection(0, 6, "forward");
      expect(surface.getSelection().direction).toBe("forward");

      surface.selectAll();
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([0, 6]);
    });

    it("applies base styles", async () => {
      const editor = await openEditor();
      const surface = getTextEditorSurface(editor)!;

      surface.applyBaseStyle({ lineHeight: 1.5, width: "42px" });
      expect(editor.style.lineHeight).toBe("1.5");
      expect(editor.style.width).toBe("42px");
    });

    it("goes away with the editor", async () => {
      const editor = await openEditor();
      const surface = getTextEditorSurface(editor)!;

      Keyboard.exitTextEditor(editor);

      expect(editor.isConnected).toBe(false);
      expect(getTextEditorSurface(editor)).toBe(null);
      expect(findTextEditorSurface(document)).toBe(null);
      expect(surface.el).toBe(editor);
    });
  });

  describe("consumers", () => {
    it("saves and restores the caret through the surface", async () => {
      const editor = await openEditor();
      act(() => {
        editor.setSelectionRange(2, 5);
      });

      const saved = saveCaretPosition(document);
      expect(saved).toEqual({ start: 2, end: 5 });

      act(() => {
        editor.setSelectionRange(0, 0);
      });
      restoreCaretPosition(saved, document);
      await waitFor(() => {
        expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, 5]);
      });
      expect(document.activeElement).toBe(editor);
    });

    it("has no caret to save without an editor", () => {
      expect(saveCaretPosition(document)).toBe(null);
    });

    it("disables the editor's blur for a while", async () => {
      vi.useFakeTimers();
      try {
        const editor = await openEditor();
        const onblur = vi.fn();
        editor.onblur = onblur;

        temporarilyDisableTextEditorBlur(document, 100);
        expect(editor.onblur).toBe(null);
        vi.advanceTimersByTime(100);
        expect(editor.onblur).toBe(onblur);
      } finally {
        vi.useRealTimers();
      }
    });

    it("pans the canvas on a wheel over any node of the editor", async () => {
      await openEditor();
      const surface = createDivSurface();
      document
        .querySelector(".excalidraw-textEditorContainer")!
        .append(surface.el);
      const { scrollX, scrollY } = h.state;

      fireEvent.wheel(surface.el.firstChild!, { deltaX: 30, deltaY: 40 });

      expect(h.state.scrollX).not.toBe(scrollX);
      expect(h.state.scrollY).not.toBe(scrollY);
      surface.destroy();
    });
  });
});
