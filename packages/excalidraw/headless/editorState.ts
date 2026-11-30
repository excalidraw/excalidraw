import { useCallback, useMemo } from "react";

import { getTargetElements } from "@excalidraw/element";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import {
  useApp,
  useAppProps,
  useExcalidrawAppState,
  useExcalidrawElements,
  useExcalidrawSetAppState,
} from "../components/App.context";
import { useUIAppState } from "../context/ui-appState";
import { getSelectedElements } from "../scene";

import type {
  AppClassProperties,
  AppProps,
  AppState,
  UIAppState,
} from "../types";

// -----------------------------------------------------------------------------
// editor state
// -----------------------------------------------------------------------------

/**
 * The UI-relevant editor state (`UIAppState`): everything except per-frame,
 * canvas-only values such as zoom and scroll.
 *
 * Re-renders exactly when the editor UI does (same as the legacy action
 * `PanelComponent`s), so reading it never subscribes the component to hot
 * canvas state. The optional selector only narrows the returned value — it
 * does not reduce re-renders. For hot state (zoom, scroll, …) use
 * `useEditorStateValue()`.
 *
 * Must be rendered inside the editor UI layer.
 */
export function useEditorState(): UIAppState;
export function useEditorState<T>(selector: (state: UIAppState) => T): T;
export function useEditorState<T>(selector?: (state: UIAppState) => T) {
  const state = useUIAppState();
  return selector ? selector(state) : state;
}

/**
 * Subscribes to a single (possibly hot) editor state value, re-rendering only
 * when the selected value changes. Use for values excluded from
 * `useEditorState()` such as zoom or scroll.
 */
export { useAppStateValue as useEditorStateValue } from "../hooks/useAppStateValue";

/**
 * Subscribes to editor state changes without re-rendering.
 */
export { useOnAppStateChange as useOnEditorStateChange } from "../hooks/useAppStateValue";

/**
 * The full editor state, including hot canvas state (zoom, scroll, …).
 *
 * Re-renders on every editor render. Meant only for UI rendered outside the
 * editor UI layer (canvas overlays such as the context menu or the hyperlink
 * popup), where `useEditorState()` is not available.
 */
export const useCanvasOverlayState = (): AppState => useExcalidrawAppState();

/**
 * Updates UI-related editor state (open menus, popups, dialogs, sidebars, …).
 *
 * NOTE transitional: prefer dedicated commands (`useCommand`) and properties
 * (`useProperty`) for anything that changes the scene or element styles.
 */
export const useSetEditorState = () => useExcalidrawSetAppState();

// -----------------------------------------------------------------------------
// environment
// -----------------------------------------------------------------------------

/** form factor, UI mode, touch/landscape detection, … */
export { useEditorInterface } from "../components/App.context";

/** "full" | "compact" | "mobile" styles panel layout */
export { useStylesPanelMode } from "../components/App.context";

/** the editor's DOM container (for portals) and its id */
export { useExcalidrawContainer as useEditorContainer } from "../components/App.context";

/** the props the host passed to <Excalidraw/> (with defaults applied) */
export const useEditorProps = (): AppProps => useAppProps();

// -----------------------------------------------------------------------------
// scene & selection
// -----------------------------------------------------------------------------

/** the non-deleted scene elements; re-renders when the scene changes */
export const useEditorElements = (): readonly NonDeletedExcalidrawElement[] =>
  useExcalidrawElements();

/**
 * Getters for the current scene elements, for reading in event handlers or
 * without subscribing to scene changes.
 */
export const useElementsGetter = () => {
  const app = useApp();
  return useMemo(
    () => ({
      getNonDeletedElements: () => app.scene.getNonDeletedElements(),
      getElementsIncludingDeleted: () =>
        app.scene.getElementsIncludingDeleted(),
    }),
    [app],
  );
};

export type EditorSelection = {
  selectedElementIds: UIAppState["selectedElementIds"];
  /** selected elements (excluding bound text) */
  selectedElements: readonly NonDeletedExcalidrawElement[];
  /**
   * the elements the styles panel targets: the edited text, the element being
   * created, or the selection (including bound text)
   */
  targetElements: readonly NonDeletedExcalidrawElement[];
  hasSelection: boolean;
};

export const useSelection = (): EditorSelection => {
  const elements = useExcalidrawElements();
  const appState = useEditorState();
  const { selectedElementIds, editingTextElement, newElement, activeTool } =
    appState;

  return useMemo(() => {
    const selectedElements = getSelectedElements(elements, {
      selectedElementIds,
    });
    const targetElements = getTargetElements(elements, {
      selectedElementIds,
      editingTextElement,
      newElement,
      activeTool,
    }) as NonDeletedExcalidrawElement[];
    return {
      selectedElementIds,
      selectedElements,
      targetElements,
      hasSelection: selectedElements.length > 0,
    };
  }, [
    elements,
    selectedElementIds,
    editingTextElement,
    newElement,
    activeTool,
  ]);
};

// -----------------------------------------------------------------------------
// tools
// -----------------------------------------------------------------------------

export const useTool = () => {
  const app = useApp();
  const activeTool = useEditorState((state) => state.activeTool);
  const penMode = useEditorState((state) => state.penMode);
  const penDetected = useEditorState((state) => state.penDetected);

  return {
    activeTool,
    isLocked: activeTool.locked,
    penMode,
    penDetected,
    setActiveTool: app.setActiveTool,
    toggleLock: app.toggleLock,
    togglePenMode: app.togglePenMode,
  };
};

/**
 * The document & window the editor is rendered into (may differ from the
 * global ones, e.g. when rendered into an iframe or a popup window).
 */
export const useEditorDocument = () => {
  const app = useApp();
  return useMemo(
    () => ({
      get ownerDocument() {
        return app.ownerDocument;
      },
      get ownerWindow() {
        return app.ownerWindow;
      },
    }),
    [app],
  );
};

/**
 * Returns a getter for the live editor state, for reading in event handlers
 * (where the state may be newer than the one the component rendered with)
 * without subscribing to it.
 */
export const useGetEditorState = () => {
  const app = useApp();
  return useCallback((): AppState => app.state, [app]);
};

/** opens a dialog (or closes the open one, with `null`) */
export const useSetOpenDialog = () => useApp().setOpenDialog;

/** registers editor plugins (e.g. the diagram-to-code generator) */
export const useSetPlugins = () => {
  const app = useApp();
  return useCallback(
    (plugins: Parameters<AppClassProperties["setPlugins"]>[0]) =>
      app.setPlugins(plugins),
    [app],
  );
};

/**
 * The scene's name: the one set in the editor, the one passed by the host,
 * or a generated "Untitled-<date>" one.
 */
export const useProjectName = () => {
  const app = useApp();
  // re-render with the editor UI
  useUIAppState();
  return app.getName();
};

/**
 * What the host allows the user to do (`interaction` and `ui` props), read at
 * render time.
 */
export const useEditorPermissions = () => {
  const app = useApp();
  return {
    /** the user can edit the scene */
    interactionEnabled: app.isInteractionEnabled(),
    /** the user can pan & zoom */
    navigationEnabled: app.isNavigationEnabled(),
    /** the given default UI control is rendered */
    isUIControlEnabled: app.isUIControlEnabled,
  };
};

/** the editor's font registry (loaded & available font faces) */
export const useEditorFonts = () => useApp().fonts.instance;

/** the environment elements are rendered in (text metrics, fonts, …) */
export const useRenderEnvironment = () => useApp().renderEnvironment;

/** moves keyboard focus back to the editor canvas */
export const useFocusEditor = () => useApp().focusContainer;

/** inserts elements into the scene (e.g. a generated diagram or chart) */
export const useInsertElements = () => useApp().onInsertElements;

/** the editor's library (library items, persistence) */
export const useLibrary = () => useApp().library;

/**
 * Adds elements (and their files) to the scene the way pasting or inserting
 * from the library does.
 */
export const useAddElements = () => useApp().addElementsFromPasteOrLibrary;
