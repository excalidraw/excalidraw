import {
  DEFAULT_ELLIPSE_ARC_START,
  getBoundTextElement,
  isArrowElement,
  normalizeEllipseArc,
  reanchorBindingsToOutline,
  redrawTextBoundingBox,
  updateBindings,
} from "@excalidraw/element";

import type { Radians } from "@excalidraw/math";

import type {
  ExcalidrawEllipseElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import type { Scene } from "@excalidraw/element";

import { arcStartIcon, arcSweepIcon } from "../icons";

import DragInput from "./DragInput";
import { getStepSizedValue } from "./utils";

import type { DragInputCallbackType } from "./DragInput";
import type { AppState } from "../../types";

interface ArcProps {
  element: NonDeletedExcalidrawElement;
  scene: Scene;
  appState: AppState;
  property: "arcSweep" | "arcStart";
}

const FULL_TURN = Math.PI * 2;
// how far a drag with the step modifier held moves the value at a time
const STEP_SIZE = 5;
// the smallest sweep the input can show
const MIN_SWEEP = 0.01;

const round = (value: number) => Math.round(value * 100) / 100;

/** an ellipse's arc, the whole ellipse being one from 12 o'clock all around */
const getArc = (element: ExcalidrawEllipseElement) =>
  element.arc ?? {
    start: DEFAULT_ELLIPSE_ARC_START,
    sweep: FULL_TURN as Radians,
  };

/**
 * The arc as the inputs show it, both in percent of a full turn: one wedge
 * then starts where the one before it ends, at that one's start plus sweep.
 * The start counts from 12 o'clock, as on a pie chart (the element's own
 * counts from 3 o'clock).
 */
const getArcValue = (
  element: ExcalidrawEllipseElement,
  property: ArcProps["property"],
) => {
  const { start, sweep } = getArc(element);
  if (property === "arcSweep") {
    return round((sweep / FULL_TURN) * 100);
  }
  const fromTop =
    (((start - DEFAULT_ELLIPSE_ARC_START) % FULL_TURN) + FULL_TURN) % FULL_TURN;
  // a start a hair short of a full turn is one at 0
  return round((fromTop / FULL_TURN) * 100) % 100;
};

const handleArcChange: DragInputCallbackType<ArcProps["property"]> = ({
  accumulatedChange,
  originalElements,
  originalElementsMap,
  shouldChangeByStepSize,
  nextValue,
  property,
  scene,
  app,
}) => {
  const origElement = originalElements[0];
  const latestElement =
    origElement && scene.getNonDeletedElementsMap().get(origElement.id);
  if (origElement?.type !== "ellipse" || latestElement?.type !== "ellipse") {
    return;
  }

  let value =
    nextValue ??
    getArcValue(origElement, property) + Math.round(accumulatedChange);
  if (nextValue === undefined && shouldChangeByStepSize) {
    value = getStepSizedValue(value, STEP_SIZE);
  }
  if (!Number.isFinite(value)) {
    return;
  }

  // the property that isn't changing keeps its exact value, not the rounded
  // one its input shows
  const arc = getArc(origElement);
  scene.mutateElement(latestElement, {
    // the whole ellipse from 12 o'clock leaves no arc. From another start
    // the arc stays, for a sweep of 100% not to lose the start.
    arc: normalizeEllipseArc(
      property === "arcSweep"
        ? {
            ...arc,
            sweep:
              (Math.min(Math.max(value, MIN_SWEEP), 100) / 100) * FULL_TURN,
          }
        : {
            ...arc,
            start: DEFAULT_ELLIPSE_ARC_START + (value / 100) * FULL_TURN,
          },
    ),
  });
  // a wedge's label follows the middle of its arc, and is back inside once
  // the ellipse is whole
  const boundText = getBoundTextElement(
    latestElement,
    scene.getNonDeletedElementsMap(),
  );
  if (boundText) {
    redrawTextBoundingBox(
      boundText,
      latestElement,
      scene,
      app.renderEnvironment,
    );
  }
  // Arrows bound to a part of the outline that's now gone move to what's
  // drawn. They do from where they were bound as the change began, for them
  // to be back there when a drag returns to where it started.
  const elementsMap = scene.getNonDeletedElementsMap();
  for (const { id } of latestElement.boundElements ?? []) {
    const arrow = elementsMap.get(id);
    const original = originalElementsMap.get(id);
    if (isArrowElement(arrow) && isArrowElement(original)) {
      // (only the ends bound to this ellipse: the other may have changed
      // meanwhile, for a reason of its own)
      for (const end of ["startBinding", "endBinding"] as const) {
        if (
          arrow[end]?.elementId === latestElement.id &&
          original[end]?.elementId === latestElement.id
        ) {
          scene.mutateElement(arrow, { [end]: original[end] });
        }
      }
    }
  }
  reanchorBindingsToOutline(latestElement, scene, app.state.zoom, true);
  updateBindings(latestElement, scene, app.state, {
    renderEnvironment: app.renderEnvironment,
  });
};

/**
 * How much of an ellipse is drawn (`arcSweep`) and from where (`arcStart`,
 * clockwise from 12 o'clock), both in percent of the whole ellipse.
 */
const Arc = ({ element, scene, appState, property }: ArcProps) => {
  if (element.type !== "ellipse") {
    return null;
  }

  return (
    <DragInput
      label={property === "arcSweep" ? "Sweep" : "Start"}
      icon={property === "arcSweep" ? arcSweepIcon : arcStartIcon}
      value={getArcValue(element, property)}
      unit="%"
      elements={[element]}
      dragInputCallback={handleArcChange}
      scene={scene}
      appState={appState}
      property={property}
    />
  );
};

export default Arc;
