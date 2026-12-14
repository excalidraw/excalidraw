import {
  FONT_FAMILY,
  KEYS,
  getFontString,
  getRunFontString,
  MIME_TYPES,
} from "@excalidraw/common";
import {
  charWidth,
  hasTextStyles,
  newElementWith,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { createPasteEvent, serializeAsClipboardJSON } from "../clipboard";
import { parseHTMLToRichText } from "../richTextClipboard";
import { editorJotaiStore, textEditorStyleStateAtom } from "../editor-jotai";
import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { Keyboard } from "../tests/helpers/ui";
import { getTextEditor } from "../tests/queries/dom";
import { act, fireEvent, render, waitFor } from "../tests/test-utils";

import { RichTextSession } from "./richTextSession";

import type { TextEditorStyleState } from "./richTextSession";

const { h } = window;

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

/** char widths are cached per font string, whatever the provider */
const clearCharWidths = () => {
  charWidth.clearCache(getFontString({ fontSize, fontFamily }));
  charWidth.clearCache(getRunFontString({ fontSize, fontFamily, bold: true }));
};

// -----------------------------------------------------------------------------
// the session on its own
// -----------------------------------------------------------------------------

const createSession = (text: string, textStyles?: TextStyles | null) => {
  const commits: [string, TextStyles | null | undefined][] = [];
  const published: TextEditorStyleState[] = [];
  const session = new RichTextSession({
    elementId: "id",
    text,
    textStyles,
    commit: (...args) => commits.push(args),
    publish: (state) => published.push(state),
  });
  const select = (start: number, end = start) =>
    session.setSelection({ start, end, direction: "none" });
  /** types `insert` at `offset`, as the textarea reports it */
  const type = (offset: number, insert: string) =>
    session.syncFromValue(
      session.text.slice(0, offset) + insert + session.text.slice(offset),
      offset + insert.length,
      false,
    );
  return { session, commits, published, select, type };
};

describe("RichTextSession", () => {
  it("commits unstyled text without styles (the key is never written)", () => {
    const { session, commits, type } = createSession("hello");
    type(5, "!");
    expect(commits).toEqual([["hello!", undefined]]);
    expect(session.styled).toBe(false);
  });

  it("styles the selection, and remaps the ranges as the text is edited", () => {
    const { session, commits, select, type } = createSession("hello world");
    select(2, 5);
    session.applyStylePatch({ bold: true });
    expect(commits.at(-1)).toEqual([
      "hello world",
      [{ start: 2, end: 5, bold: true }],
    ]);

    // typing at the end of a range extends it, before it shifts it
    type(5, "X");
    expect(session.textStyles).toEqual([{ start: 2, end: 6, bold: true }]);
    type(1, "Y");
    expect(session.text).toBe("hYelloX world");
    expect(session.textStyles).toEqual([{ start: 3, end: 7, bold: true }]);
  });

  it("writes null once a styled text loses every range", () => {
    const { session, commits, select } = createSession("abc", [
      { start: 0, end: 3, italic: true },
    ]);
    select(0, 3);
    session.applyStylePatch({ italic: null });
    expect(commits.at(-1)).toEqual(["abc", null]);
  });

  it("types with a collapsed caret's typing style, until the caret moves", () => {
    const { session, select, type } = createSession("hello");
    select(5);
    session.applyStylePatch({ bold: true });
    expect(session.getStyleState().bold).toBe("on");
    // (nothing to write yet)
    expect(session.textStyles).toBe(null);

    type(5, "x");
    select(6);
    type(6, "y");
    expect(session.textStyles).toEqual([{ start: 5, end: 7, bold: true }]);

    // turned off at the end of a bold run, typing isn't bold
    session.applyStylePatch({ bold: null });
    type(7, "z");
    expect(session.textStyles).toEqual([{ start: 5, end: 7, bold: true }]);

    session.applyStylePatch({ italic: true });
    select(2);
    expect(session.typingStyle).toBe(null);
    expect(session.getStyleState().italic).toBe("off");
  });

  describe("edits made of inputs (the rich surface)", () => {
    it("takes the edit as it is, re-keys the styles and commits", () => {
      const { session, commits } = createSession("aaXbb", [
        { start: 2, end: 3, bold: true },
      ]);
      // a replacement that starts with what it replaces stays a
      // replacement: the inserted text takes the replaced style
      session.applyInputEdit({ start: 2, end: 3, insert: "XY" });
      expect(session.text).toBe("aaXYbb");
      expect(session.textStyles).toEqual([{ start: 2, end: 4, bold: true }]);
      expect(session.selection).toEqual({
        start: 4,
        end: 4,
        direction: "none",
      });
      expect(commits.at(-1)).toEqual([
        "aaXYbb",
        [{ start: 2, end: 4, bold: true }],
      ]);
    });

    it("uses the typing style, or a style it's given", () => {
      const { session, select } = createSession("ab");
      select(2);
      session.applyStylePatch({ italic: true });
      session.applyInputEdit({ start: 2, end: 2, insert: "c" });
      session.applyInputEdit({ start: 3, end: 3, insert: "d" });
      expect(session.textStyles).toEqual([{ start: 2, end: 4, italic: true }]);

      // (a composition's frozen style)
      session.applyInputEdit({ start: 0, end: 0, insert: "z" }, { bold: true });
      expect(session.textStyles).toEqual([
        { start: 0, end: 1, bold: true },
        { start: 3, end: 5, italic: true },
      ]);
    });

    it("normalizes what's inserted, and skips what changes nothing", () => {
      const { session, commits } = createSession("ab");
      session.applyInputEdit({ start: 1, end: 1, insert: "\t\r\n" });
      expect(session.text).toBe("a        \nb");
      expect(commits).toHaveLength(1);
      // unstyled: no NFC, and the key isn't written
      session.applyInputEdit({ start: 0, end: 0, insert: "e\u0301" });
      expect(session.text).toBe("e\u0301a        \nb");
      expect(commits.at(-1)![1]).toBe(undefined);

      session.applyInputEdit({ start: 1, end: 1, insert: "" });
      expect(commits).toHaveLength(2);
    });
  });

  it("reports the style state of the selection", () => {
    const { select, published } = createSession("aaa bbb", [
      { start: 0, end: 3, bold: true, color: "#f00" },
    ]);
    select(0, 3);
    expect(published.at(-1)).toMatchObject({
      elementId: "id",
      bold: "on",
      italic: "off",
      color: { mixed: false, value: "#f00" },
      rtl: false,
    });
    select(1, 6);
    expect(published.at(-1)).toMatchObject({
      bold: "mixed",
      color: { mixed: true },
    });
    const count = published.length;
    // (the same state isn't published again)
    select(2, 5);
    expect(published.length).toBe(count);
  });

  it("NFC-normalizes styled text, and leaves a composition alone", () => {
    const { session, type } = createSession("ab", [
      { start: 0, end: 1, bold: true },
    ]);
    // e + combining acute, composed
    const composing = session.syncFromValue("abé", 4, true);
    expect(composing).toBe(null);
    expect(session.text).toBe("abé");
    expect(session.syncFromValue("abé", 4, false)).toEqual({
      value: "abé",
      caret: 3,
    });
    expect(session.text).toBe("abé");
    expect(session.textStyles).toEqual([{ start: 0, end: 1, bold: true }]);
    type(3, "c");
    expect(session.text).toBe("abéc");
  });

  it("normalizes tabs, with the caret where it was in the value", () => {
    const { session } = createSession("ab");
    expect(session.syncFromValue("a\tb", 2, false)).toEqual({
      value: "a        b",
      caret: 9,
    });
  });

  it("takes programmatic edits without committing", () => {
    const { session, commits } = createSession("aaa\nbbb", [
      { start: 4, end: 7, bold: true },
    ]);
    session.applyEdit({ start: 4, end: 4, insert: "    " }, {});
    expect(session.text).toBe("aaa\n    bbb");
    expect(session.textStyles).toEqual([{ start: 8, end: 11, bold: true }]);
    expect(commits).toEqual([]);
  });

  it("adopts the scene's text and styles", () => {
    const { session } = createSession("abc");
    const styles: TextStyles = [{ start: 0, end: 1, underline: true }];
    session.adoptFromScene(
      API.createElement({
        type: "text",
        text: "abcd",
        textStyles: styles,
      }) as ExcalidrawTextElement,
    );
    expect(session.text).toBe("abcd");
    expect(session.textStyles).toEqual(styles);
    expect(session.styled).toBe(true);

    // a text that isn't normalized: its styles re-keyed with it ("cd")
    session.adoptFromScene({
      ...API.createElement({ type: "text", text: "x" }),
      originalText: "a\tb\r\ncd",
      textStyles: [{ start: 5, end: 7, bold: true }],
    } as ExcalidrawTextElement);
    expect(session.text).toBe("a        b\ncd");
    expect(session.textStyles).toEqual([{ start: 11, end: 13, bold: true }]);
  });

  it("removes keys from all of the text and the typing style", () => {
    const { session, commits, select } = createSession("abcd", [
      { start: 0, end: 2, color: "#f00", bold: true },
      { start: 2, end: 4, color: "#00f" },
    ]);
    select(4);
    session.applyStylePatch({ color: "#0f0", italic: true });

    session.removeStyleKeys(["color"]);
    expect(session.textStyles).toEqual([{ start: 0, end: 2, bold: true }]);
    expect(session.typingStyle).toEqual({ italic: true });
    expect(commits.at(-1)).toEqual(["abcd", session.textStyles]);

    // nothing left to remove: no commit
    const count = commits.length;
    session.removeStyleKeys(["color"]);
    expect(commits.length).toBe(count);
  });

  it("never makes an unstyled text styled by removing keys", () => {
    const { session, commits } = createSession("abc");
    session.removeStyleKeys(["color", "highlight"]);
    expect(session.styled).toBe(false);
    expect(commits).toEqual([]);
  });

  describe("pasteText (Tier 6)", () => {
    it("pastes styled text with its own styles, making unstyled text styled", () => {
      const { session, commits } = createSession("ab");
      session.pasteText({ start: 1, end: 1 }, "xy", [
        { start: 0, end: 1, bold: true },
      ]);
      expect(session.text).toBe("axyb");
      expect(session.textStyles).toEqual([{ start: 1, end: 2, bold: true }]);
      expect(session.selection).toMatchObject({ start: 3, end: 3 });
      expect(session.styled).toBe(true);
      expect(commits).toEqual([["axyb", [{ start: 1, end: 2, bold: true }]]]);
    });

    it("pastes unstyled text as typing does", () => {
      const { session, commits } = createSession("ab", [
        { start: 0, end: 2, italic: true },
      ]);
      session.pasteText({ start: 1, end: 1 }, "x\ty", null);
      expect(session.text).toBe("ax        yb");
      expect(session.textStyles).toEqual([{ start: 0, end: 12, italic: true }]);
      expect(commits).toHaveLength(1);
    });

    it("normalizes what's pasted and what it composes with (NFC, I4)", () => {
      const { session } = createSession("e", [
        { start: 0, end: 1, underline: true },
      ]);
      // (a combining acute, pasted after its letter)
      session.pasteText({ start: 1, end: 1 }, "\u0301x", [
        { start: 1, end: 2, bold: true },
      ]);
      expect(session.text).toBe("\u00e9x");
      expect(session.textStyles).toEqual([
        { start: 0, end: 1, underline: true },
        { start: 1, end: 2, bold: true },
      ]);
      expect(session.selection).toMatchObject({ start: 2, end: 2 });
    });

    describe("a list pasted into a list (HTML)", () => {
      const pasteHTML = (
        session: RichTextSession,
        offset: number,
        html: string,
      ) => {
        const { text, textStyles } = parseHTMLToRichText(html)!;
        session.pasteText({ start: offset, end: offset }, text, textStyles);
      };

      it("into an empty checklist item: its items become checklist items", () => {
        const { session } = createSession("☐ a\n☐ ");
        pasteHTML(session, 6, "<ul><li><b>one</b></li><li>two</li></ul>");
        expect(session.text).toBe("☐ a\n☐ one\n☐ two");
        expect(session.textStyles).toEqual([{ start: 6, end: 9, bold: true }]);
        expect(session.selection).toMatchObject({ start: 15, end: 15 });
      });

      it("into an empty numbered item: numbered on from it, and the items after it renumbered", () => {
        const { session } = createSession("1. a\n2. \n3. b");
        pasteHTML(session, 8, "<ol><li><b>x</b></li><li>y</li></ol>");
        expect(session.text).toBe("1. a\n2. x\n3. y\n4. b");
        expect(session.textStyles).toEqual([{ start: 8, end: 9, bold: true }]);
        expect(session.selection).toMatchObject({ start: 14, end: 14 });
      });

      it("mid-line: the first item's marker isn't pasted into the text", () => {
        const { session } = createSession("☐ cd");
        pasteHTML(session, 4, "<ul><li><b>x</b></li><li>y</li></ul>");
        expect(session.text).toBe("☐ cdx\n☐ y");

        const plain = createSession("abc").session;
        pasteHTML(plain, 3, "<ul><li><b>x</b></li><li>y</li></ul>");
        expect(plain.text).toBe("abcx\n- y");
      });

      it("keeps nested items nested, and a list pasted on a line of its own", () => {
        const { session } = createSession("- a\n- ");
        pasteHTML(
          session,
          6,
          "<ul><li><b>x</b><ul><li>x1</li></ul></li><li>y</li></ul>",
        );
        expect(session.text).toBe("- a\n- x\n    - x1\n- y");

        const own = createSession("a\n").session;
        pasteHTML(own, 2, "<ol><li><b>x</b></li><li>y</li></ol>");
        expect(own.text).toBe("a\n1. x\n2. y");
      });

      it("keeps a pasted checklist item's tick", () => {
        const { session } = createSession("☐ ");
        session.pasteText({ start: 2, end: 2 }, "☐ a\n☑ b", [
          { start: 2, end: 3, bold: true },
        ]);
        expect(session.text).toBe("☐ a\n☑ b");
      });
    });

    it("writes the result back into the editor, undoably", () => {
      const writes: unknown[] = [];
      const session = new RichTextSession({
        elementId: "id",
        text: "ab",
        textStyles: null,
        commit: () => {},
        publish: () => {},
        writeBack: (...args) => writes.push(args),
      });
      session.pasteText({ start: 0, end: 2 }, "c", [
        { start: 0, end: 1, bold: true },
      ]);
      expect(writes).toEqual([
        ["c", { start: 1, end: 1, direction: "none" }, { undoable: true }],
      ]);
    });
  });
});

// -----------------------------------------------------------------------------
// in the textarea editor
// -----------------------------------------------------------------------------

describe("rich text session in the text editor", () => {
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

  const getSession = () => h.app.text.textEditorSession!;

  const edit = async (text: string, textStyles?: TextStyles) => {
    const element = API.createElement({
      type: "text",
      text,
      fontSize,
      fontFamily,
      textStyles,
    }) as NonDeleted<ExcalidrawTextElement>;
    // (captured, as undo's baseline)
    API.updateScene({
      elements: [element],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    API.setSelectedElements([element]);
    Keyboard.keyPress(KEYS.ENTER);
    const editor = await getTextEditor();
    expect(getSession().elementId).toBe(element.id);
    return { element, editor };
  };

  const getElement = (id: string) =>
    h.app.scene.getElement(id) as ExcalidrawTextElement;

  /** types `insert` at `offset`, as a browser does */
  const typeAt = (
    editor: HTMLTextAreaElement,
    offset: number,
    insert: string,
  ) => {
    editor.value =
      editor.value.slice(0, offset) + insert + editor.value.slice(offset);
    editor.setSelectionRange(offset + insert.length, offset + insert.length);
    fireEvent.input(editor);
  };

  const applyStylePatch = (
    patch: Parameters<RichTextSession["applyStylePatch"]>[0],
  ) =>
    act(() => {
      getSession().applyStylePatch(patch);
    });

  it("bolds the selection, measured bold on submit", async () => {
    const { element, editor } = await edit("hello world");
    editor.setSelectionRange(2, 5);
    applyStylePatch({ bold: true });

    expect(editorJotaiStore.get(textEditorStyleStateAtom)).toMatchObject({
      elementId: element.id,
      bold: "on",
    });

    Keyboard.exitTextEditor(editor);
    expect(getElement(element.id)).toMatchObject({
      originalText: "hello world",
      textStyles: [{ start: 2, end: 5, bold: true }],
      width: 8 * 10 + 3 * 15,
    });
    expect(h.app.text.textEditorSession).toBe(null);
    expect(editorJotaiStore.get(textEditorStyleStateAtom)).toBe(null);
  });

  it("extends the bold when typing at its end, not before it", async () => {
    const { element, editor } = await edit("hello world");
    editor.setSelectionRange(2, 5);
    applyStylePatch({ bold: true });

    typeAt(editor, 5, "X");
    expect(getElement(element.id).textStyles).toEqual([
      { start: 2, end: 6, bold: true },
    ]);
    typeAt(editor, 1, "Y");
    expect(getElement(element.id)).toMatchObject({
      originalText: "hYelloX world",
      textStyles: [{ start: 3, end: 7, bold: true }],
    });
    Keyboard.exitTextEditor(editor);
    expect(getElement(element.id).textStyles).toEqual([
      { start: 3, end: 7, bold: true },
    ]);
  });

  it("bolds only what's typed after a collapsed bold, until the caret moves", async () => {
    const { element, editor } = await edit("hello");
    editor.setSelectionRange(5, 5);
    applyStylePatch({ bold: true });
    // nothing to write yet
    expect(hasTextStyles(getElement(element.id).textStyles)).toBe(false);

    typeAt(editor, 5, "x");
    typeAt(editor, 6, "y");
    expect(getElement(element.id).textStyles).toEqual([
      { start: 5, end: 7, bold: true },
    ]);

    // the typing style goes with the caret
    applyStylePatch({ italic: true });
    editor.setSelectionRange(1, 1);
    expect(getSession().getStyleState().italic).toBe("off");
    expect(getSession().typingStyle).toBe(null);
    typeAt(editor, 1, "z");
    Keyboard.exitTextEditor(editor);
    expect(getElement(element.id)).toMatchObject({
      originalText: "hzelloxy",
      textStyles: [{ start: 6, end: 8, bold: true }],
    });
  });

  it("shifts a line's styles by the indent of a Tab", async () => {
    const { element, editor } = await edit("aaa\nbbb", [
      { start: 4, end: 7, bold: true },
    ]);
    editor.setSelectionRange(5, 5);
    fireEvent.keyDown(editor, { key: KEYS.TAB });
    expect(editor.value).toBe("aaa\n    bbb");
    expect(getElement(element.id).textStyles).toEqual([
      { start: 8, end: 11, bold: true },
    ]);

    fireEvent.keyDown(editor, { key: KEYS.TAB, shiftKey: true });
    expect(editor.value).toBe("aaa\nbbb");
    expect(getElement(element.id).textStyles).toEqual([
      { start: 4, end: 7, bold: true },
    ]);
    Keyboard.exitTextEditor(editor);
  });

  it("pastes Excalidraw elements as their original (unwrapped) text", async () => {
    const { element, editor } = await edit("ab");
    const source = {
      ...API.createElement({ type: "text", text: "one two" }),
      // as wrapped
      text: "one\ntwo",
    } as NonDeleted<ExcalidrawTextElement>;
    editor.setSelectionRange(1, 1);
    // (jsdom has none: the canvas' paste handler asks what's under the
    // pointer, and leaves a paste into the editor to it)
    const { elementFromPoint } = document;
    document.elementFromPoint = () => editor;
    onTestFinished(() => {
      document.elementFromPoint = elementFromPoint;
    });
    const json = await serializeAsClipboardJSON({
      elements: [source],
      files: null,
    });
    // (the canvas' copy writes both)
    const event = createPasteEvent({ types: { [MIME_TYPES.text]: json } });
    event.clipboardData!.items.add(json, MIME_TYPES.excalidrawClipboard);
    fireEvent(editor, event);
    await waitFor(() => expect(editor.value).toBe("aone twob"));
    expect(getElement(element.id).originalText).toBe("aone twob");
    Keyboard.exitTextEditor(editor);
  });

  it("makes typing, styling and typing one undo step, which restores text and styles", async () => {
    const { element, editor } = await edit("abc", [
      { start: 0, end: 1, italic: true },
    ]);
    const undoSteps = h.history.undoStack.length;

    typeAt(editor, 3, "d");
    editor.setSelectionRange(1, 3);
    applyStylePatch({ bold: true });
    typeAt(editor, 4, "e");
    Keyboard.exitTextEditor(editor);

    expect(getElement(element.id)).toMatchObject({
      originalText: "abcde",
      textStyles: [
        { start: 0, end: 1, italic: true },
        { start: 1, end: 3, bold: true },
      ],
    });
    expect(h.history.undoStack.length).toBe(undoSteps + 1);

    Keyboard.undo();
    expect(getElement(element.id)).toMatchObject({
      originalText: "abc",
      textStyles: [{ start: 0, end: 1, italic: true }],
    });

    Keyboard.redo();
    expect(getElement(element.id)).toMatchObject({
      originalText: "abcde",
      textStyles: [
        { start: 0, end: 1, italic: true },
        { start: 1, end: 3, bold: true },
      ],
    });
  });

  it("undoes the styling of an unstyled text", async () => {
    const { element, editor } = await edit("abc");
    editor.setSelectionRange(0, 2);
    applyStylePatch({ underline: true });
    Keyboard.exitTextEditor(editor);
    expect(getElement(element.id).textStyles).toEqual([
      { start: 0, end: 2, underline: true },
    ]);

    Keyboard.undo();
    expect(hasTextStyles(getElement(element.id).textStyles)).toBe(false);
  });

  it("re-keys styles a collaborator added while an unstyled text is edited", async () => {
    const { element, editor } = await edit("hello world");
    typeAt(editor, 11, "X");
    // the draft no longer follows the scene; a remote copy styles "world"
    act(() => {
      API.updateScene({
        elements: [
          newElementWith(getElement(element.id), {
            textStyles: [{ start: 6, end: 11, bold: true }],
          }),
        ],
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    });
    expect(getSession().styled).toBe(false);

    typeAt(editor, 0, "Y");
    expect(getElement(element.id)).toMatchObject({
      originalText: "Yhello worldX",
      textStyles: [{ start: 7, end: 12, bold: true }],
    });
    Keyboard.exitTextEditor(editor);
    expect(getElement(element.id)).toMatchObject({
      originalText: "Yhello worldX",
      textStyles: [{ start: 7, end: 12, bold: true }],
      // measured with the bold
      width: 8 * 10 + 5 * 15,
    });
  });

  it.each([
    // [stored text, its styled part, edited text, its styled part]
    // (an X typed after the styled part's last character extends it)
    ["ab\r\ncd", 4, 6, "ab\ncdX", [3, 6]],
    ["a\tbc", 2, 4, "a        bcX", [9, 12]],
    ["e\u0301abce\u0301", 2, 5, "\u00e9abc\u00e9X", [1, 4]],
  ] as const)(
    "re-keys the styles of text that isn't normalized (%j) when editing",
    async (stored, start, end, edited, [nextStart, nextEnd]) => {
      // as a host could give it: not through restore
      const element = {
        ...API.createElement({ type: "text", text: "x", fontSize, fontFamily }),
        text: stored,
        originalText: stored,
        textStyles: [{ start, end, italic: true }],
      } as NonDeleted<ExcalidrawTextElement>;
      API.updateScene({
        elements: [element],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      API.setSelectedElements([element]);
      Keyboard.keyPress(KEYS.ENTER);
      const editor = await getTextEditor();

      typeAt(editor, editor.value.length, "X");
      Keyboard.exitTextEditor(editor);
      expect(getElement(element.id)).toMatchObject({
        originalText: edited,
        textStyles: [{ start: nextStart, end: nextEnd, italic: true }],
      });
    },
  );

  it("never writes the key for text edited without styles", async () => {
    const { element, editor } = await edit("abc");
    typeAt(editor, 3, "d");
    // a no-op patch on unstyled text
    editor.setSelectionRange(0, 2);
    applyStylePatch({ bold: null });
    Keyboard.exitTextEditor(editor);
    const updated = getElement(element.id);
    expect(updated.originalText).toBe("abcd");
    expect("textStyles" in updated).toBe(false);

    Keyboard.undo();
    expect("textStyles" in getElement(element.id)).toBe(false);
  });
});
