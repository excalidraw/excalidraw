import type { TextStyles } from "@excalidraw/element/types";

import { EditorUndoStack } from "../../wysiwyg/editorUndo";

import type { EditorSnapshot } from "../../wysiwyg/editorUndo";

const snap = (
  text: string,
  caret = text.length,
  textStyles: TextStyles | null = null,
): EditorSnapshot => ({
  text,
  textStyles,
  selection: { start: caret, end: caret, direction: "none" },
});

/** a stack on a clock the test moves */
const createStack = (opts: { limit?: number } = {}) => {
  let time = 0;
  const stack = new EditorUndoStack({ ...opts, now: () => time });
  return {
    stack,
    tick: (ms: number) => {
      time += ms;
    },
  };
};

/** types `chars` one by one after `text`, 100ms apart */
const type = (
  { stack, tick }: ReturnType<typeof createStack>,
  text: string,
  chars: string,
) => {
  for (const char of chars) {
    tick(100);
    stack.record("insert", snap(text), snap(text + char), char);
    text += char;
  }
  return text;
};

describe("EditorUndoStack", () => {
  it("makes consecutive typing one step", () => {
    const clock = createStack();
    type(clock, "", "hello");

    expect(clock.stack.undo()).toEqual(snap(""));
    expect(clock.stack.canUndo).toBe(false);
    expect(clock.stack.redo()).toEqual(snap("hello"));
  });

  it("starts a step on whitespace typed after a word, not on more of it", () => {
    const clock = createStack();
    let text = type(clock, "", "one");
    text = type(clock, text, "  two");
    expect(text).toBe("one  two");

    expect(clock.stack.undo()).toEqual(snap("one"));
    expect(clock.stack.undo()).toEqual(snap(""));
  });

  it("starts a step after a second idle", () => {
    const clock = createStack();
    type(clock, "", "ab");
    clock.tick(1000);
    clock.stack.record("insert", snap("ab"), snap("abc"), "c");

    expect(clock.stack.undo()).toEqual(snap("ab"));
    expect(clock.stack.undo()).toEqual(snap(""));
  });

  it("starts a step when the caret jumped", () => {
    const clock = createStack();
    type(clock, "", "ab");
    clock.tick(100);
    // typed at 0, not where the last step left the caret
    clock.stack.record("insert", snap("ab", 0), snap("xab", 1), "x");

    expect(clock.stack.undo()).toEqual(snap("ab", 0));
    expect(clock.stack.undo()).toEqual(snap(""));
  });

  it("starts a step on typing over a selection", () => {
    const clock = createStack();
    type(clock, "", "abc");
    clock.tick(100);
    const before: EditorSnapshot = {
      text: "abc",
      textStyles: null,
      selection: { start: 3, end: 3, direction: "none" },
    };
    // (the selection grew to [1, 3) without a change, then was typed over)
    clock.stack.record(
      "insert",
      { ...before, selection: { start: 1, end: 3, direction: "forward" } },
      snap("ax", 2),
      "x",
    );
    expect(clock.stack.undo()?.selection).toEqual({
      start: 1,
      end: 3,
      direction: "forward",
    });
  });

  it("makes consecutive deletes one step, apart from typing", () => {
    const clock = createStack();
    let text = type(clock, "", "abcd");
    for (let i = 0; i < 2; i++) {
      clock.tick(100);
      clock.stack.record("delete", snap(text), snap(text.slice(0, -1)));
      text = text.slice(0, -1);
    }
    text = type(clock, text, "x");

    expect(clock.stack.undo()).toEqual(snap("ab"));
    expect(clock.stack.undo()).toEqual(snap("abcd"));
    expect(clock.stack.undo()).toEqual(snap(""));
  });

  it("never joins a paste, a cut, a style or a composition to anything", () => {
    const clock = createStack();
    const styles: TextStyles = [{ start: 0, end: 1, bold: true }];
    let text = type(clock, "", "a");
    clock.tick(100);
    clock.stack.record("paste", snap(text), snap("ab"));
    clock.tick(100);
    clock.stack.record("style", snap("ab"), snap("ab", 2, styles));
    clock.tick(100);
    clock.stack.record(
      "composition",
      snap("ab", 2, styles),
      snap("ab漢", 3, styles),
    );
    clock.tick(100);
    clock.stack.record(
      "composition",
      snap("ab漢", 3, styles),
      snap("ab漢字", 4, styles),
    );
    text = "ab漢字";
    clock.tick(100);
    clock.stack.record(
      "insert",
      snap(text, 4, styles),
      snap(`${text}c`, 5, styles),
      "c",
    );

    expect(clock.stack.undo()).toEqual(snap("ab漢字", 4, styles));
    expect(clock.stack.undo()).toEqual(snap("ab漢", 3, styles));
    expect(clock.stack.undo()).toEqual(snap("ab", 2, styles));
    expect(clock.stack.undo()).toEqual(snap("ab"));
    expect(clock.stack.undo()).toEqual(snap("a"));
    expect(clock.stack.undo()).toEqual(snap(""));
    expect(clock.stack.undo()).toBe(null);
  });

  it("doesn't join typing after an undo to the step undone, and clears redo", () => {
    const clock = createStack();
    type(clock, "", "ab");
    expect(clock.stack.undo()).toEqual(snap(""));
    expect(clock.stack.canRedo).toBe(true);
    type(clock, "", "x");
    expect(clock.stack.canRedo).toBe(false);

    expect(clock.stack.redo()).toBe(null);
    expect(clock.stack.undo()).toEqual(snap(""));
    expect(clock.stack.canUndo).toBe(false);
  });

  it("ignores changes that change nothing", () => {
    const clock = createStack();
    clock.stack.record("other", snap("a"), snap("a"));
    expect(clock.stack.canUndo).toBe(false);
  });

  it(`keeps the last steps only`, () => {
    const clock = createStack({ limit: 3 });
    let text = "";
    for (const char of "abcde") {
      clock.tick(100);
      clock.stack.record("paste", snap(text), snap(text + char));
      text += char;
    }
    expect(clock.stack.undo()).toEqual(snap("abcd"));
    expect(clock.stack.undo()).toEqual(snap("abc"));
    expect(clock.stack.undo()).toEqual(snap("ab"));
    expect(clock.stack.undo()).toBe(null);
  });
});
