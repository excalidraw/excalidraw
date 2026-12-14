import type {
  CaretAffinity,
  EditorSelection,
  RichTextLayout,
} from "@excalidraw/element";
import type { ExcalidrawTextElement } from "@excalidraw/element/types";

/** the class (and `data-type="wysiwyg"`) every text editor surface's root has */
export const TEXT_EDITOR_CLASS = "excalidraw-wysiwyg";

/**
 * Inline styles, as `Object.assign(el.style, …)` takes them: numbers (a
 * unitless line height, a zero margin) are written as strings.
 */
export type TextEditorBaseStyle = Partial<
  Record<keyof CSSStyleDeclaration, string | number>
>;

export type TextEditorSetValueOpts = {
  undoable?: boolean;
};

export type TextEditorRenderOpts = {
  /** run colors and highlights get the dark mode filter, as on the canvas */
  isDarkMode?: boolean;
};

/**
 * What the text editor types into: today's textarea, or (Tier 4) our own
 * contentEditable. The editor (textWysiwyg) and the code around it (pickers
 * refocusing it, the wheel over it) go through this, never through the DOM
 * element's own API, so that either surface fits.
 */
export interface TextEditorSurface {
  readonly kind: "textarea" | "rich";
  /** the focus root: class `excalidraw-wysiwyg`, `data-type="wysiwyg"` */
  readonly el: HTMLElement;
  getValue(): string;
  /**
   * `undoable`: an edit the user made (a list's Enter, a toggle), which the
   * textarea's own undo can take back (the rich surface has its own stack)
   */
  setValue(
    text: string,
    selection?: EditorSelection,
    opts?: TextEditorSetValueOpts,
  ): void;
  getSelection(): EditorSelection;
  /**
   * Keeps the current direction when `direction` isn't given. `affinity`
   * says which line a collapsed caret at a soft break shows on (rich only:
   * a textarea always shows it at the next line's start).
   */
  setSelection(
    start: number,
    end: number,
    direction?: EditorSelection["direction"],
    affinity?: CaretAffinity,
  ): void;
  selectAll(): void;
  /** rich: also restores the saved selection */
  focus(opts?: FocusOptions): void;
  contains(node: Node | null): boolean;
  /** textarea: its `scrollHeight`; rich: the layout's height */
  getContentHeight(): number;
  /** the root's inline styles (placement, font, color…) */
  applyBaseStyle(style: TextEditorBaseStyle): void;
  /** draws the element's layout (textarea: no-op, the browser draws it) */
  render(
    element: ExcalidrawTextElement,
    layout: RichTextLayout | null,
    opts?: TextEditorRenderOpts,
  ): void;
  /** removes it from the DOM */
  destroy(): void;
}

const surfaces = new WeakMap<Element, TextEditorSurface>();

export const registerSurface = (surface: TextEditorSurface) => {
  surfaces.set(surface.el, surface);
};

export const unregisterSurface = (surface: TextEditorSurface) => {
  if (surfaces.get(surface.el) === surface) {
    surfaces.delete(surface.el);
  }
};

/** the surface whose root `el` is, if any */
export const getTextEditorSurface = (
  el: Element | null | undefined,
): TextEditorSurface | null => (el && surfaces.get(el)) || null;

/** the surface whose root `target` is in, if any */
export const getTextEditorSurfaceOf = (
  target: EventTarget | null | undefined,
): TextEditorSurface | null => {
  const node = target as Node | null | undefined;
  if (!node || typeof node.nodeType !== "number") {
    return null;
  }
  const el =
    node.nodeType === 1 /* ELEMENT_NODE */
      ? (node as Element)
      : node.parentElement;
  return getTextEditorSurface(el?.closest(`.${TEXT_EDITOR_CLASS}`));
};

/** the text editor open in `ownerDocument`, if any */
export const findTextEditorSurface = (
  ownerDocument: Document,
): TextEditorSurface | null =>
  getTextEditorSurface(ownerDocument.querySelector(`.${TEXT_EDITOR_CLASS}`));
