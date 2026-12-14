import {
  CODES,
  KEYS,
  CLASSES,
  POINTER_BUTTON,
  THEME,
  isWritableElement,
  getFontString,
  getFontFamilyString,
  isTestEnv,
  MIME_TYPES,
  applyDarkModeFilter,
  isRTL,
  hasRTLChars,
  matchKey,
  viewportCoordsToSceneCoords,
} from "@excalidraw/common";
import {
  clamp,
  pointFrom,
  pointRotateRads,
  type Radians,
} from "@excalidraw/math";

import {
  originalContainerCache,
  updateBoundElements,
  updateOriginalContainerCache,
} from "@excalidraw/element";

import { LinearElementEditor } from "@excalidraw/element";
import { bumpVersion } from "@excalidraw/element";
import {
  getBoundTextElementId,
  getContainerElement,
  getTextElementAngle,
  redrawTextBoundingBox,
  getBoundTextMaxHeight,
  getBoundTextMaxWidth,
  computeContainerDimensionForBoundText,
  containerGrowsWithBoundText,
  computeBoundTextPosition,
  getBoundTextElement,
} from "@excalidraw/element";
import { getTextWidth } from "@excalidraw/element";
import { getLineHeightInPx } from "@excalidraw/element";
import { getLineWidth } from "@excalidraw/element";
import {
  computeTextElementLayout,
  concatTextStyles,
  getCaretRect,
  getChecklistBoxAtPoint,
  getTextLinkAtPoint,
  getListReindentEdits,
  getOffsetAtPoint,
  getTextElementLayout,
  hasTextStyles,
  mapOffsetThroughEdit,
  normalizeStyledText,
  normalizeText,
} from "@excalidraw/element";
import { wrapText } from "@excalidraw/element";
import { getWrappedTextLines } from "@excalidraw/element";
import {
  isArrowElement,
  isBoundToContainer,
  isStickyNoteElement,
  isTextElement,
} from "@excalidraw/element";

import type { CaretAffinity, EditorSelection } from "@excalidraw/element";
import type {
  ExcalidrawElement,
  ExcalidrawLinearElement,
  ExcalidrawTextElementWithContainer,
  ExcalidrawTextElement,
  NonDeleted,
  ExcalidrawTextContainer,
  TextRunStyle,
  TextStyles,
} from "@excalidraw/element/types";

import { actionSaveFileToDisk, actionSaveToActiveFile } from "../actions";

import {
  parseClipboard,
  parseDataTransferEvent,
  parseDataTransferEventMimeTypes,
} from "../clipboard";
import {
  getRichTextClipboardData,
  getRichTextFromClipboard,
} from "../richTextClipboard";
import {
  actionTextAutoResize,
  isTextAutoResizeShortcut,
} from "../actions/actionTextAutoResize";
import {
  actionDecreaseFontSize,
  actionIncreaseFontSize,
} from "../actions/actionProperties";
import {
  actionToggleTextBold,
  actionToggleTextItalic,
  actionToggleTextUnderline,
  getTextStyleShortcutAction,
} from "../actions/actionTextStyles";
import {
  actionResetZoom,
  actionZoomIn,
  actionZoomOut,
} from "../actions/actionCanvas";

import {
  editorJotaiStore,
  TEXT_LINK_EDITOR_CLASS,
  textEditorStyleStateAtom,
} from "../editor-jotai";

import { EditorUndoStack } from "./editorUndo";
import { RichTextSession } from "./richTextSession";
import { createTextEditorSurface } from "./surfaces";
import { RichSurface } from "./surfaces/richSurface";
import { getTextEditorSurfaceOf } from "./surfaces/types";
import { resolveTextEditorMode } from "./textEditorMode";

import type { ParsedDataTranferList } from "../clipboard";
import type { RichClipboardText } from "../richTextClipboard";
import type { EditorChangeKind } from "./editorUndo";

import type App from "../components/App";

/**
 * How much further than the browser's caret reveal the canvas pans, in
 * screen px: text typed past the viewport's edge comes back with this much
 * room to spare, instead of flush against the edge.
 */
export const CARET_FOLLOW_PADDING = 5;

/**
 * Where the editor goes, as the transform that places its box (with a
 * `0 0` origin) and the box's width.
 *
 * Unless it wraps, the box is whole px wide, a fraction wider than its
 * text: the browser centers (or right-aligns) each line by an offset rounded
 * to its layout units, and with a fractional width that rounding would
 * change as the width does. A box that wraps keeps its exact width, which
 * is where the canvas wraps the text too.
 *
 * The transform pins the text's anchor — the point its alignment grows it
 * away from (top left, center or right) — to its place on the canvas, then
 * scales and rotates the box about the same point of the box. Typing on a
 * line then only changes the box's anchor (a whole or half px), so that the
 * other lines' glyphs stay exactly where they are. Placing the box by
 * `left`/`top` instead, or about any point that moves with the width, would
 * make them shimmer by up to a pixel: browsers round a scaled element's
 * layout offset and its transform origin.
 */
const getEditorPlacement = ({
  x,
  y,
  textWidth,
  textHeight,
  boxWidth,
  wraps,
  textAlign,
  angle,
  zoom,
  getViewportCoords,
}: {
  /** the text's (unrotated) top left, in scene coords */
  x: number;
  y: number;
  textWidth: number;
  textHeight: number;
  /** the width the box needs, in scene units */
  boxWidth: number;
  /** whether the editor wraps the text at the box's width */
  wraps: boolean;
  textAlign: ExcalidrawTextElement["textAlign"];
  angle: number;
  zoom: number;
  getViewportCoords: (x: number, y: number) => [number, number];
}) => {
  const editorWidth = wraps ? boxWidth : Math.ceil(boxWidth);
  const anchorRatio =
    textAlign === "center" ? 0.5 : textAlign === "right" ? 1 : 0;
  // the canvas rotates the text about its center
  const [anchorX, anchorY] = pointRotateRads(
    pointFrom(x + textWidth * anchorRatio, y),
    pointFrom(x + textWidth / 2, y + textHeight / 2),
    angle as Radians,
  );
  const [viewportX, viewportY] = getViewportCoords(anchorX, anchorY);
  const degree = (180 * angle) / Math.PI;
  return {
    editorWidth,
    transform: `translate(${viewportX}px, ${viewportY}px) rotate(${degree}deg) scale(${zoom}) translate(${
      -editorWidth * anchorRatio
    }px, 0px)`,
  };
};

const getLineDirection = (text: string, offset: number) => {
  const hardLineStart = text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const hardLineEnd = text.indexOf("\n", offset);
  const hardLineText = text.slice(
    hardLineStart,
    hardLineEnd === -1 ? text.length : hardLineEnd,
  );

  return isRTL(hardLineText) ? "rtl" : "ltr";
};

const getCaretBoundaryOffsets = (text: string) => {
  const offsets = [0];
  let offset = 0;

  for (const char of Array.from(text)) {
    offset += char.length;
    offsets.push(offset);
  }

  return offsets;
};

type NativeLineLayout = {
  text: string;
  font: ReturnType<typeof getFontString>;
  lineHeightPx: number;
  direction: "ltr" | "rtl";
  ownerDocument: Document;
};

/**
 * Where the caret shows at each of `offsets` into a line of text, as the
 * browser lays the line out, bidirectionally: the x of each (px, from the
 * viewport's left), and of the line's left edge. Null where it can't tell.
 */
const measureNativeLineCaretPositions = ({
  text,
  font,
  lineHeightPx,
  direction,
  ownerDocument,
  offsets,
}: NativeLineLayout & { offsets: readonly number[] }) => {
  if (
    !text ||
    !ownerDocument.body ||
    typeof ownerDocument.createRange !== "function"
  ) {
    return null;
  }

  const mirror = ownerDocument.createElement("div");
  const textNode = ownerDocument.createTextNode(text);
  const range = ownerDocument.createRange();
  const positions: number[] = [];

  mirror.dir = direction;
  Object.assign(mirror.style, {
    position: "fixed",
    top: "0",
    left: "0",
    margin: 0,
    padding: 0,
    border: 0,
    opacity: "0",
    pointerEvents: "none",
    whiteSpace: "pre",
    font,
    lineHeight: `${lineHeightPx}px`,
  });
  mirror.append(textNode);
  ownerDocument.body.append(mirror);

  try {
    range.selectNodeContents(textNode);
    const { left } = range.getBoundingClientRect();
    for (const offset of offsets) {
      range.setStart(textNode, offset);
      range.setEnd(textNode, offset);
      const caretRect = range.getBoundingClientRect();

      if (!Number.isFinite(caretRect.left)) {
        return null;
      }

      positions.push(caretRect.left);
    }
    return { left, positions };
  } catch {
    return null;
  } finally {
    mirror.remove();
  }
};

const getLineCaretOffsetFromNativeLayout = ({
  targetX,
  ...layout
}: NativeLineLayout & { targetX: number }) => {
  const offsets = getCaretBoundaryOffsets(layout.text);
  const positions = measureNativeLineCaretPositions({
    ...layout,
    offsets,
  })?.positions;
  if (!positions) {
    return null;
  }

  const leftEdge = Math.min(...positions);
  let closestOffset = offsets[0];
  let closestDistance = Infinity;

  for (let index = 0; index < offsets.length; index++) {
    const distance = Math.abs(positions[index] - leftEdge - targetX);

    if (distance < closestDistance) {
      closestDistance = distance;
      closestOffset = offsets[index];
    }
  }

  return closestOffset;
};

/**
 * Where the caret shows at `offset` into a line of text, as the browser lays
 * the line out, bidirectionally: px from the line's left edge; null where it
 * can't tell.
 */
const getLineCaretXFromNativeLayout = ({
  offset,
  ...layout
}: NativeLineLayout & { offset: number }) => {
  const measured = measureNativeLineCaretPositions({
    ...layout,
    offsets: [offset],
  });
  return measured ? measured.positions[0] - measured.left : null;
};

/** what a rich surface edit was, for the editor's undo stack */
const getEditChangeKind = (
  inputType: string,
  composition: boolean,
): EditorChangeKind => {
  if (composition) {
    return "composition";
  }
  switch (inputType) {
    case "insertText":
    case "insertLineBreak":
    case "insertParagraph":
      return "insert";
    case "deleteByCut":
      return "cut";
  }
  return inputType.startsWith("delete") ? "delete" : "other";
};

/** Cmd/Ctrl+Z: undo; Cmd/Ctrl+Shift+Z or Ctrl+Y: redo (as the canvas' keys) */
const getHistoryKey = (event: KeyboardEvent): "undo" | "redo" | null => {
  if (!event[KEYS.CTRL_OR_CMD] || event.altKey) {
    return null;
  }
  if (matchKey(event, KEYS.Z)) {
    return event.shiftKey ? "redo" : "undo";
  }
  return !event.shiftKey && matchKey(event, KEYS.Y) ? "redo" : null;
};

type SubmitHandler = () => void;

export const textWysiwyg = ({
  onChange,
  onSubmit,
  getViewportCoords,
  element,
  canvas,
  excalidrawContainer,
  app,
  autoSelect = true,
  initialCaretSceneCoords = null,
  initialSelection = null,
  onSession,
}: {
  /**
   * textWysiwyg only deals with `originalText`
   *
   * Note: `text`, which can be wrapped and therefore different from `originalText`,
   *       is derived from `originalText`
   */
  onChange?: (
    nextOriginalText: string,
    /** `undefined` while the text is unstyled: the key isn't written (I6) */
    nextTextStyles?: TextStyles | null,
  ) => void;
  onSubmit: (data: {
    viaKeyboard: boolean;
    nextOriginalText: string;
    nextTextStyles?: TextStyles | null;
  }) => void;
  getViewportCoords: (x: number, y: number) => [number, number];
  element: ExcalidrawTextElement;
  canvas: HTMLCanvasElement;
  excalidrawContainer: HTMLDivElement | null;
  app: App;
  autoSelect?: boolean;
  initialCaretSceneCoords?: { x: number; y: number } | null;
  /** range of `originalText` to select (takes precedence over the caret) */
  initialSelection?: { start: number; end: number } | null;
  /** the editing session (the text's single writer), and `null` once done */
  onSession?: (session: RichTextSession | null) => void;
}): SubmitHandler => {
  const ownerDocument = excalidrawContainer?.ownerDocument ?? document;
  const ownerWindow = ownerDocument.defaultView ?? window;
  // the editor's box: the part of the canvas a caret is revealed into (see
  // onEditorBoxScroll)
  const editorBox =
    excalidrawContainer?.querySelector<HTMLDivElement>(
      ".excalidraw-textEditorContainer",
    ) ?? null;

  /**
   * Keeps the editor's box off the sidebar, so a caret behind the sidebar
   * is outside the box and gets revealed like one past the viewport's edge.
   * Returns the box's left inset, which the editor's position is relative
   * to.
   */
  const updateEditorBoxInsets = () => {
    if (!editorBox) {
      return 0;
    }
    const { left, right } = app.viewport.getSidebarInsets();
    editorBox.style.left = `${left}px`;
    editorBox.style.right = `${right}px`;
    return left;
  };
  let currentTextLayout: {
    angle: Radians;
    font: ReturnType<typeof getFontString>;
    height: number;
    lineHeightPx: number;
    textAlign: ExcalidrawTextElement["textAlign"];
    width: number;
    x: number;
    y: number;
  } | null = null;

  // compare against the last layout we set, not against the DOM style - the
  // browser re-serializes `style.fontFamily` (quoting is engine-specific),
  // so a string comparison against it breaks for quoted custom families
  const textPropertiesUpdated = (updatedTextElement: ExcalidrawTextElement) =>
    currentTextLayout !== null &&
    currentTextLayout.font !== getFontString(updatedTextElement);

  let LAST_THEME = app.state.theme;

  const updateWysiwygStyle = () => {
    LAST_THEME = app.state.theme;

    const appState = app.state;
    const updatedTextElement = app.scene.getElement<
      NonDeleted<ExcalidrawTextElement>
    >(element.id);

    if (!updatedTextElement) {
      return;
    }
    const { textAlign, verticalAlign } = updatedTextElement;
    const elementsMap = app.scene.getNonDeletedElementsMap();
    if (updatedTextElement && isTextElement(updatedTextElement)) {
      let coordX = updatedTextElement.x;
      let coordY = updatedTextElement.y;
      const container = getContainerElement<
        NonDeleted<ExcalidrawTextElement>,
        NonDeleted<ExcalidrawTextContainer>
      >(updatedTextElement, app.scene.getNonDeletedElementsMap());

      let width = updatedTextElement.width;

      // set to element height by default since that's
      // what is going to be used for unbounded text
      let height = updatedTextElement.height;

      let maxHeight = updatedTextElement.height;

      if (container && updatedTextElement.containerId) {
        if (isArrowElement(container)) {
          const boundTextCoords =
            LinearElementEditor.getBoundTextElementPosition(
              container,
              updatedTextElement as ExcalidrawTextElementWithContainer,
              elementsMap,
            );
          coordX = boundTextCoords.x;
          coordY = boundTextCoords.y;
        }
        maxHeight = getBoundTextMaxHeight(
          container,
          updatedTextElement as ExcalidrawTextElementWithContainer,
        );

        if (isStickyNoteElement(container)) {
          // the sticky fit (App.updateElement) owns the note's height; the
          // editor only mirrors the fitted label's position
          const { x, y } = computeBoundTextPosition(
            container,
            updatedTextElement as ExcalidrawTextElementWithContainer,
            elementsMap,
          );
          coordX = x;
          coordY = y;
        } else {
          const propertiesUpdated = textPropertiesUpdated(updatedTextElement);

          let originalContainerData;
          if (propertiesUpdated) {
            originalContainerData = updateOriginalContainerCache(
              container.id,
              container.height,
            );
          } else {
            originalContainerData = originalContainerCache[container.id];
            if (!originalContainerData) {
              originalContainerData = updateOriginalContainerCache(
                container.id,
                container.height,
              );
            }
          }

          // autogrow container height if text exceeds
          if (containerGrowsWithBoundText(container) && height > maxHeight) {
            const targetContainerHeight = computeContainerDimensionForBoundText(
              height,
              container.type,
            );

            app.scene.mutateElement(container, {
              height: targetContainerHeight,
            });
            updateBoundElements(container, app.scene, {
              renderEnvironment: app.renderEnvironment,
            });
            return;
          } else if (
            // autoshrink container height until original container height
            // is reached when text is removed
            containerGrowsWithBoundText(container) &&
            container.height > originalContainerData.height &&
            height < maxHeight
          ) {
            const targetContainerHeight = computeContainerDimensionForBoundText(
              height,
              container.type,
            );
            app.scene.mutateElement(container, {
              height: targetContainerHeight,
            });
            updateBoundElements(container, app.scene, {
              renderEnvironment: app.renderEnvironment,
            });
          } else {
            const { x, y } = computeBoundTextPosition(
              container,
              updatedTextElement as ExcalidrawTextElementWithContainer,
              elementsMap,
            );
            coordX = x;
            coordY = y;
          }
        }
      }
      const angle = getTextElementAngle(updatedTextElement, container);

      // The editor box is the text's, never cut to the viewport: a caret past
      // the viewport's edge is revealed by panning the canvas (see
      // onEditorBoxScroll), and the editor stays on its text.
      if (container) {
        width += 0.5;
      }

      // add 5% buffer otherwise it causes wysiwyg to jump (the rich surface
      // lays its lines out as the canvas does: exactly the text's height)
      if (surface.kind !== "rich") {
        height *= 1.05;
      }

      const font = getFontString(updatedTextElement);
      const editorBoxLeft = updateEditorBoxInsets();
      const { editorWidth, transform } = getEditorPlacement({
        x: coordX,
        y: coordY,
        textWidth: updatedTextElement.width,
        textHeight: updatedTextElement.height,
        boxWidth: width,
        // see the whiteSpace set below and at the editor's creation
        wraps: !!container || !updatedTextElement.autoResize,
        textAlign,
        angle,
        zoom: appState.zoom.value,
        getViewportCoords: (x, y) => {
          const [viewportX, viewportY] = getViewportCoords(x, y);
          return [viewportX - editorBoxLeft, viewportY];
        },
      });

      // a free text that stopped growing at the viewport's width (see
      // AppText.getMaxTextWidth) wraps from then on, and so does its editor
      if (
        !updatedTextElement.autoResize &&
        editable.style.whiteSpace !== "pre-wrap"
      ) {
        surface.applyBaseStyle({
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        });
      }
      // ...and no longer once the text grows with its content again
      if (
        !container &&
        updatedTextElement.autoResize &&
        editable.style.whiteSpace !== "pre"
      ) {
        surface.applyBaseStyle({ whiteSpace: "pre", wordBreak: "normal" });
      }

      surface.applyBaseStyle({
        font,
        // must be defined *after* font ¯\_(ツ)_/¯
        lineHeight: updatedTextElement.lineHeight,
        width: `${editorWidth}px`,
        height: `${height}px`,
        transformOrigin: "0 0",
        transform,
        textAlign,
        verticalAlign,
        color: applyDarkModeFilter(
          updatedTextElement.strokeColor,
          appState.theme === THEME.DARK,
        ),
        opacity: updatedTextElement.opacity / 100,
      });
      currentTextLayout = {
        angle: angle as Radians,
        font,
        height: updatedTextElement.height,
        lineHeightPx: getLineHeightInPx(
          updatedTextElement.fontSize,
          updatedTextElement.lineHeight,
        ),
        textAlign,
        width: updatedTextElement.width,
        x: coordX,
        y: coordY,
      };
      // a font's glyphs can reach past its lines, beyond the 5% buffer: the
      // box then grows to its text, or the browser scrolls the text inside
      // it to reveal the caret as you type, which shifts the lines you're
      // not on (vertically, and by up to half a pixel sideways)
      const contentHeight = surface.getContentHeight();
      if (contentHeight > editable.clientHeight) {
        surface.applyBaseStyle({ height: `${contentHeight}px` });
      }
      editable.scrollTop = 0;
      // For some reason updating font attribute doesn't set font family
      // hence updating font family explicitly for test environment
      if (isTestEnv()) {
        surface.applyBaseStyle({
          fontFamily: getFontFamilyString(updatedTextElement),
        });
      }

      app.scene.mutateElement(updatedTextElement, { x: coordX, y: coordY });
    }
  };

  // what the text is typed into, as the editor mode says
  const surface = createTextEditorSurface(
    ownerDocument,
    resolveTextEditorMode(ownerDocument),
  );
  // (its root: the focus target, and where the events are listened to)
  const editable: HTMLElement = surface.el;

  let whiteSpace = "pre";
  let wordBreak = "normal";

  if (isBoundToContainer(element) || !element.autoResize) {
    whiteSpace = "pre-wrap";
    wordBreak = "break-word";
  }
  surface.applyBaseStyle({
    position: "absolute",
    // placed by its transform instead — see getEditorPlacement
    left: 0,
    top: 0,
    display: "inline-block",
    minHeight: "1em",
    backfaceVisibility: "hidden",
    margin: 0,
    padding: 0,
    border: 0,
    outline: 0,
    resize: "none",
    background: "transparent",
    overflow: "hidden",
    // must be specified because in dark mode canvas creates a stacking context
    zIndex: "var(--zIndex-wysiwyg)",
    wordBreak,
    // prevent line wrapping (`whitespace: nowrap` doesn't work on FF)
    whiteSpace,
    overflowWrap: "break-word",
    boxSizing: "content-box",
  });
  // styled text is edited in normalized form (line breaks, tabs, NFC: I4),
  // with its styles re-keyed to it: the offsets of a restored or host-given
  // element may be over text that isn't
  const initialStyledText = hasTextStyles(element.textStyles)
    ? normalizeStyledText(element.originalText, element.textStyles)
    : null;
  surface.setValue(initialStyledText?.text ?? element.originalText);

  const readSelection = (): EditorSelection => surface.getSelection();

  // the rich surface's own undo stack, of text and styles (§12.5); the
  // textarea keeps the browser's, of its text
  const undoStack = surface.kind === "rich" ? new EditorUndoStack() : null;
  /** the session is writing its own text into the editor */
  let writingBack = false;

  // the single writer of the text and its styles while editing (§9.1)
  const session = new RichTextSession({
    elementId: element.id,
    text: surface.getValue(),
    textStyles: initialStyledText
      ? initialStyledText.textStyles
      : element.textStyles,
    commit: (text, textStyles) => {
      // the text is the user's draft from now on (see the scene update
      // handler below)
      followsScene = false;
      onChange?.(text, textStyles);
    },
    publish: (state) => editorJotaiStore.set(textEditorStyleStateAtom, state),
    pull: () => syncSessionFromEditor(),
    writeBack: (value, selection, opts) => {
      // (the textarea's own undo takes back what's typed in: the `input`
      // event that makes is the session's own change, not one to take)
      writingBack = true;
      try {
        surface.setValue(value, selection, opts);
      } finally {
        writingBack = false;
      }
    },
    record: undoStack
      ? (kind, before, after, inserted) =>
          undoStack.record(kind, before, after, inserted)
      : undefined,
  });

  /**
   * Brings the session up to date with the editor: a value set without an
   * input event (a test, a browser quirk), and the selection.
   */
  const syncSessionFromEditor = ({ silent = false } = {}) => {
    const value = surface.getValue();
    if (!session.isSyncedWith(value)) {
      session.syncFromValue(value, surface.getSelection().end, false, {
        silent,
      });
    }
    session.setSelection(readSelection());
  };

  /**
   * The rich surface draws the text from the scene element's layout, the
   * one the canvas draws (§12.2): once the element has the session's text,
   * else when it gets there (see RichSurface.render).
   */
  const renderSurface = () => {
    if (surface.kind !== "rich") {
      return;
    }
    const latest = app.scene.getElement(element.id);
    if (latest && isTextElement(latest)) {
      surface.render(
        latest,
        computeTextElementLayout(latest, app.renderEnvironment),
        { isDarkMode: app.state.theme === THEME.DARK },
      );
    }
  };

  updateWysiwygStyle();
  renderSurface();

  /**
   * The layout the canvas draws the text with, when it's drawn styled and
   * the editor's value is what was drawn: a click's caret then comes from
   * the pure hit-test (§12.6), exact for every run's font and size, where
   * the plain-font approximation below can land whole lines off (the
   * caret's bounds too, in the rich surface, which draws that layout). Styled text
   * that's drawn so is never RTL (I2). The rich surface draws every text,
   * styled or not, from its layout, so there it's the layout of any text.
   */
  const getDrawnStyledLayout = () => {
    const drawn = app.scene.getElement(element.id);
    if (
      !drawn ||
      !isTextElement(drawn) ||
      drawn.originalText !== surface.getValue()
    ) {
      return null;
    }
    const textLayout =
      surface.kind === "rich"
        ? computeTextElementLayout(drawn, app.renderEnvironment)
        : getTextElementLayout(drawn, app.renderEnvironment);
    return textLayout?.lines.length ? textLayout : null;
  };

  /** a scene point in the (rotated) edited text's own box, from its top left */
  const getLocalPoint = (
    layout: NonNullable<typeof currentTextLayout>,
    sceneX: number,
    sceneY: number,
  ) => {
    const center = pointFrom(
      layout.x + layout.width / 2,
      layout.y + layout.height / 2,
    );
    const [unrotatedX, unrotatedY] = pointRotateRads(
      pointFrom(sceneX, sceneY),
      center,
      -layout.angle as Radians,
    );
    return { localX: unrotatedX - layout.x, localY: unrotatedY - layout.y };
  };

  /**
   * The checklist box (D23) under a pointer in the rich surface, which
   * draws the scene element's layout (§12.2): the pure hit-test over it.
   */
  const getChecklistBoxAtEvent = (event: MouseEvent) => {
    const layout = currentTextLayout;
    const drawnLayout = surface.kind === "rich" && getDrawnStyledLayout();
    if (!layout || !drawnLayout) {
      return null;
    }
    const { x, y } = viewportCoordsToSceneCoords(event, app.state);
    const { localX, localY } = getLocalPoint(layout, x, y);
    return getChecklistBoxAtPoint(
      drawnLayout,
      surface.getValue(),
      layout.textAlign,
      layout.width,
      localX,
      localY,
      app.renderEnvironment,
    );
  };

  /**
   * The text link (Tier 6) under a pointer in the rich surface, which
   * draws the scene element's layout (§12.2): the pure hit-test over it.
   */
  const getTextLinkAtEvent = (event: MouseEvent) => {
    const layout = currentTextLayout;
    const drawnLayout = surface.kind === "rich" && getDrawnStyledLayout();
    if (!layout || !drawnLayout) {
      return null;
    }
    const { x, y } = viewportCoordsToSceneCoords(event, app.state);
    const { localX, localY } = getLocalPoint(layout, x, y);
    return getTextLinkAtPoint(
      drawnLayout,
      layout.textAlign,
      layout.width,
      localX,
      localY,
    );
  };

  const getCaretIndexFromInitialSceneCoords = (): {
    offset: number;
    affinity: CaretAffinity;
  } | null => {
    if (!initialCaretSceneCoords || !currentTextLayout) {
      return null;
    }

    const layout = currentTextLayout;
    const { localX, localY } = getLocalPoint(
      layout,
      initialCaretSceneCoords.x,
      initialCaretSceneCoords.y,
    );
    const styledLayout = getDrawnStyledLayout();
    if (styledLayout) {
      const { offset, affinity } = getOffsetAtPoint(
        styledLayout,
        layout.textAlign,
        layout.width,
        localX,
        localY,
        app.renderEnvironment,
      );
      // past a soft-wrapped line's end: a textarea can't show a caret at the
      // end of the line (upstream), it would show at the next one's start,
      // so it goes before the whitespace dropped at the wrap
      if (affinity === "upstream" && surface.kind === "textarea") {
        return {
          offset:
            styledLayout.lines.find(
              (line) => !line.hardBreak && line.hangEnd === offset,
            )?.end ?? offset,
          affinity: "downstream",
        };
      }
      return { offset, affinity };
    }
    const value = surface.getValue();
    const lines = getWrappedTextLines(
      value,
      layout.font,
      whiteSpace === "pre-wrap" ? layout.width : Infinity,
      app.renderEnvironment,
    );
    const lineIndex = Math.max(
      0,
      Math.min(lines.length - 1, Math.floor(localY / layout.lineHeightPx)),
    );
    const line = lines[lineIndex];
    const direction = getLineDirection(value, line.start);
    const lineWidth = getLineWidth(
      line.text,
      layout.font,
      app.renderEnvironment,
    );
    const lineStartX =
      layout.textAlign === "center"
        ? (layout.width - lineWidth) / 2
        : layout.textAlign === "right"
        ? layout.width - lineWidth
        : 0;
    const relativeX = localX - lineStartX;

    if (!line.text) {
      return { offset: line.start, affinity: "downstream" };
    }

    const lineCaretOffset = getLineCaretOffsetFromNativeLayout({
      text: line.text,
      font: layout.font,
      lineHeightPx: layout.lineHeightPx,
      direction,
      targetX: relativeX,
      ownerDocument,
    });

    return {
      offset: line.start + (lineCaretOffset || 0),
      affinity: "downstream",
    };
  };

  /**
   * Where the caret is on screen (see getViewportCoords), as the editor lays
   * the text out: the bounds of its line-high stroke.
   */
  const getCaretViewportBounds = () => {
    const layout = currentTextLayout;
    if (!layout) {
      return null;
    }
    const value = surface.getValue();
    const selection = surface.getSelection();
    const caret =
      selection.direction === "backward" ? selection.start : selection.end;
    const center = pointFrom(
      layout.x + layout.width / 2,
      layout.y + layout.height / 2,
    );
    const toViewportBounds = (x: number, top: number, bottom: number) => {
      const [[x1, y1], [x2, y2]] = [top, bottom].map((y) => {
        const [sceneX, sceneY] = pointRotateRads(
          pointFrom(layout.x + x, layout.y + y),
          center,
          layout.angle,
        );
        return getViewportCoords(sceneX, sceneY);
      });
      return {
        left: Math.min(x1, x2),
        right: Math.max(x1, x2),
        top: Math.min(y1, y2),
        bottom: Math.max(y1, y2),
      };
    };
    // only where the editor draws the text from it: the textarea shows
    // every line in one font (and the canvas hides the edited text), so
    // the caret is where the plain-font approximation below puts it
    const styledLayout =
      surface.kind === "rich" ? getDrawnStyledLayout() : null;
    if (styledLayout) {
      // (downstream: at a soft break the caret shows at the start of the
      // next line, as below)
      const rect = getCaretRect(
        styledLayout,
        layout.textAlign,
        layout.width,
        caret,
        "downstream",
        app.renderEnvironment,
      );
      return toViewportBounds(rect.x, rect.top, rect.top + rect.height);
    }
    const lines = getWrappedTextLines(
      value,
      layout.font,
      editable.style.whiteSpace === "pre-wrap" ? layout.width : Infinity,
    );
    // the last line starting at or before it: at a soft break, the caret
    // shows at the start of the next line
    const lineIndex = Math.max(
      0,
      lines.findLastIndex((line) => line.start <= caret),
    );
    const line = lines[lineIndex];
    const lineWidth = getLineWidth(line.text, layout.font);
    const lineStartX =
      layout.textAlign === "center"
        ? (layout.width - lineWidth) / 2
        : layout.textAlign === "right"
        ? layout.width - lineWidth
        : 0;
    const lineText = value.slice(line.start, line.end);
    const offset = Math.min(caret, line.end) - line.start;
    const widthBefore = getLineWidth(lineText.slice(0, offset), layout.font);
    // the editor's `dir="auto"` makes it `unicode-bidi: plaintext`: each
    // paragraph goes its first strong character's way
    const direction = getLineDirection(value, line.start);
    // any RTL character in it, and the browser's bidirectional layout of
    // the line says where the caret is
    const nativeX = hasRTLChars(lineText)
      ? getLineCaretXFromNativeLayout({
          text: lineText,
          font: layout.font,
          lineHeightPx: layout.lineHeightPx,
          direction,
          ownerDocument,
          offset,
        })
      : null;
    const caretX =
      lineStartX +
      (nativeX ??
        (direction === "rtl" ? lineWidth - widthBefore : widthBefore));
    return toViewportBounds(
      caretX,
      lineIndex * layout.lineHeightPx,
      (lineIndex + 1) * layout.lineHeightPx,
    );
  };

  /**
   * Keyboard zoom keeps the caret where it is on screen (or, out of view, the
   * nearest point of the canvas to it).
   */
  const getCaretZoomAnchor = () => {
    const caret = getCaretViewportBounds();
    if (!caret) {
      return null;
    }
    const { width, height, offsetLeft, offsetTop } = app.state;
    return {
      viewportX: clamp((caret.left + caret.right) / 2, 0, width) + offsetLeft,
      viewportY: clamp((caret.top + caret.bottom) / 2, 0, height) + offsetTop,
    };
  };

  /**
   * A caret typed in under the stats or the styles panel (see
   * AppText.getTextSidePanels) is out of sight, yet inside the editor's box, so
   * the browser doesn't reveal it (unlike the sidebar, the panels don't span
   * the box's height, see updateEditorBoxInsets). Pan the canvas to bring it
   * out from under the panel, on the canvas' side, with some room to spare —
   * only then: a text beside or below a panel stays where it is.
   */
  const followCaretFromUnderPanels = () => {
    const caret = !isDestroyed && getCaretViewportBounds();
    if (!caret) {
      return;
    }
    for (const name of app.text.getTextSidePanels()) {
      const panel = app.viewport.getSideUIRect(name);
      if (
        panel &&
        caret.right >= panel.left &&
        caret.left <= panel.right &&
        caret.bottom > panel.top &&
        caret.top < panel.bottom
      ) {
        const panX =
          panel.left + panel.right < app.state.width
            ? panel.right + CARET_FOLLOW_PADDING - caret.left
            : panel.left - CARET_FOLLOW_PADDING - caret.right;
        app.viewport.translate((state) => ({
          scrollX: state.scrollX + panX / state.zoom.value,
        }));
        return;
      }
    }
  };

  let pendingInitialSelection: {
    start: number;
    end: number;
    affinity?: CaretAffinity;
  } | null =
    initialSelection ??
    (() => {
      const caret = getCaretIndexFromInitialSceneCoords();

      if (caret === null) {
        return null;
      }

      return {
        start: caret.offset,
        end: caret.offset,
        affinity: caret.affinity,
      };
    })();

  /**
   * Cmd/Ctrl+Shift+V: the paste that follows is plain text, its styles
   * stripped (Tier 6). Set on the shortcut's keydown, for the paste event
   * right after it.
   */
  let isPlainPaste = false;
  let plainPasteTimer = 0;
  const armPlainPaste = (event: KeyboardEvent) => {
    if (!event[KEYS.CTRL_OR_CMD] || event.key.toLowerCase() !== KEYS.V) {
      return;
    }
    isPlainPaste = event.shiftKey;
    ownerWindow.clearTimeout(plainPasteTimer);
    plainPasteTimer = ownerWindow.setTimeout(() => {
      isPlainPaste = false;
    }, 100);
  };
  /** whether this paste is a plain one (and the next isn't, unless set) */
  const takePlainPaste = () => {
    const plain = isPlainPaste;
    isPlainPaste = false;
    ownerWindow.clearTimeout(plainPasteTimer);
    return plain;
  };

  /**
   * The texts of pasted Excalidraw elements as they were typed (the editor
   * wraps them itself), a blank line apart, with their styles.
   */
  const getPastedElementsText = (
    elements: readonly ExcalidrawElement[],
  ): RichClipboardText => {
    let text = "";
    let textStyles: TextStyles | null = null;
    for (const [index, element] of elements.filter(isTextElement).entries()) {
      if (index > 0) {
        text += "\n\n";
      }
      textStyles = concatTextStyles(
        textStyles,
        text.length,
        element.textStyles,
      );
      text += element.originalText ?? element.text;
    }
    return { text, textStyles };
  };

  /**
   * A paste into the rich surface (§12.5): never the browser's, which
   * would put its HTML into the DOM. Excalidraw elements are pasted as their
   * texts as typed (as in the textarea), rich text (our own, else HTML) with
   * its styles, anything else as its plain text, with the style typing
   * there gets; each as one edit. A plain paste strips the styles.
   */
  const pasteIntoRichSurface = async (event: ClipboardEvent) => {
    // (in the same tick: FF requires that)
    event.preventDefault();
    // the canvas' paste is for elements
    event.stopPropagation();
    if (!(surface instanceof RichSurface) || isDestroyed) {
      return;
    }
    try {
      await pasteTextIntoRichSurface(surface, event);
    } catch (error) {
      surface.handleFailure(error);
    }
  };

  const pasteTextIntoRichSurface = async (
    richSurface: RichSurface,
    event: ClipboardEvent,
  ) => {
    richSurface.flushInput();
    const selection = richSurface.getSelection();
    const mimeTypes = parseDataTransferEventMimeTypes(event);
    const plain = takePlainPaste();
    // (read before awaiting: some browsers clear the data after the event)
    let text = event.clipboardData?.getData(MIME_TYPES.text) ?? "";
    let textStyles: TextStyles | null = null;
    const rich = plain
      ? null
      : getRichTextFromClipboard((type) => event.clipboardData?.getData(type));
    if (rich) {
      ({ text, textStyles } = rich);
    }
    if (
      mimeTypes.has(MIME_TYPES.excalidrawClipboard) ||
      mimeTypes.has(MIME_TYPES.excalidraw)
    ) {
      try {
        const parsed = await parseClipboard(
          await parseDataTransferEvent(event),
        );
        if (parsed.elements) {
          // (elements without texts paste nothing)
          ({ text, textStyles } = getPastedElementsText(parsed.elements));
        }
      } catch {
        console.warn("failed to parse excalidraw clipboard data");
      }
    }
    if (!normalizeText(text) || isDestroyed) {
      return;
    }
    followsScene = false;
    // (the session gives the surface the result)
    session.pasteText(selection, text, plain ? null : textStyles, {
      kind: "paste",
      selectionBefore: selection,
    });
    queueMicrotask(followCaretFromUnderPanels);
  };

  /**
   * Rich text pasted into the textarea, which takes plain text only: the
   * session inserts it with its styles, and writes it back.
   */
  const pasteStyledIntoTextarea = (text: string, textStyles: TextStyles) => {
    syncSessionFromEditor();
    const { start, end } = surface.getSelection();
    followsScene = false;
    session.pasteText({ start, end }, text, textStyles);
    queueMicrotask(followCaretFromUnderPanels);
  };

  /**
   * A copy or cut in the textarea: of styled text, it writes the styles too
   * (our own MIME type and HTML, Tier 6), and a cut then deletes it through
   * the session. Unstyled text is left to the textarea, as before.
   */
  const copyFromTextarea = (event: ClipboardEvent, cut: boolean) => {
    if (surface.kind !== "textarea" || !event.clipboardData || isDestroyed) {
      return;
    }
    syncSessionFromEditor();
    const start = Math.min(session.selection.start, session.selection.end);
    const end = Math.max(session.selection.start, session.selection.end);
    if (start === end) {
      return;
    }
    const data = getRichTextClipboardData(
      session.text,
      session.textStyles,
      start,
      end,
    );
    if (!(MIME_TYPES.excalidrawRichText in data)) {
      return;
    }
    event.preventDefault();
    for (const [type, value] of Object.entries(data)) {
      event.clipboardData.setData(type, value);
    }
    if (cut) {
      followsScene = false;
      session.pasteText({ start, end }, "", null, { kind: "cut" });
      queueMicrotask(followCaretFromUnderPanels);
    }
  };

  if (onChange) {
    editable.oncopy = (event) => copyFromTextarea(event, false);
    editable.oncut = (event) => copyFromTextarea(event, true);
    editable.onpaste = async (event) => {
      if (surface.kind === "rich") {
        return pasteIntoRichSurface(event);
      }
      // we need to synchronously get the MIME types so we can preventDefault()
      // in the same tick (FF requires that)
      const mimeTypes = parseDataTransferEventMimeTypes(event);
      const plain = takePlainPaste();
      // rich text, our own or HTML (Tier 6): the textarea would paste its
      // plain text, so the session inserts it, with its styles
      const rich =
        plain ||
        mimeTypes.has(MIME_TYPES.excalidrawClipboard) ||
        mimeTypes.has(MIME_TYPES.excalidraw)
          ? null
          : getRichTextFromClipboard((type) =>
              event.clipboardData?.getData(type),
            );
      if (rich?.textStyles) {
        event.preventDefault();
        pasteStyledIntoTextarea(rich.text, rich.textStyles);
        return;
      }

      let dataList: ParsedDataTranferList | null = null;

      // when copy/pasting excalidraw elements, only paste the text content
      //
      // Note that these custom MIME types only work within the same family
      // of browsers, so won't work e.g. between chrome and firefox. We could
      // parse the text/plain for existence of excalidraw instead, but this
      // is an edge case
      if (
        mimeTypes.has(MIME_TYPES.excalidrawClipboard) ||
        mimeTypes.has(MIME_TYPES.excalidraw)
      ) {
        // must be called in the same tick
        event.preventDefault();

        dataList = await parseDataTransferEvent(event);

        try {
          const parsed = await parseClipboard(dataList);

          if (parsed.elements) {
            // the texts as they were typed: the editor wraps them itself
            const { text, textStyles } = getPastedElementsText(parsed.elements);
            if (text && textStyles && !plain) {
              pasteStyledIntoTextarea(text, textStyles);
            } else if (text) {
              const { start, end } = surface.getSelection();
              const value = surface.getValue();
              const newPos = start + text.length;
              surface.setValue(value.slice(0, start) + text + value.slice(end));
              surface.setSelection(newPos, newPos);

              editable.dispatchEvent(new Event("input"));
            }
          }

          // if excalidraw elements don't contain any text elements,
          // don't paste anything
          return;
        } catch {
          console.warn("failed to parse excalidraw clipboard data");
        }
      }

      dataList = dataList || (await parseDataTransferEvent(event));

      const textItem = dataList.findByType(MIME_TYPES.text);
      if (!textItem) {
        return;
      }
      const text = normalizeText(textItem.value);
      if (!text) {
        return;
      }
      const container = getContainerElement(
        element,
        app.scene.getNonDeletedElementsMap(),
      );

      if (container) {
        const boundTextElement = getBoundTextElement(
          container,
          app.scene.getNonDeletedElementsMap(),
        );
        const font = getFontString({
          fontSize:
            isStickyNoteElement(container) && boundTextElement
              ? boundTextElement.fontSize
              : app.state.currentItemFontSize,
          fontFamily:
            isStickyNoteElement(container) && boundTextElement
              ? boundTextElement.fontFamily
              : app.state.currentItemFontFamily,
        });
        const maxWidth = getBoundTextMaxWidth(container, boundTextElement);
        const { start, end } = surface.getSelection();
        const value = surface.getValue();
        const nextText = value.slice(0, start) + text + value.slice(end);
        const wrappedText = wrapText(
          nextText,
          font,
          maxWidth,
          app.renderEnvironment,
        );
        const width = Math.min(
          getTextWidth(wrappedText, font, app.renderEnvironment),
          maxWidth,
        );
        surface.applyBaseStyle({ width: `${width}px` });
      }
    };

    if (surface instanceof RichSurface) {
      // what an IME composes gets the style there was where it started,
      // whatever the composing did to the DOM
      let compositionStyle: TextRunStyle | null = null;
      // the rich surface doesn't let the browser edit: it hands each edit
      // here, the session takes it and commits, and the surface is given
      // the result (§12.3)
      surface.setHandlers({
        onEdit: (edit, { inputType, composition = false, selection }) => {
          if (isDestroyed) {
            return;
          }
          followsScene = false;
          // Enter in a list item continues or ends the list (§13); Shift+Enter
          // (`insertLineBreak`) and an IME's Enter are plain line breaks
          if (
            inputType === "insertParagraph" &&
            !composition &&
            session.continueList({
              start: edit.start,
              end: edit.end,
              direction: "none",
            })
          ) {
            // (the session wrote the result back into the surface)
            queueMicrotask(followCaretFromUnderPanels);
            return;
          }
          // Backspace at the start of an item's text removes its marker
          if (
            inputType === "deleteContentBackward" &&
            !composition &&
            session.removeListMarker(selection)
          ) {
            queueMicrotask(followCaretFromUnderPanels);
            return;
          }
          session.applyInputEdit(
            edit,
            composition ? compositionStyle : undefined,
            {
              kind: getEditChangeKind(inputType, composition),
              selectionBefore: selection,
            },
          );
          surface.setValue(session.text, session.selection);
          queueMicrotask(followCaretFromUnderPanels);
        },
        onCompositionStart: () => {
          session.setSelection(surface.getSelection());
          const { start, end } = session.selection;
          compositionStyle =
            session.typingStyle ??
            session.getInheritedStyle({ start, end, insert: "" });
        },
        onCompositionEnd: () => {
          compositionStyle = null;
        },
        onFormat: (format) => {
          app.actionManager.executeAction(
            format === "bold"
              ? actionToggleTextBold
              : format === "italic"
              ? actionToggleTextItalic
              : actionToggleTextUnderline,
            "keyboard",
          );
        },
        onHistory: (redo) => applyEditorHistory(redo),
        // a copy writes the text's styles too (Tier 6)
        getClipboardData: ({ start, end }) =>
          session.text === surface.getValue()
            ? getRichTextClipboardData(
                session.text,
                session.textStyles,
                Math.min(start, end),
                Math.max(start, end),
              )
            : null,
        // what the handler that threw left: the model is what counts
        onFailure: () => {
          if (!isDestroyed) {
            surface.setValue(session.text, session.selection);
          }
        },
      });
    }

    editable.oninput = (event) => {
      // the rich surface's own edits are no input events: what the browser
      // reports (an IME's) isn't the model's yet (see RichSurface)
      if (
        writingBack ||
        (surface.kind === "rich" && (event as InputEvent).inputType)
      ) {
        return;
      }
      followsScene = false;
      // diffs the value against the session's text, re-keys the styles and
      // commits (onChange). A value normalizing changed (tabs, line breaks,
      // NFC) is written back, with the caret where it was in it.
      session.syncFromValue(
        surface.getValue(),
        surface.getSelection().end,
        !!(event as InputEvent).isComposing,
      );
      // once the update, and any scroll it made (see
      // AppText.handleTextWysiwyg), is in the app's state
      queueMicrotask(followCaretFromUnderPanels);
    };
  }

  /**
   * Undo / redo in the rich editor: puts back the text, its styles and the
   * selection from the editor's own stack, and commits them.
   */
  const applyEditorHistory = (redo: boolean) => {
    if (!undoStack || isDestroyed) {
      return;
    }
    // (what the browser did that the stack doesn't have yet, first)
    if (surface instanceof RichSurface) {
      surface.flushInput();
    }
    const snapshot = redo ? undoStack.redo() : undoStack.undo();
    if (!snapshot) {
      return;
    }
    followsScene = false;
    session.restore(snapshot);
    surface.setValue(session.text, session.selection);
    queueMicrotask(followCaretFromUnderPanels);
  };

  editable.onkeydown = (event) => {
    armPlainPaste(event);
    const textStyleAction = getTextStyleShortcutAction(event, app);
    const historyKey = undoStack && getHistoryKey(event);
    if (historyKey) {
      // the editor's own stack, never the browser's (nor the canvas')
      event.preventDefault();
      if (!event.isComposing) {
        try {
          applyEditorHistory(historyKey === "redo");
        } catch (error) {
          // (a rich surface's: only it has the stack)
          (surface as RichSurface).handleFailure(error);
        }
      }
    } else if (textStyleAction) {
      // mandatory: browsers bind Ctrl+B/I/U, and a contentEditable bolds
      // natively
      event.preventDefault();
      app.actionManager.executeAction(textStyleAction, "keyboard");
    } else if (!event.shiftKey && actionZoomIn.keyTest(event)) {
      event.preventDefault();
      app.actionManager.executeAction(
        actionZoomIn,
        "api",
        getCaretZoomAnchor(),
      );
      updateWysiwygStyle();
    } else if (!event.shiftKey && actionZoomOut.keyTest(event)) {
      event.preventDefault();
      app.actionManager.executeAction(
        actionZoomOut,
        "api",
        getCaretZoomAnchor(),
      );
      updateWysiwygStyle();
    } else if (!event.shiftKey && actionResetZoom.keyTest(event)) {
      event.preventDefault();
      app.actionManager.executeAction(
        actionResetZoom,
        "api",
        getCaretZoomAnchor(),
      );
      updateWysiwygStyle();
    } else if (
      isTextAutoResizeShortcut(event) &&
      !isBoundToContainer(element)
    ) {
      event.preventDefault();
      // (not for the canvas, which acts on the selection)
      event.stopPropagation();
      app.actionManager.executeAction(
        actionTextAutoResize,
        "keyboard",
        app.scene.getElement(element.id),
      );
    } else if (actionDecreaseFontSize.keyTest(event)) {
      app.actionManager.executeAction(actionDecreaseFontSize);
    } else if (actionIncreaseFontSize.keyTest(event)) {
      app.actionManager.executeAction(actionIncreaseFontSize);
    } else if (event.key === KEYS.ESCAPE) {
      event.preventDefault();
      submittedViaKeyboard = true;
      handleSubmit();
    } else if (actionSaveToActiveFile.keyTest(event)) {
      event.preventDefault();
      handleSubmit();
      app.actionManager.executeAction(actionSaveToActiveFile, "keyboard");
    } else if (actionSaveFileToDisk.keyTest(event)) {
      event.preventDefault();
      handleSubmit();
      app.actionManager.executeAction(actionSaveFileToDisk, "keyboard");
    } else if (event.key === KEYS.ENTER && event[KEYS.CTRL_OR_CMD]) {
      event.preventDefault();
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      // Cmd/Ctrl+Shift+Enter ticks the checklist items at the caret (D23);
      // anywhere else it submits, as Cmd/Ctrl+Enter does
      if (event.shiftKey && !event.altKey) {
        syncSessionFromEditor();
        if (session.tickChecklist()) {
          return;
        }
      }
      submittedViaKeyboard = true;
      handleSubmit();
    } else if (
      event.key === KEYS.ENTER &&
      !event.shiftKey &&
      !event.altKey &&
      surface.kind === "textarea" &&
      !event.isComposing &&
      event.keyCode !== 229
    ) {
      // Enter in a list item continues or ends the list (§13); anywhere
      // else, and with Shift, the textarea breaks the line itself. (The rich
      // surface does it on its `insertParagraph`.)
      syncSessionFromEditor();
      if (session.continueList()) {
        event.preventDefault();
        queueMicrotask(followCaretFromUnderPanels);
      }
    } else if (
      event.key === KEYS.BACKSPACE &&
      !event[KEYS.CTRL_OR_CMD] &&
      !event.altKey &&
      surface.kind === "textarea" &&
      !event.isComposing &&
      event.keyCode !== 229
    ) {
      // Backspace at the start of a list item's text removes its marker
      // (§13); anywhere else the textarea deletes itself. (The rich surface
      // does it on its `deleteContentBackward`.)
      syncSessionFromEditor();
      if (session.removeListMarker()) {
        event.preventDefault();
        queueMicrotask(followCaretFromUnderPanels);
      }
    } else if (
      event.key === KEYS.TAB ||
      (event[KEYS.CTRL_OR_CMD] &&
        (event.code === CODES.BRACKET_LEFT ||
          event.code === CODES.BRACKET_RIGHT))
    ) {
      event.preventDefault();
      if (event.isComposing) {
        return;
      }
      syncSessionFromEditor();
      // (one undo step, made of the edits and the input that follows them)
      const before = session.snapshot();
      if (event.shiftKey || event.code === CODES.BRACKET_LEFT) {
        outdent();
      } else {
        indent();
      }
      renumberMovedListItems(before.text);
      // We must send an input event to resize the element
      editable.dispatchEvent(new Event("input"));
      session.recordChange("other", before);
    }
  };

  /**
   * After an indent or outdent: the numbered list items it moved count at
   * their new level, and the ones after them at both levels (D24). The
   * session takes the edits, as it took the indent's.
   */
  const renumberMovedListItems = (previousText: string) => {
    let { start, end, direction } = surface.getSelection();
    const edits = getListReindentEdits(
      previousText,
      session.text,
      session.textStyles,
      { start, end },
    );
    if (!edits.length) {
      return;
    }
    // (a selection keeps the numbers at its ends inside it, a caret stays
    // before the number it's at)
    const collapsed = start === end;
    for (const edit of edits) {
      session.applyEdit(edit, edit.style);
      start = mapOffsetThroughEdit(start, edit, "before");
      end = mapOffsetThroughEdit(end, edit, collapsed ? "before" : "after");
    }
    surface.setValue(session.text, { start, end, direction });
  };

  const TAB_SIZE = 4;
  const TAB = " ".repeat(TAB_SIZE);
  const RE_LEADING_TAB = new RegExp(`^ {1,${TAB_SIZE}}`);
  const indent = () => {
    syncSessionFromEditor();
    const { start: selectionStart, end: selectionEnd } = surface.getSelection();
    const linesStartIndices = getSelectedLinesStartIndices();

    let value = surface.getValue();
    // (in descending order, so each edit's offsets hold)
    linesStartIndices.forEach((startIndex: number) => {
      const startValue = value.slice(0, startIndex);
      const endValue = value.slice(startIndex);

      value = `${startValue}${TAB}${endValue}`;
      // the session takes the edits first: the input that follows then
      // finds nothing left to diff. The indent is unstyled.
      session.applyEdit(
        { start: startIndex, end: startIndex, insert: TAB },
        {},
      );
    });

    surface.setValue(value);

    surface.setSelection(
      selectionStart + TAB_SIZE,
      selectionEnd + TAB_SIZE * linesStartIndices.length,
    );
  };

  const outdent = () => {
    syncSessionFromEditor();
    const { start: selectionStart, end: selectionEnd } = surface.getSelection();
    const linesStartIndices = getSelectedLinesStartIndices();
    const removedTabs: number[] = [];

    let value = surface.getValue();
    linesStartIndices.forEach((startIndex) => {
      const tabMatch = value
        .slice(startIndex, startIndex + TAB_SIZE)
        .match(RE_LEADING_TAB);

      if (tabMatch) {
        const startValue = value.slice(0, startIndex);
        const endValue = value.slice(startIndex + tabMatch[0].length);

        // Delete a tab from the line
        value = `${startValue}${endValue}`;
        removedTabs.push(startIndex);
        session.applyEdit({
          start: startIndex,
          end: startIndex + tabMatch[0].length,
          insert: "",
        });
      }
    });

    surface.setValue(value);

    if (removedTabs.length) {
      const nextSelectionStart =
        selectionStart > removedTabs[removedTabs.length - 1]
          ? Math.max(
              selectionStart - TAB_SIZE,
              removedTabs[removedTabs.length - 1],
            )
          : // If the cursor is before the first tab removed, ex:
            // Line| #1
            //     Line #2
            // Lin|e #3
            // we should reset the selectionStart to his initial value.
            selectionStart;
      surface.setSelection(
        nextSelectionStart,
        Math.max(
          nextSelectionStart,
          selectionEnd - TAB_SIZE * removedTabs.length,
        ),
      );
    }
  };

  /**
   * @returns indices of start positions of selected lines, in reverse order
   */
  const getSelectedLinesStartIndices = () => {
    const selection = surface.getSelection();
    const value = surface.getValue();
    let selectionStart = selection.start;
    const selectionEnd = selection.end;

    // chars before selectionStart on the same line
    const startOffset = value.slice(0, selectionStart).match(/[^\n]*$/)![0]
      .length;
    // put caret at the start of the line
    selectionStart = selectionStart - startOffset;

    const selected = value.slice(selectionStart, selectionEnd);

    return selected
      .split("\n")
      .reduce(
        (startIndices, line, idx, lines) =>
          startIndices.concat(
            idx
              ? // curr line index is prev line's start + prev line's length + \n
                startIndices[idx - 1] + lines[idx - 1].length + 1
              : // first selected line
                selectionStart,
          ),
        [] as number[],
      )
      .reverse();
  };

  const stopEvent = (event: Event) => {
    if (event.target instanceof ownerWindow.HTMLCanvasElement) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  // using a state variable instead of passing it to the handleSubmit callback
  // so that we don't need to create separate a callback for event handlers
  let submittedViaKeyboard = false;
  const handleSubmit = () => {
    // prevent double submit
    if (isDestroyed) {
      return;
    }

    // what the browser did to the rich surface that the session doesn't
    // have yet (a composition under way, a pending reconcile)
    if (surface instanceof RichSurface) {
      surface.flushInput();
    }

    isDestroyed = true;
    // what's in the editor, even if it never reported it (onSubmit writes
    // it), before cleanup takes the style state down
    syncSessionFromEditor({ silent: true });
    // cleanup must be run before onSubmit otherwise when app blurs the wysiwyg
    // it'd get stuck in an infinite loop of blur→onSubmit after we re-focus the
    // wysiwyg on update
    cleanup();
    // torn down with the app (see AppText.destroy): its scene is gone, and
    // what was typed is in the last change it reported
    if (app.unmounted) {
      return;
    }
    const updateElement = app.scene.getElement<ExcalidrawTextElement>(
      element.id,
    );
    // gone from the scene (see the scene update handler below): the edit
    // still ends, and nothing is written
    const container =
      updateElement && !updateElement.isDeleted
        ? getContainerElement(
            updateElement,
            app.scene.getNonDeletedElementsMap(),
          )
        : null;

    if (updateElement && container) {
      if (session.text.trim()) {
        const boundTextElementId = getBoundTextElementId(container);
        if (!boundTextElementId || boundTextElementId !== element.id) {
          app.scene.mutateElement(container, {
            boundElements: (container.boundElements || []).concat({
              type: "text",
              id: element.id,
            }),
          });
        } else if (isArrowElement(container)) {
          // updating an arrow label may change bounds, prevent stale cache:
          bumpVersion(container);
        }
      } else {
        app.scene.mutateElement(container, {
          boundElements: container.boundElements?.filter(
            (ele) =>
              !isTextElement(
                ele as ExcalidrawTextElement | ExcalidrawLinearElement,
              ),
          ),
        });
      }

      redrawTextBoundingBox(
        updateElement,
        container,
        app.scene,
        app.renderEnvironment,
      );
    }

    onSubmit({
      viaKeyboard: submittedViaKeyboard,
      nextOriginalText: session.text,
      nextTextStyles: session.styled ? session.textStyles : undefined,
    });
  };

  // The textarea also blurs when the window does (switching tabs or apps).
  // It stays the document's active element then, and gets the focus back
  // with the window: the edit goes on. Only a focus that moved elsewhere in
  // the document submits.
  const handleBlur = (event?: FocusEvent) => {
    // the text link editor (Tier 6) takes the focus while it's open: the
    // edit goes on, and gets the focus back after
    if (
      event?.relatedTarget instanceof ownerWindow.Element &&
      event.relatedTarget.closest(`.${TEXT_LINK_EDITOR_CLASS}`)
    ) {
      return;
    }
    if (ownerDocument.activeElement !== editable) {
      handleSubmit();
      return;
    }
    // nobody is typing while the window is away
    followsScene = true;
  };

  // The window lost focus while submit was disabled for a press (see
  // temporarilyDisableSubmit), whose pointerup may never come: the press is
  // over, and submit on blur is back.
  const onWindowBlur = () => {
    ownerWindow.removeEventListener("blur", onWindowBlur);
    ownerWindow.removeEventListener("pointerup", bindBlurEvent);
    editable.onblur = handleBlur;
    handleBlur();
  };

  const cleanup = () => {
    // (the canvas takes the editor's place under the pointer, with the
    // cursor given to it for around the editor: see the pointermove below)
    app.cursor.reset();
    // remove events to ensure they don't late-fire
    editable.onblur = null;
    editable.oninput = null;
    editable.onkeydown = null;
    editable.oncopy = null;
    editable.oncut = null;
    ownerWindow.clearTimeout(plainPasteTimer);
    editable.removeEventListener("compositionend", onCompositionEnd);
    for (const type of SELECTION_EVENTS) {
      editable.removeEventListener(type, scheduleSelectionSync);
    }
    ownerDocument.removeEventListener("selectionchange", scheduleSelectionSync);
    if (selectionSyncFrame !== null) {
      ownerWindow.cancelAnimationFrame(selectionSyncFrame);
      selectionSyncFrame = null;
    }
    if (
      editorJotaiStore.get(textEditorStyleStateAtom)?.elementId === element.id
    ) {
      editorJotaiStore.set(textEditorStyleStateAtom, null);
    }
    onSession?.(null);

    if (observer) {
      observer.disconnect();
    }

    ownerWindow.removeEventListener("resize", updateWysiwygStyle);
    ownerWindow.removeEventListener("wheel", stopEvent, true);
    ownerWindow.removeEventListener("pointerdown", onPointerDown, {
      capture: true,
    });
    ownerWindow.removeEventListener("pointerup", bindBlurEvent);
    ownerWindow.removeEventListener("blur", onWindowBlur);
    ownerWindow.removeEventListener("beforeunload", handleSubmit);
    unbindUpdate();
    unsubOnChange();
    unbindOnScroll();
    editorBox?.removeEventListener("scroll", onEditorBoxScroll);
    editorBox?.style.removeProperty("left");
    editorBox?.style.removeProperty("right");

    surface.destroy();
  };

  const bindBlurEvent = (event?: MouseEvent) => {
    ownerWindow.removeEventListener("pointerup", bindBlurEvent);
    // Deferred so that the pointerdown that initiates the wysiwyg doesn't
    // trigger the blur on ensuing pointerup.
    // Also to handle cases such as picking a color which would trigger a blur
    // in that same tick.
    const target = event?.target;

    const isPropertiesTrigger =
      target instanceof ownerWindow.HTMLElement &&
      target.classList.contains("properties-trigger");
    const isPropertiesContent =
      (target instanceof ownerWindow.HTMLElement ||
        target instanceof ownerWindow.SVGElement) &&
      !!(target as Element).closest(".properties-content");
    const inShapeActionsMenu =
      (target instanceof ownerWindow.HTMLElement ||
        target instanceof ownerWindow.SVGElement) &&
      (!!(target as Element).closest(`.${CLASSES.SHAPE_ACTIONS_MENU}`) ||
        !!(target as Element).closest(".compact-shape-actions-island"));

    ownerWindow.setTimeout(() => {
      // If we interacted within shape actions menu or its popovers/triggers,
      // keep submit disabled and don't steal focus back to textarea.
      if (inShapeActionsMenu || isPropertiesTrigger || isPropertiesContent) {
        return;
      }

      // Otherwise, re-enable submit on blur and refocus the editor. Never
      // let the focus scroll the container: for a box reaching past the
      // viewport, revealing the caret the textarea has until the click's is
      // placed (the end of the value) would pan the canvas there.
      editable.onblur = handleBlur;
      surface.focus({ preventScroll: true });
      if (pendingInitialSelection) {
        surface.setSelection(
          pendingInitialSelection.start,
          pendingInitialSelection.end,
          "none",
          pendingInitialSelection.affinity,
        );
        pendingInitialSelection = null;
      }
    });
  };

  const temporarilyDisableSubmit = () => {
    editable.onblur = null;
    ownerWindow.addEventListener("pointerup", bindBlurEvent);
    // handle edge-case where pointerup doesn't fire e.g. due to user
    // alt-tabbing away
    ownerWindow.addEventListener("blur", onWindowBlur);
  };

  // prevent blur when changing properties from the menu
  const onPointerDown = (event: PointerEvent) => {
    const target = event?.target;

    // panning canvas
    if (event.button === POINTER_BUTTON.WHEEL) {
      // before the pan starts: it focuses the container, blurring the editor
      temporarilyDisableSubmit();
      // trying to pan by clicking inside text area itself -> handle here
      if (getTextEditorSurfaceOf(target)) {
        event.preventDefault();
        app.pan.start(event);
      }
      return;
    }

    // alt+drag on the text being edited duplicates it, as on the canvas:
    // finish the edit keeping the text selected, then hand the press to the
    // canvas (the editor is gone by then, so the canvas receives the drag)
    if (
      event.altKey &&
      !event[KEYS.CTRL_OR_CMD] &&
      event.button === POINTER_BUTTON.MAIN &&
      surface.contains(target as Node | null) &&
      (app.state.activeTool.type === "selection" ||
        app.state.activeTool.type === "lasso")
    ) {
      event.preventDefault();
      event.stopPropagation();
      submittedViaKeyboard = true;
      handleSubmit();
      app.duplicate.handOverTextEditorPress(event, element.id);
      return;
    }

    // the auto-resize toggle on the box of the text being edited unwraps it
    // without leaving the editor
    if (
      event.button === POINTER_BUTTON.MAIN &&
      target instanceof ownerWindow.HTMLCanvasElement &&
      app.text.handleTextAutoResizeHandlePointerDown(
        app.scene.getSelectedElements(app.state),
        viewportCoordsToSceneCoords(event, app.state),
      )
    ) {
      // the press is the editor's: the canvas would otherwise act on it
      event.preventDefault();
      event.stopPropagation();
      temporarilyDisableSubmit();
      return;
    }

    // dragging a side of the text being edited resizes it (changing where it
    // wraps) without leaving the editor; a mere click there still submits
    if (
      event.button === POINTER_BUTTON.MAIN &&
      target instanceof ownerWindow.HTMLCanvasElement &&
      app.text.resizeEditedTextOnPointerDown(event, handleSubmit)
    ) {
      // the press is the editor's: the canvas would otherwise act on it
      // (deselect, box-select)
      event.preventDefault();
      event.stopPropagation();
      temporarilyDisableSubmit();
      return;
    }

    const isPropertiesTrigger =
      target instanceof ownerWindow.HTMLElement &&
      target.classList.contains("properties-trigger");
    const isPropertiesContent =
      (target instanceof ownerWindow.HTMLElement ||
        target instanceof ownerWindow.SVGElement) &&
      !!(target as Element).closest(".properties-content");

    if (
      ((event.target instanceof ownerWindow.HTMLElement ||
        event.target instanceof ownerWindow.SVGElement) &&
        (event.target.closest(
          `.${CLASSES.SHAPE_ACTIONS_MENU}, .${CLASSES.ZOOM_ACTIONS}`,
        ) ||
          event.target.closest(".compact-shape-actions-island")) &&
        !isWritableElement(event.target)) ||
      isPropertiesTrigger ||
      isPropertiesContent
    ) {
      temporarilyDisableSubmit();
    } else if (
      event.target instanceof ownerWindow.HTMLCanvasElement &&
      // Vitest simply ignores stopPropagation, capture-mode, or rAF
      // so without introducing crazier hacks, nothing we can do
      !isTestEnv()
    ) {
      // On mobile, blur event doesn't seem to always fire correctly,
      // so we want to also submit on pointerdown outside the wysiwyg.
      // Done in the next frame to prevent pointerdown from creating a new text
      // immediately (if tools locked) so that users on mobile have chance
      // to submit first (to hide virtual keyboard).
      // Note: revisit if we want to differ this behavior on Desktop
      ownerWindow.requestAnimationFrame(() => {
        handleSubmit();
      });
    }
  };

  // FIXME after we start emitting updates from Store for appState.theme
  const unsubOnChange = app.onChangeEmitter.on((elements) => {
    if (app.state.theme !== LAST_THEME) {
      updateWysiwygStyle();
      renderSurface();
    }
  });

  // handle updates of textElement properties of editing element
  const unbindUpdate = app.scene.onUpdate(() => {
    const latestElement = app.scene.getElement(element.id);
    if (!latestElement || latestElement.isDeleted) {
      // the element went away under the edit (another tab's sync, a host's
      // update): so does the editor. After the update that's under way, and
      // unless that brought it back (a reset followed by a load).
      queueMicrotask(() => {
        const currentElement = app.scene.getElement(element.id);
        if (!currentElement || currentElement.isDeleted) {
          handleSubmit();
        }
      });
      return;
    }
    // (drawn now if the session already has its text, else once it gets
    // it, below or on the edit that follows)
    renderSurface();
    // Until the user types, the editor shows the scene's text: a change
    // from outside (another tab's sync, a collaborator's edit, a host's
    // update) is taken. Setting the value fires no input event: nothing is
    // written back.
    if (followsScene && isTextElement(latestElement)) {
      // the text and its styles (the editor's undo steps were of the text
      // that was replaced)
      const { text: prevText, textStyles: prevTextStyles } = session;
      session.adoptFromScene(latestElement);
      if (session.text !== prevText || session.textStyles !== prevTextStyles) {
        undoStack?.clear();
      }
      // (normalized, as the session took it)
      const nextValue = session.text;
      if (nextValue !== surface.getValue()) {
        const { start, end } = surface.getSelection();
        surface.setValue(nextValue, {
          start: Math.min(start, nextValue.length),
          end: Math.min(end, nextValue.length),
          direction: "none",
        });
      }
    }
    updateWysiwygStyle();
    const isPopupOpened = !!ownerDocument.activeElement?.closest(
      `.properties-content, .${TEXT_LINK_EDITOR_CLASS}`,
    );
    if (!isPopupOpened) {
      surface.focus({ preventScroll: true });
    }
  });

  const unbindOnScroll = app.onScrollChangeEmitter.on(() => {
    updateWysiwygStyle();
  });

  // The browser reveals an out-of-view caret by scrolling the nearest scroll
  // container: the editor's box, which clips it to the canvas area (off a
  // sidebar too, see updateEditorBoxInsets). Scrolled, the editor
  // would leave its text on the canvas; hand the offset to the canvas
  // instead, plus some room to spare, and put the box back: the canvas
  // follows the caret. Scroll events fire before the frame is painted, so
  // the box's shift is never seen, and the reveal never gets past the box —
  // to the editor root, whose overflow a host may override, or to a page
  // around an embedded editor. (A `scroll-padding` can't give the room: the
  // reveal only scrolls as far as the editor reaches, which ends at the
  // text.)
  const onEditorBoxScroll = () => {
    if (!editorBox) {
      return;
    }
    const { scrollLeft, scrollTop } = editorBox;
    if (!scrollLeft && !scrollTop) {
      return;
    }
    editorBox.scrollLeft = 0;
    editorBox.scrollTop = 0;
    // the box only scrolls right and down (it can't go below 0)
    const panX = scrollLeft && scrollLeft + CARET_FOLLOW_PADDING;
    const panY = scrollTop && scrollTop + CARET_FOLLOW_PADDING;
    app.viewport.translate((state) => ({
      scrollX: state.scrollX - panX / state.zoom.value,
      scrollY: state.scrollY - panY / state.zoom.value,
    }));
  };
  editorBox?.addEventListener("scroll", onEditorBoxScroll);

  // ---------------------------------------------------------------------------
  // the session's selection (and so the style controls) follows the editor's

  const SELECTION_EVENTS = ["select", "keyup", "pointerup"] as const;
  let selectionSyncFrame: number | null = null;
  const scheduleSelectionSync = () => {
    if (selectionSyncFrame !== null) {
      return;
    }
    selectionSyncFrame = ownerWindow.requestAnimationFrame(() => {
      selectionSyncFrame = null;
      if (!isDestroyed) {
        session.setSelection(readSelection());
      }
    });
  };

  // a composition's input is left out of NFC (I4) until it ends: the last
  // input event of a composition comes before its end
  const onCompositionEnd = () => {
    const value = surface.getValue();
    if (!isDestroyed && !session.isSyncedWith(value)) {
      session.syncFromValue(value, surface.getSelection().end, false);
    }
  };

  // ---------------------------------------------------------------------------

  let isDestroyed = false;
  // Whether the editor takes the scene's text when it changes from outside
  // (see the scene update handler). Typing makes the text the user's draft,
  // which is theirs until submitted: a collaborator typing into the same
  // text doesn't change it under them. The window going away gives it back
  // to the scene.
  let followsScene = true;

  if (autoSelect && !pendingInitialSelection) {
    // select on init (focusing is done separately inside the bindBlurEvent()
    // because we need it to happen *after* the blur event from `pointerdown`)
    surface.selectAll();
  }
  bindBlurEvent();

  // reposition wysiwyg in case of canvas is resized. Using ResizeObserver
  // is preferred so we catch changes from host, where window may not resize.
  let observer: ResizeObserver | null = null;
  if (canvas && "ResizeObserver" in ownerWindow) {
    observer = new ownerWindow.ResizeObserver(() => {
      updateWysiwygStyle();
    });
    observer.observe(canvas);
  } else {
    ownerWindow.addEventListener("resize", updateWysiwygStyle);
  }

  editable.onpointerdown = (event) => event.stopPropagation();
  if (surface instanceof RichSurface) {
    const richSurface = surface;
    // A click on a checklist box ticks it (D23), the caret and the focus
    // staying where they are. Every press on it does: a double-click ticks
    // it twice, and never selects the box as a word.
    // A Cmd/Ctrl+click on a text link opens it (Tier 6), through the
    // canvas' link path; the caret stays where it is.
    editable.addEventListener("mousedown", (event) => {
      if (
        event.button !== POINTER_BUTTON.MAIN ||
        !event[KEYS.CTRL_OR_CMD] ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      try {
        const hit = getTextLinkAtEvent(event);
        const latest = app.scene.getNonDeletedElement(element.id);
        if (hit && latest) {
          event.preventDefault();
          app.openTextLink(latest, hit.link, event);
        }
      } catch (error) {
        richSurface.handleFailure(error);
      }
    });
    editable.addEventListener("mousedown", (event) => {
      if (
        event.button !== POINTER_BUTTON.MAIN ||
        event.shiftKey ||
        event.altKey ||
        event[KEYS.CTRL_OR_CMD]
      ) {
        return;
      }
      try {
        const box = getChecklistBoxAtEvent(event);
        if (box) {
          event.preventDefault();
          session.tickChecklist(box.offset);
        }
      } catch (error) {
        // (as the surface's own handlers: the session goes on)
        richSurface.handleFailure(error);
      }
    });
    // (a pointer over a box, or over a link with Cmd/Ctrl held, shows it
    // can be clicked)
    editable.addEventListener("pointermove", (event) => {
      editable.style.cursor =
        getChecklistBoxAtEvent(event) ||
        (event[KEYS.CTRL_OR_CMD] && getTextLinkAtEvent(event))
          ? "pointer"
          : "";
    });
  }
  // (the cursor the canvas will have once the pointer leaves the editor)
  editable.addEventListener("pointermove", (event) =>
    app.text.primeCursorAroundEditedText(
      viewportCoordsToSceneCoords(event, app.state),
    ),
  );

  // rAF (+ capture to by doubly sure) so we don't catch te pointerdown that
  // triggered the wysiwyg
  ownerWindow.requestAnimationFrame(() => {
    ownerWindow.addEventListener("pointerdown", onPointerDown, {
      capture: true,
    });
  });
  ownerWindow.addEventListener("beforeunload", handleSubmit);
  editable.addEventListener("compositionend", onCompositionEnd);
  for (const type of SELECTION_EVENTS) {
    editable.addEventListener(type, scheduleSelectionSync);
  }
  ownerDocument.addEventListener("selectionchange", scheduleSelectionSync);
  editorBox!.appendChild(editable);

  onSession?.(session);

  return handleSubmit;
};
