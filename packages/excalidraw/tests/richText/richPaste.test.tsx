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
import { serializeRichClipboardText } from "../../richTextClipboard";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import { setTextEditorMode } from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { act, GlobalTestState, render, waitFor } from "../test-utils";

import type { TextEditorSurface } from "../../wysiwyg/surfaces/types";

const { h } = window;

const RICH = MIME_TYPES.excalidrawRichText;

const createText = (text: string, textStyles?: TextStyles) =>
  API.createElement({
    type: "text",
    text,
    fontSize: 20,
    fontFamily: FONT_FAMILY.Excalifont,
    ...(textStyles ? { textStyles } : {}),
  }) as NonDeleted<ExcalidrawTextElement>;

const getText = (id: string) =>
  h.app.scene.getElement(id) as ExcalidrawTextElement;

const getSession = () => h.app.text.textEditorSession!;

/** opens the editor on `element`, already in the scene */
const openEditorOn = async (element: NonDeleted<ExcalidrawTextElement>) => {
  API.setSelectedElements([element]);
  Keyboard.keyPress(KEYS.ENTER);
  await waitFor(() => expect(findTextEditorSurface(document)).not.toBe(null));
  const surface = findTextEditorSurface(document)!;
  await waitFor(() => expect(document.activeElement).toBe(surface.el));
  return surface;
};

const openEditor = async (text: string, textStyles?: TextStyles) => {
  const element = createText(text, textStyles);
  API.updateScene({
    elements: [element],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return { id: element.id, surface: await openEditorOn(element) };
};

const select = (surface: TextEditorSurface, start: number, end = start) => {
  act(() => {
    surface.setSelection(start, end, "none");
  });
};

/** pastes `types` into the editor; resolves once its handler is done */
const paste = async (
  surface: TextEditorSurface,
  types: Record<string, string>,
) => {
  const { [MIME_TYPES.text]: text, ...rest } = types;
  const event = createPasteEvent({
    types: text === undefined ? undefined : { [MIME_TYPES.text]: text },
  });
  for (const [type, value] of Object.entries(rest)) {
    event.clipboardData!.items.add(value, type);
  }
  await act(async () => {
    surface.el.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return event;
};

/** a copy or cut in the editor, as the browser targets it */
const clipboardEvent = (surface: TextEditorSurface, type: "copy" | "cut") => {
  // (the test polyfill's ClipboardEvent is always a paste)
  const event = Object.assign(
    new Event(type, { bubbles: true, cancelable: true }),
    { clipboardData: new DataTransfer() },
  ) as ClipboardEvent;
  act(() => {
    (surface.kind === "rich"
      ? surface.el.querySelector("span")!
      : surface.el
    ).dispatchEvent(event);
  });
  const data = event.clipboardData!;
  return {
    event,
    data: Object.fromEntries(
      [MIME_TYPES.text, RICH, MIME_TYPES.html]
        .map((type) => [type, data.getData(type)])
        .filter(([, value]) => value),
    ),
  };
};

/** Cmd/Ctrl+Shift+V's keydown in the editor (the paste follows) */
const pressPlainPaste = (surface: TextEditorSurface) =>
  Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
    Keyboard.keyDown(KEYS.V, surface.el);
  });

const BOLD_A_C_RED_D = '<b>a</b>c<span style="color:red">d</span>';

describe.each(["textarea", "rich"] as const)(
  "rich copy and paste in the %s editor",
  (mode) => {
    beforeEach(async () => {
      setTextEditorMode(mode);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      // (jsdom has none: the canvas' paste handler asks what's under the
      // pointer, and leaves a paste into the editor alone)
      const { elementFromPoint } = document;
      document.elementFromPoint = () => document.body;
      onTestFinished(() => {
        document.elementFromPoint = elementFromPoint;
      });
    });

    afterEach(() => {
      setTextEditorMode("textarea");
    });

    it("pastes HTML as ranges, at the caret (§15)", async () => {
      const { id, surface } = await openEditor("xy");
      select(surface, 1);

      const event = await paste(surface, {
        [MIME_TYPES.text]: "acd",
        [MIME_TYPES.html]: BOLD_A_C_RED_D,
      });
      expect(event.defaultPrevented).toBe(true);
      expect(getSession().text).toBe("xacdy");
      expect(surface.getValue()).toBe("xacdy");
      expect(getText(id)).toMatchObject({
        originalText: "xacdy",
        textStyles: [
          { start: 1, end: 2, bold: true },
          { start: 3, end: 4, color: "red" },
        ],
      });
      expect(surface.getSelection()).toMatchObject({ start: 4, end: 4 });
    });

    it("keeps the spaces and paragraph gaps an unstyled paste would have", async () => {
      const { id, surface } = await openEditor("This");
      select(surface, 4);
      await paste(surface, {
        [MIME_TYPES.text]: " is very good ",
        [MIME_TYPES.html]: "<span> is </span><b>very</b><span> good </span>",
      });
      expect(getText(id)).toMatchObject({
        originalText: "This is very good ",
        textStyles: [{ start: 8, end: 12, bold: true }],
      });

      select(surface, 18);
      await paste(surface, {
        [MIME_TYPES.text]: "a\n\nb",
        [MIME_TYPES.html]: "<p>a</p><p><b>b</b></p>",
      });
      expect(getText(id)).toMatchObject({
        originalText: "This is very good a\n\nb",
        textStyles: [
          { start: 8, end: 12, bold: true },
          { start: 21, end: 22, bold: true },
        ],
      });
    });

    it("pastes rich text with its own styles, not the ones around it", async () => {
      const { id, surface } = await openEditor("ab", [
        { start: 0, end: 2, bold: true },
      ]);
      select(surface, 1);
      await paste(surface, {
        [MIME_TYPES.text]: "xy",
        [MIME_TYPES.html]: "<i>x</i>y",
      });
      expect(getText(id)).toMatchObject({
        originalText: "axyb",
        textStyles: [
          { start: 0, end: 1, bold: true },
          { start: 1, end: 2, italic: true },
          { start: 3, end: 4, bold: true },
        ],
      });
    });

    it("prefers our own MIME type to HTML and plain text", async () => {
      const { id, surface } = await openEditor("");
      await paste(surface, {
        [MIME_TYPES.text]: "plain",
        [MIME_TYPES.html]: "<b>html</b>",
        [RICH]: serializeRichClipboardText("own", [
          { start: 0, end: 3, underline: true, fontScale: 2 },
        ]),
      });
      expect(getText(id)).toMatchObject({
        originalText: "own",
        textStyles: [{ start: 0, end: 3, underline: true, fontScale: 2 }],
      });
    });

    it("pastes HTML without styles as plain text, as before", async () => {
      const { id, surface } = await openEditor("ab");
      select(surface, 1);
      const event = await paste(surface, {
        [MIME_TYPES.text]: "plain",
        [MIME_TYPES.html]: "<p>html</p>",
      });
      if (mode === "textarea") {
        // (the textarea pastes it itself)
        expect(event.defaultPrevented).toBe(false);
        expect(getText(id).originalText).toBe("ab");
      } else {
        expect(getText(id).originalText).toBe("aplainb");
      }
      expect("textStyles" in getText(id)).toBe(false);
    });

    it("pastes plain text on Cmd/Ctrl+Shift+V, its styles stripped", async () => {
      const { id, surface } = await openEditor("ab", [
        { start: 0, end: 2, italic: true },
      ]);
      select(surface, 1);
      pressPlainPaste(surface);
      const event = await paste(surface, {
        [MIME_TYPES.text]: "acd",
        [MIME_TYPES.html]: BOLD_A_C_RED_D,
      });
      if (mode === "textarea") {
        // (the textarea pastes the plain text itself)
        expect(event.defaultPrevented).toBe(false);
        expect(getText(id).originalText).toBe("ab");
      } else {
        // (as typed there)
        expect(getText(id)).toMatchObject({
          originalText: "aacdb",
          textStyles: [{ start: 0, end: 5, italic: true }],
        });
      }

      // ...the next paste is rich again
      select(surface, 0);
      await paste(surface, {
        [MIME_TYPES.text]: "z",
        [MIME_TYPES.html]: "<b>z</b>",
      });
      expect(getText(id).textStyles![0]).toEqual({
        start: 0,
        end: 1,
        bold: true,
      });
    });

    it("pastes Excalidraw elements' texts with their styles, unless plain", async () => {
      const { id, surface } = await openEditor("");
      const source = createText("one", [{ start: 0, end: 3, bold: true }]);
      const json = serializeAsClipboardJSON({
        elements: [source, createText("two")],
        files: null,
      });
      await paste(surface, {
        [MIME_TYPES.text]: json,
        [MIME_TYPES.excalidrawClipboard]: json,
      });
      await waitFor(() => expect(getSession().text).toBe("one\n\ntwo"));
      expect(getText(id).textStyles).toEqual([
        { start: 0, end: 3, bold: true },
      ]);

      select(surface, 9);
      pressPlainPaste(surface);
      await paste(surface, {
        [MIME_TYPES.text]: json,
        [MIME_TYPES.excalidrawClipboard]: json,
      });
      await waitFor(() =>
        expect(getSession().text).toBe("one\n\ntwoone\n\ntwo"),
      );
      expect(getText(id).textStyles).toEqual([
        { start: 0, end: 3, bold: true },
      ]);
    });

    it("copies styled text as plain text, our own MIME type and HTML", async () => {
      const { surface } = await openEditor("abcd", [
        { start: 1, end: 3, bold: true, link: "https://example.com" },
      ]);
      select(surface, 0, 2);

      const { event, data } = clipboardEvent(surface, "copy");
      expect(event.defaultPrevented).toBe(true);
      expect(data[MIME_TYPES.text]).toBe("ab");
      expect(JSON.parse(data[RICH])).toEqual({
        text: "ab",
        textStyles: [
          { start: 1, end: 2, bold: true, link: "https://example.com" },
        ],
      });
      expect(data[MIME_TYPES.html]).toContain(
        'a<a href="https://example.com"><b>b</b></a>',
      );
      expect(getSession().text).toBe("abcd");
    });

    it("copies unstyled text as before: plain text only", async () => {
      const { surface } = await openEditor("abcd", [
        { start: 3, end: 4, bold: true },
      ]);
      select(surface, 0, 2);
      const { event, data } = clipboardEvent(surface, "copy");
      if (mode === "textarea") {
        // (the textarea copies it itself)
        expect(event.defaultPrevented).toBe(false);
        expect(data).toEqual({});
      } else {
        expect(data).toEqual({ [MIME_TYPES.text]: "ab" });
      }
    });

    it("cuts styled text with its styles", async () => {
      const { id, surface } = await openEditor("abcd", [
        { start: 1, end: 4, italic: true },
      ]);
      select(surface, 0, 2);
      const { event, data } = clipboardEvent(surface, "cut");
      expect(event.defaultPrevented).toBe(true);
      expect(JSON.parse(data[RICH]).textStyles).toEqual([
        { start: 1, end: 2, italic: true },
      ]);
      expect(getText(id)).toMatchObject({
        originalText: "cd",
        textStyles: [{ start: 0, end: 2, italic: true }],
      });
      expect(surface.getValue()).toBe("cd");
    });

    it("copies and pastes between texts with their styles (§15)", async () => {
      const styles: TextStyles = [
        { start: 0, end: 1, bold: true },
        { start: 1, end: 2, color: "#e03131", highlight: "#ffec99" },
        { start: 2, end: 3, fontScale: 2, underline: true },
      ];
      const source = createText("abc!", styles);
      const target = createText("xy");
      API.updateScene({
        elements: [source, target],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      let surface = await openEditorOn(source);
      select(surface, 0, 4);
      const { data } = clipboardEvent(surface, "copy");
      Keyboard.exitTextEditor(surface.el as HTMLTextAreaElement);

      surface = await openEditorOn(
        getText(target.id) as NonDeleted<ExcalidrawTextElement>,
      );
      select(surface, 1);
      await paste(surface, data);
      expect(getText(target.id)).toMatchObject({
        originalText: "xabc!y",
        textStyles: styles.map((range) => ({
          ...range,
          start: range.start + 1,
          end: range.end + 1,
        })),
      });

      // ...and through HTML alone (another app's copy of ours)
      select(surface, 0);
      await paste(surface, {
        [MIME_TYPES.text]: data[MIME_TYPES.text],
        [MIME_TYPES.html]: data[MIME_TYPES.html],
      });
      expect(getText(target.id).originalText).toBe("abc!xabc!y");
      expect(getText(target.id).textStyles!.slice(0, 3)).toEqual(styles);
    });

    it("never runs, nor puts into the page, what pasted HTML holds", async () => {
      const { id, surface } = await openEditor("");
      await paste(surface, {
        [MIME_TYPES.text]: "xy",
        [MIME_TYPES.html]:
          '<img src="x" onerror="window.__xss = 1"><script>window.__xss = 2</script>' +
          "<style>body { display: none }</style>" +
          '<a href="javascript:window.__xss = 3" onclick="window.__xss = 4">x</a>' +
          '<b onmouseover="window.__xss = 5">y</b>',
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect((window as any).__xss).toBe(undefined);
      expect(document.querySelector("img[src='x'], script:not([src])")).toBe(
        null,
      );
      expect(getText(id)).toMatchObject({
        originalText: "xy",
        textStyles: [{ start: 1, end: 2, bold: true }],
      });
      expect(surface.el.innerHTML).not.toContain("onmouseover");
    });

    it("pastes very large rich text", async () => {
      const { id, surface } = await openEditor("");
      const lines = 2000;
      const html = Array.from(
        { length: lines },
        (_, i) => `<p><b>line ${i}</b> text</p>`,
      ).join("");
      await paste(surface, {
        [MIME_TYPES.text]: "plain",
        [MIME_TYPES.html]: html,
      });
      const element = getText(id);
      expect(element.originalText.split("\n")).toHaveLength(lines);
      expect(element.textStyles).toHaveLength(lines);
      expect(element.textStyles![lines - 1]).toMatchObject({ bold: true });
    }, 30_000);
  },
);

describe("pasting rich text onto the canvas", () => {
  beforeEach(async () => {
    await render(<Excalidraw autoFocus={true} handleKeyboardGlobally={true} />);
    Object.assign(document, {
      elementFromPoint: () => GlobalTestState.canvas,
    });
  });

  const pasteOnCanvas = (types: Record<string, string>, plain = false) => {
    Keyboard.withModifierKeys({ ctrl: true, shift: plain }, () => {
      Keyboard.keyPress(KEYS.V);
      const { [MIME_TYPES.text]: text, ...rest } = types;
      const event = createPasteEvent({
        types: text === undefined ? undefined : { [MIME_TYPES.text]: text },
      });
      for (const [type, value] of Object.entries(rest)) {
        event.clipboardData!.items.add(value, type);
      }
      document.dispatchEvent(event);
    });
  };

  it("creates a text element with the HTML's styles", async () => {
    pasteOnCanvas({
      [MIME_TYPES.text]: "acd",
      [MIME_TYPES.html]: `<p>  ${BOLD_A_C_RED_D}  </p>`,
    });
    await waitFor(() => expect(h.elements).toHaveLength(1));
    expect(h.elements[0]).toMatchObject({
      type: "text",
      originalText: "acd",
      textStyles: [
        { start: 0, end: 1, bold: true },
        { start: 2, end: 3, color: "red" },
      ],
    });
  });

  it("creates a text element from our own MIME type, trimmed", async () => {
    pasteOnCanvas({
      [MIME_TYPES.text]: " big \n",
      [RICH]: serializeRichClipboardText(" big \n", [
        { start: 0, end: 6, fontScale: 2 },
      ]),
    });
    await waitFor(() => expect(h.elements).toHaveLength(1));
    const element = h.elements[0] as ExcalidrawTextElement;
    expect(element).toMatchObject({
      originalText: "big",
      textStyles: [{ start: 0, end: 3, fontScale: 2 }],
    });
    // (laid out with its styles: twice as tall as a line of 20px)
    expect(element.height).toBe(50);
  });

  it("pastes plain text on Cmd/Ctrl+Shift+V", async () => {
    pasteOnCanvas(
      { [MIME_TYPES.text]: "acd", [MIME_TYPES.html]: BOLD_A_C_RED_D },
      true,
    );
    await waitFor(() => expect(h.elements).toHaveLength(1));
    expect(h.elements[0]).toMatchObject({ originalText: "acd" });
    expect("textStyles" in h.elements[0]).toBe(false);
  });

  it("pastes HTML without styles as before", async () => {
    pasteOnCanvas({
      [MIME_TYPES.text]: "plain text",
      [MIME_TYPES.html]: "<p>html text</p>",
    });
    await waitFor(() => expect(h.elements).toHaveLength(1));
    expect(h.elements[0]).toMatchObject({ originalText: "plain text" });
    expect("textStyles" in h.elements[0]).toBe(false);
  });

  it("strips texts' styles from elements pasted plain", async () => {
    const styled = createText("bold", [
      { start: 0, end: 4, bold: true, fontScale: 2 },
    ]);
    const json = serializeAsClipboardJSON({
      elements: [styled, API.createElement({ type: "rectangle" })],
      files: null,
    });
    pasteOnCanvas({ [MIME_TYPES.text]: json }, true);
    await waitFor(() => expect(h.elements).toHaveLength(2));
    const text = h.elements.find(
      (element) => element.type === "text",
    ) as ExcalidrawTextElement;
    expect("textStyles" in text).toBe(false);
    expect(text.originalText).toBe("bold");
    // (laid out plain again)
    expect(text.height).toBe(25);

    // ...and keeps them otherwise
    pasteOnCanvas({ [MIME_TYPES.text]: json });
    await waitFor(() => expect(h.elements).toHaveLength(4));
    expect(
      h.elements.filter(
        (element) =>
          element.type === "text" &&
          (element as ExcalidrawTextElement).textStyles,
      ),
    ).toHaveLength(1);
  });
});
