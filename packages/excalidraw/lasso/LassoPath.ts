import { getSvgPathFromStroke, setColorAlpha } from "@excalidraw/common";
import {
  type LocalPoint,
  pointCenter,
  pointDistance,
  pointScaleFromOrigin,
} from "@excalidraw/math";

import { AnimatedTrail } from "../animatedTrail";
import { frameTime } from "../remoteTransforms";

import type App from "../components/App";

const LASSO_CORNER_TRIM = 4; // viewport pixels
const LASSO_DASH_LENGTH = 7;
const LASSO_DASH_PERIOD = 2 * LASSO_DASH_LENGTH;
const LASSO_DASH_DURATION = 300; // ms per repeat

// Round both joins and return the distance from the SVG start at the pointer
// to the dash pattern's origin at the press.
const roundLassoCorners = (stroke: LocalPoint[]) => {
  const start = stroke[0];
  const end = stroke[stroke.length - 1];
  const gap = pointDistance(start, end);

  // getSvgPathFromStroke joins consecutive controls at their midpoint.
  // Space them twice the desired trim apart, limited by the closing edge.
  const span = Math.min(2 * LASSO_CORNER_TRIM, gap);
  const first = stroke.findIndex((p) => pointDistance(start, p) >= span);
  const last = stroke.findLastIndex((p) => pointDistance(end, p) >= span);

  if (!span || first > last || stroke.length < 4) {
    // No room for both curves. Repeat the pointer to reach it exactly.
    stroke.push(end);
    return gap;
  }

  const toward = (from: LocalPoint, to: LocalPoint, distance: number) =>
    pointScaleFromOrigin(
      to,
      from,
      distance / pointDistance(from, to),
    ) as LocalPoint;

  // Keep the press and pointer as the corner controls. Replace nearby
  // samples so slow and fast gestures get the same rounding.
  stroke.splice(
    last + 1,
    stroke.length - last - 1,
    toward(end, stroke[last], span),
    end,
    toward(end, start, span),
  );
  stroke.splice(
    0,
    first,
    toward(start, end, span / 2),
    start,
    toward(start, stroke[first], span),
  );

  // The press corner changes length as the closing edge swings around.
  // Approximate its two equal halves by chords, then subtract the part
  // trimmed from the drawn side so the pattern stays anchored at the press.
  const entry = stroke[0];
  const exit = pointCenter(start, stroke[2]);
  const midpoint = pointCenter(start, pointCenter(entry, exit));
  const cornerLength = 2 * pointDistance(entry, midpoint);
  const closingEdge = gap - span;
  return closingEdge + cornerLength - span / 2;
};

/** The dashed path shared by local selection and collaborator playback. */
export class LassoPath extends AnimatedTrail {
  constructor(app: App, private getColor: () => string) {
    super(app, { streamline: 0.4 });
    this.trailElement.setAttribute(
      "stroke-dasharray",
      String(LASSO_DASH_LENGTH),
    );
    this.trailElement.setAttribute("stroke-linejoin", "round");
  }

  /** Where the lasso started, in scene coordinates. */
  get origin() {
    const start = this.getCurrentTrail()?.originalPoints[0];
    return start ? { x: start[0], y: start[1] } : null;
  }

  override endPath() {
    // Lassos disappear on release without leaving a fading trail.
    this.clearTrails();
  }

  protected override onFrame() {
    const trail = this.getCurrentTrail();
    if (!trail) {
      return false;
    }

    // SVG strokes the centerline. A laser outline would include its round caps.
    const stroke = trail.getStrokeCenterline().map(this.toViewport);
    if (stroke.length < 2) {
      this.trailElement.setAttribute("d", "");
      return true;
    }

    // The streamlined centerline trails the actual pointer.
    stroke.push(
      this.toViewport(trail.originalPoints[trail.originalPoints.length - 1]),
    );
    const offset = roundLassoCorners(stroke);
    const phase =
      (frameTime(this.app.ownerDocument) % LASSO_DASH_DURATION) /
      LASSO_DASH_DURATION;
    const color = this.getColor();
    this.trailElement.setAttribute("fill", setColorAlpha(color, 0.05));
    this.trailElement.setAttribute("stroke", color);
    this.trailElement.setAttribute(
      "stroke-dashoffset",
      String(-offset - phase * LASSO_DASH_PERIOD),
    );

    // Draw the closing edge first. Any partial dash now falls at the
    // pointer, and the press is a continuous part of the same stroke.
    const [x, y] = pointCenter(
      stroke[stroke.length - 2],
      stroke[stroke.length - 1],
    );
    const path = getSvgPathFromStroke(stroke);
    this.trailElement.setAttribute(
      "d",
      `M${x.toFixed(2)},${y.toFixed(2)} L${path.slice(1)}`,
    );
    return true;
  }
}
