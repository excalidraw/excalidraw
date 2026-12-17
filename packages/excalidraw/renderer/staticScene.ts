import {
  applyDarkModeFilter,
  COLOR_WHITE,
  FRAME_STYLE,
  THEME,
  throttleRAF,
} from "@excalidraw/common";
import { isElementLink } from "@excalidraw/element";
import { createPlaceholderEmbeddableLabel } from "@excalidraw/element";
import { getBoundTextElement } from "@excalidraw/element";
import {
  isEmbeddableElement,
  isIframeLikeElement,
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
  ZoomBitmaps,
  isElementInViewport,
} from "@excalidraw/element";

import { getRenderEnvironment } from "@excalidraw/element/renderEnvironment";

import { getElementAbsoluteCoords } from "@excalidraw/element";

import type { RenderEnvironment } from "@excalidraw/element/renderEnvironment";

import type { ElementRenderState, ZoomBitmapFrame } from "@excalidraw/element";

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
const logElementRenderError = (error: unknown, element: ExcalidrawElement) => {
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
  context.translate(frame.x + appState.scrollX, frame.y + appState.scrollY);
  context.beginPath();
  if (context.roundRect) {
    context.roundRect(
      0,
      0,
      frame.width,
      frame.height,
      FRAME_STYLE.radius / appState.zoom.value,
    );
  } else {
    context.rect(0, 0, frame.width, frame.height);
  }
  context.clip();
  context.translate(
    -(frame.x + appState.scrollX),
    -(frame.y + appState.scrollY),
  );
};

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

// Leave time for input and compositing. A slow paint may leave no time at
// all for speculative work. Check between elements, never mid-rasterization.
const ZOOM_BATCH_MS = 12;
const ZOOM_REFRESH_MS = 36;
const ZOOM_RETARGET_DELAY_MS = 40;

type ZoomCache = {
  bitmaps: ZoomBitmaps;
  pending?: { zoom: Zoom; prepareAfter: number; lastFrame: number };
  previous?: ZoomBitmaps;
  cancelSharpening?: () => void;
};

const zoomCaches = new WeakMap<HTMLCanvasElement, ZoomCache>();

const cancelSharpening = (canvas: HTMLCanvasElement) => {
  const cache = zoomCaches.get(canvas);
  if (cache?.cancelSharpening) {
    cache.cancelSharpening();
    cache.cancelSharpening = undefined;
  }
};

type BitmapJob = { element: ExcalidrawElement; draw: () => void };
type ZoomPaint = ZoomBitmapFrame & { afterDraw: () => void };

const drawBitmapJobs = (
  jobs: BitmapJob[],
  clock: Performance,
  deadline: number,
  start: number,
) => {
  let index = start;
  while (index < jobs.length && (index === start || clock.now() < deadline)) {
    const { element, draw } = jobs[index++];
    try {
      draw();
    } catch (error) {
      logElementRenderError(error, element);
    }
  }
  return index;
};

// Yield between batches but avoid compositing the whole scene after each
// one. A refresh rebuilds the queue from the bitmaps still at the old zoom.
const scheduleSharpening = (
  config: StaticSceneRenderConfig,
  ownerWindow: Window,
  jobs: BitmapJob[],
  previous: ZoomBitmaps,
) => {
  const { canvas } = config;
  const clock = ownerWindow.performance;
  const refreshAt = clock.now() + ZOOM_REFRESH_MS;
  let index = 0;
  const next = () => {
    if (canvas.ownerDocument.defaultView !== ownerWindow) {
      zoomCaches.delete(canvas);
      return;
    }
    index = drawBitmapJobs(jobs, clock, clock.now() + ZOOM_BATCH_MS, index);
    if (index === jobs.length) {
      zoomCaches.set(canvas, { bitmaps: previous });
    } else if (clock.now() < refreshAt || index > (jobs.length * 2) / 3) {
      // Skip an intermediate repaint when we're already nearly done.
      timer = ownerWindow.setTimeout(next, 0);
      return;
    }
    renderStaticSceneThrottled(config);
  };
  let timer = ownerWindow.setTimeout(next, 0);
  return () => ownerWindow.clearTimeout(timer);
};

const getZoomBitmapFrame = (
  config: StaticSceneRenderConfig,
): ZoomPaint | undefined => {
  const {
    canvas,
    appState,
    renderConfig: { zoomTarget: target },
    allElementsMap,
  } = config;
  const cache = zoomCaches.get(canvas);
  if (!target && !cache?.pending) {
    return;
  }
  const ownerWindow = canvas.ownerDocument.defaultView;
  if (!ownerWindow) {
    return;
  }
  const clock = ownerWindow.performance;
  const start = clock.now();
  const jobs: BitmapJob[] = [];
  if (target && appState.shouldCacheIgnoreZoom) {
    // Let the first frame respond immediately. On key repeat, wait a little
    // longer to avoid preparing resolutions that will never be displayed.
    const now = frameTime(canvas.ownerDocument);
    if (cache?.pending?.zoom.value !== target.zoom.value) {
      zoomCaches.set(canvas, {
        bitmaps:
          cache?.bitmaps.zoomValue === target.zoom.value
            ? cache.bitmaps
            : cache?.previous?.zoomValue === target.zoom.value
            ? cache.previous
            : new ZoomBitmaps(),
        pending: {
          zoom: target.zoom,
          prepareAfter: start + (cache?.pending ? ZOOM_RETARGET_DELAY_MS : 0),
          lastFrame: now,
        },
      });
      return;
    }
    const interval = now - cache.pending.lastFrame;
    cache.pending.lastFrame = now;
    if (start < cache.pending.prepareAfter) {
      return;
    }
    // Adapt to faster displays without treating a missed frame as extra
    // headroom. The scene itself paints first and consumes this budget too.
    const deadline =
      start + Math.min(ZOOM_BATCH_MS, (interval || 1000 / 60) - 4);
    const viewport = { ...target, offsetLeft: 0, offsetTop: 0 };
    return {
      prepared: cache.bitmaps,
      prepare: (element, draw) => {
        if (
          clock.now() < deadline &&
          isElementInViewport(
            element,
            appState.width,
            appState.height,
            viewport,
            allElementsMap,
          )
        ) {
          jobs.push({ element, draw });
        }
      },
      afterDraw: () => {
        if (clock.now() < deadline) {
          drawBitmapJobs(jobs, clock, deadline, 0);
        }
      },
    };
  }
  if (cache?.pending) {
    if (
      appState.shouldCacheIgnoreZoom ||
      cache.pending.zoom.value !== appState.zoom.value
    ) {
      // Another gesture interrupted the step.
      zoomCaches.delete(canvas);
      return;
    }
    const previous = (cache.previous ??= new ZoomBitmaps());
    const deadline = start + ZOOM_BATCH_MS / 2;
    const frame: ZoomPaint = {
      prepared: cache.bitmaps,
      previous,
      defer: (element, draw) => {
        if (clock.now() < deadline) {
          return false;
        }
        jobs.push({ element, draw });
        return true;
      },
      afterDraw: () => {
        if (!jobs.length) {
          zoomCaches.set(canvas, { bitmaps: previous });
          return;
        }
        // Jobs re-enter the regular cache lookup. They must not defer again.
        frame.defer = undefined;
        cache.cancelSharpening = scheduleSharpening(
          config,
          ownerWindow,
          jobs,
          previous,
        );
      },
    };
    return frame;
  }
};

type StaticSceneLayer = {
  elements: readonly NonDeletedExcalidrawElement[];
  draw: (element: NonDeletedExcalidrawElement) => void;
};

// Keep one canvas, clip and set of binding maps for the entire draw. The
// preview can pause between elements without changing their paint order.
const prepareStaticScene = ({
  canvas,
  rc,
  elementsMap: givenElementsMap,
  allElementsMap: givenAllElementsMap,
  visibleElements: givenVisibleElements,
  renderer,
  scale,
  appState: unsnappedAppState,
  renderConfig: givenRenderConfig,
}: StaticSceneRenderConfig): StaticSceneLayer[] => {
  if (canvas === null) {
    return [];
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

  const clipElementToFrame = (
    element: NonDeletedExcalidrawElement,
    renderState: ElementRenderState,
  ) => {
    if (
      !(element.frameId || appState.frameToHighlight?.id) ||
      !appState.frameRendering.enabled ||
      !appState.frameRendering.clip ||
      !isFrameClippable(element, elementsMap)
    ) {
      return;
    }
    const targetFrame = getTargetFrame(element, elementsMap, appState);
    if (!targetFrame) {
      return;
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
      frameClip(frame, context, renderConfig, appState);
    }
  };

  const content: StaticSceneLayer = {
    elements: visibleElements.filter((el) => !isIframeLikeElement(el)),
    draw: (element) => {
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

        const renderState = getRenderState(element);
        withSavedContext(context, () => {
          clipElementToFrame(element, renderState);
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

          if (boundTextElement) {
            renderElement(
              boundTextElement,
              elementsMap,
              allElementsMap,
              rc,
              context,
              renderConfig,
              appState,
            );
          }
        });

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
      } catch (error: any) {
        logElementRenderError(error, element);
      }
    },
  };

  // render embeddables on top
  const embeds: StaticSceneLayer = {
    elements: visibleElements.filter(isIframeLikeElement),
    draw: (element) => {
      try {
        const renderState = getRenderState(element);
        withSavedContext(context, () => {
          clipElementToFrame(element, renderState);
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
    },
  };

  const pending: StaticSceneLayer = {
    elements: renderConfig.pendingFlowchartNodes ?? [],
    draw: (element) => {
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
    },
  };
  return [content, embeds, pending];
};

const _renderStaticScene = (config: StaticSceneRenderConfig) => {
  const zoomBitmaps = config.renderConfig.isExporting
    ? undefined
    : getZoomBitmapFrame(config);
  if (zoomBitmaps) {
    config = {
      ...config,
      renderConfig: { ...config.renderConfig, zoomBitmaps },
    };
  }
  for (const { elements, draw } of prepareStaticScene(config)) {
    elements.forEach(draw);
  }
  zoomBitmaps?.afterDraw();
};

export const renderStaticSceneInBatches = async (
  config: StaticSceneRenderConfig,
  ownerWindow: Window,
  signal: AbortSignal,
) => {
  const { performance } = ownerWindow;
  // Leave time in each frame for input, layout and paint.
  const budget = 10;
  let start = performance.now();
  for (const { elements, draw } of prepareStaticScene(config)) {
    for (const element of elements) {
      if (performance.now() - start >= budget) {
        await new Promise((resolve) => ownerWindow.setTimeout(resolve, 0));
        if (signal.aborted) {
          return;
        }
        start = performance.now();
      }
      draw(element);
    }
  }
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
  cancelSharpening(config.canvas);
  getStaticSceneThrottle(config.canvas)(config);
};

/** Drops the canvas' pending frame; the throttle itself is dropped with the
 * canvas. */
export const cancelStaticSceneThrottle = (canvas: HTMLCanvasElement) => {
  cancelSharpening(canvas);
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
