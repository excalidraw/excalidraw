# Rich text for Excalidraw text elements: design

Branch `feat/rich-text`, based on upstream master. Commands (pnpm): `corepack pnpm test:typecheck`, full suite `corepack pnpm vitest run --exclude '**/.claude/**'`, single file `corepack pnpm vitest run <path> [-t name]`.

## 1. Scores

Every score is out of 10 and higher is better. For "Impl. risk", 10 means low risk.

| Design | Correctness | Unstyled safety | Editor/canvas fidelity | Impl. risk | Testability | Explainability | Total |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D1 Minimal diff, early returns | 7 | 9 | 5 | 7 | 7 | 8 | **43** |
| D2 Shared layout engine | 8 | 9 | 9 | 6 | 8 | 7 | **47** |
| D3 Robustness first | 8 | 9 | 7 | 4 | 9 | 5 | **42** |

**Verdict: D2 is the base.** It puts every geometric decision in one pure engine. Canvas, SVG, dimensions and the editor all read from it, so the editor cannot wrap differently from the canvas. D1 contributes the call-site discipline: early-return drop-in helpers, so the unstyled path keeps its literal old calls. D1 also contributes the CSS strut and baseline proof, and the textarea-default test setup. D3 contributes four things:

- the single-writer editor session, which makes mid-edit styling one undo step;
- a dev/test invariant that catches any code that changes `originalText` without remapping styles;
- the NFC rule for styled text;
- the fuzz test of range operations against a per-character reference model, plus the MutationObserver reconcile safety net.

Rejected:

- D1's "a div pretending to be a textarea" shim. It lies to the type system, and `instanceof HTMLTextAreaElement` checks still break.
- D1's reliance on browser `pre-wrap` matching `wrapText`.
- D2's per-line "tokenize without NFC" flag. It can break a line inside a grapheme.
- D2's `font-size:0` spans for dropped whitespace. They make odd caret targets.
- D3's text-hash staleness key. It adds complexity that a fork with no foreign writers doesn't need.
- D3's absolutely positioned visual lines. They lose native up/down caret movement and need a hand-written arrow-key engine.

### Claims checked against the code where the designs disagree

| Claim | Verdict |
| --- | --- |
| "A soft-wrapped line never starts with whitespace", so `text` can be aligned back to `originalText` (D1, D2, D3) | **True.** `wrapLine` always appends whitespace tokens (`if (isWhitespace \|\| testLineWidth <= maxWidth)`, textWrapping.ts:534). A soft break only happens on a non-whitespace token. |
| Offsets are exact only for NFC input | **True.** `parseTokens` runs `line.normalize("NFC")` (textWrapping.ts:389), and token lengths drive `tokenOffset`. Lines that fit (465-473) are not normalized. |
| Width is measured at exactly 10 call sites in the wrapper | **True:** lines 465, 517, 518, 530, 562, 630, 636, 690, 707 and 710. Each has a known source start offset in scope. |
| `measureText` gets the size via `parseFloat(font)` | **True** (textMeasurements.ts:29). D3's plan to change `getFontString` itself would need that fix. D2's separate `getRunFontString` avoids it. **D2 wins.** |
| The restore generic forces every text key into `extra` | **True.** `K extends Pick<T, keyof Omit<Required<T>, keyof ExcalidrawElement>>` (restore.ts:494). So restore must pass `textStyles` and then `delete` it when it is undefined, or snapshots churn. |
| Indent/outdent dispatch a synthetic `input` | **True** (textWysiwyg.tsx:1023). So the per-line style edits must be applied to the model before that dispatch. The diff then sees no change. |
| Excalidraw-element paste dispatches `input` | **True** (textWysiwyg.tsx:870). |
| D1 gates RTL with `isRTL(originalText)` | **Insufficient.** `isRTL` only checks the first directional character (common/utils.ts:402-409). Use `hasRTLChars` (common/utils.ts:416). |
| `mutateElement` clears the bitmap cache only for width/height/fileId/points | **True** (mutateElement.ts:~136-142). |
| `newElementWith(el, {x: undefined})` changes nothing | **True** (mutateElement.ts:160-172). Clearing therefore needs `null`. |
| Undo is disabled while editing | **True** (actionHistory.tsx:34). |
| `getFormValue` swallows `false` | **True** (`if (!ret)`, actionProperties.tsx:254). |
| An existing feature-flag mechanism exists | `FEATURE_FLAGS` exists (common/utils.ts:1226). A stored localStorage object without the new key would read `undefined`. That is one reason to use a small dedicated mode module instead (Decision D17). |
| Excalidraw already has lists | **Yes, as plain-text markers:** `listMarker.ts` parses `1.`, `a)`, `(iv)` and renumbers on duplicate. Tier 5 builds on that. |

---

## 2. Principles

1. **Styles are data.** They are an optional array of ranges over `originalText`. HTML is never stored.
2. **Unstyled text never enters new code.** Every new branch is gated on `hasRenderableTextStyles(el)`. The unstyled path keeps the literal old calls. The proof is zero snapshot changes after every tier.
3. **One layout engine.** Wrapping, dimensions, canvas, SVG, caret math and the Tier 4 editor DOM all come from `packages/element/src/richText/`.
4. **The editor follows the layout; the browser never wraps.** The Tier 4 editor renders one block per layout line.
5. **One writer while editing.** The editor session owns `{text, textStyles, selection, typingStyle}`. The textarea and the contentEditable only report edits to it.
6. **Fail plain, never garbage.** Bad offsets, misaligned text, non-NFC text and RTL text all render unstyled.

---

## 3. Data model

### Types: packages/element/src/types.ts

```ts
/** Absent key = element default. Paint keys never affect layout. */
export type TextRunStyle = Readonly<{
  bold?: true;            // metric
  italic?: true;          // metric
  underline?: true;       // paint
  strikethrough?: true;   // paint
  color?: string;         // paint, overrides element.strokeColor
  highlight?: string;     // paint, background behind the glyphs
  fontScale?: number;     // metric (Tier 3), multiplier of element.fontSize, [0.25, 4], never 1
  link?: string;          // paint (Tier 6), never inherited at its end
}>;
export type TextStyleRange = TextRunStyle & Readonly<{ start: number; end: number }>;
export type TextStyles = readonly TextStyleRange[];
/** null removes a key */
export type TextStylePatch = { -readonly [K in keyof TextRunStyle]?: TextRunStyle[K] | null };

// added to ExcalidrawTextElement (types.ts:252-290), after baseFontSize:
/** Range styles over `originalText` (UTF-16, end-exclusive). Canonical form.
 *  undefined | null | [] all mean "unstyled". Never written as [] or undefined. */
textStyles?: TextStyles | null;
```

It is named `textStyles`, not `styles`, so it doesn't collide with the copy/paste-styles feature (actionStyles.ts).

`packages/element/src/richText/types.ts`:

```ts
export type TextEdit = { start: number; end: number; insert: string }; // replaces prev[start,end)
export type StyleToggleState = "on" | "off" | "mixed";
export type StyleValueState<T> =
  | { mixed: true }
  | { mixed: false; value: T | undefined };
export type EditorSelection = {
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
};
```

### Invariants

- **I1, the single reader.** `hasTextStyles(el) = !!el.textStyles?.length`. Never use `'textStyles' in el`, because undo can leave an own `textStyles: undefined` via delta.ts:1791 `newElementWith(..., true)`.
- **I2, the render gate.** `hasRenderableTextStyles(el) = hasTextStyles(el) && !hasRTLChars(el.originalText) && isNFC(el.originalText)`. Every layout and render branch uses this. Styles that fail the gate stay stored but are ignored (they render plain).
- **I3, canonical form.** Every writer emits it and `normalizeTextStyles` produces it:
  1. `0 <= start < end <= originalText.length`.
  2. Ranges are sorted and disjoint. Gaps mean the default style.
  3. Every range has at least one key. Booleans are only `true`. `fontScale !== 1`.
  4. Touching ranges never have identical styles; they would be merged.
  5. Every boundary is a grapheme boundary (snapped forward).
  6. Unknown keys are preserved and count for equality.
- **I4, NFC.** A text with styles has an NFC `originalText`. The editor session NFC-normalizes when it is styled and not composing.
- **I5, immutability.** Range arrays are never mutated. An operation returns the same reference when nothing changed, so `delta.ts`'s one-level compare doesn't report spurious edits.
- **I6, absence.** Unstyled text never gets the key. `newTextElement`, restore and the editor commit use conditional spreads. A styled text that loses every range gets `textStyles: null`.
- **I7, one family.** Styles never change `fontFamily`. So `Fonts` loading and subsetting (Fonts.ts:1026-1066) and `isFontBlocked(element.fontFamily)` (renderElement.ts:1044) stay correct.
- **I8, whole-element color wins.** Setting the element's stroke color strips `color` from all ranges.
- **I9, writers re-key** (dev and test assert). If `originalText` changes on a styled element and `textStyles` is not in the same update, the styles must still be valid. The check is `next.startsWith(prev.slice(0, maxRangeEnd))`. This is cheap and allows the legitimate cases, such as undo of typing at the end. Otherwise call `console.error` in dev, and throw in the test env. It lives in `mutateElement` and `newElementWith`.

---

## 4. Range operations: packages/element/src/richText/styles.ts (pure, no DOM)

```ts
export const hasTextStyles: (
  s: TextStyles | null | undefined,
) => s is TextStyles;
export const hasRenderableTextStyles: (el: ExcalidrawTextElement) => boolean;
export const normalizeTextStyles: (
  raw: readonly unknown[],
  text: string,
  prev?: TextStyles | null,
) => TextStyles | null;
export const getStyleAt: (
  s: TextStyles | null | undefined,
  offset: number,
) => TextRunStyle; // style of char [offset]
export const getInsertStyle: (
  s,
  prevText: string,
  edit: TextEdit,
) => TextRunStyle;
export const applyTextEdit: (
  s,
  prevText: string,
  nextText: string,
  edit: TextEdit,
  insertStyle: TextRunStyle,
) => TextStyles | null;
export const setRangeStyle: (
  s,
  text: string,
  start: number,
  end: number,
  patch: TextStylePatch,
) => TextStyles | null;
export const getToggleState: (
  s,
  text,
  start,
  end,
  key: "bold" | "italic" | "underline" | "strikethrough",
) => StyleToggleState;
export const getValueState: <
  K extends "color" | "highlight" | "fontScale" | "link",
>(
  s,
  text,
  start,
  end,
  key: K,
) => StyleValueState<TextRunStyle[K]>;
export const sliceTextStyles: (
  s,
  start: number,
  end: number,
) => TextStyles | null; // rebased to 0
export const concatTextStyles: (a, aLength: number, b) => TextStyles | null;
export const getMaxFontScale: (s) => number; // 1 when unstyled
export const textStylesUpdate: (s: TextStyles | null) => {
  textStyles: TextStyles | null;
}; // [] -> null
```

`packages/element/src/richText/textEdit.ts`:

```ts
export const diffText: (
  prev: string,
  next: string,
  caret?: number,
) => TextEdit | null;
export const applyEditToText: (text: string, e: TextEdit) => string;
export const mapOffsetThroughEdit: (
  offset: number,
  e: TextEdit,
  bias: "before" | "after",
) => number;
```

`packages/element/src/richText/graphemes.ts`:

```ts
export const getGraphemeBoundaries: (text: string) => readonly number[]; // Intl.Segmenter, else code points; memo last string
export const snapToGrapheme: (
  text: string,
  offset: number,
  dir: "forward" | "backward",
) => number;
```

### Algorithms

**normalizeTextStyles: a boundary sweep.**

1. Sanitize. Keep only objects with finite `start` and `end`, `Math.trunc` them, clamp them to `[0, len]`, and drop `start >= end`.
2. Type-check the known keys. Booleans must be `=== true`. Colors must be non-empty strings of 64 characters or fewer. `fontScale` must be finite; clamp it to `[0.25, 4]`, round it to 1e-3, and drop it if it is 1. `link` must be a string that survives `normalizeLink` (common/url.ts:5). Unknown keys are kept.
3. Collect the boundaries `{0, len, every start and end}`. Snap each one forward to a grapheme boundary, then sort and dedupe.
4. For each elementary segment `[b_i, b_i+1)`, the style is `Object.assign({}, ...covering ranges in array order)`. Later ranges win per key.
5. Drop segments with no style. Merge contiguous segments with shallow-equal styles.
6. If the result deep-equals `prev`, return `prev` (same reference). Return `null` if empty.

The cost is O(boundaries × ranges), which is fine for the sizes involved.

**applyTextEdit (shift, clip and split).** Let `d = insert.length - (end - start)`. For each range r:

- If `r.end <= start`, keep it.
- If `r.start >= end`, shift it by `d`. (When `start === end === r.start`, the range is shifted, so text inserted at a range's start does not join it unless `insertStyle` says so.)
- Otherwise, emit the piece before the edit, `[r.start, start)` if non-empty, and the piece after it, `[end + d, r.end + d)` if `r.end > end`. A range straddling a caret insert splits here.

Then add `{start, start + insert.length, ...insertStyle}` if the insert is non-empty and `insertStyle` is non-empty. Finally run `normalizeTextStyles(…, nextText, prev)`, which merges the split pieces back when the inserted style matches.

**getInsertStyle (inheritance, as in Google Docs and Word):**

- On a replacement (`end > start`), use the style of the first replaced character.
- Otherwise, if `start > 0` and `prev[start-1] !== "\n"`, use the style of the character before.
- Otherwise, if `prev[start]` exists, use the style of the character after.
- Otherwise use `{}`.
- Remove `link` unless `getStyleAt(start)` has the same link. Links are non-inclusive at their end.

The session's `typingStyle`, when set, overrides all of this.

**diffText (prefix and suffix diff, with the caret breaking ties):**

```
if prev === next → null
minLen = min(prev.length, next.length)
s = commonSuffix(prev, next) capped at minLen
if caret given: s = min(s, next.length - clamp(caret, 0, next.length))
p = min(commonPrefix(prev, next), minLen - s)
if p > 0 && isHighSurrogate(next[p-1]) → p--      // never split a pair
return { start: p, end: prev.length - s, insert: next.slice(p, next.length - s) }
```

Example: `"aa"` → `"aaa"` with the caret at 1 gives `{0,0,"a"}`. With the caret at 3 it gives `{2,2,"a"}`. With a wrong hint the edit is still valid; only the attribution of which style goes where can differ.

**getToggleState** looks at the characters in `[start, end)`, ignoring `"\n"`. All of them having the key gives "on", none gives "off", and anything else gives "mixed". A collapsed or all-`"\n"` range uses `getInsertStyle(s, text, {start, end: start, insert: ""})`.

---

## 5. Layout engine: packages/element/src/richText/layout.ts

### 5.1 Font strings: packages/common/src/utils.ts

```ts
export const getRunFontString = ({
  fontSize,
  fontFamily,
  bold,
  italic,
}: {
  fontSize: number;
  fontFamily: FontFamily;
  bold?: boolean;
  italic?: boolean;
}): FontString =>
  `${italic ? "italic " : ""}${
    bold ? "bold " : ""
  }${fontSize}px ${getFontFamilyString({ fontFamily })}` as FontString;
```

With no flags its output is byte-equal to `getFontString`, which is left unchanged. A styled font string never reaches `measureText`: the engine always passes sizes explicitly.

### 5.2 Measurer seam: packages/element/src/textWrapping.ts

```ts
export type LineMeasurer = {
  /** width of `text`, which equals source.slice(start, start + text.length) */
  width(text: string, start: number): number;
  /** width of one code point at source offset `start` (fast path) */
  char(ch: string, start: number): number;
};
const mw = (
  m: LineMeasurer | undefined,
  t: string,
  start: number,
  font: FontString,
  env?: RenderEnvironment,
) => (m ? m.width(t, start) : getLineWidth(t, font, env));
const mc = (
  m: LineMeasurer | undefined,
  c: string,
  start: number,
  font: FontString,
  env?: RenderEnvironment,
) => (m ? m.char(c, start) : charWidth.calculate(c, font, env));
```

- `getWrappedTextLines(text, font, maxWidth, env?, measurer?: LineMeasurer)` adds an optional trailing parameter. `wrapLine`, `wrapWord` and `trimLine` take it too.
- Each of the 10 measurement sites becomes `mw`/`mc` with its start offset:
  - 465: `offset`
  - 517 and 518: `tokenStart`, and `currentLine ? currentLineStart : tokenStart`
  - 530: the same
  - 562: `trailingLine.start`
  - 630: `charStart`
  - 636: `currentLineStart`
  - 690 and 707: `start`
  - 710: `start + trimmedLine.length`
- When `measurer` is undefined, the literal old call runs. `wrapText` is unchanged.
- Export `getHardLineBreaks` (it is private today) for the `maxWidth === null` case.

### 5.3 Styled measurer

```ts
export const createStyledMeasurer = (source: string, styles: TextStyles,
  base: { fontSize: number; fontFamily: FontFamily }, env?: RenderEnvironment): LineMeasurer
```

It precomputes **metric segments**: maximal source spans that share the same `getRunFontString({fontSize: base.fontSize * (fontScale ?? 1), fontFamily, bold, italic})`.

- `width(t, start)` sums `getLineWidth(source.slice(a, b), segFont, env)` over the segments that intersect `[start, start + t.length)`. In dev it asserts `t === source.slice(...)`.
- `char(c, start)` is `charWidth.calculate(c, fontAt(start), env)`. The cache is keyed by FontString, so each variant caches separately.

Paint keys never split a segment. A color-only text therefore measures exactly like an unstyled one, and so does the DOM, which shapes across spans that differ only in color.

### 5.4 Breaking lines (the write path)

```ts
export const breakRichTextLines = (
  source: string,
  styles: TextStyles,
  base,
  maxWidth: number | null,
  env?,
) =>
  maxWidth === null
    ? getHardLineBreaks(source)
    : getWrappedTextLines(
        source,
        getFontString(base),
        maxWidth,
        env,
        createStyledMeasurer(source, styles, base, env),
      );
```

Because of I4 the source is NFC, so `parseTokens`' normalize is a no-op and every line text is an exact source slice.

### 5.5 Aligning stored `text` back to `originalText` (the render path)

Renderers only see `element.text`. They have no container and no elements map, so they cannot re-wrap.

```ts
export type AlignedLine = { start: number; end: number; hangEnd: number; hardBreak: boolean };
export const alignWrappedText = (source: string, wrapped: string): AlignedLine[] | null
```

```
c = 0; out = []
for each (L, i) of wrapped.split("\n"):
  if !source.startsWith(L, c) → return null
  start = c; end = c + L.length; c = end
  while c < source.length && source[c] !== "\n" && /\s/.test(source[c]) → c++   // dropped by trimLineEndAtSoftBreak / trimLine
  hangEnd = c
  hardBreak = source[c] === "\n"; if hardBreak → c++
  out.push({start, end, hangEnd, hardBreak})
  if i is last: return c >= source.length || /^\s*$/.test(source.slice(c)) ? out : null
```

This is sound because a soft-continuation line never starts with whitespace (verified, §1). An indented hard line keeps its leading spaces, because whitespace is skipped only before the `"\n"` is consumed. On `null` (stale text or non-NFC) the caller renders plain and logs a dev warning.

### 5.6 Positioning: runs, line heights, baselines

```ts
export type RichTextRun = { start: number; end: number; text: string; style: TextRunStyle;
  font: FontString; fontSize: number; x: number; width: number; hang: boolean };
export type RichTextLine = AlignedLine & { top: number; height: number; baseline: number;
  fontSize: number; width: number; runs: RichTextRun[] };
export type RichTextLayout = { lines: RichTextLine[]; width: number; height: number;
  maxFontSize: number; hasItalic: boolean };

export const positionRichTextLines = (source: string, lines: AlignedLine[], styles: TextStyles | null,
  base: { fontSize: number; fontFamily: FontFamily; lineHeight: ExcalidrawTextElement["lineHeight"] },
  env?: RenderEnvironment): RichTextLayout;
export const getLineX = (line: RichTextLine, textAlign: TextAlign, boxWidth: number) =>
  textAlign === "center" ? (boxWidth - line.width) / 2 : textAlign === "right" ? boxWidth - line.width : 0;
```

**Splitting runs per wrapped line.** `sliceRuns(styles, line.start, line.hangEnd)` cuts the styles at the line bounds. Unstyled gaps become `{}` runs. Runs past `line.end` are marked `hang` (whitespace dropped at the wrap: measured, never drawn or decorated). Consecutive runs with the same font form a metric segment.

**Widths.**

- A segment's width is `getLineWidth(segText, font)`.
- A paint run at offset k..k2 inside a segment has `x = segX + getLineWidth(segText.slice(0,k), font)` and `width = prefix(k2) − prefix(k)`. That keeps kerning across color boundaries.
- `line.width` is the sum of the non-hang segment widths.
- An empty line has width `getLineWidth(" ", lineFont)`, matching `measureText`'s `x || " "` (textMeasurements.ts:27).

**Baseline math for mixed sizes (the CSS inline model).** Take a family with ascender `a` and descender `d` (negative) in em, and a unitless line height `L`. A run of size `s` has an inline box of height `s·L`, centred on its content area. Then:

- the extent above the baseline is `s·a + (s·L − s·(a−d))/2 = s·(L + a + d)/2`;
- the extent below it is `s·(L − a − d)/2`.

Both are linear in `s`, so **the largest run on a line sets the whole line box.**

- `S = max(element.fontSize, max run fontSize over [start, hangEnd))`. For an empty line, also count the style of its terminating `"\n"`. `element.fontSize` is the CSS "strut": smaller runs never shrink a line.
- `height = S · lineHeight`, the same as `getLineHeightInPx(S, lineHeight)`.
- `baseline = top + getVerticalOffset(fontFamily, S, height)` (font-metadata.ts:197). That expression expands to exactly `S·(L + a + d)/2`.

**Bit-identity guard.** If every line has `S === element.fontSize`, then `top = index * baseLineHeightPx` and `height = lineCount * baseLineHeightPx`. Multiplication, not a running sum, makes the heights bit-identical to `getTextHeight`. Otherwise tops are accumulated. `width = max(line.width)`.

### 5.7 Drop-in helpers (the only things existing call sites see)

```ts
/** unstyled: exactly wrapText(source, getFontString(el), maxWidth, env) */
export const wrapTextElement = (el: ExcalidrawTextElement, source: string,
  textStyles: TextStyles | null | undefined, maxWidth: number, env?: RenderEnvironment): string;
/** unstyled: exactly measureText(text, getFontString(el), el.lineHeight, env) */
export const measureTextElement = (el: ExcalidrawTextElement, text: string, source: string,
  textStyles: TextStyles | null | undefined, env?: RenderEnvironment): { width: number; height: number };
/** cached, for renderers / editor / hit-testing; null unless hasRenderableTextStyles and aligned */
export const getTextElementLayout = (el: ExcalidrawTextElement, env?: RenderEnvironment): RichTextLayout | null;
/** like getTextElementLayout but also for unstyled LTR text (Tier 4 editor) */
export const computeTextElementLayout = (el: ExcalidrawTextElement, env?: RenderEnvironment): RichTextLayout | null;
```

"Styled" means `hasTextStyles(styles) && !hasRTLChars(source) && isNFC(source)`. The styled branch of `measureTextElement` aligns, then positions. If alignment fails it falls back to `measureText`.

The cache is a `WeakMap<ExcalidrawTextElement, { deps: unknown[]; layout }>`. The deps are `[text, originalText, textStyles ref, fontSize, fontFamily, lineHeight, env, textMetricsEpoch]`, compared on every call because `scene.mutateElement` mutates in place. `textMetricsEpoch` is a counter in textMeasurements.ts, bumped by `setCustomTextMetricsProvider` and `Fonts.onLoaded`.

### 5.8 Call sites switched to the helpers

Only the argument plumbing changes; the control flow is untouched.

| File | Change |
| --- | --- |
| newElement.ts `refreshTextDimensions` (541) | New trailing param `textStyles: TextStyles \| null \| undefined = textElement.textStyles`. Its two `wrapText` calls and one `measureText` call become the helpers, with `source = text`. |
| newElement.ts `getAdjustedDimensions` (398) | New optional trailing `nextSource?`, `nextStyles?`. The next-text measure uses them. The previous-text measure (~430) uses `(el.text, el.originalText, el.textStyles)`. |
| newElement.ts `newTextElement` (338) | Gets `opts.textStyles?`. Normalize against the final originalText, measure with the helper, and add the key only via `...(s ? { textStyles: s } : {})`. |
| textElement.ts `redrawTextBoundingBox` (101/109) and `handleBindTextResize` (205/212) | Use the helpers with `el.originalText, el.textStyles`. |
| stickyNote.ts `fit()` (711-719) and the blank measure (~726) | Use the helpers with `{...textElement, fontSize}`. `StickyNoteLayoutOpts` gets `textStyles?`. Add `"textStyles"` to `STICKY_NOTE_LAYOUT_INPUTS.text` (881). |
| resizeElements.ts:389-399 and actionTextAutoResize.ts:76-77 | Use the helpers. |
| restore.ts refreshDimensions (1091) | Pass `hasTextStyles(el.textStyles) ? el.originalText : undefined` as `text`. |
| SearchMenu.tsx `getMatchedLines` | Styled text takes its match boxes from `getTextElementLayout` (see §19); unstyled and RTL text keep the single-font measure. |

These callers are left single-font and documented, because they only run on new or unstyled text or are approximations: App.clipboard.ts:501, embeddable.ts:465, and the textWysiwyg container paste pre-width (902-911, which already uses the wrong font today). ConvertElementTypePopup.tsx `adjustBoundTextSize` uses the helpers too (see §19): it runs on an existing, possibly styled label whenever its container's type is converted.

---

## 6. Canvas rendering: packages/element/src/renderElement.ts

In the text branch (661-715), inside `withSavedContext`:

```ts
const layout = getTextElementLayout(element, renderConfig.renderEnvironment);
if (layout) {
  drawRichTextOnCanvas(
    context,
    element,
    layout,
    renderConfig.theme === THEME.DARK,
  );
} else {
  /* existing block, byte-for-byte */
}
```

The RTL attach/detach code sits outside and stays as is. RTL text never takes the rich branch (I2).

`drawRichTextOnCanvas` lives in `richText/draw.ts`. It sets `textAlign = "left"`, `textBaseline = "alphabetic"` and `textRendering = TEXT_RENDERING`. Then for each line, with `lx = getLineX(line, element.textAlign, element.width)`:

1. **Highlights.** For each non-hang run with a highlight, `fillRect(lx + x, baseline − asc·fs, w, (asc + |desc|)·fs)`. This is the CSS content area, the same thing a span background paints. Adjacent runs with the same color and size are merged so there are no seams.
2. **Glyphs.** `context.font = run.font`, `fillStyle = applyDarkModeFilter(run.style.color ?? element.strokeColor, dark)`, then `fillText(run.text, lx + run.x, line.baseline)`.
3. **Decorations.** The constants live in `richText/decorations.ts` and are shared with SVG: thickness `t = max(1, fs/16)`, underline at `baseline + 0.12·fs`, strikethrough at `baseline − 0.28·fs`. Each is a `fillRect` in the run's ink color. Adjacent runs with the same color and size are merged.

Other canvas changes:

- **Padding** (`getCanvasPadding`, 107-112). For styled text: `layout.maxFontSize/2 + (layout.hasItalic ? 0.25·layout.maxFontSize : 0)`. Unstyled text keeps `fontSize/2`.
- **Cache** (mutateElement.ts:136-142). Add `|| typeof (updates as any).textStyles !== "undefined"` so an in-place style-only mutation clears the bitmap.
- **Fonts.onLoaded** (Fonts.ts:475). Add `charWidth.clearCacheForFamily(getFontFamilyString(element))`, which drops every FontString ending in `px <family>`, then `bumpTextMetricsEpoch()`.
- **Dev check.** In dev and test, call `console.error` if `|layout.height − element.height| > 0.5` for autoResize text, or if `layout` was built from a `text` that doesn't align. It does not throw, to avoid false failures from arithmetic resize rounding.

Export (`isExporting`, drawElement case text ~1181) calls the same function, so canvas export comes free.

## 7. SVG export: packages/excalidraw/renderer/staticSvgScene.ts (782-850)

`const layout = getTextElementLayout(element, renderConfig.renderEnvironment)`. When it is null, the existing loop runs unchanged, so the export snapshots don't churn. Otherwise call `appendRichTextToSvg(node, element, layout, renderConfig)`, a new function in `renderer/richTextSvg.ts`, inside the same `<g>`. Per line it emits:

1. Highlight `<rect>`s with the same geometry as the canvas.
2. `<text x=lx y=baseline font-family=getFontFamilyString(el) font-size="{el.fontSize}px" fill=base text-anchor="start" style="white-space: pre;" direction="ltr" dominant-baseline="alphabetic">`.
3. Inside the `<text>`, one `<tspan x="{lx + run.x}">` per non-hang run. A tspan gets only the attributes that differ from the base: `font-weight="bold"`, `font-style="italic"`, `font-size`, `fill`. The explicit x pins each run to our measurement, so the rects stay aligned even if the viewer's metrics differ.
4. Underline and strike `<rect>`s after the text. `text-decoration` is not used, because its position would come from viewer metrics.

Font inlining is unchanged: same families, same characters, and bold and italic are synthesized by the viewer, because the built-ins are single regular faces (ExcalidrawFontFace.ts:27). SVG export now measures text, so a server `TextMetricsProvider` receives `"italic bold 20px …"`. Document that on `TextMetricsProvider` (textMeasurements.ts:141).

---

## 8. Persistence and other writers

**restore.ts, text case (589-639).**

- Pass `textStyles: restoreTextStyles((element as any).textStyles, element.originalText || text)` in `extra`. The generic forces the key.
- Right after the call, if the value is undefined, `delete (element as Mutable<…>).textStyles`. Without this, restore.test.ts.snap gains an own undefined key.
- `restoreTextStyles` returns undefined for a non-array, otherwise `normalizeTextStyles` (sanitizes and clamps, keeps unknown keys, returns undefined if empty).
- In the `deleteInvisibleElements` branch (635), set `textStyles: null` if the key was present.

**Other paths:**

- Serialization (json.ts:52), clipboard element JSON (clipboard.ts:143), duplicate (duplicate.ts:627 deep copy), collab and history all carry the field with no change. Collab is whole-element last-writer-wins: a concurrent style edit and text edit on one element loses one side.
- listMarker.ts `setText` (207): `edit = diffText(prev, next)`, then `applyTextEdit` with `getInsertStyle`. Pass the result in the same `scene.mutateElement` call, and into `refreshTextDimensions` as the new last argument.
- App.clipboard.ts: plain or shift paste creates unstyled text, which is correct. When splitting an existing styled element per line (`layoutTextLines`, 710-760), use `sliceTextStyles` by originalText offsets.
- transform.ts skeleton (754-773): pass `skeleton.textStyles` to `newTextElement`. If `normalizeText` changed the text (tabs), remap through `diffText`.
- actionStyles.ts paste-styles: when it sets `strokeColor` on a styled text, strip range colors (I8).
- `FONT_PREVIEW_TEXT_KEYS` (actionProperties.tsx:1186): add `"textStyles"` so a family hover preview restores it.

---

## 9. Editing, Tiers 1-3 (textarea stays)

### 9.1 The session: packages/excalidraw/wysiwyg/richTextSession.ts

```ts
export type TextEditorStyleState = {
  elementId: string;
  bold: StyleToggleState;
  italic: StyleToggleState;
  underline: StyleToggleState;
  strikethrough: StyleToggleState;
  color: StyleValueState<string>;
  highlight: StyleValueState<string>;
  fontScale: StyleValueState<number>;
  rtl: boolean;
};

export class RichTextSession {
  constructor(opts: {
    elementId: string;
    text: string;
    textStyles: TextStyles | null | undefined;
    commit: (text: string, textStyles: TextStyles | null | undefined) => void; // -> onChange
    publish: (s: TextEditorStyleState) => void;
  }); // -> jotai atom
  text: string;
  textStyles: TextStyles | null;
  selection: EditorSelection;
  typingStyle: TextRunStyle | null;
  styled: boolean; // styled = had ranges or typingStyle this session
  /** textarea/oninput: returns the value to write back when NFC/normalizeText changed it */
  syncFromValue(
    value: string,
    caret: number,
    isComposing: boolean,
  ): { value: string; caret: number } | null;
  applyEdit(edit: TextEdit, insertStyle?: TextRunStyle): void; // programmatic edits (indent, paste)
  applyStylePatch(patch: TextStylePatch): void; // range -> setRangeStyle; collapsed -> typingStyle
  setSelection(sel: EditorSelection): void; // clears typingStyle unless at lastEditCaret
  adoptFromScene(el: ExcalidrawTextElement): void; // followsScene / action adoption
  getStyleState(): TextEditorStyleState;
}
```

**commit contract.** `textStyles` is `undefined` when the session never had styles. That is the unstyled path: the key is never written.

**`syncFromValue`:**

1. `v = normalizeText(value)`. If `styled && !isComposing`, also `v = v.normalize("NFC")`.
2. `edit = diffText(this.text, v, caret)`.
3. `this.textStyles = applyTextEdit(…, this.typingStyle ?? getInsertStyle(…))`.
4. `this.text = v`, then commit.

NFC folds into the same diff, so no offset map is needed. A combining mark typed after a base character just shows up as a one-character replacement.

### 9.2 Wiring in textWysiwyg.tsx

- New optional parameter `onSession?: (s: RichTextSession | null) => void`. `AppText` stores the session as `app.text.textEditorSession`, next to `textWysiwygSubmitHandler` (App.text.ts:115), and sets it to null in cleanup. `textWysiwyg` keeps returning `SubmitHandler`, so the callers at App.text.ts:122, App.tsx:3378 and App.selection.ts:653 are untouched.
- Signature changes:
  - `onChange?: (nextOriginalText: string, nextTextStyles?: TextStyles | null) => void` (322)
  - `onSubmit` data gains `nextTextStyles?` (323)
  - App.text.ts `updateElement(nextOriginalText, isDeleted, nextTextStyles?)` (229). It passes `textStyles` into the `getStickyNoteLayout` opts and as the new trailing argument of `refreshTextDimensions`, and spreads `...(nextTextStyles !== undefined ? textStylesUpdate(nextTextStyles) : {})` into `newElementWith`.
- `oninput` (930): replace the `normalizeText` block with `const fix = session.syncFromValue(editable.value, editable.selectionEnd, (e as InputEvent).isComposing)`. If `fix` is set, write the value and caret back, as today. `session.commit` calls `onChange`.
- Indent and outdent (1030-1120): compute the per-line `TextEdit`s in **descending offset order** and call `session.applyEdit` for each before the synthetic `input` at 1023. The diff then sees `prev === next`.
- Excalidraw-element paste (860-870): insert the source elements' `originalText`, not `getTextFromElements`' wrapped `text`. The diff handles it.
- `scene.onUpdate` (1419): while `followsScene`, call `session.adoptFromScene(latest)`, which takes both the text and the styles.
- Selection tracking: listen to `select`, `keyup`, `pointerup`, and `selectionchange` on both the element and the owner document. Then `session.setSelection({ editable.selectionStart, selectionEnd, selectionDirection })` and publish, rAF-throttled.
- Caret geometry for styled text: `getCaretViewportBounds` (695) and `getCaretIndexFromInitialSceneCoords` (633) early-return to the pure hit-test (§12.6) when `getTextElementLayout(latest)` is non-null. They are exact for bold and italic, and approximate in the textarea, which can't display them.

**Tier 1-3 limitation.** The textarea cannot show styles, and the edited element is hidden from the static canvas (Renderer.ts:259-267). Styles appear on submit. Tier 4 fixes this.

### 9.3 History

Style actions applied **while editing** go through the session, which writes via `onChange` → `updateElement` with no capture, and the action's `perform` returns `false`. Submit's `store.scheduleCapture()` (App.text.ts:393) then records the text and styles as **one** undo step.

Outside editing, actions return `CaptureUpdateAction.IMMEDIATELY`.

In textarea mode, native Cmd+Z undoes text, not styles. The diff remap keeps the offsets valid. Tier 4 adds a real editor undo stack.

---

## 10. Actions and UI

**Shared helper**, in the new file `packages/excalidraw/actions/textStyles.ts`:

```ts
export const applyTextStyleAction = (elements: readonly ExcalidrawElement[], appState: AppState,
  app: AppClassProperties, makePatch: (state: TextEditorStyleState | null, targets: ExcalidrawTextElement[]) => TextStylePatch
): ActionResult
```

- **Editing.** `session.applyStylePatch(makePatch(session.getStyleState(), [latest]))`, then `return false`. It never reads the stale `appState.editingTextElement`.
- **Not editing.** Use `changeProperty(elements, appState, cb, /*includeBoundText*/ true)` (actionProperties.tsx:198) and set the patch over `[0, originalText.length)` of every selected text and label whose originalText has no RTL characters. If the text isn't NFC, normalize it first (an edit through `diffText`).
- Then `newElementWith(el, textStylesUpdate(next))`. If the patch touches a metric key (bold, italic, fontScale), follow `changeFontSize`'s pattern: `redrawTextBoundingBox(newEl, container, app.scene, app.renderEnvironment)`, then `offsetElementAfterFontResize` for free autoResize text, then `updateBoundElements`.
- Return `{ elements, appState: { ...appState }, captureUpdate: IMMEDIATELY }`. The spread keeps `editingTextElement` re-pointed (App.tsx:3200).

**Actions.** New file `actions/actionTextStyles.tsx`, re-exported from `actions/index.ts`. The names go into `ActionName` (types.ts:47-147).

- `toggleTextBold`, `toggleTextItalic`, `toggleTextUnderline`, `toggleTextStrikethrough`. The patch is `{[k]: state === "on" ? null : true}`, so mixed or off turns it on.
- Tier 2: `changeTextHighlight`, with payload `Partial<AppState> & {color?: string | null}`. `color === undefined` means an appState-only update with EVENTUALLY, copying `actionChangeStrokeColor` (370).
- Range text color is an early branch in `actionChangeStrokeColor.perform`. Editing with a non-collapsed selection and `color !== undefined` → patch `{color}`. Everything else keeps today's behaviour, plus stripping range colors (I8).
- Tier 3: an early branch in `changeFontSize` (299). See §11.

**Tri-state.** The new `actions/textStyleState.ts` exports `getTextStyleToolbarState(app): TextEditorStyleState | null`. While editing it reads the atom. Otherwise it reduces over the selected texts and labels. It does **not** use `getFormValue`, which swallows `false` and reads a stale element.

**Re-render.** `textEditorStyleStateAtom = atom<TextEditorStyleState | null>(null)` in `editor-jotai.ts`, written with `editorJotaiStore.set`. Panels read it with `useAtomValue` and check that `state.elementId === app.state.editingTextElement?.id`. LayerUI's memo (LayerUI.tsx:760) would otherwise never re-render on caret moves.

**Panel.**

- A new `components/TextStyleToggles.tsx`: four buttons with `aria-pressed="true" | "false" | "mixed"` and an `.is-mixed` class. `RadioSelection` has no mixed state.
- Render it through the PanelComponent of `toggleTextBold` (`renderAction("toggleTextBold")`) inside `predicates.text` in `SelectedShapeActions` (Actions.tsx:190-196), `CombinedTextProperties` (487-490) and `MobileShapeActions` (~840).
- Wrap the callbacks in `withCaretPositionPreservation`.
- Disable the toggles when `state.rtl` is set, with the tooltip `labels.textStyleRtlUnsupported`.
- It stays inside `.properties-content` and the shape-actions menu, so blur protection (textWysiwyg.tsx:1262-1278, 1373-1392) already applies.

**Highlight picker (Tier 2).** Add `"textHighlight"` to:

- `ColorPickerType` (colorPickerUtils.ts:104)
- `AppState['openPopup']` (types.ts:493)
- `isColorPickerPopup` (ColorPicker.tsx:259)

Use fixed `topPicks` with no `customizableTopPicks`, so `colorTopPicks` and the appState snapshots don't change. Add a `mixed` prop to ColorPicker that draws a "mixed" swatch, because `null` currently draws the transparent slash.

**Shortcuts.**

- In the editor (`editable.onkeydown`, 948, next to the font-size branches at 985-988): `else if (actionToggleTextBold.keyTest(event)) { event.preventDefault(); app.actionManager.executeAction(actionToggleTextBold, "keyboard"); }`. Do the same for I and U, and for Cmd+Shift+X (strikethrough, editor only). `preventDefault` is mandatory: contentEditable has native bold, and browsers bind Ctrl+B/I/U.
- `keyTest` is `event[KEYS.CTRL_OR_CMD] && !event.shiftKey && !event.altKey && matchKey(event, KEYS.B) && hasStylableTextTarget(appState, elements)`.
- Add `U: "u"` to `KEYS` and B/I/U to `KeyCodeMap` (common/keys.ts:31).
- On the canvas, the keyTests require a selected text or label. There is no canvas strikethrough shortcut, because `actionCut` (actionClipboard.tsx:127) ignores Shift and `manager.tsx:116` cancels when two actions match.
- Guard the eyedropper (App.tsx:5613) with `!event[KEYS.CTRL_OR_CMD]`.
- Docs: `actions/shortcuts.ts`, plus `<Shortcut>` rows in HelpDialog.tsx (~516).

**i18n** (`locales/en.json` labels): `textBold`, `textItalic`, `textUnderline`, `textStrikethrough`, `textHighlight`, `mixedValue`, `textStyleRtlUnsupported`. Never reuse `labels.bold` (the stroke width) or `labels.textColor` (sticky ink).

**Icons:** tabler-style bold, italic, underline, strikethrough and highlight icons in `icons.tsx` via `createIcon(<g strokeWidth="1.25">…</g>, modifiedTablerIconProps)`.

---

## 11. Tier 3: per-range font size

- **Storage** is a relative `fontScale`, so corner resize (resizeElements.ts:299, ~352, ~1536), the sticky auto-fit (stickyNote.ts:711), the element-level size picker and history all scale ranges for free. The effective size is `element.fontSize × fontScale`. The UI shows `(getBaseFontSize(el) ?? el.fontSize) × fontScale`, so a sticky label's ranges are picked against the user's ceiling.
- **Setting a size.** In `changeFontSize` (actionProperties.tsx:299), editing with a non-collapsed selection → `session.applyStylePatch({ fontScale: clamp(picked / base, 0.25, 4) })`, with null when the result is 1. The increase/decrease shortcuts step the range's effective size to the next or previous preset. A collapsed caret, or not editing, keeps today's behaviour.
- **Display.** `getValueState(fontScale)`. Mixed shows no active preset, which is `RadioSelection`'s null behaviour.
- **Layout** is already in §5.6. Containers grow through `metrics.height` (`computeContainerDimensionForBoundText`). The sticky fit stays monotonic in `element.fontSize`.
- **Deliberately left single-size, with a comment:**

  - the arrow-label minimum in `getBoundTextMaxWidth` (textElement.ts:561)
  - `getStickyNoteMinSize` (stickyNote.ts:505)
  - `getApproxMinLineHeight`
  - `detectLineHeight` (it only runs when `lineHeight` is missing, never for our data)

  These are lower bounds; larger runs only grow the box.

- **Textarea fallback.** It can't show varying line heights. Tier 3 is fully usable with Tier 4.

---

## 12. Tier 4: our own contentEditable (textarea behind a mode)

### 12.1 Surface adapter (step A: refactor, no behaviour change)

`wysiwyg/surfaces/types.ts`:

```ts
export interface TextEditorSurface {
  readonly kind: "textarea" | "rich";
  readonly el: HTMLElement;                         // focus root, class excalidraw-wysiwyg, data-type=wysiwyg
  getValue(): string;
  setValue(text: string, sel?: EditorSelection): void;
  getSelection(): EditorSelection;
  setSelection(start: number, end: number, dir?: EditorSelection["direction"]): void;
  selectAll(): void;
  focus(opts?: FocusOptions): void;                 // rich: also restores the saved selection
  contains(node: Node | null): boolean;
  getContentHeight(): number;                       // textarea: scrollHeight; rich: layout.height
  applyBaseStyle(style: Partial<CSSStyleDeclaration>): void;
  render(el: ExcalidrawTextElement, layout: RichTextLayout | null): void; // textarea: no-op
  destroy(): void;
}
export const registerSurface / getTextEditorSurface: (el: Element | null) => TextEditorSurface | null; // WeakMap
```

`TextareaSurface` wraps today's textarea. These consumers move to it:

- textWysiwyg.tsx:1315: `instanceof HTMLTextAreaElement` becomes `!!getTextEditorSurface(target.closest(".excalidraw-wysiwyg"))`
- textWysiwyg.tsx:1329: `target === editable` becomes `surface.contains(target)`
- App.wheel.ts:31: add `closest(".excalidraw-wysiwyg")`
- hooks/useTextEditorFocus.ts:10-45 and 96-110, ColorPicker.tsx:187, and FontPickerList.tsx:530, which also switches to `ownerDocument`
- styles.scss:146: `> textarea` becomes `> .excalidraw-wysiwyg`

The test helpers stay textarea-based.

**Mode.** `wysiwyg/textEditorMode.ts` exports `getTextEditorMode(): "textarea" | "rich"` and `setTextEditorMode()`, also exported from the package.

- `setupTests.ts` sets `"textarea"`, so all 178 `getTextEditor` and 125 `updateTextEditor` call sites stay green.
- The rich test files set `"rich"`.
- The excalidraw-app default flips to `"rich"` only after the parity checklist in §15 passes. `?textEditor=textarea` forces the fallback.
- Capability check: if `!("onbeforeinput" in div)`, use the textarea.
- Auto-fallback: more than 3 reconcile repairs, or a thrown handler, in a session switches the _next_ session to the textarea. The model is always committed, so nothing is lost.

### 12.2 DOM: a pure projection of the scene element's layout

The editor builds its DOM from `computeTextElementLayout(latest)`, the same engine the canvas uses. Unstyled text gets one run per line.

```html
<div
  class="excalidraw-wysiwyg excalidraw-wysiwyg--rich"
  contenteditable="true"
  data-type="wysiwyg"
  role="textbox"
  aria-multiline="true"
  spellcheck="true"
  style="font:<getFontString(el)>; color; white-space:pre; width:Wpx; height:Hpx; transform…"
>
  <div
    class="rt-line"
    data-start="0"
    data-end="6"
    data-hang-end="7"
    data-hard="0"
    style="height:Hpx; line-height:Hpx; font-size:Spx; padding-left:<getLineX>px; text-align:left"
  >
    <span data-start="0" style="line-height:<el.lineHeight>; font-weight:bold"
      >Hello
    </span>
    <span data-start="6" class="rt-hang" style="line-height:<el.lineHeight>">
    </span>
  </div>
  <div
    class="rt-line"
    data-start="8"
    data-end="8"
    data-hang-end="8"
    data-hard="1"
    style="…"
  >
    <br data-rt-sentinel />
  </div>
</div>
```

- The line div is the strut: font-size is `S`, and line-height is `H` px. The browser centres the content area in it, which is the same as `getVerticalOffset(family, S, H)`.
- Spans use the unitless `lineHeight`, so their boxes, being linear in size, fit inside the strut. The baseline therefore equals the canvas baseline.
- `padding-left` reproduces the canvas alignment. `white-space: pre` means the browser never wraps.
- Hard `"\n"` characters are not in the DOM; `data-hard` implies them.
- Whitespace dropped at a soft break lives in a normal-size `.rt-hang` span. The caret can sit after it, as in a textarea. It gets no highlight or decoration.
- Spans carry `font-weight`, `font-style`, `font-size: el.fontSize × scale px`, `color`, `background-color` (which paints the content area, like the canvas highlight rect), `text-decoration-line`, `text-decoration-thickness: max(1px, .0625em)` and `text-underline-offset: .12em`.
- RTL text (`hasRTLChars`) renders one plain span per line with `unicode-bidi: plaintext`, and the toolbar is disabled.
- `updateWysiwygStyle` keeps placement exactly as it is (`getEditorPlacement`, transform, coordinates, container growth, x/y write-back). For the rich surface it sets the root height to `element.height`, with no ×1.05.

### 12.3 Rendering loop

`beforeinput` → `session.applyEdit` → `commit` → `onChange` → `updateElement`. That function writes the new `text`, width and height through the styled helpers, and `replaceAllElements` fires `scene.onUpdate`. The handler then runs `updateWysiwygStyle()` and `surface.render(latest, computeTextElementLayout(latest))`, and restores the DOM selection from `session.selection`.

Rendering is keyed per line: a line div is replaced only when its signature (`start|end|hangEnd|hard|S|H|x|runs`) changes. After rendering, `observer.takeRecords()` discards our own mutations. Nothing is rendered while composing.

### 12.4 DOM ↔ offset mapping: surfaces/domOffsets.ts

```ts
export const domToOffset = (root: HTMLElement, node: Node, nodeOffset: number): number;
export const offsetToDom = (root: HTMLElement, offset: number, affinity: "upstream" | "downstream"): { node: Node; offset: number };
export const readDomText = (root: HTMLElement): string;
```

- **domToOffset.** For a Text node inside a `span[data-start]`, the offset is `+span.dataset.start + nodeOffset`. For an element container, sum the text lengths of the children before `nodeOffset`, starting from `line.dataset.start`. The sentinel `<br>` counts as 0. A position on the root at child i is the start of line i, or `text.length` at the end. Unknown nodes clamp to the nearest `.rt-line`.
- **offsetToDom.** Find the line with `start <= o <= hangEnd`. At a soft-break boundary (`o === line.hangEnd === next.start`), downstream means the next line's start and upstream means this line's end. Otherwise take the span with `start <= o <= start + len`, and the text node within it.
- **readDomText.** Concatenate the text of each line's spans. Between lines, add `"\n"` if `data-hard="1"`, else nothing. Block nodes the browser inserted on its own count as extra hard lines.
- **Invariant.** After every render and reconcile, `readDomText(root) === session.text`. On failure: dev throws; production re-renders fully from the model and increments the repair counter.

### 12.5 Input

**`beforeinput`.** When it is cancelable and not composing, always call `preventDefault`, then:

| inputType | model edit |
| --- | --- |
| `insertText`, `insertReplacementText` | `e.data` or `dataTransfer` text/plain, `normalizeText`, then NFC. The range comes from `getTargetRanges()[0]` mapped with `domToOffset` when present, else `session.selection`. |
| `insertLineBreak`, `insertParagraph` | `"\n"` |
| `deleteContentBackward/Forward`, `deleteWord*`, `deleteSoftLine*`, `deleteHardLine*`, `deleteByCut` | `getTargetRanges()` when non-empty, because it encodes platform rules. Fallback: the previous or next grapheme (graphemes.ts), a word via `Intl.Segmenter` granularity "word", the layout line start or end, or the previous `"\n"`. |
| `insertFromPaste`, `insertFromDrop`, `deleteByDrag` | prevented; the paste handler does the work; drag is disabled |
| `historyUndo`, `historyRedo` | the editor undo stack |
| `formatBold`, `formatItalic`, `formatUnderline` (iOS menu) | `executeAction(toggle…)` |
| `insertCompositionText`, `deleteCompositionText` | **not** cancelled |
| anything else | prevented |

Each edit runs `session.applyEdit(edit)` (inherit or typing style) and pushes undo. Nothing is dispatched as an `input` event; the session commits directly.

**Composition (IME).**

- `compositionstart`: set `composing = true`, freeze `compositionStyle = typingStyle ?? getInsertStyle(…)`, and remember the line being composed.
- While composing, there are no renders, no `setSelection` and no session commits. Scene updates only restyle (transform and theme).
- `compositionend`: reconcile once. Safari may fire `input` after `compositionend`; reconcile is idempotent, so the second diff is empty.
- A blur during composition also reconciles.

**Reconcile, the safety net.** A `MutationObserver` watches the root for childList, characterData and subtree changes. Foreign mutations (autocorrect, spellcheck, extensions, and Android's non-cancelable `beforeinput`) schedule a microtask, unless composing. The microtask does `diffText(session.text, readDomText(root), domToOffset(selection.focus))`, then `applyEdit` with the frozen or inherited style, then render, then restore the selection. `data-gramm="false"` stops Grammarly.

**Undo.** An editor-local stack of `{text, textStyles, selBefore, selAfter}`, capped at 200.

- Consecutive `insertText` coalesces when there is no caret jump, under 1 s idle, and no whitespace after a word.
- A new entry starts on: delete vs insert, paste, a style patch, or `compositionend`.
- Cmd+Z, Cmd+Shift+Z and Ctrl+Y in keydown, plus `beforeinput` `history*`, restore a snapshot and commit it.
- App history stays disabled while editing and still captures once on submit.

**Paste, copy and cut.** Always `preventDefault`.

- Excalidraw clipboard: insert the source elements' `originalText`.
- `text/plain`: `normalizeText`, NFC, then insert with the insertion style.
- Copy and cut write `text/plain` of the model slice. Tier 6 adds the private MIME and HTML.

**Selection.**

- `selectionchange` on `ownerDocument`, filtered by `root.contains`, and ignored while rendering or composing, updates `session.selection` and the atom.
- `focus()` is `el.focus({preventScroll:true})` followed by `setBaseAndExtent` from the model. A contentEditable does not keep its selection the way a textarea does.
- Arrows, Home/End, word moves, click, drag and double-click stay native. The lines are normal-flow blocks, so vertical movement works.

### 12.6 Hit-testing: packages/element/src/richText/hitTest.ts (pure, used in both modes)

```ts
export const getOffsetAtPoint = (layout: RichTextLayout, textAlign: TextAlign, boxWidth: number,
  x: number, y: number, env?: RenderEnvironment): { offset: number; affinity: "upstream" | "downstream" };
export const getCaretRect = (layout: RichTextLayout, textAlign: TextAlign, boxWidth: number,
  offset: number, affinity: "upstream" | "downstream", env?: RenderEnvironment): { x: number; top: number; height: number; baseline: number };
export const getSelectionRects = (layout, textAlign, boxWidth, start: number, end: number, env?) => { x: number; y: number; width: number; height: number }[];
```

- **Finding the line.** Pick the line whose `[top, top + height)` contains y.
- **Finding the offset.** Binary-search the grapheme boundaries using prefix widths within each metric segment.
- **Where it is used.** Click-to-caret (`getCaretIndexFromInitialSceneCoords`, 633, called after un-rotating the click) and `getCaretViewportBounds` (695).

### 12.7 Pointer and CSS

- styles.scss: `.excalidraw-textEditorContainer > .excalidraw-wysiwyg { pointer-events: auto }`, plus `.rt-line` and `.rt-hang` rules.
- `textPropertiesUpdated` (372): compare the `textStyles` reference too, so `originalContainerCache` updates when sizes change.

---

## 13. Tier 5: lists, and Tier 6: links and paste

**Tier 5, lists.** Markers stay plain text in `originalText`. Unstyled rendering is unchanged, and old clients and search still work.

- Export a `getListItemMarker`-based helper from listMarker.ts.
- In the editor (both surfaces), on Enter inside a list item, insert `"\n" + nextMarker(prev)` through `session.applyEdit`, using `renumberListMarker`'s logic. Enter on an empty item removes the marker. Recognize bullets `- ` and `• ` in the editor only.
- New actions `toggleBulletList` and `toggleNumberedList` add or remove markers on each selected hard line, as per-line `TextEdit`s in descending order. Styles shift automatically.
- Tab and Shift+Tab already indent by 4 spaces (1030-1120).
- **No hanging indent in v1.** It needs a per-line wrap width in the wrapper and would change unstyled list rendering (Decision D14).
- **Checklists** (Decision D23). A checklist item is a line starting with `☐ ` (unticked) or `☑ ` (ticked), plain text like the other markers. Enter continues an item with `☐ ` and ends the list on an empty one. A `toggleChecklist` action (panel button, Cmd/Ctrl+Shift+9) adds and removes boxes and converts to and from the other lists. With the selection tool, a click on a box flips it as one undo step, without selecting or editing the text; the box is found with the pure hit-test, the pointer un-rotated into the text's own box, and the pointer turns into a hand over it. While editing, Cmd/Ctrl+Shift+Enter flips the items at the caret (Cmd/Ctrl+Enter already submits), and in the rich surface a click on a box flips it. A ticked item's text is left as it is (no strikethrough).

**Tier 6, links and rich paste.**

- `link` per range is a paint key. When the range has no explicit `color`, it renders with a link color and an underline.
- Canvas: Cmd/Ctrl+click on a text element, with the pointer un-rotated into element space, then `getOffsetAtPoint`, then `getStyleAt(offset).link`, then the existing link-open path after `normalizeLink` (common/url.ts:5). Hover shows the URL in a tooltip.
- SVG: wrap the run's `<tspan>` in `<a href>` inside `<text>`. The whole-element `<a>` (staticSvgScene.ts:136) stays.
- Editor: a "link" action prompts for a URL over the selection. The value goes through `normalizeLink` and must survive `toValidURL`.
- Copy writes `application/vnd.excalidraw.richtext+json` = `{text, textStyles: sliceTextStyles}`, plus a `text/html` generated from the ranges (escaped, `<b>`/`<i>`/`<u>`/`<s>`/`<span style>`/`<a>`).
- Paste prefers the private MIME, then HTML, then plain text. The HTML is parsed, _before_ `parseHTMLTree` flattens it (clipboard.ts:213), into `{text, ranges}`: `b`/`strong`, `i`/`em`, `u`, `s`/`del`/`strike`, `a[href]`, and `span[style]` with font-weight ≥ 600, italic, text-decoration, color and background-color. `br` and block elements become `"\n"`. HTML is never stored.
- Shift+paste strips styles (the TODO at App.clipboard.ts:197).

---

## 14. Commit plan

Each commit must pass `corepack yarn test:typecheck` and `corepack yarn test:update` with **no `.snap` diff** unless the commit says otherwise. Push after each tier.

### Tier 1: foundation plus bold, italic, underline, strikethrough

1. `feat(element): TextRunStyle types and optional textStyles field`. Types only.
2. `feat(element): grapheme helpers and pure text-style range ops`. Adds styles.ts, textEdit.ts and graphemes.ts, plus tests and the fuzz test.
3. `feat(common): getRunFontString`. Adds the function and a test that it equals `getFontString` with no flags.
4. `refactor(element): optional LineMeasurer seam in text wrapping`. No behaviour change. Adds the parity tests.
5. `feat(element): styled measurer, line alignment and rich text layout`. Adds layout.ts and tests with a weight-aware custom provider.
6. `feat(element): route text layout chokepoints through styled helpers`. Covers newElement, textElement, stickyNote (plus the inputs key), resizeElements, actionTextAutoResize and restore refreshDimensions.
7. `feat(element): draw styled text runs on canvas`. Bold and italic glyphs plus underline and strike; padding; the `mutateElement` cache key; `Fonts.onLoaded` family clear and epoch.
8. `feat(excalidraw): styled text in SVG export`. Adds richTextSvg.ts and one new snapshot.
9. `feat(excalidraw): restore and sanitize textStyles`. Also `newTextElement` opts and the `API.createElement` `textStyles` param (tests/helpers/api.ts:342).
10. `feat(element): remap text styles on list-marker renumbering and assert writers re-key`. Adds the I9 invariant.
11. `feat(excalidraw): rich text session in the textarea editor`. Covers onChange/onSubmit/updateElement, the oninput diff, indent/outdent edits, paste originalText, `followsScene` adoption, and selection tracking.
12. `feat(excalidraw): text style toggle actions`. `applyTextStyleAction`, the four toggles and the tri-state helper.
13. `feat(excalidraw): text style toggles in the properties panel`. Atom, TextStyleToggles, icons, i18n, three layouts.
14. `feat(excalidraw): Cmd+B/I/U and Cmd+Shift+X formatting shortcuts`. Keys, editor keydown, canvas keyTests, the eyedropper guard, help dialog, shortcuts.ts.

### Tier 2: color and highlight

1. `feat(element): draw range colors and highlights on canvas and SVG`.
2. `feat(excalidraw): range text color via the stroke color picker; whole-element color clears range colors`. Includes the paste-styles strip.
3. `feat(excalidraw): text highlight color picker`. New ColorPicker type, openPopup, the mixed swatch.

### Tier 3: per-range font size

1. `feat(element): per-line heights and baselines for scaled runs`. Accumulated tops and tests.
2. `feat(element): canvas padding from max run size`.
3. `feat(excalidraw): range font size from the size picker and shortcuts`. Includes the display/mixed state and `FONT_PREVIEW_TEXT_KEYS`.

### Tier 4: contentEditable editor

1. `refactor(excalidraw): text editor surface adapter (textarea)`. No behaviour change. Moves external consumers and CSS.
2. `feat(excalidraw): text editor mode switch`. setupTests pins the textarea.
3. `feat(element): pure rich text hit-testing`. Also used by the caret functions for styled text.
4. `feat(excalidraw): rich surface rendering and DOM offset mapping`. Behind the mode.
5. `feat(excalidraw): beforeinput editing pipeline for the rich surface`.
6. `feat(excalidraw): IME composition and DOM reconcile safety net`.
7. `feat(excalidraw): editor undo stack`.
8. `feat(excalidraw): plain-text paste, copy and cut in the rich surface`.
9. `feat(excalidraw): rich surface pointer/wheel integration and auto-fallback`.
10. `feat(excalidraw-app): enable the rich text editor by default`. Only after the §15 checklist.

### Tier 5: lists

1. `feat(excalidraw): continue and end list items on Enter`.
2. `feat(excalidraw): toggle bullet and numbered lists`.
3. `feat(excalidraw): checklists you can tick`. The `☐ `/`☑ ` markers, Enter, the toggle, click-to-tick on the canvas and in the rich surface, Cmd/Ctrl+Shift+Enter while editing.

### Tier 6: links and paste

1. `feat(element): per-range links in layout, canvas and SVG`.
2. `feat(excalidraw): link action and Cmd-click to open`.
3. `feat(excalidraw): rich copy (private MIME and HTML) and HTML paste to ranges`.

---

## 15. Test plan

**Gate, every tier.** `corepack yarn test:update` must leave no `.snap` change except the new styled snapshots. The files that would show churn are history.test.tsx.snap, restore.test.ts.snap, transform.test.ts.snap, and export.test.ts.snap / export.test.tsx.snap. Also assert `"textStyles" in el === false` for elements created, restored, edited and undone without styling.

**Width tests need a custom provider.** In vitest, width is chars × 10 whatever the font (textMeasurements.ts:169). Every width test installs `setCustomTextMetricsProvider({ getLineWidth: (t, f) => t.length * 10 * (/bold/.test(f) ? 1.5 : 1) * (parseFloat(/(\d+(\.\d+)?)px/.exec(f)![1]) / 20) })`. Otherwise bold tests pass vacuously.

**Tier 1**

- `richText/styles.test.ts`:
  - A seeded fuzz of 10,000 random `applyTextEdit` / `setRangeStyle` / `normalize` sequences over text containing ZWJ emoji, combining marks, CJK and `\n`. Each result is checked against a per-character style array, and canonical form I3 is asserted. Normalize must be idempotent and return the same reference on a no-op.
  - Inheritance cases: insert at a range's start, middle and end; after `\n`; replacement; link not extended.
- `textEdit.test.ts`: `applyEditToText(prev, diffText(prev, next, hint)) === next` for random edits and random (including wrong) hints. With the correct caret the true edit is recovered.
- `textWrapping.test.ts`:
  - The existing cases are unchanged.
  - A measurer that delegates to the plain functions deep-equals the old output.
  - `"aaa bbb ccc"` with `bbb` bold wraps earlier than unbolded.
  - `alignWrappedText` round-trips `getWrappedTextLines` on random NFC text and widths (soft breaks with dropped spaces, trimmed trailing spaces, `wrapWord` splits, empty lines, indented hard lines) and returns null on corrupted text.
- `layout.test.ts`: a color- or underline-only element gives width and height `===` `measureText`'s; center and right x; an empty line measures `" "`.
- Render (vitest-canvas-mock):
  - The unstyled assertion `fillText("hello", 0, y)` still holds (hostAbstraction.test.tsx:414, stickyNotes.test.tsx:1172).
  - A styled element produces per-run `fillText` with a `bold` font string at the expected x, and a `fillRect` for the underline.
  - `scene.mutateElement(text, {textStyles})` removes the bitmap cache entry.
- SVG: one new snapshot with tspans and rects.
- Restore: garbage input (a string, NaN, start > end, out of range, an object color, unknown keys) is sanitized; an unstyled element gets no key; `deleteInvisibleElements` clears the styles.
- Invariant I9: `newElementWith(styled, {originalText: "x" + text})` throws in the test env. The listMarker `"9. foo"` → `"10. foo"` duplicate shifts the ranges by 1.
- Editor (textarea, existing harness):
  - `setSelectionRange(2, 5)` plus Cmd+B, then submit, gives `[2,5)` bold.
  - Typing at 5 extends the bold; typing at 1 does not.
  - A collapsed Cmd+B then typing `xy` makes only `xy` bold; moving the caret clears it.
  - Tab indent shifts a line-2 range by 4.
  - Paste of Excalidraw elements inserts `originalText`.
  - Type, bold, type, submit is one history entry, and undo restores both text and styles.
- Actions and UI:
  - Canvas Cmd+B on a selected text bolds `[0, len)` with IMMEDIATELY; undo restores the old state.
  - Two texts, one bold, show `aria-pressed="mixed"`.
  - Bolding a bound label grows its container.
  - Bolding a sticky label refits the note.
  - Cmd+I with nothing selected still opens the eyedropper, and with text selected it does not.

**Tier 2**

- Range color via the stroke picker while editing; whole-element color strips range colors.
- Highlight rect geometry equals the content area.
- Dark mode filters run and highlight colors (canvas and SVG).

**Tier 3**

- A `fontScale` 2 run doubles only its line's height. The baseline equals `getVerticalOffset(family, 2·fs, 2·fs·L)`.
- A 0.5 scale doesn't shrink the line (the strut).
- Corner resize keeps the ratios.
- The sticky fit shrinks proportionally.
- A label container grows.
- The picker shows the mixed state.

**Tier 4** (jsdom, mode `"rich"`, own files)

- `domToOffset`/`offsetToDom` round-trip every offset of a soft-wrapped multi-line layout, including hang spans and empty-line sentinels.
- Dispatching `new InputEvent("beforeinput", {inputType, data, cancelable: true})` for each type updates the model, and the DOM text equals the model text. (Check that jsdom 22 exposes `inputType`; add a test shim if not.) `getTargetRanges` is stubbed.
- Composition: `compositionstart`, then text nodes mutated by hand, then `compositionend` gives exactly one edit, with no render in between.
- A foreign text-node mutation is reconciled.
- A forced desync triggers a repair, and after 3 the next session falls back to the textarea.
- Undo coalescing.
- Surface adapter: `useTextEditorFocus` save/restore works on both surfaces.

**Tier 4 manual parity checklist** (Playwright screenshots plus by hand, recorded in the PR). This is also the **Lexical gate** (§16).

- Browsers: macOS Chrome, Safari and Firefox; iOS Safari; Android Chrome with Gboard.
- Input: typing, backspace across styles, Japanese, Pinyin and Korean IME, autocorrect, spellcheck replace, dictation, paste, undo/redo.
- Views: zoom at 10%, 100% and 1000%; rotated text; all three alignments; sticky notes; arrow labels; dark mode.
- Pixel overlay of the editor DOM against the canvas render of the same element: zero line-break differences, and at most about 1px of glyph drift.

**Tiers 5 and 6**

- Enter continues `1.` → `2.` and ends on an empty item.
- Checklists: Enter continues with an unticked box; the toggle converts to and from the other lists; a click on a box ticks it (a rotated text, a bound label, a sticky note) as one undo step, and a click elsewhere on the text still selects it.
- The toggle-list action shifts the ranges.
- Link SVG has `<a>` inside `<text>`.
- Cmd-click on a link run opens it, and plain click does not.
- HTML paste of `<b>a</b>c<span style="color:red">d</span>` gives the expected ranges.
- Copy then paste between elements preserves the styles.

---

## 16. When to switch to Lexical

We build our own editor first. Switch Tier 4's _surface only_ to Lexical if, **after one time-boxed fix pass of about 2 days**, any of these still happens in the §15 checklist:

- text is lost or duplicated during IME, autocorrect or Gboard input;
- the caret jumps in ordinary typing;
- repair-counter hits happen in normal use;
- iOS or Android backspace and selection is broken.

What survives a switch: the data model, the range operations, the session, the layout engine, the canvas and SVG renderers, the actions, and all Tier 1-3 work. Lexical would feed edits into `RichTextSession`.

What we lose: Lexical owns its DOM and lets the browser wrap, so editor-vs-canvas wrap agreement becomes best-effort again (D1's risk). The mitigation would be a dev check comparing the DOM line count (`Range.getClientRects`) with the layout's line count.

---

## 17. Decisions log

| # | Decision | Alternatives | Why (plain language) |
| --- | --- | --- | --- |
| D1 | Styles are a sorted list of `{start, end, ...style}` over `originalText`, stored on the element | HTML or Markdown in the text; a tree of nodes | Plain data is safe to save, diff and validate. `originalText` is already the source of truth; `text` is just a cached layout. |
| D2 | The field is optional and absent for unstyled text; clearing writes `null` | Always present as `[]` | Old files, snapshots and exports stay byte-identical. The codebase's update helpers ignore `undefined`, so `null` is the only way to clear. |
| D3 | Named `textStyles` | `styles` | "Copy/paste styles" already exists, and the name would confuse readers. |
| D4 | Font size per range is a multiplier (`fontScale`), not pixels | Absolute px | Resize, sticky auto-fit and the size picker all scale `fontSize`. A multiplier follows for free; pixels would need fixing in five places. |
| D5 | Base design is the shared layout engine (D2) | Minimal diff (D1); robustness-first (D3) | One function decides where every character goes, so the canvas, SVG and editor cannot disagree, and you only have to explain one algorithm. |
| D6 | Existing call sites get drop-in helpers that call the literal old function for unstyled text | Refactor every caller onto a new dispatcher | Proves "no styles = no change" by construction; reviewers see one-line diffs. |
| D7 | Wrapping reuses `getWrappedTextLines` through an optional measurer | Write a second wrapper | One wrapping algorithm means one set of edge cases. The measurer only changes _how wide_ a piece of text is. |
| D8 | Only bold, italic and size split measurement; color, underline, highlight and link don't | Split at every style change | The browser shapes across color-only spans, so this keeps kerning identical, and a color-only text measures exactly like plain text. |
| D9 | Line height comes from the largest run on the line, with the base size as a minimum ("strut") | Uniform line height; the sum of runs | This is exactly what CSS does. The math (§5.6) shows the biggest run sets both the top and the bottom, so the editor and the canvas agree. |
| D10 | Renderers recover offsets by aligning `text` to `originalText`; on failure, draw plain | Re-wrap at render time; store the offsets | Renderers don't have the container. A soft line never starts with a space, so a greedy walk is exact. Failure is visible but harmless. |
| D11 | Styled text must be NFC; the session normalizes it, and the diff absorbs the change | Track offset maps through normalization (D3); tokenize without NFC (D2) | The wrapper's offsets are only correct for NFC. Normalizing then diffing needs no special code; tokenizing without NFC can break inside a letter. |
| D12 | RTL-containing text: styles are kept but not shown, and the toolbar is disabled | Bidi reordering per run | Canvas `fillText` per run has no bidi, so a correct implementation is a project of its own. Honest and safe. Uses `hasRTLChars`, not `isRTL` (which only checks the first letter). |
| D13 | While editing, the session is the single writer, and style actions return `false` (no mid-edit history entry) | Actions write the element with IMMEDIATELY (as font size does) | Avoids history entries holding half-typed text and avoids two writers racing. Type, bold and submit is one undo step. |
| D14 | Lists stay as plain-text markers; no hanging indent | A list data model with indents | Works with the existing `listMarker.ts`, old clients and search. A hanging indent would change unstyled rendering. |
| D15 | The Tier 4 editor renders one block per layout line; the browser never wraps | Let the browser wrap with `pre-wrap` (D1); absolutely positioned lines (D3) | The browser and canvas can disagree on a wrap by one word. Normal-flow blocks keep native arrow keys and selection, which absolute positioning breaks. |
| D16 | Every edit goes through `beforeinput` and the model; IME is left alone until it ends; a MutationObserver reconciles anything else | Let the DOM be the source of truth | A model you can unit-test in jsdom, and a safety net for the mobile keyboards that ignore `preventDefault`. |
| D17 | Editor mode is a small module (`setTextEditorMode`); tests pin the textarea | `FEATURE_FLAGS` in localStorage | About 300 existing test call sites drive a textarea. A stored flags object without the new key would read `undefined`. |
| D18 | Highlight and decorations are drawn as rectangles from shared constants | SVG `text-decoration`, canvas built-ins | The canvas has no underline, and SVG viewers place underlines differently. Rectangles make canvas and SVG identical. The editor's CSS is within about 1px. |
| D19 | Restore fully normalizes styles and keeps unknown keys | Leave raw data alone (D3) | Our own writers already produce canonical data, so this only fixes foreign or garbage data. Unknown keys follow the restore.ts:303 forward-compatibility rule. |
| D20 | No content hash ties styles to their text | D3's `textKey` | There are no foreign writers in this fork. Clamping, the alignment fallback and the I9 test-time assert catch our own bugs with less to explain. |
| D21 | `getRunFontString` is new; `getFontString` is untouched | Add weight/style to `getFontString` and fix `parseFloat` | `measureText` parses the size with `parseFloat(font)`, so changing the shared builder risks NaN heights everywhere. |
| D22 | The list toggles insert `• ` and `1. `, skip blank lines, number per indentation level, and remove only when every line is already such an item | Insert `- `; mark blank lines too; one count for the whole selection; flip each line on its own | `•` is what a list looks like on the canvas (`- ` is still recognized, so typed Markdown-style lists keep working). Blank lines between items stay blank, as they're spacing, not items. A nested block counts from 1 like an outline. All-or-nothing over the selection (and over several selected texts) is what Docs and Word do: a mixed selection becomes one list instead of half of it being removed. |
| D23 | Checklist boxes are the characters `☐` (U+2610) and `☑` (U+2611) at the start of a line, and a click on one with the selection tool ticks it | `[ ] ` / `[x] ` (Markdown); a `checked` flag in `textStyles`; ticking only while editing | Like the other markers (D14) the box is plain text, so old clients, copy and search see it as it looks. No bundled font has these two characters: they come from the font string's generic fallback (`sans-serif` or `monospace`, then Segoe UI Emoji) and the system's font fallback (Apple Symbols on macOS, Segoe UI Symbol on Windows, DejaVu Sans on Linux), on the canvas, in the editor and in SVG alike, so they look like a system checkbox, not hand-drawn. Each is one UTF-16 unit and one grapheme, so the hit-test and the edits stay simple. A checklist is most useful when it can be ticked without opening the editor; a press on a box does nothing else (no select, no drag, no edit). |
| D24 | A numbered list counts on across blank lines and across lines taken out of it, and every list edit that changes numbering (Enter, a toggle, Backspace at an item's start, Tab and Shift+Tab) renumbers the numbered items after it from the item above them at their level | Stop counting at a blank line; renumber only the lines the edit touched; leave numbers to the user | Markers are plain text (D14), so nothing but the lines says where a list ends. One rule for all edits means two of them can't disagree and leave duplicate or skipped numbers. Counting on across a removed item is what Google Docs and Word do. Lists the edit didn't number are left alone, so a list that starts at 5 keeps its 5. |
| D25 | Cmd/Ctrl+K links text only while a text is being edited; on the canvas it stays the element link (`hyperlink`), with or without a text selected, and the panel's link button links all of the selected texts | Cmd/Ctrl+K on the canvas links selected texts' text; a new shortcut (Cmd/Ctrl+Shift+K) | Inside the editor Cmd/Ctrl+K did nothing before (the canvas' keydown ignores the editor, and the editor didn't handle it), and it is what Docs and Word use. On the canvas it already opens the element link editor for a selected element, a text included; taking it from text elements would break that. The two never compete: the text link's shortcut matches only with the focus in the editor, where the canvas' never runs. |
| D26 | A text link opens on Cmd/Ctrl+click (on its release on the canvas), through the element link path (`onLinkOpen`, then a new tab without an opener), and only when it is http(s) or mailto; a plain click selects or edits as before. Hovering it shows its URL; the hand cursor shows with Cmd/Ctrl held | Open on a plain click; open in view mode on a plain click | A text is selected and edited by clicking it, so a plain click can't also open its links (Docs and Word ask for Ctrl/Cmd too). Reusing the element link path keeps one set of safety checks and one place a host can intercept links (`onLinkOpen`). Opening on release, as a checklist box ticks, keeps a pinch or a drag from opening anything. |
| D27 | Pasted rich text keeps exactly its own styles: its unstyled parts are plain, whatever the text around the caret is. Text without styles (plain text, HTML with none, our own MIME type with none) pastes as it always has, inheriting as typing does | Pasted text inherits the caret's style and its own styles go on top; always "match style" | It is what Docs and Word do with a normal paste ("keep source formatting"), and Cmd/Ctrl+Shift+V is there to match the style around it instead. Mixing the two would make a pasted plain word inside a bold paragraph bold or not depending on where it came from. Keeping today's path for anything unstyled means plain pastes, and the snapshots, are unchanged. |
| D28 | A copy writes our own MIME type and HTML only when the copied part has styles; unstyled text is copied as plain text only, and the textarea's own copy is left alone then | Always write all three; write HTML only (no private type) | Unstyled text has nothing the other formats could add, and another app would otherwise get HTML from a plain copy (a font and size it didn't have before). The private type carries exactly our ranges (HTML can't: a link's own color, sizes Docs would round), so a copy between two texts is lossless; HTML is for other apps, and the fallback when the private type doesn't survive (another browser). |
| D29 | A Cmd/Ctrl press on a text link on the canvas also does what a Cmd/Ctrl press there does anyway: deep select on a click, a drag (without the grid) or box selection on a drag, a pan in view mode or with the hand tool. The link opens on the release when the press didn't drag | The press does nothing but open the link (Tier 6 commit 2); a drag past the threshold falls through to box selection; skip links in a group that isn't entered | Cmd/Ctrl+click and Cmd/Ctrl+drag are Excalidraw's deep-select shortcuts (help dialog), and a link took them from every character it covered: in a group, a linked word couldn't be deep-selected or box-selected from. Doing both is what Docs and Word do with Ctrl+click on a link (it opens, and the caret moves there too); selecting the text a link was opened from is harmless, and a press that drags never opens anything. |
| D30 | excalidraw-app uses the rich editor by default; the library default stays the textarea | Keep the textarea until Safari, Firefox and mobile are tested | Live styling, lists, links in the editor and ticking boxes while typing need it, and it passed every Chromium check. `?textEditor=textarea` is a one-step way back. |

---

## 18. Things that will bite

- **Stale bitmap.** A style-only `mutateElement` won't redraw without the new cache condition (mutateElement.ts:136).
- **Stale `editingTextElement`.** It is only refreshed by `syncActionResult` (App.tsx:3200). Always read `app.scene.getElement(id)` or the session.
- **`getFormValue`'s `if (!ret)`** (actionProperties.tsx:254) drops `false`. Never use it for toggles.
- **Restore's generic** forces the `textStyles` key into `extra`. Forget the `delete` and restore.test.ts.snap churns.
- **`charWidth`** is keyed by FontString and `charCodeAt(0)`. `Fonts.onLoaded` cleared only the base font; without `clearCacheForFamily`, bold runs keep fallback widths after a font loads.
- **Canvas padding.** The base `fontSize/2` clips bigger runs and italic overhang in the editor but not in exports. That inconsistency is easy to miss.
- **Shortcut collisions.** Cmd+Shift+X vs `actionCut` (manager.tsx:116 cancels both). Cmd+I falls through to the eyedropper (App.tsx:5613). Browser Ctrl+B/I/U need `preventDefault`.
- **The ColorPicker `type`** doubles as the `openPopup` key. Reusing `"elementBackground"` for highlight would fight with the background picker.
- **Blur.** Any toolbar outside `.properties-content` or the shape-actions menu submits the editor on click.
- **Test blindness.** Widths are chars × 10, and jsdom has no layout. Geometry is verified only through the pure layout and hit-test modules plus the manual checklist.
- **Collab.** Whole-element last-writer-wins means a concurrent bold and typing on the same element lose one side. This is documented and not fixed.
- **Synthetic bold and italic.** Every built-in face is regular-only, so appearance varies by browser and SVG viewer. The explicit tspan x limits drift.
- **Copying and searching.** These use `text` or `originalText` with no styles, which is fine until Tier 6.

---

## 19. Implementation notes

Deviations from this design found while building, with reasons. Newest last.

- 2026-12-10, Tier 1 commit 2 (`diffText`): besides never ending the prefix on a high surrogate, it also never starts the suffix on a low surrogate. The §4 pseudocode only guarded the prefix, so two different emoji sharing a low surrogate (e.g. U+1F600 vs U+1FA00) produced an edit that split a pair.
- 2026-12-10, Tier 1 commit 2 (`diffText` without a caret): the suffix is taken first, so an ambiguous edit with no caret lands at its earliest position (`"aa"` → `"aaa"` gives `{0,0,"a"}`). Callers should always pass the caret.
- 2026-12-10, Tier 1 commit 2 (`hasTextStyles`): takes the styles array (`hasTextStyles(el.textStyles)`), as in the §4 signature, not the element as I1 phrases it.
- 2026-12-10, Tier 1 commit 2 (`getMaxFontScale`): never returns less than 1, matching the strut rule (D9): a line is never shorter than the base size, so a text that is entirely at 0.5 still reports 1.
- 2026-12-10, Tier 1 commit 2 (`normalizeTextStyles` links): the stored value is `normalizeLink`'s output; a link that normalizes to `""` or `"about:blank"` is dropped. Keys named `__proto__` are skipped so restored JSON can't change a range's prototype.
- 2026-12-10, Tier 1 commit 5 (empty-line font in `positionRichTextLines`): §5.6 says an empty line measures `" "` in the "lineFont" without defining it. It is the font of the `"\n"` that ends the line, or, for a last empty line, of the `"\n"` before it; with no metric style that is the base font, so paint-only text still equals `measureText`.
- 2026-12-10, Tier 1 commit 5 (`textMetricsEpoch`): added with `getTextMetricsEpoch`/`bumpTextMetricsEpoch`; `setCustomTextMetricsProvider` bumps it now. The `Fonts.onLoaded` bump is left to commit 7 with the family cache clear, as §14 plans; nothing reads the layout cache before then.
- 2026-12-10, Tier 1 commit 6 (helper signatures): `wrapTextElement` and `measureTextElement` take `Pick<ExcalidrawTextElement, "fontSize" | "fontFamily" | "lineHeight">` instead of the whole element, so `newTextElement` (no element yet) and the sticky fit (a size per try) can call them without building fake elements.
- 2026-12-10, Tier 1 commit 6 (sticky blank measure): the blank-label measure passes `originalText` as the source with the label's styles. Unstyled it is the old `measureText("")`; styled it is one empty line, as before.
- 2026-12-10, Tier 1 commit 7 (canvas padding): `getRichTextCanvasPadding` reads the largest `fontScale` and any `italic` from the styles, not from the layout. The padding is read wherever the bitmap is made and blitted, and some of those callers have no render environment; reading the styles gives the same number everywhere. It can only be a little larger than the layout's value (a range over hanging whitespace), which is harmless.
- 2026-12-10, Tier 1 commit 7 (glyph pieces): neighbouring runs with the same font and ink are drawn with one `fillText` (and become one `<tspan>` in SVG), so an underline that starts mid-word doesn't break kerning. A run's ink is `style.color ?? strokeColor`, which the decorations need anyway; highlights are still left to Tier 2.
- 2026-12-10, Tier 1 commit 7 (dev check): the height check runs in dev only, not in tests. `API.createElement` sets an arbitrary width and height on text, so it would log for most styled test elements.
- 2026-12-10, Tier 1 commit 7 (`Fonts.onLoaded`): the family clear replaces the old base-font `clearCache`, since it already covers that font string.
- 2026-12-10, Tier 1 commit 9 (`newTextElement` opts): `opts.textStyles` already landed in commit 6, which needed it to measure, so commit 9 only threads it through `API.createElement`. `restoreTextStyles` is exported from restore.ts so it can be tested on its own.
- 2026-12-10, Tier 1 commit 10 (I9 assert): "`textStyles` in the same update" means `!== undefined` in `mutateElement` (which skips undefined values) but an own key in `newElementWith` (whose spread writes an own `undefined` over the element, as undo's `newElementWith(…, true)` can). Only text elements are checked.
- 2026-12-10, Tier 1 commit 10 (transform.ts skeleton): styles are re-keyed through `normalizeText` one tab or line break at a time, from the end, with `applyTextEdit`, not through a single `diffText`. One diff would span from the first tab to the last and flatten every style between them. Each replacement takes the style of what it replaces. Skeletons that give their own `originalText` are not re-keyed (their styles are over it).
- 2026-12-10, Tier 1 commit 10 (paste styles): range colors are stripped only when the copied element has a `strokeColor`, and the element is only rewritten when that actually removed something.
- 2026-12-10, Tier 1 commit 11 (session options): the constructor takes two optional hooks besides `commit` and `publish`. `pull` lets the editor bring the session up to date (a value set without an input event, and the live selection) before an action reads or styles through it, so `applyStylePatch` and `getStyleState` never act on a stale selection when the rAF-throttled selection sync hasn't run yet. `writeBack` puts text the session changed itself (NFC on becoming styled, tab normalization) back into the textarea, so the editor and the session never disagree on offsets.
- 2026-12-10, Tier 1 commit 11 (`syncFromValue`): takes an optional `{ silent }` so submit can take what's in the editor without an extra `onChange` (onSubmit writes it). Submit now sends `session.text`, synced from the textarea first, instead of the raw `editable.value`; they only differ when the value was never reported, and then the difference is normalization.
- 2026-12-10, Tier 1 commit 11 (caret after normalization): the written-back caret is mapped through the normalization (its position in `normalize(value.slice(0, caret))`) rather than the old "keep `selectionStart`", which put it inside the expanded spaces of a pasted tab. Same value, better caret.
- 2026-12-10, Tier 1 commit 11 (indent): Tab's inserted spaces are unstyled (`applyEdit(…, {})`), so a range at a line start shifts by 4 instead of growing over the indent. That is what §15's "shifts a line-2 range by 4" expects, and an underline won't run under indentation.
- 2026-12-10, Tier 1 commit 11 (typing style): besides being cleared when the selection moves away from where it was set, it is dropped if an edit starts anywhere else (a caret move no selection event reported).
- 2026-12-10, Tier 1 commit 11 (atom): textWysiwyg publishes to `textEditorStyleStateAtom` through the global `editorJotaiStore` and clears it on cleanup only if it still holds this element's state. A session that never had styles commits with `textStyles` undefined, and a no-op patch on unstyled text doesn't make it styled, so unstyled edits never write the key.
- 2026-12-10, Tier 1 commit 11 (NFC after IME): a `compositionend` listener re-syncs when the value isn't the session's text yet, because the last input of a composition is still `isComposing` and was left un-normalized.
- 2026-12-10, Tier 1 commit 11 (caret geometry): the §9.2 early return of `getCaretViewportBounds` / `getCaretIndexFromInitialSceneCoords` to the pure hit-test is left for Tier 4 commit 3, which adds `richText/hitTest.ts`; §14 doesn't list it under commit 11. Until then, carets in styled text use the plain-font approximation, which the textarea shows anyway.
- 2026-12-10, Tier 1 commit 12 (toolbar state type): `getTextStyleToolbarState` returns the session's state without `elementId` (`TextStyleToolbarState`), since outside editing it's over several texts, and `makePatch` takes that. It also takes the atom value as an optional argument, so a panel passes the value it subscribed to. Over a selection mixing RTL and other text, the RTL texts are skipped (the action skips them too) and `rtl` is only set when nothing else is left.
- 2026-12-10, Tier 1 commit 12 (no-op): outside editing, the action returns `false` when no text changed (all RTL, or already in that state), rather than an empty IMMEDIATELY result. `offsetElementAfterFontResize` is exported from actionProperties.tsx for the free-text anchor.
- 2026-12-10, Tier 1 commit 13 (panel): the toggles render only when there's a text to style; with the text tool active and nothing selected they're hidden, since there's no "current item" bold yet. So no existing DOM snapshot changes. `MobileShapeActions` renders `CombinedTextProperties`, so wiring that covers mobile. `AppClassProperties` gains `actionManager`, so bold's `PanelComponent` can run the other three actions.
- 2026-12-10, Tier 1 commit 14 (eyedropper guard): §10 says to guard the eyedropper with `!event[KEYS.CTRL_OR_CMD]`, but §15 wants Cmd+I with nothing selected to still open it. The guard is instead "not Ctrl/Cmd+I while there's a text to style". The italic shortcut already returns before it in that case; the guard keeps it from opening if the action ever doesn't run.
- 2026-12-10, Tier 1 commit 14 (strikethrough keyTest): it also requires an edited text and a writable event target. The canvas never sees it while the editor has focus (App's keydown bails for writable targets), and with focus elsewhere it can't match together with `actionCut` and cancel both.
- 2026-12-10, Tier 1 review fix (`getInsertStyle` on the empty last line): with the caret at the very end of the text right after a `"\n"`, the insert style is now the `"\n"`'s style instead of `{}`. The layout already sized that empty line with the `"\n"`'s style, so after Bold + Enter at the end the toolbar showed bold off and the first keystroke shrank a scaled line. Now layout, toggle state and typing agree, and bold carries onto the new line as in Docs/Word. Links still don't carry past their end.
- 2026-12-10, Tier 1 review fix (`adjustBoundTextSize`): §5.8 listed it as single-font because it "only runs on new or unstyled text", but it runs on the existing label whenever a container's type is converted, and that label can be styled. Its shrink loop measured the label without its styles, so a scaled label kept its size and its container grew instead. It now wraps and measures with `wrapTextElement` / `measureTextElement` over `originalText` and the styles (unchanged for unstyled labels, which still measure `text`).
- 2026-12-10, Tier 1 review fix (normalizing styled text on load and in the editor): restore kept `originalText` raw and normalized the styles against it, and the editor session took the normalized textarea value with those raw offsets, so CRLF, tabs or non-NFC text put the styles on the wrong characters (or flattened them) on the first edit. New `richText/remap.ts` has `normalizeStyledText` (line breaks, tabs, then NFC) and `normalizeStyledTextToNFC`, which re-key the styles one replacement at a time (a line break, a tab, a grapheme), as the transform.ts skeleton path does for tabs. Restore now stores styled text in that form (I4 holds after load; `text` gets the same normalization so it still aligns), the editor and `adoptFromScene` start from it for elements a host gives without restore, and the canvas style actions use the per-grapheme NFC instead of one diff. Unstyled text is untouched. The same file has `remapTextStyles`, the one-diff re-key the editor uses when a collaborator styled a text whose edit writes no styles.
- 2026-12-10, Tier 2 commit 1 (highlight order): §6 draws each line's highlights, glyphs and decorations in turn. Highlights are instead drawn for every line first, on the canvas and in SVG. A run's content area (ascender plus descender) can be taller than its line, so a highlight on line 2 drawn after line 1's glyphs would cover line 1's descenders. The geometry is unchanged; `getLineHighlightRects` and `getHighlightExtent` live next to the decoration constants in `richText/decorations.ts`.
- 2026-12-10, Tier 2 commit 2 (range color selection): a stroke color pick while editing colors a range only when _part_ of the text is selected. With all of it selected (the editor selects everything when it opens on a double-click) it stays a whole-element color, as at a collapsed caret, so a sticky note's ink and footer still follow the label and the existing behaviour is unchanged. A transparent pick on a range clears its color instead of making it invisible.
- 2026-12-10, Tier 2 commit 2 (I8 while editing): a whole-element color pick while editing first drops the range colors in the session (`removeStyleKeys`, also from the typing style), then runs today's path on the scene's elements, which the session has just written. Otherwise the session's next write would bring the ranges back. Besides the action and paste styles, the canvas eyedropper's stroke pick also strips range colors; any text whose `strokeColor` a pick changed, including a note's label that took the note's ink, loses them.
- 2026-12-10, Tier 2 commit 2 (stroke picker display): the picker shows the ink the text actually has: a single range color as itself, more than one (or a range color next to the base color, or next to another selected element's stroke) as the new `mixed` swatch. While editing it follows the selection through the style atom. Without range colors it shows exactly what it did before.
- 2026-12-10, Tier 2 commit 2 (paste styles): the strip §8 asks for landed in Tier 1 commit 10, so this commit adds no paste-styles change.
- 2026-12-10, Tier 2 commit 3 (highlight picker): `changeTextHighlight` lives with the toggles in `actionTextStyles.tsx` and goes through `applyTextStyleAction`, so a collapsed caret sets the typing style. A `null` or transparent color removes the highlight. Its fixed top picks are "none" then the background picker's light yellow, green, blue and red, with the background palette. In the full panel it sits under the toggles with its own heading; in the compact and mobile layouts it is its own compact item after the font family, not inside the text-properties popover (a color popover can't open inside another). Like the toggles it renders only with a text to style, and it is hidden, rather than disabled, on text with RTL characters, since `ColorPicker` has no disabled state. The eyedropper works through the picker's `onChange`; its live preview skips this type, as it does for the canvas background.
- 2026-12-10, Tier 2 review fix (paste styles on a note): the paste-styles strip only reached a label when the copied styles carried one. Styles copied from a label-less element and pasted on a note gave its label the note's new ink through `syncStickyNoteInk` but kept the range colors. Paste styles now also runs `stripRangeColorsOfRecoloredTexts` on its result, as the stroke pick does.
- 2026-12-10, Tier 2 review fix (stroke picker ink): the picker compared range `color` values, so an uncolored character counted as "no color" instead of its text's stroke, and a selected RTL text wasn't compared at all. It now works from each character's ink, its range color or else the stroke (new `getRangeInks` in `richText/styles.ts`), with RTL texts counted by their stroke. A red text with a red range, or a range-red text next to a stroke-red one, shows red, not mixed.
- 2026-12-10, Tier 2 review fix (top picks while editing): the full panel's color top picks give the focus back to the editor after a pick, as the popup's palette and the style toggles do. Otherwise a pick that makes no scene update (a highlight at a collapsed caret, or one that changes nothing) left the focus on the swatch and the next keys ran canvas shortcuts.
- 2026-12-10, Tier 2 review fix (search highlights): §5.8 didn't list the search menu, which placed its match boxes with the element's single font. On styled text the boxes now come from the element's layout: the line's `getLineX`, and the new `getLineOffsetX` in `richText/layout.ts`, which sums the runs before an offset and measures inside a run in its own font, with the line's own top and height.
- 2026-12-10, Tier 3 commit 1 (line boxes): the per-line heights, the shared baseline and the accumulated tops of §5.6 already landed with Tier 1 commit 5, which implemented the positioning whole; the canvas and SVG renderers draw every run at its line's baseline in its own size since Tier 1 commits 7 and 8. This commit adds the Tier 3 tests (mixed sizes on one line, accumulated tops, the strut, an empty line sized by its line break, a container growing, the sticky fit, corner resize, SVG baselines) and the "single-size on purpose" comments §11 asks for on the four lower bounds.
- 2026-12-10, Tier 3 commit 2 (canvas padding): the padding already grew with the largest run since Tier 1 commit 7 (`getRichTextCanvasPadding`). What changes is the italic term: it is a quarter of the largest _italic_ run's size, not of the largest run's, since only italic glyphs slant past their advance. A small italic word next to a large plain one no longer pads the bitmap by the large size, and a large italic run pads by its own size. Plain and unscaled text pad as before.
- 2026-12-10, Tier 3 commit 3 (which selection sizes a range): as with range color (Tier 2 commit 2), a size pick or shortcut sizes a range only when _part_ of the text is selected. With all of it selected (as the editor opens), at a collapsed caret, outside editing, and on text with RTL characters, it sizes the whole element as before, and the ranges keep their scale of it. The shared check is `getRangeStyleSession` in `actions/textStyleState.ts`; `getRangeColorSession` now calls it. A range pick changes neither `currentItemFontSize` nor history until submit (D13).
- 2026-12-10, Tier 3 commit 3 (shortcuts): Cmd+Shift+> / < on a range step its size through the picker's presets (16, 20, 28, 36) and past them by 10%, rounded, as the element-level shortcuts step. A mixed selection steps from its largest size up and from its smallest down (new `getFontScaleExtent` in `richText/styles.ts`), so it ends at one size. The scale stops at [0.25, 4]; a step past it changes nothing.
- 2026-12-10, Tier 3 commit 3 (picker display): the picker shows the selection's size (`(getBaseFontSize(el)) × fontScale`, no preset when mixed) only while a pick would size the selection; otherwise it shows the element's size as before, since that is what a pick changes. A stored scale is rounded to 1e-3, so a shown size within that rounding of a whole number is shown as that number and matches its preset (16 picked on a 28 base is stored as 0.571). `TextEditorStyleState` gains `partialSelection`, so the panel re-renders when the selection goes between part and all of the text even if the styles under it don't change; `TextStyleToolbarState` leaves it out.
- 2026-12-10, Tier 3 commit 3 (focus): in the full panel a range pick that changes nothing (a size clamped to the scale it already has) makes no scene update, which is what gives the editor its focus back, so the pick refocuses the editor itself, as the toggles and the color top picks do.
- 2026-12-10, Tier 3 commit 3 (`FONT_PREVIEW_TEXT_KEYS`): `"textStyles"` was already added in Tier 1 commit 10, so this commit doesn't touch it.
- 2026-12-10, Tier 3 commit 3 (what the textarea shows): the textarea has one font, so while editing every character shows at the element's size; the scaled sizes appear on the canvas on submit (the edited text is hidden from the canvas meanwhile, §9.2). The editor box is sized from the styled layout: after a range grows, the box is taller (and a free text's box can be wider) than the text in it, and a label's container grows at once. A sticky note refits at once, so its textarea's one font gets smaller to make room for a larger range. In a wrapping text (a label, a fixed-width text) the textarea wraps its one-size text at the box width, so its line breaks can differ from the canvas's until submit, and caret geometry stays the plain-font approximation (Tier 1 commit 11). The size picker shows the selection's size, which is the in-editor feedback until Tier 4 draws the runs.
- 2026-12-10, Tier 3 review fix (container minimum width): §11 left the lower bounds single-size because "larger runs only grow the box", but a container resize only grows a label's container in height, never in width, and its minimum width (`getApproxMinLineWidth` at the base font) wasn't on the list. Narrowing a container then left a label's larger run sticking out of both sides. The minimum is now the widest character at every size and weight the label's ranges have (each range's `fontScale` and bold; unstyled, the base font as before).
- 2026-12-10, Tier 3 review fix (line breaks and range size): the size display and the size shortcuts skipped every `"\n"`, as the toggles do, but a size pick writes the `"\n"`s too and an empty line takes its height from its `"\n"` (§5.6). A step up over a large empty line could shrink it, and a selection of only line breaks showed and stepped from the wrong size. For `fontScale` only, `getValueState` and `getFontScaleExtent` now count a `"\n"` that sizes an empty line (the first character, one after another `"\n"`, or the last character).
- 2026-12-10, Tier 3 review fix (click to caret): with range sizes, the plain-font approximation Tier 1 commit 11 left for caret geometry picked the line by dividing by one line height, so a click below a taller line opened the editor whole lines off. On text drawn styled, a click now takes its line from the drawn layout (each line's own top and height) and its offset from the run under it, measured in that run's font. The caret's on-screen bounds while typing stay the textarea's, which has one font, until Tier 4's hit-test.
- 2026-12-10, Tier 4 commit 1 (surface adapter): `applyBaseStyle` takes `TextEditorBaseStyle` (style keys to strings or numbers) rather than `Partial<CSSStyleDeclaration>`, since the editor assigns numbers (a unitless line height, zero margins) as `Object.assign` did. `setSelection` keeps the current direction when none is given, as the `selectionStart`/`selectionEnd` setters it replaces did. Besides `getTextEditorSurface(el)` the registry has `getTextEditorSurfaceOf(target)` (any node inside a surface, for event targets) and `findTextEditorSurface(document)`, which the caret helpers and the picker refocus use. App.wheel.ts keeps its textarea check (other textareas over the canvas) and adds the `closest(".excalidraw-wysiwyg")` one.
- 2026-12-10, Tier 4 commit 2 (mode switch): the library's default mode is `"textarea"`, so hosts keep today's editor until they opt in; commit 10 flips only excalidraw-app. `getTextEditorMode` returns the mode asked for, and the new `resolveTextEditorMode(document)` the one an editor gets (the capability check, `"onbeforeinput" in div`, lives there; the auto-fallback joins it in commit 9). Editors pick their surface through `createTextEditorSurface(document, mode)`; until the rich surface lands (commit 4), `"rich"` still gets the textarea.
- 2026-12-10, Tier 4 commit 3 (hit-testing): `richText/hitTest.ts` measures a caret's x from the start of its metric segment (the runs sharing a font), as `positionRichTextLines` places runs, so a caret across a color change sits where the canvas drew the glyphs. A line's dropped whitespace counts as caret targets (as in a textarea): a point past a soft-wrapped line's end gives the offset after it with `"upstream"` affinity. `getSelectionRects` paints an empty line inside a selection by its measured width (one space), and not the `"\n"` at a non-empty line's end.
- 2026-12-10, Tier 4 commit 3 (caret functions): this finishes the §9.2 early return left over from Tier 1 commit 11. On text drawn styled whose value is what was drawn, click-to-caret takes `getOffsetAtPoint` and the caret's on-screen bounds (keyboard zoom anchor, following the caret out from under the side panels) take `getCaretRect` with `"downstream"` affinity, the same rule as the plain path. A textarea can't show an upstream caret, so on the textarea surface a click past a soft-wrapped line's end keeps the old result: the line's `end`, before the dropped whitespace. The ad hoc styled click code of the Tier 3 review fix is replaced by the hit-test.
- 2026-12-10, Tier 4 commit 4 (DOM offsets): `domToOffset`, `offsetToDom` and `readDomText` read the DOM as it is rather than trusting each span's `data-start`, so that they also give the right offsets over a DOM the browser changed under us (an IME, autocorrect), which the reconcile needs. On our own DOM the result is the same. Line divs the surface rendered are remembered in a WeakSet; any other block in the root is one the browser made by splitting a line (it clones the div, attributes too), and counts as a hard line break before it. A `<br>` inside a line is a `"\n"` unless it's our sentinel or the last thing in its block (the browser's placeholder). At a run boundary `offsetToDom` gives the end of the run before it.
- 2026-12-10, Tier 4 commit 4 (rendering): `render(element, layout)` only draws when the element's `originalText` is the surface's text (the scene has caught up with the model); otherwise it is kept, and `setValue` draws it once the text gets there. Text the scene hasn't caught up with is shown plainly in its hard lines, and so is anything a full rebuild still can't show. A line whose content didn't change but whose offsets or alignment did is updated in place (its data attributes and padding) rather than rebuilt, so that typing on line 1 doesn't rebuild every line after it; only content goes into the per-line signature. A line's `padding-left` is `getLineX` within the root's own width (the editor's box), not the element's: the placement transform pins the box by its anchor, so this lands exactly where the canvas draws the line. The hang span has the base size. `render` takes an optional `{ isDarkMode }` for run colors and highlights, and `setSelection` an optional caret affinity, which click-to-caret now passes to the rich surface as the hit-test gives it. Caret geometry on the rich surface comes from `computeTextElementLayout`, styled or not, since that is what it draws. The rich root keeps `overflow: visible` and `white-space: pre` whatever the base styles say: it never wraps and never scrolls, so a caret reveal goes to the editor's box as before.
- 2026-12-10, Tier 4 commit 5 (beforeinput): the surface turns each `beforeinput` into an intent with the pure `surfaces/richInput.ts` (`getBeforeInputIntent`) and hands edits to the editor through `setHandlers({ onEdit, onHistory, onFormat })`; the editor gives them to the session's new `applyInputEdit`, which takes the edit as it is (no diff, so a replacement stays a replacement), normalizes the inserted text, re-keys the styles as typing does, puts the caret after it and commits, and then gives the surface the new value and selection. NFC is applied only once the text is styled, as the textarea session does, so unstyled text gets exactly what was typed (I6). Several target ranges are taken as one span. Word deletion without a target range never crosses a line break (a `"\n"` right before the caret goes alone) and follows `Intl.Segmenter`'s word rules (UAX #29 keeps `foo.bar` one word). Until the undo stack (commit 7) `historyUndo`/`historyRedo` are prevented and do nothing, and until commit 8 a plain-text paste is prevented with nothing inserted; an Excalidraw-element paste already works through the existing paste handler, which sets the surface's value. A `beforeinput` that can't be cancelled is left to the browser, for the reconcile (commit 6). The editor ignores the browser's own `input` events on the rich surface; its synthetic ones (indent, element paste) still sync the session from the surface's value.
- 2026-12-10, Tier 4 commit 6 (reconcile): the observer's records also say which of our lines the browser touched; those are rebuilt on the next drawing even if their content looks unchanged, and anything else the browser put in the root is removed. Mutations still pending when an input, a `setValue` or a `render` comes are reconciled first, synchronously, so that a later model change is never diffed against a DOM the model hasn't seen. A DOM that already shows the model makes no edit. Submit takes a composition under way, or a pending reconcile, first.
- 2026-12-10, Tier 4 commit 6 (composition): the style frozen at `compositionstart` is computed by the editor (from the session, its selection synced from the DOM first) and passed with the composition's single edit. A blur during a composition is handled by the surface's own blur listener, which runs before the editor's and ignores the editor's refocus meanwhile: otherwise the scene update that commits the composition would take the focus back and the blur would not submit.
- 2026-12-10, Tier 4 commit 6 (repairs): a failed invariant is repaired and counted in every environment; in dev it is logged with `console.error` rather than thrown, since a throw in the middle of an input would leave the editor broken while the repair already fixed it. §12.1 says "more than 3"; the session falls back after its 3rd repair (`MAX_RICH_SURFACE_REPAIRS`): `fallBackToTextareaEditor()` makes `resolveTextEditorMode` give the textarea to the editors opened after it, until `setTextEditorMode` is called again. The fallback for a thrown handler is left to commit 9.
- 2026-12-10, Tier 4 follow-up to commit 4 (selection on refocus): the editor gives the surface the focus after every scene update. Already focused, the rich surface now first takes the DOM's selection (where the user clicked or moved the caret natively, before any selection event ran), so the refocus never puts back an older one; a selection set while the root had no focus is kept until it is put into the DOM. A separate `fix` commit, since the planned commits are not amended.
- 2026-12-10, Tier 4 commit 7 (undo stack): the stack is `wysiwyg/editorUndo.ts` (`EditorUndoStack`), of `{text, textStyles, selection}` snapshots; undo puts back the selection before a step and redo the one after it. The session hands it every change it commits through a new `record` option, with the change's kind (the rich surface's edits give theirs from the `inputType`), so style actions while editing are steps too; only the rich editor gets one, the textarea keeps the browser's undo of its text. Consecutive deletes join as consecutive typing does (§12.5 only says a switch between the two starts a step). "No whitespace after a word" is read as: typed text that starts with whitespace right after a non-whitespace character starts a new step. A spellcheck replacement (`insertReplacementText`), a cut and an indent or outdent are each one step. Undoing back to no styles in a session that styled the text writes `textStyles: null` rather than leaving the key out: the update path can't remove the key, and leaving it out would keep the styles the scene already has. A text adopted from the scene (`followsScene`) clears the stack, whose steps were of the text it replaced.
- 2026-12-10, Tier 4 commit 8 (paste, copy and cut): the editor's paste handler takes every paste into the rich surface: it is prevented in the same tick, its `text/plain` is read before anything is awaited, and Excalidraw elements are pasted as their texts' `originalText` as in the textarea; the text goes to the session as one edit (one undo step) with the style typing there gets, in NFC once the text is styled, as typing is. Copy and cut are the surface's own listeners and write the model's slice (hard breaks as `"\n"`, nothing at a soft break). All three stop the event there: a copy's target is the span the selection starts in, which the canvas' copy doesn't take for an editor, so it would otherwise copy the selected elements. A copy or cut of a collapsed selection is left alone, as in a textarea (nothing is written; preventing it with no data could clear the clipboard). A cut's deletion goes through the same edit path as `deleteByCut`.
- 2026-12-10, Tier 4 commit 9 (pointer): clicks, drags, double- and triple-clicks stay the browser's; the surface reads the DOM selection they leave (on `selectionchange`, and before any input, refocus or drawing). A collapsed DOM caret at the end of a soft-wrapped line now keeps `"upstream"` affinity (`getDomPointAffinity` in domOffsets.ts), so a click past a wrapped line's end stays on that line when the editor later puts the selection back (it refocuses after every scene update), instead of jumping to the next line's start. Dragging the selected text is disabled (`dragstart` prevented, `-webkit-user-drag: none`), so a press inside a selection starts a new one. The wheel over any node of the editor already pans and zooms (commit 1's `closest` check), and the editor follows through its placement transform; a press inside it never reaches the canvas, and a focus that leaves it submits, as with the textarea. These are now covered by tests on the rich surface; nothing else needed changing.
- 2026-12-10, Tier 4 commit 9 (auto-fallback): every listener of the rich surface (and the mutation observer and its microtask) runs guarded, as do the editor's paste and undo for it: a handler that throws is logged with `console.error`, `fallBackToTextareaEditor()` gives the editors opened next the textarea, and the session goes on. Pending DOM mutations are dropped rather than reconciled (they may be the half of a drawing that threw), the editor gives the surface the session's text and selection (`onFailure`), and the DOM is redrawn whole from the model. The error is not rethrown, as with repairs: the model is always committed, so nothing is lost.
- 2026-12-10, Tier 4 (turning the rich editor on, until commit 10): the library's default stays the textarea. A host calls `setTextEditorMode("rich")` (exported from `@excalidraw/excalidraw`) before opening an editor. In excalidraw-app (`excalidraw-app/textEditorMode.ts`, run at startup), open the app with `?textEditor=rich` (with `pnpm start`, `http://localhost:3001/?textEditor=rich`); the choice is remembered in localStorage under `excalidraw-text-editor` for later loads, `?textEditor=textarea` switches back, and any other value (`?textEditor=default`) forgets it. Setting it by hand works too: `localStorage.setItem("excalidraw-text-editor", "rich")` in the console, then reload. The mode applies to editors opened after it; an auto-fallback in the page lasts until the mode is set again (a reload).
- 2026-12-10, Tier 4 review fix (direction): §12.2 gave each RTL line's span `unicode-bidi: plaintext`, so every wrapped line took its own direction, while the canvas draws all of an element's lines in one, from its first strong character (`isRTL(element.text)`). The rich root now gets `dir` from `isRTL` of its text, for every path, and the spans no bidi property. It is never left to inherit the page's direction either: an RTL UI language sets `dir="rtl"` on the document, which reordered LTR lines' trailing punctuation and their dropped whitespace.
- 2026-12-10, Tier 4 review fix (plain lines' wrap whitespace): the plain path (RTL text, text that doesn't align) drew each line as one span from its start to `hangEnd`, aligned by `text-align`. Under `white-space: pre` the whitespace dropped at the wrap took room in the line, so centered and right-aligned lines sat half or a whole space off the canvas, which draws them without it. That whitespace is now its own `.rt-hang` span, absolutely positioned so it stays out of the line's alignment; it is still in the DOM, so the offsets and the text read back are unchanged. The layout path keeps its in-flow hang: its lines are placed by padding from the left, so the hang never moves them.
- 2026-12-10, Tier 4 review fix (caret bounds in the textarea): Tier 4 commit 3 gave the caret's on-screen bounds the hit-test's `getCaretRect` on both surfaces. The textarea shows every line in the base font while the canvas hides the edited text, so on styled text with scaled runs the keyboard zoom anchor and the check for a caret under the side panels used a line the user doesn't see, whole lines off. The bounds take the styled layout only on the rich surface, which draws it; the textarea keeps the plain-font path, as before commit 3. Click-to-caret keeps the hit-test on both, since a click lands on what the canvas drew.
- 2026-12-10, Tier 4 review fix (merged lines): §12.4 puts a `"\n"` after a line when its `data-hard` is `"1"`. When the browser merges a line into the one before it (a non-cancelable Android backspace, an IME over a selection across lines), the surviving div keeps its own flag, though the merged block now ends where the absorbed line ended, so a hard break moved or was lost. `markRenderedLine` now also remembers the line each leaf was rendered in, and a block takes the break of the line its last leaf came from; a block with none of our leaves goes by its own div as before.
- 2026-12-14, Tier 5 commit 1 (which items Enter continues): `listMarker.ts` exports `getLineListMarker` (one hard line's marker), `isListOrdinalInRange` and `renumberListLineMarker`, built on the duplication parser and `renumberListMarker`; the editing logic is the pure `richText/lists.ts`. Only bullets (`• `, `- `) and numbers with `.` or `)` count, after any indentation and followed by at least one space, so `1.5 m`, `e.g.`, `a.` and `I.` never start a list. The duplication cap (42) still decides whether a number starts a list on its own (`2024. was a year` + Enter is a plain line break), but a number past it counts when the lines before it count up to it from one that doesn't, so item 43 of a long list continues; renumbering has no cap.
- 2026-12-14, Tier 5 commit 1 (Enter): the textarea takes Enter on `keydown` and the rich surface on its `insertParagraph`; Shift+Enter (`insertLineBreak` in the rich surface) and an IME's Enter stay plain line breaks, as does Enter with the caret inside a marker or the spaces after it. A selection is replaced by the line break and the new marker. The numbered items after the new one (same style and indentation, skipping more deeply indented lines, up to any other line) are renumbered. Enter in an empty item clears the whole line, indentation too (no outdent to a parent level, which would need the parent's number), and the numbered items after it count on without it, as Google Docs numbers a list a paragraph interrupts. The session's new `continueList` applies the edits in order, writes the text back into the editor (no `input` event needed), commits, and is one step of the rich editor's undo stack.
- 2026-12-14, Tier 5 commit 1 (styles on Enter): the `"\n"` inherits as any typed line break; the new line's indentation, marker and the spaces after it each take the style of the same part of the item's own prefix, and renumbered numbers the style of the number they replace (so a bold or scaled marker stays so). Typing after the new marker gets the style of the item's text at the caret (the caret's typing style if it had one; the text's first character when the caret was at its start; links don't carry on), set as the session's typing style, including an empty one, so a plain item after a bold marker types plain.
- 2026-12-14, Tier 5 commit 2 (what a toggle acts on): every hard line the selection touches, but a line it only reaches the start of; with a collapsed caret, its line; outside editing, every line of each selected text, label and sticky note label. Blank lines are left out unless there's nothing else (a caret on an empty line gets a marker to start a list on). When every line left is an item of the type, the markers and the spaces after them are removed; otherwise every line becomes one: other markers are converted, bullets of the same type (`- ` too) are kept as they are, and numbers are made to count 1..n per indentation level, a numbered marker keeping its `.` or `)`. Over several selected texts the action decides once for all of them (`getListToggleEdits` takes `remove`), so a mixed selection becomes all lists (D22).
- 2026-12-14, Tier 5 commit 2 (styles and selection): a new marker takes the style of its line's first character without its link, underline, strikethrough or highlight (a bold or scaled line gets a bold or scaled marker, and no underline runs under it); a converted or renumbered one the style of the marker it replaces. The edits are per line, in descending order, so the session and `applyListEdits` re-key the styles one line at a time. While editing, the selection is mapped through the edits with "after" bias: a selection that started where a marker went starts after it, so toggling again acts on the same lines.
- 2026-12-14, Tier 5 commit 2 (state, RTL and the panel): `TextEditorStyleState` and `TextStyleToolbarState` gain `bulletList` and `numberedList` (`getListToggleState` over the selection's lines while editing, over every selected text otherwise), shown as tri-state `aria-pressed` like the style toggles. Lists are plain text, so they work on text with RTL characters (D12 doesn't apply): their buttons are never disabled, and RTL texts count in their state. The two buttons sit in the same row as the four style toggles (`TextStyleToggles`), so the full, compact and mobile layouts all get them through bold's `PanelComponent`. Outside editing, a toggle is one history entry (IMMEDIATELY); it re-wraps labels and fixed-width texts, refits sticky notes, and keeps a free text anchored by its alignment as a font size change does. While editing it goes through the session (`toggleList`), which writes the text back into the editor and is one step of the rich editor's undo stack (D13). The shortcuts match `event.code` (`Digit8`, `Digit7`; new `CODES.EIGHT`/`SEVEN`), since Shift turns the key into `*` and `&` on most layouts.
- 2026-12-14, Tier 5 commit 3 (checklists): not in the original plan; added to §13 and §14, decision D23. `getLineListMarker` also returns `checklist` markers (with `checked`), so Enter, the toggle and their tests share the list code: Enter always continues with `☐ ` (a new item is unticked), the toggle inserts `☐ ` and keeps the ticks of boxes already there, and converting a checklist to bullets or numbers drops them. Ticking is `getChecklistTickEdits`: the items on the lines a range touches, all ticked unless they all are, then all unticked; each box is replaced by the other one in its own style, so no offset moves and the selection stays.
- 2026-12-14, Tier 5 commit 3 (click to tick on the canvas): with the selection tool and no modifier key, a press on a box of the topmost text, label or sticky note label under the pointer (`getChecklistBoxAtPoint`, the box character's own glyph box in the element's layout) ticks it with the `tickChecklistItem` action, one history entry, and returns before anything else of the press: no selection change, no drag, no editing. A transform handle of the selection wins over a box under it, and a box can't be used to drag its text (press anywhere else on it). Each press of a double-click ticks, so a double-click on a box flips it twice and never opens the editor. Not in view mode, on a locked element or a locked label's container, or on text with RTL characters (it has no layout to hit-test; Cmd/Ctrl+Shift+Enter in the editor still works there). The pointer-move check (a hand cursor over a box) first asks whether any text of the scene has a box, cached by scene version, so scenes without checklists pay nothing more per move. The ticked text is re-measured like a toggled list, since the two glyphs may not have the same advance in the fallback font.
- 2026-12-14, Tier 5 commit 3 (ticking while editing): Cmd/Ctrl+Shift+Enter ticks the items the selection touches, on both surfaces, through the session (`tickChecklist`, one step of the rich editor's undo stack, one history entry with the rest of the edit on submit); with no checklist item there it submits, as Cmd/Ctrl+Enter does. Only the rich surface ticks on a click on a box (a `mousedown` it prevents, so the caret and focus stay), as it draws the element's layout; the textarea shows plain text and has only the shortcut.
- 2026-12-14, Tier 5 review fix (renumbering across blank lines): Enter renumbered the items after a new one up to the first blank line, while ending an empty item leaves a blank line that the items after it count on across. Enter after the first item of `1. a`, blank, `2. b` then made two items numbered 2. Renumbering now skips blank lines as it skips nested ones, and stops only at a non-blank line that isn't an item of the same style and indentation. So two numbered lists with only blank lines between them count as one when Enter renumbers.
- 2026-12-14, Tier 5 review fix (toggles on part of a list): the toggles counted every selection from 1 and left the items after it alone, so taking item 2 out of a three-item list gave `1. a`, `b`, `3. c`, and numbering the line after a list gave it 1. Now (D24) a level the selection opens counts on from the numbered item just above it at that level, past blank and more deeply indented lines (from 1 when the line above at that level isn't a numbered item, or a less indented line comes first). After the toggled lines, at each level where a toggled line was or is numbered, the numbered items that follow are renumbered: on from the toggled lines, or without the ones no longer numbered, as Enter in an empty item counts on without it. A nested list under a toggled line still starts at 1 under it. Toggles that number nothing (bullets to checklists, say) renumber nothing, so two lists a bullet kept apart stay apart.
- 2026-12-14, Tier 5 review fix (the textarea's undo): the textarea keeps the browser's own undo (Tier 4 commit 7), but Enter in a list item, the toggles and the tick wrote their result with `textarea.value = …`, which empties that undo history in Chromium and WebKit: after one Enter in a list, Cmd/Ctrl+Z could take back nothing typed before it. A list command's write-back is now `undoable`: the textarea selects the one span that changed and types over it with `document.execCommand("insertText")` (`"delete"` for a removal), which the browser's undo takes back as one step. The `input` event that fires is ignored, as the session made the change. Without focus or `execCommand` (jsdom) the value is set as before. Checked in Chromium 156: typing, an Enter written this way, then typing again undo one by one and redo; with the value set from script, undo stopped at the write. Not checked in Safari. Tab and Shift+Tab, and the NFC write-back, still set the value.
- 2026-12-14, Tier 5 review fix (typing at an item's start): a toggle gives a new marker no underline, strikethrough, highlight or link, and typing at the start of an item's text inherited from the character before it, the marker's space, so a letter typed before an underlined item's text wasn't underlined. Enter already took the text's first character there. Now, without a typing style, a collapsed insert at an item's `contentStart` (with text after it on the line) gets the style of that first character, without its link (new `getListItemInsertStyle` in `richText/lists.ts`). The session uses it for typing on both surfaces, for the style an IME composition is frozen with on the rich surface, as the base a style shortcut at the caret changes, and for what the toolbar shows at that caret.
- 2026-12-14, Tier 5 review fix (ending a list's undo step): Enter in an empty item, which removes its marker and types no line break, was recorded as typing a `"\n"`, so a quick second Enter to leave a list joined the first one's step (whitespace typed after whitespace) and one undo took back both. `getListEnterEdits` now says when it ended the list (`endsList`), and the session records that as a step of its own (`other`).
- 2026-12-14, Tier 5 review fix (Backspace at an item's start): §13 didn't say, and Backspace right after a marker deleted its space only, leaving a glyph glued to the text (`•abc`, `☐abc`) that was no longer an item, so Enter, the toggles and ticking stopped treating it as one. Now Backspace with a collapsed caret at an item's `contentStart` removes the marker and the spaces after it, keeping the indentation, as one step, and the numbered items after a numbered one count on without it (D24). The textarea does it on `keydown` (plain or Shift+Backspace, not composing), the rich surface on `deleteContentBackward`; anywhere else Backspace deletes as before. In the rich editor's undo stack it is a step of its own.
- 2026-12-14, Tier 5 review fix (Tab on numbered items): §13 left Tab and Shift+Tab as plain 4-space indents, so `1. foo`, `2. bar` with Tab on the second line gave a nested list starting at 2, and Shift+Tab on a nested item left its old number at the outer level, while the toggles count each level from its own start. Now (D24) after an indent or outdent the numbered items among the moved lines are renumbered at their new level, on from the numbered item just above them there (else from 1), and the numbered items after the moved lines count on at both their old and new levels (new `getListReindentEdits` in `richText/lists.ts`). Only numbers change, each keeping its style; the session takes the edits with the indent's, as one step. Lines that aren't numbered items indent as before.
- 2026-12-14, Tier 5 review fix (what a press on a box gives way to): the press checked only the selection's transform handles before ticking a box under it, while the hover checked the text auto-resize handle, an ellipse arc's sides and scrollbars first, so a press on a wedge's side or on the selected arrow's end point handle over a box ticked the box instead. One rule now decides for the hover's hand cursor, the press and the double-click (`getChecklistBoxUnderPointer` in App.tsx): the text auto-resize handle, a scrollbar, an ellipse arc's side, a transform handle of the selection and a point or segment midpoint of the selected linear element all win over a box.
- 2026-12-14, Tier 5 review fix (tick on release): a box ticked on `pointerdown`, so the first finger of a pinch or two-finger pan that landed on one ticked it, a history entry sent to collaborators. A press on a box now only arms the tick (`pressChecklistBox` in App.text.ts) and is swallowed as before (no selection, drag or editing). The box ticks on that pointer's `pointerup`, if it moved no more than the drag threshold (10px), if no other press came meanwhile (any `pointerdown`, a second finger's included, or a `pointercancel` forgets it), and if the press point is still on a box of the same element. This applies to every pointer type, so a press dragged off a box ticks nothing either.
- 2026-12-14, Tier 6 commit 1 (how a link looks): a range with a `link` and no `color` is drawn in `TEXT_LINK_COLOR`, the stroke picker's blue (`#1971c2`), and underlined with the same rectangle as `underline` (one rectangle when it is underlined too); in dark mode both go through `applyDarkModeFilter` like any ink. A link with a color of its own keeps that color and is underlined only when it says so, so a user can restyle a link. The stroke picker's ink display (Tier 2) doesn't count the link color, which is a look, not a color the text was given. Glyph pieces (Tier 1 commit 7) are also split where the link changes, so every link is a `<tspan>` of its own in SVG.
- 2026-12-14, Tier 6 commit 1 (which hrefs are written): the SVG `<a>` gets `toSafeTextLinkHref(link)` (new in common/url.ts): `toValidURL`'s URL, kept only for `http:`, `https:` and `mailto:`. Stored links already went through `normalizeLink`, which lets `ftp:`, `file:` and bare `www.example.com` through; those are drawn as links but get no `<a>`, and a script link stored by some foreign writer is never written. The href is set as an attribute, so serializing escapes it.
- 2026-12-14, Tier 6 commit 1 (an element that links as a whole): its `<a>` wraps the text's `<g>` (staticSvgScene.ts, unchanged), and an SVG `<a>` can't hold another, so its runs' links get no `<a>` of their own in SVG; they are still drawn as links.
- 2026-12-14, Tier 6 commit 1 (helpers): `getLinkRangeAt(styles, offset)` in `richText/styles.ts` gives the extent of the link at an offset (the touching ranges with the same link, which may differ in other keys), and `getTextLinkAtPoint` in `richText/hitTest.ts` the link drawn under a point: a non-hanging run whose advance and line box hold it, as the canvas draws it. Commit 2 uses them for Cmd/Ctrl+click and the link action.
- 2026-12-14, Tier 6 commit 2 (the link editor): §13 says the action "prompts for a URL". It opens an inline popover (`components/TextLinkEditor`), styled as the element link editor (its `excalidraw-hyperlinkContainer` input and trash button), above the linked range while editing (the first line of it, from the layout), else above the first selected text. Its state is a jotai atom (`textLinkEditorAtom`), not appState, so no appState snapshot changes. Enter links, Escape or a focus that leaves it cancels, the trash button (shown when there is a link) or an emptied input unlinks. Input goes through `parseTextLinkInput` (common/url.ts): a bare `example.com/a` gets `https://`, `name@example.com` gets `mailto:`, and the result must pass `toSafeTextLinkHref` (http, https, mailto); anything else (`javascript:`, `data:`, `ftp:`, text that isn't a URL) shows an error and the popover stays open. The stored link is that safe URL (a `/path` becomes absolute, as element links are).
- 2026-12-14, Tier 6 commit 2 (what the action links): while editing, the selection; at a collapsed caret, the whole link it is in or at either end of (`getLinkRangeAt`, so the trash button removes all of it), else the word it is in or at (`getWordAt` in `surfaces/richInput.ts`, never across a line), else nothing. Outside editing, all of every selected text and label (`applyTextStyleAction`, one history entry, nothing re-measured as a link is a paint key). Never on text with RTL characters (D12): the button is disabled there like the style toggles. The button sits after the list toggles in the same row (bold's `PanelComponent`), pressed when what it acts on has one link, "mixed" over several; `TextEditorStyleState` and `TextStyleToolbarState` gain `link`.
- 2026-12-14, Tier 6 commit 2 (the editor keeps editing): the popover takes the focus from the text editor, which would submit on that blur. The editor's blur handler now ignores a focus that goes into the popover (`TEXT_LINK_EDITOR_CLASS`), and its scene-update refocus leaves the focus there as it does for the properties popovers. Linking goes through the session's new `setLink(start, end, link)`, one step of the rich editor's undo stack and, as other mid-edit styling (D13), part of the one history entry captured on submit. Closing gives the editor the focus back with the linked range selected; a click on the canvas still submits the editor as before.
- 2026-12-14, Tier 6 commit 2 (opening on the canvas): `App.text.getTextLinkAtPosition` hit-tests the topmost text or label under the pointer (un-rotated into its own box) with `getTextLinkAtPoint`, with the selection, lasso or hand tool or in view mode, not while editing, and only in scenes that have a text link (cached by scene version, as checklist boxes are). The same handles and scrollbars a checklist box gives way to win over a link (`isPointerOverSelectionHandles`, shared). A Cmd/Ctrl press (without Shift or Alt) on a link is checked before panning, so it works in view mode and with the hand tool, and does nothing else; it opens on the release if the pointer moved no more than the drag threshold and no other pointer joined. A Cmd/Ctrl double-click on a link doesn't open the editor. The open itself is the element link code moved into `App.openLink`, and `App.openTextLink` adds the http(s)/mailto check. Not in the non-interactive "links only" mode (`interaction.enabled.links`), whose pointer handling only knows element links.
- 2026-12-14, Tier 6 commit 2 (hover): hovering a link shows its URL in the element links' tooltip (`showTextLinkTooltip` shares its delay and ownership with `showHyperlinkTooltip`), above the link's box on the hovered line; "Go to target element" for an element link, as for elements. The hand cursor shows only with Cmd/Ctrl held, and follows pointer moves (pressing the key without moving doesn't change it until the next move).
- 2026-12-14, Tier 6 commit 2 (rich surface): link spans get the link color and an underline as the canvas draws them (a link with its own color keeps it), and the URL as their `title`, which the browser shows as a tooltip. A Cmd/Ctrl `mousedown` on a link opens it there, at the press rather than the release, because the press has to be prevented to keep the caret where it is; the cursor is a hand over a link with Cmd/Ctrl held. The textarea shows plain text and has no link clicks; links are opened from the canvas.
- 2026-12-14, Tier 6 commit 2 (typing at a link's end): nothing new was needed: `getInsertStyle` already drops a link the character after the caret doesn't have (§4), so typing at a link's end keeps its other styles but not the link, while typing inside it joins it. Tested on both surfaces.
- 2026-12-14, Tier 6 commit 3 (where it lives): copy, paste and the HTML reader are `packages/excalidraw/richTextClipboard.ts`; the private type is `MIME_TYPES.excalidrawRichText` (`application/vnd.excalidraw.richtext+json`, `{text, textStyles}`). Pasted styles go through `normalizeTextStyles` (sanitize, clamp, drop unsafe links) and `normalizeStyledText` (line breaks, tabs, NFC) before the session sees them, whichever format they came from. The session's new `pasteText` inserts them with `applyStyledTextEdit` (new in `richText/styles.ts`: `applyTextEdit` with ranges for the inserted text instead of one style), commits one undo step and writes the text back (undoably in the textarea). The rich surface's copy asks the editor for the data through a new `getClipboardData` handler. Excalidraw elements pasted into the editor now keep their texts' styles too (`concatTextStyles`), which §13 didn't ask for but follows from D27.
- 2026-12-14, Tier 6 commit 3 (the textarea): it takes plain text only, so a paste that carries styled rich text is prevented in the same tick and the session inserts it; any other paste is still the browser's, as before. Its copy and cut are taken only for styled text (D28); a cut then deletes through the session. The rich surface already took every paste, copy and cut (Tier 4 commit 8).
- 2026-12-14, Tier 6 commit 3 (Cmd/Ctrl+Shift+V): the editor notes the shortcut on its own keydown (the canvas' `IS_PLAIN_PASTE` flag is set by the canvas' keydown, which an editor's key may never reach) for the paste right after it. A plain paste in the rich surface inserts `text/plain` as typing does; in the textarea it is the browser's plain paste. The TODO in App.clipboard.ts is resolved: elements pasted plain lose their texts' `textStyles` and are laid out again plain (`refreshTextDimensions`); a sticky note's label is laid out alone, not refitted with its note.
- 2026-12-14, Tier 6 commit 3 (reading HTML): `DOMParser` gives an inert document (no script runs, nothing loads), which is only walked, never put in the page; `<script>`, `<style>`, `<head>`, media and form controls are skipped, comments too (Word's `<![if …]>`). Inline styles are parsed from the attribute text, so every browser reads them alike; a tag's own look (`b`, `h1`, `th`…) comes first and the inline style overrides it, which is what keeps Google Docs' outer `<b style="font-weight:normal">` from bolding everything. A decoration can't be taken off by an element inside it, as in CSS. Links are kept only when the `href` is an absolute http(s) or mailto URL that passes `toSafeTextLinkHref`; inside a link its own color and underline are dropped, so a pasted link looks like ours (Docs sends `#1155cc` and an underline). Colors are stored as hex where they can be (`rgb()` converted). Black text is no color, white or transparent backgrounds no highlight; when all of the text is in one gray (Notion's `rgb(55, 53, 47)`, a dark theme's near-white), that gray is the page's text color and isn't kept, but one real color all over is. Sizes: `em` and `%` are relative to the size around them, `px`/`pt` absolute; the text's own size is the one most of its characters have, so Docs' 11pt body is 1 and its 20pt heading 1.818; then clamped by the sanitizer (0.25 to 4). Whitespace collapses as in HTML; `pre`, `pre-wrap` and `<pre>` keep it; non-breaking spaces become spaces, and a line of nothing but them (Word's `<o:p>&nbsp;</o:p>`) is an empty line. Blocks start and end lines without ever doubling them; `<br>` always breaks; Chrome's trailing `Apple-interchange-newline` break is dropped. List items get `- ` or `N. ` (from `start` and `value`), four spaces per level (from `aria-level`, as Docs writes it, else the nesting); the task asked for `- ` rather than D22's `• `, and both are list items to Tier 5. Word's lists are paragraphs with `mso-list`: their `mso-list:Ignore` marker text becomes `- ` or its number. Table cells are a space apart, rows on lines. HTML without any style after this pastes as before (its `text/plain`), on the canvas too.
- 2026-12-14, Tier 6 commit 3 (writing HTML): `<meta charset="utf-8"><div style="white-space: pre-wrap;">…</div>`, each piece escaped, line breaks as `<br>`, `fontScale` as `em`. A color goes into the `style` attribute only if it matches a strict pattern (hex, a name, `rgb()`/`hsl()` of numbers), so a foreign range color can't end the declaration or the attribute; only safe hrefs are written. Our HTML reads back into the same text and ranges.
- 2026-12-14, Tier 6 commit 3 (the canvas): `parseClipboard` adds `richText` (our type, else styled HTML) to `ClipboardData` unless the paste is plain, and the text branch of `insertClipboardContent` creates the text element from it, trimmed with its styles and laid out with them (`measureTextElement`/`wrapTextElement`, which are the old calls for unstyled text). Everything before that branch (images, elements, a spreadsheet, Mermaid, embeddable URLs) still reads `text/plain` and wins as before. An existing rich surface test pasted `text/plain` with `<b>bold</b>` HTML and expected the plain text; HTML is now preferred, so that test's HTML is unstyled.
- 2026-12-14, Tier 6 fixes (list levels in pasted HTML): a pasted list item is indented at most 8 levels (32 spaces), whatever its `aria-level`, Word's `mso-list: … levelN` or its nesting says: those numbers aren't shown by the page, and an unbounded one made a text of millions of characters (or threw). `getRichTextFromClipboard` also catches anything reading a paste throws, and the paste then goes on as plain text.
- 2026-12-14, Tier 6 fixes (which colors are stored): §8's sanitizer kept any short string as a range `color` or `highlight`, and the rich surface writes them into a span's `style` attribute, so a color like `red;background-image:url(…)` from our MIME type, a file or a collaborator added declarations (a request to any URL, an overlay). Now only a plain CSS color is kept (`isSafeTextStyleColor` in `richText/styles.ts`: a hex, a name, or `rgb()`/`hsl()`/`hwb()`/`lab()`/`lch()`/`oklab()`/`oklch()` of numbers, never `;`, `:`, quotes or nested parentheses), by restore and by every paste, and the rich surface and the HTML writer check it again before writing one.
- 2026-12-14, Tier 6 fixes (which links open in this tab): `openLink` opens a local link in this tab, and `isLocalLink` (common/url.ts) called a link local when it merely contained the origin or started with `/`, so a pasted text link like `https://evil.example/?https://excalidraw.com`, or `//evil.example`, replaced the app's tab. It now parses the link and compares its origin. This changes element links too, which shared the check (and the `target` of the element link popup's anchor).
- 2026-12-14, Tier 6 fixes (the page's own colors): the reader dropped a gray only when all of the text was in it, and a link (whose color isn't kept) or black text (which is no color) counted as another color, so a gray sentence with a link in it (GitHub, MDN, Wikipedia) kept its gray, and a dark theme kept its near-white. Now the color most of the visible text outside links is in (black counting as the default it is) is the page's when it is a gray, black or white, and is dropped; other colors are kept. The background most of the text is on is treated the same way when it is a gray or black, so a dark theme's page background isn't kept as a highlight either (it was, even without a link, leaving black text on it). A gray word in black text, or a gray highlight on some of the text, is still kept.
- 2026-12-14, Tier 6 fixes (whitespace a styled HTML paste kept): a styled HTML paste is pasted as the reader's text, not `text/plain`, so whatever the reader did with whitespace differed from the same paste without styles. Two cases changed. First, a space at the very start or end of the fragment was dropped as if at a line's edge, so " is <b>very</b> good " pasted after "This" ran into it; the fragment's edges are now inline, and its leading and trailing collapsed space is kept (once), unless the paste's `text/plain` has no whitespace there. Second, blocks never doubled a line break, while browsers write `<p>` paragraphs and headings into `text/plain` with a blank line between them, so a paste's paragraphs ran together only when something in them was styled. The reader now takes `text/plain` (`parseHTMLToRichText(html, plainText)`) and adds the blank lines it has between the lines read, when both have the same lines (as many, each ending in the same character), never removing any. Google Docs and Word write single breaks there, and are unchanged. Without a `text/plain` the reader breaks lines as before.
- 2026-12-14, Tier 6 fixes (removing a link from partly linked text): the link editor showed its trash button, and unlinked on an emptied input, only when all of its target had one link, so a selection with one linked word in it, or a selected text with one (the canvas action always takes all of it), had no way to unlink. `TextLinkEditorState` now also has `hasLink` (any character of the target has a link, from `hasLinkInRange` in `richText/styles.ts`), which shows the trash button and lets an emptied input unlink all of the target; its input still shows a link only when all of the target has the same one.
- 2026-12-14, Tier 6 fixes (one link a click): the canvas' pointerup opened a pressed text link and then went on to the element link click, which in view mode takes a press anywhere on an element with a link (and the hover had found it), so a Cmd/Ctrl+click on a text link of a text, or a label, with an element link of its own opened both. A release of a text link press now ends there (`App.text.isTextLinkPress`), and a Cmd/Ctrl hover over a text link forgets the hovered element link.
- 2026-12-14, Tier 6 fixes (Cmd/Ctrl presses on a link, D29): commit 2 made a Cmd/Ctrl press on a text link do nothing but open it, which took the documented Cmd/Ctrl+click deep select and Cmd/Ctrl+drag from every linked character (a linked word of a grouped text couldn't be deep-selected, nor a box selection started on it). The press now goes on into the normal pointerdown flow, so it selects (deep), drags or box-selects as it would off the link, and the link still opens on a release that didn't drag. A checklist box under a link is left to the link (one press doesn't do both). The canvas test that asserted "not selected" now asserts the selection a Cmd/Ctrl+click gives.
- 2026-12-14, Tier 4 commit 10 (rich editor on by default in excalidraw-app): §15's manual checklist was run in Chromium only, as a 77-check Playwright script (editor vs canvas pixel overlay within 1px at 50/100/250% zoom, wrapped labels, mixed sizes, dark mode, CJK IME through CDP composition events, 260 random keystrokes, paste, undo/redo, drag/double/triple-click selection, word and line deletes, vertical arrows across mixed line heights, rotated text, lists, checklist ticking, links, HTML and Google Docs paste, XSS pastes). All passed, with no repairs and no fallback. Safari, Firefox, iOS and Android were not tested because no such browser was available. The app now defaults to the rich editor; `?textEditor=textarea` (remembered) brings the textarea back and `?textEditor=default` forgets the choice. The library's own default stays the textarea, so hosts and the existing tests are unchanged. Recorded as D30.
- 2026-12-14, review fixes (Cmd/Ctrl+Shift+X on the canvas): strikethrough's shortcut now works on a selected text or label on the canvas too, like bold, italic and underline, and as the help dialog lists it. It was editor-only because §18 expected it to collide with `actionCut`, but `onKeyDown`'s CapsLock proxy upper-cases the key whenever Shift is held, so `actionCut`'s `event.key === "x"` never matches Shift+X: the canvas shortcut did nothing.
- 2026-12-14, review fixes (`normalizeStyledText` in one pass): it re-keyed the styles one replacement (a tab, a line break, a non-NFC grapheme) at a time, each a whole-text rebuild, `normalizeTextStyles` and grapheme segmentation, so pasting a tab-indented styled file (VS Code copies with colors) or restoring one took seconds (quadratic). The replacements are now applied in one pass that maps the range offsets through all of them and normalizes once. The result is the same, except that a lone `"\r"` before a `"\r\n"` no longer moves a style boundary: one at a time, it briefly formed a `"\r\n"` grapheme with the folded `"\n"`.
- 2026-12-14, review fixes (`normalizeTextStyles` against hostile input): its sweep assigned every range to every segment it covered, and copied every kept unknown key along, so N nested ranges cost O(N²) time and, with a distinct unknown key each, O(N²) stored properties (a 34 KB `textStyles` restored to 8.8 MB, and a few thousand ranges ran out of memory), on restore, every collaborator's broadcast, imports and the private clipboard. The sweep now resolves each key once over the segments (a "next unpainted segment" pointer, last range wins, `Object.assign`'s key order kept), which is O(keys × (ranges + segments)). D19's unknown keys are now bounded: at most 8 distinct ones over all the ranges (the first ones met), names up to 32 characters, values up to 256 characters as JSON (functions and the like dropped). Known keys are unchanged.
- 2026-12-14, review fixes (pasting from a dark theme): the HTML reader dropped a dark page's background and its one most common gray, but kept every other color, so code copied from VS Code or GitHub in a dark theme kept its pastel syntax colors (and its own light default, when another color was more common) and pasted nearly invisible on the canvas. When most of the pasted text is on a dark background (relative luminance under 0.2) or in a light color (over 0.5), `resolveRunStyles` now keeps no color and no highlight at all; bold, italic, sizes and links stay. Light-theme pastes are unchanged.
- 2026-12-14, review fixes (undo after a collaborator's text change): `ElementsDelta` applies only the keys a delta recorded, and a style change records only `textStyles`, so undoing it after a collaborator edited the text wrote the old ranges over the new text (bold moved from "world" to "ello ", or past the end of a shorter text), and broadcast that. A delta that changes a styled text's `originalText` or `textStyles` now records both (`pairTextWithStyles`), and applying it (`applyTextWithStyles`) keeps the pair consistent: a style change (the same `originalText` on both sides) leaves the text alone and re-keys the styles it restores to the current text (`remapTextStyles`, dropping its wrapped `text` if that text changed); a text change restores the text with the styles it had, whole (a concurrent style change on that text is lost, as whole-element last-writer-wins loses one); a text change of an unstyled text re-keys a collaborator's styles to the text it restores. Unstyled texts record what they did before.
- 2026-12-14, review fixes (a list pasted into a list): the HTML reader writes a marker before each list item, and `pasteText` inserted that as it was, so a styled list pasted into an empty checklist item gave `"☐ - one\n- two"`, into an empty numbered item a second marker and numbers out of order (`"2. 1. x\n2. y\n3. b"`), and mid-line a marker in the text. A styled paste now goes through `fitPastedListItems` (`richText/lists.ts`): mid-line or at an item's text, the first pasted line's marker isn't pasted; in an item, the pasted items at the first one's indentation become items of that item's list (its marker, type and indentation, a pasted checklist item keeping its tick), and deeper ones are re-indented with them. Then, as D24 asks of every list edit, the numbered items from the paste's first line on are renumbered (`getListPasteRenumberEdits`). A list pasted at the start of a line, or of the text, keeps its markers (it is a list there); plain pastes are unchanged (their text is pasted as it is, markers and all).
- 2026-12-14, review fixes (styles edited by older clients, documented, not fixed): a client without rich text (an older excalidraw.com tab in the same room, or a host pinned to an older `@excalidraw/excalidraw`) keeps `textStyles` as an unknown key (`restoreElementWithProperties` spreads the element) but changes `originalText` without re-keying it. A new client's `restoreTextStyles` only clamps the ranges to the new text, so they land on whatever characters now sit at those offsets: typing "Hey, " before a bold or linked "world" moves the bold, or the link, to "ello ". Nothing detects it. Detecting it would take a fingerprint of the text the styles are keyed to (its length and a hash) stored beside them and written by every writer, so that restore drops (or re-keys) styles whose fingerprint doesn't match; one writer that forgot it would then drop styles on reload, so it was left for a later change with a writer audit. Until then, mixing old and new clients on styled text can misplace its styles and links (D14/D23 cover only the list markers, which are plain text and so safe).
