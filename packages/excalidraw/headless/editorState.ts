import { useMemo } from "react";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import { useApp, useExcalidrawElements } from "../components/App.context";
import { useUIAppState } from "../context/ui-appState";
import { getSceneTargetElements } from "../scene/selection";

import type { UIAppState } from "../types";

/**
 * The UI-relevant editor state (`UIAppState`): everything except per-frame,
 * canvas-only values such as zoom and scroll.
 *
 * Re-renders exactly when the editor UI does (same as the legacy action
 * `PanelComponent`s), so reading it never subscribes the component to hot
 * canvas state. The optional selector only narrows the returned value — it
 * does not reduce re-renders. For hot state (zoom, scroll, …) use
 * `useAppStateValue()`.
 *
 * Must be rendered inside the editor UI layer.
 */
export function useEditorState(): UIAppState;
export function useEditorState<T>(selector: (state: UIAppState) => T): T;
export function useEditorState<T>(selector?: (state: UIAppState) => T) {
  const state = useUIAppState();
  return selector ? selector(state) : state;
}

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
  const { scene } = useApp();
  // re-render on scene changes
  const elements = useExcalidrawElements();
  const appState = useEditorState();
  const { selectedElementIds, editingTextElement, newElement, activeTool } =
    appState;

  return useMemo(() => {
    // from the scene's cache: every control of the styles panel reads the
    // selection, and only the first one per selection scans the scene
    const selectedElements = scene.getSelectedElements({ selectedElementIds });
    const targetElements = getSceneTargetElements(scene, {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- elements: the scene's selection changes with them
  }, [
    scene,
    elements,
    selectedElementIds,
    editingTextElement,
    newElement,
    activeTool,
  ]);
};
