import { snapToGrapheme } from "@excalidraw/element";

import type { TextEdit } from "@excalidraw/element";

/**
 * What a `beforeinput` asks of the model (§12.5). Pure: the rich surface
 * gives it the event's type and data, the model's text and selection, the
 * event's target range (mapped to offsets) and the layout's lines.
 */
export type RichInputIntent =
  | { type: "edit"; edit: TextEdit }
  | { type: "history"; redo: boolean }
  | { type: "format"; format: "bold" | "italic" | "underline" }
  | { type: "none" };

/** a layout line, as far as deleting by line goes */
export type RichInputLine = { start: number; hangEnd: number };

export type RichInputContext = {
  inputType: string;
  /** `e.data`, else the `text/plain` of `e.dataTransfer` */
  data: string | null;
  text: string;
  /** the model's selection, `start <= end` */
  selection: { start: number; end: number };
  /**
   * `getTargetRanges()`, mapped to offsets (all of them, as one span): it
   * encodes the platform's own rules (what a word or a line is)
   */
  targetRange: { start: number; end: number } | null;
  /** the layout's lines, for deleting to a soft line's start or end */
  lines: readonly RichInputLine[];
};

type Segment = { index: number; segment: string; isWordLike?: boolean };

const wordSegmenter: {
  segment: (text: string) => Iterable<Segment>;
} | null =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

const getWordSegments = (text: string): Segment[] =>
  wordSegmenter
    ? Array.from(wordSegmenter.segment(text))
    : // (no Segmenter: words are runs of letters and digits)
      Array.from(
        text.matchAll(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_]+/gu),
        (match) => ({
          index: match.index!,
          segment: match[0],
          isWordLike: /[\p{L}\p{N}_]/u.test(match[0]),
        }),
      );

/**
 * Where deleting a word backward from `offset` stops: the start of the word
 * before it, past any spaces and punctuation, but never across a line
 * break (a line break right before it is deleted on its own).
 */
export const getWordStartBefore = (text: string, offset: number) => {
  if (offset <= 0) {
    return 0;
  }
  if (text[offset - 1] === "\n") {
    return offset - 1;
  }
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const segments = getWordSegments(text.slice(lineStart, offset));
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].isWordLike) {
      return lineStart + segments[i].index;
    }
  }
  return lineStart;
};

/** the same, forward: the end of the word after `offset` */
export const getWordEndAfter = (text: string, offset: number) => {
  if (offset >= text.length) {
    return text.length;
  }
  if (text[offset] === "\n") {
    return offset + 1;
  }
  const lineEnd = text.indexOf("\n", offset);
  const end = lineEnd === -1 ? text.length : lineEnd;
  for (const segment of getWordSegments(text.slice(offset, end))) {
    if (segment.isWordLike) {
      return offset + segment.index + segment.segment.length;
    }
  }
  return end;
};

/**
 * The word at `offset` (one it's in, or at either end of), within its line:
 * what a link at a caret links (Tier 6). Null when there's none there.
 */
export const getWordAt = (
  text: string,
  offset: number,
): { start: number; end: number } | null => {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const lineEndIndex = text.indexOf("\n", offset);
  const lineEnd = lineEndIndex === -1 ? text.length : lineEndIndex;
  let found: { start: number; end: number } | null = null;
  for (const segment of getWordSegments(text.slice(lineStart, lineEnd))) {
    const start = lineStart + segment.index;
    const end = start + segment.segment.length;
    if (segment.isWordLike && start <= offset && offset <= end) {
      // (between two words, the one after)
      found = { start, end };
    }
  }
  return found;
};

const previousGrapheme = (text: string, offset: number) =>
  offset <= 0 ? 0 : snapToGrapheme(text, offset - 1, "backward");

const nextGrapheme = (text: string, offset: number) =>
  offset >= text.length
    ? text.length
    : snapToGrapheme(text, offset + 1, "forward");

/** the layout line a caret at `offset` shows on (downstream) */
const getLineAt = (lines: readonly RichInputLine[], offset: number) => {
  let found: RichInputLine | null = null;
  for (const line of lines) {
    if (line.start <= offset) {
      found = line;
    }
  }
  return found;
};

/**
 * What a collapsed caret at `caret` deletes for `inputType`, as `[start,
 * end)`, when the browser gave no target range.
 */
const getDeletionRange = (
  inputType: string,
  text: string,
  caret: number,
  lines: readonly RichInputLine[],
): [number, number] | null => {
  switch (inputType) {
    case "deleteContentBackward":
      return [previousGrapheme(text, caret), caret];
    case "deleteContentForward":
      return [caret, nextGrapheme(text, caret)];
    case "deleteWordBackward":
      return [getWordStartBefore(text, caret), caret];
    case "deleteWordForward":
      return [caret, getWordEndAfter(text, caret)];
    case "deleteSoftLineBackward": {
      const start = getLineAt(lines, caret)?.start ?? 0;
      return start < caret
        ? [start, caret]
        : [previousGrapheme(text, caret), caret];
    }
    case "deleteSoftLineForward": {
      const end = getLineAt(lines, caret)?.hangEnd ?? text.length;
      return end > caret ? [caret, end] : [caret, nextGrapheme(text, caret)];
    }
    case "deleteHardLineBackward": {
      const start = text.lastIndexOf("\n", caret - 1) + 1;
      return start < caret
        ? [start, caret]
        : [previousGrapheme(text, caret), caret];
    }
    case "deleteHardLineForward": {
      const next = text.indexOf("\n", caret);
      const end = next === -1 ? text.length : next;
      return end > caret ? [caret, end] : [caret, nextGrapheme(text, caret)];
    }
    case "deleteEntireSoftLine": {
      const line = getLineAt(lines, caret);
      return line ? [line.start, line.hangEnd] : null;
    }
    default:
      // deleteByCut, deleteContent: the selection, which is collapsed
      return null;
  }
};

const edit = (start: number, end: number, insert: string): RichInputIntent =>
  start === end && !insert
    ? { type: "none" }
    : { type: "edit", edit: { start, end, insert } };

/** the model edit (or other intent) a cancelable `beforeinput` stands for */
export const getBeforeInputIntent = ({
  inputType,
  data,
  text,
  selection,
  targetRange,
  lines,
}: RichInputContext): RichInputIntent => {
  const range = targetRange ?? selection;
  switch (inputType) {
    case "insertText":
    case "insertReplacementText":
      return edit(range.start, range.end, data ?? "");
    case "insertLineBreak":
    case "insertParagraph":
      return edit(range.start, range.end, "\n");
    case "historyUndo":
      return { type: "history", redo: false };
    case "historyRedo":
      return { type: "history", redo: true };
    case "formatBold":
      return { type: "format", format: "bold" };
    case "formatItalic":
      return { type: "format", format: "italic" };
    case "formatUnderline":
      return { type: "format", format: "underline" };
  }
  if (!inputType.startsWith("delete") || inputType === "deleteByDrag") {
    // paste and drop (the paste handler does those), drag, and anything
    // else: nothing, the browser mustn't do it either
    return { type: "none" };
  }
  if (targetRange && targetRange.start !== targetRange.end) {
    return edit(targetRange.start, targetRange.end, "");
  }
  if (selection.start !== selection.end) {
    return edit(selection.start, selection.end, "");
  }
  const deletion = getDeletionRange(inputType, text, selection.start, lines);
  return deletion ? edit(deletion[0], deletion[1], "") : { type: "none" };
};
