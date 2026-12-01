import { MOBILE_ACTION_BUTTON_BG, isDarwin } from "@excalidraw/common";

import { isEmbeddableElement, isLineElement } from "@excalidraw/element";

import { t } from "../../i18n";
import { getShortcutKey } from "../../shortcut";
import {
  useCommand,
  useEditorState,
  useExecuteCommand,
  useElementsGetter,
  useSelection,
  useStylesPanelMode,
} from "../../headless";
import { IconButton } from "../../ui/IconButton";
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

import type { BuiltinActionName } from "../../actions/types";
import type { JSX } from "react";

// -----------------------------------------------------------------------------
// layers (z-index)
// -----------------------------------------------------------------------------

const ZIndexButton = ({
  name,
  icon,
  title,
}: {
  name: BuiltinActionName;
  icon: JSX.Element;
  title: string;
}) => {
  const execute = useExecuteCommand(name);
  return (
    <button
      type="button"
      className="zIndexButton"
      onClick={() => execute(null)}
      title={title}
    >
      {icon}
    </button>
  );
};

export const SendBackwardControl = () => (
  <ZIndexButton
    name="sendBackward"
    icon={SendBackwardIcon}
    title={`${t("labels.sendBackward")} — ${getShortcutKey("CtrlOrCmd+[")}`}
  />
);

export const BringForwardControl = () => (
  <ZIndexButton
    name="bringForward"
    icon={BringForwardIcon}
    title={`${t("labels.bringForward")} — ${getShortcutKey("CtrlOrCmd+]")}`}
  />
);

export const SendToBackControl = () => (
  <ZIndexButton
    name="sendToBack"
    icon={SendToBackIcon}
    title={`${t("labels.sendToBack")} — ${
      isDarwin
        ? getShortcutKey("CtrlOrCmd+Alt+[")
        : getShortcutKey("CtrlOrCmd+Shift+[")
    }`}
  />
);

export const BringToFrontControl = () => (
  <ZIndexButton
    name="bringToFront"
    icon={BringToFrontIcon}
    title={`${t("labels.bringToFront")} — ${
      isDarwin
        ? getShortcutKey("CtrlOrCmd+Alt+]")
        : getShortcutKey("CtrlOrCmd+Shift+]")
    }`}
  />
);

// -----------------------------------------------------------------------------
// align & distribute & group
// -----------------------------------------------------------------------------

/**
 * A selection command button, hidden while the command is disabled.
 */
const SelectionCommandButton = ({
  name,
  icon,
  label,
  shortcut,
}: {
  name: BuiltinActionName;
  icon: JSX.Element;
  label: string;
  shortcut?: string;
}) => {
  const command = useCommand(name);
  const { hasSelection } = useSelection();
  return (
    <IconButton
      hidden={!command.enabled}
      type="button"
      icon={icon}
      onClick={() => command.execute(null)}
      title={shortcut ? `${label} — ${getShortcutKey(shortcut)}` : label}
      aria-label={label}
      visible={hasSelection}
    />
  );
};

export const AlignTopControl = () => (
  <SelectionCommandButton
    name="alignTop"
    icon={AlignTopIcon}
    label={t("labels.alignTop")}
    shortcut="CtrlOrCmd+Shift+Up"
  />
);

export const AlignBottomControl = () => (
  <SelectionCommandButton
    name="alignBottom"
    icon={AlignBottomIcon}
    label={t("labels.alignBottom")}
    shortcut="CtrlOrCmd+Shift+Down"
  />
);

export const AlignLeftControl = () => (
  <SelectionCommandButton
    name="alignLeft"
    icon={AlignLeftIcon}
    label={t("labels.alignLeft")}
    shortcut="CtrlOrCmd+Shift+Left"
  />
);

export const AlignRightControl = () => (
  <SelectionCommandButton
    name="alignRight"
    icon={AlignRightIcon}
    label={t("labels.alignRight")}
    shortcut="CtrlOrCmd+Shift+Right"
  />
);

export const AlignVerticallyCenteredControl = () => (
  <SelectionCommandButton
    name="alignVerticallyCentered"
    icon={CenterVerticallyIcon}
    label={t("labels.centerVertically")}
  />
);

export const AlignHorizontallyCenteredControl = () => (
  <SelectionCommandButton
    name="alignHorizontallyCentered"
    icon={CenterHorizontallyIcon}
    label={t("labels.centerHorizontally")}
  />
);

export const DistributeHorizontallyControl = () => (
  <SelectionCommandButton
    name="distributeHorizontally"
    icon={DistributeHorizontallyIcon}
    label={t("labels.distributeHorizontally")}
    shortcut="Alt+H"
  />
);

export const DistributeVerticallyControl = () => (
  <SelectionCommandButton
    name="distributeVertically"
    icon={DistributeVerticallyIcon}
    label={t("labels.distributeVertically")}
    shortcut="Alt+V"
  />
);

export const GroupControl = () => {
  const theme = useEditorState((state) => state.theme);
  return (
    <SelectionCommandButton
      name="group"
      icon={<GroupIcon theme={theme} />}
      label={t("labels.group")}
      shortcut="CtrlOrCmd+G"
    />
  );
};

export const UngroupControl = () => {
  const theme = useEditorState((state) => state.theme);
  return (
    <SelectionCommandButton
      name="ungroup"
      icon={<UngroupIcon theme={theme} />}
      label={t("labels.ungroup")}
      shortcut="CtrlOrCmd+Shift+G"
    />
  );
};

// -----------------------------------------------------------------------------
// duplicate & delete
// -----------------------------------------------------------------------------

const SelectionActionButton = ({
  name,
  icon,
  title,
  label,
}: {
  name: BuiltinActionName;
  icon: JSX.Element;
  title: string;
  label: string;
}) => {
  const execute = useExecuteCommand(name);
  const isMobile = useStylesPanelMode() === "mobile";
  const openPopup = useEditorState((state) => state.openPopup);
  const { hasSelection } = useSelection();

  return (
    <IconButton
      type="button"
      icon={icon}
      title={title}
      aria-label={label}
      onClick={() => execute(null)}
      disabled={!hasSelection}
      style={{
        ...(isMobile && openPopup !== "compactOtherProperties"
          ? MOBILE_ACTION_BUTTON_BG
          : {}),
      }}
    />
  );
};

export const DuplicateSelectionControl = () => (
  <SelectionActionButton
    name="duplicateSelection"
    icon={DuplicateIcon}
    title={`${t("labels.duplicateSelection")} — ${getShortcutKey(
      "CtrlOrCmd+D",
    )}`}
    label={t("labels.duplicateSelection")}
  />
);

export const DeleteSelectedControl = () => (
  <SelectionActionButton
    name="deleteSelectedElements"
    icon={TrashIcon}
    title={t("labels.delete")}
    label={t("labels.delete")}
  />
);

// -----------------------------------------------------------------------------
// per-element
// -----------------------------------------------------------------------------

export const HyperlinkControl = () => {
  const execute = useExecuteCommand("hyperlink");
  const { selectedElements } = useSelection();
  const { getElementsIncludingDeleted } = useElementsGetter();

  const label = t(
    isEmbeddableElement(selectedElements[0])
      ? "labels.link.editEmbed"
      : selectedElements[0]?.link
      ? "labels.link.edit"
      : "labels.link.create",
  );

  return (
    <IconButton
      type="toggle"
      icon={LinkIcon}
      aria-label={label}
      title={`${
        isEmbeddableElement(getElementsIncludingDeleted()[0])
          ? t("labels.link.labelEmbed")
          : t("labels.link.label")
      } - ${getShortcutKey("CtrlOrCmd+K")}`}
      onSelect={() => execute(null)}
      checked={selectedElements.length === 1 && !!selectedElements[0].link}
    />
  );
};

export const CropEditorControl = () => {
  const execute = useExecuteCommand("cropEditor");
  const label = t("helpDialog.cropStart");

  return (
    <IconButton
      type="button"
      icon={cropIcon}
      title={label}
      aria-label={label}
      onClick={() => execute(null)}
    />
  );
};

export const LinearEditorControl = () => {
  const execute = useExecuteCommand("toggleLinearEditor");
  const selectedElement = useSelection().selectedElements[0];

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
      onClick={() => execute(null)}
    />
  );
};

export const TogglePolygonControl = () => {
  const execute = useExecuteCommand("togglePolygon");
  const { selectedElements } = useSelection();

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
      onSelect={() => execute(null)}
      style={{ marginLeft: "auto" }}
    />
  );
};
