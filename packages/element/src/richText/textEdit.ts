import type { TextEdit } from "./types";

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * The single edit that turns `prev` into `next`, found by a common prefix and
 * suffix diff. `caret` (the caret offset in `next` after the edit) only
 * breaks ties, when the edit is ambiguous (it can slide: "aa" -> "aaa"); an
 * unambiguous edit is the minimal one wherever the caret is, so a change
 * before the caret (an autocorrect) never takes in the text up to it. A
 * wrong caret still gives a valid edit. Never splits a surrogate pair.
 * `null` if equal.
 */
export const diffText = (
  prev: string,
  next: string,
  caret?: number,
): TextEdit | null => {
  if (prev === next) {
    return null;
  }
  const minLen = Math.min(prev.length, next.length);

  let s = 0;
  while (
    s < minLen &&
    prev.charCodeAt(prev.length - 1 - s) ===
      next.charCodeAt(next.length - 1 - s)
  ) {
    s++;
  }
  let maxPrefix = 0;
  while (
    maxPrefix < minLen &&
    prev.charCodeAt(maxPrefix) === next.charCodeAt(maxPrefix)
  ) {
    maxPrefix++;
  }
  // the prefix and suffix overlap: the edit can go anywhere in between,
  // and goes where the caret is (else as late as the suffix lets it)
  if (caret !== undefined && maxPrefix + s > minLen) {
    const clamped = Math.max(0, Math.min(caret, next.length));
    s = Math.max(minLen - maxPrefix, Math.min(s, next.length - clamped));
  }
  // the suffix must not start on the low half of a pair
  if (s > 0 && isLowSurrogate(next.charCodeAt(next.length - s))) {
    s--;
  }

  let p = Math.min(maxPrefix, minLen - s);
  // the prefix must not end on the high half of a pair
  if (p > 0 && isHighSurrogate(next.charCodeAt(p - 1))) {
    p--;
  }

  return {
    start: p,
    end: prev.length - s,
    insert: next.slice(p, next.length - s),
  };
};

export const applyEditToText = (text: string, e: TextEdit): string =>
  text.slice(0, e.start) + e.insert + text.slice(e.end);

/**
 * Maps an offset in the text before `e` to the text after it. An offset
 * inside the replaced span, or at a collapsed edit's position, goes to the
 * start of the inserted text with bias "before" and to its end with "after".
 */
export const mapOffsetThroughEdit = (
  offset: number,
  e: TextEdit,
  bias: "before" | "after",
): number => {
  if (offset < e.start) {
    return offset;
  }
  if (offset > e.end || (offset === e.end && e.end > e.start)) {
    return offset + e.insert.length - (e.end - e.start);
  }
  return bias === "before" ? e.start : e.start + e.insert.length;
};
