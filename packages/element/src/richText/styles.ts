import { hasRTLChars, normalizeLink } from "@excalidraw/common";

import { snapToGrapheme } from "./graphemes";

import type {
  ExcalidrawTextElement,
  TextRunStyle,
  TextStylePatch,
  TextStyleRange,
  TextStyles,
} from "../types";
import type { StyleToggleState, StyleValueState, TextEdit } from "./types";

type MutableStyle = Record<string, unknown>;

export type TextStyleToggleKey =
  | "bold"
  | "italic"
  | "underline"
  | "strikethrough";

export type TextStyleValueKey = "color" | "highlight" | "fontScale" | "link";

const BOOLEAN_KEYS: ReadonlySet<string> = new Set<TextStyleToggleKey>([
  "bold",
  "italic",
  "underline",
  "strikethrough",
]);

const COLOR_KEYS: ReadonlySet<string> = new Set(["color", "highlight"]);

/**
 * Unknown keys (D19) are kept for forward compatibility, but bounded, so a
 * hostile payload can't make normalizing (restore, a collaborator's
 * broadcast, a paste) copy a key of its own into every segment: at most
 * this many distinct ones over all the ranges, each with a short name and a
 * small (JSON) value.
 */
const MAX_UNKNOWN_KEYS = 8;
const MAX_UNKNOWN_KEY_LENGTH = 32;
const MAX_UNKNOWN_VALUE_LENGTH = 256;

const isKnownKey = (key: string) =>
  BOOLEAN_KEYS.has(key) ||
  COLOR_KEYS.has(key) ||
  key === "fontScale" ||
  key === "link";

/** whether an unknown key's value is small enough to keep */
const isSmallValue = (value: unknown): boolean => {
  if (typeof value === "string") {
    return value.length <= MAX_UNKNOWN_VALUE_LENGTH;
  }
  if (typeof value !== "object") {
    return true;
  }
  try {
    const json = JSON.stringify(value);
    return json !== undefined && json.length <= MAX_UNKNOWN_VALUE_LENGTH;
  } catch {
    return false;
  }
};

export const MIN_FONT_SCALE = 0.25;
export const MAX_FONT_SCALE = 4;
const MAX_COLOR_LENGTH = 64;

const EMPTY_STYLE: TextRunStyle = Object.freeze({});

/**
 * A plain CSS color: a hex, a name, or a color function of numbers. No
 * `;`, `:`, quotes or nested parentheses, so it can't end a declaration
 * (or a `style` attribute) or load anything (`url(…)`).
 */
const SAFE_CSS_COLOR =
  /^(?:#[0-9a-f]{3,8}|[a-z]{3,30}|(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(\s*[\w.%\s,/+-]*\))$/i;

/**
 * Whether `color` is a range color (`color`, `highlight`) that may be
 * stored, and written into CSS: a plain CSS color (see `SAFE_CSS_COLOR`).
 */
export const isSafeTextStyleColor = (color: unknown): color is string =>
  typeof color === "string" &&
  color.length <= MAX_COLOR_LENGTH &&
  SAFE_CSS_COLOR.test(color);

// -----------------------------------------------------------------------------
// predicates
// -----------------------------------------------------------------------------

/** The single "is styled" check (I1). Never use `"textStyles" in el`. */
export const hasTextStyles = (
  s: TextStyles | null | undefined,
): s is TextStyles => !!s?.length;

export const isNFC = (text: string) => text === text.normalize("NFC");

/**
 * The render gate (I2). Styles that fail it stay stored but render plain:
 * RTL text has no per-run bidi, and the wrapper's offsets are only exact for
 * NFC text.
 */
export const hasRenderableTextStyles = (el: ExcalidrawTextElement): boolean =>
  hasTextStyles(el.textStyles) &&
  !hasRTLChars(el.originalText) &&
  isNFC(el.originalText);

// -----------------------------------------------------------------------------
// style objects
// -----------------------------------------------------------------------------

/** a range's style without `start`/`end` */
const getRunStyle = (range: TextStyleRange): TextRunStyle => {
  const { start, end, ...style } = range;
  return style;
};

const styleKeys = (style: object) =>
  Object.keys(style).filter((key) => key !== "start" && key !== "end");

const isEmptyStyle = (style: object) => styleKeys(style).length === 0;

/** shallow equality ignoring `start`/`end`; unknown keys count */
const stylesEqual = (a: object, b: object): boolean => {
  const aKeys = styleKeys(a);
  const bKeys = styleKeys(b);
  if (aKeys.length !== bKeys.length) {
    return false;
  }
  for (const key of aKeys) {
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      (a as MutableStyle)[key] !== (b as MutableStyle)[key]
    ) {
      return false;
    }
  }
  return true;
};

const rangesEqual = (a: TextStyles, b: TextStyles): boolean =>
  a.length === b.length &&
  a.every(
    (range, i) =>
      range.start === b[i].start &&
      range.end === b[i].end &&
      stylesEqual(range, b[i]),
  );

/** `undefined` means "drop the key" */
const sanitizeStyleValue = (key: string, value: unknown): unknown => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (BOOLEAN_KEYS.has(key)) {
    return value === true ? true : undefined;
  }
  if (COLOR_KEYS.has(key)) {
    // (only a plain CSS color: the rich surface writes it into a style)
    return isSafeTextStyleColor(value) ? value : undefined;
  }
  if (key === "fontScale") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return undefined;
    }
    const scale =
      Math.round(
        Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, value)) * 1000,
      ) / 1000;
    return scale === 1 ? undefined : scale;
  }
  if (key === "link") {
    if (typeof value !== "string") {
      return undefined;
    }
    const link = normalizeLink(value);
    return link && link !== "about:blank" ? link : undefined;
  }
  // unknown keys are kept as is (forward compatibility), when small
  return typeof value !== "function" &&
    typeof value !== "symbol" &&
    typeof value !== "bigint" &&
    isSmallValue(value)
    ? value
    : undefined;
};

/**
 * A sanitized copy of a style object's keys, without `start`/`end`. With
 * `unknownKeys`, an unknown key is kept only if it is in the set or the set
 * has room for it (it is then added).
 */
const sanitizeStyle = (
  raw: object,
  unknownKeys?: Set<string>,
): MutableStyle => {
  const style: MutableStyle = {};
  for (const key of styleKeys(raw)) {
    if (key === "__proto__") {
      continue;
    }
    if (!isKnownKey(key)) {
      if (key.length > MAX_UNKNOWN_KEY_LENGTH) {
        continue;
      }
      if (
        unknownKeys &&
        !unknownKeys.has(key) &&
        unknownKeys.size >= MAX_UNKNOWN_KEYS
      ) {
        continue;
      }
    }
    const value = sanitizeStyleValue(key, (raw as MutableStyle)[key]);
    if (value !== undefined) {
      style[key] = value;
      if (unknownKeys && !isKnownKey(key)) {
        unknownKeys.add(key);
      }
    }
  }
  return style;
};

const applyPatch = (style: object, patch: TextStylePatch): MutableStyle => {
  const next: MutableStyle = { ...style };
  for (const key of Object.keys(patch)) {
    if (key === "start" || key === "end" || key === "__proto__") {
      continue;
    }
    const value = (patch as MutableStyle)[key];
    if (value === null || value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  return next;
};

/**
 * `style` with `patch` applied (`null` removes a key) and sanitized like a
 * stored range: e.g. a caret's typing style.
 */
export const applyTextStylePatch = (
  style: TextRunStyle,
  patch: TextStylePatch,
): TextRunStyle => sanitizeStyle(applyPatch(style, patch)) as TextRunStyle;

// -----------------------------------------------------------------------------
// normalize
// -----------------------------------------------------------------------------

/** index of the first boundary >= value */
const lowerBound = (sorted: readonly number[], value: number) => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
};

/**
 * The style of each segment between `boundaries`: per key, the value of the
 * last item (array order) covering it, in the key order `Object.assign` in
 * array order would give. Each key paints the segments once (a "next
 * unpainted" pointer per segment), so nested ranges stay O(keys × (items +
 * segments)), not O(items × segments).
 */
const resolveSegments = (
  items: readonly { start: number; end: number; style: MutableStyle }[],
  boundaries: readonly number[],
): (MutableStyle | undefined)[] => {
  const count = boundaries.length - 1;
  const spans = items.map(({ start, end }) => [
    lowerBound(boundaries, start),
    lowerBound(boundaries, end),
  ]);
  const itemsByKey = new Map<string, number[]>();
  items.forEach(({ style }, index) => {
    for (const key of Object.keys(style)) {
      let list = itemsByKey.get(key);
      if (!list) {
        list = [];
        itemsByKey.set(key, list);
      }
      list.push(index);
    }
  });

  const next = new Int32Array(count + 1);
  const find = (i: number) => {
    let root = i;
    while (next[root] !== root) {
      root = next[root];
    }
    while (next[i] !== root) {
      const up = next[i];
      next[i] = root;
      i = up;
    }
    return root;
  };
  /** each segment's first item of `order` covering it, or -1 */
  const paint = (order: readonly number[], reverse: boolean) => {
    const owner = new Int32Array(count).fill(-1);
    for (let i = 0; i <= count; i++) {
      next[i] = i;
    }
    for (let n = 0; n < order.length; n++) {
      const index = order[reverse ? order.length - 1 - n : n];
      const [from, to] = spans[index];
      for (let i = find(from); i < to; i = find(i + 1)) {
        owner[i] = index;
        next[i] = i + 1;
      }
    }
    return owner;
  };

  const keys = [...itemsByKey.keys()];
  const firsts = keys.map((key) => paint(itemsByKey.get(key)!, false));
  const lasts = keys.map((key) => paint(itemsByKey.get(key)!, true));

  const keyOrders = items.map(({ style }) => Object.keys(style));
  const segments: (MutableStyle | undefined)[] = new Array(count);
  const present: { k: number; first: number; order: number }[] = [];
  for (let i = 0; i < count; i++) {
    present.length = 0;
    for (let k = 0; k < keys.length; k++) {
      const first = firsts[k][i];
      if (first !== -1) {
        present.push({ k, first, order: keyOrders[first].indexOf(keys[k]) });
      }
    }
    if (!present.length) {
      continue;
    }
    present.sort((a, b) => a.first - b.first || a.order - b.order);
    const style: MutableStyle = {};
    for (const { k } of present) {
      style[keys[k]] = items[lasts[k][i]].style[keys[k]];
    }
    segments[i] = style;
  }
  return segments;
};

/**
 * Brings any input to canonical form (I3) by a boundary sweep: sanitize,
 * snap boundaries forward to graphemes, resolve overlaps (later ranges win
 * per key), drop empty segments and merge equal neighbours. Returns `prev`
 * when the result deep-equals it (I5), and `null` when nothing is left.
 */
export const normalizeTextStyles = (
  raw: readonly unknown[],
  text: string,
  prev?: TextStyles | null,
): TextStyles | null => {
  const len = text.length;
  const items: { start: number; end: number; style: MutableStyle }[] = [];
  const unknownKeys = new Set<string>();

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        continue;
      }
      const { start: rawStart, end: rawEnd } = item as MutableStyle;
      if (
        typeof rawStart !== "number" ||
        typeof rawEnd !== "number" ||
        !Number.isFinite(rawStart) ||
        !Number.isFinite(rawEnd)
      ) {
        continue;
      }
      const clampedStart = Math.min(len, Math.max(0, Math.trunc(rawStart)));
      const clampedEnd = Math.min(len, Math.max(0, Math.trunc(rawEnd)));
      if (clampedStart >= clampedEnd) {
        continue;
      }
      const style = sanitizeStyle(item, unknownKeys);
      if (isEmptyStyle(style)) {
        continue;
      }
      const start = snapToGrapheme(text, clampedStart, "forward");
      const end = snapToGrapheme(text, clampedEnd, "forward");
      if (start >= end) {
        continue;
      }
      items.push({ start, end, style });
    }
  }

  const result: TextStyleRange[] = [];

  if (items.length) {
    const boundarySet = new Set<number>([0, len]);
    for (const { start, end } of items) {
      boundarySet.add(start);
      boundarySet.add(end);
    }
    const boundaries = [...boundarySet].sort((a, b) => a - b);
    const segments = resolveSegments(items, boundaries);
    for (let i = 0; i < segments.length; i++) {
      const style = segments[i];
      if (!style || isEmptyStyle(style)) {
        continue;
      }
      const last = result[result.length - 1];
      if (last && last.end === boundaries[i] && stylesEqual(last, style)) {
        result[result.length - 1] = { ...last, end: boundaries[i + 1] };
      } else {
        result.push({ ...style, start: boundaries[i], end: boundaries[i + 1] });
      }
    }
  }

  if (!result.length) {
    return null;
  }
  return prev && rangesEqual(prev, result) ? prev : result;
};

// -----------------------------------------------------------------------------
// queries
// -----------------------------------------------------------------------------

/** index of the range containing `offset`, or -1 */
const findRangeIndex = (s: TextStyles, offset: number): number => {
  let lo = 0;
  let hi = s.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid].end <= offset) {
      lo = mid + 1;
    } else if (s[mid].start > offset) {
      hi = mid - 1;
    } else {
      return mid;
    }
  }
  return -1;
};

/** The style of the character at `offset`. */
export const getStyleAt = (
  s: TextStyles | null | undefined,
  offset: number,
): TextRunStyle => {
  if (!hasTextStyles(s)) {
    return EMPTY_STYLE;
  }
  const index = findRangeIndex(s, offset);
  return index === -1 ? EMPTY_STYLE : getRunStyle(s[index]);
};

/**
 * The link of the character at `offset`, with the extent of the text it
 * covers: the touching ranges with that same link (a link can span ranges
 * that differ in other styles, a bold word inside it). Null when there's no
 * link there.
 */
/** whether any character of `[start, end)` has a link */
export const hasLinkInRange = (
  s: TextStyles | null | undefined,
  start: number,
  end: number,
) =>
  !!s?.some(
    (range) =>
      range.link !== undefined && range.start < end && range.end > start,
  );

export const getLinkRangeAt = (
  s: TextStyles | null | undefined,
  offset: number,
): { start: number; end: number; link: string } | null => {
  if (!hasTextStyles(s)) {
    return null;
  }
  const index = findRangeIndex(s, offset);
  const link = index === -1 ? undefined : s[index].link;
  if (link === undefined) {
    return null;
  }
  let first = index;
  while (
    first > 0 &&
    s[first - 1].end === s[first].start &&
    s[first - 1].link === link
  ) {
    first--;
  }
  let last = index;
  while (
    last < s.length - 1 &&
    s[last + 1].start === s[last].end &&
    s[last + 1].link === link
  ) {
    last++;
  }
  return { start: s[first].start, end: s[last].end, link };
};

/**
 * The style text inserted by `edit` inherits, as in Google Docs and Word: a
 * replacement takes the first replaced character's style; an insert takes
 * the style of the character before, or of the one after at a line start.
 * On the empty last line (after a final "\n") it takes the "\n"'s style,
 * which is also the style the layout sizes that line with.
 * Links are non-inclusive at their end.
 */
export const getInsertStyle = (
  s: TextStyles | null | undefined,
  prevText: string,
  edit: TextEdit,
): TextRunStyle => {
  const { start, end } = edit;
  let style: TextRunStyle;
  if (end > start) {
    style = getStyleAt(s, start);
  } else if (start > 0 && prevText[start - 1] !== "\n") {
    style = getStyleAt(s, start - 1);
  } else if (start < prevText.length) {
    style = getStyleAt(s, start);
  } else if (start > 0) {
    // the empty last line: the "\n" before it, as `positionRichTextLines`
    style = getStyleAt(s, start - 1);
  } else {
    style = EMPTY_STYLE;
  }
  if (style.link !== undefined && getStyleAt(s, start).link !== style.link) {
    const { link, ...rest } = style;
    return rest;
  }
  return style;
};

/** Calls `cb` for each maximal piece of `[start, end)` with one style. */
const forEachStyledPiece = (
  s: TextStyles | null | undefined,
  start: number,
  end: number,
  cb: (pieceStart: number, pieceEnd: number, style: TextRunStyle) => void,
) => {
  let offset = start;
  const ranges = s ?? [];
  let i = 0;
  while (i < ranges.length && ranges[i].end <= start) {
    i++;
  }
  while (offset < end) {
    const range = ranges[i];
    if (!range || range.start >= end) {
      cb(offset, end, EMPTY_STYLE);
      return;
    }
    if (range.start > offset) {
      cb(offset, range.start, EMPTY_STYLE);
      offset = range.start;
    }
    const pieceEnd = Math.min(end, range.end);
    cb(offset, pieceEnd, getRunStyle(range));
    offset = pieceEnd;
    i++;
  }
};

/** whether `text[from, to)` has a character other than "\n" */
const hasNonNewline = (text: string, from: number, to: number) => {
  for (let i = from; i < to; i++) {
    if (text[i] !== "\n") {
      return true;
    }
  }
  return false;
};

/**
 * Whether the "\n" at `i` sizes an empty line (§5.6): it ends one (it is the
 * first character, or follows another "\n"), or it is the last character and
 * so sizes the empty last line after it.
 */
const sizesEmptyLine = (text: string, i: number) =>
  i === 0 || text[i - 1] === "\n" || i === text.length - 1;

/**
 * Whether `text[from, to)` has a character whose `fontScale` shows: one
 * other than "\n", or a "\n" that sizes an empty line.
 */
const hasSizedChar = (text: string, from: number, to: number) => {
  for (let i = from; i < to; i++) {
    if (text[i] !== "\n" || sizesEmptyLine(text, i)) {
      return true;
    }
  }
  return false;
};

/**
 * The values of `key` over the characters of `[start, end)`, ignoring "\n"
 * (for `fontScale`, only the "\n"s that don't size an empty line: the scale
 * of one that does sets that line's height). `null` when there is no such
 * character.
 */
const collectValues = <K extends keyof TextRunStyle>(
  s: TextStyles | null | undefined,
  text: string,
  start: number,
  end: number,
  key: K,
): Set<TextRunStyle[K]> | null => {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(text.length, Math.max(start, end));
  const values = new Set<TextRunStyle[K]>();
  let any = false;
  forEachStyledPiece(s, from, to, (pieceStart, pieceEnd, style) => {
    if (
      key === "fontScale"
        ? hasSizedChar(text, pieceStart, pieceEnd)
        : hasNonNewline(text, pieceStart, pieceEnd)
    ) {
      any = true;
      values.add(style[key]);
    }
  });
  return any ? values : null;
};

/**
 * "on" if every character of `[start, end)` other than "\n" has `key`, "off"
 * if none has, else "mixed". A collapsed or all-"\n" range reports the style
 * text typed there would get.
 */
export const getToggleState = (
  s: TextStyles | null | undefined,
  text: string,
  start: number,
  end: number,
  key: TextStyleToggleKey,
): StyleToggleState => {
  const values = collectValues(s, text, start, end, key);
  if (!values) {
    const from = Math.min(start, end);
    return getInsertStyle(s, text, { start: from, end: from, insert: "" })[key]
      ? "on"
      : "off";
  }
  if (values.size > 1) {
    return "mixed";
  }
  return values.has(true) ? "on" : "off";
};

/**
 * Like `getToggleState`, for valued keys. `value: undefined` = default. For
 * `fontScale`, a "\n" that sizes an empty line counts as a character.
 */
export const getValueState = <K extends TextStyleValueKey>(
  s: TextStyles | null | undefined,
  text: string,
  start: number,
  end: number,
  key: K,
): StyleValueState<TextRunStyle[K]> => {
  const values = collectValues(s, text, start, end, key);
  if (!values) {
    const from = Math.min(start, end);
    return {
      mixed: false,
      value: getInsertStyle(s, text, { start: from, end: from, insert: "" })[
        key
      ],
    };
  }
  if (values.size > 1) {
    return { mixed: true };
  }
  return { mixed: false, value: values.values().next().value };
};

/**
 * The inks the characters of `[start, end)` show, ignoring "\n": each one's
 * range color, else `strokeColor` (as they're drawn). Empty when there is no
 * such character.
 */
export const getRangeInks = (
  s: TextStyles | null | undefined,
  text: string,
  start: number,
  end: number,
  strokeColor: string,
): Set<string> =>
  new Set(
    [...(collectValues(s, text, start, end, "color") ?? [])].map(
      (color) => color ?? strokeColor,
    ),
  );

/**
 * The smallest and largest `fontScale` (1 when unset) of the characters of
 * `[start, end)`, ignoring the "\n"s that don't size an empty line. A
 * collapsed range, or one with only such "\n"s, reports the scale text typed
 * there would get.
 */
export const getFontScaleExtent = (
  s: TextStyles | null | undefined,
  text: string,
  start: number,
  end: number,
): { min: number; max: number } => {
  const values = collectValues(s, text, start, end, "fontScale");
  if (!values) {
    const from = Math.min(start, end);
    const scale =
      getInsertStyle(s, text, { start: from, end: from, insert: "" })
        .fontScale ?? 1;
    return { min: scale, max: scale };
  }
  const scales = [...values].map((scale) => scale ?? 1);
  return { min: Math.min(...scales), max: Math.max(...scales) };
};

/** The largest `fontScale` of any run, and never less than 1 (the strut). */
export const getMaxFontScale = (s: TextStyles | null | undefined): number => {
  let max = 1;
  for (const range of s ?? []) {
    if (range.fontScale !== undefined && range.fontScale > max) {
      max = range.fontScale;
    }
  }
  return max;
};

// -----------------------------------------------------------------------------
// operations (all pure; same reference when nothing changed)
// -----------------------------------------------------------------------------

/**
 * Re-keys the ranges after `edit` turned `prevText` into `nextText`: ranges
 * before it stay, ranges after it shift, ranges across it are clipped (and
 * split by a caret insert). The inserted text gets `insertStyle`.
 */
export const applyTextEdit = (
  s: TextStyles | null | undefined,
  prevText: string,
  nextText: string,
  edit: TextEdit,
  insertStyle: TextRunStyle,
): TextStyles | null => {
  const pieces = getPiecesAroundEdit(s, edit);
  const { start, insert } = edit;
  if (insert.length && !isEmptyStyle(insertStyle)) {
    pieces.push({ ...insertStyle, start, end: start + insert.length });
  }

  return normalizeTextStyles(pieces, nextText, s);
};

/**
 * Like `applyTextEdit`, but the inserted text comes with styles of its own
 * (`insertStyles`, over `edit.insert`): a rich paste (Tier 6). What it
 * inserts has those styles and nothing else, as the source had it.
 */
export const applyStyledTextEdit = (
  s: TextStyles | null | undefined,
  prevText: string,
  nextText: string,
  edit: TextEdit,
  insertStyles: TextStyles | null | undefined,
): TextStyles | null => {
  const pieces = getPiecesAroundEdit(s, edit);
  const { start, insert } = edit;
  for (const range of insertStyles ?? []) {
    const from = Math.max(0, range.start);
    const to = Math.min(insert.length, range.end);
    if (from < to) {
      pieces.push({ ...range, start: start + from, end: start + to });
    }
  }
  return normalizeTextStyles(pieces, nextText, s);
};

/** the ranges an edit leaves of `s`: kept, shifted after it, clipped */
const getPiecesAroundEdit = (
  s: TextStyles | null | undefined,
  edit: TextEdit,
): object[] => {
  const { start, end, insert } = edit;
  const delta = insert.length - (end - start);
  const pieces: object[] = [];

  for (const range of s ?? []) {
    if (range.end <= start) {
      pieces.push(range);
    } else if (range.start >= end) {
      pieces.push({
        ...range,
        start: range.start + delta,
        end: range.end + delta,
      });
    } else {
      if (range.start < start) {
        pieces.push({ ...range, end: start });
      }
      if (range.end > end) {
        pieces.push({ ...range, start: end + delta, end: range.end + delta });
      }
    }
  }
  return pieces;
};

/**
 * Applies `patch` to `[start, end)`: a value sets the key, `null` removes
 * it. Characters outside the span keep their style.
 */
export const setRangeStyle = (
  s: TextStyles | null | undefined,
  text: string,
  start: number,
  end: number,
  patch: TextStylePatch,
): TextStyles | null => {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(text.length, Math.max(start, end));
  if (from >= to) {
    return normalizeTextStyles(s ?? [], text, s);
  }
  const pieces: object[] = [];
  for (const range of s ?? []) {
    if (range.end <= from || range.start >= to) {
      pieces.push(range);
      continue;
    }
    if (range.start < from) {
      pieces.push({ ...range, end: from });
    }
    if (range.end > to) {
      pieces.push({ ...range, start: to });
    }
  }
  forEachStyledPiece(s, from, to, (pieceStart, pieceEnd, style) => {
    pieces.push({
      ...applyPatch(style, patch),
      start: pieceStart,
      end: pieceEnd,
    });
  });
  return normalizeTextStyles(pieces, text, s);
};

/** The ranges of `[start, end)`, rebased to 0. */
export const sliceTextStyles = (
  s: TextStyles | null | undefined,
  start: number,
  end: number,
): TextStyles | null => {
  const result: TextStyleRange[] = [];
  for (const range of s ?? []) {
    const from = Math.max(range.start, start);
    const to = Math.min(range.end, end);
    if (from < to) {
      result.push({ ...range, start: from - start, end: to - start });
    }
  }
  if (s && start === 0 && rangesEqual(s, result)) {
    return s;
  }
  return result.length ? result : null;
};

/**
 * The styles of the text `a`'s text + `b`'s text, where `a`'s text is
 * `aLength` long. Equal runs touching at the seam merge.
 */
export const concatTextStyles = (
  a: TextStyles | null | undefined,
  aLength: number,
  b: TextStyles | null | undefined,
): TextStyles | null => {
  const result: TextStyleRange[] = [];
  for (const range of a ?? []) {
    const end = Math.min(range.end, aLength);
    if (range.start < end) {
      result.push(end === range.end ? range : { ...range, end });
    }
  }
  for (const range of b ?? []) {
    const shifted = {
      ...range,
      start: range.start + aLength,
      end: range.end + aLength,
    };
    const last = result[result.length - 1];
    if (last && last.end === shifted.start && stylesEqual(last, shifted)) {
      result[result.length - 1] = { ...last, end: shifted.end };
    } else {
      result.push(shifted);
    }
  }
  return result.length ? result : null;
};

/** The element update for `s`: `[]` and `undefined` are written as `null`. */
export const textStylesUpdate = (
  s: TextStyles | null | undefined,
): { textStyles: TextStyles | null } => ({
  textStyles: hasTextStyles(s) ? s : null,
});
