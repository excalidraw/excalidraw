import React, { useLayoutEffect, useRef } from "react";

import { isShallowEqual } from "@excalidraw/common";

import type {
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
} from "@excalidraw/element/types";

import type { RoughCanvas } from "@excalidraw/sloppy";

import { isRenderThrottlingEnabled } from "../../reactUtils";
import { frameTime } from "../../remoteTransforms";
import { AnimationController } from "../../renderer/animation";
import {
  cancelStaticSceneThrottle,
  renderStaticScene,
} from "../../renderer/staticScene";

import type { RemoteTransforms } from "../../remoteTransforms";
import type { Renderer } from "../../scene/Renderer";
import type {
  RenderableElementsMap,
  StaticCanvasRenderConfig,
  StaticSceneRenderConfig,
} from "../../scene/types";
import type { AppState, StaticCanvasAppState } from "../../types";

type StaticCanvasProps = {
  canvas: HTMLCanvasElement;
  rc: RoughCanvas;
  elementsMap: RenderableElementsMap;
  allElementsMap: NonDeletedSceneElementsMap;
  visibleElements: readonly NonDeletedExcalidrawElement[];
  canvasNonce: string;
  selectionNonce: number | undefined;
  scale: number;
  appState: StaticCanvasAppState;
  renderConfig: StaticCanvasRenderConfig;
  remoteTransforms: RemoteTransforms;
  renderer: Renderer;
};

/**
 * Draws the scene on every frame for as long as elements glide: they move
 * without React re-rendering.
 */
const startTransformLoop = (
  animationKey: symbol,
  rendererParams: React.RefObject<StaticSceneRenderConfig | null>,
  remoteTransforms: RemoteTransforms,
) => {
  const canvas = rendererParams.current?.canvas;
  const ownerDocument = canvas?.ownerDocument;
  if (
    !canvas ||
    !ownerDocument?.defaultView ||
    AnimationController.running(animationKey)
  ) {
    return;
  }
  // The animation frame draws the most recent scene, superseding queued paints.
  cancelStaticSceneThrottle(canvas);
  AnimationController.start<{ gliding: true }>(
    animationKey,
    ({ state }) => {
      if (!state) {
        // the first call comes at once, outside a frame
        return { gliding: true };
      }
      if (!rendererParams.current) {
        return undefined;
      }
      const now = frameTime(ownerDocument);
      remoteTransforms.renderOverlays(now);
      renderStaticScene(rendererParams.current, false);
      // the frame that shows everything where it is, is the last one
      return remoteTransforms.isAnimating(now) ? state : undefined;
    },
    ownerDocument.defaultView,
  );
};

const StaticCanvas = (props: StaticCanvasProps) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const isComponentMounted = useRef(false);
  const rendererParams = useRef(null as StaticSceneRenderConfig | null);
  // unique per mounted instance, so editors don't share the animation slot
  const animationKeyRef = useRef<symbol | null>(null);
  if (animationKeyRef.current === null) {
    animationKeyRef.current = Symbol("staticSceneTransforms");
  }
  const animationKey = animationKeyRef.current;

  useEffect(() => {
    return () => {
      AnimationController.cancel(animationKey);
    };
  }, [animationKey]);

  const { remoteTransforms } = props;
  useEffect(() => {
    return remoteTransforms.subscribe(() => {
      startTransformLoop(animationKey, rendererParams, remoteTransforms);
    });
  }, [remoteTransforms, animationKey]);

  // Layout effects, so the scene is drawn before the browser paints. Preact
  // runs `useEffect` after the paint, which on pointerup shows a frame where
  // <NewElementCanvas> is gone and the new element isn't drawn here yet.
  // Resizing clears the canvas, so it has to happen before the render too.
  useLayoutEffect(() => {
    props.canvas.style.width = `${props.appState.width}px`;
    props.canvas.style.height = `${props.appState.height}px`;
    props.canvas.width = props.appState.width * props.scale;
    props.canvas.height = props.appState.height * props.scale;
  }, [props.appState.height, props.appState.width, props.canvas, props.scale]);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }

    const canvas = props.canvas;

    if (!isComponentMounted.current) {
      isComponentMounted.current = true;

      wrapper.replaceChildren(canvas);
      canvas.classList.add("excalidraw__canvas", "static");
    }

    rendererParams.current = {
      canvas,
      rc: props.rc,
      scale: props.scale,
      elementsMap: props.elementsMap,
      allElementsMap: props.allElementsMap,
      visibleElements: props.visibleElements,
      renderer: props.renderer,
      appState: props.appState,
      renderConfig: props.renderConfig,
    };
    if (AnimationController.running(animationKey)) {
      // elements are gliding: the next frame draws this
      return;
    }
    renderStaticScene(rendererParams.current, isRenderThrottlingEnabled());
  });

  return <div className="excalidraw__canvas-wrapper" ref={wrapperRef} />;
};

const getRelevantAppStateProps = (appState: AppState): StaticCanvasAppState => {
  const relevantAppStateProps = {
    zoom: appState.zoom,
    scrollX: appState.scrollX,
    scrollY: appState.scrollY,
    width: appState.width,
    height: appState.height,
    viewModeEnabled: appState.viewModeEnabled,
    openDialog: appState.openDialog,
    hoveredElementIds: appState.hoveredElementIds,
    offsetLeft: appState.offsetLeft,
    offsetTop: appState.offsetTop,
    theme: appState.theme,
    shouldCacheIgnoreZoom: appState.shouldCacheIgnoreZoom,
    viewBackgroundColor: appState.viewBackgroundColor,
    exportScale: appState.exportScale,
    selectedElementsAreBeingDragged: appState.selectedElementsAreBeingDragged,
    gridSize: appState.gridSize,
    gridStep: appState.gridStep,
    frameRendering: appState.frameRendering,
    selectedElementIds: appState.selectedElementIds,
    frameToHighlight: appState.frameToHighlight,
    editingGroupId: appState.editingGroupId,
    currentHoveredFontFamily: appState.currentHoveredFontFamily,
    croppingElementId: appState.croppingElementId,
    suggestedBinding: appState.suggestedBinding,
  };

  return relevantAppStateProps;
};

const areEqual = (
  prevProps: StaticCanvasProps,
  nextProps: StaticCanvasProps,
) => {
  if (
    prevProps.canvasNonce !== nextProps.canvasNonce ||
    prevProps.scale !== nextProps.scale ||
    // we need to memoize on elementsMap because they may have renewed
    // even if canvasNonce didn't change (e.g. we filter elements out based
    // on appState)
    prevProps.elementsMap !== nextProps.elementsMap ||
    prevProps.visibleElements !== nextProps.visibleElements
  ) {
    return false;
  }

  return (
    isShallowEqual(
      // asserting AppState because we're being passed the whole AppState
      // but resolve to only the StaticCanvas-relevant props
      getRelevantAppStateProps(prevProps.appState as AppState),
      getRelevantAppStateProps(nextProps.appState as AppState),
    ) && isShallowEqual(prevProps.renderConfig, nextProps.renderConfig)
  );
};

export default React.memo(StaticCanvas, areEqual);
