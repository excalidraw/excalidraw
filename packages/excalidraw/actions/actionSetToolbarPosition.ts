import { CaptureUpdateAction } from "@excalidraw/history";

import { TOOLBAR_POSITIONS } from "../appState";

import { register } from "./register";

import type { ToolbarPosition } from "../types";

/**
 * Docks the main toolbar to the given editor edge (the action's value).
 * Not undoable — it's a UI preference, not a scene change.
 */
export const actionSetToolbarPosition = register<ToolbarPosition>({
  name: "setToolbarPosition",
  label: "labels.toolbarPosition",
  viewMode: false,
  trackEvent: { category: "toolbar", action: "position" },
  perform(elements, appState, value) {
    if (!value || !TOOLBAR_POSITIONS.includes(value)) {
      return false;
    }
    return {
      appState: { ...appState, toolbarPosition: value },
      captureUpdate: CaptureUpdateAction.NEVER,
    };
  },
  predicate: (elements, appState, appProps, app) =>
    app.isDefaultUIEnabled() &&
    app.props.UIOptions.toolbar?.movable !== false &&
    // phones have their own toolbar
    app.editorInterface.formFactor !== "phone" &&
    !appState.viewModeEnabled,
});
