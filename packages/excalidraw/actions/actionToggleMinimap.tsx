import { CaptureUpdateAction } from "@excalidraw/history";

import { KEYS, matchKey } from "@excalidraw/common";

import { IconButton } from "../components/IconButton";
import { MINIMAP_MIN_EDITOR_HEIGHT } from "../components/Minimap/Minimap";
import { MinimapAnnouncementDot } from "../components/Minimap/MinimapAnnouncementDot";
import { Tooltip, hideTooltip } from "../components/Tooltip";
import { minimapIcon } from "../components/icons";
import { t } from "../i18n";

import { register } from "./register";

import type { AppClassProperties } from "../types";

const isMinimapAvailable = (height: number, app: AppClassProperties) =>
  app.isUIControlEnabled("minimap") &&
  app.editorInterface.formFactor !== "phone" &&
  height >= MINIMAP_MIN_EDITOR_HEIGHT &&
  app.isNavigationEnabled();

export const actionToggleMinimap = register({
  name: "minimap",
  label: "labels.minimap",
  icon: minimapIcon,
  keywords: ["map", "overview", "navigator", "navigation"],
  viewMode: true,
  navigation: true,
  trackEvent: {
    category: "canvas",
    predicate: (appState) => !appState.minimapEnabled,
  },
  perform(elements, appState) {
    return {
      appState: {
        ...appState,
        minimapEnabled: !this.checked!(appState),
      },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  checked: (appState) => appState.minimapEnabled,
  predicate: (_elements, appState, _appProps, app) =>
    isMinimapAvailable(appState.height, app),

  keyTest: (event, appState, _elements, app) =>
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.repeat &&
    matchKey(event, KEYS.M) &&
    isMinimapAvailable(appState.height, app),

  PanelComponent: ({ appState, updateData, app }) => {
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
              updateData(null);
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
  },
});
