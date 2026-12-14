/** Replaces `prev[start, end)` with `insert` (UTF-16 offsets). */
export type TextEdit = { start: number; end: number; insert: string };

export type StyleToggleState = "on" | "off" | "mixed";

export type StyleValueState<T> =
  | { mixed: true }
  | { mixed: false; value: T | undefined };

export type EditorSelection = {
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
};
