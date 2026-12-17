import { LinearElementEditor } from "../linearElementEditor";

import { handleFocusPointDrag } from "./focus";

import type { LinearElementEditorHost } from "../linearElementEditor";
import type { ElementsState } from "../types";

/**
 * What arrow point dragging needs from the editor: point dragging's own needs
 * (`LinearElementEditorHost`) plus the arrow being placed by clicking, the
 * last pointer position and event, and a way to apply the resulting state.
 */
export type ArrowPointDragHost = LinearElementEditorHost & {
  state: Pick<ElementsState, "multiElement">;
  lastPointerMoveCoords: { x: number; y: number } | null;
  lastPointerMoveEvent: PointerEvent | null;
  setState(
    state: Pick<ElementsState, "suggestedBinding" | "selectedLinearElement">,
  ): void;
};

export const maybeHandleArrowPointlikeDrag = ({
  app,
  event,
}: {
  app: ArrowPointDragHost;
  event: KeyboardEvent | React.KeyboardEvent<Element> | PointerEvent;
}): boolean => {
  const appState = app.state;
  if (appState.selectedLinearElement && app.lastPointerMoveCoords) {
    const { multiElement } = appState;
    // Update focus point status if the binding mode is changing
    if (appState.selectedLinearElement.draggedFocusPointBinding) {
      handleFocusPointDrag(
        appState.selectedLinearElement,
        app.scene.getNonDeletedElementsMap(),
        app.lastPointerMoveCoords,
        app.scene,
        appState,
        app.getEffectiveGridSize(),
        event.altKey,
      );
      return true;
    } else if (
      multiElement &&
      multiElement.id === appState.selectedLinearElement.elementId &&
      multiElement.points[multiElement.points.length - 1] !==
        appState.selectedLinearElement.lastCommittedPoint
    ) {
      // Click-to-place: re-run the preview of the uncommitted end point, so
      // it already shows where the next click (with these modifiers) puts it
      const newState = LinearElementEditor.handlePointerMove(
        "nativeEvent" in event ? event.nativeEvent : event,
        app,
        app.lastPointerMoveCoords.x,
        app.lastPointerMoveCoords.y,
        appState.selectedLinearElement,
      );
      if (newState) {
        app.setState(newState);
      }
      return true;
    } else if (
      appState.selectedLinearElement.hoverPointIndex !== null &&
      app.lastPointerMoveEvent &&
      appState.selectedLinearElement.initialState.lastClickedPoint >= 0 &&
      appState.selectedLinearElement.isDragging
    ) {
      // NOTE: the modifiers come from `event`, as the last pointer move
      // event's are stale when they change without the pointer moving
      const newState = LinearElementEditor.handlePointDragging(
        "nativeEvent" in event ? event.nativeEvent : event,
        app,
        app.lastPointerMoveCoords.x,
        app.lastPointerMoveCoords.y,
        appState.selectedLinearElement,
      );
      if (newState) {
        app.setState(newState);
      }
      return true;
    }
  }
  return false;
};
