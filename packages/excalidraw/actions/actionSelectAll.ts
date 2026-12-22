import { getNonDeletedElements } from "@excalidraw/element";
import { LinearElementEditor } from "@excalidraw/element";
import { isLinearElement, isTextElement } from "@excalidraw/element";

import { arrayToMap, KEYS } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawLinearElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { selectGroupsForSelectedElements } from "../components/App.selection";

import { selectAllIcon } from "../components/icons";

import { register } from "./register";

export const actionSelectAll = register({
  name: "selectAll",
  label: "labels.selectAll",
  icon: selectAllIcon,
  trackEvent: { category: "canvas" },
  viewMode: false,
  perform: (elements, appState, value, app) => {
    if (appState.selectedLinearElement?.isEditing) {
      return false;
    }

    const selectedElementIds = elements
      .filter(
        (element) =>
          !element.isDeleted &&
          !(isTextElement(element) && element.containerId) &&
          !element.locked,
      )
      .reduce((map: Record<ExcalidrawElement["id"], true>, element) => {
        map[element.id] = true;
        return map;
      }, {});

    const selectionState = selectGroupsForSelectedElements(
      {
        editingGroupId: null,
        selectedElementIds,
      },
      getNonDeletedElements(elements),
      appState,
      app,
    );
    const selectedIds = Object.keys(selectionState.selectedElementIds);
    const elementsMap = arrayToMap(elements);
    const singleSelectedElement =
      selectedIds.length === 1 ? elementsMap.get(selectedIds[0]) : undefined;

    return {
      appState: {
        ...appState,
        ...selectionState,
        selectedLinearElement:
          // single linear element selected
          singleSelectedElement && isLinearElement(singleSelectedElement)
            ? new LinearElementEditor(
                singleSelectedElement as NonDeleted<ExcalidrawLinearElement>,
                elementsMap,
              )
            : null,
      },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    };
  },
  keyTest: (event) => event[KEYS.CTRL_OR_CMD] && event.key === KEYS.A,
});
