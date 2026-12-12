import {
  isDevEnv,
  KEYS,
  POINTER_BUTTON,
  SVG_NS,
  viewportCoordsToSceneCoords,
} from "@excalidraw/common";
import { getElementAbsoluteCoords } from "@excalidraw/element";
import { pointFrom, pointRotateRads, type Radians } from "@excalidraw/math";

import type {
  ExcalidrawTextElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { t } from "../i18n";

import {
  CanvasTextLayout,
  segmentAt,
  type TextPosition,
} from "./canvasTextLayout";

import type App from "../components/App";

export const isCanvasTextEditorEnabled = (app: App) => {
  const { ownerWindow } = app;
  const flag = new ownerWindow.URLSearchParams(ownerWindow.location.search).get(
    "canvasEditor",
  );
  return (
    !!ownerWindow.Intl.Segmenter &&
    (flag === "1" ||
      (flag === null && isDevEnv() && !app.editorInterface.isTouchScreen))
  );
};

type Range = { start: number; end: number };

/**
 * The scene canvas paints the element itself. The textarea is the input
 * device: it owns the authored value, native edits, undo and the selection.
 * Only the caret and selection rectangles are overlaid, in text coordinates.
 */
export class CanvasTextEditor {
  private readonly graphemes;
  private readonly words;
  private readonly decorations;
  private readonly caret;
  private readonly highlights;
  private readonly mirror;
  private readonly listeners;
  private layout: CanvasTextLayout;
  private layoutVersion: number;
  private preferredRow?: TextPosition;
  // Keep the original side of a soft break while Shift moves the focus.
  private anchorRow?: number;
  private preferredX?: number;
  private composition: { start: number; suffixLength: number } | null = null;
  private drag: { initial: Range; clicks: number; timer?: number } | null =
    null;

  constructor(
    private app: App,
    private input: HTMLTextAreaElement,
    public element: NonDeleted<ExcalidrawTextElement>,
    box: HTMLDivElement,
    private reveal: () => void,
  ) {
    const { ownerWindow, ownerDocument } = app;
    this.graphemes = new ownerWindow.Intl.Segmenter();
    this.words = new ownerWindow.Intl.Segmenter(undefined, {
      granularity: "word",
    });
    this.mirror = ownerDocument.createElement("div");
    this.layout = this.createLayout();
    this.layoutVersion = element.versionNonce;
    this.decorations = ownerDocument.createElement("div");
    this.decorations.className = "excalidraw-text-selection";
    this.decorations.setAttribute("aria-hidden", "true");
    // Removing a DOM node during input ends Chrome's typing undo group.
    // Keep the caret, the highlight path and the bidi mirror mounted.
    this.caret = ownerDocument.createElement("div");
    this.caret.className = "caret";
    const svg = ownerDocument.createElementNS(SVG_NS, "svg");
    this.highlights = ownerDocument.createElementNS(SVG_NS, "path");
    svg.append(this.highlights);
    this.decorations.append(this.caret, svg);
    box.append(this.decorations);
    // The browser's reveal can refer to an entirely different row.
    box.style.overflow = "clip";
    input.dataset.canvasEditor = "true";
    input.setAttribute("aria-label", t("toolBar.text"));

    this.listeners = new ownerWindow.AbortController();
    const options = { signal: this.listeners.signal };
    input.addEventListener("mousedown", this.onMouseDown, options);
    ownerWindow.addEventListener("mousemove", this.onMouseMove, options);
    ownerWindow.addEventListener("mouseup", this.stopDrag, options);
    ownerWindow.addEventListener("blur", this.stopDrag, options);
    input.addEventListener("focus", this.paintSelection, options);
    input.addEventListener("blur", this.paintSelection, options);
    input.addEventListener("select", this.paintSelection, options);
    input.addEventListener("selectionchange", this.paintSelection, options);
    ownerDocument.addEventListener(
      "selectionchange",
      this.paintSelection,
      options,
    );
    input.addEventListener(
      "compositionstart",
      () => {
        this.composition = {
          start: input.selectionStart,
          // The IME's cursor can move inside the preedit text.
          suffixLength: input.value.length - input.selectionEnd,
        };
      },
      options,
    );
    input.addEventListener(
      "compositionend",
      () => {
        this.composition = null;
        this.paintSelection();
      },
      options,
    );
    ownerDocument.fonts?.addEventListener?.(
      "loadingdone",
      this.refreshMetrics,
      options,
    );
  }

  destroy() {
    this.stopDrag();
    this.listeners.abort();
    this.decorations.parentElement?.style.removeProperty("overflow");
    this.decorations.remove();
    this.mirror.remove();
  }

  private createLayout() {
    const layout = new CanvasTextLayout(
      this.app,
      this.element,
      this.graphemes,
      this.mirror,
    );
    // Firefox can stop native word movement at a textarea wrap. Only
    // allow wrapping when it helps locate the IME on a wrapped drawing.
    const wraps = layout.rows.some(
      ({ start }, i) => i > 0 && this.element.originalText[start - 1] !== "\n",
    );
    this.input.style.whiteSpace = wraps ? "pre-wrap" : "pre";
    this.input.style.wordBreak = wraps ? "break-word" : "normal";
    return layout;
  }

  private refreshMetrics = () => {
    this.layoutVersion = this.element.versionNonce;
    this.layout = this.createLayout();
    this.paintSelection();
  };

  update(element: NonDeleted<ExcalidrawTextElement>) {
    const changed =
      this.element !== element || this.layoutVersion !== element.versionNonce;
    this.element = element;
    this.decorations.style.transform = this.input.style.transform;
    this.decorations.style.color = this.input.style.color;
    if (changed) {
      this.refreshMetrics();
    } else {
      this.paintSelection();
    }
  }

  onInput() {
    this.preferredRow = undefined;
    this.anchorRow = undefined;
    this.preferredX = undefined;
  }

  private get anchor() {
    return this.input.selectionDirection === "backward"
      ? this.input.selectionEnd
      : this.input.selectionStart;
  }

  private get focus() {
    const offset =
      this.input.selectionDirection === "backward"
        ? this.input.selectionStart
        : this.input.selectionEnd;
    return this.layout.position(
      offset,
      this.preferredRow?.offset === offset ? this.preferredRow.row : undefined,
    );
  }

  getCaretPoint() {
    return this.layout.pointAt(this.focus);
  }

  initialCaret(x: number, y: number) {
    this.preferredRow = this.layout.hitTest(x, y);
    this.anchorRow = this.preferredRow.row;
    return this.preferredRow.offset;
  }

  private select(anchor: number, focus: TextPosition) {
    if (anchor === focus.offset) {
      this.anchorRow = focus.row;
    }
    this.preferredRow = focus;
    this.input.setSelectionRange(
      Math.min(anchor, focus.offset),
      Math.max(anchor, focus.offset),
      anchor > focus.offset ? "backward" : "forward",
    );
    this.paintSelection();
    this.reveal();
  }

  paintSelection = () => {
    const { input, layout } = this;
    const { ownerDocument } = this.app;
    const stroke = 1.5 / this.app.state.zoom.value;
    const focused = ownerDocument.activeElement === input;
    const start = this.composition?.start ?? input.selectionStart;
    const end = this.composition
      ? input.value.length - this.composition.suffixLength
      : input.selectionEnd;
    if (start < end) {
      const path = layout.selection(start, end).map(({ left, right, top }) => {
        const bottom = top + layout.lineHeight;
        const y = this.composition ? bottom - stroke : top;
        return `M${left} ${y}H${right}V${bottom}H${left}Z`;
      });
      this.highlights.setAttribute(
        "class",
        this.composition ? "composition" : "selection",
      );
      this.highlights.setAttribute("d", path.join(""));
    } else {
      this.highlights.removeAttribute("d");
      this.highlights.removeAttribute("class");
    }
    this.caret.hidden = !focused || input.selectionStart !== input.selectionEnd;
    if (!this.caret.hidden) {
      const { x, y } = this.getCaretPoint();
      Object.assign(this.caret.style, {
        left: `${x - stroke / 2}px`,
        top: `${y}px`,
        width: `${stroke}px`,
        height: `${layout.lineHeight}px`,
      });
      for (const animation of this.caret.getAnimations?.() ?? []) {
        animation.currentTime = 0;
      }
    }
  };

  private hit(event: MouseEvent, clicks: number) {
    const [x, y, , , cx, cy] = getElementAbsoluteCoords(
      this.element,
      this.app.scene.getNonDeletedElementsMap(),
    );
    const point = viewportCoordsToSceneCoords(event, this.app.state);
    const [px, py] = pointRotateRads(
      pointFrom(point.x, point.y),
      pointFrom(cx, cy),
      -this.element.angle as Radians,
    );
    return this.layout.hitTest(
      px - x,
      py - y,
      clicks === 2 ? "character" : "caret",
    );
  }

  private expand({ offset }: TextPosition, clicks: number): Range {
    const value = this.input.value;
    if (clicks === 2) {
      const word = segmentAt(
        this.words.segment(value),
        value,
        Math.min(offset, value.length - 1),
      );
      if (word) {
        return { start: word.index, end: word.index + word.segment.length };
      }
    } else if (clicks >= 3) {
      const end = value.indexOf("\n", offset);
      return {
        start: offset ? value.lastIndexOf("\n", offset - 1) + 1 : 0,
        end: end < 0 ? value.length : end + 1,
      };
    }
    return { start: offset, end: offset };
  }

  // mousedown has the platform's click count. Suppress native hit testing
  // before the invisible textarea can place its own selection.
  private onMouseDown = (event: MouseEvent) => {
    if (event.button !== POINTER_BUTTON.MAIN || event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    this.input.focus({ preventScroll: true });
    this.preferredX = undefined;
    const clicks = event.shiftKey ? 1 : event.detail;
    const point = this.hit(event, clicks);
    const initial = event.shiftKey
      ? { start: this.anchor, end: this.anchor }
      : this.expand(point, clicks);
    this.drag = { initial, clicks };
    this.select(
      initial.start,
      clicks >= 2 ? this.layout.position(initial.end, point.row) : point,
    );
  };

  private onMouseMove = (event: MouseEvent) => {
    if (!this.drag) {
      return;
    }
    if (!(event.buttons & 1)) {
      this.stopDrag();
      return;
    }
    const { ownerWindow, state } = this.app;
    ownerWindow.clearTimeout(this.drag.timer);
    const { initial, clicks } = this.drag;
    const point = this.hit(event, clicks);
    const range = this.expand(point, clicks);
    const backward = range.start < initial.start;
    const offset = backward ? range.start : range.end;
    const moved = offset !== this.focus.offset;
    this.select(
      backward ? initial.end : initial.start,
      this.layout.position(offset, point.row),
    );
    // Panning brings a new row under a stationary pointer. Keep selecting
    // at the viewport edge until the pointer moves or we reach the end.
    // Pointer coordinates can be integral even at fractional display scales.
    const x = event.clientX - state.offsetLeft;
    const y = event.clientY - state.offsetTop;
    const edge = 4;
    if (
      moved &&
      (x < edge ||
        y < edge ||
        x > state.width - edge ||
        y > state.height - edge)
    ) {
      this.drag.timer = ownerWindow.setTimeout(
        () => this.onMouseMove(event),
        60,
      );
    }
  };

  private stopDrag = () => {
    this.app.ownerWindow.clearTimeout(this.drag?.timer);
    this.drag = null;
  };

  /** Leave typing, word movement, deletion and platform shortcuts native. */
  onKeyDown(event: KeyboardEvent) {
    if (this.composition || event.isComposing || event.keyCode === 229) {
      return true;
    }
    const { key, ctrlKey, metaKey, altKey } = event;
    const page = key === KEYS.PAGE_UP || key === KEYS.PAGE_DOWN;
    const vertical = page || key === KEYS.ARROW_UP || key === KEYS.ARROW_DOWN;
    const horizontal = key === KEYS.ARROW_LEFT || key === KEYS.ARROW_RIGHT;
    const boundary = key === "Home" || key === "End";
    const plain = !altKey && !ctrlKey && !metaKey;
    if (!plain || horizontal || boundary) {
      this.preferredX = undefined;
    }
    if (!horizontal && !vertical && !boundary) {
      return false;
    }

    const { layout } = this;
    const focus = this.focus;
    const anchor = this.anchor;
    let next: TextPosition;
    if (horizontal && plain) {
      // Firefox visits both sides of a hidden textarea wrap, which can
      // be in the middle of a canvas row even before the first edit.
      next = layout.moveHorizontal(
        focus,
        anchor === focus.offset
          ? focus
          : layout.position(anchor, this.anchorRow),
        key === KEYS.ARROW_RIGHT,
        event.shiftKey,
      );
    } else if (plain && vertical) {
      const { height, zoom } = this.app.state;
      const steps = page
        ? Math.max(1, Math.floor(height / zoom.value / layout.lineHeight))
        : 1;
      const up = key === KEYS.ARROW_UP || key === KEYS.PAGE_UP;
      const row = focus.row + (up ? -steps : steps);
      this.preferredX ??= layout.pointAt(focus).x;
      next =
        row < 0
          ? layout.position(0)
          : row >= layout.rows.length
          ? layout.position(this.input.value.length)
          : layout.hitTest(
              this.preferredX,
              (row + 0.5) * layout.lineHeight,
              up ? "up" : "down",
            );
    } else if (
      (plain && boundary) ||
      (!altKey && !ctrlKey && metaKey && horizontal)
    ) {
      const end = horizontal
        ? (key === KEYS.ARROW_RIGHT) !== layout.isRowRTL(focus.row)
        : key === "End";
      next = layout.caretAt(
        focus.row,
        end ? layout.endOfLine(focus.row) : layout.rows[focus.row].start,
        end,
      );
    } else {
      this.preferredRow = undefined;
      this.anchorRow = undefined;
      this.app.ownerWindow.requestAnimationFrame(this.reveal);
      return false;
    }
    event.preventDefault();
    this.select(event.shiftKey ? anchor : next.offset, next);
    return true;
  }
}
