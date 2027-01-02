import type { EditorInterface } from "@excalidraw/common";
import type {
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
} from "@excalidraw/element/types";

import type { GroupMove } from "@excalidraw/element";
import type { RenderEnvironment } from "@excalidraw/element/renderEnvironment";

import type {
  SVGPathString,
  ElementShape,
  ElementShapes,
} from "@excalidraw/element/types";

import type {
  RenderableElementsMap,
  StaticCanvasRenderConfig,
} from "@excalidraw/element/types";

import type { RoughCanvas } from "@excalidraw/sloppy";

import type { Renderer } from "./Renderer";

import type {
  AppClassProperties,
  AppState,
  EmbedsValidationStatus,
  InteractiveCanvasAppState,
  StaticCanvasAppState,
  SocketId,
} from "../types";

export type { RenderableElementsMap, StaticCanvasRenderConfig };

export type { SVGPathString, ElementShape, ElementShapes };

export type SVGRenderConfig = {
  /**
   * Host environment used for the text measurements this render needs (the
   * SVG itself is built through `exportToSvg`'s owner document). Defaults to
   * the browser's.
   */
  renderEnvironment?: RenderEnvironment;
  offsetX: number;
  offsetY: number;
  isExporting: boolean;
  exportWithDarkMode: boolean;
  renderEmbeddables: boolean;
  frameRendering: AppState["frameRendering"];
  canvasBackgroundColor: AppState["viewBackgroundColor"];
  embedsValidationStatus: EmbedsValidationStatus;
  /**
   * whether to attempt to reuse images as much as possible through symbols
   * (reduces SVG size, but may be incompoatible with some SVG renderers)
   *
   * @default true
   */
  reuseImages: boolean;
  theme: AppState["theme"];
};

export type InteractiveCanvasRenderConfig = {
  // collab-related state
  // ---------------------------------------------------------------------------
  // (remote cursors are read from `app.remoteCursors` on every frame)
  remoteSelectedElementIds: Map<ExcalidrawElement["id"], SocketId[]>;
  selectionColor: string;
  lastViewportPosition: { x: number; y: number };
  // extra options passed to the renderer
  // ---------------------------------------------------------------------------
  renderScrollbars?: boolean;
};

export type RenderInteractiveSceneCallback = {
  scrollBars?: ScrollBars;
};

export type StaticSceneRenderConfig = {
  /** Editor only: adjust visibility for the current animation frame. */
  renderer?: Renderer;
  canvas: HTMLCanvasElement;
  rc: RoughCanvas;
  elementsMap: RenderableElementsMap;
  allElementsMap: NonDeletedSceneElementsMap;
  visibleElements: readonly NonDeletedExcalidrawElement[];
  /** changes with the scene; a copy of it is up to date while this is the same */
  canvasNonce?: string;
  /** what has only moved together since the scene last changed otherwise */
  groupMove?: GroupMove | null;
  /** some elements are drawn on their way to where they are */
  isGliding?: boolean;
  scale: number;
  appState: StaticCanvasAppState;
  renderConfig: StaticCanvasRenderConfig;
};

export type InteractiveSceneRenderAnimationState = {
  bindingHighlight: { runtime: number } | undefined;
  /** a remote cursor is still moving */
  remoteCursors?: true;
  /** A collaborator's transforms are still animating. */
  remoteTransforms?: true;
};

export type InteractiveSceneRenderConfig = {
  app: AppClassProperties;
  canvas: HTMLCanvasElement | null;
  elementsMap: RenderableElementsMap;
  visibleElements: readonly NonDeletedExcalidrawElement[];
  selectedElements: readonly NonDeletedExcalidrawElement[];
  allElementsMap: NonDeletedSceneElementsMap;
  /** what has only moved together since the scene last changed otherwise */
  groupMove?: GroupMove | null;
  scale: number;
  appState: InteractiveCanvasAppState;
  renderConfig: InteractiveCanvasRenderConfig;
  editorInterface: EditorInterface;
  callback: (data: RenderInteractiveSceneCallback) => void;
  animationState?: InteractiveSceneRenderAnimationState;
  deltaTime: number;
};

export type NewElementSceneRenderConfig = {
  canvas: HTMLCanvasElement | null;
  rc: RoughCanvas;
  newElement: NonDeletedExcalidrawElement | null;
  elementsMap: RenderableElementsMap;
  allElementsMap: NonDeletedSceneElementsMap;
  scale: number;
  appState: AppState;
  renderConfig: StaticCanvasRenderConfig;
};

export type SceneScroll = {
  scrollX: number;
  scrollY: number;
};

export type ExportType =
  | "png"
  | "clipboard"
  | "clipboard-svg"
  | "backend"
  | "svg";

export type ScrollBars = {
  horizontal: {
    x: number;
    y: number;
    width: number;
    height: number;
    deltaMultiplier: number;
  } | null;
  vertical: {
    x: number;
    y: number;
    width: number;
    height: number;
    deltaMultiplier: number;
  } | null;
};
