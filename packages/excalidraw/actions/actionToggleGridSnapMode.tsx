import { CODES } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import { gridSnapIcon } from "../components/icons";

import { isAltShortcut, isGridSettingDisabled } from "./gridActionUtils";
import { register } from "./register";

/**
 * Snapping to the grid, separate from showing it (`gridModeEnabled`). Grid
 * snapping and object snapping exclude each other: turning grid snapping on
 * turns object snapping off.
 *
 * Disabled while the grid is hidden (shown, but does nothing): the setting
 * is kept, and applies again once the grid is shown.
 */
export const actionToggleGridSnapMode = register({
  name: "gridSnapMode",
  icon: gridSnapIcon,
  keywords: ["snap", "grid", "magnet"],
  label: "labels.gridSnapMode",
  viewMode: false,
  trackEvent: {
    category: "canvas",
    predicate: (appState) => !appState.gridSnapEnabled,
  },
  perform(elements, appState, _, app) {
    if (isGridSettingDisabled(app)) {
      return false;
    }
    const gridSnapEnabled = !this.checked!(appState);
    return {
      appState: {
        ...appState,
        gridSnapEnabled,
        objectsSnapModeEnabled: gridSnapEnabled
          ? false
          : appState.objectsSnapModeEnabled,
      },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  checked: (appState) => appState.gridSnapEnabled,
  disabled: isGridSettingDisabled,
  keyTest: (event) => isAltShortcut(event, CODES.G),
});
