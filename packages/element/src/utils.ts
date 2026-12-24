import {
  DEFAULT_ADAPTIVE_RADIUS,
  DEFAULT_PROPORTIONAL_RADIUS,
  invariant,
  LINE_CONFIRM_THRESHOLD,
  ROUNDNESS,
} from "@excalidraw/common";

import {
  bezierEquation,
  clamp,
  curve,
  curveCatmullRomCubicApproxPoints,
  curveClosestPoint,
  curveOffsetPoints,
  lineSegment,
  lineSegmentClosestParameter,
  lineSegmentIntersectionPoints,
  pointDistance,
  pointDistanceSq,
  pointFrom,
  pointFromArray,
  pointFromVector,
  pointRotateRads,
  pointTranslate,
  rectangle,
  vectorFromPoint,
  vectorNormalize,
  vectorScale,
  type GlobalPoint,
} from "@excalidraw/math";

import type { Curve, LineSegment, LocalPoint, Radians } from "@excalidraw/math";

import type { NormalizedZoomValue, Zoom } from "@excalidraw/common";

import { elementCenterPoint, getDiamondPoints } from "./bounds";

import { generateLinearCollisionShape } from "./shape";

import {
  hitElementItself,
  intersectElementWithLineSegment,
  isPointInElement,
} from "./collision";
import { LinearElementEditor } from "./linearElementEditor";
import {
  isElbowArrow,
  isEllipseArcElement,
  isRectangularElement,
} from "./typeChecks";
import { getBindingGap, maxBindingDistance_simple } from "./binding";

import {
  getGlobalFixedPointForBindableElement,
  normalizeFixedPoint,
} from "./binding";
import { getStickyNoteCornerRadius } from "./stickyNote";

import type {
  ElementsMap,
  ExcalidrawArrowElement,
  ExcalidrawBindableElement,
  ExcalidrawDiamondElement,
  ExcalidrawElement,
  ExcalidrawEllipseArcElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
  ExcalidrawRectanguloidElement,
} from "./types";
import type { ElementsState } from "./types";

export type LinearPathSegment = LineSegment<GlobalPoint> | Curve<GlobalPoint>;

type ElementShape = [LineSegment<GlobalPoint>[], Curve<GlobalPoint>[]];

const ElementShapesCache = new WeakMap<
  ExcalidrawElement,
  { version: ExcalidrawElement["version"]; shapes: Map<number, ElementShape> }
>();

const getElementShapesCacheEntry = <T extends ExcalidrawElement>(
  element: T,
  offset: number,
): ElementShape | undefined => {
  const record = ElementShapesCache.get(element);

  if (!record) {
    return undefined;
  }

  const { version, shapes } = record;

  if (version !== element.version) {
    ElementShapesCache.delete(element);
    return undefined;
  }

  return shapes.get(offset);
};

const setElementShapesCacheEntry = <T extends ExcalidrawElement>(
  element: T,
  shape: ElementShape,
  offset: number,
) => {
  const record = ElementShapesCache.get(element);

  if (!record) {
    ElementShapesCache.set(element, {
      version: element.version,
      shapes: new Map([[offset, shape]]),
    });

    return;
  }

  const { version, shapes } = record;

  if (version !== element.version) {
    ElementShapesCache.set(element, {
      version: element.version,
      shapes: new Map([[offset, shape]]),
    });

    return;
  }

  shapes.set(offset, shape);
};

/**
 * Returns the **rotated** components of freedraw, line or arrow elements.
 *
 * @param element The linear element to deconstruct
 * @returns The rotated in components.
 */
export function deconstructLinearOrFreeDrawElement(
  element: ExcalidrawLinearElement | ExcalidrawFreeDrawElement,
  elementsMap: ElementsMap,
): ElementShape {
  const cachedShape = getElementShapesCacheEntry(element, 0);

  if (cachedShape) {
    return cachedShape;
  }

  const ops = generateLinearCollisionShape(element, elementsMap);
  const lines: LineSegment<GlobalPoint>[] = [];
  const curves: Curve<GlobalPoint>[] = [];

  for (let idx = 0; idx < ops.length; idx += 1) {
    const op = ops[idx];
    const prevPoint =
      ops[idx - 1] && pointFromArray<LocalPoint>(ops[idx - 1].data.slice(-2));
    switch (op.op) {
      case "move":
        continue;
      case "lineTo":
        if (!prevPoint) {
          throw new Error("prevPoint is undefined");
        }

        lines.push(
          lineSegment<GlobalPoint>(
            pointFrom<GlobalPoint>(
              element.x + prevPoint[0],
              element.y + prevPoint[1],
            ),
            pointFrom<GlobalPoint>(
              element.x + op.data[0],
              element.y + op.data[1],
            ),
          ),
        );
        continue;
      case "bcurveTo":
        if (!prevPoint) {
          throw new Error("prevPoint is undefined");
        }

        curves.push(
          curve<GlobalPoint>(
            pointFrom<GlobalPoint>(
              element.x + prevPoint[0],
              element.y + prevPoint[1],
            ),
            pointFrom<GlobalPoint>(
              element.x + op.data[0],
              element.y + op.data[1],
            ),
            pointFrom<GlobalPoint>(
              element.x + op.data[2],
              element.y + op.data[3],
            ),
            pointFrom<GlobalPoint>(
              element.x + op.data[4],
              element.y + op.data[5],
            ),
          ),
        );
        continue;
      default: {
        console.error("Unknown op type", op.op);
      }
    }
  }

  const shape: ElementShape = [lines, curves];
  setElementShapesCacheEntry(element, shape, 0);

  return shape;
}

export function getLinearElementPathSegments(
  element: ExcalidrawLinearElement | ExcalidrawFreeDrawElement,
  elementsMap: ElementsMap,
): LinearPathSegment[] {
  // For now, model elbow arrows as their unrounded logical path. Rounded
  // joints can be incorporated once the path model supports mixed straight
  // and curved segments.
  if (isElbowArrow(element)) {
    return element.points
      .slice(1)
      .map((point, index) =>
        lineSegment<GlobalPoint>(
          pointFrom<GlobalPoint>(
            element.x + element.points[index][0],
            element.y + element.points[index][1],
          ),
          pointFrom<GlobalPoint>(element.x + point[0], element.y + point[1]),
        ),
      );
  }

  const [lines, curves] = deconstructLinearOrFreeDrawElement(
    element,
    elementsMap,
  );

  // Non-elbow paths currently contain only one segment type. Mixed paths
  // should consume an ordered operation stream instead of these type buckets.
  return curves.length > 0 ? curves : lines;
}

/**
 * Get the building components of a rectanguloid element in the form of
 * line segments and curves **unrotated**.
 *
 * @param element Target rectanguloid element
 * @param offset Optional offset to expand the rectanguloid shape
 * @returns Tuple of **unrotated** line segments (0) and curves (1)
 */
export function deconstructRectanguloidElement(
  element: ExcalidrawRectanguloidElement,
  offset: number = 0,
): ElementShape {
  const cachedShape = getElementShapesCacheEntry(element, offset);

  if (cachedShape) {
    return cachedShape;
  }

  let radius =
    element.type === "stickynote"
      ? getStickyNoteCornerRadius(element)
      : getCornerRadius(Math.min(element.width, element.height), element);

  if (radius === 0) {
    radius = 0.01;
  }

  const r = rectangle(
    pointFrom(element.x, element.y),
    pointFrom(element.x + element.width, element.y + element.height),
  );

  const top = lineSegment<GlobalPoint>(
    pointFrom<GlobalPoint>(r[0][0] + radius, r[0][1]),
    pointFrom<GlobalPoint>(r[1][0] - radius, r[0][1]),
  );
  const right = lineSegment<GlobalPoint>(
    pointFrom<GlobalPoint>(r[1][0], r[0][1] + radius),
    pointFrom<GlobalPoint>(r[1][0], r[1][1] - radius),
  );
  const bottom = lineSegment<GlobalPoint>(
    pointFrom<GlobalPoint>(r[0][0] + radius, r[1][1]),
    pointFrom<GlobalPoint>(r[1][0] - radius, r[1][1]),
  );
  const left = lineSegment<GlobalPoint>(
    pointFrom<GlobalPoint>(r[0][0], r[1][1] - radius),
    pointFrom<GlobalPoint>(r[0][0], r[0][1] + radius),
  );

  const baseCorners = [
    curve(
      left[1],
      pointFrom<GlobalPoint>(
        left[1][0] + (2 / 3) * (r[0][0] - left[1][0]),
        left[1][1] + (2 / 3) * (r[0][1] - left[1][1]),
      ),
      pointFrom<GlobalPoint>(
        top[0][0] + (2 / 3) * (r[0][0] - top[0][0]),
        top[0][1] + (2 / 3) * (r[0][1] - top[0][1]),
      ),
      top[0],
    ), // TOP LEFT
    curve(
      top[1],
      pointFrom<GlobalPoint>(
        top[1][0] + (2 / 3) * (r[1][0] - top[1][0]),
        top[1][1] + (2 / 3) * (r[0][1] - top[1][1]),
      ),
      pointFrom<GlobalPoint>(
        right[0][0] + (2 / 3) * (r[1][0] - right[0][0]),
        right[0][1] + (2 / 3) * (r[0][1] - right[0][1]),
      ),
      right[0],
    ), // TOP RIGHT
    curve(
      right[1],
      pointFrom<GlobalPoint>(
        right[1][0] + (2 / 3) * (r[1][0] - right[1][0]),
        right[1][1] + (2 / 3) * (r[1][1] - right[1][1]),
      ),
      pointFrom<GlobalPoint>(
        bottom[1][0] + (2 / 3) * (r[1][0] - bottom[1][0]),
        bottom[1][1] + (2 / 3) * (r[1][1] - bottom[1][1]),
      ),
      bottom[1],
    ), // BOTTOM RIGHT
    curve(
      bottom[0],
      pointFrom<GlobalPoint>(
        bottom[0][0] + (2 / 3) * (r[0][0] - bottom[0][0]),
        bottom[0][1] + (2 / 3) * (r[1][1] - bottom[0][1]),
      ),
      pointFrom<GlobalPoint>(
        left[0][0] + (2 / 3) * (r[0][0] - left[0][0]),
        left[0][1] + (2 / 3) * (r[1][1] - left[0][1]),
      ),
      left[0],
    ), // BOTTOM LEFT
  ];

  const corners =
    offset > 0
      ? baseCorners.map(
          (corner) =>
            curveCatmullRomCubicApproxPoints(
              curveOffsetPoints(corner, offset),
            )!,
        )
      : [
          [baseCorners[0]],
          [baseCorners[1]],
          [baseCorners[2]],
          [baseCorners[3]],
        ];

  const sides = [
    lineSegment<GlobalPoint>(
      corners[0][corners[0].length - 1][3],
      corners[1][0][0],
    ),
    lineSegment<GlobalPoint>(
      corners[1][corners[1].length - 1][3],
      corners[2][0][0],
    ),
    lineSegment<GlobalPoint>(
      corners[2][corners[2].length - 1][3],
      corners[3][0][0],
    ),
    lineSegment<GlobalPoint>(
      corners[3][corners[3].length - 1][3],
      corners[0][0][0],
    ),
  ];
  const shape = [sides, corners.flat()] as ElementShape;

  setElementShapesCacheEntry(element, shape, offset);

  return shape;
}

export function getDiamondBaseCorners(
  element: ExcalidrawDiamondElement,
  offset: number = 0,
): Curve<GlobalPoint>[] {
  const [topX, topY, rightX, rightY, bottomX, bottomY, leftX, leftY] =
    getDiamondPoints(element);
  const verticalRadius = element.roundness
    ? getCornerRadius(Math.abs(topX - leftX), element)
    : (topX - leftX) * 0.01;
  const horizontalRadius = element.roundness
    ? getCornerRadius(Math.abs(rightY - topY), element)
    : (rightY - topY) * 0.01;

  const [top, right, bottom, left]: GlobalPoint[] = [
    pointFrom(element.x + topX, element.y + topY),
    pointFrom(element.x + rightX, element.y + rightY),
    pointFrom(element.x + bottomX, element.y + bottomY),
    pointFrom(element.x + leftX, element.y + leftY),
  ];

  return [
    curve(
      pointFrom<GlobalPoint>(
        right[0] - verticalRadius,
        right[1] - horizontalRadius,
      ),
      right,
      right,
      pointFrom<GlobalPoint>(
        right[0] - verticalRadius,
        right[1] + horizontalRadius,
      ),
    ), // RIGHT
    curve(
      pointFrom<GlobalPoint>(
        bottom[0] + verticalRadius,
        bottom[1] - horizontalRadius,
      ),
      bottom,
      bottom,
      pointFrom<GlobalPoint>(
        bottom[0] - verticalRadius,
        bottom[1] - horizontalRadius,
      ),
    ), // BOTTOM
    curve(
      pointFrom<GlobalPoint>(
        left[0] + verticalRadius,
        left[1] + horizontalRadius,
      ),
      left,
      left,
      pointFrom<GlobalPoint>(
        left[0] + verticalRadius,
        left[1] - horizontalRadius,
      ),
    ), // LEFT
    curve(
      pointFrom<GlobalPoint>(
        top[0] - verticalRadius,
        top[1] + horizontalRadius,
      ),
      top,
      top,
      pointFrom<GlobalPoint>(
        top[0] + verticalRadius,
        top[1] + horizontalRadius,
      ),
    ), // TOP
  ];
}

/**
 * Get the **unrotated** building components of a diamond element
 * in the form of line segments and curves as a tuple, in this order.
 *
 * @param element The element to deconstruct
 * @param offset An optional offset
 * @returns Tuple of line **unrotated** segments (0) and curves (1)
 */
/**
 * The outline of an ellipse's wedge (see `EllipseArc`), before the element's
 * rotation: the two edges from the centre and the arc, as cubic curves.
 *
 * With an `offset` the outline is the one that far outside of the wedge: the
 * edges moved sideways, the arc on a larger ellipse, and straight joins
 * between them.
 */
export function deconstructEllipseArcElement(
  element: ExcalidrawEllipseArcElement,
  offset: number = 0,
): ElementShape {
  const cachedShape = getElementShapesCacheEntry(element, offset);

  if (cachedShape) {
    return cachedShape;
  }

  const cx = element.x + element.width / 2;
  const cy = element.y + element.height / 2;
  const rx = element.width / 2;
  const ry = element.height / 2;
  const { start, sweep } = element.arc;
  const end = start + sweep;

  const pointAt = (angle: number, extraRadius = 0) =>
    pointFrom<GlobalPoint>(
      cx + (rx + extraRadius) * Math.cos(angle),
      cy + (ry + extraRadius) * Math.sin(angle),
    );

  // A cubic curve follows up to an eighth of an ellipse to within a few
  // millionths of its radius.
  const pieces = Math.max(1, Math.ceil(sweep / (Math.PI / 4)));
  const step = sweep / pieces;
  const handle = (4 / 3) * Math.tan(step / 4);
  const curves: Curve<GlobalPoint>[] = [];
  for (let i = 0; i < pieces; i++) {
    const from = start + i * step;
    const to = from + step;
    const [fromX, fromY] = pointAt(from, offset);
    const [toX, toY] = pointAt(to, offset);
    curves.push(
      curve(
        pointFrom<GlobalPoint>(fromX, fromY),
        pointFrom<GlobalPoint>(
          fromX - handle * (rx + offset) * Math.sin(from),
          fromY + handle * (ry + offset) * Math.cos(from),
        ),
        pointFrom<GlobalPoint>(
          toX + handle * (rx + offset) * Math.sin(to),
          toY - handle * (ry + offset) * Math.cos(to),
        ),
        pointFrom<GlobalPoint>(toX, toY),
      ),
    );
  }

  const center = pointFrom<GlobalPoint>(cx, cy);
  let lines: LineSegment<GlobalPoint>[];

  if (offset === 0) {
    lines = [
      lineSegment(center, pointAt(start)),
      lineSegment(pointAt(end), center),
    ];
  } else {
    // how far to move an edge sideways, away from the wedge: across the edge,
    // on the side the arc doesn't run to (for the end edge: runs from)
    const sideways = (angle: number, awayFromArc: 1 | -1) => {
      const [x, y] = pointAt(angle);
      const length = Math.hypot(x - cx, y - cy) || 1;
      const across = [-(y - cy) / length, (x - cx) / length];
      // the direction the arc runs in at this angle
      const along = [-rx * Math.sin(angle), ry * Math.cos(angle)];
      const sign =
        Math.sign(across[0] * along[0] + across[1] * along[1]) * awayFromArc;
      return [across[0] * sign * offset, across[1] * sign * offset] as const;
    };
    const moved = (point: GlobalPoint, by: readonly [number, number]) =>
      pointFrom<GlobalPoint>(point[0] + by[0], point[1] + by[1]);

    const startShift = sideways(start, -1);
    const endShift = sideways(end, 1);
    const startEdgeEnd = moved(pointAt(start), startShift);
    const endEdgeStart = moved(pointAt(end), endShift);
    const startCenter = moved(center, startShift);
    const endCenter = moved(center, endShift);

    lines = [
      lineSegment(startCenter, startEdgeEnd),
      lineSegment(startEdgeEnd, pointAt(start, offset)),
      lineSegment(pointAt(end, offset), endEdgeStart),
      lineSegment(endEdgeStart, endCenter),
      lineSegment(endCenter, startCenter),
    ];
  }

  const shape = [lines, curves] as ElementShape;

  setElementShapesCacheEntry(element, shape, offset);

  return shape;
}

/** the point on the outline of an ellipse's wedge that is closest to a point */
export const getClosestPointOnEllipseArcOutline = (
  element: ExcalidrawEllipseArcElement,
  elementsMap: ElementsMap,
  point: GlobalPoint,
): GlobalPoint => {
  const center = elementCenterPoint(element, elementsMap);
  // against the outline as it is before the element's rotation
  const rotatedPoint = pointRotateRads(
    point,
    center,
    -element.angle as Radians,
  );
  const [edges, curves] = deconstructEllipseArcElement(element);

  const candidates = [
    ...edges.map(([from, to]) => {
      const t = lineSegmentClosestParameter(
        rotatedPoint,
        lineSegment(from, to),
      );
      return pointFrom<GlobalPoint>(
        from[0] + (to[0] - from[0]) * t,
        from[1] + (to[1] - from[1]) * t,
      );
    }),
    ...curves.map((c) => curveClosestPoint(c, rotatedPoint)),
  ];
  const closest = candidates.reduce((best, candidate) =>
    pointDistance(candidate, rotatedPoint) < pointDistance(best, rotatedPoint)
      ? candidate
      : best,
  );

  return pointRotateRads(closest, center, element.angle);
};

export function deconstructDiamondElement(
  element: ExcalidrawDiamondElement,
  offset: number = 0,
): ElementShape {
  const cachedShape = getElementShapesCacheEntry(element, offset);

  if (cachedShape) {
    return cachedShape;
  }

  const baseCorners = getDiamondBaseCorners(element, offset);

  const corners =
    offset > 0
      ? baseCorners.map(
          (corner) =>
            curveCatmullRomCubicApproxPoints(
              curveOffsetPoints(corner, offset),
            )!,
        )
      : [
          [baseCorners[0]],
          [baseCorners[1]],
          [baseCorners[2]],
          [baseCorners[3]],
        ];

  const sides = [
    lineSegment<GlobalPoint>(
      corners[0][corners[0].length - 1][3],
      corners[1][0][0],
    ),
    lineSegment<GlobalPoint>(
      corners[1][corners[1].length - 1][3],
      corners[2][0][0],
    ),
    lineSegment<GlobalPoint>(
      corners[2][corners[2].length - 1][3],
      corners[3][0][0],
    ),
    lineSegment<GlobalPoint>(
      corners[3][corners[3].length - 1][3],
      corners[0][0][0],
    ),
  ];

  const shape = [sides, corners.flat()] as ElementShape;

  setElementShapesCacheEntry(element, shape, offset);

  return shape;
}

// Checks if the first and last point are close enough
// to be considered a loop
export const isPathALoop = (
  points: ExcalidrawLinearElement["points"],
  /** supply if you want the loop detection to account for current zoom */
  zoomValue: Zoom["value"] = 1 as NormalizedZoomValue,
): boolean => {
  if (points.length >= 3) {
    const [first, last] = [points[0], points[points.length - 1]];
    const distance = pointDistance(first, last);

    // Fast path: absolute pixel distance check at 1:1 scale or zoom
    if (distance <= LINE_CONFIRM_THRESHOLD / zoomValue) {
      return true;
    }

    // Relative check for scaled/resized elements:
    // When elements (e.g. from libraries) are scaled up, point coordinates grow proportionally,
    // which causes absolute distance to exceed LINE_CONFIRM_THRESHOLD. By checking the gap ratio
    // relative to the element's overall bounding dimension (<= 10%), we ensure scaled loops
    // preserve their closed status consistently at any size.
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const maxDim = Math.max(maxX - minX, maxY - minY);
    if (maxDim > 0 && distance / maxDim <= 0.1) {
      return true;
    }
  }
  return false;
};

export const getCornerRadius = (x: number, element: ExcalidrawElement) => {
  if (
    element.roundness?.type === ROUNDNESS.PROPORTIONAL_RADIUS ||
    element.roundness?.type === ROUNDNESS.LEGACY
  ) {
    return x * DEFAULT_PROPORTIONAL_RADIUS;
  }

  if (element.roundness?.type === ROUNDNESS.ADAPTIVE_RADIUS) {
    const fixedRadiusSize = element.roundness?.value ?? DEFAULT_ADAPTIVE_RADIUS;

    const CUTOFF_SIZE = fixedRadiusSize / DEFAULT_PROPORTIONAL_RADIUS;

    if (x <= CUTOFF_SIZE) {
      return x * DEFAULT_PROPORTIONAL_RADIUS;
    }

    return fixedRadiusSize;
  }

  return 0;
};

const getDiagonalsForBindableElement = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
) => {
  // for rectangles, shrink the diagonals a bit because there's something
  // going on with the focus points around the corners. Ask Mark for details.
  const OFFSET_PX = element.type === "rectangle" ? 15 : 0;
  const shrinkSegment = (seg: LineSegment<GlobalPoint>) => {
    const v = vectorNormalize(vectorFromPoint(seg[1], seg[0]));
    const offset = vectorScale(v, OFFSET_PX);
    return lineSegment<GlobalPoint>(
      pointTranslate(seg[0], offset),
      pointTranslate(seg[1], vectorScale(offset, -1)),
    );
  };

  const center = elementCenterPoint(element, elementsMap);
  const diagonalOne = shrinkSegment(
    isRectangularElement(element)
      ? lineSegment<GlobalPoint>(
          pointRotateRads(
            pointFrom<GlobalPoint>(element.x, element.y),
            center,
            element.angle,
          ),
          pointRotateRads(
            pointFrom<GlobalPoint>(
              element.x + element.width,
              element.y + element.height,
            ),
            center,
            element.angle,
          ),
        )
      : lineSegment<GlobalPoint>(
          pointRotateRads(
            pointFrom<GlobalPoint>(element.x + element.width / 2, element.y),
            center,
            element.angle,
          ),
          pointRotateRads(
            pointFrom<GlobalPoint>(
              element.x + element.width / 2,
              element.y + element.height,
            ),
            center,
            element.angle,
          ),
        ),
  );
  const diagonalTwo = shrinkSegment(
    isRectangularElement(element)
      ? lineSegment<GlobalPoint>(
          pointRotateRads(
            pointFrom<GlobalPoint>(element.x + element.width, element.y),
            center,
            element.angle,
          ),
          pointRotateRads(
            pointFrom<GlobalPoint>(element.x, element.y + element.height),
            center,
            element.angle,
          ),
        )
      : lineSegment<GlobalPoint>(
          pointRotateRads(
            pointFrom<GlobalPoint>(element.x, element.y + element.height / 2),
            center,
            element.angle,
          ),
          pointRotateRads(
            pointFrom<GlobalPoint>(
              element.x + element.width,
              element.y + element.height / 2,
            ),
            center,
            element.angle,
          ),
        ),
  );

  return [diagonalOne, diagonalTwo];
};

/**
 * `onAxis` is true for the midpoints on the element's axes (the side midpoints,
 * or a diamond's vertices), whose direction from the center is unambiguous,
 * and false for a diamond's edge midpoints
 */
const getSnappedMidpointForElbowArrow = (
  element: ExcalidrawBindableElement,
  point: GlobalPoint,
  elementsMap: ElementsMap,
  center: GlobalPoint,
  horizontalThreshold: number,
  verticalThreshold: number,
): { point: GlobalPoint; onAxis: boolean } | undefined => {
  const { x, y, width, height, angle } = element;
  const nonRotated = pointRotateRads(point, center, -angle as Radians);

  const bindingGap = getBindingGap(element);

  if (pointDistance(center, nonRotated) < bindingGap) {
    return undefined;
  }

  const [right, bottom, left, top] = getAllMidpoints(element, elementsMap);

  if (
    nonRotated[0] <= x + width / 2 &&
    nonRotated[1] > center[1] - verticalThreshold &&
    nonRotated[1] < center[1] + verticalThreshold
  ) {
    return { point: left, onAxis: true };
  } else if (
    nonRotated[1] <= y + height / 2 &&
    nonRotated[0] > center[0] - horizontalThreshold &&
    nonRotated[0] < center[0] + horizontalThreshold
  ) {
    return { point: top, onAxis: true };
  } else if (
    nonRotated[0] >= x + width / 2 &&
    nonRotated[1] > center[1] - verticalThreshold &&
    nonRotated[1] < center[1] + verticalThreshold
  ) {
    return { point: right, onAxis: true };
  } else if (
    nonRotated[1] >= y + height / 2 &&
    nonRotated[0] > center[0] - horizontalThreshold &&
    nonRotated[0] < center[0] + horizontalThreshold
  ) {
    return { point: bottom, onAxis: true };
  } else if (element.type === "diamond") {
    // Elbow arrows can also snap to the midpoints of a diamond's edges
    const threshold = Math.max(horizontalThreshold, verticalThreshold);
    const edgeMidpoints = [
      // top-left, top-right, bottom-left, bottom-right
      [x + width / 4, y + height / 4, -1, -1],
      [x + (3 * width) / 4, y + height / 4, 1, -1],
      [x + width / 4, y + (3 * height) / 4, -1, 1],
      [x + (3 * width) / 4, y + (3 * height) / 4, 1, 1],
    ] as const;

    for (const [edgeX, edgeY, dirX, dirY] of edgeMidpoints) {
      // the snap zone sits a binding gap outside the edge
      const zoneCenter = pointFrom<GlobalPoint>(
        edgeX + dirX * bindingGap,
        edgeY + dirY * bindingGap,
      );

      if (pointDistance(zoneCenter, nonRotated) < threshold) {
        return {
          point: pointRotateRads(
            pointFrom<GlobalPoint>(edgeX, edgeY),
            center,
            angle,
          ),
          onAxis: false,
        };
      }
    }
  }

  return undefined;
};

const getSnappedMidpointIndexForSimpleArrow = (
  element: ExcalidrawBindableElement,
  point: GlobalPoint,
  elementsMap: ElementsMap,
  threshold: number,
) => {
  const baseMidpoints = getAllMidpoints(element, elementsMap);

  for (let i = 0; i < baseMidpoints.length; i++) {
    if (
      pointDistance(baseMidpoints[i], point) <= threshold &&
      !hitElementItself({
        point,
        element,
        threshold: 0,
        elementsMap,
        overrideShouldTestInside: true,
      })
    ) {
      return i;
    }
  }

  return -1;
};

export const getAllMidpoints = (
  element: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
): GlobalPoint[] => {
  // An ellipse's wedge has none to snap to: its ellipse's are mostly where
  // there's nothing of it.
  if (isEllipseArcElement(element)) {
    return [];
  }

  const center = elementCenterPoint(element, elementsMap);

  if (element.type === "diamond") {
    return getDiamondBaseCorners(element).map((curve) =>
      pointRotateRads(bezierEquation(curve, 0.5), center, element.angle),
    );
  }

  return [
    pointFrom(element.width, element.height / 2),
    pointFrom(element.width / 2, element.height),
    pointFrom(0, element.height / 2),
    pointFrom(element.width / 2, 0),
  ].map(([x, y]) =>
    pointRotateRads(
      pointFrom<GlobalPoint>(element.x + x, element.y + y),
      center,
      element.angle,
    ),
  );
};

export const getElbowArrowSnapMidPoint = (
  point: GlobalPoint,
  element: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
  zoom: ElementsState["zoom"],
) => {
  if (isEllipseArcElement(element)) {
    return undefined;
  }

  const TOLERANCE = 0.05;
  const maxDistance = maxBindingDistance_simple(zoom) + element.strokeWidth / 2;

  return getSnappedMidpointForElbowArrow(
    element,
    point,
    elementsMap,
    elementCenterPoint(element, elementsMap),
    clamp(TOLERANCE * element.width, 5, maxDistance),
    clamp(TOLERANCE * element.height, 5, maxDistance),
  );
};

export const getSnapOutlineMidPoint = (
  point: GlobalPoint,
  element: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
  zoom: ElementsState["zoom"],
  arrow: { elbowed: boolean },
): GlobalPoint | undefined => {
  if (arrow.elbowed) {
    return getElbowArrowSnapMidPoint(point, element, elementsMap, zoom)?.point;
  }

  const maxDistance = maxBindingDistance_simple(zoom) + element.strokeWidth / 2;
  const idx = getSnappedMidpointIndexForSimpleArrow(
    element,
    point,
    elementsMap,
    maxDistance,
  );

  return idx === -1 ? undefined : getAllMidpoints(element, elementsMap)[idx];
};

export const projectFixedPointOntoDiagonal = (
  arrow: ExcalidrawArrowElement,
  point: GlobalPoint,
  element: ExcalidrawBindableElement,
  startOrEnd: "start" | "end",
  elementsMap: ElementsMap,
  zoom: ElementsState["zoom"],
  isMidpointSnappingEnabled: boolean = true,
): GlobalPoint | null => {
  invariant(arrow.points.length >= 2, "Arrow must have at least two points");
  if (isMidpointSnappingEnabled) {
    const sideMidPoint = getSnapOutlineMidPoint(
      point,
      element,
      elementsMap,
      zoom,
      arrow,
    );
    if (sideMidPoint) {
      return sideMidPoint;
    }
  }

  // Projection needs a meaningful arrow direction
  if (arrow.width < 3 && arrow.height < 3) {
    return null;
  }

  // Do the projection onto the diagonals (or center lines
  // for non-rectangular shapes)
  const [diagonalOne, diagonalTwo] = getDiagonalsForBindableElement(
    element,
    elementsMap,
  );

  // To avoid working with stale arrow state, we use the opposite focus point
  // of the current endpoint, which will always be unchanged during moving of
  // the endpoint. This is only needed when the arrow has only two points.
  let a = LinearElementEditor.getPointAtIndexGlobalCoordinates(
    arrow,
    startOrEnd === "start" ? 1 : arrow.points.length - 2,
    elementsMap,
  );
  if (arrow.points.length === 2) {
    const otherBinding =
      startOrEnd === "start" ? arrow.endBinding : arrow.startBinding;
    const otherBindable =
      otherBinding &&
      (elementsMap.get(otherBinding.elementId) as
        | ExcalidrawBindableElement
        | undefined);
    const otherFocusPoint =
      otherBinding &&
      otherBindable &&
      getGlobalFixedPointForBindableElement(
        normalizeFixedPoint(otherBinding.fixedPoint),
        otherBindable,
        elementsMap,
      );
    if (otherFocusPoint) {
      a = otherFocusPoint;
    }
  }

  // An ellipse's wedge has no lines through its middle to project onto: its
  // element's cross where the wedge's sides meet, and may well run along
  // them. The arrow is aimed at the middle of its way through the wedge
  // instead.
  if (isEllipseArcElement(element)) {
    const through = intersectElementWithLineSegment(
      element,
      elementsMap,
      lineSegment<GlobalPoint>(
        a,
        pointFromVector<GlobalPoint>(
          vectorScale(
            vectorNormalize(vectorFromPoint(point, a)),
            pointDistance(a, point) +
              Math.max(element.width, element.height) * 2,
          ),
          a,
        ),
      ),
    ).sort((p, q) => pointDistanceSq(p, a) - pointDistanceSq(q, a));

    // (from where it goes into the wedge to where it leaves it next, which
    // the first two of its crossings aren't when it starts in the wedge, or
    // at a corner, which two parts of the outline share)
    for (let index = 0; index < through.length - 1; index++) {
      const middle = pointFrom<GlobalPoint>(
        (through[index][0] + through[index + 1][0]) / 2,
        (through[index][1] + through[index + 1][1]) / 2,
      );
      if (
        pointDistance(through[index], through[index + 1]) > 1 &&
        isPointInElement(middle, element, elementsMap)
      ) {
        return middle;
      }
    }

    return null;
  }

  const b = pointFromVector<GlobalPoint>(
    vectorScale(
      vectorFromPoint(point, a),
      2 * pointDistance(a, point) +
        Math.max(
          pointDistance(diagonalOne[0], diagonalOne[1]),
          pointDistance(diagonalTwo[0], diagonalTwo[1]),
        ),
    ),
    a,
  );
  const intersector = lineSegment<GlobalPoint>(b, a);
  const p1 = lineSegmentIntersectionPoints(diagonalOne, intersector);
  const p2 = lineSegmentIntersectionPoints(diagonalTwo, intersector);
  const d1 = p1 && pointDistance(a, p1);
  const d2 = p2 && pointDistance(a, p2);

  let projection = null;
  if (d1 != null && d2 != null) {
    projection = d1 < d2 ? p1 : p2;
  } else {
    projection = p1 || p2 || null;
  }

  if (projection && isPointInElement(projection, element, elementsMap)) {
    return projection;
  }

  return null;
};
