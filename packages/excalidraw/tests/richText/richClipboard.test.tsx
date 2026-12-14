import React from "react";

import { FONT_FAMILY, KEYS, MIME_TYPES } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { createPasteEvent, serializeAsClipboardJSON } from "../../clipboard";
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

const select = (surface: RichSurface, start: number, end = start) => {
  act(() => {
    surface.setSelection(start, end, "none");
  });
};

const expectText = (surface: RichSurface, id: string, text: string) => {
  expect(getSession().text).toBe(text);
  expect(surface.getValue()).toBe(text);
  expect(readDomText(surface.el)).toBe(text);
  expect(getText(id).originalText).toBe(text);
};

/** pastes into the surface; resolves once the paste handler is done */
const paste = async (
  surface: RichSurface,
  types: Parameters<typeof createPasteEvent>[0]["types"],
  extra?: (event: ClipboardEvent) => void,
) => {
  const event = createPasteEvent({ types });
  extra?.(event);
  await act(async () => {
    surface.el.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return event;
};

/** a copy or cut from inside the first run, as the browser targets it */
const clipboardEvent = (surface: RichSurface, type: "copy" | "cut") => {
  // (the test polyfill's ClipboardEvent is always a paste)
  const event = Object.assign(
    new Event(type, { bubbles: true, cancelable: true }),
    { clipboardData: new DataTransfer() },
  ) as ClipboardEvent;
  const reachedDocument = vi.fn();
  document.addEventListener(type, reachedDocument);
  act(() => {
    surface.el.querySelector("span")!.dispatchEvent(event);
  });
  document.removeEventListener(type, reachedDocument);
  return { event, reachedDocument };
};

const pressUndo = (surface: RichSurface) =>
  Keyboard.withModifierKeys({ ctrl: true }, () => {
    Keyboard.keyDown(KEYS.Z, surface.el);
  });

describe("rich surface paste, copy and cut", () => {
  beforeEach(async () => {
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
  });

  describe("paste", () => {
    it("pastes plain text at the caret, normalized, never the browser's", async () => {
      const { id, surface } = await openEditor("ab");
      select(surface, 1);

      const event = await paste(surface, {
        [MIME_TYPES.text]: "x\r\ny\tz",
        // (HTML without styles: the plain text is pasted, as before Tier 6)
        [MIME_TYPES.html]: "<p>x y z</p>",
      });
      expect(event.defaultPrevented).toBe(true);
      // (a tab is 8 spaces, as in the textarea)
      expectText(surface, id, "ax\ny        zb");
      expect(surface.getSelection()).toMatchObject({ start: 13, end: 13 });
      expect("textStyles" in getText(id)).toBe(false);
    });

    it("replaces the selection, and takes the style typing there gets", async () => {
      const { id, surface } = await openEditor("abcd", {
        textStyles: [{ start: 0, end: 2, bold: true }],
      });
      select(surface, 1, 3);

      await paste(surface, { [MIME_TYPES.text]: "XY" });
      expectText(surface, id, "aXYd");
      // (what's pasted inherits as typing does: the style of what it
      // replaces' start)
      expect(getText(id).textStyles).toEqual([
        { start: 0, end: 3, bold: true },
      ]);
    });

    it("pastes styled text in NFC (I4)", async () => {
      const { id, surface } = await openEditor("ab", {
        textStyles: [{ start: 0, end: 2, italic: true }],
      });
      select(surface, 2);
      await paste(surface, { [MIME_TYPES.text]: "é" });
      expectText(surface, id, "abé");
    });

    it("pastes Excalidraw elements as their texts as typed", async () => {
      const { id, surface } = await openEditor("ab");
      select(surface, 1);
      const source = {
        ...API.createElement({ type: "text", text: "one two" }),
        // as wrapped
        text: "one\ntwo",
      } as NonDeleted<ExcalidrawTextElement>;
      const json = await serializeAsClipboardJSON({
        elements: [source],
        files: null,
      });

      await paste(surface, { [MIME_TYPES.text]: json }, (event) => {
        event.clipboardData!.items.add(json, MIME_TYPES.excalidrawClipboard);
      });
      await waitFor(() => expect(getSession().text).toBe("aone twob"));
      expectText(surface, id, "aone twob");
    });

    it("pastes nothing from elements without texts", async () => {
      const { id, surface } = await openEditor("ab");
      select(surface, 1);
      const json = await serializeAsClipboardJSON({
        elements: [API.createElement({ type: "rectangle" })],
        files: null,
      });
      await paste(surface, { [MIME_TYPES.text]: json }, (event) => {
        event.clipboardData!.items.add(json, MIME_TYPES.excalidrawClipboard);
      });
      expectText(surface, id, "ab");
    });

    it("is one undo step", async () => {
      const { id, surface } = await openEditor("ab");
      select(surface, 2);
      await paste(surface, { [MIME_TYPES.text]: "cd ef" });
      await paste(surface, { [MIME_TYPES.text]: "gh" });
      expectText(surface, id, "abcd efgh");

      pressUndo(surface);
      expectText(surface, id, "abcd ef");
      pressUndo(surface);
      expectText(surface, id, "ab");
    });
  });

  describe("copy and cut", () => {
    it("copies the model's text, line breaks and all", async () => {
      const { surface } = await openEditor("ab\ncd");
      select(surface, 1, 4);

      const { event, reachedDocument } = clipboardEvent(surface, "copy");
      expect(event.defaultPrevented).toBe(true);
      expect(event.clipboardData!.getData(MIME_TYPES.text)).toBe("b\nc");
      // (the canvas' copy, of elements, never sees it)
      expect(reachedDocument).not.toHaveBeenCalled();
      expect(getSession().text).toBe("ab\ncd");
    });

    it("copies text across a soft break without a line break", async () => {
      const { surface } = await openEditor("aaa bbb", {
        wrapped: "aaa\nbbb",
      });
      // (one line per word)
      expect(surface.el.children.length).toBe(2);
      select(surface, 2, 5);

      const { event } = clipboardEvent(surface, "copy");
      expect(event.clipboardData!.getData(MIME_TYPES.text)).toBe("a b");
    });

    it("copies nothing from a collapsed selection", async () => {
      const { surface } = await openEditor("abc");
      select(surface, 1);

      const { event, reachedDocument } = clipboardEvent(surface, "copy");
      expect(event.defaultPrevented).toBe(false);
      expect(event.clipboardData!.getData(MIME_TYPES.text)).toBe("");
      expect(reachedDocument).not.toHaveBeenCalled();
    });

    it("cuts the selection as one undo step", async () => {
      const { id, surface } = await openEditor("abcd", {
        textStyles: [{ start: 2, end: 4, underline: true }],
      });
      select(surface, 1, 3);

      const { event } = clipboardEvent(surface, "cut");
      expect(event.defaultPrevented).toBe(true);
      expect(event.clipboardData!.getData(MIME_TYPES.text)).toBe("bc");
      expectText(surface, id, "ad");
      expect(getText(id).textStyles).toEqual([
        { start: 1, end: 2, underline: true },
      ]);
      expect(surface.getSelection()).toMatchObject({ start: 1, end: 1 });

      pressUndo(surface);
      expectText(surface, id, "abcd");
      expect(getText(id).textStyles).toEqual([
        { start: 2, end: 4, underline: true },
      ]);
    });

    it("cuts nothing from a collapsed selection", async () => {
      const { id, surface } = await openEditor("abc");
      select(surface, 1);
      const { event } = clipboardEvent(surface, "cut");
      expect(event.defaultPrevented).toBe(false);
      expectText(surface, id, "abc");
    });
  });
});
