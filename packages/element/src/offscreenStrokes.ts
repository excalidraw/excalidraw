import type { Drawable, Op, OpSet } from "roughjs/bin/core";

/** A box in the coordinates a drawable's ops are written in. */
export type LocalBox = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

/**
 * How many times larger than the canvas a shape must be drawn before its sets
 * are tested against the view. Under it every set is drawn as it always was,
 * so ordinary zooms pay nothing.
 */
const LARGER_THAN_VIEW = 4;

/** Device pixels a set may fall short of the canvas and still be drawn. */
const EDGE_PX = 2;

/**
 * The canvas a context draws on, as a box in the context's current user
 * space: the four corners taken back through the inverse transform, so a
 * rotation still gives a box that holds every pixel the canvas shows. Null
 * when the transform cannot be inverted or the canvas has no size.
 */
export const canvasInUserSpace = (
  context: CanvasRenderingContext2D,
): (LocalBox & { scale: number; canvasSize: number }) | null => {
  const { width, height } = context.canvas;
  if (!width || !height || typeof context.getTransform !== "function") {
    return null;
  }
  const { a, b, c, d, e, f } = context.getTransform();
  const det = a * d - b * c;
  if (!det || !Number.isFinite(det)) {
    return null;
  }
  // the affine inverse, by hand: a device point (x, y) is the user point
  // ((d(x - e) - c(y - f)) / det, (a(y - f) - b(x - e)) / det)
  const toUser = (x: number, y: number) => ({
    x: (d * (x - e) - c * (y - f)) / det,
    y: (a * (y - f) - b * (x - e)) / det,
  });
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of [
    [-EDGE_PX, -EDGE_PX],
    [width + EDGE_PX, -EDGE_PX],
    [-EDGE_PX, height + EDGE_PX],
    [width + EDGE_PX, height + EDGE_PX],
  ]) {
    const p = toUser(x, y);
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    scale: Math.sqrt(Math.abs(det)),
    canvasSize: Math.max(width, height),
  };
};

/** The box holding every point an op list names, control points included. */
const hullOf = (ops: readonly Op[]): LocalBox => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { data } of ops) {
    for (let i = 0; i + 1 < data.length; i += 2) {
      const x = data[i];
      const y = data[i + 1];
      if (x < minX) {
        minX = x;
      }
      if (x > maxX) {
        maxX = x;
      }
      if (y < minY) {
        minY = y;
      }
      if (y > maxY) {
        maxY = y;
      }
    }
  }
  return { minX, minY, maxX, maxY };
};

const reaches = (hull: LocalBox, view: LocalBox, pad: number) =>
  hull.maxX + pad >= view.minX &&
  hull.minX - pad <= view.maxX &&
  hull.maxY + pad >= view.minY &&
  hull.minY - pad <= view.maxY;

/** Half the widest line a set is stroked with: rough.js strokes `path` at
 * `strokeWidth` and `fillSketch` at `fillWeight`, or half the stroke width
 * when that is unset. Round joins and caps reach no further than this. */
const reachOf = (set: OpSet, options: Drawable["options"]) => {
  if (set.type === "fillPath") {
    return 0;
  }
  const fillWeight =
    options.fillWeight != null && options.fillWeight >= 0
      ? options.fillWeight
      : options.strokeWidth / 2;
  return Math.max(options.strokeWidth, fillWeight) / 2;
};

const dashed = (set: OpSet, options: Drawable["options"]) =>
  !!(set.type === "fillSketch"
    ? options.fillLineDash?.length
    : options.strokeLineDash?.length);

/**
 * A stroked set with only the segments that can reach `view`, each run of
 * kept segments starting with a move to where it begins. A segment's hull is
 * its start point and its op's points; a cubic stays inside it. Null when
 * nothing reaches the view; the set itself when everything does.
 */
const segmentsReaching = (
  set: OpSet,
  view: LocalBox,
  pad: number,
): OpSet | null => {
  const ops: Op[] = [];
  let x = 0;
  let y = 0;
  let joined = false;
  let dropped = false;
  for (const op of set.ops) {
    const { data } = op;
    if (op.op === "move") {
      x = data[0];
      y = data[1];
      joined = false;
      continue;
    }
    const hull = hullOf([op, { op: "move", data: [x, y] }]);
    if (reaches(hull, view, pad)) {
      if (!joined) {
        ops.push({ op: "move", data: [x, y] });
        joined = true;
      }
      ops.push(op);
    } else {
      joined = false;
      dropped = true;
    }
    x = data[data.length - 2];
    y = data[data.length - 1];
  }
  if (!dropped) {
    return set;
  }
  return ops.length ? { ...set, ops } : null;
};

/**
 * The drawable without what cannot touch `view`. A cubic stays inside the
 * hull of its control points and a stroke reaches half its width past its
 * path, so a segment whose hull, padded by that, misses the view paints
 * nothing there. A stroked set keeps only its segments that might paint:
 * Excalidraw strokes with round joins and caps, so a run cut where it leaves
 * the view ends in a cap the join there would have drawn, inside the padded
 * hull of the segment left out. A dashed set is kept or left out whole, since
 * cutting it would restart its dashes, and a fill whole, since it is one
 * closed region. Returns the drawable itself when nothing is left out.
 */
export const setsReaching = (drawable: Drawable, view: LocalBox): Drawable => {
  let changed = false;
  const kept: OpSet[] = [];
  for (const set of drawable.sets) {
    const pad = reachOf(set, drawable.options);
    const next =
      set.type === "fillPath" || dashed(set, drawable.options)
        ? reaches(hullOf(set.ops), view, pad)
          ? set
          : null
        : segmentsReaching(set, view, pad);
    if (next !== set) {
      changed = true;
    }
    if (next) {
      kept.push(next);
    }
  }
  return changed ? { ...drawable, sets: kept } : drawable;
};

/**
 * What of `drawable` to hand rough.js on `context`. A shape drawn many times
 * larger than the canvas (a card behind a deep zoom) is stroked by the
 * browser in full however little of it shows, and a curved stroke millions
 * of pixels long and wide can hold the main thread for seconds; its sets
 * that cannot reach the canvas are left out. `extent` is the shape's size in
 * its own units.
 */
export const visibleDrawable = (
  drawable: Drawable,
  context: CanvasRenderingContext2D,
  extent: number,
): Drawable => {
  const view = canvasInUserSpace(context);
  if (!view || extent * view.scale < view.canvasSize * LARGER_THAN_VIEW) {
    return drawable;
  }
  return setsReaching(drawable, view);
};
