import {
  DEFAULT_ELLIPSE_ARC_START,
  isEllipseArcElement,
} from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { Radians } from "@excalidraw/math";
import type {
  ExcalidrawEllipseElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { setEllipseArc } from "../components/App.ellipseArc";
import { arcSweepIcon } from "../components/icons";

import { register } from "./register";

import type { AppClassProperties, AppState } from "../types";

// how much of the ellipse is left: clearly a slice, with both of its sides
// well apart to be dragged
const PIE_SLICE_SWEEP = (0.35 * Math.PI * 2) as Radians;

const isWholeEllipse = (
  element: NonDeletedExcalidrawElement,
): element is NonDeletedExcalidrawElement & ExcalidrawEllipseElement =>
  element.type === "ellipse" &&
  !isEllipseArcElement(element) &&
  !element.locked;

/** the selected ellipses, if they're all that's selected, and all whole */
const getSelectedWholeEllipses = (
  appState: Readonly<Pick<AppState, "selectedElementIds">>,
  app: AppClassProperties,
) => {
  const selectedElements = app.scene.getSelectedElements({
    selectedElementIds: appState.selectedElementIds,
  });

  return selectedElements.every(isWholeEllipse) ? selectedElements : [];
};

export const actionConvertToPieSlice = register({
  name: "convertToPieSlice",
  label: "labels.convertToPieSlice",
  icon: arcSweepIcon,
  viewMode: false,
  trackEvent: { category: "element" },
  keywords: ["arc", "wedge", "sector", "chart", "partial", "circle", "ellipse"],
  predicate: (elements, appState, _, app) =>
    getSelectedWholeEllipses(appState, app).length > 0,
  perform(elements, appState, _, app) {
    for (const ellipse of getSelectedWholeEllipses(appState, app)) {
      setEllipseArc(
        ellipse,
        {
          // (a whole ellipse may have one from when it was a slice before)
          start: ellipse.arc?.start ?? DEFAULT_ELLIPSE_ARC_START,
          sweep: PIE_SLICE_SWEEP,
        },
        app,
        new Map(),
      );
    }

    return { captureUpdate: CaptureUpdateAction.IMMEDIATELY };
  },
});
