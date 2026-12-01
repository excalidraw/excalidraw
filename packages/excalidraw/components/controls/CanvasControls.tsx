import {
  MAX_ZOOM,
  MIN_ZOOM,
  MOBILE_ACTION_BUTTON_BG,
} from "@excalidraw/common";

import { t } from "../../i18n";
import { getShortcutKey } from "../../shortcut";
import { useExecuteCommand, useEditorState, useHistory } from "../../headless";
import { useStylesPanelMode } from "../App.context";
import { useAppStateValue } from "../../hooks/useAppStateValue";
import { IconButton } from "../../ui/IconButton";
import { MinimapAnnouncementDot } from "../Minimap/MinimapAnnouncementDot";
import { Tooltip, hideTooltip } from "../../ui/Tooltip";
import {
  RedoIcon,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
  done,
  minimapIcon,
} from "../icons";

import type { IconButtonSize } from "../../ui/IconButton";

type SizedControlProps = { data?: { size?: IconButtonSize } };

// -----------------------------------------------------------------------------
// history
// -----------------------------------------------------------------------------

export const UndoControl = ({ data }: SizedControlProps) => {
  const execute = useExecuteCommand("undo");
  const { canUndo } = useHistory();
  const isMobile = useStylesPanelMode() === "mobile";

  return (
    <IconButton
      type="button"
      icon={UndoIcon}
      aria-label={t("buttons.undo")}
      onClick={() => execute()}
      size={data?.size || "medium"}
      disabled={!canUndo}
      data-testid="button-undo"
      style={{
        ...(isMobile ? MOBILE_ACTION_BUTTON_BG : {}),
      }}
    />
  );
};

export const RedoControl = ({ data }: SizedControlProps) => {
  const execute = useExecuteCommand("redo");
  const { canRedo } = useHistory();
  const isMobile = useStylesPanelMode() === "mobile";

  return (
    <IconButton
      type="button"
      icon={RedoIcon}
      aria-label={t("buttons.redo")}
      onClick={() => execute()}
      size={data?.size || "medium"}
      disabled={!canRedo}
      data-testid="button-redo"
      style={{
        ...(isMobile ? MOBILE_ACTION_BUTTON_BG : {}),
      }}
    />
  );
};

/** finishes the multi-point element being drawn */
export const FinalizeControl = ({ data }: SizedControlProps) => {
  const execute = useExecuteCommand("finalize");
  const isDrawingMultiElement = useEditorState(
    (state) => state.multiElement != null,
  );

  return (
    <IconButton
      type="button"
      icon={done}
      title={t("buttons.done")}
      aria-label={t("buttons.done")}
      // NOTE the click event is passed on as the command's data, as the
      // legacy PanelComponent did (`onClick={updateData}`)
      onClick={(event) => execute(event)}
      visible={isDrawingMultiElement}
      size={data?.size || "medium"}
      style={{ pointerEvents: "all" }}
    />
  );
};

// -----------------------------------------------------------------------------
// zoom
// -----------------------------------------------------------------------------

export const ZoomInControl = () => {
  const execute = useExecuteCommand("zoomIn");
  const zoomValue = useAppStateValue((appState) => appState.zoom.value);
  return (
    <Tooltip
      label={`${t("buttons.zoomIn")} — ${getShortcutKey("CtrlOrCmd++")}`}
      className="zoom-in-button-wrapper"
      delay
    >
      <IconButton
        type="button"
        className="zoom-in-button zoom-button"
        icon={ZoomInIcon}
        aria-label={t("buttons.zoomIn")}
        // the shortcut used to reach AT via the (now removed) native title
        aria-keyshortcuts={getShortcutKey("CtrlOrCmd++")}
        disabled={zoomValue >= MAX_ZOOM}
        onClick={() => {
          execute(null);
        }}
      />
    </Tooltip>
  );
};

export const ZoomOutControl = () => {
  const execute = useExecuteCommand("zoomOut");
  const zoomValue = useAppStateValue((appState) => appState.zoom.value);
  return (
    <Tooltip
      label={`${t("buttons.zoomOut")} — ${getShortcutKey("CtrlOrCmd+-")}`}
      className="zoom-out-button-wrapper"
      delay
    >
      <IconButton
        type="button"
        className="zoom-out-button zoom-button"
        icon={ZoomOutIcon}
        aria-label={t("buttons.zoomOut")}
        // the shortcut used to reach AT via the (now removed) native title
        aria-keyshortcuts={getShortcutKey("CtrlOrCmd+-")}
        disabled={zoomValue <= MIN_ZOOM}
        onClick={() => {
          execute(null);
        }}
      />
    </Tooltip>
  );
};

export const ResetZoomControl = () => {
  const execute = useExecuteCommand("resetZoom");
  const zoomValue = useAppStateValue((appState) => appState.zoom.value);
  return (
    <Tooltip
      label={t("buttons.resetZoom")}
      style={{ height: "100%" }}
      className="reset-zoom-button-wrapper"
      delay
    >
      <IconButton
        type="button"
        className="reset-zoom-button zoom-button"
        aria-label={t("buttons.resetZoom")}
        onClick={() => {
          execute(null);
        }}
      >
        {(zoomValue * 100).toFixed(0)}%
      </IconButton>
    </Tooltip>
  );
};

// -----------------------------------------------------------------------------
// minimap
// -----------------------------------------------------------------------------

export const MinimapToggleControl = () => {
  const execute = useExecuteCommand("minimap");
  const minimapEnabled = useEditorState((state) => state.minimapEnabled);

  return (
    <>
      <Tooltip label={t("labels.minimap")} delay>
        <IconButton
          type="toggle"
          className="minimap-toggle-button"
          icon={minimapIcon}
          aria-label={t("labels.minimap")}
          checked={minimapEnabled}
          onSelect={() => {
            // the tooltip would cover the minimap being opened
            if (!minimapEnabled) {
              hideTooltip();
            }
            execute(null);
          }}
          data-testid="button-minimap"
        />
      </Tooltip>
      <MinimapAnnouncementDot minimapEnabled={minimapEnabled} />
    </>
  );
};
