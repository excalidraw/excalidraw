import { getGraphemeBoundaries } from "./graphemes";
import { applyTextEdit, getInsertStyle, hasTextStyles, isNFC } from "./styles";
import { applyEditToText, diffText } from "./textEdit";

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
 * Applies `edits` (sorted, not overlapping, over `text`) from the end, so the
 * earlier offsets stay put; each replacement takes the style of what it
 * replaces.
 */
const applyEditsFromEnd = (
  { text, textStyles }: StyledText,
  edits: readonly TextEdit[],
): StyledText => {
  let current = text;
  let styles = textStyles;
  for (let i = edits.length - 1; i >= 0; i--) {
    const edit = edits[i];
    const next = applyEditToText(current, edit);
    styles = applyTextEdit(
      styles,
      current,
      next,
      edit,
      getInsertStyle(styles, current, edit),
    );
    current = next;
  }
  return { text: current, textStyles: styles };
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
 * are re-keyed one replacement at a time (a line break, a tab, a grapheme).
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
