import type { EditorSelection } from "@excalidraw/element";

import { registerSurface, TEXT_EDITOR_CLASS, unregisterSurface } from "./types";

import type { TextEditorBaseStyle, TextEditorSurface } from "./types";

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

  setValue(text: string, selection?: EditorSelection) {
    this.el.value = text;
    if (selection) {
      this.setSelection(selection.start, selection.end, selection.direction);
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
