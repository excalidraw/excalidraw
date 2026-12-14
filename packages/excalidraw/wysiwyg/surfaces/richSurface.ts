import { applyDarkModeFilter, isDevEnv, isRTL } from "@excalidraw/common";
import {
  alignWrappedText,
  diffText,
  getLineHeightInPx,
  getLineX,
  hasUnderline,
  isLinkStyled,
  isSafeTextStyleColor,
  mapOffsetThroughEdit,
  TEXT_LINK_COLOR,
} from "@excalidraw/element";

import type {
  AlignedLine,
  CaretAffinity,
  EditorSelection,
  RichTextLayout,
  RichTextRun,
  TextEdit,
} from "@excalidraw/element";
import type {
  ExcalidrawTextElement,
  TextAlign,
} from "@excalidraw/element/types";

import { fallBackToTextareaEditor } from "../textEditorMode";

import {
  RICH_HANG_CLASS,
  RICH_LINE_CLASS,
  RICH_SENTINEL_ATTR,
  domToOffset,
  getDomPointAffinity,
  isRenderedLine,
  markRenderedLine,
  offsetToDom,
  readDomText,
} from "./domOffsets";
import { getBeforeInputIntent } from "./richInput";
import { registerSurface, TEXT_EDITOR_CLASS, unregisterSurface } from "./types";

import type {
  TextEditorBaseStyle,
  TextEditorRenderOpts,
  TextEditorSurface,
} from "./types";

export const RICH_SURFACE_CLASS = "excalidraw-wysiwyg--rich";

/**
 * Repairs (the DOM found not showing the model) in one session after which
 * the next sessions get the textarea (§12.1): the model is always
 * committed, so nothing is lost.
 */
export const MAX_RICH_SURFACE_REPAIRS = 3;

/**
 * What the rich surface hands the editor: the DOM is never the source of
 * truth (D16). An edit goes to the model (the session), and the editor then
 * gives the surface its new value and selection (`setValue`).
 */
export type RichSurfaceHandlers = {
  /**
   * An edit of the text, from an input (`inputType`), or from what the
   * browser did to the DOM (`"reconcile"`), such as what an IME composed
   * (`composition`).
   */
  onEdit?: (
    edit: TextEdit,
    info: {
      inputType: string;
      composition?: boolean;
      /** the selection the edit was made at */
      selection: EditorSelection;
    },
  ) => void;
  /** an IME composition starts: its text gets the style there is now */
  onCompositionStart?: () => void;
  /** ...and ended, after its edit */
  onCompositionEnd?: () => void;
  /** the DOM was redrawn from the model, which it no longer showed */
  onRepair?: (repairs: number) => void;
  /**
   * A handler threw: the surface is given the model's value again (by the
   * editor), and redrawn. The editors opened next get the textarea.
   */
  onFailure?: (error: unknown) => void;
  /** undo / redo (the editor's own stack) */
  onHistory?: (redo: boolean) => void;
  /** the browser's own formatting commands (the iOS menu's B / I / U) */
  onFormat?: (format: "bold" | "italic" | "underline") => void;
  /**
   * What a copy of the selection writes, by MIME type (the text's styles
   * too, Tier 6); null: its plain text only
   */
  getClipboardData?: (
    selection: EditorSelection,
  ) => Record<string, string> | null;
};

/** one run of a line, as a span */
type RunView = {
  start: number;
  text: string;
  hang: boolean;
  css: string;
  /** a text link (Tier 6), shown as the span's title */
  link?: string;
};

/** one line, as a block (§12.2) */
type LineView = {
  start: number;
  end: number;
  hangEnd: number;
  hard: boolean;
  /** px from the box's left; `null`: placed by `text-align` instead */
  x: number | null;
  textAlign: TextAlign;
  /** the line box: `null` leaves it to CSS */
  height: number | null;
  fontSize: number | null;
  runs: RunView[];
};

type RenderedLine = {
  el: HTMLElement;
  view: LineView;
  /** what the line shows, offsets and placement aside */
  content: string;
};

// keys a style patch from the base styles must never set on the rich root:
// the browser never wraps (D15), and the root never scrolls
const IGNORED_BASE_STYLE_KEYS = new Set<string>([
  "whiteSpace",
  "wordBreak",
  "overflowWrap",
  "overflow",
  "resize",
]);

// text properties a host page's styles would otherwise hand the root, and
// that the canvas never applies (a textarea gets them reset by the browser's
// own stylesheet, a contentEditable doesn't): set inline, which no page
// rule overrides short of !important
const TEXT_PROPERTY_RESETS: readonly [string, string][] = [
  ["letter-spacing", "normal"],
  ["word-spacing", "normal"],
  ["text-indent", "0px"],
  ["text-transform", "none"],
  ["text-shadow", "none"],
  ["font-kerning", "auto"],
  ["font-feature-settings", "normal"],
  ["font-variant-ligatures", "normal"],
  ["hyphens", "manual"],
];

// decorations as the canvas draws them, within about a pixel (D18)
const DECORATION_CSS =
  "text-decoration-thickness:max(1px, .0625em);text-underline-offset:.12em";

const getRunCss = (
  element: ExcalidrawTextElement,
  run: RichTextRun,
  isDarkMode: boolean,
) => {
  const parts = [
    `line-height:${element.lineHeight}`,
    `font-size:${run.fontSize}px`,
  ];
  if (run.hang) {
    // never highlighted or decorated
    return parts.join(";");
  }
  const { style } = run;
  if (style.bold) {
    parts.push("font-weight:bold");
  }
  if (style.italic) {
    parts.push("font-style:italic");
  }
  // (a link without a color of its own: the link color, underlined)
  // (only plain CSS colors, which can't add declarations: restore and
  // paste only store those, but an element may come from anywhere)
  const ownColor = isSafeTextStyleColor(style.color) ? style.color : null;
  const color = ownColor ?? (isLinkStyled(style) ? TEXT_LINK_COLOR : null);
  if (color) {
    parts.push(`color:${applyDarkModeFilter(color, isDarkMode)}`);
  }
  if (isSafeTextStyleColor(style.highlight)) {
    parts.push(
      `background-color:${applyDarkModeFilter(style.highlight, isDarkMode)}`,
    );
  }
  const decorations = [
    hasUnderline(style) && "underline",
    style.strikethrough && "line-through",
  ].filter(Boolean);
  if (decorations.length) {
    parts.push(`text-decoration-line:${decorations.join(" ")}`, DECORATION_CSS);
  }
  return parts.join(";");
};

const getLineContent = (view: LineView) =>
  [
    view.end - view.start,
    view.hangEnd - view.start,
    view.hard ? 1 : 0,
    view.height,
    view.fontSize,
    view.x === null ? view.textAlign : "",
    ...view.runs.map(
      (run) =>
        `${run.start - view.start}:${run.hang ? 1 : 0}:${run.css}:${
          run.link ?? ""
        }:${run.text}`,
    ),
  ].join("\u0001");

/**
 * Our own contentEditable (Tier 4). It draws the text as the canvas does,
 * from the same layout: one block per layout line, so the browser never
 * wraps (D15), with a span per run.
 *
 * The DOM is a projection of the model: the text the surface was given
 * (`setValue`) and the element's layout (`render`). Its selection is kept in
 * the model's offsets, and put into the DOM whenever the root has the focus.
 */
export class RichSurface implements TextEditorSurface {
  readonly kind = "rich";
  readonly el: HTMLDivElement;

  /** the text the DOM shows */
  protected text = "";
  protected selection: EditorSelection = {
    start: 0,
    end: 0,
    direction: "none",
  };
  protected affinity: CaretAffinity = "downstream";
  /** the selection was set, and not yet put into the DOM (no focus) */
  private selectionToApply = false;

  /** the element last given to `render`, and its layout */
  private latest: {
    element: ExcalidrawTextElement;
    layout: RichTextLayout | null;
  } | null = null;
  /** the same, while its text is the surface's: what the lines are from */
  private shown: {
    element: ExcalidrawTextElement;
    layout: RichTextLayout | null;
  } | null = null;
  private shownVersion = -1;
  private isDarkMode = false;
  /** the root's width, which lines are aligned in */
  private boxWidth = 0;

  protected lines: RenderedLine[] = [];
  protected lineViews: LineView[] = [];
  protected handlers: RichSurfaceHandlers = {};

  /** an IME is composing: the DOM is its until it's done */
  protected composing = false;
  /** something asked to draw while composing */
  private flushPending = false;
  /** watches for what the browser does to the DOM (§12.5, D16) */
  private readonly observer: MutationObserver | null;
  /** the browser changed the DOM, and the model doesn't know yet */
  private mutated = false;
  /** the lines it changed, which can't be kept as they are */
  private readonly touchedLines = new Set<Node>();
  private reconcileScheduled = false;
  private reconciling = false;
  /** how many times this session's DOM had to be redrawn whole */
  repairs = 0;
  /** how many times one of its handlers threw */
  failures = 0;
  private destroyed = false;
  /** the root's listeners, as added (see listen) */
  private readonly listeners: [string, EventListener][] = [];

  constructor(ownerDocument: Document) {
    const el = ownerDocument.createElement("div");
    el.setAttribute("contenteditable", "true");
    el.tabIndex = 0;
    el.dataset.type = "wysiwyg";
    // Grammarly rewrites the DOM under us
    el.dataset.gramm = "false";
    el.setAttribute("role", "textbox");
    el.setAttribute("aria-multiline", "true");
    el.spellcheck = true;
    el.classList.add(TEXT_EDITOR_CLASS, RICH_SURFACE_CLASS);
    // never the page's (an RTL UI's): the text's, as the canvas draws it
    // (see flush)
    el.dir = "ltr";
    el.style.whiteSpace = "pre";
    el.style.overflow = "visible";
    for (const [property, value] of TEXT_PROPERTY_RESETS) {
      el.style.setProperty(property, value);
    }
    this.el = el;
    this.listen("beforeinput", this.onBeforeInput);
    this.listen("compositionstart", this.onCompositionStart);
    this.listen("compositionend", this.onCompositionEnd);
    this.listen("copy", this.onCopy);
    this.listen("cut", this.onCut);
    // dragging the selection would move text the browser's way: a press
    // in a selection starts a new one instead (see also the CSS)
    this.listen("dragstart", (event) => event.preventDefault());
    // (before the editor's blur, which submits: see textWysiwyg)
    this.listen("blur", this.onBlur);
    const MutationObserverImpl = ownerDocument.defaultView?.MutationObserver;
    this.observer = MutationObserverImpl
      ? new MutationObserverImpl(this.guard(this.onMutations))
      : null;
    this.observer?.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    registerSurface(this);
  }

  setHandlers(handlers: RichSurfaceHandlers) {
    this.handlers = handlers;
  }

  // ---------------------------------------------------------------------------
  // failures: a handler that throws must not leave the editor broken

  /** `handler`, with what it throws handled as a failure (handleFailure) */
  private guard<A extends unknown[]>(handler: (...args: A) => void) {
    return (...args: A) => {
      try {
        handler(...args);
      } catch (error) {
        this.handleFailure(error);
      }
    };
  }

  private listen<E extends Event>(type: string, handler: (event: E) => void) {
    const listener = this.guard((event: Event) => handler(event as E));
    this.el.addEventListener(type, listener);
    this.listeners.push([type, listener]);
  }

  /**
   * One of the surface's handlers (or the editor's, for it) threw (§12.1):
   * the session goes on, its DOM redrawn from the model, which is always
   * committed, so nothing is lost; the editors opened next get the textarea.
   */
  handleFailure(error: unknown) {
    if (this.destroyed) {
      return;
    }
    this.failures++;
    console.error(
      "rich text editor: an input handler failed; the next editors get the textarea",
      error,
    );
    fallBackToTextareaEditor();
    this.composing = false;
    this.flushPending = false;
    try {
      // what's in the DOM now may be the half of a drawing that threw: the
      // model wins, nothing is reconciled from it
      this.observer?.takeRecords();
      this.mutated = false;
      this.touchedLines.clear();
      // (the editor gives the surface the model's value and selection)
      this.handlers.onFailure?.(error);
      this.lines = [];
      this.el.replaceChildren();
      this.flush();
      this.applySelection();
    } catch (redrawError) {
      console.error(redrawError);
    }
  }

  // ---------------------------------------------------------------------------
  // input (§12.5): every edit goes through the model, the browser never
  // edits the DOM (an IME aside)

  /**
   * The event's target ranges, as one span of offsets into `domText`, the
   * text the DOM shows (`readDomText`) as the browser saw it.
   */
  private getTargetRange(event: InputEvent, domText: string) {
    const ranges =
      typeof event.getTargetRanges === "function"
        ? event.getTargetRanges()
        : [];
    if (!ranges.length) {
      return null;
    }
    const length = domText.length;
    let start = length;
    let end = 0;
    for (const range of ranges) {
      start = Math.min(
        start,
        domToOffset(this.el, range.startContainer, range.startOffset),
      );
      end = Math.max(
        end,
        domToOffset(this.el, range.endContainer, range.endOffset),
      );
    }
    return start <= end
      ? { start: Math.min(start, length), end: Math.min(end, length) }
      : null;
  }

  private onBeforeInput = (event: InputEvent) => {
    const { inputType } = event;
    if (
      event.isComposing ||
      inputType === "insertCompositionText" ||
      inputType === "deleteCompositionText"
    ) {
      // an IME edits the DOM itself until it's done
      return;
    }
    if (!event.cancelable) {
      // (Android's keyboards) the browser edits; the reconcile takes it
      return;
    }
    event.preventDefault();
    // the target ranges point into the DOM as the browser saw it: mapped
    // before the reconcile below redraws the lines they're in
    const domText = readDomText(this.el);
    let targetRange = this.getTargetRange(event, domText);
    // whatever the browser did before this, first
    this.reconcilePendingMutations();
    if (targetRange && domText !== this.text) {
      // ...then through what the model made of it (a caret stays one)
      const edit = diffText(domText, this.text)!;
      const { start, end } = targetRange;
      const mappedEnd = mapOffsetThroughEdit(end, edit, "after");
      targetRange = {
        start:
          start === end
            ? mappedEnd
            : Math.min(mapOffsetThroughEdit(start, edit, "before"), mappedEnd),
        end: mappedEnd,
      };
    }
    const selection = this.getSelection();
    const intent = getBeforeInputIntent({
      inputType,
      data: event.data ?? event.dataTransfer?.getData("text/plain") ?? null,
      text: this.text,
      selection,
      targetRange,
      lines: this.lineViews,
    });
    switch (intent.type) {
      case "edit":
        this.handlers.onEdit?.(intent.edit, { inputType, selection });
        break;
      case "history":
        this.handlers.onHistory?.(intent.redo);
        break;
      case "format":
        this.handlers.onFormat?.(intent.format);
        break;
    }
  };

  // ---------------------------------------------------------------------------
  // copy and cut (paste: see textWysiwyg): the model's text, never the DOM's,
  // which has no line breaks of its own and soft breaks the text hasn't

  /**
   * Writes the selected text as `text/plain` (and, styled, as rich text:
   * see `getClipboardData`); returns the selection, or null when there's
   * nothing to copy (the browser then copies nothing either).
   */
  private copySelection(event: ClipboardEvent) {
    // (the target is the span the selection starts in: the canvas' copy,
    // which takes any target that isn't an editor, is for elements)
    event.stopPropagation();
    this.reconcilePendingMutations();
    const selection = this.getSelection();
    if (selection.start === selection.end || !event.clipboardData) {
      return null;
    }
    event.preventDefault();
    const data = this.handlers.getClipboardData?.(selection) ?? {
      "text/plain": this.text.slice(selection.start, selection.end),
    };
    for (const [type, value] of Object.entries(data)) {
      event.clipboardData.setData(type, value);
    }
    return selection;
  }

  private onCopy = (event: ClipboardEvent) => {
    this.copySelection(event);
  };

  private onCut = (event: ClipboardEvent) => {
    const selection = this.copySelection(event);
    if (selection) {
      this.handlers.onEdit?.(
        { start: selection.start, end: selection.end, insert: "" },
        { inputType: "deleteByCut", selection },
      );
    }
  };

  // ---------------------------------------------------------------------------
  // composition (IME) and the reconcile: the browser's own edits

  private onCompositionStart = () => {
    this.reconcilePendingMutations();
    this.syncSelectionFromDom();
    this.handlers.onCompositionStart?.();
    this.composing = true;
  };

  private onCompositionEnd = () => {
    if (this.composing) {
      this.endComposition();
    }
  };

  // a blur ends a composition, taking what it composed: without taking
  // the focus back, which the editor gives it after a scene update
  private blurring = false;
  private onBlur = () => {
    // the DOM selection is the user's up to here: once the root has no
    // focus, a redraw may move it anywhere (see syncSelectionFromDom)
    this.syncSelectionFromDom(true);
    if (this.composing) {
      this.blurring = true;
      try {
        this.endComposition();
      } finally {
        this.blurring = false;
      }
    }
  };

  /** takes what the composition left in the DOM, as one edit */
  private endComposition() {
    this.composing = false;
    this.collectMutations(this.observer?.takeRecords() ?? []);
    this.reconcile(true);
    this.handlers.onCompositionEnd?.();
    if (this.flushPending) {
      this.flushPending = false;
      this.syncSelectionFromDom();
      this.flush();
      this.applySelection();
    }
  }

  /**
   * Takes what the browser did to the DOM into the model now (a composition
   * ends, a mutation is still pending), rather than in its own time.
   */
  flushInput() {
    if (this.composing) {
      this.endComposition();
    } else {
      this.reconcilePendingMutations();
    }
  }

  /** notes the lines the browser changed */
  private collectMutations(records: readonly MutationRecord[]) {
    const touch = (node: Node | null) => {
      let line = node;
      while (line && line.parentNode && line.parentNode !== this.el) {
        line = line.parentNode;
      }
      if (line && line !== this.el && isRenderedLine(line)) {
        this.touchedLines.add(line);
      }
    };
    for (const record of records) {
      this.mutated = true;
      touch(record.target);
      record.removedNodes.forEach(touch);
      record.addedNodes.forEach(touch);
    }
  }

  // (our own changes are taken, unseen, as they are made: see flush)
  private onMutations = (records: MutationRecord[]) => {
    this.collectMutations(records);
    if (!this.composing && !this.reconcileScheduled) {
      // autocorrect, spellcheck, extensions, keyboards that edit anyway
      this.reconcileScheduled = true;
      queueMicrotask(
        this.guard(() => {
          this.reconcileScheduled = false;
          this.reconcilePendingMutations();
        }),
      );
    }
  };

  private reconcilePendingMutations() {
    if (this.composing || this.reconciling || this.destroyed) {
      return;
    }
    this.collectMutations(this.observer?.takeRecords() ?? []);
    if (this.mutated) {
      this.reconcile(false);
    }
  }

  /** the DOM caret's offset into the text the DOM shows */
  private readDomCaret() {
    const selection = this.el.ownerDocument.getSelection();
    const focusNode = selection?.focusNode;
    return focusNode && this.el.contains(focusNode)
      ? domToOffset(this.el, focusNode, selection!.focusOffset)
      : undefined;
  }

  /**
   * The safety net (§12.5): what the DOM shows now that the model doesn't
   * goes to the model as one edit (the diff of the two texts, around the
   * DOM caret), and the lines the browser touched are drawn anew.
   */
  private reconcile(composition: boolean) {
    this.mutated = false;
    this.reconciling = true;
    try {
      const domText = readDomText(this.el);
      const edit =
        domText === this.text
          ? null
          : diffText(this.text, domText, this.readDomCaret());
      if (edit) {
        // (the editor gives the surface the result: setValue)
        this.handlers.onEdit?.(edit, {
          inputType: "reconcile",
          composition,
          selection: { ...this.selection },
        });
      }
      if (this.touchedLines.size || readDomText(this.el) !== this.text) {
        // the model didn't move, or not all the way: show it
        this.flush();
        this.applySelection();
      }
    } finally {
      this.reconciling = false;
    }
  }

  // ---------------------------------------------------------------------------
  // value

  getValue() {
    return this.text;
  }

  setValue(text: string, selection?: EditorSelection) {
    this.reconcilePendingMutations();
    if (text !== this.text) {
      this.text = text;
      this.shown =
        this.latest && this.latest.element.originalText === text
          ? this.latest
          : null;
      this.flush();
    }
    const next = selection ?? this.selection;
    this.setSelection(next.start, next.end, next.direction);
  }

  /**
   * Draws `element`'s layout, when its text is the surface's (the scene is
   * caught up with the model). Otherwise it's kept for `setValue` to draw
   * once the model gets there.
   */
  render(
    element: ExcalidrawTextElement,
    layout: RichTextLayout | null,
    opts?: TextEditorRenderOpts,
  ) {
    this.reconcilePendingMutations();
    this.latest = { element, layout };
    const isDarkMode = opts?.isDarkMode ?? this.isDarkMode;
    if (element.originalText !== this.text) {
      this.isDarkMode = isDarkMode;
      return;
    }
    if (
      this.shown?.element === element &&
      this.shown.layout === layout &&
      this.shownVersion === element.version &&
      isDarkMode === this.isDarkMode
    ) {
      return;
    }
    this.isDarkMode = isDarkMode;
    this.shown = this.latest;
    // (an element mutated in place, its alignment say, is the same object)
    this.shownVersion = element.version;
    this.syncSelectionFromDom();
    this.flush();
    this.applySelection();
  }

  // ---------------------------------------------------------------------------
  // lines

  private getBaseLineBox() {
    const element = this.shown?.element ?? this.latest?.element;
    return element
      ? {
          height: getLineHeightInPx(element.fontSize, element.lineHeight),
          fontSize: element.fontSize,
          textAlign: element.textAlign,
          lineHeight: element.lineHeight,
        }
      : null;
  }

  /**
   * Lines that show `text` plainly, laid out as `aligned` says, in the
   * root's direction (see flush).
   */
  private getPlainLineViews(aligned: readonly AlignedLine[]) {
    const base = this.getBaseLineBox();
    const css = [
      base && `line-height:${base.lineHeight}`,
      base && `font-size:${base.fontSize}px`,
    ]
      .filter(Boolean)
      .join(";");
    // the whitespace dropped at a wrap is out of the flow: `white-space:
    // pre` would have it take room in the line, which `text-align` aligns
    // (the canvas draws the line without it), and an RTL line puts it on
    // its left
    const hangCss = [css, "position:absolute"].filter(Boolean).join(";");
    return aligned.map((line): LineView => {
      const runs: RunView[] = [];
      if (line.end > line.start) {
        runs.push({
          start: line.start,
          text: this.text.slice(line.start, line.end),
          hang: false,
          css,
        });
      }
      if (line.hangEnd > line.end) {
        runs.push({
          start: line.end,
          text: this.text.slice(line.end, line.hangEnd),
          hang: true,
          css: hangCss,
        });
      }
      return {
        ...line,
        hard: line.hardBreak,
        x: null,
        textAlign: base?.textAlign ?? "left",
        height: base?.height ?? null,
        fontSize: base?.fontSize ?? null,
        runs,
      };
    });
  }

  /** the text's hard lines, unwrapped */
  private getHardLines(): AlignedLine[] {
    const lines: AlignedLine[] = [];
    let start = 0;
    for (const line of this.text.split("\n")) {
      const end = start + line.length;
      lines.push({
        start,
        end,
        hangEnd: end,
        hardBreak: end < this.text.length,
      });
      start = end + 1;
    }
    return lines;
  }

  private getLineViews(): LineView[] {
    const shown = this.shown;
    if (!shown) {
      // the scene hasn't caught up with the text: plain, hard lines only
      return this.getPlainLineViews(this.getHardLines());
    }
    const { element, layout } = shown;
    if (!layout) {
      // RTL text (or text that doesn't align): plain, one span per line (I2)
      return this.getPlainLineViews(
        alignWrappedText(this.text, element.text) ?? this.getHardLines(),
      );
    }
    return layout.lines.map(
      (line): LineView => ({
        start: line.start,
        end: line.end,
        hangEnd: line.hangEnd,
        hard: line.hardBreak,
        x: getLineX(line, element.textAlign, this.boxWidth),
        textAlign: element.textAlign,
        height: line.height,
        fontSize: line.fontSize,
        runs: line.runs.map((run) => ({
          start: run.start,
          text: run.text,
          hang: run.hang,
          css: getRunCss(element, run, this.isDarkMode),
          link: run.hang ? undefined : run.style.link,
        })),
      }),
    );
  }

  private placeLine(el: HTMLElement, view: LineView) {
    el.dataset.start = `${view.start}`;
    el.dataset.end = `${view.end}`;
    el.dataset.hangEnd = `${view.hangEnd}`;
    el.dataset.hard = view.hard ? "1" : "0";
    if (view.x !== null) {
      el.style.paddingLeft = `${view.x}px`;
    }
    let index = 0;
    for (const span of Array.from(el.children) as HTMLElement[]) {
      if (span.dataset.start !== undefined) {
        span.dataset.start = `${view.runs[index++].start}`;
      }
    }
  }

  private createLine(view: LineView): HTMLElement {
    const doc = this.el.ownerDocument;
    const el = doc.createElement("div");
    el.className = RICH_LINE_CLASS;
    // the line box is the strut: the browser centers the content area in it,
    // as `getVerticalOffset` does, so the baseline is the canvas'
    el.setAttribute(
      "style",
      [
        view.height !== null &&
          `height:${view.height}px;line-height:${view.height}px`,
        view.fontSize !== null && `font-size:${view.fontSize}px`,
        `text-align:${view.x === null ? view.textAlign : "left"}`,
        "white-space:pre",
      ]
        .filter(Boolean)
        .join(";"),
    );
    for (const run of view.runs) {
      const span = doc.createElement("span");
      span.dataset.start = `${run.start}`;
      if (run.hang) {
        span.className = RICH_HANG_CLASS;
      }
      span.setAttribute("style", run.css);
      if (run.link !== undefined) {
        span.title = run.link;
      }
      span.append(doc.createTextNode(run.text));
      el.append(span);
    }
    if (!view.runs.length) {
      // an empty line keeps its line box
      const br = doc.createElement("br");
      br.setAttribute(RICH_SENTINEL_ATTR, "");
      el.append(br);
    }
    this.placeLine(el, view);
    markRenderedLine(el);
    return el;
  }

  /** whether a kept line can't be trusted to show what it was made with */
  protected isLineStale(line: RenderedLine) {
    return this.touchedLines.has(line.el);
  }

  /**
   * Brings the DOM to the model: a line is rebuilt only when what it shows
   * changed, or the browser touched it; one that only moved (offsets,
   * alignment) is updated in place. Anything else in the root goes. Nothing
   * is drawn while an IME composes.
   */
  protected flush() {
    if (this.composing) {
      this.flushPending = true;
      return;
    }
    // one direction for all the lines, the canvas': its first strong
    // character's (as `isRTL(element.text)`, whose wraps don't change it)
    const dir = isRTL(this.text) ? "rtl" : "ltr";
    if (this.el.dir !== dir) {
      this.el.dir = dir;
    }
    const views = this.getLineViews();
    const next: RenderedLine[] = views.map((view, index) => {
      const content = getLineContent(view);
      const prev = this.lines[index];
      if (prev && prev.content === content && !this.isLineStale(prev)) {
        this.placeLine(prev.el, view);
        prev.view = view;
        return prev;
      }
      return { el: this.createLine(view), view, content };
    });
    next.forEach(({ el }, index) => {
      const at = this.el.childNodes[index] ?? null;
      if (at !== el) {
        this.el.insertBefore(el, at);
      }
    });
    while (this.el.childNodes.length > next.length) {
      this.el.lastChild!.remove();
    }
    this.lines = next;
    this.lineViews = views;
    // our own changes: not the browser's
    this.observer?.takeRecords();
    this.touchedLines.clear();
    this.afterFlush();
  }

  /** after the DOM was brought to the model */
  protected afterFlush() {
    // the invariant (§12.4): the DOM shows the model's text
    if (!this.repairing && readDomText(this.el) !== this.text) {
      this.repair();
    }
  }

  private repairing = false;

  /**
   * Rebuilds every line from the model. Should the layout still not show
   * the text, the text is shown plainly, in its hard lines, which always do.
   * Counted: after a few, the next sessions get the textarea.
   */
  protected repair() {
    this.repairs++;
    if (isDevEnv()) {
      console.error(
        `rich text editor: the DOM no longer showed the text; redrawn (${this.repairs})`,
      );
    }
    if (this.repairs >= MAX_RICH_SURFACE_REPAIRS) {
      fallBackToTextareaEditor();
    }
    this.handlers.onRepair?.(this.repairs);
    this.repairing = true;
    try {
      this.lines = [];
      this.el.replaceChildren();
      this.flush();
      if (readDomText(this.el) !== this.text) {
        this.shown = null;
        this.lines = [];
        this.el.replaceChildren();
        this.flush();
      }
    } finally {
      this.repairing = false;
    }
  }

  // ---------------------------------------------------------------------------
  // selection

  protected hasFocus() {
    return this.el.ownerDocument.activeElement === this.el;
  }

  /**
   * The DOM selection, in the text's offsets, when it's in the root, with
   * the line a collapsed caret at a soft break shows on (a click past a
   * wrapped line's end puts it at that line's end).
   */
  protected readDomSelection():
    | (EditorSelection & { affinity: CaretAffinity })
    | null {
    const selection = this.el.ownerDocument.getSelection();
    const { anchorNode, focusNode } = selection ?? {};
    if (
      !selection ||
      !anchorNode ||
      !focusNode ||
      !this.el.contains(anchorNode) ||
      !this.el.contains(focusNode)
    ) {
      return null;
    }
    const length = this.text.length;
    const anchor = Math.min(
      domToOffset(this.el, anchorNode, selection.anchorOffset),
      length,
    );
    const focus = Math.min(
      domToOffset(this.el, focusNode, selection.focusOffset),
      length,
    );
    return {
      start: Math.min(anchor, focus),
      end: Math.max(anchor, focus),
      direction:
        anchor > focus ? "backward" : anchor < focus ? "forward" : "none",
      affinity:
        anchor === focus
          ? getDomPointAffinity(this.el, focusNode, selection.focusOffset)
          : "downstream",
    };
  }

  /**
   * Takes the selection the user made, if it's in the root, and the root
   * has the focus (or is losing it: `blurring`). Without the focus the DOM
   * selection isn't the user's: a redraw meanwhile collapses it where a
   * replaced line was, and the model's selection isn't put back until the
   * focus is.
   */
  protected syncSelectionFromDom(blurring = false) {
    // (while composing, the DOM's offsets aren't the model's; and a
    // selection set while the root had no focus is the one that counts)
    if (
      this.composing ||
      this.selectionToApply ||
      (!blurring && !this.hasFocus())
    ) {
      return;
    }
    const read = this.readDomSelection();
    if (!read) {
      return;
    }
    const { affinity, ...selection } = read;
    if (
      selection.start !== this.selection.start ||
      selection.end !== this.selection.end ||
      selection.direction !== this.selection.direction ||
      affinity !== this.affinity
    ) {
      this.selection = selection;
      this.affinity = affinity;
    }
  }

  /** puts the model's selection into the DOM, while the root has the focus */
  protected applySelection() {
    if (!this.hasFocus() || this.composing) {
      return;
    }
    const selection = this.el.ownerDocument.getSelection();
    if (!selection) {
      return;
    }
    const { start, end, direction } = this.selection;
    const collapsed = start === end;
    // a range ends on the line it ends on, and starts on the one it starts on
    const startPoint = offsetToDom(
      this.el,
      start,
      collapsed ? this.affinity : "downstream",
    );
    const endPoint = collapsed
      ? startPoint
      : offsetToDom(this.el, end, "upstream");
    const [anchor, focus] =
      direction === "backward"
        ? [endPoint, startPoint]
        : [startPoint, endPoint];
    selection.setBaseAndExtent(
      anchor.node,
      anchor.offset,
      focus.node,
      focus.offset,
    );
    this.selectionToApply = false;
  }

  getSelection(): EditorSelection {
    this.syncSelectionFromDom();
    return { ...this.selection };
  }

  setSelection(
    start: number,
    end: number,
    direction?: EditorSelection["direction"],
    affinity: CaretAffinity = "downstream",
  ) {
    const length = this.text.length;
    const from = Math.max(0, Math.min(start, end, length));
    const to = Math.max(0, Math.min(Math.max(start, end), length));
    this.selection = {
      start: from,
      end: to,
      direction: direction ?? this.selection.direction,
    };
    this.affinity = affinity;
    this.selectionToApply = true;
    this.applySelection();
  }

  selectAll() {
    this.setSelection(0, this.text.length, "none");
  }

  // ---------------------------------------------------------------------------

  focus(opts?: FocusOptions) {
    if (this.blurring) {
      return;
    }
    // focused already: the DOM's selection is the user's, and stays (not
    // focused: the model's is put back)
    this.syncSelectionFromDom();
    this.el.focus(opts);
    // a contentEditable doesn't keep its selection as a textarea does
    this.applySelection();
  }

  contains(node: Node | null) {
    return !!node && this.el.contains(node);
  }

  getContentHeight() {
    const layout = this.shown?.layout;
    if (layout) {
      return layout.height;
    }
    const base = this.getBaseLineBox();
    return base ? base.height * this.lineViews.length : 0;
  }

  applyBaseStyle(style: TextEditorBaseStyle) {
    const applied: TextEditorBaseStyle = {};
    for (const [key, value] of Object.entries(style)) {
      if (!IGNORED_BASE_STYLE_KEYS.has(key)) {
        applied[key as keyof CSSStyleDeclaration] = value;
      }
    }
    Object.assign(this.el.style, applied);
    if (applied.width !== undefined) {
      const width = parseFloat(`${applied.width}`) || 0;
      if (width !== this.boxWidth) {
        this.boxWidth = width;
        if (this.shown?.layout) {
          // (the lines only move)
          this.flush();
        }
      }
    }
  }

  destroy() {
    this.destroyed = true;
    this.observer?.disconnect();
    for (const [type, listener] of this.listeners) {
      this.el.removeEventListener(type, listener);
    }
    this.handlers = {};
    unregisterSurface(this);
    this.el.remove();
  }
}
