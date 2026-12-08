import {
  DEFAULT_GRID_SIZE,
  KEYS,
  MOBILE_ACTION_BUTTON_BG,
  arrayToMap,
} from "@excalidraw/common";

import { getNonDeletedElements } from "@excalidraw/element";

import { LinearElementEditor } from "@excalidraw/element";

import { getSelectedElements } from "@excalidraw/element";

import { syncMovedIndices } from "@excalidraw/element";

import {
  computeBoundTextPosition,
  duplicateElements,
  isBoundToContainer,
  isEllipseArcElement,
  normalizeEllipseArc,
} from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import { IconButton } from "../components/IconButton";
import { DuplicateIcon, duplicateSelectionIcon } from "../components/icons";

import { t } from "../i18n";
import { isSomeElementSelected } from "../scene";
import { getShortcutKey } from "../shortcut";

import { useStylesPanelMode } from "../components/App.context";

import { getSelectionStateForElements } from "../components/App.selection";

import { register } from "./register";

export const actionDuplicateSelection = register({
  name: "duplicateSelection",
  label: "labels.duplicateSelection",
  icon: duplicateSelectionIcon,
  trackEvent: { category: "element" },
  perform: (elements, appState, formData, app) => {
    if (appState.selectedElementsAreBeingDragged) {
      return false;
    }

    // duplicate selected point(s) if editing a line
    if (appState.selectedLinearElement?.isEditing) {
      const element = LinearElementEditor.getElement(
        appState.selectedLinearElement.elementId,
        app.scene.getNonDeletedElementsMap(),
      );

      if (!element) {
        return false;
      }

      const newAppState = LinearElementEditor.duplicateSelectedPoints(
        appState,
        app.scene,
      );

      return {
        elements,
        appState: newAppState,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      };
    }

    // A wedge of an ellipse selected on its own is duplicated as the next
    // slice of its pie: in place, starting where the wedge ends.
    const selectedElements = getSelectedElements(elements, appState);
    const pieSlice =
      selectedElements.length === 1 && isEllipseArcElement(selectedElements[0])
        ? selectedElements[0]
        : null;

    const duplication = duplicateElements({
      type: "in-place",
      elements,
      idsOfElementsToDuplicate: arrayToMap(
        getSelectedElements(elements, appState, {
          includeBoundTextElement: true,
          includeElementsInFrames: true,
        }),
      ),
      appState,
      randomizeSeed: true,
      overrides: ({ origElement, origIdToDuplicateId }) => {
        const duplicateFrameId =
          origElement.frameId && origIdToDuplicateId.get(origElement.frameId);
        const frameId = duplicateFrameId ?? origElement.frameId;
        if (pieSlice) {
          const arc = normalizeEllipseArc({
            start: pieSlice.arc.start + pieSlice.arc.sweep,
            sweep: pieSlice.arc.sweep,
          });
          if (origElement.id === pieSlice.id) {
            return { frameId, arc };
          }
          // the slice's label moves on with its arc
          if (
            isBoundToContainer(origElement) &&
            origElement.containerId === pieSlice.id
          ) {
            return {
              frameId,
              ...computeBoundTextPosition(
                { ...pieSlice, arc },
                origElement,
                app.scene.getNonDeletedElementsMap(),
              ),
            };
          }
          return { frameId };
        }
        return {
          x: origElement.x + DEFAULT_GRID_SIZE / 2,
          y: origElement.y + DEFAULT_GRID_SIZE / 2,
          frameId,
        };
      },
    });

    let { duplicatedElements, elementsWithDuplicates } = duplication;

    if (app.props.onDuplicate) {
      ({ elements: elementsWithDuplicates, duplicatedElements } =
        app.duplicate.runOnDuplicate(
          duplication,
          elementsWithDuplicates,
          elements,
        ));

      // host vetoed the duplication
      if (!duplicatedElements.length) {
        return false;
      }
    }

    app.fonts.onElementsDuplicated(duplicatedElements);
    app.duplicate.advanceListMarkers(duplicatedElements);

    return {
      elements: syncMovedIndices(
        elementsWithDuplicates,
        arrayToMap(duplicatedElements),
      ),
      appState: {
        ...appState,
        ...getSelectionStateForElements(
          duplicatedElements,
          getNonDeletedElements(elementsWithDuplicates),
          appState,
        ),
      },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    };
  },
  keyTest: (event) => event[KEYS.CTRL_OR_CMD] && event.key === KEYS.D,
  PanelComponent: ({ elements, appState, updateData, app }) => {
    const isMobile = useStylesPanelMode() === "mobile";

    return (
      <IconButton
        type="button"
        icon={DuplicateIcon}
        title={`${t("labels.duplicateSelection")} — ${getShortcutKey(
          "CtrlOrCmd+D",
        )}`}
        aria-label={t("labels.duplicateSelection")}
        onClick={() => updateData(null)}
        disabled={
          !isSomeElementSelected(getNonDeletedElements(elements), appState)
        }
        style={{
          ...(isMobile && appState.openPopup !== "compactOtherProperties"
            ? MOBILE_ACTION_BUTTON_BG
            : {}),
        }}
      />
    );
  },
});
