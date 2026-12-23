import { rough } from "@excalidraw/sloppy";

import {
  FRAME_STYLE,
  FONT_FAMILY,
  SVG_NS,
  THEME,
  MIME_TYPES,
  COLOR_WHITE,
  DEFAULT_EXPORT_PADDING,
  arrayToMap,
  distance,
  getFontString,
  toBrandedType,
  applyDarkModeFilter,
  removeDarkModeFilter,
} from "@excalidraw/common";

import {
  getCommonBounds,
  getElementAbsoluteCoords,
  Scene,
} from "@excalidraw/element";

import {
  getInitializedImageElements,
  getLineWidth,
  getNonDeletedElements,
  getRenderEnvironment,
  updateImageCache,
} from "@excalidraw/element";

import { newElementWith } from "@excalidraw/element";

import { isFrameLikeElement } from "@excalidraw/element";

import {
  getElementsOverlappingFrame,
  getFrameLikeElements,
  getFrameLikeTitle,
  getRootElements,
} from "@excalidraw/element";

import { syncInvalidIndices } from "@excalidraw/element";

import { type Mutable } from "@excalidraw/common/utility-types";

import { newTextElement } from "@excalidraw/element";

import type { Bounds } from "@excalidraw/common";
import type { RenderEnvironment } from "@excalidraw/element";

import type {
  ExcalidrawFrameLikeElement,
  ExcalidrawTextElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
  Theme,
} from "@excalidraw/element/types";

import { cleanAppStateForExport } from "../appState";
import { canvasToBlob } from "../data/blob";
import { encode, stringToBase64 } from "../data/encode";
import { serializeAsJSON } from "../data/json";
import { restoreAppState, restoreElements } from "../data/restore";
import { encodePngMetadata } from "../data/image";
import { CanvasError } from "../errors";

import { Fonts, getExportFontResolvers } from "../fonts";

import {
  renderStaticScene,
  renderStaticSceneInBatches,
} from "../renderer/staticScene";
import { renderSceneToSvg } from "../renderer/staticSvgScene";

import {
  copyBlobToClipboardAsPng,
  copyTextToSystemClipboard,
  copyToClipboard,
} from "../clipboard";

import { isPngSizeSupported, renderTiledPng, shouldTilePng } from "./tiledPng";
import {
  getCenterWatermarkFontElement,
  getExportAttributionFontElement,
  layoutCenterWatermark,
  layoutExportAttribution,
  renderCenterWatermarkToCanvas,
  renderCenterWatermarkToSvg,
  renderExportAttributionToCanvas,
  renderExportAttributionToSvg,
} from "./exportAttribution";

import type {
  CenterWatermarkLayout,
  ExportAttributionLayout,
  ExportAttributionStrength,
  ExportAttributionStyle,
} from "./exportAttribution";
import type { ClipboardImageLink } from "../clipboard";
import type { FontResolvers } from "../fonts";

import type { RenderableElementsMap, StaticSceneRenderConfig } from "./types";

import type { AppState, BinaryFiles, NormalizedZoomValue } from "../types";

// Default minimum export size in pixels
const DEFAULT_SMALLEST_EXPORT_SIZE = 20;

/**
 * Padding is taken from the target size when fitting into one: keep at least
 * `DEFAULT_SMALLEST_EXPORT_SIZE` of each target dimension for the content.
 */
const clampPadding = (padding: number, targets: readonly number[]) =>
  Math.max(
    0,
    Math.min(
      padding,
      ...targets.map((target) => (target - DEFAULT_SMALLEST_EXPORT_SIZE) / 2),
    ),
  );
const DEFAULT_ZOOM_VALUE = 1 as NormalizedZoomValue;

const truncateText = (
  element: NonDeleted<ExcalidrawTextElement>,
  maxWidth: number,
  renderEnvironment: RenderEnvironment,
) => {
  if (element.width <= maxWidth) {
    return element;
  }
  const font = getFontString({
    fontFamily: element.fontFamily,
    fontSize: element.fontSize,
  });

  let text = element.text;

  if (getLineWidth(text, font, renderEnvironment) > maxWidth) {
    // we iterate from the right, removing characters one by one instead
    // of building the string up. This assumes that it's more likely
    // your frame names will overflow by not that many characters
    // (if ever), so it should be faster this way. Down to just the ellipsis,
    // and no label at all where even that overflows the frame.
    let truncated = "";
    for (let i = text.length; i >= 0; i--) {
      const newText = `${text.slice(0, i)}...`;
      if (getLineWidth(newText, font, renderEnvironment) <= maxWidth) {
        truncated = newText;
        break;
      }
    }
    text = truncated;
  }
  return newElementWith(element, { text, width: maxWidth });
};

/**
 * When exporting frames, we need to render frame labels which are currently
 * being rendered in DOM when editing. Adding the labels as regular text
 * elements seems like a simple hack. In the future we'll want to move to
 * proper canvas rendering, even within editor (instead of DOM).
 */
const addFrameLabelsAsTextElements = (
  elements: readonly NonDeletedExcalidrawElement[],
  opts: { theme: Theme; renderEnvironment: RenderEnvironment },
) => {
  const nextElements: NonDeletedExcalidrawElement[] = [];
  for (const element of elements) {
    if (isFrameLikeElement(element)) {
      let textElement: Mutable<NonDeleted<ExcalidrawTextElement>> =
        newTextElement({
          x: element.x,
          y: element.y - FRAME_STYLE.nameOffsetY,
          fontFamily: FONT_FAMILY.Helvetica,
          fontSize: FRAME_STYLE.nameFontSize,
          lineHeight:
            FRAME_STYLE.nameLineHeight as ExcalidrawTextElement["lineHeight"],
          strokeColor:
            opts.theme === THEME.DARK
              ? // the renderer applies the dark mode filter to element
                // colors, so revert it upfront to end up with the color
                // the editor uses for frame names
                removeDarkModeFilter(FRAME_STYLE.nameColorDarkTheme)
              : FRAME_STYLE.nameColorLightTheme,
          text: getFrameLikeTitle(element),
          renderEnvironment: opts.renderEnvironment,
        });
      textElement.y -= textElement.height;

      textElement = truncateText(
        textElement,
        element.width,
        opts.renderEnvironment,
      );

      nextElements.push(textElement);
    }
    nextElements.push(element);
  }

  return nextElements;
};

const getFrameRenderingConfig = (
  exportingFrame: ExcalidrawFrameLikeElement | null,
  frames: ExportSceneBaseConfig["frames"],
): AppState["frameRendering"] => ({
  enabled: true,
  outline: exportingFrame ? false : frames?.outline ?? true,
  name: exportingFrame ? false : frames?.name ?? true,
  clip: exportingFrame ? true : frames?.clip ?? true,
});

const prepareElementsForRender = ({
  elements,
  exportingFrame,
  frameRendering,
  theme,
  renderEnvironment,
}: {
  elements: readonly NonDeletedExcalidrawElement[];
  exportingFrame: ExcalidrawFrameLikeElement | null | undefined;
  frameRendering: AppState["frameRendering"];
  theme: Theme;
  renderEnvironment: RenderEnvironment;
}) => {
  let nextElements: readonly NonDeletedExcalidrawElement[];

  if (exportingFrame) {
    nextElements = getElementsOverlappingFrame(
      elements,
      exportingFrame,
      arrayToMap(elements),
    );
  } else if (frameRendering.enabled && frameRendering.name) {
    nextElements = addFrameLabelsAsTextElements(elements, {
      theme,
      renderEnvironment,
    });
  } else {
    nextElements = elements;
  }

  return nextElements;
};

// ---------------------------------------------------------------------------
// Types for the new API
// ---------------------------------------------------------------------------

export type ExportSceneData = {
  elements: readonly NonDeletedExcalidrawElement[];
  /**
   * The scene settings a `.excalidraw` file stores (`viewBackgroundColor`,
   * grid settings) — not editor state. Used as the default background
   * (`canvasBackgroundColor`) and embedded with the scene (`embedScene`).
   * Anything else passed in is ignored; rendering options go to `config`.
   */
  appState?: ReturnType<typeof cleanAppStateForExport>;
  files?: BinaryFiles | null;
};

/**
 * The host capabilities an export uses, shared by every format: e.g. for test
 * environments, Node.js or another window.
 *
 * Unlike the editor's `renderEnvironment` prop, this needn't be the same
 * object across exports (e.g. on a server): exports draw without the element
 * caches keyed by an environment, and measure little text. Passing a complete
 * one (`createCanvas` and `createImage`) as-is, as the editor does, only keeps
 * its measuring caches warm.
 */
type ExportEnvironment = {
  /**
   * Creates the canvas a canvas/PNG/JPEG export renders into, and any canvas
   * the export measures text with (e.g. frame labels, embed placeholders).
   *
   * Do not set `canvas.width/height` or modify the canvas context as that's
   * handled by Excalidraw.
   *
   * Defaults to `document.createElement("canvas")`.
   */
  createCanvas?: RenderEnvironment["createCanvas"];
  /**
   * Creates the images that image elements are decoded into.
   *
   * Defaults to `new Image()`.
   */
  createImage?: RenderEnvironment["createImage"];
  /**
   * Creates the paths that freedraw elements are filled through.
   *
   * Defaults to the global `Path2D`.
   */
  createPath?: RenderEnvironment["createPath"];
  /**
   * The document an SVG export is built in, e.g. a popout window's or,
   * outside the browser, a DOM implementation's (such as `linkedom`).
   *
   * Defaults to the global `document`.
   */
  document?: RenderEnvironment["document"];
  /**
   * Measures text (frame labels, embed placeholders), e.g. where there is no
   * canvas to measure on.
   *
   * Defaults to the global provider set with `setCustomTextMetricsProvider`,
   * else to measuring on a canvas from `createCanvas`.
   */
  textMetrics?: RenderEnvironment["textMetrics"];
  /**
   * Loads the fonts the exported elements use, before rendering.
   *
   * Defaults to loading them through the browser's
   * [FontFace API](https://developer.mozilla.org/en-US/docs/Web/API/FontFace).
   */
  loadFonts?: () => Promise<void>;
};

type ExportSceneBaseConfig = {
  /**
   * @default "light"
   */
  theme?: Theme;
  /**
   * Canvas background. Valid values are:
   *
   * - `undefined` - the background of "appState.viewBackgroundColor" is used.
   * - `false` - no background is used (transparent). Not supported for JPEG,
   *   which falls back to the default.
   * - `string` - should be a valid CSS color.
   *
   * Specified in light-theme terms: `theme: "dark"` transforms it like any
   * other scene color. Only affects the rendered image, not the embedded
   * scene (`embedScene`).
   *
   * @default undefined
   */
  canvasBackgroundColor?: string | false;
  /**
   * Canvas padding in pixels. Affected by `scale`.
   *
   * When `fit` is `none`, padding is added around the content bounding box,
   * or around the `width`/`height` frame if set — in which case the content
   * may overflow the frame, thus right or bottom padding may be ignored.
   *
   * When `fit` is `contain`, or `maxWidthOrHeight`/`widthOrHeight` is set,
   * padding is subtracted from the target size (so the export doesn't exceed
   * it, `scale` aside), and serves as a minimum distance between the content
   * and the canvas edges — it may be exceeded on one axis to maintain the
   * aspect ratio. It is recommended to set `position` to `center` when using
   * `fit: "contain"`.
   *
   * @default 10
   */
  padding?: number;
  // -------------------------------------------------------------------------
  /**
   * A multiplier to increase/decrease the frame dimensions
   * (content resolution).
   *
   * For example, if your canvas is 300x150 and you set scale to 2, the
   * resulting size will be 600x300.
   *
   * Can be a function, which receives the export dimensions at scale 1
   * (padding included) and returns the multiplier — e.g. to cap the output
   * by a pixel budget.
   *
   * @default 1
   */
  scale?: number | ((width: number, height: number) => number);
  /**
   * Host environment overrides, e.g. for test environments or Node.js.
   */
  environment?: ExportEnvironment;
  /**
   * Resolvers for custom (provider-qualified) font families, keyed by provider
   * id - without the matching resolver that text falls back to a generic font.
   * Pass the same resolvers given to `fontProviders`.
   *
   * Rather than passing them to every export, register them once with
   * `registerFontResolvers()`. What is passed here wins over a registered
   * resolver for the same provider.
   *
   * Needed even when an editor on the page has the fonts registered, if
   * exporting through `@excalidraw/utils` - it ships its own copy of the font
   * registry (and of the registered resolvers).
   *
   * Exports render persisted geometry as-is - text measured before its font
   * loaded keeps those (fallback-derived) measurements.
   */
  fontResolvers?: FontResolvers;

  exportingFrame?: NonDeleted<ExcalidrawFrameLikeElement> | null;
  /**
   * Adds a small "Made with Excalidraw" badge (logo + text). It goes in the
   * first empty corner of the drawing (bottom-right, bottom-left, top-right,
   * top-left), flush with its edge and never over an element, so cropping it
   * out also trims the drawing; if every corner is taken, the export grows
   * and the badge sits below the drawing. In SVG it's a link to
   * excalidraw.com.
   *
   * @default false
   */
  attribution?: boolean;
  /**
   * With `attribution`: "corner" (default) for the small badge, or "center"
   * for a large faint "Excalidraw" across the middle, behind the drawing.
   */
  attributionStyle?: ExportAttributionStyle;
  /**
   * How visible the "center" watermark is.
   *
   * @default "faint"
   */
  attributionStrength?: ExportAttributionStrength;
  /**
   * With `attribution`: false keeps the mark but drops its excalidraw.com
   * link in SVGs.
   *
   * @default true
   */
  attributionLink?: boolean;
  /**
   * Which frame decorations to render. Ignored when exporting a single frame
   * (`exportingFrame`), which renders neither its name nor outline, and clips
   * to it.
   *
   * @default { name: true, outline: true, clip: true }
   */
  frames?: { name?: boolean; outline?: boolean; clip?: boolean };
};

/**
 * The ways to size the export — only one can be used. The positioning options
 * (`fit`, `position`, `x`, `y`, `origin`) belong to `width`/`height` (or no
 * size option).
 */
type ExportSizeOptions = {
  /**
   * Makes sure the canvas content fits into a frame of width/height no larger
   * than this value, while maintaining the aspect ratio.
   *
   * Final dimensions can get smaller/larger if used in conjunction with
   * `scale`.
   *
   * Can't be combined with `width`/`height`, `widthOrHeight`, or the
   * positioning options (`fit`, `position`, `x`, `y`, `origin`).
   */
  maxWidthOrHeight?: number;
  /**
   * Scale the canvas content to be exactly this many pixels wide/tall,
   * maintaining the aspect ratio.
   *
   * Final dimensions can get smaller/larger if used in conjunction with
   * `scale`.
   *
   * Can't be combined with `width`/`height`, `maxWidthOrHeight`, or the
   * positioning options (`fit`, `position`, `x`, `y`, `origin`).
   */
  widthOrHeight?: number;
  /**
   * Width of the frame. Supply `x` or `y` if you want to offset the canvas
   * content.
   *
   * If `width` omitted but `height` supplied, `width` is calculated from the
   * content's aspect ratio when `fit` is `contain` (the default), or is the
   * content bounding box width when `fit` is `none`.
   *
   * Defaults to the content bounding box width when both `width` and `height`
   * are omitted.
   *
   * Can't be combined with `maxWidthOrHeight` or `widthOrHeight`.
   */
  width?: number;
  /**
   * Height of the frame.
   *
   * If `height` omitted but `width` supplied, `height` is calculated from the
   * content's aspect ratio when `fit` is `contain` (the default), or is the
   * content bounding box height when `fit` is `none`.
   *
   * Defaults to the content bounding box height when both `width` and `height`
   * are omitted.
   *
   * Can't be combined with `maxWidthOrHeight` or `widthOrHeight`.
   */
  height?: number;
  // -------------------------------------------------------------------------
  /**
   * Left edge of the exported region (`padding` is added around it). By
   * default the coordinate is relative to the canvas. You can switch to
   * content coordinates by setting `origin` to `content`.
   *
   * Defaults to the `x` position of the content bounding box.
   *
   * Can't be combined with `maxWidthOrHeight` or `widthOrHeight`, and is
   * ignored with `fit: "contain"`, so setting `x` or `y` makes `fit` default
   * to `none` (cropping the region).
   */
  x?: number;
  /**
   * Top edge of the exported region (`padding` is added around it). By
   * default the coordinate is relative to the canvas. You can switch to
   * content coordinates by setting `origin` to `content`.
   *
   * Defaults to the `y` position of the content bounding box.
   *
   * Can't be combined with `maxWidthOrHeight` or `widthOrHeight`, and is
   * ignored with `fit: "contain"`, so setting `x` or `y` makes `fit` default
   * to `none` (cropping the region).
   */
  y?: number;
  /**
   * Indicates the coordinate system of the `x` and `y` values.
   *
   * - `canvas` - `x` and `y` are relative to the canvas [0, 0] position.
   * - `content` - `x` and `y` are relative to the content bounding box.
   *
   * Can't be combined with `maxWidthOrHeight` or `widthOrHeight`.
   *
   * @default "canvas"
   */
  origin?: "canvas" | "content";
  /**
   * How the content should be scaled into the `width`/`height` frame.
   *
   * Behavior aligns with the `object-fit` CSS property.
   *
   * - `none`    - no scaling.
   * - `contain` - scale to fit the frame. Includes `padding`.
   *
   * Can't be combined with `maxWidthOrHeight` or `widthOrHeight`.
   *
   * @default "contain" if `width` or `height` is set (and `x`/`y` aren't),
   * otherwise "none"
   */
  fit?: "none" | "contain";
  /**
   * When either `x` or `y` are not specified, indicates how the canvas should
   * be aligned on the respective axis.
   *
   * - `topLeft` - canvas aligned to top left.
   * - `center`  - canvas is centered on the axis which is not specified
   *               (or both).
   *
   * Can't be combined with `maxWidthOrHeight` or `widthOrHeight`.
   *
   * @default "center"
   */
  position?: "center" | "topLeft";
};

type ExportSizeOption<K extends keyof ExportSizeOptions> = Pick<
  ExportSizeOptions,
  K
> & {
  // remapping over `keyof` (rather than `Exclude<keyof …>`) keeps the
  // properties' JSDoc in editor hovers & completions
  [P in keyof ExportSizeOptions as P extends K ? never : P]?: never;
};

type ExportSizeConfig =
  | ExportSizeOption<
      "width" | "height" | "fit" | "position" | "x" | "y" | "origin"
    >
  | ExportSizeOption<"maxWidthOrHeight">
  | ExportSizeOption<"widthOrHeight">;

export type ExportSceneConfig = ExportSceneBaseConfig & ExportSizeConfig;

/**
 * The render environment of an export: `config.environment` over the browser
 * defaults.
 */
const getExportRenderEnvironment = (
  environment: ExportEnvironment | undefined,
): RenderEnvironment => {
  // a complete one (e.g. the editor's) is used as-is, keeping the caches
  // keyed by its identity
  if (environment?.createCanvas && environment.createImage) {
    return environment as RenderEnvironment;
  }
  const defaults = getRenderEnvironment();
  return {
    createCanvas: environment?.createCanvas ?? defaults.createCanvas,
    createImage: environment?.createImage ?? defaults.createImage,
    createPath: environment?.createPath ?? defaults.createPath,
    document: environment?.document ?? defaults.document,
    textMetrics: environment?.textMetrics ?? defaults.textMetrics,
  };
};

/**
 * The export config the editor's export settings translate to. Internal: hosts
 * pass their own config.
 */
export const getExportConfigFromAppState = (
  appState: Pick<
    AppState,
    | "exportWithDarkMode"
    | "exportBackground"
    | "viewBackgroundColor"
    | "exportScale"
    | "frameRendering"
  >,
) => ({
  theme: appState.exportWithDarkMode ? THEME.DARK : THEME.LIGHT,
  canvasBackgroundColor: appState.exportBackground
    ? appState.viewBackgroundColor
    : (false as const),
  scale: appState.exportScale,
  frames: appState.frameRendering.enabled
    ? appState.frameRendering
    : { name: false, outline: false, clip: false },
});

// ---------------------------------------------------------------------------
// Internal helper to configure export dimensions
// ---------------------------------------------------------------------------

const configExportDimension = async ({
  data,
  config,
  renderEnvironment,
  preview,
}: {
  data: ExportSceneData;
  config?: ExportSceneConfig;
  preview?: ExportPreview;
  /** measures what the export adds (frame labels) */
  renderEnvironment: RenderEnvironment;
}) => {
  // clone (widened, as the size options get normalized below)
  const cfg: ExportSceneBaseConfig & ExportSizeOptions = Object.assign(
    {},
    config,
  );

  const { exportingFrame } = cfg;

  // exports never record resolution failures - a transient one must not mark
  // the family failed for a live editor sharing the page-scoped failure set
  const fontResolvers = getExportFontResolvers(cfg.fontResolvers);
  // The fonts go into the document the export draws in: a canvas can't use
  // the faces of another one (i.e. an editor in a popout window, whose
  // exports would otherwise load them into the opener's). A document without
  // a font set (a DOM implementation's) is left to the defaults.
  const fontsDocument = renderEnvironment.document?.fonts
    ? renderEnvironment.document
    : undefined;
  const fonts = new Fonts(new Scene(), fontResolvers, undefined, {
    ownerDocument: fontsDocument,
  });

  // resolve custom families before `restore` - a programmatic text element
  // (one without `lineHeight`/`height`) derives its line height from the
  // family metrics, which only exist once registered
  // (not for what won't be exported: `data.elements` may hold deleted ones)
  const exportedElements = data.elements.filter(
    (element) => !element.isDeleted,
  );
  if (Object.keys(fontResolvers).length) {
    await Fonts.registerElementsFonts(exportedElements, fonts, {
      recordFailure: false,
    });
  }
  // nothing else would tell: the text just comes out in another font
  Fonts.warnAboutUnresolvableFonts(exportedElements, fonts);

  // restore elements (normalizes & drops invisible elements) and filter out
  // deleted ones. The type contract requires non-deleted elements already,
  // but types alone don't protect JS consumers passing raw scene data.
  // These are also what SVG export embeds (`embedScene`).
  const elements = preview?.elements ?? restoreExportElements(data.elements);

  // initialize defaults
  // ---------------------------------------------------------------------------

  // only the scene settings a file stores are taken from `data.appState`, so
  // that editor state passed in (e.g. a live AppState) can't affect the
  // output; everything else the renderers read is a default
  const appState = restoreAppState(
    cleanAppStateForExport(data.appState ?? {}),
    null,
  );

  const theme = cfg.theme ?? THEME.LIGHT;

  // the background the scene is rendered against. Used even when the
  // background isn't painted, to fake holes in elements (e.g. outline
  // arrowheads covering the arrow's shaft), so they keep looking the same.
  const backgroundColor =
    cfg.canvasBackgroundColor || appState.viewBackgroundColor || COLOR_WHITE;
  // "transparent" = no background (also when the scene's background is set
  // to transparent)
  const paintedBackgroundColor =
    cfg.canvasBackgroundColor === false ? "transparent" : backgroundColor;

  const frameRendering = getFrameRenderingConfig(
    exportingFrame ?? null,
    cfg.frames,
  );
  // when exporting a frame, everything drawn is clipped to the frame as a
  // whole, with square corners (see `prepareCanvasExport`/`exportToSvg`) — the
  // per-element frame clips would round the corners of the content
  if (exportingFrame) {
    frameRendering.clip = false;
  }

  const elementsForRender =
    preview?.elementsForRender ??
    prepareElementsForRender({
      elements,
      exportingFrame,
      theme,
      frameRendering,
      renderEnvironment,
    });

  if (exportingFrame) {
    cfg.padding = 0;
  }

  // treat non-positive dimension constraints as unset (matches the previous
  // API behavior where `maxWidthOrHeight: 0` was ignored), otherwise they'd
  // result in degenerate (zero/negative) canvas dimensions
  if (cfg.maxWidthOrHeight != null && cfg.maxWidthOrHeight <= 0) {
    cfg.maxWidthOrHeight = undefined;
  }
  if (cfg.widthOrHeight != null && cfg.widthOrHeight <= 0) {
    cfg.widthOrHeight = undefined;
  }

  // an explicit `x`/`y` region is cropped rather than scaled by default
  cfg.fit =
    cfg.fit ??
    (cfg.x == null &&
    cfg.y == null &&
    (cfg.width != null ||
      cfg.height != null ||
      cfg.maxWidthOrHeight != null ||
      cfg.widthOrHeight != null)
      ? "contain"
      : "none");

  cfg.padding = cfg.padding ?? DEFAULT_EXPORT_PADDING;

  cfg.origin = cfg.origin ?? "canvas";
  cfg.position = cfg.position ?? "center";

  if (cfg.maxWidthOrHeight != null && cfg.widthOrHeight != null) {
    if (!import.meta.env.PROD) {
      console.warn("`maxWidthOrHeight` is ignored when `widthOrHeight` is set");
    }
    cfg.maxWidthOrHeight = undefined;
  }

  if (
    (cfg.x != null || cfg.y != null) &&
    (cfg.fit === "contain" ||
      cfg.maxWidthOrHeight != null ||
      cfg.widthOrHeight != null)
  ) {
    if (!import.meta.env.PROD) {
      console.warn(
        '`x`/`y` are ignored when the content is scaled to fit (`fit: "contain"`, `maxWidthOrHeight`, or `widthOrHeight`)',
      );
    }
    cfg.x = undefined;
    cfg.y = undefined;
  }

  // ---------------------------------------------------------------------------

  // load font faces before continuing, by default leverages browsers' [FontFace API](https://developer.mozilla.org/en-US/docs/Web/API/FontFace)
  if (cfg.environment?.loadFonts) {
    await cfg.environment.loadFonts();
  } else {
    await Fonts.loadElementsFonts(elements, fonts, { recordFailure: false });
  }

  // value used to scale the canvas context. By default, we use this to
  // make the canvas fit into the frame (e.g. for `cfg.fit` set to `contain`).
  // If `cfg.scale` is set, we multiply the resulting canvasScale by it to
  // scale the output further.
  let exportScale = 1;

  const origCanvasSize =
    preview?.bounds ??
    getCanvasSize(
      exportingFrame ? [exportingFrame] : getRootElements(elementsForRender),
    );

  // variables for original content bounding box
  const [origX, origY, origWidth, origHeight] = origCanvasSize;
  // variables for target bounding box
  let [x, y, width, height] = origCanvasSize;

  x = cfg.x ?? x;
  y = cfg.y ?? y;
  width = cfg.width ?? width;
  height = cfg.height ?? height;

  // clamp against the target being fitted into (not the content: a flat
  // content axis mustn't zero the padding), before deriving from it
  if (cfg.widthOrHeight != null) {
    cfg.padding = clampPadding(cfg.padding, [cfg.widthOrHeight]);
  } else if (cfg.maxWidthOrHeight != null) {
    cfg.padding = clampPadding(cfg.padding, [cfg.maxWidthOrHeight]);
  } else if (cfg.fit === "contain") {
    cfg.padding = clampPadding(
      cfg.padding,
      cfg.width != null || cfg.height != null
        ? [cfg.width, cfg.height].filter((size): size is number => size != null)
        : [width, height],
    );
  }

  // with `contain`, derive a missing `width`/`height` from the content's
  // aspect ratio (keeping the padding the same on all sides)
  if (cfg.fit === "contain") {
    if (cfg.width != null && cfg.height == null && origWidth > 0) {
      height =
        ((cfg.width - cfg.padding * 2) * origHeight) / origWidth +
        cfg.padding * 2;
    } else if (cfg.height != null && cfg.width == null && origHeight > 0) {
      width =
        ((cfg.height - cfg.padding * 2) * origWidth) / origHeight +
        cfg.padding * 2;
    }
  }

  if (cfg.maxWidthOrHeight != null || cfg.widthOrHeight != null) {
    if (cfg.padding) {
      if (cfg.maxWidthOrHeight != null) {
        cfg.maxWidthOrHeight -= cfg.padding * 2;
      } else if (cfg.widthOrHeight != null) {
        cfg.widthOrHeight -= cfg.padding * 2;
      }
    }

    const max = Math.max(width, height);
    if (cfg.widthOrHeight != null) {
      // calculate by how much do we need to scale the canvas to fit into the
      // target dimension (e.g. target: max 50px, actual: 70x100px => scale: 0.5)
      exportScale = cfg.widthOrHeight / max;
    } else if (cfg.maxWidthOrHeight != null) {
      exportScale = cfg.maxWidthOrHeight < max ? cfg.maxWidthOrHeight / max : 1;
    }

    width *= exportScale;
    height *= exportScale;
  } else if (cfg.fit === "contain") {
    width -= cfg.padding * 2;
    height -= cfg.padding * 2;

    // scale the orig canvas to fit in the target region (a content axis of
    // zero extent, e.g. a horizontal line's height, doesn't constrain it)
    exportScale = Math.min(
      origWidth > 0 ? width / origWidth : Infinity,
      origHeight > 0 ? height / origHeight : Infinity,
    );
    if (!Number.isFinite(exportScale)) {
      exportScale = 1;
    }
  }

  x = cfg.x ?? origX;
  y = cfg.y ?? origY;

  // if we switch to "content" coords, we need to offset cfg-supplied
  // coords by the x/y of content bounding box
  if (cfg.origin === "content") {
    if (cfg.x != null) {
      x += origX;
    }
    if (cfg.y != null) {
      y += origY;
    }
  }

  // Centering the content to the frame.
  // We divide width/height by canvasScale so that we calculate in the original
  // aspect ratio dimensions.
  // Only on the axes not pinned by `x`/`y`, so that a region gets padding on
  // all sides.
  if (cfg.position === "center") {
    if (cfg.x == null) {
      x -= width / exportScale / 2 - origWidth / 2;
    }
    if (cfg.y == null) {
      y -= height / exportScale / 2 - origHeight / 2;
    }
  }

  // rescale padding based on current canvasScale factor so that the resulting
  // padding is kept the same as supplied by user (with the exception of
  // `cfg.scale` being set, which also scales the padding)
  const normalizedPadding = cfg.padding / exportScale;

  // a `scale` function sizes the export by its dimensions at scale 1
  const scale =
    typeof cfg.scale === "function"
      ? cfg.scale(width + cfg.padding * 2, height + cfg.padding * 2)
      : cfg.scale ?? 1;

  // scale the whole frame by `scale` (on top of whatever canvasScale we
  // calculated above)
  exportScale *= scale;

  width *= scale;
  height *= scale;

  const exportWidth = width + cfg.padding * 2 * scale;
  const exportHeight = height + cfg.padding * 2 * scale;

  return {
    config: cfg,
    // the restored & non-deleted-filtered elements — use these (not
    // `data.elements`) for all rendering purposes
    elements,
    normalizedPadding,
    contentWidth: width,
    contentHeight: height,
    exportWidth,
    exportHeight,
    exportScale,
    x,
    y,
    elementsForRender,
    appState,
    frameRendering,
    backgroundColor,
    paintedBackgroundColor,
    theme,
    fonts,
  };
};

// ---------------------------------------------------------------------------
// attribution badge
// ---------------------------------------------------------------------------

/**
 * where each exported element sits in the export (in scene units, 0,0 at the
 * export's top-left), so the badge can find an empty corner. Frame names are
 * drawn above the frame, so that strip counts too. The frame being exported
 * is the image border, not an obstacle.
 */
const getAttributionObstacles = (
  elements: readonly NonDeletedExcalidrawElement[],
  x: number,
  y: number,
  padding: number,
  exportingFrame: NonDeleted<ExcalidrawFrameLikeElement> | null | undefined,
): Bounds[] =>
  elements
    .filter((element) => element.id !== exportingFrame?.id)
    .map((element) => {
      const [x1, y1, x2, y2] = getCommonBounds([element]);
      const nameStrip = isFrameLikeElement(element)
        ? FRAME_STYLE.nameFontSize * 1.5 + FRAME_STYLE.nameOffsetY
        : 0;
      return [
        x1 - x + padding,
        y1 - nameStrip - y + padding,
        x2 - x + padding,
        y2 - y + padding,
      ] as const;
    });

/**
 * Loads the badge's font and lays it out over the export (scene units). The
 * returned width/height include the strip below the drawing when the badge
 * falls back to it.
 */
const layoutAttributionForExport = async ({
  fonts,
  renderEnvironment,
  elementsForRender,
  exportingFrame,
  x,
  y,
  normalizedPadding,
  exportWidth,
  exportHeight,
  exportScale,
}: {
  fonts: Fonts;
  renderEnvironment: RenderEnvironment;
  elementsForRender: readonly NonDeletedExcalidrawElement[];
  exportingFrame: NonDeleted<ExcalidrawFrameLikeElement> | null | undefined;
  x: number;
  y: number;
  normalizedPadding: number;
  exportWidth: number;
  exportHeight: number;
  exportScale: number;
}): Promise<ExportAttributionLayout> => {
  try {
    // measured and drawn with its font, which the elements may not use
    await Fonts.loadElementsFonts(
      [getExportAttributionFontElement(14, renderEnvironment)],
      fonts,
      { recordFailure: false },
    );
  } catch (error: any) {
    console.error(error);
  }
  return layoutExportAttribution({
    width: exportWidth / exportScale,
    height: exportHeight / exportScale,
    exportPadding: normalizedPadding,
    obstacles: getAttributionObstacles(
      elementsForRender,
      x,
      y,
      normalizedPadding,
      exportingFrame,
    ),
    renderEnvironment,
  });
};

/** Loads the center watermark's font and centres it in the export. */
const layoutCenterWatermarkForExport = async ({
  fonts,
  renderEnvironment,
  normalizedPadding,
  width,
  height,
}: {
  fonts: Fonts;
  renderEnvironment: RenderEnvironment;
  normalizedPadding: number;
  /** export size in scene units */
  width: number;
  height: number;
}): Promise<CenterWatermarkLayout> => {
  try {
    await Fonts.loadElementsFonts(
      [getCenterWatermarkFontElement(100, renderEnvironment)],
      fonts,
      { recordFailure: false },
    );
  } catch (error: any) {
    console.error(error);
  }
  return layoutCenterWatermark({
    width,
    height,
    exportPadding: normalizedPadding,
    renderEnvironment,
  });
};

// ---------------------------------------------------------------------------
// Canvas and raster exports
// ---------------------------------------------------------------------------

const prepareCanvasExport = async (
  { data, config }: { data: ExportSceneData; config?: ExportSceneConfig },
  preview?: ExportPreview,
) => {
  const renderEnvironment = getExportRenderEnvironment(config?.environment);

  const {
    config: cfg,
    elements,
    normalizedPadding,
    contentWidth: width,
    contentHeight: height,
    exportWidth,
    exportHeight,
    exportScale,
    x,
    y,
    elementsForRender,
    appState,
    frameRendering,
    backgroundColor,
    paintedBackgroundColor,
    theme,
    fonts,
  } = await configExportDimension({ data, config, renderEnvironment, preview });

  // nothing to export: no watermark either (an empty canvas would
  // otherwise export as just the badge)
  const hasContent = elementsForRender.length > 0;
  const centerWatermark =
    hasContent && cfg.attribution && cfg.attributionStyle === "center"
      ? await layoutCenterWatermarkForExport({
          fonts,
          renderEnvironment,
          normalizedPadding,
          width: exportWidth / exportScale,
          height: exportHeight / exportScale,
        })
      : null;
  const attribution =
    hasContent && cfg.attribution && cfg.attributionStyle !== "center"
      ? await layoutAttributionForExport({
          fonts,
          renderEnvironment,
          elementsForRender,
          exportingFrame: cfg.exportingFrame,
          x,
          y,
          normalizedPadding,
          exportWidth,
          exportHeight,
          exportScale,
        })
      : null;
  // the strip below the drawing, when the badge falls back to it
  const canvasWidth = attribution
    ? attribution.width * exportScale
    : exportWidth;
  const canvasHeight = attribution
    ? attribution.height * exportScale
    : exportHeight;

  const canvas = renderEnvironment.createCanvas();

  // Request a CPU-backed context before anything else (rough.canvas() below)
  // creates one without options. Chrome's GPU canvas backend (Skia Graphite)
  // antialiases paths with 4x MSAA, so GPU-backed exports come out jaggy, and
  // large ones also allocate multisample buffers many times the bitmap's size
  // in GPU memory. The pixels are read back to the CPU for encoding anyway.
  canvas.getContext("2d", { willReadFrequently: true });

  const { imageCache } = await updateImageCache({
    imageCache: new Map(),
    fileIds: getInitializedImageElements(elementsForRender).map(
      (element) => element.fileId,
    ),
    files: data.files || {},
    createImage: renderEnvironment.createImage,
  });

  const scene: StaticSceneRenderConfig = {
    canvas,
    rc: rough.canvas(canvas),
    elementsMap: toBrandedType<RenderableElementsMap>(
      arrayToMap(elementsForRender),
    ),
    allElementsMap: toBrandedType<NonDeletedSceneElementsMap>(
      arrayToMap(syncInvalidIndices(elements)),
    ),
    visibleElements: elementsForRender,
    scale: exportScale,
    appState: {
      ...appState,
      frameRendering,
      width,
      height,
      offsetLeft: 0,
      offsetTop: 0,
      scrollX: -x + normalizedPadding,
      scrollY: -y + normalizedPadding,
      zoom: { value: DEFAULT_ZOOM_VALUE },
      shouldCacheIgnoreZoom: false,
      theme,
      // "transparent" makes bootstrapCanvas clear the canvas. With the center
      // watermark the drawing is rendered on a clear canvas, so the watermark
      // and then the background can be put behind it.
      viewBackgroundColor: centerWatermark
        ? "transparent"
        : paintedBackgroundColor,
    },
    renderConfig: {
      canvasBackgroundColor: backgroundColor,
      clipToFrame: cfg.exportingFrame ?? null,
      scale: exportScale,
      renderEnvironment,
      imageCache,
      renderGrid: false,
      isExporting: true,
      // empty disables embeddable rendering
      embedsValidationStatus: new Map(),
      elementsPendingErasure: new Set(),
      pendingFlowchartNodes: null,
      theme,
    },
  };

  // Round before choosing a render target. Assigning a fractional dimension
  // to a canvas truncates it (e.g. 28.999999999999996 loses a pixel).
  // draws the badge over the rendered scene; offsets are the device pixels
  // the target canvas is shifted by (tiles of a large PNG)
  const colorOptions = {
    exportWithDarkMode: theme === THEME.DARK,
    exportBackground: paintedBackgroundColor !== "transparent",
    viewBackgroundColor: backgroundColor,
  };
  const overlay = centerWatermark
    ? (target: HTMLCanvasElement, offsetX = 0, offsetY = 0) =>
        renderCenterWatermarkToCanvas(target, centerWatermark, {
          ...colorOptions,
          strength: cfg.attributionStrength,
          scale: exportScale,
          offsetX,
          offsetY,
          backgroundFill:
            paintedBackgroundColor === "transparent"
              ? null
              : applyDarkModeFilter(
                  paintedBackgroundColor,
                  theme === THEME.DARK,
                ),
        })
    : attribution
    ? (target: HTMLCanvasElement, offsetX = 0, offsetY = 0) =>
        renderExportAttributionToCanvas(target, attribution, {
          ...colorOptions,
          scale: exportScale,
          offsetX,
          offsetY,
          createPath: renderEnvironment.createPath,
        })
    : null;

  return {
    scene,
    // includes the strip below the drawing when the badge falls back to it
    width: Math.max(1, Math.round(canvasWidth)),
    height: Math.max(1, Math.round(canvasHeight)),
    overlay,
  };
};

type CanvasExport = Awaited<ReturnType<typeof prepareCanvasExport>>;

const renderExportCanvas = ({
  scene,
  width,
  height,
  overlay,
}: CanvasExport) => {
  scene.canvas.width = width;
  scene.canvas.height = height;
  renderStaticScene(scene);
  overlay?.(scene.canvas);
  return scene.canvas;
};

const exportToPng = async (
  target: CanvasExport,
  config?: ExportToPngConfig,
) => {
  if (!shouldTilePng(target.width, target.height)) {
    try {
      return await canvasToBlob(renderExportCanvas(target));
    } catch (error) {
      // Some devices have smaller canvas limits. Retry without changing the
      // requested resolution only if the browser failed to encode the canvas.
      if (
        !(
          error instanceof CanvasError &&
          error.name === "CANVAS_POSSIBLY_TOO_BIG"
        )
      ) {
        throw error;
      }
      target.scene.canvas.height = 0;
    }
  }
  return renderTiledPng({
    ...target,
    onProgress: config?.onProgress,
    allowLargeScene: config?.allowLargeScene,
  });
};

// ---------------------------------------------------------------------------
// exportToSvg
// ---------------------------------------------------------------------------

type ExportToSvgConfig = Pick<
  ExportSceneBaseConfig,
  | "canvasBackgroundColor"
  | "padding"
  | "theme"
  | "exportingFrame"
  | "scale"
  | "frames"
  | "environment"
  | "fontResolvers"
  | "attribution"
  | "attributionStyle"
  | "attributionStrength"
  | "attributionLink"
> &
  ExportSizeConfig & {
    /**
     * if true, all embeddables passed in will be rendered when possible.
     */
    renderEmbeddables?: boolean;
    skipInliningFonts?: true;
    reuseImages?: boolean;
    /**
     * Embeds the scene into the SVG, so that it can be imported back into
     * Excalidraw.
     */
    embedScene?: boolean;
  };

const createHTMLComment = (ownerDocument: Document, text: string) => {
  // surrounding with spaces to maintain prettified consistency with previous
  // iterations
  // <!-- comment -->
  return ownerDocument.createComment(` ${text} `);
};

const exportToSvg = async ({
  data,
  config,
}: {
  data: ExportSceneData;
  config?: ExportToSvgConfig;
}) => {
  const renderEnvironment = getExportRenderEnvironment(config?.environment);

  const ownerDocument =
    renderEnvironment.document ??
    (typeof document !== "undefined" ? document : null);

  if (!ownerDocument) {
    throw new Error(
      "exportScene: no document to build the SVG in. Pass " +
        "`config.environment.document` when running outside the browser.",
    );
  }

  const {
    config: cfg,
    elements,
    normalizedPadding,
    exportWidth,
    exportHeight,
    exportScale,
    x,
    y,
    elementsForRender,
    appState,
    frameRendering,
    backgroundColor,
    paintedBackgroundColor,
    theme,
    fonts,
  } = await configExportDimension({ data, config, renderEnvironment });

  // nothing to export: no watermark either (an empty canvas would
  // otherwise export as just the badge)
  const hasContent = elementsForRender.length > 0;
  const centerWatermark =
    hasContent && cfg.attribution && cfg.attributionStyle === "center"
      ? await layoutCenterWatermarkForExport({
          fonts,
          renderEnvironment,
          normalizedPadding,
          width: exportWidth / exportScale,
          height: exportHeight / exportScale,
        })
      : null;
  const attribution =
    hasContent && cfg.attribution && cfg.attributionStyle !== "center"
      ? await layoutAttributionForExport({
          fonts,
          renderEnvironment,
          elementsForRender,
          exportingFrame: cfg.exportingFrame,
          x,
          y,
          normalizedPadding,
          exportWidth,
          exportHeight,
          exportScale,
        })
      : null;
  // in scene units; includes the strip below the drawing when the badge
  // falls back to it
  const viewBoxWidth = attribution?.width ?? exportWidth / exportScale;
  const viewBoxHeight = attribution?.height ?? exportHeight / exportScale;

  const offsetX = -(x - normalizedPadding);
  const offsetY = -(y - normalizedPadding);

  const exportWithDarkMode = theme === THEME.DARK;

  // ---------------------------------------------------------------------------
  // initialize SVG root element
  // ---------------------------------------------------------------------------

  const svgRoot = ownerDocument.createElementNS(SVG_NS, "svg");

  svgRoot.setAttribute("version", "1.1");
  svgRoot.setAttribute("xmlns", SVG_NS);
  svgRoot.setAttribute("viewBox", `0 0 ${viewBoxWidth} ${viewBoxHeight}`);
  svgRoot.setAttribute("width", `${viewBoxWidth * exportScale}`);
  svgRoot.setAttribute("height", `${viewBoxHeight * exportScale}`);

  const defsElement = ownerDocument.createElementNS(SVG_NS, "defs");

  const metadataElement = ownerDocument.createElementNS(SVG_NS, "metadata");

  svgRoot.appendChild(
    createHTMLComment(ownerDocument, "svg-source:excalidraw"),
  );
  svgRoot.appendChild(metadataElement);
  svgRoot.appendChild(defsElement);

  // ---------------------------------------------------------------------------
  // scene embed
  // ---------------------------------------------------------------------------

  // we need to serialize the "original" elements before we put them through
  // the tempScene hack which duplicates and regenerates ids
  if (config?.embedScene) {
    try {
      encodeSvgBase64Payload({
        metadataElement,
        // when embedding scene, we want to embed the (restored) supplied
        // elements which don't contain the temp frame labels. Restoring
        // keeps the ids stable. But it also requires that the exportToSvg is
        // being supplied with only the elements that we're exporting, and
        // no extra.
        payload: serializeAsJSON(elements, appState, data.files || {}, "local"),
      });
    } catch (error: any) {
      console.error(error);
    }
  }

  // ---------------------------------------------------------------------------
  // frame clip paths
  // ---------------------------------------------------------------------------

  const frameElements = getFrameLikeElements(elements);
  const { exportingFrame } = cfg;
  if (
    exportingFrame &&
    !frameElements.some((frame) => frame.id === exportingFrame.id)
  ) {
    frameElements.push(exportingFrame);
  }

  if (frameElements.length) {
    const elementsMap = arrayToMap(elements);

    for (const frame of frameElements) {
      const clipPath = ownerDocument.createElementNS(SVG_NS, "clipPath");

      clipPath.setAttribute("id", frame.id);

      const [x1, y1, x2, y2] = getElementAbsoluteCoords(frame, elementsMap);
      const cx = (x2 - x1) / 2 - (frame.x - x1);
      const cy = (y2 - y1) / 2 - (frame.y - y1);

      const rect = ownerDocument.createElementNS(SVG_NS, "rect");
      rect.setAttribute(
        "transform",
        `translate(${frame.x + offsetX} ${frame.y + offsetY}) rotate(${
          frame.angle
        } ${cx} ${cy})`,
      );
      rect.setAttribute("width", `${frame.width}`);
      rect.setAttribute("height", `${frame.height}`);

      if (!cfg.exportingFrame) {
        rect.setAttribute("rx", `${FRAME_STYLE.radius}`);
        rect.setAttribute("ry", `${FRAME_STYLE.radius}`);
      }

      clipPath.appendChild(rect);

      defsElement.appendChild(clipPath);
    }
  }

  // ---------------------------------------------------------------------------
  // inline font faces
  // ---------------------------------------------------------------------------

  const fontFaces =
    config?.skipInliningFonts !== true
      ? await Fonts.generateFontFaceDeclarations(
          [
            ...elements,
            ...(attribution
              ? [
                  getExportAttributionFontElement(
                    attribution.fontSize,
                    renderEnvironment,
                  ),
                ]
              : []),
            ...(centerWatermark
              ? [
                  getCenterWatermarkFontElement(
                    centerWatermark.fontSize,
                    renderEnvironment,
                  ),
                ]
              : []),
          ],
          fonts,
          { recordFailure: false },
        )
      : [];

  const delimiter = "\n      "; // 6 spaces

  const style = ownerDocument.createElementNS(SVG_NS, "style");
  style.classList.add("style-fonts");
  style.appendChild(
    ownerDocument.createTextNode(`${delimiter}${fontFaces.join(delimiter)}`),
  );

  defsElement.appendChild(style);

  // ---------------------------------------------------------------------------
  // background
  // ---------------------------------------------------------------------------

  // render background rect
  if (paintedBackgroundColor !== "transparent") {
    const rect = ownerDocument.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", "0");
    rect.setAttribute("y", "0");
    rect.setAttribute("width", `${viewBoxWidth}`);
    rect.setAttribute("height", `${viewBoxHeight}`);
    rect.setAttribute(
      "fill",
      applyDarkModeFilter(paintedBackgroundColor, exportWithDarkMode),
    );
    svgRoot.appendChild(rect);
  }

  // center watermark: after the background, before the elements, so it sits
  // behind the drawing
  if (centerWatermark) {
    renderCenterWatermarkToSvg(svgRoot, centerWatermark, {
      exportWithDarkMode,
      exportBackground: paintedBackgroundColor !== "transparent",
      viewBackgroundColor: backgroundColor,
      strength: cfg.attributionStrength,
      format: "svg",
      link: cfg.attributionLink !== false,
    });
  }

  // ---------------------------------------------------------------------------
  // render elements
  // ---------------------------------------------------------------------------

  const rsvg = rough.svg(svgRoot);

  const renderEmbeddables = config?.renderEmbeddables ?? false;

  // when exporting a frame, clip everything drawn to it (its clip path has
  // square corners), as the export may be larger than the frame
  let elementsRoot: SVGElement = svgRoot;
  if (cfg.exportingFrame) {
    elementsRoot = ownerDocument.createElementNS(SVG_NS, "g");
    elementsRoot.setAttribute("clip-path", `url(#${cfg.exportingFrame.id})`);
    svgRoot.appendChild(elementsRoot);
  }

  renderSceneToSvg(
    elementsForRender,
    toBrandedType<RenderableElementsMap>(arrayToMap(elementsForRender)),
    rsvg,
    elementsRoot,
    data.files || {},
    {
      offsetX,
      offsetY,
      isExporting: true,
      renderEnvironment,
      exportWithDarkMode,
      renderEmbeddables,
      frameRendering,
      canvasBackgroundColor: backgroundColor,
      embedsValidationStatus: renderEmbeddables
        ? new Map(
            elementsForRender
              .filter((element) => isFrameLikeElement(element))
              .map((element) => [element.id, true]),
          )
        : new Map(),
      reuseImages: config?.reuseImages ?? true,
      theme,
    },
  );

  // ---------------------------------------------------------------------------
  // attribution badge (outside any frame clip)
  // ---------------------------------------------------------------------------

  if (attribution) {
    renderExportAttributionToSvg(svgRoot, attribution, {
      exportWithDarkMode,
      exportBackground: paintedBackgroundColor !== "transparent",
      viewBackgroundColor: backgroundColor,
      format: "svg",
      link: cfg.attributionLink !== false,
    });
  }

  // ---------------------------------------------------------------------------

  return svgRoot;
};

// ---------------------------------------------------------------------------
// SVG payload encoding/decoding
// ---------------------------------------------------------------------------

export const encodeSvgBase64Payload = ({
  payload,
  metadataElement,
}: {
  payload: string;
  metadataElement: SVGMetadataElement;
}) => {
  const base64 = stringToBase64(
    JSON.stringify(encode({ text: payload })),
    true /* is already byte string */,
  );

  const ownerDocument = metadataElement.ownerDocument;

  metadataElement.appendChild(
    createHTMLComment(ownerDocument, `payload-type:${MIME_TYPES.excalidraw}`),
  );
  metadataElement.appendChild(
    createHTMLComment(ownerDocument, "payload-version:2"),
  );
  metadataElement.appendChild(
    createHTMLComment(ownerDocument, "payload-start"),
  );
  metadataElement.appendChild(ownerDocument.createTextNode(base64));
  metadataElement.appendChild(createHTMLComment(ownerDocument, "payload-end"));
};

// ---------------------------------------------------------------------------
// getCanvasSize / getExportSize
// ---------------------------------------------------------------------------

// calculate smallest area to fit the contents in
const getCanvasSize = (
  elements: readonly NonDeletedExcalidrawElement[],
): [x: number, y: number, width: number, height: number] => {
  const [minX, minY, maxX, maxY] = getCommonBounds(elements);
  const width = distance(minX, maxX);
  const height = distance(minY, maxY);

  return [minX, minY, width, height];
};

export type ExportContentSize = {
  width: number;
  height: number;
  padding: number;
};

const restoreExportElements = (elements: ExportSceneData["elements"]) =>
  getNonDeletedElements(
    restoreElements(elements, null, { deleteInvisibleElements: true }),
  );

type ExportPreview = ReturnType<typeof measurePreview>;

const measurePreview = (
  data: ExportSceneData,
  config: ExportSceneBaseConfig,
) => {
  const elements = restoreExportElements(data.elements);
  const { exportingFrame } = config;
  const elementsForRender = prepareElementsForRender({
    elements,
    exportingFrame,
    theme: config.theme ?? THEME.LIGHT,
    frameRendering: getFrameRenderingConfig(
      exportingFrame ?? null,
      config.frames,
    ),
    renderEnvironment: getExportRenderEnvironment(config.environment),
  });
  const bounds = getCanvasSize(
    exportingFrame ? [exportingFrame] : getRootElements(elementsForRender),
  );
  return {
    elements,
    elementsForRender,
    bounds,
    size: {
      width: bounds[2],
      height: bounds[3],
      padding: exportingFrame ? 0 : config.padding ?? DEFAULT_EXPORT_PADDING,
    },
  };
};

// The dimensions label and the preview use the same normalized elements
// and bounds. Keep the original snapshot separate for embedding and saving.
export const createExportPreview = (
  data: ExportSceneData,
  config: ExportSceneBaseConfig = {},
) => {
  let measured: ExportPreview | undefined;
  const measure = () => (measured ??= measurePreview(data, config));
  return {
    getSize: () => measure().size,
    render: async ({
      ownerWindow,
      signal,
      maxWidthOrHeight,
      withBackground,
    }: {
      ownerWindow: Window;
      signal: AbortSignal;
      maxWidthOrHeight: number;
      withBackground: boolean;
    }) => {
      const { scene, width, height, overlay } = await prepareCanvasExport(
        {
          data,
          config: {
            ...config,
            maxWidthOrHeight,
            scale: 1,
            canvasBackgroundColor: withBackground
              ? data.appState?.viewBackgroundColor
              : false,
          },
        },
        measure(),
      );
      if (signal.aborted) {
        return;
      }
      scene.canvas.width = width;
      scene.canvas.height = height;
      await renderStaticSceneInBatches(scene, ownerWindow, signal);
      if (signal.aborted) {
        return;
      }
      overlay?.(scene.canvas);
      return scene.canvas;
    },
  };
};

/**
 * Where the corner export badge would sit for these elements, in scene
 * coordinates, so the app can show the same badge on the board while the
 * watermark is on (ported from Abheeshu's board watermark).
 */
export const getSceneAttributionLayout = (
  elements: readonly NonDeletedExcalidrawElement[],
  padding: number = DEFAULT_EXPORT_PADDING,
) => {
  if (!elements.length) {
    return null;
  }
  const [x, y, width, height] = getCanvasSize(getRootElements(elements));
  const layout = layoutExportAttribution({
    width: width + padding * 2,
    height: height + padding * 2,
    exportPadding: padding,
    obstacles: getAttributionObstacles(elements, x, y, padding, null),
  });
  return {
    ...layout,
    sceneX: x - padding + layout.x,
    sceneY: y - padding + layout.y,
  };
};

/**
 * The exact pixel dimensions `prepareCanvasExport` produces at `scale` for content
 * measured for the export preview.
 */
export const getExportSize = (
  { width, height, padding }: ExportContentSize,
  scale: number,
): { width: number; height: number } => ({
  // same arithmetic as `prepareCanvasExport` so the rounding matches
  width: Math.max(1, Math.round(width * scale + padding * 2 * scale)),
  height: Math.max(1, Math.round(height * scale + padding * 2 * scale)),
});

// The system clipboard can expand a small PNG into one or more full bitmaps.
// Allow 8K UHD while limiting one RGBA copy to 160 MB, independently of
// the PNG file limits.
export const MAX_CLIPBOARD_PIXELS = 40_000_000;
export const fitsPngClipboard = ({
  width,
  height,
}: {
  width: number;
  height: number;
}) =>
  width * height <= MAX_CLIPBOARD_PIXELS &&
  isPngSizeSupported(width, height, 1);

export const getReducedClipboardSize = (
  content: ExportContentSize,
  scale: number,
) => {
  // Prefer 1× if it fits. Otherwise search using the encoder's rounded
  // dimensions so even very wide drawings stay within both limits.
  let low = 0;
  let high = Math.min(1, scale);
  if (!fitsPngClipboard(getExportSize(content, high))) {
    for (let i = 0; i < 40; i++) {
      const mid = (low + high) / 2;
      if (fitsPngClipboard(getExportSize(content, mid))) {
        low = mid;
      } else {
        high = mid;
      }
    }
    high = low;
  }
  return high > 0 ? { scale: high, ...getExportSize(content, high) } : null;
};

// ---------------------------------------------------------------------------
// exportToBlob
// ---------------------------------------------------------------------------

export { MIME_TYPES };

type ExportToPngConfig = ExportSceneConfig & {
  /** Allow a confirmed large drawing to exceed the unscaled area guard.
   * The encoder's absolute pixel and edge limits still apply. */
  allowLargeScene?: boolean;
  /**
   * Fraction of rows encoded (0–1) for tiled PNGs. The browser's native
   * encoder has no progress events. Metadata and saving happen afterwards.
   */
  onProgress?: (fraction: number) => void;
  /**
   * Embeds the scene into the PNG metadata, so that it can be imported back
   * into Excalidraw.
   */
  embedScene?: boolean;
};

type ExportToJpegConfig = ExportSceneConfig & {
  /**
   * Encoding quality between 0 and 1.
   *
   * @default 0.92
   */
  quality?: number;
};

const exportToBlob = async (
  opts: { data: ExportSceneData } & (
    | { type: "png"; config?: ExportToPngConfig }
    | { type: "jpeg"; config?: ExportToJpegConfig }
  ),
  destination?: "clipboard",
): Promise<Blob> => {
  const { data } = opts;
  let config: ExportSceneConfig | undefined = opts.config;

  // JPEG has no alpha channel (transparent pixels would turn black)
  if (opts.type === "jpeg" && config?.canvasBackgroundColor === false) {
    console.warn(
      `"canvasBackgroundColor: false" is not supported for JPEG, using the default background`,
    );
    config = { ...config, canvasBackgroundColor: undefined };
  }

  const prepared = await prepareCanvasExport({ data, config });
  if (opts.type === "jpeg") {
    return canvasToBlob(
      renderExportCanvas(prepared),
      MIME_TYPES.jpg,
      opts.config?.quality || 0.92,
    );
  }

  if (destination === "clipboard" && !fitsPngClipboard(prepared)) {
    throw new CanvasError(
      `PNG exceeds the ${
        MAX_CLIPBOARD_PIXELS / 1_000_000
      } megapixel clipboard limit.`,
      "CLIPBOARD_IMAGE_TOO_BIG",
    );
  }
  const blob = await exportToPng(prepared, opts.config);
  if (opts.config?.embedScene) {
    return encodePngMetadata({
      blob,
      metadata: serializeAsJSON(
        // Keep the original ids and exclude synthetic elements like frame labels.
        restoreElements(data.elements, null),
        data.appState ?? {},
        data.files || {},
        "local",
      ),
    });
  }
  return blob;
};

// ---------------------------------------------------------------------------
// exportScene
// ---------------------------------------------------------------------------

export type ExportSceneOptions = { data: ExportSceneData } & (
  | { type: "canvas"; config?: ExportSceneConfig }
  | { type: "png"; config?: ExportToPngConfig }
  | { type: "jpeg"; config?: ExportToJpegConfig }
  | { type: "svg"; config?: ExportToSvgConfig }
);

/**
 * Exports the scene to a canvas, a PNG or JPEG blob, or an SVG element.
 * For large drawings, request `type: "png"` directly. It renders in tiles
 * when needed. Canvas and JPEG outputs require a full-size canvas.
 */
export function exportScene(
  opts: Extract<ExportSceneOptions, { type: "canvas" }>,
): Promise<HTMLCanvasElement>;
export function exportScene(
  opts: Extract<ExportSceneOptions, { type: "png" | "jpeg" }>,
): Promise<Blob>;
export function exportScene(
  opts: Extract<ExportSceneOptions, { type: "svg" }>,
): Promise<SVGSVGElement>;
export function exportScene(
  opts: ExportSceneOptions,
): Promise<HTMLCanvasElement | Blob | SVGSVGElement>;
export function exportScene(
  opts: ExportSceneOptions,
): Promise<HTMLCanvasElement | Blob | SVGSVGElement> {
  switch (opts.type) {
    case "canvas":
      return prepareCanvasExport(opts).then(renderExportCanvas);
    case "png":
    case "jpeg":
      return exportToBlob(opts);
    case "svg":
      return exportToSvg(opts);
  }
}

// ---------------------------------------------------------------------------
// serializeSvg
// ---------------------------------------------------------------------------

/**
 * The SVG as markup, for anything which leaves the page (a file, the
 * clipboard).
 *
 * `outerHTML` is *HTML* serialization, which writes a non-breaking space as
 * `&nbsp;` - an entity XML doesn't define, so the result fails to parse
 * everywhere but inside an HTML document. It's the only such entity: the
 * others it writes (`&amp;`, `&lt;`, `&gt;`, `&quot;`) are XML's own, and a
 * literal "&nbsp;" in the text comes out as `&amp;nbsp;`, so replacing it is
 * exact.
 *
 * Not `XMLSerializer`, as engines disagree on our `xmlns` attribute - jsdom
 * declares the namespace twice, which is no more parseable.
 */
export const serializeSvg = (svg: SVGSVGElement): string =>
  svg.outerHTML.replace(/&nbsp;/g, "&#160;");

// ---------------------------------------------------------------------------
// exportToClipboard
// ---------------------------------------------------------------------------

export const exportToClipboard = async (
  opts: { data: ExportSceneData } & (
    | { type: "png"; config?: ExportToPngConfig }
    | { type: "svg"; config?: ExportToSvgConfig }
    | { type: "json"; config?: never }
  ),
  /** PNG only: also copy a linked version, for rich-text apps */
  link?: ClipboardImageLink,
) => {
  if (opts.type === "svg") {
    const svg = await exportScene(opts);
    await copyTextToSystemClipboard(serializeSvg(svg));
  } else if (opts.type === "png") {
    await copyBlobToClipboardAsPng(exportToBlob(opts, "clipboard"), link);
  } else if (opts.type === "json") {
    await copyToClipboard(
      getNonDeletedElements(restoreElements(opts.data.elements, null)),
      opts.data.files ?? null,
    );
  } else {
    throw new Error("Invalid export type");
  }
};
