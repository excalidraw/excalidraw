import {
  CHECKLIST_MARKERS,
  LIST_BULLETS,
  getLineListMarker,
  isListOrdinalInRange,
  renumberListLineMarker,
} from "../listMarker";

import {
  applyTextEdit,
  getInsertStyle,
  getStyleAt,
  hasTextStyles,
} from "./styles";
import { applyEditToText, mapOffsetThroughEdit } from "./textEdit";

import type { LineListMarker } from "../listMarker";
import type { TextRunStyle, TextStyles } from "../types";
import type { StyleToggleState, TextEdit } from "./types";

/**
 * Lists in a text (Tier 5, D14): markers stay plain text at the start of
 * hard lines (`• `, `- `, `1. `, `1) `, and a checklist's `☐ ` / `☑ `,
 * D23). Pure: what Enter in a list item, the list toggles and ticking a
 * checklist item do, as edits over the text and its styles.
 */

export type ListType = "bullet" | "numbered" | "checklist";

/** what a toggle of `type` puts before a line, the `ordinal`th of its level */
const getNewListMarker = (type: ListType, ordinal: number) =>
  type === "bullet"
    ? `${LIST_BULLETS[0]} `
    : type === "checklist"
    ? `${CHECKLIST_MARKERS.unchecked} `
    : `${ordinal}. `;

/**
 * One edit of a list command: what it inserts gets `style`, or (without
 * one) what it would inherit.
 */
export type ListEdit = TextEdit & { style?: TextRunStyle };

export type ListEditResult = {
  /**
   * Applied in order, each over the text the ones before it left (the
   * per-line edits of a toggle are in descending order, so each one's
   * offsets are also those of the text before them all).
   */
  edits: ListEdit[];
  /** the selection after them, `start <= end` */
  selection: { start: number; end: number };
  /**
   * What typing at the caret gets after them (Enter's new item: the style of
   * the item's text, not of its marker). `null` to inherit as usual.
   */
  typingStyle: TextRunStyle | null;
  /**
   * Enter ended the list (an empty item's marker removed, no line break):
   * not typing, so an undo step of its own
   */
  endsList?: boolean;
};

type HardLine = { start: number; end: number; text: string };

const getHardLines = (text: string): HardLine[] => {
  const lines: HardLine[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    lines.push({ start, end: start + line.length, text: line });
    start += line.length + 1;
  }
  return lines;
};

const getLineIndexAt = (lines: readonly HardLine[], offset: number) => {
  let index = 0;
  while (index < lines.length - 1 && lines[index + 1].start <= offset) {
    index++;
  }
  return index;
};

const isBlank = (line: string) => !line.trim();

/**
 * The list marker of `lines[index]`. A number too large to start a list on
 * its own (`2024. was a year`) counts when the lines before it count up to
 * it from one that isn't (item 43 of a long list).
 */
const getListMarkerOfLine = (
  lines: readonly HardLine[],
  index: number,
): LineListMarker | null => {
  const marker = getLineListMarker(lines[index].text);
  if (!marker || isListOrdinalInRange(marker)) {
    return marker;
  }
  let expected = marker;
  for (let i = index - 1; i >= 0; i--) {
    const prev = getLineListMarker(lines[i].text);
    if (
      !prev ||
      prev.style !== expected.style ||
      prev.start !== expected.start ||
      prev.ordinal !== expected.ordinal - 1
    ) {
      return null;
    }
    if (isListOrdinalInRange(prev)) {
      return marker;
    }
    expected = prev;
  }
  return null;
};

/** link, decorations and highlight don't go onto a marker */
const toMarkerStyle = ({
  link,
  underline,
  strikethrough,
  highlight,
  ...style
}: TextRunStyle): TextRunStyle => style;

/**
 * The edit that renumbers the numbered `marker` of `line` to `ordinal`: of
 * its number only, which keeps the style of the number it replaces.
 */
const getRenumberEdit = (
  textStyles: TextStyles | null | undefined,
  line: HardLine,
  marker: LineListMarker,
  ordinal: number,
): ListEdit => {
  // (the number, without its `.` or `)`)
  const numberEnd = marker.end - 1;
  const renumbered = renumberListLineMarker(
    line.text.slice(0, numberEnd + 1),
    marker,
    ordinal,
  );
  const start = line.start + marker.start;
  return {
    start,
    end: line.start + numberEnd,
    insert: renumbered.slice(marker.start, -1),
    style: getStyleAt(textStyles, start),
  };
};

/**
 * The numbered items that follow `lines[fromIndex - 1]` in its list (the
 * same style and indentation, skipping blank and more deeply indented
 * lines, up to any other line), renumbered from `ordinal`: edits of their
 * numbers, in descending order. Each number keeps the style of the one it
 * replaces. A blank line doesn't end the list, as ending an empty item
 * leaves one that the items after it count on across.
 */
const renumberFollowingItems = (
  text: string,
  textStyles: TextStyles | null | undefined,
  fromIndex: number,
  { style, start }: LineListMarker,
  ordinal: number,
): ListEdit[] => {
  const lines = getHardLines(text);
  const edits: ListEdit[] = [];
  for (let i = fromIndex; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.text.length - line.text.trimStart().length;
    if (isBlank(line.text) || indent > start) {
      // a blank or a nested line
      continue;
    }
    const marker = getLineListMarker(line.text);
    if (!marker || marker.style !== style || marker.start !== start) {
      break;
    }
    if (marker.ordinal !== ordinal) {
      edits.push(getRenumberEdit(textStyles, line, marker, ordinal));
    }
    ordinal++;
  }
  return edits.reverse();
};

/** how far `line` is indented: where its marker, or else its text, starts */
const getLineIndent = (line: HardLine, marker: LineListMarker | null) =>
  marker ? marker.start : line.text.length - line.text.trimStart().length;

/**
 * The number of the numbered item just above `lines[index]` at indentation
 * `indent`: up past blank and more deeply indented lines (and the `skipped`
 * lines at `indent`, as if they weren't there), the first line at `indent`
 * if it's a numbered item. 0 when it isn't one, when a less indented line
 * comes first (a nested list starts under it), or at the text's start.
 */
const getOrdinalAbove = (
  lines: readonly HardLine[],
  index: number,
  indent: number,
  skipped: (index: number) => boolean = () => false,
) => {
  for (let i = index - 1; i >= 0; i--) {
    if (isBlank(lines[i].text)) {
      continue;
    }
    const marker = getListMarkerOfLine(lines, i);
    const lineIndent = getLineIndent(lines[i], marker);
    if (lineIndent > indent || (lineIndent === indent && skipped(i))) {
      continue;
    }
    return lineIndent === indent && marker?.type === "numbered"
      ? marker.ordinal
      : 0;
  }
  return 0;
};

/**
 * After a change to `lines[..last]` of `text` (the text after it), at each
 * of `indents`: the numbered items that follow `lines[last]` at that
 * indentation (`renumberFollowingItems`), counting on from the numbered
 * item above them (`getOrdinalAbove`, past the `skipped` lines). Edits of
 * their numbers, in descending order.
 */
const renumberItemsAfter = (
  text: string,
  textStyles: TextStyles | null | undefined,
  last: number,
  indents: Iterable<number>,
  skipped?: (index: number) => boolean,
): ListEdit[] => {
  const lines = getHardLines(text);
  const edits: ListEdit[] = [];
  for (const indent of new Set(indents)) {
    for (let i = last + 1; i < lines.length; i++) {
      if (isBlank(lines[i].text)) {
        continue;
      }
      const marker = getListMarkerOfLine(lines, i);
      const lineIndent = getLineIndent(lines[i], marker);
      if (lineIndent > indent) {
        continue;
      }
      if (lineIndent === indent && marker?.type === "numbered") {
        edits.push(
          ...renumberFollowingItems(
            text,
            textStyles,
            i,
            marker,
            getOrdinalAbove(lines, i, indent, skipped) + 1,
          ),
        );
      }
      break;
    }
  }
  // (each indentation's items are lines of their own)
  return edits.sort((a, b) => b.start - a.start);
};

/**
 * Applies `edits` in order to the text and its styles (the session does
 * the same with its own text). Styles are only re-keyed.
 */
export const applyListEdits = (
  text: string,
  textStyles: TextStyles | null | undefined,
  edits: readonly ListEdit[],
): { text: string; textStyles: TextStyles | null } => {
  let styles = hasTextStyles(textStyles) ? textStyles : null;
  for (const edit of edits) {
    const next = applyEditToText(text, edit);
    if (styles) {
      styles = applyTextEdit(
        styles,
        text,
        next,
        edit,
        edit.style ?? getInsertStyle(styles, text, edit),
      );
    }
    text = next;
  }
  return { text, textStyles: styles };
};

/**
 * A styled paste (Tier 6) of `pasted` at `start` of `text`, fitted to where
 * it lands. The HTML reader writes a marker before each list item, so:
 * - mid-line, or at an item's text (an empty item, say), the first pasted
 *   line's marker (with its indentation and spaces) isn't pasted: it would
 *   be text, or a second marker;
 * - in an item, the pasted items at the first one's indentation become
 *   items of that item's list (its marker, indentation and type; a pasted
 *   checklist item into a checklist keeps its tick), and more deeply
 *   indented ones keep their markers, re-indented with them.
 * A new marker takes the style of the item's marker (as a toggle's does).
 * The numbers are set by `getListPasteRenumberEdits` after the paste.
 */
export const fitPastedListItems = (
  text: string,
  textStyles: TextStyles | null | undefined,
  start: number,
  pasted: { text: string; textStyles: TextStyles | null },
): { text: string; textStyles: TextStyles | null } => {
  const pastedLines = getHardLines(pasted.text);
  const pastedMarkers = pastedLines.map((_, i) =>
    getListMarkerOfLine(pastedLines, i),
  );
  const first = pastedMarkers[0];
  if (!first) {
    return pasted;
  }
  const lines = getHardLines(text);
  const index = getLineIndexAt(lines, start);
  const line = lines[index];
  const marker = getListMarkerOfLine(lines, index);
  const inItem = !!marker && start >= line.start + marker.contentStart;
  if (start === line.start && !inItem) {
    // (a line of its own: the pasted list is a list there)
    return pasted;
  }

  const edits: ListEdit[] = [];
  if (inItem) {
    const prefix = line.text.slice(0, marker.contentStart);
    const markerStyle = toMarkerStyle(
      getStyleAt(textStyles, line.start + marker.start),
    );
    for (let i = 1; i < pastedLines.length; i++) {
      const pastedLine = pastedLines[i];
      const pastedMarker = pastedMarkers[i];
      if (!pastedMarker || pastedMarker.start < first.start) {
        continue;
      }
      if (pastedMarker.start > first.start) {
        // a nested item: its indentation follows the item's
        edits.push({
          start: pastedLine.start,
          end: pastedLine.start + pastedMarker.start,
          insert: " ".repeat(marker.start + pastedMarker.start - first.start),
        });
        continue;
      }
      const insert =
        marker.type === "checklist"
          ? prefix.slice(0, marker.start) +
            (pastedMarker.type === "checklist"
              ? pastedLine.text.slice(pastedMarker.start, pastedMarker.end)
              : CHECKLIST_MARKERS.unchecked) +
            prefix.slice(marker.end)
          : prefix;
      edits.push({
        start: pastedLine.start,
        end: pastedLine.start + pastedMarker.contentStart,
        insert,
        style: markerStyle,
      });
    }
  }
  // (the first line's marker, last: the edits go from the end)
  edits.reverse().push({ start: 0, end: first.contentStart, insert: "" });
  return applyListEdits(pasted.text, pasted.textStyles, edits);
};

/**
 * After a paste of a list (`fitPastedListItems`) over `[start, end)` of
 * `text` (the text after it): the numbered items from the paste's first
 * line on, at the indentation of each item in the lines it covers,
 * renumbered to count on from the item above them (D24). Edits of their
 * numbers, in descending order.
 */
export const getListPasteRenumberEdits = (
  text: string,
  textStyles: TextStyles | null | undefined,
  start: number,
  end: number,
): ListEdit[] => {
  const lines = getHardLines(text);
  const first = getLineIndexAt(lines, start);
  const last = getLineIndexAt(lines, end);
  const indents: number[] = [];
  for (let i = first; i <= last; i++) {
    const marker = getListMarkerOfLine(lines, i);
    if (marker) {
      indents.push(marker.start);
    }
  }
  return indents.length
    ? renumberItemsAfter(text, textStyles, first - 1, indents)
    : [];
};

/**
 * What's inserted at the start of a list item's text gets, without a
 * typing style: the style of the text's first character (but its link),
 * not of the space before it, which is the marker's (and a toggle gives a
 * marker no decorations). Enter's new item does the same.
 *
 * @returns null for any other edit (a selection replaced, anywhere else,
 *          an empty item): it inherits as usual (`getInsertStyle`)
 */
export const getListItemInsertStyle = (
  text: string,
  textStyles: TextStyles | null | undefined,
  edit: TextEdit,
): TextRunStyle | null => {
  const { start, end } = edit;
  if (start !== end || !hasTextStyles(textStyles)) {
    return null;
  }
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = text.indexOf("\n", start);
  const quick = getLineListMarker(
    text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd),
  );
  if (
    !quick ||
    start !== lineStart + quick.contentStart ||
    start === (lineEnd === -1 ? text.length : lineEnd)
  ) {
    return null;
  }
  if (!isListOrdinalInRange(quick)) {
    // (whether item 43 of a long list is one takes the lines before it)
    const lines = getHardLines(text);
    if (!getListMarkerOfLine(lines, getLineIndexAt(lines, start))) {
      return null;
    }
  }
  const { link, ...style } = getStyleAt(textStyles, start);
  return style;
};

/**
 * Enter in a list item (§13): the line breaks and the new line gets the
 * next marker (`"\n" + "2. "`, with the item's indentation), the numbered
 * items after it are renumbered, and typing on goes on in the style of the
 * item's text. Enter in an empty item removes its marker instead (the line
 * is left empty, and the numbered items after it count on without it).
 *
 * @returns null when Enter isn't in a list item (or is inside its marker):
 *          it's then a plain line break
 */
export const getListEnterEdits = (
  text: string,
  textStyles: TextStyles | null | undefined,
  selection: { start: number; end: number },
  /** the caret's typing style, if any */
  typingStyle?: TextRunStyle | null,
): ListEditResult | null => {
  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  const lines = getHardLines(text);
  const index = getLineIndexAt(lines, start);
  const line = lines[index];
  const marker = getListMarkerOfLine(lines, index);
  if (!marker || start < line.start + marker.end) {
    return null;
  }

  if (start === end && isBlank(line.text.slice(marker.contentStart))) {
    // an empty item: the list ends here
    const removal: ListEdit = { start: line.start, end: line.end, insert: "" };
    const next = applyEditToText(text, removal);
    const nextStyles = applyListEdits(text, textStyles, [removal]).textStyles;
    return {
      edits: [
        removal,
        ...(marker.type === "numbered"
          ? renumberFollowingItems(
              next,
              nextStyles,
              index + 1,
              marker,
              marker.ordinal,
            )
          : []),
      ],
      selection: { start: line.start, end: line.start },
      typingStyle: null,
      endsList: true,
    };
  }
  if (start < line.start + marker.contentStart) {
    // (in the spaces after the marker)
    return null;
  }

  const prefix = line.text.slice(0, marker.contentStart);
  // (the next number; a new checklist item is unticked)
  const nextPrefix =
    marker.type === "numbered"
      ? renumberListLineMarker(prefix, marker, marker.ordinal + 1)
      : marker.type === "checklist"
      ? prefix.slice(0, marker.start) +
        CHECKLIST_MARKERS.unchecked +
        prefix.slice(marker.end)
      : prefix;
  const caret = start + 1 + nextPrefix.length;
  // the line break, as any other; then the new line's indentation, marker
  // and the spaces after it, each styled as the item's own
  const edits: ListEdit[] = [{ start, end, insert: "\n" }];
  const pieces = [
    [0, marker.start],
    [marker.start, nextPrefix.length - (prefix.length - marker.end)],
    [nextPrefix.length - (prefix.length - marker.end), nextPrefix.length],
  ];
  const sources = [0, marker.start, marker.end];
  pieces.forEach(([from, to], i) => {
    if (to > from) {
      edits.push({
        start: start + 1 + from,
        end: start + 1 + from,
        insert: nextPrefix.slice(from, to),
        style: getStyleAt(textStyles, line.start + sources[i]),
      });
    }
  });

  // what the item's text has at the caret (where it's at the text's start,
  // the text's first character, not the marker before it)
  const itemTextStyle =
    typingStyle ??
    (start === end && start === line.start + marker.contentStart
      ? getStyleAt(textStyles, start)
      : getInsertStyle(textStyles, text, { start, end, insert: "" }));
  const { link, ...nextTypingStyle } = itemTextStyle;

  if (marker.type === "numbered") {
    const after = applyListEdits(text, textStyles, edits);
    edits.push(
      ...renumberFollowingItems(
        after.text,
        after.textStyles,
        getLineIndexAt(getHardLines(after.text), caret) + 1,
        marker,
        marker.ordinal + 2,
      ),
    );
  }

  return {
    edits,
    selection: { start: caret, end: caret },
    typingStyle: nextTypingStyle,
  };
};

/**
 * Backspace at the start of a list item's text (a collapsed caret right
 * after its marker and the spaces after it): the marker and those spaces
 * are removed, its indentation kept, and the numbered items after a
 * numbered one count on without it (D24). The caret stays where the text
 * now starts.
 *
 * @returns null anywhere else: Backspace deletes as usual
 */
export const getListBackspaceEdits = (
  text: string,
  textStyles: TextStyles | null | undefined,
  selection: { start: number; end: number },
): ListEditResult | null => {
  if (selection.start !== selection.end) {
    return null;
  }
  const lines = getHardLines(text);
  const index = getLineIndexAt(lines, selection.start);
  const line = lines[index];
  const marker = getListMarkerOfLine(lines, index);
  if (!marker || selection.start !== line.start + marker.contentStart) {
    return null;
  }
  const removal: ListEdit = {
    start: line.start + marker.start,
    end: line.start + marker.contentStart,
    insert: "",
  };
  const after = applyListEdits(text, textStyles, [removal]);
  return {
    edits: [
      removal,
      ...(marker.type === "numbered"
        ? renumberItemsAfter(
            after.text,
            after.textStyles,
            index,
            [marker.start],
            (i) => i === index,
          )
        : []),
    ],
    selection: { start: removal.start, end: removal.start },
    typingStyle: null,
  };
};

/**
 * After Tab or Shift+Tab moved the hard lines `range` touches (offsets in
 * `text`, the text after the move; `previousText` has the same lines
 * before it): the numbered items among them are renumbered at their new
 * level, on from the numbered item just above them there (else from 1),
 * and the numbered items after them at both their old and new levels
 * count on without them or from them (D24). The edits change numbers
 * only, each keeping its style; applied in order (`applyListEdits`).
 */
export const getListReindentEdits = (
  previousText: string,
  text: string,
  textStyles: TextStyles | null | undefined,
  range: { start: number; end: number },
): ListEdit[] => {
  const lines = getHardLines(text);
  const previousLines = getHardLines(previousText);
  const first = getLineIndexAt(lines, Math.min(range.start, range.end));
  const last = getLineIndexAt(lines, Math.max(range.start, range.end));
  const edits: ListEdit[] = [];
  const levels: number[] = [];
  // as a toggle counts: per level, the last number given
  const counters = new Map<number, number>();
  let shallowest = Infinity;
  for (let index = first; index <= last; index++) {
    const line = lines[index];
    if (isBlank(line.text)) {
      continue;
    }
    const marker = getListMarkerOfLine(lines, index);
    const indent = getLineIndent(line, marker);
    for (const level of counters.keys()) {
      if (level > indent) {
        counters.delete(level);
      }
    }
    if (marker?.type !== "numbered") {
      // (a numbered item after it at its level starts a list)
      counters.set(indent, 0);
      shallowest = Math.min(shallowest, indent);
      continue;
    }
    const previous =
      index < previousLines.length
        ? getListMarkerOfLine(previousLines, index)
        : null;
    levels.push(indent);
    if (previous?.type === "numbered") {
      levels.push(previous.start);
    }
    const ordinal =
      (counters.get(indent) ??
        (indent <= shallowest ? getOrdinalAbove(lines, first, indent) : 0)) + 1;
    counters.set(indent, ordinal);
    shallowest = Math.min(shallowest, indent);
    if (marker.ordinal !== ordinal) {
      edits.push(getRenumberEdit(textStyles, line, marker, ordinal));
    }
  }
  edits.reverse();
  const after = applyListEdits(text, textStyles, edits);
  return [
    ...edits,
    ...renumberItemsAfter(after.text, after.textStyles, last, levels),
  ];
};

/**
 * The lines a list toggle acts on: every hard line `[start, end]` touches
 * (all of them without a range), but a line a selection only reaches the
 * start of. Blank lines are left out, unless there's nothing else.
 */
const getToggledLines = (
  lines: readonly HardLine[],
  range: { start: number; end: number } | null,
) => {
  let first = 0;
  let last = lines.length - 1;
  if (range) {
    const start = Math.min(range.start, range.end);
    const end = Math.max(range.start, range.end);
    first = getLineIndexAt(lines, start);
    last = getLineIndexAt(lines, end);
    if (last > first && lines[last].start === end) {
      last--;
    }
  }
  const touched: number[] = [];
  for (let i = first; i <= last; i++) {
    touched.push(i);
  }
  const nonBlank = touched.filter((i) => !isBlank(lines[i].text));
  return nonBlank.length ? nonBlank : touched;
};

/**
 * Whether the lines a toggle of `type` acts on are all items of that type
 * ("on"), none ("off"), or some ("mixed"). `range` null: the whole text.
 */
export const getListToggleState = (
  text: string,
  type: ListType,
  range: { start: number; end: number } | null,
): StyleToggleState => {
  const lines = getHardLines(text);
  let on = 0;
  const toggled = getToggledLines(lines, range);
  for (const index of toggled) {
    if (getListMarkerOfLine(lines, index)?.type === type) {
      on++;
    }
  }
  return on === 0 ? "off" : on === toggled.length ? "on" : "mixed";
};

/**
 * Toggles a bulleted, numbered or checklist (§13) over the hard lines
 * `range` touches (blank ones left out, unless there's nothing else), or
 * over the whole text when `range` is null. When they're all items of
 * `type`, their markers are removed (with the spaces after them); otherwise
 * each gets a marker of `type`, after its indentation: `• `, `☐ `, or
 * numbers counting per indentation level, on from the numbered item just
 * above the lines at that level (else from 1). Markers of the other types
 * are converted; a checklist's boxes keep their ticks. A new
 * marker takes the style of its line's first character (but its link,
 * decorations and highlight); a converted one the style of the one it
 * replaces. The numbered items after the lines are renumbered to count on
 * from them, or without them when they're no longer numbered.
 *
 * @returns null when that changes nothing
 */
export const getListToggleEdits = (
  text: string,
  textStyles: TextStyles | null | undefined,
  type: ListType,
  range: { start: number; end: number } | null,
  {
    remove,
  }: {
    /**
     * remove (only `type`'s markers) or add, whatever the lines are (a toggle
     * over several texts decides for all of them)
     */
    remove?: boolean;
  } = {},
): ListEditResult | null => {
  const lines = getHardLines(text);
  const toggled = getToggledLines(lines, range);
  const markers = toggled.map((index) => getListMarkerOfLine(lines, index));
  remove ??= markers.every((marker) => marker?.type === type);

  const edits: ListEdit[] = [];
  // per indentation level, the last number given
  const counters = new Map<number, number>();
  // the least indented line numbered yet: a level no line above it in the
  // selection opened counts on from the item above the selection
  let shallowest = Infinity;
  toggled.forEach((index, i) => {
    const line = lines[index];
    const marker = markers[i];
    if (remove) {
      if (marker?.type !== type) {
        return;
      }
      edits.push({
        start: line.start + marker.start,
        end: line.start + marker.contentStart,
        insert: "",
      });
      return;
    }
    const indent = getLineIndent(line, marker);
    for (const level of counters.keys()) {
      if (level > indent) {
        counters.delete(level);
      }
    }
    const ordinal =
      (counters.get(indent) ??
        (indent <= shallowest
          ? getOrdinalAbove(lines, toggled[0], indent)
          : 0)) + 1;
    counters.set(indent, ordinal);
    shallowest = Math.min(shallowest, indent);

    if (marker?.type === type && type !== "numbered") {
      // (a bullet, `- ` too, or a box, ticked or not)
      return;
    }
    if (marker?.type === "numbered" && type === "numbered") {
      if (marker.ordinal !== ordinal) {
        edits.push(getRenumberEdit(textStyles, line, marker, ordinal));
      }
      return;
    }
    const insert = getNewListMarker(type, ordinal);
    if (marker) {
      // another type's marker, converted
      edits.push({
        start: line.start + marker.start,
        end: line.start + marker.contentStart,
        insert,
        style: getStyleAt(textStyles, line.start + marker.start),
      });
      return;
    }
    const at = line.start + indent;
    edits.push({
      start: at,
      end: at,
      insert,
      style: toMarkerStyle(
        at < line.end
          ? getStyleAt(textStyles, at)
          : getInsertStyle(textStyles, text, { start: at, end: at, insert }),
      ),
    });
  });

  edits.reverse();

  // the numbered items after the toggled lines, at the levels of those that
  // were or are numbered, count on from them, or without the ones no
  // longer numbered (as Enter in an empty item does)
  const after = applyListEdits(text, textStyles, edits);
  const afterLines = getHardLines(after.text);
  const isNumbered = (lineList: readonly HardLine[], index: number) =>
    getListMarkerOfLine(lineList, index)?.type === "numbered";
  const levels = toggled
    .map((index, i) => ({ index, marker: markers[i] }))
    .filter(
      ({ index, marker }) =>
        marker?.type === "numbered" || isNumbered(afterLines, index),
    )
    .map(({ index, marker }) => getLineIndent(lines[index], marker));
  const toggledSet = new Set(toggled);
  edits.push(
    ...renumberItemsAfter(
      after.text,
      after.textStyles,
      toggled[toggled.length - 1],
      levels,
      (index) => toggledSet.has(index) && !isNumbered(afterLines, index),
    ),
  );
  if (!edits.length) {
    return null;
  }

  let start = range ? Math.min(range.start, range.end) : 0;
  let end = range ? Math.max(range.start, range.end) : text.length;
  for (const edit of edits) {
    start = mapOffsetThroughEdit(start, edit, "after");
    end = mapOffsetThroughEdit(end, edit, "after");
  }
  return { edits, selection: { start, end }, typingStyle: null };
};

/**
 * Ticks or unticks the checklist items among the hard lines `range` touches
 * (D23): when they're all ticked, they're all unticked, otherwise they're
 * all ticked. Each box is replaced by the other one, which keeps its style;
 * nothing else changes, so neither do the offsets (the selection is
 * `range`).
 *
 * @returns null without a checklist item there
 */
export const getChecklistTickEdits = (
  text: string,
  textStyles: TextStyles | null | undefined,
  range: { start: number; end: number },
): ListEditResult | null => {
  const lines = getHardLines(text);
  const items: { line: HardLine; marker: LineListMarker }[] = [];
  for (const index of getToggledLines(lines, range)) {
    const marker = getLineListMarker(lines[index].text);
    if (marker?.type === "checklist") {
      items.push({ line: lines[index], marker });
    }
  }
  if (!items.length) {
    return null;
  }
  const checked = !items.every(({ marker }) => marker.checked);
  const box = checked ? CHECKLIST_MARKERS.checked : CHECKLIST_MARKERS.unchecked;
  const edits: ListEdit[] = [];
  for (const { line, marker } of items) {
    if (marker.checked !== checked) {
      const start = line.start + marker.start;
      edits.push({
        start,
        end: line.start + marker.end,
        insert: box,
        style: getStyleAt(textStyles, start),
      });
    }
  }
  return {
    edits: edits.reverse(),
    selection: {
      start: Math.min(range.start, range.end),
      end: Math.max(range.start, range.end),
    },
    typingStyle: null,
  };
};

/**
 * The checklist boxes of a text: where each is (one character, at
 * `offset`), and whether it's ticked.
 */
export const getChecklistBoxes = (
  text: string,
): { offset: number; checked: boolean }[] => {
  const boxes: { offset: number; checked: boolean }[] = [];
  for (const line of getHardLines(text)) {
    const marker = getLineListMarker(line.text);
    if (marker?.type === "checklist") {
      boxes.push({
        offset: line.start + marker.start,
        checked: !!marker.checked,
      });
    }
  }
  return boxes;
};
