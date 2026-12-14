import React from "react";

import { FONT_FAMILY, KEYS } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { readDomText } from "../../wysiwyg/surfaces/domOffsets";

import { MAX_RICH_SURFACE_REPAIRS } from "../../wysiwyg/surfaces/richSurface";
import { TextareaSurface } from "../../wysiwyg/surfaces/textareaSurface";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import {
  resolveTextEditorMode,
  setTextEditorMode,
} from "../../wysiwyg/textEditorMode";
import { Excalidraw } from "../../index";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { act, render, waitFor } from "../test-utils";

import type { RichSurface } from "../../wysiwyg/surfaces/richSurface";

const { h } = window;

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

/** lets mutation observers and microtasks run */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/** the text node of the `index`th run of line `line` */
const getRunText = (surface: RichSurface, line = 0, index = 0) =>
  surface.el.children[line].children[index].firstChild as Text;

const placeCaret = (node: Node, offset: number) => {
  document.getSelection()!.collapse(node, offset);
};

const expectInSync = (surface: RichSurface, id: string, text: string) => {
  expect(getSession().text).toBe(text);
  expect(surface.getValue()).toBe(text);
  expect(readDomText(surface.el)).toBe(text);
  expect(getText(id).originalText).toBe(text);
};

describe("rich surface composition and reconcile", () => {
  beforeEach(async () => {
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
  });

  describe("IME composition", () => {
    it("makes exactly one edit, with no drawing in between", async () => {
      const { id } = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      act(() => surface.setSelection(3, 3));
      const replaceAllElements = vi.spyOn(h.app.scene, "replaceAllElements");
      const [line] = Array.from(surface.el.children);

      surface.el.dispatchEvent(new CompositionEvent("compositionstart"));
      // the IME edits the DOM as it composes
      const text = getRunText(surface);
      text.data = "abck";
      placeCaret(text, 4);
      await settle();
      text.data = "abcか";
      text.data = "abc漢";
      placeCaret(text, 4);
      await settle();
      // a scene update meanwhile only restyles
      act(() => {
        h.app.scene.mutateElement(getText(id), { strokeColor: "#1971c2" });
      });
      await settle();

      expect(surface.el.firstChild).toBe(line);
      expect(text.data).toBe("abc漢");
      expect(getSession().text).toBe("abc");
      expect(getText(id).originalText).toBe("abc");
      expect(replaceAllElements).not.toHaveBeenCalled();

      act(() => {
        surface.el.dispatchEvent(
          new CompositionEvent("compositionend", { data: "漢" }),
        );
      });
      expect(replaceAllElements).toHaveBeenCalledTimes(1);
      expectInSync(surface, id, "abc漢");
      expect(surface.getSelection()).toMatchObject({ start: 4, end: 4 });

      // Safari's input after the end changes nothing: the reconcile is
      // idempotent
      act(() => {
        surface.el.dispatchEvent(
          new InputEvent("input", {
            inputType: "insertCompositionText",
            data: "漢",
          }),
        );
      });
      await settle();
      expect(replaceAllElements).toHaveBeenCalledTimes(1);
      expectInSync(surface, id, "abc漢");
    });

    it("gives what's composed the style there was where it started", async () => {
      const { id } = createText("ab", [{ start: 0, end: 2, italic: true }]);
      const surface = (await openEditor(id)) as RichSurface;
      act(() => {
        surface.setSelection(2, 2);
        getSession().setSelection({ start: 2, end: 2, direction: "none" });
        getSession().applyStylePatch({ bold: true });
      });

      surface.el.dispatchEvent(new CompositionEvent("compositionstart"));
      const text = getRunText(surface);
      text.data = "ab漢字";
      placeCaret(text, 4);
      act(() => {
        surface.el.dispatchEvent(new CompositionEvent("compositionend"));
      });

      expectInSync(surface, id, "ab漢字");
      expect(getText(id).textStyles).toEqual([
        { start: 0, end: 2, italic: true },
        { start: 2, end: 4, bold: true, italic: true },
      ]);
    });

    it("takes the composition on a blur, before the submit", async () => {
      const { id } = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      act(() => surface.setSelection(0, 0));

      surface.el.dispatchEvent(new CompositionEvent("compositionstart"));
      const text = getRunText(surface);
      text.data = "漢abc";
      placeCaret(text, 1);
      act(() => {
        surface.el.blur();
      });

      expect(findTextEditorSurface(document)).toBe(null);
      expect(getText(id).originalText).toBe("漢abc");
    });
  });

  describe("reconcile", () => {
    it("takes a change the browser made itself (autocorrect)", async () => {
      const { id } = createText("hello teh\ncat");
      const surface = (await openEditor(id)) as RichSurface;
      const [first, second] = Array.from(surface.el.children);

      const text = getRunText(surface);
      text.data = "hello the";
      placeCaret(text, 9);
      await settle();

      expectInSync(surface, id, "hello the\ncat");
      // the line it touched is drawn anew, the other kept
      expect(surface.el.children[0]).not.toBe(first);
      expect(surface.el.children[1]).toBe(second);
      expect(surface.getSelection()).toMatchObject({ start: 9, end: 9 });
      expect(surface.repairs).toBe(0);
    });

    it("keeps the styles between a change and the caret", async () => {
      const { id } = createText("teh cat", [{ start: 3, end: 7, bold: true }]);
      const surface = (await openEditor(id)) as RichSurface;

      // autocorrect fixes the first word while the caret is at the end
      getRunText(surface, 0, 0).data = "the";
      placeCaret(getRunText(surface, 0, 1), 4);
      await settle();

      expectInSync(surface, id, "the cat");
      expect(getText(id).textStyles).toEqual([
        { start: 3, end: 7, bold: true },
      ]);
    });

    it("takes a line the browser split, and its blocks are redrawn as ours", async () => {
      const { id } = createText("abcd");
      const surface = (await openEditor(id)) as RichSurface;
      const [line] = Array.from(surface.el.children) as HTMLElement[];

      // as Chrome splits "ab|cd" when a keyboard ignores preventDefault
      const clone = line.cloneNode(true) as HTMLElement;
      getRunText(surface).data = "ab";
      (clone.firstChild!.firstChild as Text).data = "cd";
      line.after(clone);
      placeCaret(clone.firstChild!.firstChild!, 0);
      await settle();

      expectInSync(surface, id, "ab\ncd");
      expect(surface.el.children).toHaveLength(2);
      expect(surface.el.children[1]).not.toBe(clone);
      expect(surface.getSelection()).toMatchObject({ start: 3, end: 3 });
    });

    it("takes a pending change before an input that follows it", async () => {
      const { id } = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      act(() => surface.setSelection(3, 3));

      getRunText(surface).data = "abcd";
      // no microtask in between
      const event = new InputEvent("beforeinput", {
        inputType: "insertText",
        data: "e",
        cancelable: true,
      });
      act(() => {
        placeCaret(getRunText(surface), 4);
        surface.el.dispatchEvent(event);
      });

      expectInSync(surface, id, "abcde");
    });

    it("maps an input's target range as the browser saw the DOM", async () => {
      const { id } = createText("abc\nxyz");
      const surface = (await openEditor(id)) as RichSurface;
      act(() => surface.setSelection(3, 3));

      const text = getRunText(surface);
      text.data = "abcd";
      // no microtask in between: the reconcile redraws the line the target
      // range is in
      const event = new InputEvent("beforeinput", {
        inputType: "insertText",
        data: "e",
        cancelable: true,
      });
      const range = new StaticRange({
        startContainer: text,
        startOffset: 4,
        endContainer: text,
        endOffset: 4,
      });
      Object.defineProperty(event, "getTargetRanges", {
        value: () => [range],
      });
      act(() => {
        placeCaret(text, 4);
        surface.el.dispatchEvent(event);
      });

      expectInSync(surface, id, "abcde\nxyz");
    });

    it("maps an input's target range through what the model made of the DOM", async () => {
      const { id } = createText("abc\nxyz");
      const surface = (await openEditor(id)) as RichSurface;
      act(() => surface.setSelection(3, 3));

      const text = getRunText(surface);
      // a tab, which the model takes as spaces
      text.data = "ab\tc";
      const event = new InputEvent("beforeinput", {
        inputType: "insertText",
        data: "e",
        cancelable: true,
      });
      const range = new StaticRange({
        startContainer: text,
        startOffset: 4,
        endContainer: text,
        endOffset: 4,
      });
      Object.defineProperty(event, "getTargetRanges", {
        value: () => [range],
      });
      act(() => {
        placeCaret(text, 4);
        surface.el.dispatchEvent(event);
      });

      expectInSync(surface, id, "ab        ce\nxyz");
    });

    it("leaves a DOM that already shows the model alone", async () => {
      const { id } = createText("abc");
      const surface = (await openEditor(id)) as RichSurface;
      const replaceAllElements = vi.spyOn(h.app.scene, "replaceAllElements");

      const text = getRunText(surface);
      text.data = "abc";
      await settle();

      expect(replaceAllElements).not.toHaveBeenCalled();
      expectInSync(surface, id, "abc");
    });
  });

  describe("repairs", () => {
    /** a MutationObserver that misses everything: changes go unseen */
    class BlindMutationObserver {
      observe() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }

    /** an unseen change to line 1, found by the next drawing */
    const forceDesync = (surface: RichSurface) => {
      getRunText(surface, 1).data = "zzz";
      const event = new InputEvent("beforeinput", {
        inputType: "insertText",
        data: "x",
        cancelable: true,
      });
      act(() => {
        surface.setSelection(0, 0);
        surface.el.dispatchEvent(event);
      });
    };

    let originalMutationObserver: typeof MutationObserver;
    beforeEach(() => {
      originalMutationObserver = window.MutationObserver;
      window.MutationObserver =
        BlindMutationObserver as unknown as typeof MutationObserver;
    });
    afterEach(() => {
      window.MutationObserver = originalMutationObserver;
    });

    it("redraws a DOM that went out of step with the model", async () => {
      const { id } = createText("abc\ndef");
      const surface = (await openEditor(id)) as RichSurface;

      forceDesync(surface);

      expect(surface.repairs).toBe(1);
      expectInSync(surface, id, "xabc\ndef");
      expect(getRunText(surface, 1).data).toBe("def");
    });

    it(`falls back to the textarea for the next session after ${MAX_RICH_SURFACE_REPAIRS} repairs`, async () => {
      const { id } = createText("abc\ndef");
      const surface = (await openEditor(id)) as RichSurface;

      for (let i = 1; i < MAX_RICH_SURFACE_REPAIRS; i++) {
        forceDesync(surface);
      }
      expect(surface.repairs).toBe(MAX_RICH_SURFACE_REPAIRS - 1);
      expect(resolveTextEditorMode(document)).toBe("rich");

      forceDesync(surface);
      expect(surface.repairs).toBe(MAX_RICH_SURFACE_REPAIRS);
      expect(resolveTextEditorMode(document)).toBe("textarea");
      // this session goes on, and loses nothing
      expectInSync(surface, id, "xxxabc\ndef");

      act(() => {
        Keyboard.exitTextEditor(surface.el as unknown as HTMLTextAreaElement);
      });
      expect(getText(id).originalText).toBe("xxxabc\ndef");

      const next = await openEditor(id);
      expect(next).toBeInstanceOf(TextareaSurface);
      expect(next.getValue()).toBe("xxxabc\ndef");

      // choosing the mode again clears the fallback
      setTextEditorMode("rich");
      expect(resolveTextEditorMode(document)).toBe("rich");
    });
  });
});
