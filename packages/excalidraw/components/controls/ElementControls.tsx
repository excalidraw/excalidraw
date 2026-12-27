import { MOBILE_ACTION_BUTTON_BG, isDarwin } from "@excalidraw/common";

import {
  getNonDeletedElements,
  getSelectedGroupIds,
  isEmbeddableElement,
  isLineElement,
} from "@excalidraw/element";

import type { ExcalidrawLinearElement } from "@excalidraw/element/types";

import {
  actionToggleLinearEditor,
  actionTogglePolygon,
} from "../../actions/actionLinearEditor";
import { actionToggleCropEditor } from "../../actions/actionCropEditor";
import { actionLink } from "../../actions/actionLink";
import { actionDeleteSelected } from "../../actions/actionDeleteSelected";
import { actionDuplicateSelection } from "../../actions/actionDuplicateSelection";
import {
  actionBringForward,
  actionBringToFront,
  actionSendBackward,
  actionSendToBack,
} from "../../actions/actionZindex";
import {
  actionAlignBottom,
  actionAlignHorizontallyCentered,
  actionAlignLeft,
  actionAlignRight,
  actionAlignTop,
  actionAlignVerticallyCentered,
  alignActionsPredicate,
} from "../../actions/actionAlign";
import {
  distributeActionsPredicate,
  distributeHorizontally,
  distributeVertically,
} from "../../actions/actionDistribute";
import {
  actionGroup,
  actionUngroup,
  enableActionGroup,
} from "../../actions/actionGroup";
import { useUIAppState } from "../../context/ui-appState";
import { t } from "../../i18n";
import { getSelectedElements, isSomeElementSelected } from "../../scene";
import { getShortcutKey } from "../../shortcut";
import {
  useApp,
  useExcalidrawActionManager,
  useStylesPanelMode,
} from "../App.context";
import { IconButton } from "../IconButton";
import { getContextMenuLabel } from "../hyperlink/Hyperlink";
import {
  AlignBottomIcon,
  AlignLeftIcon,
  AlignRightIcon,
  AlignTopIcon,
  BringForwardIcon,
  BringToFrontIcon,
  CenterHorizontallyIcon,
  CenterVerticallyIcon,
  DistributeHorizontallyIcon,
  DistributeVerticallyIcon,
  DuplicateIcon,
  GroupIcon,
  LinkIcon,
  SendBackwardIcon,
  SendToBackIcon,
  TrashIcon,
  UngroupIcon,
  cropIcon,
  lineEditorIcon,
  polygonIcon,
} from "../icons";

// -----------------------------------------------------------------------------
// align
// -----------------------------------------------------------------------------

export const AlignTopControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionAlignTop);

  return (
    <IconButton
      hidden={!alignActionsPredicate(appState, app)}
      type="button"
      icon={AlignTopIcon}
      onClick={() => updateData()}
      title={`${t("labels.alignTop")} — ${getShortcutKey(
        "CtrlOrCmd+Shift+Up",
      )}`}
      aria-label={t("labels.alignTop")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    />
  );
};

export const AlignBottomControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionAlignBottom);

  return (
    <IconButton
      hidden={!alignActionsPredicate(appState, app)}
      type="button"
      icon={AlignBottomIcon}
      onClick={() => updateData()}
      title={`${t("labels.alignBottom")} — ${getShortcutKey(
        "CtrlOrCmd+Shift+Down",
      )}`}
      aria-label={t("labels.alignBottom")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    />
  );
};

export const AlignLeftControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionAlignLeft);

  return (
    <IconButton
      hidden={!alignActionsPredicate(appState, app)}
      type="button"
      icon={AlignLeftIcon}
      onClick={() => updateData()}
      title={`${t("labels.alignLeft")} — ${getShortcutKey(
        "CtrlOrCmd+Shift+Left",
      )}`}
      aria-label={t("labels.alignLeft")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    />
  );
};

export const AlignRightControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionAlignRight);

  return (
    <IconButton
      hidden={!alignActionsPredicate(appState, app)}
      type="button"
      icon={AlignRightIcon}
      onClick={() => updateData()}
      title={`${t("labels.alignRight")} — ${getShortcutKey(
        "CtrlOrCmd+Shift+Right",
      )}`}
      aria-label={t("labels.alignRight")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    />
  );
};

export const AlignVerticallyCenteredControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionAlignVerticallyCentered);

  return (
    <IconButton
      hidden={!alignActionsPredicate(appState, app)}
      type="button"
      icon={CenterVerticallyIcon}
      onClick={() => updateData()}
      title={t("labels.centerVertically")}
      aria-label={t("labels.centerVertically")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    />
  );
};

export const AlignHorizontallyCenteredControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionAlignHorizontallyCentered);

  return (
    <IconButton
      hidden={!alignActionsPredicate(appState, app)}
      type="button"
      icon={CenterHorizontallyIcon}
      onClick={() => updateData()}
      title={t("labels.centerHorizontally")}
      aria-label={t("labels.centerHorizontally")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    />
  );
};

// -----------------------------------------------------------------------------
// distribute
// -----------------------------------------------------------------------------

export const DistributeHorizontallyControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(distributeHorizontally);

  return (
    <IconButton
      hidden={!distributeActionsPredicate(appState, app)}
      type="button"
      icon={DistributeHorizontallyIcon}
      onClick={() => updateData()}
      title={`${t("labels.distributeHorizontally")} — ${getShortcutKey(
        "Alt+H",
      )}`}
      aria-label={t("labels.distributeHorizontally")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    />
  );
};

export const DistributeVerticallyControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(distributeVertically);

  return (
    <IconButton
      hidden={!distributeActionsPredicate(appState, app)}
      type="button"
      icon={DistributeVerticallyIcon}
      onClick={() => updateData()}
      title={`${t("labels.distributeVertically")} — ${getShortcutKey("Alt+V")}`}
      aria-label={t("labels.distributeVertically")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    />
  );
};

// -----------------------------------------------------------------------------
// group
// -----------------------------------------------------------------------------

export const GroupControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () => actionManager.executeInteractiveAction(actionGroup);

  return (
    <IconButton
      hidden={!enableActionGroup(appState, app)}
      type="button"
      icon={<GroupIcon theme={appState.theme} />}
      onClick={() => updateData()}
      title={`${t("labels.group")} — ${getShortcutKey("CtrlOrCmd+G")}`}
      aria-label={t("labels.group")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    ></IconButton>
  );
};

export const UngroupControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionUngroup);

  return (
    <IconButton
      type="button"
      hidden={getSelectedGroupIds(appState).length === 0}
      icon={<UngroupIcon theme={appState.theme} />}
      onClick={() => updateData()}
      title={`${t("labels.ungroup")} — ${getShortcutKey("CtrlOrCmd+Shift+G")}`}
      aria-label={t("labels.ungroup")}
      visible={isSomeElementSelected(getNonDeletedElements(elements), appState)}
    ></IconButton>
  );
};

// -----------------------------------------------------------------------------
// layers
// -----------------------------------------------------------------------------

export const SendBackwardControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionSendBackward);

  return (
    <button
      type="button"
      className="zIndexButton"
      onClick={() => updateData()}
      title={`${t("labels.sendBackward")} — ${getShortcutKey("CtrlOrCmd+[")}`}
    >
      {SendBackwardIcon}
    </button>
  );
};

export const BringForwardControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionBringForward);

  return (
    <button
      type="button"
      className="zIndexButton"
      onClick={() => updateData()}
      title={`${t("labels.bringForward")} — ${getShortcutKey("CtrlOrCmd+]")}`}
    >
      {BringForwardIcon}
    </button>
  );
};

export const SendToBackControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionSendToBack);

  return (
    <button
      type="button"
      className="zIndexButton"
      onClick={() => updateData()}
      title={`${t("labels.sendToBack")} — ${
        isDarwin
          ? getShortcutKey("CtrlOrCmd+Alt+[")
          : getShortcutKey("CtrlOrCmd+Shift+[")
      }`}
    >
      {SendToBackIcon}
    </button>
  );
};

export const BringToFrontControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionBringToFront);

  return (
    <button
      type="button"
      className="zIndexButton"
      onClick={(event) => updateData()}
      title={`${t("labels.bringToFront")} — ${
        isDarwin
          ? getShortcutKey("CtrlOrCmd+Alt+]")
          : getShortcutKey("CtrlOrCmd+Shift+]")
      }`}
    >
      {BringToFrontIcon}
    </button>
  );
};

// -----------------------------------------------------------------------------
// selection
// -----------------------------------------------------------------------------

export const DuplicateSelectionControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionDuplicateSelection);

  const isMobile = useStylesPanelMode() === "mobile";

  return (
    <IconButton
      type="button"
      icon={DuplicateIcon}
      title={`${t("labels.duplicateSelection")} — ${getShortcutKey(
        "CtrlOrCmd+D",
      )}`}
      aria-label={t("labels.duplicateSelection")}
      onClick={() => updateData()}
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
};

export const DeleteSelectedControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionDeleteSelected);

  const isMobile = useStylesPanelMode() === "mobile";

  return (
    <IconButton
      type="button"
      icon={TrashIcon}
      title={t("labels.delete")}
      aria-label={t("labels.delete")}
      onClick={() => updateData()}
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
};

export const HyperlinkControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = () => actionManager.executeInteractiveAction(actionLink);

  const selectedElements = getSelectedElements(elements, appState);

  return (
    <IconButton
      type="toggle"
      icon={LinkIcon}
      aria-label={t(
        getContextMenuLabel(getNonDeletedElements(elements), appState),
      )}
      title={`${
        isEmbeddableElement(elements[0])
          ? t("labels.link.labelEmbed")
          : t("labels.link.label")
      } - ${getShortcutKey("CtrlOrCmd+K")}`}
      onSelect={() => updateData()}
      checked={selectedElements.length === 1 && !!selectedElements[0].link}
    />
  );
};

export const CropEditorControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionToggleCropEditor);

  const label = t("helpDialog.cropStart");

  return (
    <IconButton
      type="button"
      icon={cropIcon}
      title={label}
      aria-label={label}
      onClick={() => updateData()}
    />
  );
};

export const LinearEditorControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionToggleLinearEditor);

  const selectedElement = app.scene.getSelectedElements({
    selectedElementIds: appState.selectedElementIds,
  })[0] as ExcalidrawLinearElement;

  if (!selectedElement) {
    return null;
  }

  const label = t(
    selectedElement.type === "arrow"
      ? "labels.lineEditor.editArrow"
      : "labels.lineEditor.edit",
  );
  return (
    <IconButton
      type="button"
      icon={lineEditorIcon}
      title={label}
      aria-label={label}
      onClick={() => updateData()}
    />
  );
};

export const TogglePolygonControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionTogglePolygon);

  const selectedElements = app.scene.getSelectedElements({
    selectedElementIds: appState.selectedElementIds,
  });

  if (
    selectedElements.length === 0 ||
    selectedElements.some(
      (element) =>
        !isLineElement(element) ||
        // only show polygon button if every selected element is already
        // a polygon, effectively showing this button only to allow for
        // disabling the polygon state
        !element.polygon ||
        element.points.length < 3,
    )
  ) {
    return null;
  }

  const allPolygon = selectedElements.every(
    (element) => isLineElement(element) && element.polygon,
  );

  const label = t(
    allPolygon
      ? "labels.polygon.breakPolygon"
      : "labels.polygon.convertToPolygon",
  );

  return (
    <IconButton
      type="toggle"
      icon={polygonIcon}
      title={label}
      aria-label={label}
      checked={allPolygon}
      onSelect={() => updateData()}
      style={{ marginLeft: "auto" }}
    />
  );
};
