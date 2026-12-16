import {
  DEFAULT_CANVAS_BACKGROUND_PICKS,
  MAX_ZOOM,
  MIN_ZOOM,
  MOBILE_ACTION_BUTTON_BG,
} from "@excalidraw/common";

import { HistoryChangedEvent } from "@excalidraw/history";

import { actionToggleMinimap } from "../../actions/actionToggleMinimap";
import { actionFinalize } from "../../actions/actionFinalize";
import { actionRedo, actionUndo } from "../../actions/actionHistory";
import {
  actionChangeViewBackgroundColor,
  actionResetZoom,
  actionZoomIn,
  actionZoomOut,
} from "../../actions/actionCanvas";
import { useUIAppState } from "../../context/ui-appState";
import { useAppStateValue } from "../../hooks/useAppStateValue";
import { useEmitter } from "../../hooks/useEmitter";
import { t } from "../../i18n";
import { getShortcutKey } from "../../shortcut";
import {
  useApp,
  useExcalidrawActionManager,
  useStylesPanelMode,
} from "../App.context";
import { ColorPicker } from "../ColorPicker/ColorPicker";
import { IconButton } from "../IconButton";
import { MinimapAnnouncementDot } from "../Minimap/MinimapAnnouncementDot";
import { Tooltip, hideTooltip } from "../Tooltip";
import {
  RedoIcon,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
  done,
  minimapIcon,
} from "../icons";

import type { AppState } from "../../types";
import type { ActionControlProps } from "../ActionControl";

export const CanvasBackgroundColorControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const elements = app.scene.getElementsIncludingDeleted();
  const updateData = (value?: Partial<AppState>) =>
    actionManager.executeInteractiveAction(
      actionChangeViewBackgroundColor,
      value,
    );

  // FIXME move me to src/components/mainMenu/DefaultItems.tsx
  return (
    <ColorPicker
      palette={null}
      topPicks={DEFAULT_CANVAS_BACKGROUND_PICKS}
      label={t("labels.canvasBackground")}
      type="canvasBackground"
      color={appState.viewBackgroundColor}
      onChange={(color) => updateData({ viewBackgroundColor: color })}
      data-testid="canvas-background-picker"
      elements={elements}
      appState={appState}
      updateData={updateData}
    />
  );
};

export const UndoControl = ({ data }: ActionControlProps) => {
  const { history } = useApp();
  const actionManager = useExcalidrawActionManager();
  const updateData = () => actionManager.executeInteractiveAction(actionUndo);

  const { isUndoStackEmpty } = useEmitter<HistoryChangedEvent>(
    history.onHistoryChangedEmitter,
    new HistoryChangedEvent(history.isUndoStackEmpty, history.isRedoStackEmpty),
  );
  const isMobile = useStylesPanelMode() === "mobile";

  return (
    <IconButton
      type="button"
      icon={UndoIcon}
      aria-label={t("buttons.undo")}
      onClick={() => updateData()}
      size={data?.size || "medium"}
      disabled={isUndoStackEmpty}
      data-testid="button-undo"
      style={{
        ...(isMobile ? MOBILE_ACTION_BUTTON_BG : {}),
      }}
    />
  );
};

export const RedoControl = ({ data }: ActionControlProps) => {
  const { history } = useApp();
  const actionManager = useExcalidrawActionManager();
  const updateData = () => actionManager.executeInteractiveAction(actionRedo);

  const { isRedoStackEmpty } = useEmitter(
    history.onHistoryChangedEmitter,
    new HistoryChangedEvent(history.isUndoStackEmpty, history.isRedoStackEmpty),
  );
  const isMobile = useStylesPanelMode() === "mobile";

  return (
    <IconButton
      type="button"
      icon={RedoIcon}
      aria-label={t("buttons.redo")}
      onClick={() => updateData()}
      size={data?.size || "medium"}
      disabled={isRedoStackEmpty}
      data-testid="button-redo"
      style={{
        ...(isMobile ? MOBILE_ACTION_BUTTON_BG : {}),
      }}
    />
  );
};

export const FinalizeControl = ({ data }: ActionControlProps) => {
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionFinalize);

  return (
    <IconButton
      type="button"
      icon={done}
      title={t("buttons.done")}
      aria-label={t("buttons.done")}
      onClick={() => updateData()}
      visible={appState.multiElement != null}
      size={data?.size || "medium"}
      style={{ pointerEvents: "all" }}
    />
  );
};

export const ZoomInControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () => actionManager.executeInteractiveAction(actionZoomIn);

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
          updateData();
        }}
      />
    </Tooltip>
  );
};

export const ZoomOutControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionZoomOut);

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
          updateData();
        }}
      />
    </Tooltip>
  );
};

export const ResetZoomControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionResetZoom);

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
          updateData();
        }}
      >
        {(zoomValue * 100).toFixed(0)}%
      </IconButton>
    </Tooltip>
  );
};

export const MinimapToggleControl = () => {
  const app = useApp();
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionToggleMinimap);

  return (
    <>
      <Tooltip label={t("labels.minimap")} delay>
        <IconButton
          type="toggle"
          className="minimap-toggle-button"
          icon={minimapIcon}
          aria-label={t("labels.minimap")}
          checked={appState.minimapEnabled}
          onSelect={() => {
            // the tooltip would cover the minimap being opened
            if (!appState.minimapEnabled) {
              hideTooltip();
            }
            updateData();
          }}
          data-testid="button-minimap"
        />
      </Tooltip>
      <MinimapAnnouncementDot
        app={app}
        minimapEnabled={appState.minimapEnabled}
      />
    </>
  );
};
