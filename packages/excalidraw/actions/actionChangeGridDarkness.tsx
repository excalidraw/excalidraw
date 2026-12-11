import { CODES } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import { gridDarknessIcon } from "../components/icons";
import { stepGridDarkness } from "../scene";

import { isAltShortcut, isGridSettingDisabled } from "./gridActionUtils";
import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

const changeGridDarkness = (
  appState: AppState,
  app: AppClassProperties,
  direction: 1 | -1,
) =>
  isGridSettingDisabled(app)
    ? (false as const)
    : {
        appState: {
          ...appState,
          gridDarkness: stepGridDarkness(appState.gridDarkness, direction),
        },
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };

/** one `GRID_DARKNESS_STEP` darker, up to `MAX_GRID_DARKNESS` (Alt+K) */
export const actionIncreaseGridDarkness = register({
  name: "increaseGridDarkness",
  label: "labels.increaseGridDarkness",
  icon: gridDarknessIcon,
  keywords: ["grid", "darker", "contrast"],
  viewMode: true,
  trackEvent: { category: "canvas" },
  perform: (elements, appState, _, app) => changeGridDarkness(appState, app, 1),
  disabled: isGridSettingDisabled,
  keyTest: (event) => isAltShortcut(event, CODES.K),
});

/** one `GRID_DARKNESS_STEP` lighter, down to `MIN_GRID_DARKNESS` (Alt+J) */
export const actionDecreaseGridDarkness = register({
  name: "decreaseGridDarkness",
  label: "labels.decreaseGridDarkness",
  icon: gridDarknessIcon,
  keywords: ["grid", "lighter", "contrast"],
  viewMode: true,
  trackEvent: { category: "canvas" },
  perform: (elements, appState, _, app) =>
    changeGridDarkness(appState, app, -1),
  disabled: isGridSettingDisabled,
  keyTest: (event) => isAltShortcut(event, CODES.J),
});
