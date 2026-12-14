import React from "react";

import { FONT_FAMILY, KEYS } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import {
  getDomPointAffinity,
  readDomText,
} from "../../wysiwyg/surfaces/domOffsets";
import { TextareaSurface } from "../../wysiwyg/surfaces/textareaSurface";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import {
  resolveTextEditorMode,
  setTextEditorMode,
} from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { act, fireEvent, render, waitFor } from "../test-utils";

import type { RichSurface } from "../../wysiwyg/surfaces/richSurface";

const { h } = window;

const createText = (
  text: string,
  {
    wrapped,
    ...extra
  }: {
    textStyles?: TextStyles;
    /** the text as wrapped (a fixed-width text's `text`) */
    wrapped?: string;
  } = {},
) => {
  const element = {
    ...API.createElement({
      type: "text",
      text,
      fontSize: 20,
      fontFamily: FONT_FAMILY.Excalifont,
      ...extra,
    }),
    // (as wide as its longest line: 10px a character in tests)
    ...(wrapped
      ? {
          text: wrapped,
          autoResize: false,
          width: Math.max(...wrapped.split("\n").map((l) => l.length)) * 10,
        }
      : {}),
  } as NonDeleted<ExcalidrawTextElement>;
  API.updateScene({
    elements: [element],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return element.id;
};

const openEditor = async (id: string) => {
  API.setSelectedElements([
    h.app.scene.getElement(id) as NonDeleted<ExcalidrawTextElement>,
  ]);
  Keyboard.keyPress(KEYS.ENTER);
  await waitFor(() => expect(findTextEditorSurface(document)).not.toBe(null));
  const surface = findTextEditorSurface(document)!;
  await waitFor(() => expect(document.activeElement).toBe(surface.el));
  return surface;
};

const getText = (id: string) =>
  h.app.scene.getElement(id) as ExcalidrawTextElement;

const getSession = () => h.app.text.textEditorSession!;

const getLines = (surface: RichSurface) =>
  Array.from(surface.el.children) as HTMLElement[];

/** the text node of the `index`th run of line `line` */
const getRunText = (surface: RichSurface, line = 0, index = 0) =>
  getLines(surface)[line].children[index].firstChild as Text;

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

/** what a click, drag or double-click leaves: the DOM's selection */
const selectInDom = (
  anchor: Node,
  anchorOffset: number,
  focus: Node = anchor,
  focusOffset: number = anchorOffset,
) => {
  act(() => {
    document
      .getSelection()!
      .setBaseAndExtent(anchor, anchorOffset, focus, focusOffset);
    document.dispatchEvent(new Event("selectionchange"));
  });
};

const expectInSync = (surface: RichSurface, id: string, text: string) => {
  expect(getSession().text).toBe(text);
  expect(surface.getValue()).toBe(text);
  expect(readDomText(surface.el)).toBe(text);
  expect(getText(id).originalText).toBe(text);
};

describe("rich surface pointer integration", () => {
  beforeEach(async () => {
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
    vi.restoreAllMocks();
  });

  describe("selection from the pointer", () => {
    it("types where a click put the caret", async () => {
      const id = createText("abc\ndef");
      const surface = (await openEditor(id)) as RichSurface;

      selectInDom(getRunText(surface, 1), 1);
      expect(surface.getSelection()).toMatchObject({ start: 5, end: 5 });
      beforeInput(surface, "insertText", "X");
      expectInSync(surface, id, "abc\ndXef");
    });

    it("keeps a click past a wrapped line's end on that line", async () => {
      const id = createText("aaa bbb", { wrapped: "aaa\nbbb" });
      const surface = (await openEditor(id)) as RichSurface;
      const lines = getLines(surface);
      expect(lines).toHaveLength(2);
      // "aaa" and the space dropped at the wrap
      const hang = lines[0].lastElementChild!.firstChild as Text;
      expect(hang.data).toBe(" ");

      expect(getDomPointAffinity(surface.el, hang, 1)).toBe("upstream");
      expect(getDomPointAffinity(surface.el, getRunText(surface, 1), 0)).toBe(
        "downstream",
      );

      selectInDom(hang, 1);
      expect(surface.getSelection()).toMatchObject({ start: 4, end: 4 });
      // a refocus (after every scene update) puts the model's selection
      // back: on the line clicked, not at the next one's start
      act(() => {
        surface.focus({ preventScroll: true });
      });
      expect(lines[0].contains(document.getSelection()!.focusNode)).toBe(true);

      // ...and a click at the next line's start, there
      selectInDom(getRunText(surface, 1), 0);
      act(() => {
        surface.focus({ preventScroll: true });
      });
      expect(lines[1].contains(document.getSelection()!.focusNode)).toBe(true);
      expect(surface.getSelection()).toMatchObject({ start: 4, end: 4 });
    });

    it("styles a word a double-click selected, across runs", async () => {
      const id = createText("one two three", {
        textStyles: [{ start: 5, end: 13, italic: true }],
      });
      const surface = (await openEditor(id)) as RichSurface;
      // "two": "t" in the plain run, "wo" in the italic one
      selectInDom(getRunText(surface, 0, 0), 4, getRunText(surface, 0, 1), 2);
      expect(surface.getSelection()).toMatchObject({
        start: 4,
        end: 7,
        direction: "forward",
      });

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyDown(KEYS.B, surface.el);
      });
      expect(getText(id).textStyles).toEqual([
        { start: 4, end: 5, bold: true },
        { start: 5, end: 7, bold: true, italic: true },
        { start: 7, end: 13, italic: true },
      ]);
    });

    it("replaces what a drag selected backward, over lines", async () => {
      const id = createText("abc\ndef");
      const surface = (await openEditor(id)) as RichSurface;
      selectInDom(getRunText(surface, 1), 2, getRunText(surface, 0), 1);
      expect(surface.getSelection()).toMatchObject({
        start: 1,
        end: 6,
        direction: "backward",
      });
      beforeInput(surface, "insertText", "-");
      expectInSync(surface, id, "a-f");
    });

    it("never drags the selected text", async () => {
      const id = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      const event = new Event("dragstart", { bubbles: true, cancelable: true });
      act(() => {
        getRunText(surface).parentElement!.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
    });

    it("keeps a press inside the editor from the canvas", async () => {
      const id = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      fireEvent.pointerDown(getRunText(surface).parentElement!, {
        button: 0,
        pointerId: 1,
      });
      fireEvent.pointerUp(getRunText(surface).parentElement!, {
        button: 0,
        pointerId: 1,
      });
      expect(findTextEditorSurface(document)).toBe(surface);
      expect(h.state.editingTextElement?.id).toBe(id);
    });
  });

  describe("scroll and zoom while editing", () => {
    it("pans on a wheel over a run, and zooms with Ctrl, the editor following", async () => {
      const id = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      const run = getRunText(surface).parentElement!;
      const { scrollX, scrollY } = h.state;

      act(() => {
        fireEvent.wheel(run, { deltaX: 30, deltaY: 40 });
      });
      expect(h.state.scrollX).not.toBe(scrollX);
      expect(h.state.scrollY).not.toBe(scrollY);

      const zoom = h.state.zoom.value;
      act(() => {
        fireEvent.wheel(run, { deltaY: -100, ctrlKey: true });
      });
      expect(h.state.zoom.value).toBeGreaterThan(zoom);
      expect(surface.el.style.transform).toContain(
        `scale(${h.state.zoom.value})`,
      );
      expect(findTextEditorSurface(document)).toBe(surface);
      expectInSync(surface, id, "abc");
    });
  });

  describe("clicking outside", () => {
    it("submits when the focus goes elsewhere", async () => {
      const id = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      act(() => surface.setSelection(3, 3));
      beforeInput(surface, "insertText", "d");

      const button = document.createElement("button");
      document.body.append(button);
      act(() => {
        button.focus();
      });
      expect(findTextEditorSurface(document)).toBe(null);
      expect(getText(id).originalText).toBe("abcd");
      button.remove();
    });
  });

  describe("auto-fallback", () => {
    it("goes on after a handler throws, and gives the next editors the textarea", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const id = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      act(() => surface.setSelection(3, 3));
      vi.spyOn(getSession(), "applyInputEdit").mockImplementationOnce(() => {
        throw new Error("boom");
      });

      const event = beforeInput(surface, "insertText", "x");
      expect(event.defaultPrevented).toBe(true);
      expect(surface.failures).toBe(1);
      expect(consoleError).toHaveBeenCalled();
      expect(resolveTextEditorMode(document)).toBe("textarea");
      // the DOM shows the model, and this session goes on
      expectInSync(surface, id, "abc");
      beforeInput(surface, "insertText", "d");
      expectInSync(surface, id, "abcd");

      act(() => {
        Keyboard.exitTextEditor(surface.el as unknown as HTMLTextAreaElement);
      });
      expect(getText(id).originalText).toBe("abcd");
      const next = await openEditor(id);
      expect(next).toBeInstanceOf(TextareaSurface);
      expect(next.getValue()).toBe("abcd");
    });

    it("redraws what a handler that threw left half done", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const id = createText("abc\ndef");
      const surface = (await openEditor(id)) as RichSurface;
      act(() => surface.setSelection(0, 0));
      vi.spyOn(getSession(), "applyInputEdit").mockImplementationOnce(() => {
        // (the DOM changed under us, unseen, before the throw)
        getRunText(surface, 1).data = "zzz";
        throw new Error("boom");
      });

      beforeInput(surface, "insertText", "x");
      expect(surface.failures).toBe(1);
      expectInSync(surface, id, "abc\ndef");
      expect(getRunText(surface, 1).data).toBe("def");
    });
  });
});
