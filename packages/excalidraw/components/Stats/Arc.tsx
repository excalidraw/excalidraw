import {
  DEFAULT_ELLIPSE_ARC_START,
  normalizeEllipseArc,
} from "@excalidraw/element";

import type { Radians } from "@excalidraw/math";

import type {
  ExcalidrawEllipseElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import type { Scene } from "@excalidraw/element";

import { atom, useAtom } from "../../editor-jotai";
import { t } from "../../i18n";
import { setEllipseArc } from "../App.ellipseArc";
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
// the smallest sweep the input can show
const MIN_SWEEP = 0.01;

/**
 * What the inputs count in: percent of a full turn, or degrees. Clicking an
 * input's icon switches both of them, until the editor is reloaded.
 */
const ARC_UNITS = {
  percent: {
    symbol: "%",
    fullTurn: 100,
    // how far a drag with the step modifier held moves the value at a time
    stepSize: 5,
  },
  degrees: { symbol: "°", fullTurn: 360, stepSize: 15 },
} as const;

type ArcUnit = keyof typeof ARC_UNITS;

const arcUnitAtom = atom<ArcUnit>("percent");

const round = (value: number) => Math.round(value * 100) / 100;

/** an ellipse's arc, the whole ellipse being one from 12 o'clock all around */
const getArc = (element: ExcalidrawEllipseElement) =>
  element.arc ?? {
    start: DEFAULT_ELLIPSE_ARC_START,
    sweep: FULL_TURN as Radians,
  };

/**
 * The arc as the inputs show it, both in the same unit (percent of a full
 * turn, unless switched): one wedge then starts where the one before it ends,
 * at that one's start plus sweep. The start counts from 12 o'clock, as on a
 * pie chart (the element's own counts from 3 o'clock).
 */
const getArcValue = (
  element: ExcalidrawEllipseElement,
  property: ArcProps["property"],
  unit: ArcUnit,
) => {
  const { fullTurn } = ARC_UNITS[unit];
  const { start, sweep } = getArc(element);
  if (property === "arcSweep") {
    return round((sweep / FULL_TURN) * fullTurn);
  }
  const fromTop =
    (((start - DEFAULT_ELLIPSE_ARC_START) % FULL_TURN) + FULL_TURN) % FULL_TURN;
  // a start a hair short of a full turn is one at 0
  return round((fromTop / FULL_TURN) * fullTurn) % fullTurn;
};

const createArcChangeHandler =
  (unit: ArcUnit): DragInputCallbackType<ArcProps["property"]> =>
  ({
    accumulatedChange,
    originalElements,
    originalElementsMap,
    shouldChangeByStepSize,
    nextValue,
    property,
    scene,
    app,
  }) => {
    const { fullTurn, stepSize } = ARC_UNITS[unit];
    const origElement = originalElements[0];
    const latestElement =
      origElement && scene.getNonDeletedElementsMap().get(origElement.id);
    if (origElement?.type !== "ellipse" || latestElement?.type !== "ellipse") {
      return;
    }

    let value =
      nextValue ??
      getArcValue(origElement, property, unit) + Math.round(accumulatedChange);
    if (nextValue === undefined && shouldChangeByStepSize) {
      value = getStepSizedValue(value, stepSize);
    }
    if (!Number.isFinite(value)) {
      return;
    }

    // the property that isn't changing keeps its exact value, not the rounded
    // one its input shows
    const arc = getArc(origElement);
    setEllipseArc(
      latestElement,
      // the whole ellipse from 12 o'clock leaves no arc. From another start
      // the arc stays, for a sweep of 100% not to lose the start.
      normalizeEllipseArc(
        property === "arcSweep"
          ? {
              ...arc,
              sweep: ((Math.min(Math.max(value, MIN_SWEEP), fullTurn) /
                fullTurn) *
                FULL_TURN) as Radians,
            }
          : {
              ...arc,
              start: (DEFAULT_ELLIPSE_ARC_START +
                (value / fullTurn) * FULL_TURN) as Radians,
            },
      ),
      app,
      originalElementsMap,
    );
  };

const ARC_CHANGE_HANDLERS = {
  percent: createArcChangeHandler("percent"),
  degrees: createArcChangeHandler("degrees"),
};

/**
 * How much of an ellipse is drawn (`arcSweep`) and from where (`arcStart`,
 * clockwise from 12 o'clock), both in percent of the whole ellipse or, once
 * the icon is clicked, in degrees.
 */
const Arc = ({ element, scene, appState, property }: ArcProps) => {
  const [unit, setUnit] = useAtom(arcUnitAtom);

  if (element.type !== "ellipse") {
    return null;
  }

  const { symbol, fullTurn } = ARC_UNITS[unit];

  return (
    <DragInput
      label={property === "arcSweep" ? "Sweep" : "Start"}
      icon={property === "arcSweep" ? arcSweepIcon : arcStartIcon}
      tooltip={t(
        unit === "percent"
          ? "stats.arcShowInDegrees"
          : "stats.arcShowInPercent",
        {
          property: t(
            property === "arcSweep" ? "stats.arcSweep" : "stats.arcStart",
          ),
        },
      )}
      value={getArcValue(element, property, unit)}
      unit={symbol}
      onLabelClick={() => setUnit(unit === "percent" ? "degrees" : "percent")}
      // no sweep set is the whole ellipse, rather than (next to) none of it
      emptyValue={property === "arcSweep" ? fullTurn : 0}
      elements={[element]}
      dragInputCallback={ARC_CHANGE_HANDLERS[unit]}
      scene={scene}
      appState={appState}
      property={property}
    />
  );
};

export default Arc;
