import { FONT_SIZES } from "@excalidraw/common";

import {
  getBaseFontSize,
  getFontScaleExtent,
  isTextElement,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
} from "@excalidraw/element";

import type { TextStylePatch } from "@excalidraw/element/types";

import { getRangeStyleSession } from "./textStyleState";

import type { AppClassProperties } from "../types";
import type {
  RichTextSession,
  TextEditorStyleState,
} from "../wysiwyg/richTextSession";

/**
 * Per-range font size (§11). A range stores its size as a `fontScale` of
 * the element's `fontSize`; the controls show and pick it as a size against
 * the user's size for the element (`getBaseFontSize`: a sticky note's label
 * is fitted below the size the user picked for it).
 */

/** the preset sizes of the size picker, smallest first */
const FONT_SIZE_PRESETS: readonly number[] = Object.values(FONT_SIZES).sort(
  (a, b) => a - b,
);

/** a step past the last preset, as the element-level shortcuts step */
const FONT_SIZE_STEP = 0.1;

/**
 * The size a range of `scale` shows against `base`. Stored scales are
 * rounded to 1e-3, so a picked size comes back within half of that of
 * itself: a size that close to a whole number is that number (and so
 * matches its preset).
 */
export const getRangeFontSize = (base: number, scale = 1) => {
  const size = base * scale;
  const rounded = Math.round(size);
  return Math.abs(size - rounded) <= base * 5e-4 + 1e-9 ? rounded : size;
};

/**
 * The patch that gives a range the size `size` against `base`: its scale,
 * clamped to [0.25, 4], or no scale at all for the base size itself.
 */
export const getFontScalePatch = (
  size: number,
  base: number,
): TextStylePatch => {
  const scale =
    Math.round(
      Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, size / base)) * 1000,
    ) / 1000;
  return { fontScale: scale === 1 ? null : scale };
};

/**
 * The size after `size` in `direction`: the next preset above it (or below
 * it), and past the last preset, a step of 10% as the element-level
 * shortcuts take.
 */
export const getSteppedFontSize = (size: number, direction: 1 | -1) => {
  if (direction > 0) {
    const next = FONT_SIZE_PRESETS.find((preset) => preset > size + 1e-9);
    return next ?? Math.round(size * (1 + FONT_SIZE_STEP));
  }
  const previous = [...FONT_SIZE_PRESETS]
    .reverse()
    .find((preset) => preset < size - 1e-9);
  return previous ?? Math.round(size / (1 + FONT_SIZE_STEP));
};

export type RangeFontSizeTarget = {
  session: RichTextSession;
  /** what a range's scale is shown and picked against */
  base: number;
};

/**
 * The editor session a size pick or shortcut sizes the selection through,
 * with the size the selection's scale is relative to. Null when it sizes
 * the whole element (not editing, a collapsed caret, all of the text
 * selected, RTL text): that is today's behaviour.
 */
export const getRangeFontSizeTarget = (
  app: AppClassProperties,
): RangeFontSizeTarget | null => {
  const session = getRangeStyleSession(app);
  if (!session) {
    return null;
  }
  const element = app.scene.getElement(session.elementId);
  if (!element || !isTextElement(element)) {
    return null;
  }
  return {
    session,
    base: getBaseFontSize(element, app.scene.getNonDeletedElementsMap()),
  };
};

/**
 * Steps the selection's size to the next preset up or down (§11), from its
 * largest size up and from its smallest down, so a mixed selection ends up
 * at one size.
 */
export const stepRangeFontSize = (
  { session, base }: RangeFontSizeTarget,
  direction: 1 | -1,
) => {
  const { selection, textStyles, text } = session;
  const { min, max } = getFontScaleExtent(
    textStyles,
    text,
    Math.min(selection.start, selection.end),
    Math.max(selection.start, selection.end),
  );
  const size = getRangeFontSize(base, direction > 0 ? max : min);
  session.applyStylePatch(
    getFontScalePatch(getSteppedFontSize(size, direction), base),
  );
};

/**
 * What the size picker shows while it sizes the editor's selection: the
 * selection's size, or null (no preset) when it's mixed. `undefined` when
 * the picker sizes the whole element, which shows what it did before.
 */
export const getRangeFontSizePickerValue = (
  app: AppClassProperties,
  editorStyleState: TextEditorStyleState | null,
): number | null | undefined => {
  const { editingTextElement } = app.state;
  if (
    !editingTextElement ||
    !editorStyleState ||
    editorStyleState.elementId !== editingTextElement.id ||
    !editorStyleState.partialSelection ||
    editorStyleState.rtl
  ) {
    return undefined;
  }
  const element = app.scene.getElement(editingTextElement.id);
  if (!element || !isTextElement(element)) {
    return undefined;
  }
  const { fontScale } = editorStyleState;
  return fontScale.mixed
    ? null
    : getRangeFontSize(
        getBaseFontSize(element, app.scene.getNonDeletedElementsMap()),
        fontScale.value,
      );
};
