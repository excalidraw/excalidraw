import {
  getSelectedElementsByGroup,
  isFrameLikeElement,
} from "@excalidraw/element";

import type { GroupMove } from "@excalidraw/element";

import type { AppClassProperties, AppState, UIAppState } from "../types";

const countGroups = (appState: UIAppState, app: AppClassProperties) => {
  const selectedElements = app.scene.getSelectedElements(appState);
  // TODO enable aligning and distributing frames when implemented properly
  if (selectedElements.some((el) => isFrameLikeElement(el))) {
    return 0;
  }
  return getSelectedElementsByGroup(
    selectedElements,
    app.scene.getNonDeletedElementsMap(),
    appState as Readonly<AppState>,
  ).length;
};

/** the last count during each move, and the selection it is of */
const counts = new WeakMap<
  GroupMove,
  Pick<
    UIAppState,
    "selectedElementIds" | "selectedGroupIds" | "editingGroupId"
  > & { count: number }
>();

/**
 * How many things (groups or single elements) are selected that can be aligned
 * with each other or distributed. Counted only once while they just move.
 */
export const getAlignableGroupCount = (
  appState: UIAppState,
  app: AppClassProperties,
): number => {
  const move = app.scene.getGroupMove();
  if (!move) {
    return countGroups(appState, app);
  }
  const { selectedElementIds, selectedGroupIds, editingGroupId } = appState;
  const last = counts.get(move);
  if (
    last?.selectedElementIds === selectedElementIds &&
    last.selectedGroupIds === selectedGroupIds &&
    last.editingGroupId === editingGroupId
  ) {
    return last.count;
  }
  const count = countGroups(appState, app);
  counts.set(move, {
    selectedElementIds,
    selectedGroupIds,
    editingGroupId,
    count,
  });
  return count;
};
