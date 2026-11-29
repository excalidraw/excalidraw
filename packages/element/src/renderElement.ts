import rough from "roughjs/bin/rough";

import {
  clamp,
  type GlobalPoint,
  isRightAngleRads,
  lineSegment,
  pointFrom,
  pointRotateRads,
  type Radians,
} from "@excalidraw/math";

import {
  DEFAULT_REDUCED_GLOBAL_ALPHA,
  ELEMENT_READY_TO_ERASE_OPACITY,
  FRAME_STYLE,
  getFontRenderScale,
  DARK_THEME_FILTER,
  MIME_TYPES,
  THEME,
  distance,
  getFontString,
  isRTL,
  getVerticalOffset,
  invariant,
  applyDarkModeFilter,
  isSafari,
  STICKY_NOTE_FOOTER,
  STICKY_NOTE_SHADOW_REACH,
  DEFAULT_ZOOM,
} from "@excalidraw/common";

import type {
  AppState,
  StaticCanvasAppState,
  Zoom,
  InteractiveCanvasAppState,
  ElementRenderOverrides,
} from "@excalidraw/excalidraw/types";

import type {
  StaticCanvasRenderConfig,
  RenderableElementsMap,
  InteractiveCanvasRenderConfig,
} from "@excalidraw/excalidraw/scene/types";

import { getElementAbsoluteCoords, getElementBounds } from "./bounds";
import { getButtonIcon } from "./button";
import { getUncroppedImageElement } from "./cropElement";
import { getElementDetailScale } from "./authoring";
import { LinearElementEditor } from "./linearElementEditor";
import {
  getBoundTextElement,
  getBoundTextPadding,
  getContainerCoords,
  getContainerElement,
  getBoundTextMaxHeight,
  getBoundTextMaxWidth,
} from "./textElement";
import { getLineHeightInPx } from "./textMeasurements";
import {
  isTextElement,
  isLinearElement,
  isFreeDrawElement,
  isInitializedImageElement,
  isArrowElement,
  hasBoundTextElement,
  isMagicFrameElement,
  isFrameLikeElement,
  isImageElement,
  hasLiteralColor,
  isButtonElement,
  isStickyNoteElement,
} from "./typeChecks";
import { getContainingFrame } from "./frame";
import { getCornerRadius } from "./utils";
import { isElementInViewport } from "./sizeHelpers";
import { visibleDrawable } from "./offscreenStrokes";

import { ShapeCache } from "./shape";
import {
  getStickyNoteFooter,
  getStickyNoteChrome,
  getStickyNotePathCommands,
  type StickyNoteChrome,
  type StickyNotePathCommand,
} from "./stickyNote";

import type {
  ExcalidrawButtonElement,
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawImageElement,
  ExcalidrawTextElementWithContainer,
  NonDeletedSceneElementsMap,
  ElementsMap,
  Theme,
} from "./types";

import type { RoughCanvas } from "roughjs/bin/canvas";

const isPendingImageElement = (
  element: ExcalidrawElement,
  renderConfig: StaticCanvasRenderConfig,
) =>
  isInitializedImageElement(element) &&
  !renderConfig.imageCache.has(element.fileId);

/** Half a stroke paints outside the element's bounds, in device pixels. */
const strokeReach = (element: ExcalidrawElement) =>
  (element.strokeWidth * window.devicePixelRatio) / 2;

/**
 * Room around an element's cache bitmap for paint past its bounds. The fixed
 * sizes are details (see `getElementDetailScale`); in scene units, an element
 * made at 100x got 2,000 px of padding a side, 64 MB for a small rectangle.
 */
const getCanvasPadding = (element: ExcalidrawElement) => {
  switch (element.type) {
    case "freedraw":
      return element.strokeWidth * 12;
    case "text":
      return element.fontSize / 2;
    case "stickynote":
      // in device pixels, unlike the theme's scene-unit shadow. A blur of
      // radius b is a gaussian of sigma b/2: the extra half reach holds its
      // tail to 3 sigma, where it is invisible
      return (
        STICKY_NOTE_SHADOW_REACH *
        1.5 *
        window.devicePixelRatio *
        getElementDetailScale(element)
      );
    case "image":
      return 20 * getElementDetailScale(element);
    case "arrow":
      return (
        (element.startArrowhead || element.endArrowhead ? 40 : 20) *
          getElementDetailScale(element) +
        strokeReach(element)
      );
    default:
      return 20 * getElementDetailScale(element) + strokeReach(element);
  }
};

export type RenderPositionOffset = Readonly<{ x: number; y: number }>;

const ZERO_RENDER_OFFSET: RenderPositionOffset = { x: 0, y: 0 };

/** Bound labels follow their container; a label's own offset is ignored. */
export const getElementRenderOffset = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  overrides: ElementRenderOverrides | undefined,
): RenderPositionOffset | undefined => {
  const container = isTextElement(element)
    ? getContainerElement(element, elementsMap)
    : null;
  return overrides?.get((container ?? element).id)?.offset;
};

export const getRenderElementWithPositionOverride = <
  TElement extends ExcalidrawElement,
>(
  element: TElement,
  positionOffset: RenderPositionOffset,
): TElement => {
  if (positionOffset.x === 0 && positionOffset.y === 0) {
    return element;
  }

  return {
    ...element,
    x: element.x + positionOffset.x,
    y: element.y + positionOffset.y,
  } as TElement;
};

export type ElementRenderState = Readonly<{
  /** Alpha including frame opacity and pending erasure; selection dimming is separate. */
  opacity: number;
  offset: RenderPositionOffset;
}>;

/** Resolve visual state at the drawing boundary, preserving document cache keys. */
export const resolveElementRenderState = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  renderConfig: Pick<
    StaticCanvasRenderConfig,
    | "elementRenderOverrides"
    | "elementsPendingErasure"
    | "pendingFlowchartNodes"
  >,
  allElementsMap: ElementsMap = elementsMap,
): ElementRenderState => {
  const {
    elementRenderOverrides,
    elementsPendingErasure,
    pendingFlowchartNodes,
  } = renderConfig;
  const override = elementRenderOverrides?.get(element.id);
  const containingFrame = getContainingFrame(element, elementsMap);
  const frameOpacity = containingFrame
    ? clamp(
        elementRenderOverrides?.get(containingFrame.id)?.opacity ??
          containingFrame.opacity,
        0,
        100,
      )
    : 100;
  // Frame and element alpha multiply (50% each produces 25%).
  let opacity =
    (frameOpacity * clamp(override?.opacity ?? element.opacity, 0, 100)) /
    10000;
  if (
    elementsPendingErasure.has(element.id) ||
    pendingFlowchartNodes?.some((node) => node.id === element.id) ||
    (containingFrame && elementsPendingErasure.has(containingFrame.id))
  ) {
    opacity *= ELEMENT_READY_TO_ERASE_OPACITY / 100;
  }
  const offset = getElementRenderOffset(
    element,
    allElementsMap,
    elementRenderOverrides,
  );

  return { opacity, offset: offset ?? ZERO_RENDER_OFFSET };
};

export interface ExcalidrawElementWithCanvas {
  element: ExcalidrawElement | ExcalidrawTextElement;
  canvas: HTMLCanvasElement;
  theme: AppState["theme"];
  scale: number;
  zoomValue: AppState["zoom"]["value"];
  canvasOffsetX: number;
  canvasOffsetY: number;
  /** see `bitmapPhase`, in device pixels */
  phaseX: number;
  phaseY: number;
  imageCrop: ExcalidrawImageElement["crop"] | null;
  containingFrameOpacity: number;
  /** the theme a sticky note's shadow and edge were drawn with */
  canvasTheme: StaticCanvasRenderConfig["canvasTheme"];
}

const cappedElementCanvasSize = (
  element: NonDeletedExcalidrawElement,
  elementsMap: ElementsMap,
  zoom: Zoom,
): {
  width: number;
  height: number;
  scale: number;
} => {
  // these limits are ballpark, they depend on specific browsers and device.
  // We've chosen lower limits to be safe. We might want to change these limits
  // based on browser/device type, if we get reports of low quality rendering
  // on zoom.
  //
  // ~ safari mobile canvas area limit
  const AREA_LIMIT = 16777216;
  // ~ safari width/height limit based on developer.mozilla.org.
  const WIDTH_HEIGHT_LIMIT = 32767;

  const padding = getCanvasPadding(element);

  const [x1, y1, x2, y2] = getElementAbsoluteCoords(element, elementsMap);
  const elementWidth =
    isLinearElement(element) || isFreeDrawElement(element)
      ? distance(x1, x2)
      : element.width;
  const elementHeight =
    isLinearElement(element) || isFreeDrawElement(element)
      ? distance(y1, y2)
      : element.height;

  let width = elementWidth * window.devicePixelRatio + padding * 2;
  let height = elementHeight * window.devicePixelRatio + padding * 2;

  let scale: number = zoom.value;

  // rescale to ensure width and height is within limits
  if (
    width * scale > WIDTH_HEIGHT_LIMIT ||
    height * scale > WIDTH_HEIGHT_LIMIT
  ) {
    scale = Math.min(WIDTH_HEIGHT_LIMIT / width, WIDTH_HEIGHT_LIMIT / height);
  }

  // rescale to ensure canvas area is within limits
  if (width * height * scale * scale > AREA_LIMIT) {
    scale = Math.sqrt(AREA_LIMIT / (width * height));
  }

  width = Math.floor(width * scale);
  height = Math.floor(height * scale);

  // A straight line's bitmap is only its padding thick, which floors to 0
  // zoomed far out though the line is long on screen: keep a pixel of it.
  // Under a pixel both ways, there is still nothing to draw.
  if (width || height) {
    width = Math.max(1, width);
    height = Math.max(1, height);
  }

  return { width, height, scale };
};

const NO_PHASE: Readonly<{ x: number; y: number }> = { x: 0, y: 0 };

/**
 * The device pixels of padding a bitmap needs on its right and bottom to
 * take the shift by its phase: up to one for the shift, and up to one more
 * that `cappedElementCanvasSize` floors away.
 */
const PHASE_HEADROOM = 2;

/**
 * The fraction of a device pixel past a whole one at which an element's
 * bitmap origin lands, leaving out the scroll, which the renderers round to
 * whole device pixels (`snapScrollToDevicePixels`). The bitmap is drawn
 * shifted by it, so snapping the blit to whole device pixels rounds only
 * what is left: rounding both the scroll and the blit moved an element up
 * to a whole device pixel from where its camera puts it.
 *
 * Only for an unrotated, unmirrored element, whose bitmap pixels run along
 * the device's, and whose padding has room for the shift
 * (`PHASE_HEADROOM`), so zoomed far out nothing is clipped; the others keep
 * the plain snap.
 */
const bitmapPhase = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  zoom: number,
) => {
  const padding = getCanvasPadding(element);
  if (
    element.angle ||
    ("scale" in element &&
      (element.scale[0] !== 1 || element.scale[1] !== 1)) ||
    padding * zoom < PHASE_HEADROOM
  ) {
    return NO_PHASE;
  }
  const [x1, y1] = getElementAbsoluteCoords(element, elementsMap);
  const x = zoom * (x1 * window.devicePixelRatio - padding);
  const y = zoom * (y1 * window.devicePixelRatio - padding);
  return { x: x - Math.floor(x), y: y - Math.floor(y) };
};

const generateElementCanvas = (
  element: NonDeletedExcalidrawElement,
  elementsMap: NonDeletedSceneElementsMap,
  zoom: Zoom,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
): ExcalidrawElementWithCanvas | null => {
  const { width, height, scale } = cappedElementCanvasSize(
    element,
    elementsMap,
    zoom,
  );

  if (!width || !height) {
    return null;
  }

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  const padding = getCanvasPadding(element);
  canvas.width = width;
  canvas.height = height;

  let canvasOffsetX = -100;
  let canvasOffsetY = 0;

  if (isLinearElement(element) || isFreeDrawElement(element)) {
    const [x1, y1] = getElementAbsoluteCoords(element, elementsMap);

    canvasOffsetX =
      element.x > x1
        ? distance(element.x, x1) * window.devicePixelRatio * scale
        : 0;

    canvasOffsetY =
      element.y > y1
        ? distance(element.y, y1) * window.devicePixelRatio * scale
        : 0;

    context.translate(canvasOffsetX, canvasOffsetY);
  }

  // a device pixel is scale ÷ zoom bitmap pixels wide
  const phase = bitmapPhase(element, elementsMap, zoom.value);

  context.save();
  context.translate(
    (padding + phase.x / zoom.value) * scale,
    (padding + phase.y / zoom.value) * scale,
  );
  context.scale(
    window.devicePixelRatio * scale,
    window.devicePixelRatio * scale,
  );

  const rc = rough.canvas(canvas);

  drawElementOnCanvas(element, rc, context, renderConfig, elementsMap);

  context.restore();

  return {
    element,
    canvas,
    theme: renderConfig.theme,
    scale,
    zoomValue: zoom.value,
    canvasOffsetX,
    canvasOffsetY,
    phaseX: phase.x,
    phaseY: phase.y,
    containingFrameOpacity:
      getContainingFrame(element, elementsMap)?.opacity || 100,
    imageCrop: isImageElement(element) ? element.crop : null,
    canvasTheme: renderConfig.canvasTheme,
  };
};

export const DEFAULT_LINK_SIZE = 14;

const IMAGE_PLACEHOLDER_IMG =
  typeof document !== "undefined"
    ? document.createElement("img")
    : ({ src: "" } as HTMLImageElement); // mock image element outside of browser

IMAGE_PLACEHOLDER_IMG.src = `data:${MIME_TYPES.svg},${encodeURIComponent(
  `<svg aria-hidden="true" focusable="false" data-prefix="fas" data-icon="image" class="svg-inline--fa fa-image fa-w-16" role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="#888" d="M464 448H48c-26.51 0-48-21.49-48-48V112c0-26.51 21.49-48 48-48h416c26.51 0 48 21.49 48 48v288c0 26.51-21.49 48-48 48zM112 120c-30.928 0-56 25.072-56 56s25.072 56 56 56 56-25.072 56-56-25.072-56-56-56zM64 384h384V272l-87.515-87.515c-4.686-4.686-12.284-4.686-16.971 0L208 320l-55.515-55.515c-4.686-4.686-12.284-4.686-16.971 0L64 336v48z"></path></svg>`,
)}`;

const IMAGE_ERROR_PLACEHOLDER_IMG =
  typeof document !== "undefined"
    ? document.createElement("img")
    : ({ src: "" } as HTMLImageElement); // mock image element outside of browser

IMAGE_ERROR_PLACEHOLDER_IMG.src = `data:${MIME_TYPES.svg},${encodeURIComponent(
  `<svg viewBox="0 0 668 668" xmlns="http://www.w3.org/2000/svg" xml:space="preserve" style="fill-rule:evenodd;clip-rule:evenodd;stroke-linejoin:round;stroke-miterlimit:2"><path d="M464 448H48c-26.51 0-48-21.49-48-48V112c0-26.51 21.49-48 48-48h416c26.51 0 48 21.49 48 48v288c0 26.51-21.49 48-48 48ZM112 120c-30.928 0-56 25.072-56 56s25.072 56 56 56 56-25.072 56-56-25.072-56-56-56ZM64 384h384V272l-87.515-87.515c-4.686-4.686-12.284-4.686-16.971 0L208 320l-55.515-55.515c-4.686-4.686-12.284-4.686-16.971 0L64 336v48Z" style="fill:#888;fill-rule:nonzero" transform="matrix(.81709 0 0 .81709 124.825 145.825)"/><path d="M256 8C119.034 8 8 119.033 8 256c0 136.967 111.034 248 248 248s248-111.034 248-248S392.967 8 256 8Zm130.108 117.892c65.448 65.448 70 165.481 20.677 235.637L150.47 105.216c70.204-49.356 170.226-44.735 235.638 20.676ZM125.892 386.108c-65.448-65.448-70-165.481-20.677-235.637L361.53 406.784c-70.203 49.356-170.226 44.736-235.638-20.676Z" style="fill:#888;fill-rule:nonzero" transform="matrix(.30366 0 0 .30366 506.822 60.065)"/></svg>`,
)}`;

const drawImagePlaceholder = (
  element: ExcalidrawImageElement,
  context: CanvasRenderingContext2D,
  theme: StaticCanvasRenderConfig["theme"],
) => {
  context.fillStyle = theme === THEME.DARK ? "#2E2E2E" : "#E7E7E7";
  context.fillRect(0, 0, element.width, element.height);

  const imageMinWidthOrHeight = Math.min(element.width, element.height);

  const size = Math.min(
    imageMinWidthOrHeight,
    Math.min(imageMinWidthOrHeight * 0.4, 100),
  );

  context.drawImage(
    element.status === "error"
      ? IMAGE_ERROR_PLACEHOLDER_IMG
      : IMAGE_PLACEHOLDER_IMG,
    element.width / 2 - size / 2,
    element.height / 2 - size / 2,
    size,
    size,
  );
};

const drawStickyNotePath = (
  context: CanvasRenderingContext2D,
  commands: StickyNotePathCommand[],
) => {
  context.beginPath();
  for (const command of commands) {
    if (command.type === "move") {
      context.moveTo(command.point.x, command.point.y);
    } else if (command.type === "line") {
      context.lineTo(command.point.x, command.point.y);
    } else {
      context.quadraticCurveTo(
        command.control.x,
        command.control.y,
        command.point.x,
        command.point.y,
      );
    }
  }
  context.closePath();
};

const fillStickyNoteShape = (
  context: CanvasRenderingContext2D,
  commands: StickyNotePathCommand[],
) => {
  drawStickyNotePath(context, commands);
  context.fill();
};

/**
 * A canvas blurs only shadows, so a blurred shadow is cast by a copy of its
 * shape drawn left of everything visible, offset back by the same distance.
 * Shadow offsets and blur are in device pixels, untouched by the transform.
 */
const fillStickyNoteShadow = (
  context: CanvasRenderingContext2D,
  commands: StickyNotePathCommand[],
  shadow: NonNullable<StickyNoteChrome["shadow"]>,
  scale: number,
) => {
  context.fillStyle = shadow.color;
  if (!shadow.blur) {
    fillStickyNoteShape(context, commands);
    return;
  }
  const transform = context.getTransform();
  const right = Math.max(
    ...commands.flatMap((command) =>
      (command.type === "quadratic"
        ? [command.control, command.point]
        : [command.point]
      ).map(({ x, y }) => transform.a * x + transform.c * y + transform.e),
    ),
  );
  const shift = Math.max(0, right) + 1;
  context.save();
  context.setTransform(
    transform.a,
    transform.b,
    transform.c,
    transform.d,
    transform.e - shift,
    transform.f,
  );
  context.shadowColor = shadow.color;
  context.shadowBlur =
    shadow.blur * scale * Math.hypot(transform.a, transform.b);
  context.shadowOffsetX = shift;
  context.shadowOffsetY = 0;
  context.fillStyle = "#000000";
  fillStickyNoteShape(context, commands);
  context.restore();
};

const strokeStickyNoteEdge = (
  context: CanvasRenderingContext2D,
  commands: StickyNotePathCommand[],
  edge: NonNullable<StickyNoteChrome["edge"]>,
  scale: number,
) => {
  context.save();
  drawStickyNotePath(context, commands);
  context.clip();
  context.lineWidth = edge.width * 2 * scale;
  context.strokeStyle = edge.color;
  drawStickyNotePath(context, commands);
  context.stroke();
  context.restore();
};

// Building a Path2D parses the whole outline, and direct drawing does it for
// every stroke on every frame. Keyed by the path text itself, so a stroke is
// re-parsed exactly when its outline changes.
const freedrawPath2DCache = new WeakMap<
  ExcalidrawFreeDrawElement,
  { path: string; path2D: Path2D }
>();

const getFreeDrawPath2D = (
  element: ExcalidrawFreeDrawElement,
  path: string,
) => {
  const cached = freedrawPath2DCache.get(element);
  if (cached?.path === path) {
    return cached.path2D;
  }
  const path2D = new Path2D(path);
  freedrawPath2DCache.set(element, { path, path2D });
  return path2D;
};

const drawButtonIcon = (
  button: NonDeleted<ExcalidrawButtonElement>,
  context: CanvasRenderingContext2D,
  renderConfig: StaticCanvasRenderConfig,
) => {
  const { corners, cornerWidth } = getButtonIcon(button);
  context.save();
  context.fillStyle = context.strokeStyle = applyDarkModeFilter(
    button.strokeColor,
    renderConfig.theme === THEME.DARK && !hasLiteralColor(button),
  );
  context.lineJoin = "round";
  context.lineWidth = cornerWidth;
  context.beginPath();
  corners.forEach(([x, y]) => context.lineTo(x, y));
  context.closePath();
  context.fill();
  context.stroke();
  context.restore();
};

const drawElementOnCanvas = (
  element: NonDeletedExcalidrawElement,
  rc: RoughCanvas,
  context: CanvasRenderingContext2D,
  renderConfig: StaticCanvasRenderConfig,
  elementsMap: ElementsMap,
) => {
  switch (element.type) {
    case "stickynote": {
      context.save();
      try {
        // canvas chrome, like the frame outline: not dark-mode filtered
        const { shadow, edge } = getStickyNoteChrome(renderConfig.canvasTheme);
        if (shadow) {
          fillStickyNoteShadow(
            context,
            getStickyNotePathCommands(element, { shadow }),
            shadow,
            getElementDetailScale(element),
          );
        }

        const commands = getStickyNotePathCommands(element);
        context.fillStyle = applyDarkModeFilter(
          element.backgroundColor,
          renderConfig.theme === THEME.DARK && !hasLiteralColor(element),
        );
        fillStickyNoteShape(context, commands);
        if (edge) {
          strokeStickyNoteEdge(
            context,
            commands,
            edge,
            getElementDetailScale(element),
          );
        }

        // the label is absolute, so this cached canvas only goes stale at a
        // year boundary — and is regenerated on the next zoom, theme or
        // element change anyway
        const footer = getStickyNoteFooter(element);
        if (footer) {
          // see `getFontRenderScale`
          const fontScale = getFontRenderScale(footer.fontSize);
          context.scale(1 / fontScale, 1 / fontScale);
          context.font = `${footer.fontSize * fontScale}px ${
            STICKY_NOTE_FOOTER.fontFamily
          }`;
          context.textAlign = "right";
          context.textBaseline = "alphabetic";
          context.fillStyle = applyDarkModeFilter(
            element.strokeColor,
            renderConfig.theme === THEME.DARK && !hasLiteralColor(element),
          );
          context.globalAlpha *= STICKY_NOTE_FOOTER.opacity;
          context.fillText(
            footer.text,
            footer.x * fontScale,
            footer.y * fontScale,
          );
        }
      } finally {
        context.restore();
      }
      break;
    }
    case "rectangle":
    case "iframe":
    case "embeddable":
    case "diamond":
    case "ellipse": {
      context.lineJoin = "round";
      context.lineCap = "round";

      rc.draw(
        visibleDrawable(
          ShapeCache.generateElementShape(element, renderConfig),
          context,
          Math.max(element.width, element.height),
        ),
      );
      if (isButtonElement(element)) {
        drawButtonIcon(element, context, renderConfig);
      }
      break;
    }
    case "arrow":
    case "line": {
      context.lineJoin = "round";
      context.lineCap = "round";

      const extent = Math.max(element.width, element.height);
      ShapeCache.generateElementShape(element, renderConfig).forEach(
        (shape) => {
          rc.draw(visibleDrawable(shape, context, extent));
        },
      );
      break;
    }
    case "freedraw": {
      // Draw directly to canvas
      context.save();
      try {
        const shapes = ShapeCache.generateElementShape(element, renderConfig);

        for (const shape of shapes) {
          if (typeof shape === "string") {
            context.fillStyle = applyDarkModeFilter(
              element.strokeColor,
              renderConfig.theme === THEME.DARK && !hasLiteralColor(element),
            );
            context.fill(getFreeDrawPath2D(element, shape));
          } else {
            rc.draw(shape);
          }
        }
      } finally {
        context.restore();
      }
      break;
    }
    case "image": {
      context.save();
      try {
        const cacheEntry =
          element.fileId !== null
            ? renderConfig.imageCache.get(element.fileId)
            : null;
        const img = isInitializedImageElement(element)
          ? cacheEntry?.image
          : undefined;

        if (img != null && !(img instanceof Promise)) {
          if (element.roundness && context.roundRect) {
            context.beginPath();
            context.roundRect(
              0,
              0,
              element.width,
              element.height,
              getCornerRadius(Math.min(element.width, element.height), element),
            );
            context.clip();
          }

          const { x, y, width, height } = element.crop
            ? element.crop
            : {
                x: 0,
                y: 0,
                width: img.naturalWidth,
                height: img.naturalHeight,
              };

          const shouldInvertImage =
            renderConfig.theme === THEME.DARK &&
            !hasLiteralColor(element) &&
            cacheEntry?.mimeType === MIME_TYPES.svg;

          if (shouldInvertImage && isSafari) {
            const devicePixelRatio = window.devicePixelRatio || 1;
            const tempCanvas = document.createElement("canvas");
            tempCanvas.width = element.width * devicePixelRatio;
            tempCanvas.height = element.height * devicePixelRatio;
            const tempContext = tempCanvas.getContext("2d");

            if (tempContext) {
              tempContext.scale(devicePixelRatio, devicePixelRatio);
              tempContext.drawImage(
                img,
                x,
                y,
                width,
                height,
                0,
                0,
                element.width,
                element.height,
              );

              const imageData = tempContext.getImageData(
                0,
                0,
                tempCanvas.width,
                tempCanvas.height,
              );

              const data = imageData.data;

              for (let i = 0; i < data.length; i += 4) {
                data[i] = 255 - data[i];
                data[i + 1] = 255 - data[i + 1];
                data[i + 2] = 255 - data[i + 2];
              }

              tempContext.putImageData(imageData, 0, 0);
              context.drawImage(
                tempCanvas,
                0,
                0,
                tempCanvas.width,
                tempCanvas.height,
                0,
                0,
                element.width,
                element.height,
              );
            }
          } else {
            if (shouldInvertImage) {
              context.filter = DARK_THEME_FILTER;
            }

            context.drawImage(
              img,
              x,
              y,
              width,
              height,
              0 /* hardcoded for the selection box*/,
              0,
              element.width,
              element.height,
            );
          }
        } else {
          drawImagePlaceholder(element, context, renderConfig.theme);
        }
      } finally {
        context.restore();
      }
      break;
    }
    default: {
      if (isTextElement(element)) {
        const rtl = isRTL(element.text);
        const shouldTemporarilyAttach = rtl && !context.canvas.isConnected;
        if (shouldTemporarilyAttach) {
          // to correctly render RTL text mixed with LTR, we have to append it
          // to the DOM
          document.body.appendChild(context.canvas);
        }
        context.canvas.setAttribute("dir", rtl ? "rtl" : "ltr");
        context.save();
        try {
          // see `getFontRenderScale`
          const fontScale = getFontRenderScale(element.fontSize);
          context.scale(1 / fontScale, 1 / fontScale);
          context.font = getFontString({
            fontSize: element.fontSize * fontScale,
            fontFamily: element.fontFamily,
            fontAxes: element.fontAxes,
          });
          context.fillStyle = applyDarkModeFilter(
            element.strokeColor,
            renderConfig.theme === THEME.DARK &&
              !hasLiteralColor(element, elementsMap),
          );
          context.textAlign = element.textAlign as CanvasTextAlign;

          // Canvas does not support multiline text by default
          const lines = element.text.replace(/\r\n?/g, "\n").split("\n");

          const horizontalOffset =
            element.textAlign === "center"
              ? element.width / 2
              : element.textAlign === "right"
              ? element.width
              : 0;

          const lineHeightPx = getLineHeightInPx(
            element.fontSize,
            element.lineHeight,
          );

          const verticalOffset = getVerticalOffset(
            element.fontFamily,
            element.fontSize,
            lineHeightPx,
          );

          for (let index = 0; index < lines.length; index++) {
            context.fillText(
              lines[index],
              horizontalOffset * fontScale,
              (index * lineHeightPx + verticalOffset) * fontScale,
            );
          }
        } finally {
          context.restore();
        }
        if (shouldTemporarilyAttach) {
          context.canvas.remove();
        }
      } else {
        throw new Error(`Unimplemented type ${element.type}`);
      }
    }
  }
};

export const elementWithCanvasCache = new WeakMap<
  ExcalidrawElement,
  ExcalidrawElementWithCanvas
>();

/**
 * While the zoom animates (`shouldCacheIgnoreZoom`), a cached bitmap is
 * reused at other zooms until it would be shown more than this many times
 * larger or smaller than it was drawn. Shrunk further, a bitmap drawn deep
 * in is read whole to fill a few pixels on every frame of a pinch out. A
 * bitmap capped by the canvas size limits was drawn at its cap, not the zoom.
 */
const MAX_BITMAP_RESCALE = 2;

/**
 * How long one frame of a zoom animation may spend redrawing rescaled
 * bitmaps. Past it, the rest stay as they are until a later frame, so zooming
 * over many shapes does not stall on redrawing them all at once.
 */
const RESCALE_REDRAW_BUDGET_MS = 4;

/** Every element of a frame shares its zoom, so a new zoom is a new frame. */
let rescaleRedrawFrame = { zoom: 0, until: 0 };

const withinRescaleRedrawBudget = (zoom: number) => {
  const now = performance.now();
  if (rescaleRedrawFrame.zoom !== zoom) {
    rescaleRedrawFrame = { zoom, until: now + RESCALE_REDRAW_BUDGET_MS };
  }
  return now < rescaleRedrawFrame.until;
};

/**
 * Whether a bitmap was drawn with the phase of a place its element has since
 * moved from: a move in place (`mutateElement` of x or y) keeps the bitmap.
 * Such a bitmap still lands within half a device pixel, so it is kept while
 * the selection is dragged or the zoom is a gesture, where a frame should
 * not redraw bitmaps, and redrawn on the first static frame after.
 */
const hasStalePhase = (
  cached: ExcalidrawElementWithCanvas,
  element: NonDeletedExcalidrawElement,
  elementsMap: ElementsMap,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
) => {
  if (
    !("selectedElementsAreBeingDragged" in appState) ||
    appState.selectedElementsAreBeingDragged ||
    appState.shouldCacheIgnoreZoom ||
    cached.zoomValue !== appState.zoom.value
  ) {
    return false;
  }
  const phase = bitmapPhase(element, elementsMap, cached.zoomValue);
  return (
    phaseDistance(phase.x, cached.phaseX) > PHASE_TOLERANCE ||
    phaseDistance(phase.y, cached.phaseY) > PHASE_TOLERANCE
  );
};

/** device pixels two phases may differ by and still place a bitmap alike:
 * a move by whole device pixels changes the phase only by float noise */
const PHASE_TOLERANCE = 1e-3;

/** how far apart two phases are, where 0 and 1 are the same place */
const phaseDistance = (a: number, b: number) => {
  const d = Math.abs(a - b);
  return Math.min(d, 1 - d);
};

/** The element's cached bitmap if this frame may draw from it, else null. */
const reusableElementCanvas = (
  element: NonDeletedExcalidrawElement,
  elementsMap: ElementsMap,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
) => {
  const zoom: Zoom = renderConfig ? appState.zoom : DEFAULT_ZOOM;
  const prevElementWithCanvas = elementWithCanvasCache.get(element);
  const shouldRegenerateBecauseZoom =
    prevElementWithCanvas &&
    prevElementWithCanvas.zoomValue !== zoom.value &&
    (!appState?.shouldCacheIgnoreZoom ||
      ((zoom.value > prevElementWithCanvas.zoomValue * MAX_BITMAP_RESCALE ||
        zoom.value * MAX_BITMAP_RESCALE < prevElementWithCanvas.scale) &&
        withinRescaleRedrawBudget(zoom.value)));
  const imageCrop = isImageElement(element) ? element.crop : null;

  const containingFrameOpacity =
    getContainingFrame(element, elementsMap)?.opacity || 100;

  if (
    !prevElementWithCanvas ||
    shouldRegenerateBecauseZoom ||
    prevElementWithCanvas.theme !== renderConfig.theme ||
    prevElementWithCanvas.imageCrop !== imageCrop ||
    prevElementWithCanvas.containingFrameOpacity !== containingFrameOpacity ||
    (isStickyNoteElement(element) &&
      prevElementWithCanvas.canvasTheme !== renderConfig.canvasTheme) ||
    hasStalePhase(prevElementWithCanvas, element, elementsMap, appState)
  ) {
    return null;
  }
  return prevElementWithCanvas;
};

const generateElementWithCanvas = (
  element: NonDeletedExcalidrawElement,
  elementsMap: NonDeletedSceneElementsMap,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
) => {
  const reusable = reusableElementCanvas(
    element,
    elementsMap,
    renderConfig,
    appState,
  );
  if (reusable) {
    return reusable;
  }
  const zoom: Zoom = renderConfig ? appState.zoom : DEFAULT_ZOOM;
  const elementWithCanvas = generateElementCanvas(
    element,
    elementsMap,
    zoom,
    renderConfig,
    appState,
  );

  if (!elementWithCanvas) {
    return null;
  }

  elementWithCanvasCache.set(element, elementWithCanvas);

  return elementWithCanvas;
};

/**
 * The most time one frame spends building new bitmaps. Past it, an element
 * with no bitmap it may use draws straight onto the canvas, as the exporter
 * does, and gets its bitmap in idle time ({@link cacheSettledBitmaps}). The
 * first full redraw of a dense view otherwise built every bitmap in one task:
 * about 1,000 on a phone, a quarter of a second.
 */
const BITMAP_BUILD_BUDGET_MS = 8;
/** Bitmaps every frame may build whatever the clock says, so a small scene
 * always draws from bitmaps, however slow its first frame. */
const BITMAPS_PER_FRAME = 24;

/** The static frame being painted: its time and bitmaps left for building,
 * and what it drew directly for want of them. Outside a frame (a host
 * calling renderElement) there is no budget and every bitmap is built. */
let bitmapBudget: {
  until: number;
  left: number;
  deferred: Set<NonDeletedExcalidrawElement>;
} | null = null;

const NOTHING_DEFERRED: ReadonlySet<NonDeletedExcalidrawElement> = new Set();

/** Starts a static frame's budget for building bitmaps. */
export const startBitmapBuildBudget = () => {
  bitmapBudget = {
    until: performance.now() + BITMAP_BUILD_BUDGET_MS,
    left: BITMAPS_PER_FRAME,
    deferred: new Set(),
  };
};

/** Ends the static frame's budget. */
export const endBitmapBuildBudget = () => {
  bitmapBudget = null;
};

/** Whether the element draws directly this frame because its bitmap would
 * have to be built and the frame has no time left to build it. Images
 * always get theirs: the crop editor draws only from the bitmap. */
const defersBitmap = (
  element: NonDeletedExcalidrawElement,
  elementsMap: ElementsMap,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
) => {
  if (
    !bitmapBudget ||
    element.type === "image" ||
    isFrameLikeElement(element) ||
    // while the zoom animates, the rescale budget decides which old bitmaps
    // are redrawn
    (appState.shouldCacheIgnoreZoom && elementWithCanvasCache.has(element)) ||
    reusableElementCanvas(element, elementsMap, renderConfig, appState)
  ) {
    return false;
  }
  if (bitmapBudget.left > 0 || performance.now() < bitmapBudget.until) {
    bitmapBudget.left--;
    return false;
  }
  bitmapBudget.deferred.add(element);
  return true;
};

/**
 * Whether an element's cached bitmap may be laid on the device-pixel grid:
 * unrotated or at a right angle, and not during a zoom gesture. The cached
 * path disables smoothing for exactly these — a nearest-neighbor 1:1 blit is
 * a pixel-exact copy, and rounding its origin keeps it off the half-pixel
 * boundary where it tears — and every eligible blit is snapped. It is
 * eligibility, not a guarantee of a 1:1 copy: freedraw is blitted with
 * smoothing on, and a size-capped cache is rescaled; snapping is harmless
 * for both.
 *
 * Not during a zoom gesture: the bitmaps stay at the old scale and are
 * resampled, and blurry shapes look better on low resolution (while still
 * zooming in) than sharp ones; snapping would only make elements twitch.
 * Right angles qualify because smoothing can be off there without aliasing
 * (for other angles it is terrible on Chromium); the right-angle test
 * tolerates float arithmetic.
 */
const canSnapElement = (
  element: ExcalidrawElement,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
) =>
  !appState?.shouldCacheIgnoreZoom &&
  (!element.angle || isRightAngleRads(element.angle));

/**
 * Breaks a `Math.round` tie at exactly half a device pixel the same way
 * every frame. A label's offset from its container lands on one routinely
 * (an odd scene offset at 150%), and the float noise of a fractional drag
 * would otherwise flip it between the two neighbors.
 */
const SNAP_TIE_BIAS = 1e-6;

/**
 * The part of an element's bitmap, in whole bitmap pixels, that lands on the
 * canvas when drawn at (`drawX`, `drawY`) under the context's transform. A
 * bitmap capped by the canvas size limits is shown blown up when zoomed in,
 * mostly off screen, and reading all of it on every frame of a zoom gesture
 * is what stalls phones.
 */
const visibleBitmapRect = (
  context: CanvasRenderingContext2D,
  bitmap: HTMLCanvasElement,
  scale: number,
  drawX: number,
  drawY: number,
) => {
  const { a, b, c, d, e, f } = context.getTransform();
  const det = a * d - b * c;
  if (!det) {
    return null;
  }
  const { width, height } = context.canvas;
  // the canvas corners in bitmap pixels, written out to allocate nothing on
  // a path that runs for every bitmap on every frame
  const x0 = ((d * (0 - e) - c * (0 - f)) / det - drawX) * scale;
  const x1 = ((d * (width - e) - c * (0 - f)) / det - drawX) * scale;
  const x2 = ((d * (0 - e) - c * (height - f)) / det - drawX) * scale;
  const x3 = ((d * (width - e) - c * (height - f)) / det - drawX) * scale;
  const y0 = ((a * (0 - f) - b * (0 - e)) / det - drawY) * scale;
  const y1 = ((a * (0 - f) - b * (width - e)) / det - drawY) * scale;
  const y2 = ((a * (height - f) - b * (0 - e)) / det - drawY) * scale;
  const y3 = ((a * (height - f) - b * (width - e)) / det - drawY) * scale;
  // a pixel to spare on each side, for smoothing that samples past the edge
  const sx = clamp(Math.floor(Math.min(x0, x1, x2, x3)) - 1, 0, bitmap.width);
  const sy = clamp(Math.floor(Math.min(y0, y1, y2, y3)) - 1, 0, bitmap.height);
  const sw =
    clamp(Math.ceil(Math.max(x0, x1, x2, x3)) + 1, 0, bitmap.width) - sx;
  const sh =
    clamp(Math.ceil(Math.max(y0, y1, y2, y3)) + 1, 0, bitmap.height) - sy;
  if (sw <= 0 || sh <= 0) {
    return null;
  }
  return { sx, sy, sw, sh };
};

const drawElementFromCanvas = (
  elementWithCanvas: ExcalidrawElementWithCanvas,
  context: CanvasRenderingContext2D,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
  allElementsMap: NonDeletedSceneElementsMap,
  positionOffset: RenderPositionOffset,
) => {
  const element = elementWithCanvas.element;
  // the ratio the cached bitmap was generated with (`generateElementCanvas`);
  // the blit's size math needs the same one, so it is not the owner window's
  const devicePixelRatio = window.devicePixelRatio;
  const padding = getCanvasPadding(element);
  const [x1, y1, x2, y2] = getElementAbsoluteCoords(element, allElementsMap);
  const cx =
    ((x1 + x2) / 2 + positionOffset.x + appState.scrollX) * devicePixelRatio;
  const cy =
    ((y1 + y2) / 2 + positionOffset.y + appState.scrollY) * devicePixelRatio;

  context.save();
  try {
    context.scale(1 / devicePixelRatio, 1 / devicePixelRatio);

    const boundTextElement = getBoundTextElement(element, allElementsMap);

    if (isArrowElement(element) && boundTextElement) {
      // punch the label "hole" by clipping the arrow's blit out of the label
      // rect (even-odd) instead of baking a rotated arrow copy with a cleared
      // hole into a separate (`maxDim`-squared!) canvas. The hole stays
      // axis-aligned in scene space while the blit below rotates.
      const [, , , , boundTextCx, boundTextCy] = getElementAbsoluteCoords(
        boundTextElement,
        allElementsMap,
      );
      // generously covers the arrow's blit at any rotation
      const outerHalf =
        Math.max(distance(x1, x2), distance(y1, y2)) * devicePixelRatio +
        padding * 10;
      context.beginPath();
      context.rect(
        cx - outerHalf,
        cy - outerHalf,
        outerHalf * 2,
        outerHalf * 2,
      );
      context.rect(
        (boundTextCx -
          boundTextElement.width / 2 -
          getBoundTextPadding(element) +
          positionOffset.x +
          appState.scrollX) *
          devicePixelRatio,
        (boundTextCy -
          boundTextElement.height / 2 -
          getBoundTextPadding(element) +
          positionOffset.y +
          appState.scrollY) *
          devicePixelRatio,
        (boundTextElement.width + getBoundTextPadding(element) * 2) *
          devicePixelRatio,
        (boundTextElement.height + getBoundTextPadding(element) * 2) *
          devicePixelRatio,
      );
      context.clip("evenodd");
    }

    // we translate context to element center so that rotation and scale
    // originates from the element center
    context.translate(cx, cy);

    context.rotate(element.angle);

    if (
      "scale" in elementWithCanvas.element &&
      !isPendingImageElement(element, renderConfig)
    ) {
      context.scale(
        elementWithCanvas.element.scale[0],
        elementWithCanvas.element.scale[1],
      );
    }

    // revert afterwards we don't have account for it during drawing
    context.translate(-cx, -cy);

    // the blit origin, in the space the context is in here (scaled by
    // canvas scale × zoom ÷ devicePixelRatio)
    let drawX =
      (x1 + positionOffset.x + appState.scrollX) * devicePixelRatio - padding;
    let drawY =
      (y1 + positionOffset.y + appState.scrollY) * devicePixelRatio - padding;

    const transform = context.getTransform();

    if (canSnapElement(element, appState)) {
      // blit the cached bitmap on whole device pixels. Nearest-neighbor at a
      // fractional offset is a pixel-exact copy shifted to the nearest pixel
      // — except at an exact half pixel, where a GPU-accelerated canvas
      // decides the rounding per scanline by float precision and a few rows
      // sample the neighboring row: doubled or broken strokes, varying with
      // scroll and position. A centered label lands on a half pixel
      // routinely.
      //
      // Done by moving the transform's origin onto the rounded device
      // position of the blit and drawing at (0, 0): the rotation, mirroring
      // and scale stay in `a`–`d` (a right angle keeps its scale in `b`/`c`),
      // and the origin is an exact integer even in the canvas's float32
      // matrix. Rounding `drawX` itself only lands on device pixels at 100%
      // zoom.
      const { a, b, c, d, e, f } = transform;
      const container = isTextElement(element)
        ? getContainerElement(element, allElementsMap)
        : null;
      // A bound label shares its unrotated container's offset and anchor.
      // Other bitmaps anchor to themselves.
      const anchor = container && !container.angle ? container : element;
      const anchorCoords =
        anchor === element
          ? null
          : getElementAbsoluteCoords(anchor, allElementsMap);
      const anchorSceneX = anchorCoords?.[0] ?? x1;
      const anchorSceneY = anchorCoords?.[1] ?? y1;
      const anchorPadding =
        anchor === element ? padding : getCanvasPadding(anchor);
      const anchorX =
        (anchorSceneX + positionOffset.x + appState.scrollX) *
          devicePixelRatio -
        anchorPadding;
      const anchorY =
        (anchorSceneY + positionOffset.y + appState.scrollY) *
          devicePixelRatio -
        anchorPadding;

      // the bitmaps were drawn shifted by their phase (`bitmapPhase`), so
      // what is rounded here is only the rest of the way. A label takes the
      // phase its container's bitmap was drawn with, which may be stale
      // (`hasStalePhase`), so that both round alike and the label keeps its
      // offset from the container while the two are dragged.
      const anchorCanvas =
        anchor === element
          ? elementWithCanvas
          : elementWithCanvasCache.get(anchor);
      const anchorPhase =
        anchorCanvas && anchorCanvas.zoomValue === appState.zoom.value
          ? { x: anchorCanvas.phaseX, y: anchorCanvas.phaseY }
          : bitmapPhase(anchor, allElementsMap, appState.zoom.value);

      // Form the relative vector before introducing the scroll translation.
      const dx =
        (x1 - anchorSceneX) * devicePixelRatio + anchorPadding - padding;
      const dy =
        (y1 - anchorSceneY) * devicePixelRatio + anchorPadding - padding;
      context.setTransform(
        a,
        b,
        c,
        d,
        Math.round(
          a * anchorX + c * anchorY + e - anchorPhase.x + SNAP_TIE_BIAS,
        ) +
          Math.round(
            a * dx +
              c * dy +
              anchorPhase.x -
              elementWithCanvas.phaseX +
              SNAP_TIE_BIAS,
          ),
        Math.round(
          b * anchorX + d * anchorY + f - anchorPhase.y + SNAP_TIE_BIAS,
        ) +
          Math.round(
            b * dx +
              d * dy +
              anchorPhase.y -
              elementWithCanvas.phaseY +
              SNAP_TIE_BIAS,
          ),
      );
      drawX = 0;
      drawY = 0;
    } else if (elementWithCanvas.phaseX || elementWithCanvas.phaseY) {
      // unsnapped, the bitmap goes where it belongs less its phase, which
      // is stretched with it: a device pixel at the zoom it was drawn at
      drawX -= elementWithCanvas.phaseX / elementWithCanvas.zoomValue;
      drawY -= elementWithCanvas.phaseY / elementWithCanvas.zoomValue;
    }

    const visible = visibleBitmapRect(
      context,
      elementWithCanvas.canvas,
      elementWithCanvas.scale,
      drawX,
      drawY,
    );
    if (visible) {
      context.drawImage(
        elementWithCanvas.canvas,
        visible.sx,
        visible.sy,
        visible.sw,
        visible.sh,
        drawX + visible.sx / elementWithCanvas.scale,
        drawY + visible.sy / elementWithCanvas.scale,
        visible.sw / elementWithCanvas.scale,
        visible.sh / elementWithCanvas.scale,
      );
    }

    context.setTransform(transform);

    if (
      import.meta.env.VITE_APP_DEBUG_ENABLE_TEXT_CONTAINER_BOUNDING_BOX ===
        "true" &&
      hasBoundTextElement(element)
    ) {
      const textElement = getBoundTextElement(
        element,
        allElementsMap,
      ) as ExcalidrawTextElementWithContainer;
      const coords = getContainerCoords(element);
      context.strokeStyle = "#c92a2a";
      context.lineWidth = 3;
      context.strokeRect(
        (coords.x + positionOffset.x + appState.scrollX) * devicePixelRatio,
        (coords.y + positionOffset.y + appState.scrollY) * devicePixelRatio,
        getBoundTextMaxWidth(element, textElement) * devicePixelRatio,
        getBoundTextMaxHeight(element, textElement) * devicePixelRatio,
      );
    }
  } finally {
    context.restore();
  }

  // Clear the nested element we appended to the DOM
};

export const renderSelectionElement = (
  element: NonDeletedExcalidrawElement,
  context: CanvasRenderingContext2D,
  appState: InteractiveCanvasAppState,
  selectionColor: InteractiveCanvasRenderConfig["selectionColor"],
) => {
  context.save();
  try {
    context.translate(
      element.x + appState.scrollX,
      element.y + appState.scrollY,
    );
    context.fillStyle = applyDarkModeFilter(
      "rgba(0, 0, 200, 0.04)",
      appState.theme === THEME.DARK,
    );

    // render from 0.5px offset  to get 1px wide line
    // https://stackoverflow.com/questions/7530593/html5-canvas-and-line-width/7531540#7531540
    // TODO can be be improved by offseting to the negative when user selects
    // from right to left
    const offset = 0.5 / appState.zoom.value;

    context.fillRect(offset, offset, element.width, element.height);
    context.lineWidth = 1 / appState.zoom.value;
    context.strokeStyle = selectionColor;
    context.strokeRect(offset, offset, element.width, element.height);
  } finally {
    context.restore();
  }
};

/** Above this zoom, text draws directly instead of from a cached bitmap. */
const DIRECT_TEXT_ZOOM = 1;

/**
 * Whether an element draws straight onto the canvas, as the exporter does,
 * unless it has a bitmap for exactly this zoom ({@link cacheSettledBitmaps}
 * builds those once the zoom settles). Upstream rebuilds the bitmaps as the
 * zoom changes, and they grow with it (one handwritten word is megabytes
 * zoomed in); zoomed out over a full board they are thousands of new
 * canvases.
 * Freedraw and text draw the same either way. Other shapes keep their
 * bitmaps unless the bitmap would be bigger than the screen: drawing one costs
 * more than it saves (up to tens of megabytes, built on the frame that needs
 * it), and past the canvas size limits it is capped and shown blurry. Images
 * always keep theirs: the crop editor's uncropped preview is drawn only from
 * the bitmap.
 */
const shouldDrawDirectly = (
  element: NonDeletedExcalidrawElement,
  elementsMap: ElementsMap,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
) => {
  if (
    element.type === "freedraw" ||
    (element.type === "text" && appState.zoom.value > DIRECT_TEXT_ZOOM)
  ) {
    return true;
  }
  if (element.type === "image") {
    return false;
  }
  const { width, height, scale } = cappedElementCanvasSize(
    element,
    elementsMap,
    appState.zoom,
  );
  return (
    scale < appState.zoom.value ||
    width * height >
      appState.width * appState.height * window.devicePixelRatio ** 2
  );
};

/**
 * The element's cached bitmap, if it was drawn for exactly this view at full
 * resolution; otherwise null.
 */
const settledElementCanvas = (
  element: NonDeletedExcalidrawElement,
  elementsMap: NonDeletedSceneElementsMap,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
  theme: Theme,
) => {
  const cached = elementWithCanvasCache.get(element);
  return cached &&
    cached.zoomValue === appState.zoom.value &&
    cached.scale === appState.zoom.value &&
    cached.theme === theme &&
    cached.containingFrameOpacity ===
      (getContainingFrame(element, elementsMap)?.opacity || 100)
    ? cached
    : null;
};

/** How long the zoom holds still before direct-drawn elements get bitmaps. */
const ZOOM_SETTLE_MS = 150;
/**
 * The most time one slice spends starting builds. Input that arrives during
 * a slice waits for it, so this stays well short of a long task even where
 * the browser offers a whole 50 ms idle period.
 */
const SETTLED_BUILD_SLICE_MS = 8;
/** How far past each edge of the view, as a fraction of the view, elements
 * get their bitmaps ahead of a pan. */
const BUILD_AHEAD_VIEW_FRACTION = 0.5;

let zoomHeld = { zoom: NaN, since: 0 };
let settledBuild: {
  canvas: HTMLCanvasElement;
  elements: readonly NonDeletedExcalidrawElement[];
  next: number;
  elementsMap: NonDeletedSceneElementsMap;
  renderConfig: StaticCanvasRenderConfig;
  appState: StaticCanvasAppState;
  /** what the frame drew directly for want of time to build bitmaps */
  deferred: ReadonlySet<NonDeletedExcalidrawElement>;
  /** the scan for elements near the view, which a re-armed build carries on
   * while the elements it scans are the same */
  ahead: {
    candidates: RenderableElementsMap;
    cursor: IterableIterator<NonDeletedExcalidrawElement>;
    unchecked: number;
  };
} | null = null;
let cancelScheduledBuild: (() => void) | null = null;
let settledBitmapCount = 0;

/** How many settled bitmaps have been built, for a canvas that holds still
 * across frames to repaint once they land. */
export const getSettledBitmapCount = () => settledBitmapCount;

const scheduleSettledBuild = (delay: number) => {
  if (delay > 0) {
    const timer = setTimeout(() => scheduleSettledBuild(0), delay);
    cancelScheduledBuild = () => clearTimeout(timer);
  } else if (typeof requestIdleCallback === "function") {
    const idle = requestIdleCallback((deadline) => {
      const until = performance.now() + SETTLED_BUILD_SLICE_MS;
      runSettledBuild(
        () => deadline.timeRemaining() > 1 && performance.now() < until,
      );
    });
    cancelScheduledBuild = () => cancelIdleCallback(idle);
  } else {
    const timer = setTimeout(() => {
      const until = performance.now() + SETTLED_BUILD_SLICE_MS;
      runSettledBuild(() => performance.now() < until);
    });
    cancelScheduledBuild = () => clearTimeout(timer);
  }
};

const runSettledBuild = (hasTime: () => boolean) => {
  try {
    buildSettledBitmaps(hasTime);
  } catch (error) {
    // browsers refuse canvases past their memory cap, and the build throws;
    // the next frame starts another
    settledBuild = null;
    cancelScheduledBuild = null;
    console.error(error);
  }
};

const buildSettledBitmaps = (hasTime: () => boolean) => {
  const build = settledBuild;
  if (!build) {
    cancelScheduledBuild = null;
    return;
  }
  const wait = zoomHeld.since + ZOOM_SETTLE_MS - performance.now();
  if (wait > 0) {
    scheduleSettledBuild(wait);
    return;
  }
  const { elements, elementsMap, renderConfig, appState, ahead } = build;
  const screenArea =
    appState.width * appState.height * window.devicePixelRatio ** 2;
  /** builds what a frame drawing the element at this zoom would, and says
   * whether that was a new bitmap */
  const buildForView = (element: NonDeletedExcalidrawElement) => {
    if (
      element.id === appState.newElement?.id ||
      element.type === "selection" ||
      isFrameLikeElement(element) ||
      settledElementCanvas(element, elementsMap, appState, renderConfig.theme)
    ) {
      return false;
    }
    const { width, height, scale } = cappedElementCanvasSize(
      element,
      elementsMap,
      appState.zoom,
    );
    // a bitmap larger than the screen costs more memory than it saves time
    if (scale === appState.zoom.value && width * height <= screenArea) {
      generateElementWithCanvas(element, elementsMap, renderConfig, appState);
      return true;
    }
    ShapeCache.generateElementShape(element, renderConfig);
    return false;
  };

  while (build.next < elements.length && hasTime()) {
    const element = elements[build.next++];
    if (
      (shouldDrawDirectly(element, elementsMap, appState) ||
        build.deferred.has(element)) &&
      buildForView(element)
    ) {
      settledBitmapCount++;
    }
  }

  // Where idle callbacks are missing, the slices are not idle time, so only
  // the view's own elements get built.
  const buildsAhead = typeof requestIdleCallback === "function";
  const margin = {
    x: appState.width * BUILD_AHEAD_VIEW_FRACTION,
    y: appState.height * BUILD_AHEAD_VIEW_FRACTION,
  };
  const nearView = {
    zoom: appState.zoom,
    offsetLeft: appState.offsetLeft,
    offsetTop: appState.offsetTop,
    scrollX: appState.scrollX + margin.x / appState.zoom.value,
    scrollY: appState.scrollY + margin.y / appState.zoom.value,
  };
  while (
    buildsAhead &&
    build.next >= elements.length &&
    ahead.unchecked > 0 &&
    hasTime()
  ) {
    const scanned = ahead.cursor.next();
    if (scanned.done) {
      ahead.cursor = ahead.candidates.values();
      continue;
    }
    ahead.unchecked--;
    if (
      isElementInViewport(
        scanned.value,
        appState.width + 2 * margin.x,
        appState.height + 2 * margin.y,
        nearView,
        elementsMap,
      )
    ) {
      buildForView(scanned.value);
    }
  }

  if (build.next < elements.length || (buildsAhead && ahead.unchecked > 0)) {
    scheduleSettledBuild(0);
  } else {
    settledBuild = null;
    cancelScheduledBuild = null;
  }
};

/**
 * Drops the pending build if this canvas scheduled it, so nothing runs once
 * its editor unmounts. The build is shared by every editor on the page and
 * holds only the canvas that rendered last, so another editor's build stays.
 */
export const cancelSettledBitmaps = (canvas: HTMLCanvasElement) => {
  if (settledBuild?.canvas !== canvas) {
    return;
  }
  settledBuild = null;
  cancelScheduledBuild?.();
  cancelScheduledBuild = null;
};

/**
 * Freedraw, and text above 1x, draw directly while the zoom changes. Once it
 * has settled (no zoom gesture or animation running) and held still for
 * {@link ZOOM_SETTLE_MS}, the last frame's visible ones get bitmaps at that
 * zoom in idle time, and later frames at that zoom (pans) draw them from
 * those. Then, where the browser has idle callbacks, the elements of
 * `candidates` within {@link BUILD_AHEAD_VIEW_FRACTION} of the view get what
 * a frame would build when they enter it. Each frame replaces the build, so
 * it always works from the latest view. Call once per static frame.
 */
export const cacheSettledBitmaps = (
  canvas: HTMLCanvasElement,
  elements: readonly NonDeletedExcalidrawElement[],
  candidates: RenderableElementsMap,
  elementsMap: NonDeletedSceneElementsMap,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState,
) => {
  if (renderConfig.isExporting || appState.shouldCacheIgnoreZoom) {
    zoomHeld = { zoom: NaN, since: 0 };
    settledBuild = null;
    return;
  }
  if (zoomHeld.zoom !== appState.zoom.value) {
    zoomHeld = { zoom: appState.zoom.value, since: performance.now() };
  }
  settledBuild = {
    canvas,
    elements,
    next: 0,
    elementsMap,
    renderConfig,
    appState,
    deferred: bitmapBudget?.deferred ?? NOTHING_DEFERRED,
    ahead: {
      candidates,
      cursor:
        settledBuild?.ahead.candidates === candidates
          ? settledBuild.ahead.cursor
          : candidates.values(),
      unchecked: candidates.size,
    },
  };
  if (!cancelScheduledBuild) {
    scheduleSettledBuild(ZOOM_SETTLE_MS);
  }
};

export const renderElement = (
  element: NonDeletedExcalidrawElement,
  elementsMap: RenderableElementsMap,
  allElementsMap: NonDeletedSceneElementsMap,
  rc: RoughCanvas,
  context: CanvasRenderingContext2D,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
  renderState = resolveElementRenderState(
    element,
    elementsMap,
    renderConfig,
    allElementsMap,
  ),
) => {
  const reduceAlphaForSelection =
    appState.openDialog?.name === "elementLinkSelector" &&
    !appState.selectedElementIds[element.id] &&
    !appState.hoveredElementIds[element.id];

  const drawsDirectly =
    renderConfig.isExporting ||
    (shouldDrawDirectly(element, allElementsMap, appState) &&
      !settledElementCanvas(
        element,
        allElementsMap,
        appState,
        renderConfig.theme,
      )) ||
    defersBitmap(element, allElementsMap, renderConfig, appState);

  context.save();
  context.globalAlpha =
    renderState.opacity *
    (reduceAlphaForSelection ? DEFAULT_REDUCED_GLOBAL_ALPHA : 1);
  // Cached bitmaps apply the offset before pixel snapping. Moving it into
  // the canvas transform first loses precision at half-device-pixel ties.
  if (
    (drawsDirectly || isFrameLikeElement(element)) &&
    (renderState.offset.x || renderState.offset.y)
  ) {
    context.translate(renderState.offset.x, renderState.offset.y);
  }
  try {
    drawElement(
      element,
      elementsMap,
      allElementsMap,
      rc,
      context,
      renderConfig,
      appState,
      renderState,
      drawsDirectly,
    );
  } finally {
    context.restore();
  }
};

const drawElement = (
  element: NonDeletedExcalidrawElement,
  elementsMap: RenderableElementsMap,
  allElementsMap: NonDeletedSceneElementsMap,
  rc: RoughCanvas,
  context: CanvasRenderingContext2D,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState | InteractiveCanvasAppState,
  renderState: ElementRenderState,
  drawsDirectly: boolean,
) => {
  switch (element.type) {
    case "magicframe":
    case "frame": {
      if (appState.frameRendering.enabled && appState.frameRendering.outline) {
        context.save();
        try {
          context.translate(
            element.x + appState.scrollX,
            element.y + appState.scrollY,
          );
          context.fillStyle = "rgba(0, 0, 200, 0.04)";

          context.lineWidth =
            (renderConfig.canvasTheme?.frameWidth ?? FRAME_STYLE.outlineWidth) /
            appState.zoom.value;
          context.strokeStyle =
            renderConfig.canvasTheme?.frameColor ??
            (renderConfig.theme === THEME.DARK
              ? FRAME_STYLE.outlineColorDarkTheme
              : FRAME_STYLE.outlineColor);

          // TODO change later to only affect AI frames
          if (isMagicFrameElement(element)) {
            context.strokeStyle =
              renderConfig.theme === THEME.LIGHT
                ? FRAME_STYLE.magicStrokeColor
                : FRAME_STYLE.magicStrokeColorDarkTheme;
          }

          const radius =
            renderConfig.canvasTheme?.frameRadius ?? FRAME_STYLE.radius;
          if (radius && context.roundRect) {
            context.beginPath();
            context.roundRect(
              0,
              0,
              element.width,
              element.height,
              radius / appState.zoom.value,
            );
            context.stroke();
            context.closePath();
          } else {
            context.strokeRect(0, 0, element.width, element.height);
          }
        } finally {
          context.restore();
        }
      }
      break;
    }
    case "freedraw": {
      if (drawsDirectly) {
        const [x1, y1, x2, y2] = getElementAbsoluteCoords(element, elementsMap);
        const cx = (x1 + x2) / 2 + appState.scrollX;
        const cy = (y1 + y2) / 2 + appState.scrollY;
        const shiftX = (x2 - x1) / 2 - (element.x - x1);
        const shiftY = (y2 - y1) / 2 - (element.y - y1);
        context.save();
        try {
          context.translate(cx, cy);
          context.rotate(element.angle);
          context.translate(-shiftX, -shiftY);
          drawElementOnCanvas(
            element,
            rc,
            context,
            renderConfig,
            allElementsMap,
          );
        } finally {
          context.restore();
        }
      } else {
        const elementWithCanvas = generateElementWithCanvas(
          element,
          allElementsMap,
          renderConfig,
          appState,
        );
        if (!elementWithCanvas) {
          return;
        }

        drawElementFromCanvas(
          elementWithCanvas,
          context,
          renderConfig,
          appState,
          allElementsMap,
          renderState.offset,
        );
      }

      break;
    }
    case "rectangle":
    case "stickynote":
    case "diamond":
    case "ellipse":
    case "line":
    case "arrow":
    case "image":
    case "text":
    case "iframe":
    case "embeddable": {
      if (drawsDirectly) {
        const [x1, y1, x2, y2] = getElementAbsoluteCoords(element, elementsMap);
        const centerX = (x1 + x2) / 2;
        const centerY = (y1 + y2) / 2;
        const cx = centerX + appState.scrollX;
        const cy = centerY + appState.scrollY;
        let shiftX = (x2 - x1) / 2 - (element.x - x1);
        let shiftY = (y2 - y1) / 2 - (element.y - y1);
        if (isTextElement(element)) {
          const container = getContainerElement(element, elementsMap);
          if (isArrowElement(container)) {
            const boundTextCoords =
              LinearElementEditor.getBoundTextElementPosition(
                container,
                element as ExcalidrawTextElementWithContainer,
                elementsMap,
              );
            shiftX = (x2 - x1) / 2 - (boundTextCoords.x - x1);
            shiftY = (y2 - y1) / 2 - (boundTextCoords.y - y1);
          }
        }
        context.save();
        try {
          context.translate(cx, cy);

          const boundTextElement = getBoundTextElement(element, allElementsMap);

          if (isArrowElement(element) && boundTextElement) {
            // Draw arrow directly as vector (no temp-canvas bitmap blit which
            // introduces resampling blur). The label "hole" is cut by clipping
            // the arrow's own strokes out of the label rect (even-odd clip)
            // so that elements rendered beneath the arrow keep showing through
            // the gap.
            shiftX = element.width / 2 - (element.x - x1);
            shiftY = element.height / 2 - (element.y - y1);

            const [, , , , boundTextCx, boundTextCy] = getElementAbsoluteCoords(
              boundTextElement,
              allElementsMap,
            );
            const holeX =
              boundTextCx -
              centerX -
              boundTextElement.width / 2 -
              getBoundTextPadding(element);
            const holeY =
              boundTextCy -
              centerY -
              boundTextElement.height / 2 -
              getBoundTextPadding(element);
            const holeWidth =
              boundTextElement.width + getBoundTextPadding(element) * 2;
            const holeHeight =
              boundTextElement.height + getBoundTextPadding(element) * 2;

            // generously covers the arrow's painted extent at any rotation
            // (the hole rect stays axis-aligned in scene space)
            const outerHalf =
              Math.max(distance(x1, x2), distance(y1, y2)) +
              getCanvasPadding(element) * 10;

            context.save();
            try {
              context.beginPath();
              context.rect(
                -outerHalf,
                -outerHalf,
                outerHalf * 2,
                outerHalf * 2,
              );
              context.rect(holeX, holeY, holeWidth, holeHeight);
              context.clip("evenodd");
              context.rotate(element.angle);
              context.translate(-shiftX, -shiftY);
              drawElementOnCanvas(
                element,
                rc,
                context,
                renderConfig,
                allElementsMap,
              );
            } finally {
              context.restore();
            }
          } else {
            context.rotate(element.angle);

            if (element.type === "image") {
              // note: scale must be applied *after* rotating
              context.scale(element.scale[0], element.scale[1]);
            }

            context.translate(-shiftX, -shiftY);
            drawElementOnCanvas(
              element,
              rc,
              context,
              renderConfig,
              allElementsMap,
            );
          }
        } finally {
          context.restore();
        }
        // not exporting → optimized rendering (cache & render from element
        // canvases)
      } else {
        const elementWithCanvas = generateElementWithCanvas(
          element,
          allElementsMap,
          renderConfig,
          appState,
        );

        if (!elementWithCanvas) {
          return;
        }

        const currentImageSmoothingStatus = context.imageSmoothingEnabled;

        // see `canSnapElement` for why not during zoom gestures or at
        // other angles
        if (canSnapElement(element, appState)) {
          // Disabling smoothing makes output much sharper, especially for
          // text. Unless for non-right angles, where the aliasing is really
          // terrible on Chromium.
          //
          // Note that `context.imageSmoothingQuality="high"` has almost
          // zero effect.
          //
          context.imageSmoothingEnabled = false;
        }

        if (
          element.id === appState.croppingElementId &&
          isImageElement(elementWithCanvas.element) &&
          elementWithCanvas.element.crop !== null
        ) {
          context.save();
          try {
            context.globalAlpha = 0.1;

            const uncroppedElementCanvas = generateElementCanvas(
              getUncroppedImageElement(
                elementWithCanvas.element,
                elementsMap,
              ) as NonDeleted<ExcalidrawImageElement>,
              allElementsMap,
              appState.zoom,
              renderConfig,
              appState,
            );

            if (uncroppedElementCanvas) {
              drawElementFromCanvas(
                uncroppedElementCanvas,
                context,
                renderConfig,
                appState,
                allElementsMap,
                // The crop editor's uncropped preview stays at document coordinates.
                ZERO_RENDER_OFFSET,
              );
            }
          } finally {
            context.restore();
          }
        }

        drawElementFromCanvas(
          elementWithCanvas,
          context,
          renderConfig,
          appState,
          allElementsMap,
          renderState.offset,
        );

        // reset
        context.imageSmoothingEnabled = currentImageSmoothingStatus;
      }
      break;
    }
    default: {
      // @ts-ignore
      throw new Error(`Unimplemented type ${element.type}`);
    }
  }
};

export function getFreedrawOutlineAsSegments(
  element: ExcalidrawFreeDrawElement,
  points: [number, number][],
  elementsMap: ElementsMap,
) {
  const bounds = getElementBounds(
    {
      ...element,
      angle: 0 as Radians,
    },
    elementsMap,
  );
  const center = pointFrom<GlobalPoint>(
    (bounds[0] + bounds[2]) / 2,
    (bounds[1] + bounds[3]) / 2,
  );

  invariant(points.length >= 2, "Freepath outline must have at least 2 points");

  return points.slice(2).reduce(
    (acc, curr) => {
      acc.push(
        lineSegment<GlobalPoint>(
          acc[acc.length - 1][1],
          pointRotateRads(
            pointFrom<GlobalPoint>(curr[0] + element.x, curr[1] + element.y),
            center,
            element.angle,
          ),
        ),
      );
      return acc;
    },
    [
      lineSegment<GlobalPoint>(
        pointRotateRads(
          pointFrom<GlobalPoint>(
            points[0][0] + element.x,
            points[0][1] + element.y,
          ),
          center,
          element.angle,
        ),
        pointRotateRads(
          pointFrom<GlobalPoint>(
            points[1][0] + element.x,
            points[1][1] + element.y,
          ),
          center,
          element.angle,
        ),
      ),
    ],
  );
}
