import { hasRTLChars } from "@excalidraw/common";

import {
  applyEditToText,
  applyListEdits as applyListEditsToText,
  applyStyledTextEdit,
  applyTextEdit,
  applyTextStylePatch,
  diffText,
  fitPastedListItems,
  getInsertStyle,
  getChecklistTickEdits,
  getListBackspaceEdits,
  getListEnterEdits,
  getLineListMarker,
  getListItemInsertStyle,
  getListPasteRenumberEdits,
  getListToggleEdits,
  getLinkRangeAt,
  hasLinkInRange,
  getListToggleState,
  getToggleState,
  getValueState,
  hasTextStyles,
  isNFC,
  mapOffsetThroughEdit,
  normalizeStyledText,
  normalizeStyledTextToNFC,
  normalizeText,
  setRangeStyle,
} from "@excalidraw/element";

import type {
  EditorSelection,
  ListEditResult,
  ListType,
  StyleToggleState,
  StyleValueState,
  TextEdit,
  TextStyleToggleKey,
  TextStyleValueKey,
} from "@excalidraw/element";

import type {
  ExcalidrawTextElement,
  TextRunStyle,
  TextStylePatch,
  TextStyles,
} from "@excalidraw/element/types";

import { getWordAt } from "./surfaces/richInput";

import type { EditorChangeKind, EditorSnapshot } from "./editorUndo";

/** What the text style controls show for the text being edited. */
export type TextEditorStyleState = {
  elementId: string;
  bold: StyleToggleState;
  italic: StyleToggleState;
  underline: StyleToggleState;
  strikethrough: StyleToggleState;
  color: StyleValueState<string>;
  highlight: StyleValueState<string>;
  fontScale: StyleValueState<number>;
  /** the selection's link (Tier 6); at a caret, the link it's in or at */
  link: StyleValueState<string>;
  /** whether the lines the selection touches are bulleted list items */
  bulletList: StyleToggleState;
  /** whether the lines the selection touches are numbered list items */
  numberedList: StyleToggleState;
  /** whether the lines the selection touches are checklist items */
  checklist: StyleToggleState;
  /** styles can't be shown on text with RTL characters (I2) */
  rtl: boolean;
  /**
   * Part of the text is selected: not a collapsed caret, and not all of it
   * (which the editor selects when it opens). Range-only controls (color,
   * size) act on the selection then, else on the whole element.
   */
  partialSelection: boolean;
};

type RichTextSessionOpts = {
  elementId: string;
  text: string;
  textStyles: TextStyles | null | undefined;
  /**
   * Writes the text to the element. `textStyles` is `undefined` when the
   * session never had styles: the key is then never written (I6).
   */
  commit: (text: string, textStyles: TextStyles | null | undefined) => void;
  /** -> `textEditorStyleStateAtom` */
  publish: (state: TextEditorStyleState) => void;
  /**
   * Brings the session up to date with the editor (its value and selection)
   * before the session is read or styled from outside, e.g. by an action.
   */
  pull?: () => void;
  /**
   * Puts a text the session changed itself back into the editor: NFC, or
   * (`undoable`) a list command's edit, which the textarea's own undo can
   * take back.
   */
  writeBack?: (
    value: string,
    selection: EditorSelection,
    opts?: { undoable?: boolean },
  ) => void;
  /**
   * A change to the text or its styles was committed, from `before` to
   * `after` (the rich editor's undo stack, §12.5). `inserted` is what was
   * typed, when it was.
   */
  record?: (
    kind: EditorChangeKind,
    before: EditorSnapshot,
    after: EditorSnapshot,
    inserted?: string,
  ) => void;
};

const TOGGLE_KEYS: readonly TextStyleToggleKey[] = [
  "bold",
  "italic",
  "underline",
  "strikethrough",
];

const isEmptyStyle = (style: TextRunStyle) => Object.keys(style).length === 0;

const clampSelection = (
  selection: EditorSelection,
  length: number,
): EditorSelection => ({
  start: Math.max(0, Math.min(selection.start, length)),
  end: Math.max(0, Math.min(selection.end, length)),
  direction: selection.direction,
});

const valueStatesEqual = <T>(a: StyleValueState<T>, b: StyleValueState<T>) =>
  a.mixed === b.mixed &&
  (a.mixed || (b as { value: T }).value === (a as { value: T }).value);

const styleStatesEqual = (
  a: TextEditorStyleState | null,
  b: TextEditorStyleState,
) =>
  !!a &&
  a.elementId === b.elementId &&
  a.rtl === b.rtl &&
  a.partialSelection === b.partialSelection &&
  TOGGLE_KEYS.every((key) => a[key] === b[key]) &&
  a.bulletList === b.bulletList &&
  a.numberedList === b.numberedList &&
  a.checklist === b.checklist &&
  valueStatesEqual(a.color, b.color) &&
  valueStatesEqual(a.highlight, b.highlight) &&
  valueStatesEqual(a.fontScale, b.fontScale) &&
  valueStatesEqual(a.link, b.link);

/**
 * The single writer of a text while it's edited (§9.1): it owns the text,
 * its styles, the selection and the caret's typing style. The editor only
 * reports edits to it, and style actions go through it, so that typing and
 * styling while editing end up as one change to the element (and one undo
 * step, captured on submit).
 */
export class RichTextSession {
  readonly elementId: string;
  text: string;
  textStyles: TextStyles | null;
  selection: EditorSelection;
  /** the style typing at a collapsed caret gets, overriding inheritance */
  typingStyle: TextRunStyle | null = null;
  /** had ranges, or a typing style, this session */
  styled: boolean;

  /** where the last edit (or typing style) left the caret */
  private lastEditCaret: number | null = null;
  private lastPublished: TextEditorStyleState | null = null;
  private readonly opts: RichTextSessionOpts;

  constructor(opts: RichTextSessionOpts) {
    this.opts = opts;
    this.elementId = opts.elementId;
    this.text = opts.text;
    this.textStyles = hasTextStyles(opts.textStyles) ? opts.textStyles : null;
    this.styled = !!this.textStyles;
    this.selection = {
      start: opts.text.length,
      end: opts.text.length,
      direction: "none",
    };
  }

  /** the text an editor value stands for */
  private normalizeValue(value: string, isComposing: boolean) {
    const text = normalizeText(value);
    // styled text is NFC (I4); a composition is left alone until it ends
    return this.styled && !isComposing ? text.normalize("NFC") : text;
  }

  /** whether the editor's `value` is the session's text already */
  isSyncedWith(value: string) {
    return this.normalizeValue(value, false) === this.text;
  }

  /** replaces the text, re-keying the styles (no commit) */
  private replaceText(next: string, caret: number) {
    const edit = diffText(this.text, next, caret);
    if (!edit) {
      return;
    }
    this.takeEdit(next, edit);
  }

  /**
   * The style text inserted at `edit` inherits: at the start of a list
   * item's text that of the text, not of its marker, else as usual.
   */
  getInheritedStyle(edit: TextEdit): TextRunStyle {
    return (
      getListItemInsertStyle(this.text, this.textStyles, edit) ??
      getInsertStyle(this.textStyles, this.text, edit)
    );
  }

  /**
   * Takes `edit`, which turns the text into `next`, re-keying the styles:
   * what's inserted gets `insertStyle`, else the typing style (if it's for
   * here), else the style it inherits (no commit).
   */
  private takeEdit(
    next: string,
    edit: TextEdit,
    insertStyle?: TextRunStyle | null,
  ) {
    // a typing style is for typing where it was set
    if (this.typingStyle && edit.start !== this.lastEditCaret) {
      this.typingStyle = null;
    }
    if (this.styled) {
      this.textStyles = applyTextEdit(
        this.textStyles,
        this.text,
        next,
        edit,
        insertStyle ?? this.typingStyle ?? this.getInheritedStyle(edit),
      );
    }
    this.text = next;
  }

  /**
   * An edit the editor made of an input, rather than reporting a new value
   * (the rich surface's `beforeinput` and reconcile, §12.5): the inserted
   * text is normalized (line breaks, tabs; NFC once styled, I4), the styles
   * re-keyed (`insertStyle`, e.g. a composition's frozen style, else as
   * typing does), the caret put after it, and the text committed.
   */
  applyInputEdit(
    edit: TextEdit,
    insertStyle?: TextRunStyle | null,
    {
      kind = "other",
      selectionBefore,
    }: {
      /** what the edit was, for the undo stack */
      kind?: EditorChangeKind;
      /** the selection the edit was made at (else the session's) */
      selectionBefore?: EditorSelection;
    } = {},
  ) {
    const before = this.snapshot(selectionBefore);
    const length = this.text.length;
    const start = Math.max(0, Math.min(edit.start, edit.end, length));
    const end = Math.max(
      start,
      Math.min(Math.max(edit.start, edit.end), length),
    );
    const insert = normalizeText(edit.insert);
    if (start === end && !insert) {
      return;
    }
    let next = applyEditToText(this.text, { start, end, insert });
    let caret = start + insert.length;
    let taken: TextEdit | null = { start, end, insert };
    if (this.styled && !isNFC(next)) {
      // (the edit can compose with what's around it: a combining mark
      // typed after its letter)
      caret = next.slice(0, caret).normalize("NFC").length;
      next = next.normalize("NFC");
      taken = diffText(this.text, next, caret);
    }
    if (taken) {
      this.takeEdit(next, taken, insertStyle);
    }
    this.selection = { start: caret, end: caret, direction: "none" };
    this.lastEditCaret = caret;
    this.commit();
    this.recordChange(kind, before, insert);
    this.publish();
  }

  /**
   * A paste or a cut (Tier 6): `text` replaces `[start, end)`. With
   * `textStyles` (ranges over `text`), the pasted text keeps exactly those
   * styles, as its source had it (D27); without, it gets the style typing
   * there gets, as a plain paste always has. The text and its styles are
   * normalized (line breaks, tabs, NFC once styled). Commits as one undo
   * step of `kind`, puts the caret after it, and writes the result back
   * into the editor (undoably: the textarea's own undo takes it back).
   */
  pasteText(
    { start, end }: { start: number; end: number },
    text: string,
    textStyles: TextStyles | null | undefined,
    {
      kind = "paste",
      selectionBefore,
    }: { kind?: EditorChangeKind; selectionBefore?: EditorSelection } = {},
  ) {
    if (!hasTextStyles(textStyles)) {
      this.applyInputEdit({ start, end, insert: text }, undefined, {
        kind,
        selectionBefore,
      });
      this.opts.writeBack?.(this.text, this.selection, { undoable: true });
      return;
    }
    const before = this.snapshot(selectionBefore);
    const pasted = normalizeStyledText(text, textStyles);
    if (!this.styled) {
      // (normalizing may move the offsets: paste where it was asked to)
      const prevText = this.text;
      if (this.becomeStyled()) {
        const edit = diffText(prevText, this.text);
        if (edit) {
          start = mapOffsetThroughEdit(start, edit, "before");
          end = mapOffsetThroughEdit(end, edit, "after");
        }
      }
    }
    const length = this.text.length;
    const from = Math.max(0, Math.min(start, end, length));
    const to = Math.max(from, Math.min(Math.max(start, end), length));
    // (a list's items: fitted to the line, or list, they land in)
    const fitted = fitPastedListItems(this.text, this.textStyles, from, pasted);
    const edit: TextEdit = { start: from, end: to, insert: fitted.text };
    if (from === to && !edit.insert) {
      return;
    }
    let next = applyEditToText(this.text, edit);
    let nextStyles = applyStyledTextEdit(
      this.textStyles,
      this.text,
      next,
      edit,
      fitted.textStyles,
    );
    let caret = from + edit.insert.length;
    if (!isNFC(next)) {
      // (the paste can compose with what's around it: a combining mark
      // pasted after its letter)
      caret = next.slice(0, caret).normalize("NFC").length;
      ({ text: next, textStyles: nextStyles } = normalizeStyledTextToNFC(
        next,
        nextStyles,
      ));
    }
    if (fitted !== pasted || getLineListMarker(pasted.text)) {
      // the numbered items it pasted, and those after them, count on (D24)
      const renumbering = getListPasteRenumberEdits(
        next,
        nextStyles,
        from,
        caret,
      );
      ({ text: next, textStyles: nextStyles } = applyListEditsToText(
        next,
        nextStyles,
        renumbering,
      ));
      for (const renumber of renumbering) {
        caret = mapOffsetThroughEdit(caret, renumber, "after");
      }
    }
    this.text = next;
    this.textStyles = nextStyles;
    this.typingStyle = null;
    this.selection = { start: caret, end: caret, direction: "none" };
    this.lastEditCaret = caret;
    this.opts.writeBack?.(this.text, this.selection, { undoable: true });
    this.commit();
    this.recordChange(kind, before, edit.insert);
    this.publish();
  }

  /**
   * The editor's value changed (input): takes the edit, re-keys the styles
   * and commits. Returns the value and caret to write back into the editor
   * when normalizing changed the value (tabs, line breaks, NFC).
   */
  syncFromValue(
    value: string,
    caret: number,
    isComposing: boolean,
    { silent = false }: { silent?: boolean } = {},
  ): { value: string; caret: number } | null {
    const before = this.snapshot();
    const next = this.normalizeValue(value, isComposing);
    const nextCaret =
      next === value
        ? caret
        : Math.min(
            this.normalizeValue(value.slice(0, caret), isComposing).length,
            next.length,
          );
    this.replaceText(next, nextCaret);
    this.selection = { start: nextCaret, end: nextCaret, direction: "none" };
    this.lastEditCaret = nextCaret;
    const fix = next === value ? null : { value: next, caret: nextCaret };
    if (fix) {
      this.opts.writeBack?.(fix.value, this.selection);
    }
    if (!silent) {
      this.commit();
      this.recordChange("other", before);
    }
    this.publish();
    return fix;
  }

  /**
   * A programmatic edit of the text (indent, outdent), made to the editor's
   * value too, which reports it after: the diff then finds nothing left to
   * do. Doesn't commit — the editor's input does.
   */
  applyEdit(edit: TextEdit, insertStyle?: TextRunStyle) {
    const next = applyEditToText(this.text, edit);
    if (this.styled) {
      this.textStyles = applyTextEdit(
        this.textStyles,
        this.text,
        next,
        edit,
        insertStyle ?? this.typingStyle ?? this.getInheritedStyle(edit),
      );
    }
    this.text = next;
    this.selection = {
      start: mapOffsetThroughEdit(this.selection.start, edit, "after"),
      end: mapOffsetThroughEdit(this.selection.end, edit, "after"),
      direction: this.selection.direction,
    };
  }

  /**
   * Enter in a list item (§13), at `selection` (else the session's): the
   * line breaks and the new line gets the next marker, or an empty item's
   * marker is removed. Commits, and writes the text back into the editor.
   *
   * @returns false when Enter isn't in a list item: a plain line break
   */
  continueList(selection: EditorSelection = this.selection) {
    const start = Math.min(selection.start, selection.end);
    const end = Math.max(selection.start, selection.end);
    const result = getListEnterEdits(
      this.text,
      this.textStyles,
      { start, end },
      start === end && start === this.lastEditCaret ? this.typingStyle : null,
    );
    if (!result) {
      return false;
    }
    // (a line break typed; ending the list is a step of its own)
    if (result.endsList) {
      this.applyListEdits(result, "other", selection);
    } else {
      this.applyListEdits(result, "insert", selection, "\n");
    }
    return true;
  }

  /**
   * Backspace at the start of a list item's text, at `selection` (else the
   * session's): its marker is removed (§13), as one undo step. Commits, and
   * writes the text back into the editor.
   *
   * @returns false anywhere else: Backspace deletes as usual
   */
  removeListMarker(selection: EditorSelection = this.selection) {
    const result = getListBackspaceEdits(this.text, this.textStyles, {
      start: Math.min(selection.start, selection.end),
      end: Math.max(selection.start, selection.end),
    });
    if (!result) {
      return false;
    }
    this.applyListEdits(result, "other", selection);
    return true;
  }

  /**
   * Toggles a bulleted or numbered list over the lines the selection
   * touches (§13). Commits, and writes the text back into the editor.
   */
  toggleList(type: ListType) {
    this.opts.pull?.();
    const result = getListToggleEdits(
      this.text,
      this.textStyles,
      type,
      this.selection,
    );
    if (result) {
      this.applyListEdits(result, "other");
    }
  }

  /**
   * Ticks or unticks a checklist (D23): the items on the lines the
   * selection touches, or the one on the line of `offset` (a click on its
   * box). Only boxes change, so the selection and the caret's typing style
   * stay as they are. Commits, writes the text back into the editor, and is
   * one undo step.
   *
   * @returns false when there's no checklist item there
   */
  tickChecklist(offset?: number) {
    this.opts.pull?.();
    const result = getChecklistTickEdits(
      this.text,
      this.textStyles,
      offset === undefined ? this.selection : { start: offset, end: offset },
    );
    if (!result || !result.edits.length) {
      return !!result;
    }
    this.applyListEdits(result, "other", undefined, undefined, {
      keepSelection: true,
    });
    return true;
  }

  /**
   * A list command's edits: applied in order (what they insert takes their
   * style, else what it inherits, never the typing style), then the
   * selection and typing style they leave (or, with `keepSelection`, the
   * ones before them, for edits that change no offsets). One change:
   * committed, written back into the editor, and one undo step.
   */
  private applyListEdits(
    { edits, selection, typingStyle }: ListEditResult,
    kind: EditorChangeKind,
    selectionBefore?: EditorSelection,
    inserted?: string,
    { keepSelection = false }: { keepSelection?: boolean } = {},
  ) {
    const before = this.snapshot(selectionBefore);
    for (const edit of edits) {
      const next = applyEditToText(this.text, edit);
      if (this.styled) {
        this.textStyles = applyTextEdit(
          this.textStyles,
          this.text,
          next,
          edit,
          edit.style ?? getInsertStyle(this.textStyles, this.text, edit),
        );
      }
      this.text = next;
    }
    if (!keepSelection) {
      this.selection = clampSelection(
        { ...selection, direction: "none" },
        this.text.length,
      );
      // (an empty one too: the new item's text is plain after a bold marker)
      this.typingStyle = this.styled ? typingStyle : null;
      this.lastEditCaret = this.selection.end;
    }
    this.opts.writeBack?.(this.text, this.selection, { undoable: true });
    this.commit();
    this.recordChange(kind, before, inserted);
    this.publish();
  }

  /**
   * Styles the selection, or, at a collapsed caret, sets the typing style.
   * Commits when the text's styles changed.
   */
  applyStylePatch(patch: TextStylePatch) {
    this.opts.pull?.();
    const start = Math.min(this.selection.start, this.selection.end);
    const end = Math.max(this.selection.start, this.selection.end);

    if (start === end) {
      const base =
        this.typingStyle ??
        this.getInheritedStyle({ start, end: start, insert: "" });
      this.typingStyle = applyTextStylePatch(base, patch);
      this.lastEditCaret = start;
      if (!this.styled && !isEmptyStyle(this.typingStyle)) {
        this.becomeStyled();
      }
      this.publish();
      return;
    }

    const next = setRangeStyle(this.textStyles, this.text, start, end, patch);
    if (next === this.textStyles) {
      return;
    }
    const before = this.snapshot();
    if (!this.styled && hasTextStyles(next)) {
      // (normalizing may move the offsets: style what's selected after it)
      if (this.becomeStyled()) {
        this.applyStylePatch(patch);
        return;
      }
    }
    this.textStyles = next;
    this.typingStyle = null;
    this.commit();
    this.recordChange("style", before);
    this.publish();
  }

  /** the link a caret at `offset` is in, or at either end of */
  private getLinkRangeAtCaret(offset: number) {
    return (
      getLinkRangeAt(this.textStyles, offset) ??
      (offset > 0 ? getLinkRangeAt(this.textStyles, offset - 1) : null)
    );
  }

  /**
   * What the link action (Tier 6) acts on: the selection, with its link
   * when all of it has the same one (and whether any of it has one); at a
   * caret, the whole link it's in or at, else the word it's in or at. Null
   * when there's nothing to link (a caret away from any word).
   */
  getLinkTarget(): {
    start: number;
    end: number;
    link: string | null;
    hasLink: boolean;
  } | null {
    this.opts.pull?.();
    const start = Math.min(this.selection.start, this.selection.end);
    const end = Math.max(this.selection.start, this.selection.end);
    if (start !== end) {
      const state = getValueState(
        this.textStyles,
        this.text,
        start,
        end,
        "link",
      );
      return {
        start,
        end,
        link: state.mixed ? null : state.value ?? null,
        hasLink: hasLinkInRange(this.textStyles, start, end),
      };
    }
    const linkRange = this.getLinkRangeAtCaret(start);
    if (linkRange) {
      return { ...linkRange, hasLink: true };
    }
    const word = getWordAt(this.text, start);
    return word ? { ...word, link: null, hasLink: false } : null;
  }

  /**
   * Links `[start, end)` to `link`, or, with null, unlinks it (Tier 6): one
   * style change, committed and one undo step. The selection and the
   * caret's typing style are left as they are (a link is never typed on).
   *
   * @returns whether it changed anything
   */
  setLink(start: number, end: number, link: string | null) {
    const before = this.snapshot();
    const patch: TextStylePatch = { link };
    let next = setRangeStyle(this.textStyles, this.text, start, end, patch);
    if (next === this.textStyles || (!this.styled && !hasTextStyles(next))) {
      return false;
    }
    if (!this.styled) {
      // (normalizing may move the offsets: link what was asked for)
      const prevText = this.text;
      if (this.becomeStyled()) {
        const edit = diffText(prevText, this.text);
        if (edit) {
          start = mapOffsetThroughEdit(start, edit, "before");
          end = mapOffsetThroughEdit(end, edit, "after");
        }
        next = setRangeStyle(this.textStyles, this.text, start, end, patch);
      }
    }
    this.textStyles = next;
    this.commit();
    this.recordChange("style", before);
    this.publish();
    return true;
  }

  /**
   * Removes `keys` from all of the text and from the typing style: a change
   * to the whole element the ranges give way to, such as its color (I8).
   * Commits when the text's styles changed. (Removing never makes unstyled
   * text styled.)
   */
  removeStyleKeys(keys: readonly (keyof TextRunStyle)[]) {
    this.opts.pull?.();
    const patch: TextStylePatch = {};
    for (const key of keys) {
      patch[key] = null;
    }
    if (this.typingStyle) {
      this.typingStyle = applyTextStylePatch(this.typingStyle, patch);
    }
    const before = this.snapshot();
    const next = setRangeStyle(
      this.textStyles,
      this.text,
      0,
      this.text.length,
      patch,
    );
    if (next !== this.textStyles) {
      this.textStyles = next;
      this.commit();
      this.recordChange("style", before);
    }
    this.publish();
  }

  /**
   * Whether part of the text is selected: not a collapsed caret, and not all
   * of it (which the editor selects when it opens).
   */
  hasPartialSelection() {
    this.opts.pull?.();
    return this.isPartialSelection();
  }

  private isPartialSelection() {
    const start = Math.min(this.selection.start, this.selection.end);
    const end = Math.max(this.selection.start, this.selection.end);
    return start !== end && !(start === 0 && end === this.text.length);
  }

  /**
   * Marks the session styled, NFC-normalizing its text (I4) as an edit.
   * Returns whether that changed the text.
   */
  private becomeStyled() {
    this.styled = true;
    if (isNFC(this.text)) {
      return false;
    }
    const next = this.text.normalize("NFC");
    const edit = diffText(this.text, next);
    if (edit) {
      this.textStyles = applyTextEdit(
        this.textStyles,
        this.text,
        next,
        edit,
        getInsertStyle(this.textStyles, this.text, edit),
      );
      this.selection = {
        start: mapOffsetThroughEdit(this.selection.start, edit, "after"),
        end: mapOffsetThroughEdit(this.selection.end, edit, "after"),
        direction: this.selection.direction,
      };
      if (this.typingStyle) {
        this.lastEditCaret = this.selection.end;
      }
    }
    this.text = next;
    this.opts.writeBack?.(next, this.selection);
    return true;
  }

  /** The selection moved: the typing style only stays where it was set. */
  setSelection(selection: EditorSelection) {
    this.selection = clampSelection(selection, this.text.length);
    if (
      this.typingStyle &&
      !(
        this.selection.start === this.selection.end &&
        this.selection.end === this.lastEditCaret
      )
    ) {
      this.typingStyle = null;
    }
    this.publish();
  }

  /** Takes the element's text and styles (a change from outside). */
  adoptFromScene(element: ExcalidrawTextElement) {
    // styled text normalized with its styles re-keyed (I4)
    const { text, textStyles } = hasTextStyles(element.textStyles)
      ? normalizeStyledText(element.originalText, element.textStyles)
      : { text: normalizeText(element.originalText), textStyles: null };
    if (text === this.text && textStyles === this.textStyles) {
      return;
    }
    this.text = text;
    this.textStyles = textStyles;
    this.styled = this.styled || !!textStyles;
    this.typingStyle = null;
    this.selection = clampSelection(this.selection, text.length);
    this.publish();
  }

  /** the text, its styles and the selection, as they are now */
  snapshot(selection: EditorSelection = this.selection): EditorSnapshot {
    return {
      text: this.text,
      textStyles: this.textStyles,
      selection: clampSelection(selection, this.text.length),
    };
  }

  /**
   * Hands the undo stack (`record`) a change made since `before`: one the
   * session made itself, or several the editor made through it (an indent's
   * edits and the input that follows them).
   */
  recordChange(
    kind: EditorChangeKind,
    before: EditorSnapshot,
    inserted?: string,
  ) {
    this.opts.record?.(kind, before, this.snapshot(), inserted);
  }

  /**
   * Puts back the text, its styles and the selection of `snapshot` (undo,
   * redo), and commits them. A text that was styled in this session stays
   * so: putting back a snapshot without styles writes no styles (`null`)
   * rather than leaving the element's.
   */
  restore(snapshot: EditorSnapshot) {
    this.text = snapshot.text;
    this.textStyles = snapshot.textStyles;
    this.selection = clampSelection(snapshot.selection, snapshot.text.length);
    this.typingStyle = null;
    this.lastEditCaret = null;
    this.commit();
    this.publish();
  }

  getStyleState(): TextEditorStyleState {
    this.opts.pull?.();
    return this.computeStyleState();
  }

  private computeStyleState(): TextEditorStyleState {
    const start = Math.min(this.selection.start, this.selection.end);
    const end = Math.max(this.selection.start, this.selection.end);
    // (at a collapsed caret, what typing there gets)
    const typingStyle =
      start === end
        ? this.typingStyle ??
          getListItemInsertStyle(this.text, this.textStyles, {
            start,
            end,
            insert: "",
          })
        : null;
    const toggle = (key: TextStyleToggleKey): StyleToggleState =>
      typingStyle
        ? typingStyle[key]
          ? "on"
          : "off"
        : getToggleState(this.textStyles, this.text, start, end, key);
    const value = <K extends TextStyleValueKey>(key: K) =>
      typingStyle
        ? { mixed: false as const, value: typingStyle[key] }
        : getValueState(this.textStyles, this.text, start, end, key);
    return {
      elementId: this.elementId,
      bold: toggle("bold"),
      italic: toggle("italic"),
      underline: toggle("underline"),
      strikethrough: toggle("strikethrough"),
      color: value("color"),
      highlight: value("highlight"),
      fontScale: value("fontScale"),
      link:
        start === end
          ? {
              mixed: false,
              value: this.getLinkRangeAtCaret(start)?.link,
            }
          : getValueState(this.textStyles, this.text, start, end, "link"),
      bulletList: getListToggleState(this.text, "bullet", { start, end }),
      numberedList: getListToggleState(this.text, "numbered", { start, end }),
      checklist: getListToggleState(this.text, "checklist", { start, end }),
      rtl: hasRTLChars(this.text),
      partialSelection: this.isPartialSelection(),
    };
  }

  private commit() {
    this.opts.commit(this.text, this.styled ? this.textStyles : undefined);
  }

  private publish() {
    const state = this.computeStyleState();
    if (!styleStatesEqual(this.lastPublished, state)) {
      this.lastPublished = state;
      this.opts.publish(state);
    }
  }
}
