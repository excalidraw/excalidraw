import { getEllipseArc, isEllipseArcElement } from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { Radians } from "@excalidraw/math";

import { arcSweepIcon } from "../components/icons";

import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

// how much of the ellipse is left: clearly a slice, with both of its sides
// well apart to be dragged
const PIE_SLICE_SWEEP = (0.35 * Math.PI * 2) as Radians;

/**
 * The selected ellipse, if it's all that's selected (with its label, if it
 * has one), and whole.
 */
const getSelectedWholeEllipse = (
  appState: Readonly<Pick<AppState, "selectedElementIds">>,
  app: AppClassProperties,
) => {
  const selectedElements = app.scene.getSelectedElements({
    selectedElementIds: appState.selectedElementIds,
  });
  const [element] = selectedElements;

  return selectedElements.length === 1 &&
    element.type === "ellipse" &&
    !isEllipseArcElement(element) &&
    !element.locked
    ? element
    : null;
};

export const actionConvertToPieSlice = register({
  name: "convertToPieSlice",
  label: "labels.convertToPieSlice",
  icon: arcSweepIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  keywords: ["arc", "wedge", "sector", "chart", "partial", "circle", "ellipse"],
  predicate: (elements, appState, _, app) =>
    !!getSelectedWholeEllipse(appState, app),
  perform(elements, appState, _, app) {
    const ellipse = getSelectedWholeEllipse(appState, app);
    if (!ellipse) {
      return false;
    }
    app.ellipseArc.setArc(
      ellipse,
      {
        // (a whole ellipse may have one from when it was a slice before)
        start: getEllipseArc(ellipse).start,
        sweep: PIE_SLICE_SWEEP,
      },
      new Map(),
    );

    return { captureUpdate: CaptureUpdateAction.IMMEDIATELY };
  },
});
