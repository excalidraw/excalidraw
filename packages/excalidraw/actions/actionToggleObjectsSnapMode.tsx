import { CODES, KEYS } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import { magnetIcon } from "../components/icons";
import { isGridModeEnabled } from "../snapping";

import { register } from "./register";

export const actionToggleObjectsSnapMode = register({
  name: "objectsSnapMode",
  label: "buttons.objectsSnapMode",
  icon: magnetIcon,
  viewMode: false,
  trackEvent: {
    category: "canvas",
    predicate: (appState) => !appState.objectsSnapModeEnabled,
  },
  perform(elements, appState, _, app) {
    const objectsSnapModeEnabled = !this.checked!(appState);
    return {
      appState: {
        ...appState,
        objectsSnapModeEnabled,
        // object snapping and a snapping grid exclude each other: the grid
        // stops snapping, but stays shown
        gridSnapEnabled:
          objectsSnapModeEnabled && isGridModeEnabled(app)
            ? false
            : appState.gridSnapEnabled,
      },
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    };
  },
  checked: (appState) => appState.objectsSnapModeEnabled,
  predicate: (elements, appState, appProps) => {
    return typeof appProps.objectsSnapModeEnabled === "undefined";
  },
  keyTest: (event) =>
    !event[KEYS.CTRL_OR_CMD] && event.altKey && event.code === CODES.S,
});
