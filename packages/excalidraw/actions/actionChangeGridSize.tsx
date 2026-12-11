import { CODES } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import { gridBoldLineIcon, gridSizeIcon } from "../components/icons";
import { stepGridSize, stepGridStep } from "../scene";

import { isAltShortcut, isGridSettingDisabled } from "./gridActionUtils";
import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

const changeGrid = (
  app: AppClassProperties,
  appState: AppState,
  changes: Partial<Pick<AppState, "gridSize" | "gridStep">>,
) =>
  isGridSettingDisabled(app)
    ? (false as const)
    : {
        appState: { ...appState, ...changes },
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      };

/** `GRID_SIZE_STEP` larger, up to `MAX_GRID_SIZE` (Alt+M) */
export const actionIncreaseGridSize = register({
  name: "increaseGridSize",
  label: "labels.increaseGridSize",
  icon: gridSizeIcon,
  keywords: ["grid", "size", "larger", "spacing"],
  viewMode: true,
  trackEvent: { category: "canvas" },
  perform: (elements, appState, _, app) =>
    changeGrid(app, appState, {
      gridSize: stepGridSize(appState.gridSize, 1),
    }),
  disabled: isGridSettingDisabled,
  keyTest: (event) => isAltShortcut(event, CODES.M),
});

/** `GRID_SIZE_STEP` smaller, down to `MIN_STEPPED_GRID_SIZE` (Alt+N) */
export const actionDecreaseGridSize = register({
  name: "decreaseGridSize",
  label: "labels.decreaseGridSize",
  icon: gridSizeIcon,
  keywords: ["grid", "size", "smaller", "spacing"],
  viewMode: true,
  trackEvent: { category: "canvas" },
  perform: (elements, appState, _, app) =>
    changeGrid(app, appState, {
      gridSize: stepGridSize(appState.gridSize, -1),
    }),
  disabled: isGridSettingDisabled,
  keyTest: (event) => isAltShortcut(event, CODES.N),
});

/** a bold line every one more grid line, up to `MAX_GRID_STEP` (Alt+.) */
export const actionIncreaseGridStep = register({
  name: "increaseGridStep",
  label: "labels.increaseGridStep",
  icon: gridBoldLineIcon,
  keywords: ["grid", "step", "bold", "major"],
  viewMode: true,
  trackEvent: { category: "canvas" },
  perform: (elements, appState, _, app) =>
    changeGrid(app, appState, {
      gridStep: stepGridStep(appState.gridStep, 1),
    }),
  disabled: isGridSettingDisabled,
  keyTest: (event) => isAltShortcut(event, CODES.PERIOD),
});

/** a bold line every one fewer grid line, down to `MIN_GRID_STEP` (Alt+,) */
export const actionDecreaseGridStep = register({
  name: "decreaseGridStep",
  label: "labels.decreaseGridStep",
  icon: gridBoldLineIcon,
  keywords: ["grid", "step", "bold", "major"],
  viewMode: true,
  trackEvent: { category: "canvas" },
  perform: (elements, appState, _, app) =>
    changeGrid(app, appState, {
      gridStep: stepGridStep(appState.gridStep, -1),
    }),
  disabled: isGridSettingDisabled,
  keyTest: (event) => isAltShortcut(event, CODES.COMMA),
});
