import { CaptureUpdateAction } from "@excalidraw/history";

import { arrangeIcon } from "../components/icons";
import { canAutoLayout } from "../diagram/autoLayout";

import { register } from "./register";

export const actionAutoLayout = register({
  name: "autoLayout",
  label: "labels.autoLayout",
  icon: arrangeIcon,
  keywords: ["tidy", "flowchart", "layout", "arrange"],
  trackEvent: { category: "element" },
  predicate: (_elements, appState, _appProps, app) =>
    !appState.viewModeEnabled &&
    app.isInteractionEnabled() &&
    canAutoLayout(app.scene.getSelectedElements(appState), app.scene),
  perform: (_elements, appState, _value, app) => {
    if (
      appState.viewModeEnabled ||
      !app.isInteractionEnabled() ||
      !canAutoLayout(app.scene.getSelectedElements(appState), app.scene)
    ) {
      return false;
    }
    return {
      appState: {
        openDialog: { name: "autoLayout" },
        theme: appState.theme,
        zenModeEnabled: appState.zenModeEnabled,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    };
  },
});
