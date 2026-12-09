// Ported from roughjs@4.6.4 (src/renderer.ts): https://github.com/pshihn/rough/blob/7944f1c/src/renderer.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

import { Random } from "@excalidraw/math";

import { getFiller } from "./fillers/filler";

import { parsePath, normalize, absolutize } from "./pathData";

import type { ResolvedOptions, Op, OpSet } from "./core";
import type { Point } from "./geometry";
import type { RenderHelper } from "./fillers/fillerInterface";

interface EllipseParams {
  rx: number;
  ry: number;
  increment: number;
}

const helper: RenderHelper = {
  randOffset,
  randOffsetWithRange,
  ellipse,
  doubleLineOps: doubleLineFillOps,
};

export function line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  o: ResolvedOptions,
): OpSet {
  return { type: "path", ops: _doubleLine(x1, y1, x2, y2, o) };
}

export function linearPath(
  points: Point[],
  close: boolean,
  o: ResolvedOptions,
): OpSet {
  const len = (points || []).length;
  if (len > 2) {
    const ops: Op[] = [];
    for (let i = 0; i < len - 1; i++) {
      ops.push(
        ..._doubleLine(
          points[i][0],
          points[i][1],
          points[i + 1][0],
          points[i + 1][1],
          o,
        ),
      );
    }
    if (close) {
      ops.push(
        ..._doubleLine(
          points[len - 1][0],
          points[len - 1][1],
          points[0][0],
          points[0][1],
          o,
        ),
      );
    }
    return { type: "path", ops };
  } else if (len === 2) {
    return line(points[0][0], points[0][1], points[1][0], points[1][1], o);
  }
  return { type: "path", ops: [] };
}

export function polygon(points: Point[], o: ResolvedOptions): OpSet {
  return linearPath(points, true, o);
}

export function rectangle(
  x: number,
  y: number,
  width: number,
  height: number,
  o: ResolvedOptions,
): OpSet {
  const points: Point[] = [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ];
  return polygon(points, o);
}

/**
 * Not in roughjs 4.6.4: `points` may also be several groups of points, drawn
 * as one continuous stroke. Each group is a curve of its own (a group of two
 * points a straight line, drawn like `line()`), and consecutive groups share a
 * point — the last of one is the first of the next — where they meet in a
 * corner. Unlike any other point of a curve, that shared point is never
 * offset, so that every stroke pass and the fill go through it.
 */
export function curve(points: Point[] | Point[][], o: ResolvedOptions): OpSet {
  if (isPointGroups(points)) {
    const groups = points.filter((group) => group.length > 1);

    if (groups.length !== 1) {
      return curveGroups(groups, o);
    }

    points = groups[0];
  }

  let o1 = _curveWithOffset(points, 1 * (1 + o.roughness * 0.2), o);
  if (!o.disableMultiStroke) {
    const o2 = _curveWithOffset(
      points,
      1.5 * (1 + o.roughness * 0.22),
      cloneOptionsAlterSeed(o),
    );
    o1 = o1.concat(o2);
  }
  return { type: "path", ops: o1 };
}

export const isPointGroups = (
  points: Point[] | Point[][],
): points is Point[][] => Array.isArray(points[0]?.[0]);

function curveGroups(groups: Point[][], o: ResolvedOptions): OpSet {
  const strokePass = (
    passOptions: ResolvedOptions,
    offset: number,
    overlay: boolean,
  ) =>
    groups.flatMap((group, idx) => {
      const pinStart = idx > 0;
      const pinEnd = idx < groups.length - 1;
      const ops =
        group.length === 2
          ? _line(
              group[0][0],
              group[0][1],
              group[1][0],
              group[1][1],
              passOptions,
              true,
              overlay,
              pinStart || passOptions.preserveVertices,
              pinEnd || passOptions.preserveVertices,
            )
          : _curveWithOffset(group, offset, passOptions, pinStart, pinEnd);

      // a group carries on from where the previous one ended
      return idx === 0 ? ops : ops.filter((op) => op.op !== "move");
    });

  const ops = strokePass(o, 1 * (1 + o.roughness * 0.2), false);

  return {
    type: "path",
    ops: o.disableMultiStroke
      ? ops
      : ops.concat(
          strokePass(
            cloneOptionsAlterSeed(o),
            1.5 * (1 + o.roughness * 0.22),
            true,
          ),
        ),
  };
}

export interface EllipseResult {
  opset: OpSet;
  estimatedPoints: Point[];
}

export function ellipse(
  x: number,
  y: number,
  width: number,
  height: number,
  o: ResolvedOptions,
): OpSet {
  const params = generateEllipseParams(width, height, o);
  return ellipseWithParams(x, y, o, params).opset;
}

export function generateEllipseParams(
  width: number,
  height: number,
  o: ResolvedOptions,
): EllipseParams {
  const psq = Math.sqrt(
    Math.PI *
      2 *
      Math.sqrt((Math.pow(width / 2, 2) + Math.pow(height / 2, 2)) / 2),
  );
  const stepCount = Math.ceil(
    Math.max(o.curveStepCount, (o.curveStepCount / Math.sqrt(200)) * psq),
  );
  const increment = (Math.PI * 2) / stepCount;
  let rx = Math.abs(width / 2);
  let ry = Math.abs(height / 2);
  const curveFitRandomness = 1 - o.curveFitting;
  rx += _offsetOpt(rx * curveFitRandomness, o);
  ry += _offsetOpt(ry * curveFitRandomness, o);
  return { increment, rx, ry };
}

export function ellipseWithParams(
  x: number,
  y: number,
  o: ResolvedOptions,
  ellipseParams: EllipseParams,
): EllipseResult {
  const [ap1, cp1] = _computeEllipsePoints(
    ellipseParams.increment,
    x,
    y,
    ellipseParams.rx,
    ellipseParams.ry,
    1,
    ellipseParams.increment * _offset(0.1, _offset(0.4, 1, o), o),
    o,
  );
  let o1 = _curve(ap1, null, o);
  if (!o.disableMultiStroke && o.roughness !== 0) {
    const [ap2] = _computeEllipsePoints(
      ellipseParams.increment,
      x,
      y,
      ellipseParams.rx,
      ellipseParams.ry,
      1.5,
      0,
      o,
    );
    const o2 = _curve(ap2, null, o);
    o1 = o1.concat(o2);
  }
  return {
    estimatedPoints: cp1,
    opset: { type: "path", ops: o1 },
  };
}

export interface EllipseArcResult {
  /** the points of the arc, from its start to its end */
  estimatedPoints: Point[];
  opset: OpSet;
  ellipseParams: EllipseParams;
}

// Each part of an ellipse arc draws its random numbers from its own stream,
// so that changing the sweep extends the shape rather than re-rolling it.
const ARC_STREAM = { stroke: 0, overlayStroke: 1, edges: 2, fill: 3 };

/**
 * The outline of a wedge of an ellipse: the arc starting at `start` and
 * running over `sweep` (clockwise on screen, 0 = 3 o'clock), and the two
 * lines joining its ends to the centre. Angles are the ellipse's parametric
 * ones (as in `CanvasRenderingContext2D.ellipse`), in radians.
 *
 * The arc is sampled as densely as `ellipse()` samples the whole ellipse and
 * roughened the same way, but unlike it starts and ends exactly where asked
 * (the start only with `preserveVertices`), so that it meets the two lines.
 */
export function ellipseArc(
  x: number,
  y: number,
  width: number,
  height: number,
  start: number,
  sweep: number,
  o: ResolvedOptions,
): EllipseArcResult {
  [start, sweep] = normalizeArc(start, sweep);

  const stroke = withStream(o, ARC_STREAM.stroke);
  const ellipseParams = generateEllipseParams(width, height, stroke);
  const { rx, ry } = ellipseParams;

  const { ops, points } = _ellipseArc(
    x,
    y,
    ellipseParams,
    start,
    sweep,
    1,
    stroke,
  );

  if (!o.disableMultiStroke && o.roughness !== 0) {
    const overlay = withStream(o, ARC_STREAM.overlayStroke);
    ops.push(
      ..._ellipseArc(x, y, ellipseParams, start, sweep, 1.5, overlay).ops,
    );
  }

  const edges = withStream(o, ARC_STREAM.edges);
  // identical strokes on top of each other only make the line heavier
  edges.disableMultiStroke = o.disableMultiStroke || o.roughness === 0;
  const end = start + sweep;
  ops.push(
    ..._doubleLine(
      x,
      y,
      x + rx * Math.cos(start),
      y + ry * Math.sin(start),
      edges,
    ),
    ..._doubleLine(x + rx * Math.cos(end), y + ry * Math.sin(end), x, y, edges),
  );

  return {
    estimatedPoints: points,
    opset: { type: "path", ops },
    ellipseParams,
  };
}

/** the fill of the wedge `ellipseArc()` outlines */
export function ellipseArcFill(
  x: number,
  y: number,
  start: number,
  sweep: number,
  arc: EllipseArcResult,
  o: ResolvedOptions,
): OpSet {
  const fill = withStream(o, ARC_STREAM.fill);

  if (o.fillStyle === "solid") {
    [start, sweep] = normalizeArc(start, sweep);
    // as for the ellipse, the fill gets a roughened shape of its own
    const { ops } = _ellipseArc(x, y, arc.ellipseParams, start, sweep, 1, fill);
    return { type: "fillPath", ops: [...ops, { op: "lineTo", data: [x, y] }] };
  }
  return patternFillPolygons([[...arc.estimatedPoints, [x, y]]], fill);
}

/** a sweep running backwards is turned around; one past a full turn is cut */
function normalizeArc(start: number, sweep: number): [number, number] {
  if (sweep < 0) {
    start += sweep;
    sweep = -sweep;
  }
  return [start, Math.min(sweep, Math.PI * 2)];
}

/**
 * The options with a random number stream of their own, derived from the
 * seed. (Seeds next to each other start their streams almost in step, hence
 * the mixing.)
 */
function withStream(o: ResolvedOptions, stream: number): ResolvedOptions {
  let seed = o.seed;
  if (seed) {
    seed = Math.imul(seed ^ Math.imul(stream + 1, 0x9e3779b1), 0x85ebca6b);
    // odd, as the generator loses its low bits to an even seed
    seed = ((seed ^ (seed >>> 15)) >>> 1) | 1;
  }
  return { ...o, seed, randomizer: new Random(seed || 0) };
}

/**
 * An arc of an ellipse as a curve, and the points on it the curve runs
 * through (its two ends among them).
 *
 * The points are a step apart, counted from the start, and go on beyond the
 * end, where the curve through them is cut. A longer sweep then draws more of
 * what is the same curve: nothing of it moves, however little the sweep grows
 * by, and however short the arc, it's a piece of a curve of a usual length.
 */
function _ellipseArc(
  cx: number,
  cy: number,
  { rx, ry, increment }: EllipseParams,
  start: number,
  sweep: number,
  offset: number,
  o: ResolvedOptions,
): { ops: Op[]; points: Point[] } {
  // as `_computeEllipsePoints()` steps around the whole ellipse
  const step = o.roughness === 0 ? increment / 4 : increment;
  // the whole steps the arc takes, and how much of another one
  let steps = Math.floor(sweep / step);
  let rest = sweep / step - steps;
  if (rest < 1e-9 && steps > 0) {
    steps -= 1;
    rest = 1;
  }

  // a point a number of steps from the start, off the ellipse by so much
  const point = (index: number, [dx, dy]: Point = [0, 0]): Point => [
    dx + cx + rx * Math.cos(start + index * step),
    dy + cy + ry * Math.sin(start + index * step),
  ];
  const roughen = (): Point => [_offsetOpt(offset, o), _offsetOpt(offset, o)];

  // The points get their random numbers in order, for a longer sweep to
  // leave those of the points there are alone.
  const points: Point[] = [
    point(-1, roughen()),
    point(0, o.preserveVertices ? undefined : roughen()),
  ];
  for (let i = 1; i <= steps; i++) {
    const [dx, dy] = roughen();
    // The arc ends on the ellipse: a point is the further off it the further
    // it is from the end, up to a step away. One the end has just passed is
    // on the ellipse still, as it was when it was beyond the end.
    const settled = Math.min(1, sweep / step - i);
    points.push(point(i, [dx * settled, dy * settled]));
  }
  points.push(point(steps + 1), point(steps + 2));

  const ops = _curve(points, null, o);

  // cut the curve between the last two points where the sweep ends
  const [fromX, fromY] = points[steps + 1];
  const last = ops[ops.length - 1].data;
  const mix = (a: number, b: number) => a + (b - a) * rest;
  const cut = [0, 1].map((axis) => {
    const from = axis === 0 ? fromX : fromY;
    const [handle1, handle2, to] = [last[axis], last[axis + 2], last[axis + 4]];
    const a = mix(from, handle1);
    const b = mix(handle1, handle2);
    const c = mix(handle2, to);
    return [a, mix(a, b), mix(mix(a, b), mix(b, c))];
  });
  // The cut is next to where the arc ends on the ellipse, and at it as the
  // sweep passes a point: move it there, for the arc to meet its edge.
  const end: Point = [
    cx + rx * Math.cos(start + sweep),
    cy + ry * Math.sin(start + sweep),
  ];
  ops[ops.length - 1] = {
    op: "bcurveTo",
    data: [
      cut[0][0],
      cut[1][0],
      cut[0][1] + end[0] - cut[0][2],
      cut[1][1] + end[1] - cut[1][2],
      end[0],
      end[1],
    ],
  };

  return { ops, points: [...points.slice(1, steps + 2), end] };
}

export function svgPath(path: string, o: ResolvedOptions): OpSet {
  const segments = normalize(absolutize(parsePath(path)));
  const ops: Op[] = [];
  let first: Point = [0, 0];
  let current: Point = [0, 0];
  for (const { key, data } of segments) {
    switch (key) {
      case "M": {
        current = [data[0], data[1]];
        first = [data[0], data[1]];
        break;
      }
      case "L":
        ops.push(..._doubleLine(current[0], current[1], data[0], data[1], o));
        current = [data[0], data[1]];
        break;
      case "C": {
        const [x1, y1, x2, y2, x, y] = data;
        ops.push(..._bezierTo(x1, y1, x2, y2, x, y, current, o));
        current = [x, y];
        break;
      }
      case "Z":
        ops.push(..._doubleLine(current[0], current[1], first[0], first[1], o));
        current = [first[0], first[1]];
        break;
    }
  }
  return { type: "path", ops };
}

// Fills

export function solidFillPolygon(
  polygonList: Point[][],
  o: ResolvedOptions,
): OpSet {
  const ops: Op[] = [];
  for (const points of polygonList) {
    if (points.length) {
      const offset = o.maxRandomnessOffset || 0;
      const len = points.length;
      if (len > 2) {
        ops.push({
          op: "move",
          data: [
            points[0][0] + _offsetOpt(offset, o),
            points[0][1] + _offsetOpt(offset, o),
          ],
        });
        for (let i = 1; i < len; i++) {
          ops.push({
            op: "lineTo",
            data: [
              points[i][0] + _offsetOpt(offset, o),
              points[i][1] + _offsetOpt(offset, o),
            ],
          });
        }
      }
    }
  }
  return { type: "fillPath", ops };
}

export function patternFillPolygons(
  polygonList: Point[][],
  o: ResolvedOptions,
): OpSet {
  return getFiller(o, helper).fillPolygons(polygonList, o);
}

export function randOffset(x: number, o: ResolvedOptions): number {
  return _offsetOpt(x, o);
}

export function randOffsetWithRange(
  min: number,
  max: number,
  o: ResolvedOptions,
): number {
  return _offset(min, max, o);
}

export function doubleLineFillOps(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  o: ResolvedOptions,
): Op[] {
  return _doubleLine(x1, y1, x2, y2, o, true);
}

// Private helpers

function cloneOptionsAlterSeed(ops: ResolvedOptions): ResolvedOptions {
  const result: ResolvedOptions = { ...ops };
  result.randomizer = undefined;
  if (ops.seed) {
    result.seed = ops.seed + 1;
  }
  return result;
}

function random(ops: ResolvedOptions): number {
  if (!ops.randomizer) {
    ops.randomizer = new Random(ops.seed || 0);
  }
  return ops.randomizer.next();
}

function _offset(
  min: number,
  max: number,
  ops: ResolvedOptions,
  roughnessGain = 1,
): number {
  return ops.roughness * roughnessGain * (random(ops) * (max - min) + min);
}

function _offsetOpt(
  x: number,
  ops: ResolvedOptions,
  roughnessGain = 1,
): number {
  return _offset(-x, x, ops, roughnessGain);
}

function _doubleLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  o: ResolvedOptions,
  filling = false,
): Op[] {
  const singleStroke = filling
    ? o.disableMultiStrokeFill
    : o.disableMultiStroke;
  const o1 = _line(x1, y1, x2, y2, o, true, false);
  if (singleStroke) {
    return o1;
  }
  const o2 = _line(x1, y1, x2, y2, o, true, true);
  return o1.concat(o2);
}

function _line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  o: ResolvedOptions,
  move: boolean,
  overlay: boolean,
  preserveStart = o.preserveVertices,
  preserveEnd = o.preserveVertices,
): Op[] {
  const lengthSq = Math.pow(x1 - x2, 2) + Math.pow(y1 - y2, 2);
  const length = Math.sqrt(lengthSq);
  let roughnessGain = 1;
  if (length < 200) {
    roughnessGain = 1;
  } else if (length > 500) {
    roughnessGain = 0.4;
  } else {
    roughnessGain = -0.0016668 * length + 1.233334;
  }

  let offset = o.maxRandomnessOffset || 0;
  if (offset * offset * 100 > lengthSq) {
    offset = length / 10;
  }
  const halfOffset = offset / 2;
  const divergePoint = 0.2 + random(o) * 0.2;
  let midDispX = (o.bowing * o.maxRandomnessOffset * (y2 - y1)) / 200;
  let midDispY = (o.bowing * o.maxRandomnessOffset * (x1 - x2)) / 200;
  midDispX = _offsetOpt(midDispX, o, roughnessGain);
  midDispY = _offsetOpt(midDispY, o, roughnessGain);
  const ops: Op[] = [];
  const randomHalf = () => _offsetOpt(halfOffset, o, roughnessGain);
  const randomFull = () => _offsetOpt(offset, o, roughnessGain);
  if (move) {
    if (overlay) {
      ops.push({
        op: "move",
        data: [
          x1 + (preserveStart ? 0 : randomHalf()),
          y1 + (preserveStart ? 0 : randomHalf()),
        ],
      });
    } else {
      ops.push({
        op: "move",
        data: [
          x1 + (preserveStart ? 0 : _offsetOpt(offset, o, roughnessGain)),
          y1 + (preserveStart ? 0 : _offsetOpt(offset, o, roughnessGain)),
        ],
      });
    }
  }
  if (overlay) {
    ops.push({
      op: "bcurveTo",
      data: [
        midDispX + x1 + (x2 - x1) * divergePoint + randomHalf(),
        midDispY + y1 + (y2 - y1) * divergePoint + randomHalf(),
        midDispX + x1 + 2 * (x2 - x1) * divergePoint + randomHalf(),
        midDispY + y1 + 2 * (y2 - y1) * divergePoint + randomHalf(),
        x2 + (preserveEnd ? 0 : randomHalf()),
        y2 + (preserveEnd ? 0 : randomHalf()),
      ],
    });
  } else {
    ops.push({
      op: "bcurveTo",
      data: [
        midDispX + x1 + (x2 - x1) * divergePoint + randomFull(),
        midDispY + y1 + (y2 - y1) * divergePoint + randomFull(),
        midDispX + x1 + 2 * (x2 - x1) * divergePoint + randomFull(),
        midDispY + y1 + 2 * (y2 - y1) * divergePoint + randomFull(),
        x2 + (preserveEnd ? 0 : randomFull()),
        y2 + (preserveEnd ? 0 : randomFull()),
      ],
    });
  }
  return ops;
}

function _curveWithOffset(
  points: Point[],
  offset: number,
  o: ResolvedOptions,
  preserveStart = false,
  preserveEnd = false,
): Op[] {
  const offsetPoint = ([x, y]: Point, preserve: boolean): Point =>
    preserve ? [x, y] : [x + _offsetOpt(offset, o), y + _offsetOpt(offset, o)];
  const ps: Point[] = [];
  ps.push(offsetPoint(points[0], preserveStart));
  ps.push(offsetPoint(points[0], preserveStart));
  for (let i = 1; i < points.length; i++) {
    const isLast = i === points.length - 1;
    ps.push(offsetPoint(points[i], isLast && preserveEnd));
    if (isLast) {
      ps.push(offsetPoint(points[i], preserveEnd));
    }
  }
  return _curve(ps, null, o);
}

function _curve(
  points: Point[],
  closePoint: Point | null,
  o: ResolvedOptions,
): Op[] {
  const len = points.length;
  const ops: Op[] = [];
  if (len > 3) {
    const b = [];
    const s = 1 - o.curveTightness;
    ops.push({ op: "move", data: [points[1][0], points[1][1]] });
    for (let i = 1; i + 2 < len; i++) {
      const cachedVertArray = points[i];
      b[0] = [cachedVertArray[0], cachedVertArray[1]];
      b[1] = [
        cachedVertArray[0] + (s * points[i + 1][0] - s * points[i - 1][0]) / 6,
        cachedVertArray[1] + (s * points[i + 1][1] - s * points[i - 1][1]) / 6,
      ];
      b[2] = [
        points[i + 1][0] + (s * points[i][0] - s * points[i + 2][0]) / 6,
        points[i + 1][1] + (s * points[i][1] - s * points[i + 2][1]) / 6,
      ];
      b[3] = [points[i + 1][0], points[i + 1][1]];
      ops.push({
        op: "bcurveTo",
        data: [b[1][0], b[1][1], b[2][0], b[2][1], b[3][0], b[3][1]],
      });
    }
    if (closePoint && closePoint.length === 2) {
      const ro = o.maxRandomnessOffset;
      ops.push({
        op: "lineTo",
        data: [
          closePoint[0] + _offsetOpt(ro, o),
          closePoint[1] + _offsetOpt(ro, o),
        ],
      });
    }
  } else if (len === 3) {
    ops.push({ op: "move", data: [points[1][0], points[1][1]] });
    ops.push({
      op: "bcurveTo",
      data: [
        points[1][0],
        points[1][1],
        points[2][0],
        points[2][1],
        points[2][0],
        points[2][1],
      ],
    });
  } else if (len === 2) {
    ops.push(
      ..._doubleLine(points[0][0], points[0][1], points[1][0], points[1][1], o),
    );
  }
  return ops;
}

function _computeEllipsePoints(
  increment: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  offset: number,
  overlap: number,
  o: ResolvedOptions,
): Point[][] {
  const coreOnly = o.roughness === 0;
  const corePoints: Point[] = [];
  const allPoints: Point[] = [];

  if (coreOnly) {
    increment = increment / 4;
    allPoints.push([
      cx + rx * Math.cos(-increment),
      cy + ry * Math.sin(-increment),
    ]);
    for (let angle = 0; angle <= Math.PI * 2; angle = angle + increment) {
      const p: Point = [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)];
      corePoints.push(p);
      allPoints.push(p);
    }
    allPoints.push([cx + rx * Math.cos(0), cy + ry * Math.sin(0)]);
    allPoints.push([
      cx + rx * Math.cos(increment),
      cy + ry * Math.sin(increment),
    ]);
  } else {
    const radOffset = _offsetOpt(0.5, o) - Math.PI / 2;
    allPoints.push([
      _offsetOpt(offset, o) + cx + 0.9 * rx * Math.cos(radOffset - increment),
      _offsetOpt(offset, o) + cy + 0.9 * ry * Math.sin(radOffset - increment),
    ]);
    const endAngle = Math.PI * 2 + radOffset - 0.01;
    for (let angle = radOffset; angle < endAngle; angle = angle + increment) {
      const p: Point = [
        _offsetOpt(offset, o) + cx + rx * Math.cos(angle),
        _offsetOpt(offset, o) + cy + ry * Math.sin(angle),
      ];
      corePoints.push(p);
      allPoints.push(p);
    }
    allPoints.push([
      _offsetOpt(offset, o) +
        cx +
        rx * Math.cos(radOffset + Math.PI * 2 + overlap * 0.5),
      _offsetOpt(offset, o) +
        cy +
        ry * Math.sin(radOffset + Math.PI * 2 + overlap * 0.5),
    ]);
    allPoints.push([
      _offsetOpt(offset, o) + cx + 0.98 * rx * Math.cos(radOffset + overlap),
      _offsetOpt(offset, o) + cy + 0.98 * ry * Math.sin(radOffset + overlap),
    ]);
    allPoints.push([
      _offsetOpt(offset, o) +
        cx +
        0.9 * rx * Math.cos(radOffset + overlap * 0.5),
      _offsetOpt(offset, o) +
        cy +
        0.9 * ry * Math.sin(radOffset + overlap * 0.5),
    ]);
  }

  return [allPoints, corePoints];
}

function _bezierTo(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x: number,
  y: number,
  current: Point,
  o: ResolvedOptions,
): Op[] {
  const ops: Op[] = [];
  const ros = [o.maxRandomnessOffset || 1, (o.maxRandomnessOffset || 1) + 0.3];
  let f: Point = [0, 0];
  const iterations = o.disableMultiStroke ? 1 : 2;
  const preserveVertices = o.preserveVertices;
  for (let i = 0; i < iterations; i++) {
    if (i === 0) {
      ops.push({ op: "move", data: [current[0], current[1]] });
    } else {
      ops.push({
        op: "move",
        data: [
          current[0] + (preserveVertices ? 0 : _offsetOpt(ros[0], o)),
          current[1] + (preserveVertices ? 0 : _offsetOpt(ros[0], o)),
        ],
      });
    }
    f = preserveVertices
      ? [x, y]
      : [x + _offsetOpt(ros[i], o), y + _offsetOpt(ros[i], o)];
    ops.push({
      op: "bcurveTo",
      data: [
        x1 + _offsetOpt(ros[i], o),
        y1 + _offsetOpt(ros[i], o),
        x2 + _offsetOpt(ros[i], o),
        y2 + _offsetOpt(ros[i], o),
        f[0],
        f[1],
      ],
    });
  }
  return ops;
}
