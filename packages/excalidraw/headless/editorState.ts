import { useMemo } from "react";

import { getTargetElements } from "@excalidraw/element";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import { useExcalidrawElements } from "../components/App.context";
import { useUIAppState } from "../context/ui-appState";
import { getSelectedElements } from "../scene";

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
