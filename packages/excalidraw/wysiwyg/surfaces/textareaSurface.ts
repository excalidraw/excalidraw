import { diffText } from "@excalidraw/element";

import type { EditorSelection } from "@excalidraw/element";

import { registerSurface, TEXT_EDITOR_CLASS, unregisterSurface } from "./types";

import type {
  TextEditorBaseStyle,
  TextEditorSetValueOpts,
  TextEditorSurface,
} from "./types";

/** today's editor: a textarea, which lays the text out in one font */
export class TextareaSurface implements TextEditorSurface {
  readonly kind = "textarea";
  readonly el: HTMLTextAreaElement;

  constructor(ownerDocument: Document) {
    const el = ownerDocument.createElement("textarea");
    el.dir = "auto";
    el.tabIndex = 0;
    el.dataset.type = "wysiwyg";
    // prevent line wrapping on Safari
    el.wrap = "off";
    el.classList.add(TEXT_EDITOR_CLASS);
    this.el = el;
    registerSurface(this);
  }

  getValue() {
    return this.el.value;
  }

  setValue(
    text: string,
    selection?: EditorSelection,
    { undoable = false }: TextEditorSetValueOpts = {},
  ) {
    if (!undoable || !this.replaceUndoably(text, selection)) {
      this.el.value = text;
    }
    if (selection) {
      this.setSelection(selection.start, selection.end, selection.direction);
    }
  }

  /**
   * Replaces the value with `text` as one edit the browser's own undo can
   * take back: the span that changed is selected and typed over with
   * `insertText` (setting `value` from script empties a textarea's undo
   * history in Chromium and WebKit). The `input` event that fires is the
   * editor's to ignore.
   *
   * @returns false when the browser can't (no focus, no `execCommand`):
   *          the value is then set
   */
  private replaceUndoably(text: string, selection?: EditorSelection) {
    const { el } = this;
    const doc = el.ownerDocument;
    const edit = diffText(el.value, text, selection?.end);
    if (!edit) {
      return true;
    }
    if (doc.activeElement !== el || typeof doc.execCommand !== "function") {
      return false;
    }
    el.setSelectionRange(edit.start, edit.end);
    try {
      const done = edit.insert
        ? doc.execCommand("insertText", false, edit.insert)
        : doc.execCommand("delete", false);
      return done && el.value === text;
    } catch {
      return false;
    }
  }

  getSelection(): EditorSelection {
    return {
      start: this.el.selectionStart,
      end: this.el.selectionEnd,
      direction: this.el.selectionDirection ?? "none",
    };
  }

  setSelection(
    start: number,
    end: number,
    direction?: EditorSelection["direction"],
  ) {
    // (as setting `selectionStart` / `selectionEnd` does, the direction is
    // kept unless given)
    this.el.setSelectionRange(
      start,
      end,
      direction ?? this.el.selectionDirection ?? undefined,
    );
  }

  selectAll() {
    this.el.select();
  }

  focus(opts?: FocusOptions) {
    this.el.focus(opts);
  }

  contains(node: Node | null) {
    return node === this.el;
  }

  getContentHeight() {
    return this.el.scrollHeight;
  }

  applyBaseStyle(style: TextEditorBaseStyle) {
    Object.assign(this.el.style, style);
  }

  render() {
    // the browser lays the textarea's value out itself
  }

  destroy() {
    unregisterSurface(this);
    this.el.remove();
  }
}
