import type { EditorSelection } from "@excalidraw/element";
import type { TextStyles } from "@excalidraw/element/types";

/** the text being edited, its styles and selection, at one point (§12.5) */
export type EditorSnapshot = {
  text: string;
  textStyles: TextStyles | null;
  selection: EditorSelection;
};

/**
 * What a change to the text was, which decides whether it joins the undo
 * step before it: only typing (`insert`) and deleting (`delete`) do.
 */
export type EditorChangeKind =
  | "insert"
  | "delete"
  | "paste"
  | "cut"
  | "style"
  | "composition"
  | "other";

type Entry = {
  before: EditorSnapshot;
  after: EditorSnapshot;
  kind: EditorChangeKind;
  /** when its last change was made */
  time: number;
};

/** how many steps the stack keeps */
export const EDITOR_UNDO_LIMIT = 200;
/** typing after this long idle starts a new step */
export const EDITOR_UNDO_COALESCE_MS = 1000;

const isWhitespace = (char: string | undefined) => !!char && /\s/.test(char);

const isCollapsedAt = (selection: EditorSelection, offset: number) =>
  selection.start === selection.end && selection.start === offset;

/**
 * The rich editor's own undo stack (§12.5), of snapshots: undo puts back the
 * text, its styles and the selection as they were before a step, redo as
 * they were after it.
 *
 * Consecutive typing makes one step, as long as the caret didn't jump, the
 * typing didn't pause for a second, and no word ended (whitespace typed
 * after a word starts a new step); consecutive deletes the same. Anything
 * else, a paste, a cut, a style or what an IME composed, is a step of its
 * own, and so is the change after it.
 *
 * The app's history stays out of it while editing: the submit captures the
 * whole edit as one step there (§9.3).
 */
export class EditorUndoStack {
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];
  /** the next change starts a step even if it could join the last */
  private sealed = false;
  private readonly limit: number;
  private readonly coalesceMs: number;
  private readonly now: () => number;

  constructor({
    limit = EDITOR_UNDO_LIMIT,
    coalesceMs = EDITOR_UNDO_COALESCE_MS,
    now = () => Date.now(),
  }: { limit?: number; coalesceMs?: number; now?: () => number } = {}) {
    this.limit = limit;
    this.coalesceMs = coalesceMs;
    this.now = now;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  /** whether `kind`, from `before`, carries on the last step */
  private joinsLast(
    kind: EditorChangeKind,
    before: EditorSnapshot,
    time: number,
    inserted: string | undefined,
  ) {
    const last = this.undoStack[this.undoStack.length - 1];
    if (
      !last ||
      this.sealed ||
      last.kind !== kind ||
      (kind !== "insert" && kind !== "delete") ||
      time - last.time >= this.coalesceMs ||
      last.after.text !== before.text
    ) {
      return false;
    }
    // the caret didn't jump (and nothing was typed over)
    const caret = last.after.selection.end;
    if (
      !isCollapsedAt(last.after.selection, caret) ||
      !isCollapsedAt(before.selection, caret)
    ) {
      return false;
    }
    // whitespace typed after a word ends the word's step
    return !(
      kind === "insert" &&
      isWhitespace(inserted?.[0]) &&
      !isWhitespace(before.text[caret - 1])
    );
  }

  /**
   * Records a change from `before` to `after`. Changes that don't change
   * the text or its styles are not steps.
   */
  record(
    kind: EditorChangeKind,
    before: EditorSnapshot,
    after: EditorSnapshot,
    /** what was inserted, for typing: whitespace after a word ends a step */
    inserted?: string,
  ) {
    if (before.text === after.text && before.textStyles === after.textStyles) {
      return;
    }
    const time = this.now();
    this.redoStack = [];
    const joins = this.joinsLast(kind, before, time, inserted);
    this.sealed = false;
    if (joins) {
      const last = this.undoStack[this.undoStack.length - 1];
      last.after = after;
      last.time = time;
      return;
    }
    this.undoStack.push({ before, after, kind, time });
    if (this.undoStack.length > this.limit) {
      this.undoStack.shift();
    }
  }

  /** forgets every step (the text was replaced from outside) */
  clear() {
    this.undoStack = [];
    this.redoStack = [];
  }

  /** the snapshot to put back to undo the last step, if any */
  undo(): EditorSnapshot | null {
    const entry = this.undoStack.pop();
    if (!entry) {
      return null;
    }
    this.redoStack.push(entry);
    this.sealed = true;
    return entry.before;
  }

  /** the snapshot to put back to redo the last undone step, if any */
  redo(): EditorSnapshot | null {
    const entry = this.redoStack.pop();
    if (!entry) {
      return null;
    }
    this.undoStack.push(entry);
    this.sealed = true;
    return entry.after;
  }
}
