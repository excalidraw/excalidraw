import { getGraphemeBoundaries } from "./graphemes";
import {
  applyTextEdit,
  getInsertStyle,
  getStyleAt,
  hasTextStyles,
  isNFC,
  normalizeTextStyles,
} from "./styles";
import { diffText } from "./textEdit";

import type { TextStyles } from "../types";
import type { TextEdit } from "./types";

/**
 * Re-keys styles over `prevText` to `nextText` through one diff (the caret,
 * when known, breaks ties): the inserted text inherits as typing would.
 * Returns `s` itself when the text didn't change or there are no styles.
 */
export const remapTextStyles = <S extends TextStyles | null | undefined>(
  s: S,
  prevText: string,
  nextText: string,
  caret?: number,
): S | TextStyles | null => {
  if (!hasTextStyles(s)) {
    return s;
  }
  const edit = diffText(prevText, nextText, caret);
  if (!edit) {
    return s;
  }
  return applyTextEdit(
    s,
    prevText,
    nextText,
    edit,
    getInsertStyle(s, prevText, edit),
  );
};

type StyledText = { text: string; textStyles: TextStyles | null };

/**
 * Applies `edits` (sorted, not overlapping, none empty, over `text`) in one
 * pass; each replacement takes the style of the first character it replaces,
 * as `applyTextEdit` with `getInsertStyle` gives one edit at a time. One
 * pass, so many edits (every tab of a pasted file) stay linear.
 */
const applyEditsFromEnd = (
  { text, textStyles }: StyledText,
  edits: readonly TextEdit[],
): StyledText => {
  if (!edits.length) {
    return { text, textStyles };
  }
  let next = "";
  let last = 0;
  // where each edit's replacement starts in the new text
  const starts: number[] = [];
  for (const edit of edits) {
    next += text.slice(last, edit.start);
    starts.push(next.length);
    next += edit.insert;
    last = edit.end;
  }
  next += text.slice(last);
  if (!hasTextStyles(textStyles)) {
    return { text: next, textStyles: null };
  }
  const styles = normalizeTextStyles(textStyles, text, textStyles);

  /** index of the last edit starting before `offset`, or -1 */
  const editBefore = (offset: number) => {
    let lo = 0;
    let hi = edits.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (edits[mid].start < offset) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found;
  };
  /**
   * `offset` in the new text: an offset inside a replaced span goes to the
   * end of its replacement (a range start) or its start (a range end), as
   * the replaced characters take the style of the first one.
   */
  const map = (offset: number, bias: "start" | "end") => {
    const i = editBefore(offset);
    if (i === -1) {
      return offset;
    }
    const edit = edits[i];
    if (offset < edit.end) {
      return bias === "start" ? starts[i] + edit.insert.length : starts[i];
    }
    return starts[i] + edit.insert.length + (offset - edit.end);
  };

  const pieces: object[] = [];
  for (const range of styles ?? []) {
    const start = map(range.start, "start");
    const end = map(range.end, "end");
    if (start < end) {
      pieces.push({ ...range, start, end });
    }
  }
  edits.forEach((edit, i) => {
    const style = getStyleAt(styles, edit.start);
    if (edit.insert.length && Object.keys(style).length) {
      pieces.push({
        ...style,
        start: starts[i],
        end: starts[i] + edit.insert.length,
      });
    }
  });
  return {
    text: next,
    textStyles: normalizeTextStyles(pieces, next, textStyles),
  };
};

/**
 * NFC-normalizes styled text (I4), re-keying the styles one grapheme at a
 * time: a single diff would span from the first changed grapheme to the last
 * and flatten every style in between. The styles are returned as they are
 * when the text is NFC already.
 */
export const normalizeStyledTextToNFC = (
  text: string,
  textStyles: TextStyles | null | undefined,
): StyledText => {
  const styled: StyledText = {
    text,
    textStyles: hasTextStyles(textStyles) ? textStyles : null,
  };
  if (isNFC(text)) {
    return styled;
  }
  const nfc = text.normalize("NFC");
  const boundaries = getGraphemeBoundaries(text);
  const edits: TextEdit[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const piece = text.slice(boundaries[i], boundaries[i + 1]);
    const normalized = piece.normalize("NFC");
    if (normalized !== piece) {
      edits.push({
        start: boundaries[i],
        end: boundaries[i + 1],
        insert: normalized,
      });
    }
  }
  const result = applyEditsFromEnd(styled, edits);
  return result.text === nfc
    ? result
    : // (NFC composing across graphemes, not expected): one diff
      { text: nfc, textStyles: remapTextStyles(styled.textStyles, text, nfc) };
};

/**
 * Brings styled text to the form the editor and the wrapper work in: line
 * breaks and tabs as `normalizeText` makes them, then NFC (I4). The styles
 * are re-keyed as if one replacement at a time (a line break, a tab, a
 * grapheme), in one pass.
 */
export const normalizeStyledText = (
  text: string,
  textStyles: TextStyles | null | undefined,
): StyledText => {
  const edits: TextEdit[] = [];
  for (const match of text.matchAll(/\r\n|\r|\t/g)) {
    edits.push({
      start: match.index!,
      end: match.index! + match[0].length,
      insert: match[0] === "\t" ? "        " : "\n",
    });
  }
  const { text: normalized, textStyles: rekeyed } = applyEditsFromEnd(
    { text, textStyles: hasTextStyles(textStyles) ? textStyles : null },
    edits,
  );
  return normalizeStyledTextToNFC(normalized, rekeyed);
};
