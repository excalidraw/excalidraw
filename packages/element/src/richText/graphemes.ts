let lastText: string | null = null;
let lastBoundaries: readonly number[] = [0];

const segmenter: {
  segment: (text: string) => Iterable<{ index: number }>;
} | null =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

const computeBoundaries = (text: string): number[] => {
  const boundaries: number[] = [];
  if (segmenter) {
    for (const { index } of segmenter.segment(text)) {
      boundaries.push(index);
    }
  } else {
    // code point fallback: never split a surrogate pair
    for (let i = 0; i < text.length; i++) {
      boundaries.push(i);
      const code = text.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          i++;
        }
      }
    }
  }
  if (boundaries[0] !== 0) {
    boundaries.unshift(0);
  }
  if (boundaries[boundaries.length - 1] !== text.length) {
    boundaries.push(text.length);
  }
  return boundaries;
};

/**
 * Sorted grapheme cluster boundaries of `text`, including `0` and
 * `text.length`. Uses `Intl.Segmenter`, else code points. The result for the
 * last string is memoized.
 */
export const getGraphemeBoundaries = (text: string): readonly number[] => {
  if (text !== lastText) {
    lastBoundaries = computeBoundaries(text);
    lastText = text;
  }
  return lastBoundaries;
};

/**
 * Returns `offset` if it is a grapheme boundary, else the nearest boundary in
 * `dir`. The offset is clamped to `[0, text.length]` first.
 */
export const snapToGrapheme = (
  text: string,
  offset: number,
  dir: "forward" | "backward",
): number => {
  if (offset <= 0) {
    return 0;
  }
  if (offset >= text.length) {
    return text.length;
  }
  const boundaries = getGraphemeBoundaries(text);
  // first index whose boundary is >= offset
  let lo = 0;
  let hi = boundaries.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (boundaries[mid] < offset) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (boundaries[lo] === offset || dir === "forward") {
    return boundaries[lo];
  }
  return boundaries[lo - 1];
};
