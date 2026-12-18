export const BULLET_LIST_MARKER = "• ";
export const CHECKLIST_UNCHECKED_MARKER = "[ ] ";
export const CHECKLIST_CHECKED_MARKER = "[x] ";

export type TextListType = "bullet" | "checklist";

export type ParsedListLine = {
  /** Leading horizontal whitespace before the marker. */
  indent: string;
  /** Exact canonical marker substring including trailing space. */
  marker: string;
  type: TextListType;
  /** Null for bullets, boolean for checklist items. */
  checked: boolean | null;
  /** Item text after the marker. */
  content: string;
  /** Character offset within the line where `content` starts. */
  contentStart: number;
};

export type TextListSelectionResult = {
  text: string;
  selectionStart: number;
  selectionEnd: number;
  changed: boolean;
};

export type TextListEnterResult = TextListSelectionResult & {
  /** Whether Enter was intercepted by a list item. */
  handled: boolean;
};

const LIST_LINE_REGEX = /^([ \t]*)(• |\[([ xX])\] )(.*)$/;
const AUTO_BULLET_PREFIX_REGEX = /^([ \t]*)(-|[*]) $/;
const AUTO_CHECKLIST_PREFIX_REGEX = /^([ \t]*)(?:(?:•|-|[*]) )?\[(| |x|X)\] $/;

const clampOffset = (offset: number, min: number, max: number) =>
  Math.max(min, Math.min(max, offset));

const normalizeSelection = (
  text: string,
  selectionStart: number,
  selectionEnd: number,
): [number, number] => {
  const start = clampOffset(selectionStart, 0, text.length);
  const end = clampOffset(selectionEnd, 0, text.length);
  return start <= end ? [start, end] : [end, start];
};

const getLineBoundsAtOffset = (text: string, offset: number) => {
  const lineStart = text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const nextNewline = text.indexOf("\n", offset);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;
  return { lineStart, lineEnd };
};

type LineEdit = {
  /** Absolute character index where old slice starts. */
  start: number;
  /** Absolute character index where old slice ends. */
  end: number;
  /** Replacement text. */
  replacement: string;
};

const mapPositionWithEdits = (
  position: number,
  edits: readonly LineEdit[],
  isRangeBoundaryStart: boolean,
): number => {
  let offsetDelta = 0;
  for (const edit of edits) {
    const oldLength = edit.end - edit.start;
    const newLength = edit.replacement.length;
    const delta = newLength - oldLength;

    if (position < edit.start) {
      break;
    }

    if (oldLength === 0) {
      // Pure insertion at `edit.start`: keep range starts anchored to the line
      // start so toggling full-line selections stays reversible, while moving
      // collapsed carets past the newly inserted marker.
      if (
        position > edit.start ||
        (!isRangeBoundaryStart && position === edit.start)
      ) {
        offsetDelta += delta;
      }
      continue;
    }

    if (position >= edit.end) {
      offsetDelta += delta;
      continue;
    }

    // `position` falls inside `[edit.start, edit.end)`: preserve its relative
    // offset clamped to the replacement length plus all prior accumulated edits.
    const relativeOffset = Math.min(position - edit.start, newLength);
    return edit.start + offsetDelta + relativeOffset;
  }
  return position + offsetDelta;
};

const applyEditsWithSelection = (
  text: string,
  selectionStart: number,
  selectionEnd: number,
  edits: readonly LineEdit[],
): TextListSelectionResult => {
  if (!edits.length) {
    return { text, selectionStart, selectionEnd, changed: false };
  }

  let nextText = "";
  let cursor = 0;
  for (const edit of edits) {
    nextText += text.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  nextText += text.slice(cursor);

  const isRangeSelection = selectionStart !== selectionEnd;
  const nextStart = mapPositionWithEdits(
    selectionStart,
    edits,
    isRangeSelection,
  );
  const nextEnd = isRangeSelection
    ? mapPositionWithEdits(selectionEnd, edits, false)
    : nextStart;

  return {
    text: nextText,
    selectionStart: clampOffset(nextStart, 0, nextText.length),
    selectionEnd: clampOffset(Math.max(nextStart, nextEnd), 0, nextText.length),
    changed: true,
  };
};

const getLineDescriptors = (text: string) => {
  const rawLines = text.split("\n");
  const lines: Array<{ text: string; start: number; end: number }> = [];
  let offset = 0;
  for (const line of rawLines) {
    const start = offset;
    const end = start + line.length;
    lines.push({ text: line, start, end });
    offset = end + 1;
  }
  return lines;
};

const getSelectedLineIndices = (
  lines: ReadonlyArray<{ start: number; end: number }>,
  selectionStart: number,
  selectionEnd: number,
): number[] => {
  // When a non-empty selection stops right at col 0 of the following line
  // (after a trailing newline), avoid including that untouched trailing line.
  const effectiveEnd =
    selectionEnd > selectionStart &&
    lines.some((line, index) => index > 0 && line.start === selectionEnd)
      ? selectionEnd - 1
      : selectionEnd;

  const indices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.end >= selectionStart && line.start <= effectiveEnd) {
      indices.push(i);
    }
  }
  return indices;
};

/**
 * Parses a single line into its list marker metadata, or `null` if the line
 * does not begin with a valid bullet (`• `) or checklist (`[ ] ` / `[x] `) marker.
 */
export const parseListLine = (line: string): ParsedListLine | null => {
  const match = line.match(LIST_LINE_REGEX);
  if (!match) {
    return null;
  }

  const [, indent, rawMarker, checkChar, content] = match;
  if (rawMarker === BULLET_LIST_MARKER) {
    return {
      indent,
      marker: rawMarker,
      type: "bullet",
      checked: null,
      content,
      contentStart: indent.length + rawMarker.length,
    };
  }

  return {
    indent,
    marker: rawMarker,
    type: "checklist",
    checked: checkChar === "x" || checkChar === "X",
    content,
    contentStart: indent.length + rawMarker.length,
  };
};

/**
 * Converts Markdown-style shortcuts typed at the beginning of the caret's line
 * (after optional indentation):
 * - `- ` or `* ` -> `• `
 * - `[] ` (and `- [ ] `, `* [ ] `, `• [] `, `• [ ] `) -> `[ ] `
 * - `- [x] `, `* [x] `, `• [x] `, `[X] ` -> `[x] `
 */
export const convertListPrefix = (
  text: string,
  selectionStart: number,
  selectionEnd: number,
): TextListSelectionResult => {
  const [start, end] = normalizeSelection(text, selectionStart, selectionEnd);
  if (start !== end) {
    return { text, selectionStart: start, selectionEnd: end, changed: false };
  }

  const { lineStart } = getLineBoundsAtOffset(text, start);
  const beforeCaretInLine = text.slice(lineStart, start);

  const bulletMatch = beforeCaretInLine.match(AUTO_BULLET_PREFIX_REGEX);
  if (bulletMatch) {
    const [, indent] = bulletMatch;
    const replacement = `${indent}${BULLET_LIST_MARKER}`;
    if (replacement === beforeCaretInLine) {
      return { text, selectionStart: start, selectionEnd: end, changed: false };
    }
    const nextText = text.slice(0, lineStart) + replacement + text.slice(start);
    const nextCaret = lineStart + replacement.length;
    return {
      text: nextText,
      selectionStart: nextCaret,
      selectionEnd: nextCaret,
      changed: true,
    };
  }

  const checklistMatch = beforeCaretInLine.match(AUTO_CHECKLIST_PREFIX_REGEX);
  if (checklistMatch) {
    const [, indent, stateChar] = checklistMatch;
    const targetMarker =
      stateChar === "x" || stateChar === "X"
        ? CHECKLIST_CHECKED_MARKER
        : CHECKLIST_UNCHECKED_MARKER;
    const replacement = `${indent}${targetMarker}`;
    if (replacement === beforeCaretInLine) {
      return { text, selectionStart: start, selectionEnd: end, changed: false };
    }
    const nextText = text.slice(0, lineStart) + replacement + text.slice(start);
    const nextCaret = lineStart + replacement.length;
    return {
      text: nextText,
      selectionStart: nextCaret,
      selectionEnd: nextCaret,
      changed: true,
    };
  }

  return { text, selectionStart: start, selectionEnd: end, changed: false };
};

/**
 * Handles Enter while editing a list:
 * - On an empty list item (`• `, `[ ] `, `[x] ` with no non-whitespace content),
 *   removes the list marker (and empty item whitespace) to exit list mode.
 * - On a non-empty list item with caret at/after content start, inserts a
 *   newline with the same indentation and continuation marker (`• ` or `[ ] `).
 * - On a non-empty list item with caret before content start, inserts a plain
 *   newline before the list line so the marker itself is never split.
 */
export const handleListEnter = (
  text: string,
  selectionStart: number,
  selectionEnd: number,
): TextListEnterResult => {
  const [start, end] = normalizeSelection(text, selectionStart, selectionEnd);
  const { lineStart, lineEnd } = getLineBoundsAtOffset(text, start);
  const line = text.slice(lineStart, lineEnd);
  const parsed = parseListLine(line);

  if (!parsed) {
    return {
      text,
      selectionStart: start,
      selectionEnd: end,
      changed: false,
      handled: false,
    };
  }

  const lineContentAbsStart = lineStart + parsed.contentStart;

  if (parsed.content.trim().length === 0) {
    // Exit list mode on an empty list item (remove indent + marker + empty spaces)
    const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
    return {
      text: nextText,
      selectionStart: lineStart,
      selectionEnd: lineStart,
      changed: true,
      handled: true,
    };
  }

  if (start < lineContentAbsStart) {
    const insertAt = lineStart;
    const nextText = `${text.slice(0, insertAt)}\n${text.slice(insertAt)}`;
    const nextCaret = insertAt + 1;
    return {
      text: nextText,
      selectionStart: nextCaret,
      selectionEnd: nextCaret,
      changed: true,
      handled: true,
    };
  }

  const continuationMarker =
    parsed.type === "bullet" ? BULLET_LIST_MARKER : CHECKLIST_UNCHECKED_MARKER;
  const insertion = `\n${parsed.indent}${continuationMarker}`;
  const nextText = text.slice(0, start) + insertion + text.slice(end);
  const nextCaret = start + insertion.length;

  return {
    text: nextText,
    selectionStart: nextCaret,
    selectionEnd: nextCaret,
    changed: true,
    handled: true,
  };
};

/**
 * Toggles bullet or checklist formatting across all lines intersecting `[selectionStart, selectionEnd]`.
 * Preserves indentation and caret/selection positions.
 */
export const toggleListFormatting = (
  text: string,
  selectionStart: number,
  selectionEnd: number,
  targetType: TextListType,
): TextListSelectionResult => {
  const [start, end] = normalizeSelection(text, selectionStart, selectionEnd);
  const lines = getLineDescriptors(text);
  const selectedIndices = getSelectedLineIndices(lines, start, end);

  if (!selectedIndices.length) {
    return { text, selectionStart: start, selectionEnd: end, changed: false };
  }

  const parsedByIndex = new Map<number, ParsedListLine | null>();
  for (const idx of selectedIndices) {
    parsedByIndex.set(idx, parseListLine(lines[idx].text));
  }

  // Only format blank lines when every selected line is empty, so multi-line
  // text with blank paragraph separators doesn't sprout stray bullets.
  const nonEmptyIndices = selectedIndices.filter(
    (idx) =>
      lines[idx].text.trim().length > 0 || parsedByIndex.get(idx) !== null,
  );
  const targetIndices =
    nonEmptyIndices.length > 0 ? nonEmptyIndices : selectedIndices;

  const allAlreadyTarget = targetIndices.every(
    (idx) => parsedByIndex.get(idx)?.type === targetType,
  );

  const edits: LineEdit[] = [];
  for (const idx of targetIndices) {
    const line = lines[idx];
    const parsed = parsedByIndex.get(idx) ?? null;

    if (allAlreadyTarget) {
      if (parsed) {
        const editStart = line.start + parsed.indent.length;
        edits.push({
          start: editStart,
          end: editStart + parsed.marker.length,
          replacement: "",
        });
      }
      continue;
    }

    if (parsed) {
      if (parsed.type === targetType) {
        continue;
      }
      const nextMarker =
        targetType === "bullet"
          ? BULLET_LIST_MARKER
          : CHECKLIST_UNCHECKED_MARKER;
      const editStart = line.start + parsed.indent.length;
      edits.push({
        start: editStart,
        end: editStart + parsed.marker.length,
        replacement: nextMarker,
      });
    } else {
      const indentMatch = line.text.match(/^([ \t]*)/);
      const indent = indentMatch ? indentMatch[1] : "";
      const nextMarker =
        targetType === "bullet"
          ? BULLET_LIST_MARKER
          : CHECKLIST_UNCHECKED_MARKER;
      const editStart = line.start + indent.length;
      edits.push({
        start: editStart,
        end: editStart,
        replacement: nextMarker,
      });
    }
  }

  return applyEditsWithSelection(text, start, end, edits);
};

/**
 * Toggles checklist checked state between `[ ] ` and `[x] ` across checklist
 * lines intersecting `[selectionStart, selectionEnd]`: checks all if any is
 * unchecked, otherwise unchecks all.
 */
export const toggleChecklistState = (
  text: string,
  selectionStart: number,
  selectionEnd: number,
): TextListSelectionResult => {
  const [start, end] = normalizeSelection(text, selectionStart, selectionEnd);
  const lines = getLineDescriptors(text);
  const selectedIndices = getSelectedLineIndices(lines, start, end);

  const checklistEntries: Array<{
    lineStart: number;
    parsed: ParsedListLine;
  }> = [];

  for (const idx of selectedIndices) {
    const line = lines[idx];
    const parsed = parseListLine(line.text);
    if (parsed && parsed.type === "checklist") {
      checklistEntries.push({ lineStart: line.start, parsed });
    }
  }

  if (!checklistEntries.length) {
    return { text, selectionStart: start, selectionEnd: end, changed: false };
  }

  const shouldCheck = checklistEntries.some(({ parsed }) => !parsed.checked);
  const targetMarker = shouldCheck
    ? CHECKLIST_CHECKED_MARKER
    : CHECKLIST_UNCHECKED_MARKER;

  const edits: LineEdit[] = [];
  for (const { lineStart, parsed } of checklistEntries) {
    if (parsed.marker === targetMarker) {
      continue;
    }
    const editStart = lineStart + parsed.indent.length;
    edits.push({
      start: editStart,
      end: editStart + parsed.marker.length,
      replacement: targetMarker,
    });
  }

  return applyEditsWithSelection(text, start, end, edits);
};

/**
 * Returns the common active list type (`"bullet"` or `"checklist"`) when every
 * non-empty line (or line if all empty) in `[selectionStart, selectionEnd]`
 * shares that list type, or `null` otherwise.
 */
export const getSelectionListType = (
  text: string,
  selectionStart = 0,
  selectionEnd = text.length,
): TextListType | null => {
  const [start, end] = normalizeSelection(text, selectionStart, selectionEnd);
  const lines = getLineDescriptors(text);
  const selectedIndices = getSelectedLineIndices(lines, start, end);
  if (!selectedIndices.length) {
    return null;
  }

  const parsedByIndex = selectedIndices.map((idx) =>
    parseListLine(lines[idx].text),
  );
  const relevant = parsedByIndex.filter(
    (_, i) =>
      lines[selectedIndices[i]].text.trim().length > 0 ||
      parsedByIndex[i] !== null,
  );
  const items = relevant.length > 0 ? relevant : parsedByIndex;

  const firstType = items[0]?.type ?? null;
  if (!firstType) {
    return null;
  }
  return items.every((item) => item?.type === firstType) ? firstType : null;
};
