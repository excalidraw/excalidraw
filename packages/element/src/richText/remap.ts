import { applyTextEdit, getInsertStyle, hasTextStyles } from "./styles";
import { diffText } from "./textEdit";

import type { TextStyles } from "../types";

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
