import {
  applyDarkModeFilter,
  COLOR_WHITE,
  FRAME_STYLE,
  isTransparent,
  THEME,
  throttleRAF,
} from "@excalidraw/common";
import {
  elementWithCanvasCache,
  getElementBounds,
  hasStrokeWidth,
  IMAGE_PLACEHOLDER_COLOR,
} from "@excalidraw/element";
import { isElementLink } from "@excalidraw/element";
import { createPlaceholderEmbeddableLabel } from "@excalidraw/element";
import { getBoundTextElement } from "@excalidraw/element";
import {
  isEmbeddableElement,
  isFrameLikeElement,
  isIframeLikeElement,
  isImageElement,
  isLinearElement,
  isTextElement,
} from "@excalidraw/element";
import {
  elementOverlapsWithFrame,
  getTargetFrame,
  isFrameClippable,
  shouldApplyFrameClip,
} from "@excalidraw/element";

import {
  getRenderElementWithPositionOverride,
  resolveElementRenderState,
  renderElement,
  withSavedContext,
} from "@excalidraw/element";

import { getRenderEnvironment } from "@excalidraw/element/renderEnvironment";

import { getElementAbsoluteCoords } from "@excalidraw/element";

import type { RenderEnvironment } from "@excalidraw/element/renderEnvironment";

import type { Bounds } from "@excalidraw/common";

import type { ElementRenderState } from "@excalidraw/element";

import type {
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawFrameLikeElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import {
  getExternalLinkImg,
  getElementLinkImg,
  getLinkHandleFromCoords,
} from "../components/hyperlink/helpers";
import { frameTime, withShownElements } from "../remoteTransforms";
import { addElementRenderOffsets } from "../renderOverrides";

import {
  bootstrapCanvas,
  getNormalizedCanvasDimensions,
  snapScrollToDevicePixels,
} from "./helpers";
import { getTextStubPattern, TEXT_STUB_TEXEL_SIZE } from "./textStub";

import type {
  StaticCanvasRenderConfig,
  StaticSceneRenderConfig,
} from "../scene/types";
import type { StaticCanvasAppState, Zoom } from "../types";

/**
 * A render failure is per-element on purpose, on export too: one bad element
 * must not blank the canvas or fail the export, the rest of the scene
 * survives it.
 */
const logElementRenderError = (
  error: unknown,
  element: NonDeletedExcalidrawElement,
) => {
  console.error(
    error,
    element.id,
    element.x,
    element.y,
    element.width,
    element.height,
  );
};

const GridLineColor = {
  [THEME.LIGHT]: {
    bold: "#dddddd",
    regular: "#e5e5e5",
  },
  [THEME.DARK]: {
    bold: applyDarkModeFilter("#dddddd"),
    regular: applyDarkModeFilter("#e5e5e5"),
  },
} as const;

const strokeGrid = (
  context: CanvasRenderingContext2D,
  /** grid cell pixel size */
  gridSize: number,
  /** setting to 1 will disble bold lines */
  gridStep: number,
  scrollX: number,
  scrollY: number,
  zoom: Zoom,
  theme: StaticCanvasRenderConfig["theme"],
  width: number,
  height: number,
  scale: number,
) => {
  const offsetX = (scrollX % gridSize) - gridSize;
  const offsetY = (scrollY % gridSize) - gridSize;

  const actualGridSize = gridSize * zoom.value;

  const spaceWidth = 1 / zoom.value;

  // scene units → device pixels
  const devicePixels = zoom.value * scale;

  // A line at least a device pixel wide is drawn a whole number of device
  // pixels wide and centered to cover them exactly — on the half pixel when
  // the count is odd. Straddling a pixel boundary renders it as two lighter
  // pixels, which is how the grid looked at every zoom but 100%. Thinner
  // lines (zoomed far out) keep their sub-pixel width: their lightness is
  // the point.
  const snap = (position: number, maxWidthInCssPixels: number) => {
    // a line is `min(1 / zoom, max)` scene units wide; computed straight in
    // device pixels, so `(1 / zoom) × zoom` never lands just under 1
    const widthInDevicePixels = Math.min(
      scale,
      maxWidthInCssPixels * devicePixels,
    );
    if (widthInDevicePixels < 1) {
      return { position, lineWidth: widthInDevicePixels / devicePixels };
    }
    const wholeWidth = Math.round(widthInDevicePixels);
    const center = wholeWidth % 2 ? 0.5 : 0;
    return {
      position:
        (Math.round(position * devicePixels - center) + center) / devicePixels,
      lineWidth: wholeWidth / devicePixels,
    };
  };

  context.save();

  // vertical lines
  for (let x = offsetX; x < offsetX + width + gridSize * 2; x += gridSize) {
    const isBold =
      gridStep > 1 && Math.round(x - scrollX) % (gridStep * gridSize) === 0;
    // don't render regular lines when zoomed out and they're barely visible
    if (!isBold && actualGridSize < 10) {
      continue;
    }

    const { position, lineWidth } = snap(x, isBold ? 4 : 1);
    context.lineWidth = lineWidth;
    const lineDash = [lineWidth * 3, spaceWidth + (lineWidth + spaceWidth)];

    context.beginPath();
    context.setLineDash(isBold ? [] : lineDash);
    context.strokeStyle = isBold
      ? GridLineColor[theme].bold
      : GridLineColor[theme].regular;
    context.moveTo(position, offsetY - gridSize);
    context.lineTo(position, Math.ceil(offsetY + height + gridSize * 2));
    context.stroke();
  }

  for (let y = offsetY; y < offsetY + height + gridSize * 2; y += gridSize) {
    const isBold =
      gridStep > 1 && Math.round(y - scrollY) % (gridStep * gridSize) === 0;
    if (!isBold && actualGridSize < 10) {
      continue;
    }

    const { position, lineWidth } = snap(y, isBold ? 4 : 1);
    context.lineWidth = lineWidth;
    const lineDash = [lineWidth * 3, spaceWidth + (lineWidth + spaceWidth)];

    context.beginPath();
    context.setLineDash(isBold ? [] : lineDash);
    context.strokeStyle = isBold
      ? GridLineColor[theme].bold
      : GridLineColor[theme].regular;
    context.moveTo(offsetX - gridSize, position);
    context.lineTo(Math.ceil(offsetX + width + gridSize * 2), position);
    context.stroke();
  }
  context.restore();
};

export const frameClip = (
  frame: ExcalidrawFrameLikeElement,
  context: CanvasRenderingContext2D,
  renderConfig: StaticCanvasRenderConfig,
  appState: StaticCanvasAppState,
) => {
  const x = frame.x + appState.scrollX;
  const y = frame.y + appState.scrollY;
  context.beginPath();
  if (context.roundRect) {
    context.roundRect(
      x,
      y,
      frame.width,
      frame.height,
      FRAME_STYLE.radius / appState.zoom.value,
    );
  } else {
    context.rect(x, y, frame.width, frame.height);
  }
  context.clip();
};

/** Whether two frame clips cut out the same area. */
const isSameFrameClip = (
  a: ExcalidrawFrameLikeElement,
  b: ExcalidrawFrameLikeElement,
) =>
  a === b ||
  (a.id === b.id &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height);

/**
 * Level of detail on the on-screen canvas. The sizes are rendered CSS pixels
 * (scene size × zoom), so they look the same on every display. An element at
 * most `LOD_STUB_MAX_SIZE` thin on either side is drawn as a rectangle of its
 * color, a stub, at its true size: at that size its bitmap shows little more
 * than the rectangle, yet blitting it costs as much as any other, and every
 * zoom change regenerates it. One under `LOD_MIN_VISIBLE_SIZE` on both sides
 * isn't drawn at all. A stub thinner than that still is: it antialiases into
 * a faint line, as the bitmap would.
 */
const LOD_STUB_MAX_SIZE = 2;
const LOD_MIN_VISIBLE_SIZE = 0.5;

/**
 * During a zoom gesture, an element without a bitmap yet is a stub up to this
 * size, and its bitmap is generated once the gesture ends. Zooming in made
 * thousands of small text lines cross `LOD_STUB_MAX_SIZE` mid-gesture, each
 * rasterized at a zoom about to change. Large elements never drawn before
 * are few, and as stubs they'd show as solid slabs, so they're drawn in full.
 */
const LOD_GESTURE_STUB_MAX_SIZE = 8;

/**
 * The scene bounds of the rectangle an element is drawn as at this zoom,
 * `"hidden"` when it's too small to draw at all, or `null` when it's drawn in
 * full, when it's thicker than `stubMaxSize`.
 *
 * Frames are always drawn in full: their outline doesn't scale with the zoom.
 * Lines and arrows are drawn in full, or hidden: a rectangle would lose their
 * arrowheads, dashes and shape.
 */
const getElementStub = (
  element: NonDeletedExcalidrawElement,
  elementsMap: ElementsMap,
  zoom: number,
  stubMaxSize: number,
): Bounds | "hidden" | null => {
  if (isFrameLikeElement(element)) {
    return null;
  }
  const [x1, y1, x2, y2] = getElementBounds(element, elementsMap);
  // A straight line's bounds have no thickness: its stroke gives it one.
  const halfStroke = hasStrokeWidth(element.type) ? element.strokeWidth / 2 : 0;
  const width = (x2 - x1 + halfStroke * 2) * zoom;
  const height = (y2 - y1 + halfStroke * 2) * zoom;
  if (width < LOD_MIN_VISIBLE_SIZE && height < LOD_MIN_VISIBLE_SIZE) {
    return "hidden";
  }
  if (isLinearElement(element) || Math.min(width, height) > stubMaxSize) {
    return null;
  }
  return [x1 - halfStroke, y1 - halfStroke, x2 + halfStroke, y2 + halfStroke];
};

// `isTransparent` parses the color, and it's asked for every stub on every
// frame: cached per color string, like the dark mode colors.
const transparentColors = new Map<string, boolean>();
const isTransparentColor = (color: string) => {
  let transparent = transparentColors.get(color);
  if (transparent === undefined) {
    transparent = isTransparent(color);
    transparentColors.set(color, transparent);
  }
  return transparent;
};

/**
 * A stub takes the color that covers most of the element: its background
 * (whatever its fill style), else its stroke (a text's color). An image's is
 * the gray of an image that isn't loaded. `null` when the element paints
 * nothing of its own.
 */
const getElementStubColor = (
  element: NonDeletedExcalidrawElement,
  theme: StaticCanvasRenderConfig["theme"],
) => {
  if (isImageElement(element)) {
    return IMAGE_PLACEHOLDER_COLOR[theme];
  }
  const color = !isTransparentColor(element.backgroundColor)
    ? element.backgroundColor
    : !isTransparentColor(element.strokeColor)
    ? element.strokeColor
    : null;
  return color && applyDarkModeFilter(color, theme === THEME.DARK);
};

/**
 * Whether a stub is drawn as its outline: a shape without a fill is a box of
 * lines, which a filled rectangle shows as a solid block. Only for stubs
 * thicker than `LOD_STUB_MAX_SIZE`, a zoom gesture's: any thinner, the
 * outline's sides merge into a fill anyway.
 */
const isOutlineStub = (
  element: NonDeletedExcalidrawElement,
  [x1, y1, x2, y2]: Bounds,
  zoom: number,
) =>
  (element.type === "rectangle" ||
    element.type === "diamond" ||
    element.type === "ellipse") &&
  isTransparentColor(element.backgroundColor) &&
  Math.min(x2 - x1, y2 - y1) * zoom > LOD_STUB_MAX_SIZE;

type LinkIconCanvasCacheType = "regularLink" | "elementLink";

const linkIconCanvasCache = new WeakMap<
  RenderEnvironment,
  Map<string, HTMLCanvasElement>
>();
const LINK_ICON_CACHE_MAX_ENTRIES = 8;

const getLinkIconCacheKey = (
  type: LinkIconCanvasCacheType,
  canvasWidth: number,
  canvasHeight: number,
  backgroundColor: string,
) => `${type}:${canvasWidth}x${canvasHeight}:${backgroundColor}`;

const renderLinkIcon = (
  element: NonDeletedExcalidrawElement,
  context: CanvasRenderingContext2D,
  appState: StaticCanvasAppState,
  elementsMap: ElementsMap,
  renderState: ElementRenderState,
  /** backing-store scale, see StaticCanvasRenderConfig["scale"] */
  scale: number,
  renderEnvironment: RenderEnvironment,
) => {
  if (element.link && !appState.selectedElementIds[element.id]) {
    const [x1, y1, x2, y2] = getElementAbsoluteCoords(element, elementsMap);
    const [x, y, width, height] = getLinkHandleFromCoords(
      [
        x1 + renderState.offset.x,
        y1 + renderState.offset.y,
        x2 + renderState.offset.x,
        y2 + renderState.offset.y,
      ],
      element.angle,
      appState,
    );
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    context.save();
    context.translate(appState.scrollX + centerX, appState.scrollY + centerY);
    context.rotate(element.angle);

    const canvasKey: LinkIconCanvasCacheType = isElementLink(element.link)
      ? "elementLink"
      : "regularLink";

    const linkImg =
      canvasKey === "elementLink"
        ? getElementLinkImg(renderEnvironment)
        : getExternalLinkImg(renderEnvironment);

    if (linkImg.status !== "decoded") {
      context.restore();
      return;
    }

    const canvasWidth = Math.max(
      1,
      Math.floor(width * scale * appState.zoom.value),
    );
    const canvasHeight = Math.max(
      1,
      Math.floor(height * scale * appState.zoom.value),
    );
    const backgroundColor = appState.viewBackgroundColor || COLOR_WHITE;
    const cacheKey = getLinkIconCacheKey(
      canvasKey,
      canvasWidth,
      canvasHeight,
      backgroundColor,
    );

    let cache = linkIconCanvasCache.get(renderEnvironment);
    if (!cache) {
      cache = new Map();
      linkIconCanvasCache.set(renderEnvironment, cache);
    }

    let linkCanvas = cache.get(cacheKey);

    if (linkCanvas) {
      cache.delete(cacheKey);
      cache.set(cacheKey, linkCanvas);
    } else {
      linkCanvas = renderEnvironment.createCanvas();
      linkCanvas.width = canvasWidth;
      linkCanvas.height = canvasHeight;
      cache.set(cacheKey, linkCanvas);
      if (cache.size > LINK_ICON_CACHE_MAX_ENTRIES) {
        const lruKey = cache.keys().next().value;
        if (lruKey !== undefined) {
          cache.delete(lruKey);
        }
      }

      const linkCanvasCacheContext = linkCanvas.getContext("2d")!;
      linkCanvasCacheContext.scale(
        scale * appState.zoom.value,
        scale * appState.zoom.value,
      );

      // Seed a sane default so a corrupted color (silently rejected by the
      // canvas) falls back to white instead of a stale fillStyle.
      linkCanvasCacheContext.fillStyle = COLOR_WHITE;
      linkCanvasCacheContext.fillStyle = backgroundColor;

      linkCanvasCacheContext.fillRect(0, 0, width, height);

      linkCanvasCacheContext.drawImage(linkImg.img, 0, 0, width, height);

      linkCanvasCacheContext.restore();
    }
    context.globalAlpha = renderState.opacity;
    context.drawImage(linkCanvas, x - centerX, y - centerY, width, height);
    context.restore();
  }
};
const _renderStaticScene = ({
  canvas,
  rc,
  elementsMap: givenElementsMap,
  allElementsMap: givenAllElementsMap,
  visibleElements: givenVisibleElements,
  renderer,
  scale,
  appState: unsnappedAppState,
  renderConfig: givenRenderConfig,
}: StaticSceneRenderConfig) => {
  if (canvas === null) {
    return;
  }

  // What glides is drawn as it is shown in this frame. Asked for here and not
  // by the caller: a throttled draw runs a frame after it was asked for. And
  // for the elements drawn here, which can be from before the newest step.
  const glides = givenRenderConfig.remoteTransforms?.show(
    frameTime(canvas.ownerDocument),
    givenElementsMap,
  );
  const renderConfig = glides?.offsets.size
    ? {
        ...givenRenderConfig,
        elementRenderOverrides: addElementRenderOffsets(
          givenRenderConfig.elementRenderOverrides,
          glides.offsets,
        ),
      }
    : givenRenderConfig;
  // an element on its way to another size or shape is drawn as another one,
  // and is that one to everything drawn with it: its label, what it clips
  const reshaped = glides?.elements.size ? glides.elements : null;
  const elementsMap = reshaped
    ? withShownElements(givenElementsMap, reshaped)
    : givenElementsMap;
  const allElementsMap = reshaped
    ? withShownElements(givenAllElementsMap, reshaped)
    : givenAllElementsMap;
  // The destination may be off screen while the element is still in view.
  // Recheck only the gliding elements, in their current shape and position,
  // keeping scene order and the host's own render offsets.
  let visibleElements = givenVisibleElements;
  if (renderer && glides && (glides.offsets.size || reshaped)) {
    const offsets = new Map<string, { x: number; y: number }>();
    for (const changed of [glides.offsets, glides.elements]) {
      for (const id of changed.keys()) {
        offsets.set(
          id,
          renderConfig.elementRenderOverrides?.get(id)?.offset ?? {
            x: 0,
            y: 0,
          },
        );
      }
    }
    visibleElements = renderer.getVisibleElementsWithRenderOffsets(
      givenVisibleElements,
      givenElementsMap,
      unsnappedAppState,
      offsets,
      elementsMap,
    );
  }
  if (reshaped) {
    visibleElements = visibleElements.map(
      (element) =>
        (reshaped.get(element.id) as typeof element | undefined) ?? element,
    );
  }

  const { renderGrid = true, isExporting } = renderConfig;
  // export draws vectors, not cached bitmaps — nothing to keep on the grid
  const appState = isExporting
    ? unsnappedAppState
    : snapScrollToDevicePixels(unsnappedAppState, scale);

  const [normalizedWidth, normalizedHeight] = getNormalizedCanvasDimensions(
    canvas,
    scale,
  );

  const context = bootstrapCanvas({
    canvas,
    scale,
    normalizedWidth,
    normalizedHeight,
    theme: appState.theme,
    isExporting,
    viewBackgroundColor: appState.viewBackgroundColor,
  });

  // Apply zoom
  context.scale(appState.zoom.value, appState.zoom.value);

  // Grid
  if (renderGrid) {
    strokeGrid(
      context,
      appState.gridSize,
      appState.gridStep,
      appState.scrollX,
      appState.scrollY,
      appState.zoom,
      renderConfig.theme,
      normalizedWidth / appState.zoom.value,
      normalizedHeight / appState.zoom.value,
      scale,
    );
  }

  if (renderConfig.clipToFrame) {
    const frame = renderConfig.clipToFrame;
    context.beginPath();
    context.rect(
      frame.x + appState.scrollX,
      frame.y + appState.scrollY,
      frame.width,
      frame.height,
    );
    context.clip();
  }

  const groupsToBeAddedToFrame = new Set<string>();

  visibleElements.forEach((element) => {
    if (
      element.groupIds.length > 0 &&
      appState.frameToHighlight &&
      appState.selectedElementIds[element.id] &&
      (elementOverlapsWithFrame(
        element,
        appState.frameToHighlight,
        elementsMap,
      ) ||
        element.groupIds.find((groupId) => groupsToBeAddedToFrame.has(groupId)))
    ) {
      element.groupIds.forEach((groupId) =>
        groupsToBeAddedToFrame.add(groupId),
      );
    }
  });

  const inFrameGroupsMap = new Map<string, boolean>();

  const getRenderState = (element: ExcalidrawElement) =>
    resolveElementRenderState(
      element,
      elementsMap,
      renderConfig,
      allElementsMap,
    );

  /** The frame (at its rendered position) to clip the element to, if any. */
  const getElementFrameClip = (
    element: NonDeletedExcalidrawElement,
    renderState: ElementRenderState,
  ): ExcalidrawFrameLikeElement | null => {
    if (
      !(element.frameId || appState.frameToHighlight?.id) ||
      !appState.frameRendering.enabled ||
      !appState.frameRendering.clip ||
      !isFrameClippable(element, elementsMap)
    ) {
      return null;
    }
    const targetFrame = getTargetFrame(element, elementsMap, appState);
    if (!targetFrame) {
      return null;
    }
    const frameState = getRenderState(targetFrame);
    const frame = getRenderElementWithPositionOverride(
      targetFrame,
      frameState.offset,
    );
    const isTranslated = (state: ElementRenderState) =>
      state.offset.x !== 0 || state.offset.y !== 0;
    if (
      (element.frameId === frame.id &&
        (isTranslated(renderState) || isTranslated(frameState))) ||
      shouldApplyFrameClip(
        getRenderElementWithPositionOverride(element, renderState.offset),
        frame,
        appState,
        elementsMap,
        inFrameGroupsMap,
      )
    ) {
      return frame;
    }
    return null;
  };

  // A frame's children are next to each other in the z-order, so consecutive
  // elements clipped to the same frame share one clip: clipping, and
  // restoring the clip away, for each element costs more than drawing it.
  // Each element's own state is saved and restored by `renderElement`.
  let activeFrameClip: ExcalidrawFrameLikeElement | null = null;
  const setFrameClip = (frame: ExcalidrawFrameLikeElement | null) => {
    if (activeFrameClip && frame && isSameFrameClip(activeFrameClip, frame)) {
      return;
    }
    if (activeFrameClip) {
      context.restore();
      activeFrameClip = null;
    }
    if (frame) {
      context.save();
      activeFrameClip = frame;
      frameClip(frame, context, renderConfig, appState);
    }
  };

  /**
   * How the element is drawn at this zoom, see `getElementStub`. Exports are
   * always drawn in full, and so are embeddables and pending flowchart
   * nodes, which are painted by loops of their own below.
   *
   * During a zoom gesture, a small element without a bitmap yet is a stub,
   * see `LOD_GESTURE_STUB_MAX_SIZE`.
   */
  const getStub = (element: NonDeletedExcalidrawElement) =>
    isExporting
      ? null
      : getElementStub(
          element,
          allElementsMap,
          appState.zoom.value,
          appState.shouldCacheIgnoreZoom && !elementWithCanvasCache.has(element)
            ? LOD_GESTURE_STUB_MAX_SIZE
            : LOD_STUB_MAX_SIZE,
        );

  // A text's stub is textured, see `getTextStubPattern`. Its pattern is
  // anchored to the scene, so that it pans with it, and a texel is
  // `TEXT_STUB_TEXEL_SIZE` device pixels. The transform is set once per
  // pattern and frame: setting it for each element is slow.
  const textStubPatterns = new Set<CanvasPattern>();
  const getTextStubFill = (color: string) => {
    const fill = getTextStubPattern(
      getRenderEnvironment(renderConfig.renderEnvironment),
      color,
    );
    if (typeof fill !== "string" && !textStubPatterns.has(fill)) {
      textStubPatterns.add(fill);
      const texel = TEXT_STUB_TEXEL_SIZE / (appState.zoom.value * scale);
      fill.setTransform({
        a: texel,
        b: 0,
        c: 0,
        d: texel,
        e: appState.scrollX,
        f: appState.scrollY,
      });
    }
    return fill;
  };

  /**
   * Draws the element, or its stub where the element would be, at its
   * opacity. A stub never generates the element's bitmap.
   */
  const paintElement = (
    element: NonDeletedExcalidrawElement,
    renderState: ElementRenderState,
    stub: Bounds | "hidden" | null,
  ) => {
    if (stub === "hidden") {
      return;
    }
    if (!stub) {
      renderElement(
        element,
        elementsMap,
        allElementsMap,
        rc,
        context,
        renderConfig,
        appState,
        renderState,
      );
      return;
    }
    const color = getElementStubColor(element, renderConfig.theme);
    if (!color) {
      return;
    }
    // Only the alpha is put back, not the whole state: whatever fills or
    // strokes next sets its own style, and a save() and restore() for each
    // element is what this loop is cutting down on.
    const { globalAlpha } = context;
    const [x1, y1, x2, y2] = stub;
    const x = x1 + renderState.offset.x + appState.scrollX;
    const y = y1 + renderState.offset.y + appState.scrollY;
    context.globalAlpha = renderState.opacity;
    if (isOutlineStub(element, stub, appState.zoom.value)) {
      // the stub's bounds take in the stroke, which is centered on the outline
      const { strokeWidth } = element;
      context.strokeStyle = color;
      context.lineWidth = strokeWidth;
      context.strokeRect(
        x + strokeWidth / 2,
        y + strokeWidth / 2,
        x2 - x1 - strokeWidth,
        y2 - y1 - strokeWidth,
      );
    } else {
      context.fillStyle = isTextElement(element)
        ? getTextStubFill(color)
        : color;
      context.fillRect(x, y, x2 - x1, y2 - y1);
    }
    context.globalAlpha = globalAlpha;
  };

  // Paint visible elements
  visibleElements
    .filter((el) => !isIframeLikeElement(el))
    .forEach((element) => {
      try {
        if (
          isTextElement(element) &&
          element.containerId &&
          elementsMap.has(element.containerId)
        ) {
          // will be rendered with the container
          return;
        }

        const boundTextElement = getBoundTextElement(element, elementsMap);

        // A label is drawn at its own size, but in its container's clip.
        const stub = getStub(element);
        const boundTextStub = boundTextElement
          ? getStub(boundTextElement)
          : "hidden";
        if (stub === "hidden" && boundTextStub === "hidden") {
          return;
        }

        const renderState = getRenderState(element);
        setFrameClip(getElementFrameClip(element, renderState));
        paintElement(element, renderState, stub);

        if (boundTextElement) {
          paintElement(
            boundTextElement,
            getRenderState(boundTextElement),
            boundTextStub,
          );
        }

        if (
          element.link &&
          stub !== "hidden" &&
          !isExporting &&
          renderConfig.renderLinks !== false
        ) {
          // the link icon isn't clipped to the frame
          setFrameClip(null);
          renderLinkIcon(
            element,
            context,
            appState,
            elementsMap,
            renderState,
            scale,
            getRenderEnvironment(renderConfig.renderEnvironment),
          );
        }
      } catch (error: any) {
        logElementRenderError(error, element);
      }
    });
  setFrameClip(null);

  // render embeddables on top
  visibleElements
    .filter((el) => isIframeLikeElement(el))
    .forEach((element) => {
      try {
        const renderState = getRenderState(element);
        withSavedContext(context, () => {
          const frame = getElementFrameClip(element, renderState);
          if (frame) {
            frameClip(frame, context, renderConfig, appState);
          }
          renderElement(
            element,
            elementsMap,
            allElementsMap,
            rc,
            context,
            renderConfig,
            appState,
            renderState,
          );

          if (
            isIframeLikeElement(element) &&
            (isExporting ||
              (isEmbeddableElement(element) &&
                renderConfig.embedsValidationStatus.get(element.id) !==
                  true)) &&
            element.width &&
            element.height
          ) {
            const label = {
              ...createPlaceholderEmbeddableLabel(
                element,
                renderConfig.renderEnvironment,
              ),
              // Synthetic visual: resolve overrides and frame opacity through
              // its owner, without creating another animation target.
              id: element.id,
              frameId: element.frameId,
            };
            renderElement(
              label,
              elementsMap,
              allElementsMap,
              rc,
              context,
              renderConfig,
              appState,
            );
          }
          if (!isExporting && renderConfig.renderLinks !== false) {
            renderLinkIcon(
              element,
              context,
              appState,
              elementsMap,
              renderState,
              scale,
              getRenderEnvironment(renderConfig.renderEnvironment),
            );
          }
        });
      } catch (error: any) {
        logElementRenderError(error, element);
      }
    });

  // render pending nodes for flowcharts
  renderConfig.pendingFlowchartNodes?.forEach((element) => {
    try {
      renderElement(
        element,
        elementsMap,
        allElementsMap,
        rc,
        context,
        renderConfig,
        appState,
      );
    } catch (error) {
      logElementRenderError(error, element);
    }
  });
};

type StaticSceneThrottle = ReturnType<typeof throttleRAF>;

const staticSceneThrottles = new WeakMap<
  HTMLCanvasElement,
  { throttle: StaticSceneThrottle; ownerWindow: Window }
>();

const getStaticSceneThrottle = (canvas: HTMLCanvasElement) => {
  const ownerWindow = canvas.ownerDocument.defaultView ?? window;
  let entry = staticSceneThrottles.get(canvas);
  // the owner window is captured when the throttle is built, so a canvas
  // adopted into another document (moved rather than remounted) would keep
  // scheduling on the old window's rAF -- which never fires once that window
  // is closed. rebuild whenever the owner window no longer matches.
  if (entry && entry.ownerWindow !== ownerWindow) {
    entry.throttle.cancel();
    entry = undefined;
  }
  if (!entry) {
    entry = {
      throttle: throttleRAF((config: StaticSceneRenderConfig) => {
        _renderStaticScene(config);
      }, ownerWindow),
      ownerWindow,
    };
    staticSceneThrottles.set(canvas, entry);
  }
  return entry.throttle;
};

/**
 * Throttled to animation framerate, one throttle per canvas. A shared
 * throttle drops all but the last caller's pending frame when multiple
 * editors render in the same frame, and a module-realm scheduler would run
 * popout renders on the main window's rAF, which freezes while that window
 * is hidden.
 */
export const renderStaticSceneThrottled = (config: StaticSceneRenderConfig) => {
  getStaticSceneThrottle(config.canvas)(config);
};

/** Drops the canvas' pending frame; the throttle itself is dropped with the
 * canvas. */
export const cancelStaticSceneThrottle = (canvas: HTMLCanvasElement) => {
  staticSceneThrottles.get(canvas)?.throttle.cancel();
};

/**
 * Static scene is the non-ui canvas where we render elements.
 */
export const renderStaticScene = (
  renderConfig: StaticSceneRenderConfig,
  throttle?: boolean,
) => {
  if (throttle) {
    renderStaticSceneThrottled(renderConfig);
    return;
  }

  // An immediate draw supersedes any queued frame for the same canvas.
  cancelStaticSceneThrottle(renderConfig.canvas);
  _renderStaticScene(renderConfig);
};
