import {
  applyDarkModeFilter,
  getMostReadableColor,
  THEME,
} from "@excalidraw/common";
import {
  getElementBounds,
  getEllipseArc,
  getEllipseArcPoint,
  isEllipseArcElement,
  isPointInElement,
} from "@excalidraw/element";
import { pointDistance, pointFrom, type GlobalPoint } from "@excalidraw/math";

import type {
  ElementsMap,
  ExcalidrawEllipseArcElement,
  ExcalidrawEllipseElement,
} from "@excalidraw/element/types";

import { ARC_UNITS, radiansToArcUnit } from "../ellipseArcUnit";

import { roundRect } from "./roundRect";

import type { ArcUnit } from "../ellipseArcUnit";
import type { InteractiveCanvasAppState } from "../types";

/**
 * The rest of a selected wedge's ellipse, dashed: it shows what the wedge is
 * cut from, and why its selection box reaches as far as it does.
 */
export const renderEllipseArcRemainder = (
  context: CanvasRenderingContext2D,
  appState: InteractiveCanvasAppState,
  element: ExcalidrawEllipseArcElement,
) => {
  const { start, sweep } = element.arc;
  const zoom = appState.zoom.value;
  const rx = element.width / 2;
  const ry = element.height / 2;

  // a whole number of dashes around the ellipse, so that the pattern has no
  // seam where it wraps (Ramanujan's approximation of the perimeter)
  const h = rx + ry > 0 ? ((rx - ry) / (rx + ry)) ** 2 : 0;
  const perimeter =
    Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
  const dashCount = Math.max(1, Math.round((perimeter * zoom) / 14));
  const dashPeriod = perimeter / dashCount;

  context.save();
  context.translate(
    appState.scrollX + element.x + rx,
    appState.scrollY + element.y + ry,
  );
  context.rotate(element.angle);

  // The dashes belong to the whole ellipse and the wedge only hides its share
  // of them. Stroking just the remainder would start the pattern at the
  // wedge's end, and the dashes would crawl as the arc changes.
  context.beginPath();
  context.moveTo(0, 0);
  context.ellipse(0, 0, rx * 2, ry * 2, 0, start + sweep, start + Math.PI * 2);
  context.closePath();
  context.clip();

  context.lineWidth = 1 / zoom;
  context.setLineDash([(dashPeriod * 8) / 14, (dashPeriod * 6) / 14]);
  context.strokeStyle = applyDarkModeFilter(
    "rgba(0, 0, 0, 0.35)",
    appState.theme === THEME.DARK,
  );
  context.beginPath();
  context.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  context.stroke();
  context.restore();
};

// how far off the wedge's outline its sweep's label is, in it or by its side
const SWEEP_LABEL_MARGIN = 4;
// How far along the wedge's centre line the label is, and along the side it's
// next to otherwise. (It's at the one place in the wedge or not in it at all:
// moving it to where a thinner wedge still has room has it jump about as the
// sweep is dragged.)
const SWEEP_LABEL_RATIO = 0.6;
// how much the label's being off that place along the side counts, next to
// its reaching out of the ellipse's box (which the label is kept in)
const SWEEP_LABEL_PLACE_WEIGHT = 0.03;

/**
 * Where the label of an ellipse's sweep is centred, as the sweep is dragged:
 * in the wedge if it fits there, and otherwise next to the dragged side (the
 * one the wedge ends at), outside of the wedge, where the rest of the ellipse
 * would be.
 */
export const getEllipseArcSweepLabelPosition = (
  element: ExcalidrawEllipseElement,
  elementsMap: ElementsMap,
  size: Readonly<{ width: number; height: number }>,
  zoomValue: number,
): GlobalPoint => {
  if (!isEllipseArcElement(element)) {
    // all of the ellipse
    return pointFrom<GlobalPoint>(
      element.x + element.width / 2,
      element.y + element.height / 2,
    );
  }

  const margin = SWEEP_LABEL_MARGIN / zoomValue;
  const { start, sweep } = element.arc;
  const center = pointFrom<GlobalPoint>(
    element.x + element.width / 2,
    element.y + element.height / 2,
  );
  const end = getEllipseArcPoint(element, start + sweep);
  const along = (to: GlobalPoint, ratio: number) =>
    pointFrom<GlobalPoint>(
      center[0] + (to[0] - center[0]) * ratio,
      center[1] + (to[1] - center[1]) * ratio,
    );

  const [insideX, insideY] = along(
    getEllipseArcPoint(element, start + sweep / 2),
    SWEEP_LABEL_RATIO,
  );
  const fits = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].every(([horizontal, vertical]) =>
    isPointInElement(
      pointFrom<GlobalPoint>(
        insideX + horizontal * (size.width / 2 + margin),
        insideY + vertical * (size.height / 2 + margin),
      ),
      element,
      elementsMap,
    ),
  );
  if (fits) {
    return pointFrom<GlobalPoint>(insideX, insideY);
  }

  // across the side, on from the wedge (the way a larger sweep takes it)
  const sideLength = pointDistance(center, end) || 1;
  const acrossX = -(end[1] - center[1]) / sideLength;
  const acrossY = (end[0] - center[0]) / sideLength;
  const distance =
    margin +
    (Math.abs(acrossX) * size.width) / 2 +
    (Math.abs(acrossY) * size.height) / 2;
  const offset = [acrossX * distance, acrossY * distance];

  // As far along the side as in the wedge, unless the label reaches out of
  // the ellipse's box there, which it does on a small ellipse: it's further
  // in or out along the side then, as far as that helps.
  //
  // (It's weighed up rather than ruled, for the label not to jump as the
  // side is dragged: leaving the box counts for much more than leaving the
  // place along the side, but the latter counts too, which settles where the
  // label is when nowhere along the side has all of it in the box.)
  const bounds = getElementBounds(element, elementsMap);
  const cost = (ratio: number) =>
    [size.width, size.height].reduce((sum, extent, axis) => {
      const at =
        center[axis] + (end[axis] - center[axis]) * ratio + offset[axis];
      const outOfBox = Math.max(
        0,
        bounds[axis] + extent / 2 - at,
        at - (bounds[axis + 2] - extent / 2),
      );
      return sum + outOfBox ** 2;
    }, SWEEP_LABEL_PLACE_WEIGHT * (sideLength * (ratio - SWEEP_LABEL_RATIO)) ** 2);

  // (the cost has one lowest point along the side: it's convex)
  let from = 0;
  let to = 1;
  for (let step = 0; step < 40; step++) {
    const third = (to - from) / 3;
    if (cost(from + third) < cost(to - third)) {
      to -= third;
    } else {
      from += third;
    }
  }
  const [x, y] = along(end, (from + to) / 2);

  return pointFrom<GlobalPoint>(x + offset[0], y + offset[1]);
};

/**
 * How much of its ellipse a wedge is, shown as its sweep is dragged (by the
 * side it ends at): in percent or degrees, as the stats panel shows it.
 */
export const renderEllipseArcSweepLabel = (
  context: CanvasRenderingContext2D,
  appState: InteractiveCanvasAppState,
  element: ExcalidrawEllipseElement,
  elementsMap: ElementsMap,
  color: string,
  unit: ArcUnit,
) => {
  const zoom = appState.zoom.value;
  // (rounded: with its decimals, which the stats panel has, it changes with
  // about every move of the pointer)
  const text = `${Math.round(
    radiansToArcUnit(getEllipseArc(element).sweep, unit),
  )}${ARC_UNITS[unit].symbol}`;

  context.save();
  context.font = `600 ${12 / zoom}px sans-serif`;
  const width = context.measureText(text).width + 10 / zoom;
  const height = 18 / zoom;
  const [x, y] = getEllipseArcSweepLabelPosition(
    element,
    elementsMap,
    { width, height },
    zoom,
  );

  context.translate(appState.scrollX, appState.scrollY);
  context.fillStyle = color;
  context.lineWidth = 1 / zoom;
  roundRect(
    context,
    x - width / 2,
    y - height / 2,
    width,
    height,
    4 / zoom,
    color,
  );
  // (dark on a selection color that white doesn't read on: the dark theme's
  // is one, and one a host sets may be)
  context.fillStyle = getMostReadableColor(color, ["#fff", "#1e1e1e"]);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, x, y);
  context.restore();
};
