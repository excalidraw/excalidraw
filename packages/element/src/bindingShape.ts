import { getCenterForBounds } from "@excalidraw/common";
import {
  bezierEquation,
  convexHull,
  convexPolygonClipByLine,
  convexPolygonClosestPoint,
  distanceToLineSegment,
  lineSegment,
  lineSegmentIntersectionPoints,
  pointDistance,
  pointDistanceSq,
  pointFrom,
  pointRotateRads,
  polygonArea,
  polygonIncludesPoint,
  polygonIsConvex,
  polygonSignedArea,
} from "@excalidraw/math";

import type { Bounds } from "@excalidraw/common";
import type {
  Curve,
  GlobalPoint,
  LineSegment,
  Polygon,
} from "@excalidraw/math";

import { getBindingGap } from "./binding";
import { aabbForElement, elementCenterPoint } from "./bounds";
import {
  hitElementItself,
  intersectElementWithLineSegment,
  isPointInElement,
} from "./collision";
import { distanceToElement } from "./distance";
import {
  HEADING_DOWN,
  HEADING_LEFT,
  HEADING_RIGHT,
  HEADING_UP,
  flipHeading,
  headingForPointFromBounds,
  headingForPointFromElement,
  headingIsHorizontal,
} from "./heading";
import { isBindableElement, isEllipseArcElement } from "./typeChecks";
import {
  deconstructDiamondElement,
  deconstructRectanguloidElement,
} from "./utils";

import type { Heading } from "./heading";
import type {
  ElementsMap,
  ExcalidrawBindableElement,
  ExcalidrawElement,
  ExcalidrawRectanguloidElement,
  GroupId,
  NonDeleted,
} from "./types";

/**
 * What an arrow end binds to: an element, or the whole group the element is
 * in, as one shape, for an arrow that isn't in that group.
 *
 * The binding still names one element of the group, the one its fixed point
 * is on. The group is found from the elements' groups each time, so grouping
 * and ungrouping elements change what arrows bind to without changing the
 * arrows.
 */
export type BindingShape = {
  /** the element the binding names */
  element: NonDeleted<ExcalidrawBindableElement>;
  /** the group bound to as a whole, if it's a group */
  groupId: GroupId | null;
  /**
   * the bindable elements making it up, back to front: the element alone, or
   * those of the group (the group's lines, arrows and freedraws don't count)
   */
  members: readonly NonDeleted<ExcalidrawBindableElement>[];
};

type ArrowGroups = Pick<ExcalidrawElement, "groupIds"> | null | undefined;

/**
 * The group of the element that an arrow binds to as a whole: the outermost
 * of the element's groups that the arrow isn't in. An arrow that is in all of
 * them binds to the element alone, as arrows do to elements in no group.
 */
export const getBindingGroupId = (
  element: Pick<ExcalidrawElement, "groupIds">,
  arrow: ArrowGroups,
): GroupId | null => {
  // (listed innermost first: groups nest, so the arrow is in the outermost
  // ones, if any)
  const { groupIds } = element;
  let index = groupIds.length;
  while (index > 0 && arrow?.groupIds.includes(groupIds[index - 1])) {
    index--;
  }
  return index > 0 ? groupIds[index - 1] : null;
};

/**
 * The bindable elements of each group, back to front, which make up the
 * group's `BindingShape`: for when many groups' shapes are needed at once,
 * which collecting each from all the elements would make slow
 */
export type GroupMembersIndex = ReadonlyMap<
  GroupId,
  readonly NonDeleted<ExcalidrawBindableElement>[]
>;

/**
 * The bindable elements of each group (see `GroupMembersIndex`). It holds the
 * elements themselves: collect it again if elements may have been replaced.
 */
export const getGroupMembersIndex = (
  elementsMap: ElementsMap,
): GroupMembersIndex => {
  const index = new Map<GroupId, NonDeleted<ExcalidrawBindableElement>[]>();
  for (const element of elementsMap.values()) {
    if (element.isDeleted || !isBindableElement(element)) {
      continue;
    }
    for (const groupId of element.groupIds) {
      const members = index.get(groupId);
      if (members) {
        members.push(element as NonDeleted<ExcalidrawBindableElement>);
      } else {
        index.set(groupId, [element as NonDeleted<ExcalidrawBindableElement>]);
      }
    }
  }
  return index;
};

/** What an arrow end bound to the element binds to: see `BindingShape` */
export const getBindingShape = (
  boundElement: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
  arrow: ArrowGroups,
  /** the groups' elements, if already collected from `elementsMap` */
  groupMembers?: GroupMembersIndex,
): BindingShape => {
  const element = boundElement as NonDeleted<ExcalidrawBindableElement>;
  const groupId = getBindingGroupId(element, arrow);
  if (!groupId) {
    return { element, groupId, members: [element] };
  }

  let members: NonDeleted<ExcalidrawBindableElement>[] = [];
  if (groupMembers) {
    members = [...(groupMembers.get(groupId) ?? [])];
  } else {
    for (const candidate of elementsMap.values()) {
      if (
        !candidate.isDeleted &&
        isBindableElement(candidate) &&
        candidate.groupIds.includes(groupId)
      ) {
        members.push(candidate as NonDeleted<ExcalidrawBindableElement>);
      }
    }
  }
  // The element itself, if it isn't among them: one not in the map yet (e.g.
  // being created), or a deleted one only when nothing else of the group is
  // left, so that the shape is never empty
  if (
    !members.some((member) => member.id === element.id) &&
    (!element.isDeleted || members.length === 0)
  ) {
    members.push(element);
  }

  return { element, groupId, members };
};

/**
 * Whether an arrow bound to one of the elements is bound to the same thing as
 * one bound to the other: they're the same element, or in the group the
 * arrow binds to as a whole
 */
export const isSameBindingTarget = (
  a: Pick<ExcalidrawElement, "id" | "groupIds"> | null | undefined,
  b: Pick<ExcalidrawElement, "id" | "groupIds"> | null | undefined,
  arrow: ArrowGroups,
): boolean => {
  if (!a || !b) {
    return false;
  }
  if (a.id === b.id) {
    return true;
  }
  const groupId = getBindingGroupId(a, arrow);
  return groupId !== null && groupId === getBindingGroupId(b, arrow);
};

// ---------------------------------------------------------------------------
// outlines

// pieces of a corner's curve, and of a whole ellipse's outline
const CORNER_PIECES = 4;
const ELLIPSE_PIECES = 32;

const sampleCurve = (c: Curve<GlobalPoint>, pieces: number) =>
  Array.from({ length: pieces + 1 }, (_, i) => bezierEquation(c, i / pieces));

/** The element's outline as a polygon, before the element's rotation */
const getUnrotatedOutline = (
  element: ExcalidrawBindableElement,
): GlobalPoint[] => {
  const rx = element.width / 2;
  const ry = element.height / 2;
  const cx = element.x + rx;
  const cy = element.y + ry;

  if (isEllipseArcElement(element)) {
    const { start, sweep } = element.arc;
    const pieces = Math.max(
      2,
      Math.ceil((Math.abs(sweep) / (Math.PI * 2)) * ELLIPSE_PIECES),
    );
    return [
      pointFrom<GlobalPoint>(cx, cy),
      ...Array.from({ length: pieces + 1 }, (_, i) => {
        const angle = start + (sweep * i) / pieces;
        return pointFrom<GlobalPoint>(
          cx + rx * Math.cos(angle),
          cy + ry * Math.sin(angle),
        );
      }),
    ];
  }

  if (element.type === "ellipse") {
    return Array.from({ length: ELLIPSE_PIECES }, (_, i) => {
      const angle = (Math.PI * 2 * i) / ELLIPSE_PIECES;
      return pointFrom<GlobalPoint>(
        cx + rx * Math.cos(angle),
        cy + ry * Math.sin(angle),
      );
    });
  }

  const [sides, corners] =
    element.type === "diamond"
      ? deconstructDiamondElement(element)
      : deconstructRectanguloidElement(
          element as ExcalidrawRectanguloidElement,
        );

  // (convex: the hull puts the pieces in order)
  return convexHull([
    ...sides.flat(),
    ...corners.flatMap((corner) => sampleCurve(corner, CORNER_PIECES)),
  ]);
};

type Outline = {
  /** with a positive signed area (see `polygonSignedArea`) */
  polygon: GlobalPoint[];
  convex: boolean;
};

const outlineCache = new WeakMap<
  ExcalidrawElement,
  { version: number; outline: Outline }
>();

/** The element's outline, as a polygon */
const getOutline = (
  element: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
): Outline => {
  const cached = outlineCache.get(element);
  if (cached && cached.version === element.version) {
    return cached.outline;
  }

  const center = elementCenterPoint(element, elementsMap);
  const polygon = getUnrotatedOutline(element).map((point) =>
    pointRotateRads(point, center, element.angle),
  );
  if (polygonSignedArea(polygon) < 0) {
    polygon.reverse();
  }
  const outline = { polygon, convex: polygonIsConvex(polygon) };
  outlineCache.set(element, { version: element.version, outline });

  return outline;
};

/**
 * The element's outline as a polygon: its corners and curves in pieces,
 * winding so that its signed area is positive (see `polygonSignedArea`)
 */
export const getBindableOutlinePolygon = (
  element: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
): readonly GlobalPoint[] => getOutline(element, elementsMap).polygon;

const getPolygonBounds = (points: readonly GlobalPoint[]): Bounds => {
  const bounds: [number, number, number, number] = [
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
  ];
  for (const [x, y] of points) {
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  return bounds;
};

const boundsOverlap = (a: Bounds, b: Bounds, margin: number) =>
  a[0] <= b[2] + margin &&
  b[0] <= a[2] + margin &&
  a[1] <= b[3] + margin &&
  b[1] <= a[3] + margin;

const lerp = (a: GlobalPoint, b: GlobalPoint, t: number) =>
  pointFrom<GlobalPoint>(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);

const translate = (point: GlobalPoint, dx: number, dy: number) =>
  dx === 0 && dy === 0
    ? point
    : pointFrom<GlobalPoint>(point[0] + dx, point[1] + dy);

const edgesOf = (polygon: readonly GlobalPoint[]) =>
  polygon.map((point, i) =>
    lineSegment<GlobalPoint>(point, polygon[(i + 1) % polygon.length]),
  );

const distanceToPolygonOutline = (
  point: GlobalPoint,
  polygon: readonly GlobalPoint[],
) =>
  Math.min(
    ...edgesOf(polygon).map((edge) => distanceToLineSegment(point, edge)),
  );

// ---------------------------------------------------------------------------
// the outline of a group, and the kernel

// how close to another element's outline a piece of outline counts as
// covered by it (the elements touch there)
const COVER_TOLERANCE = 0.5;
// the shortest piece of outline that counts
const MIN_OUTLINE_PIECE = 0.5;
// the smallest kernel that counts: smaller ones are as good as none
const MIN_KERNEL_AREA = 1;

/**
 * The parts of the edge from `a` to `b` (of a polygon with a positive signed
 * area) that are in the other polygon, and so aren't on the outline of both
 * together, as ranges along it: 0 at `a`, 1 at `b`.
 *
 * Where the edge runs along the other polygon's outline (near enough), it's
 * in it if the other polygon is on its outer side (they touch there), and,
 * if it's on its inner side (the edges are the same), if `sharedIsCovered`:
 * one of the polygons keeps that piece of the outline.
 */
const coveredRanges = (
  a: GlobalPoint,
  b: GlobalPoint,
  polygon: readonly GlobalPoint[],
  sharedIsCovered: boolean,
): [number, number][] => {
  const lengthSq = pointDistanceSq(a, b);
  if (lengthSq === 0) {
    return [];
  }

  const segment = lineSegment(a, b);
  const at = [0, 1];
  for (const edge of edgesOf(polygon)) {
    const hit = lineSegmentIntersectionPoints(segment, edge);
    if (hit) {
      at.push(
        ((hit[0] - a[0]) * (b[0] - a[0]) + (hit[1] - a[1]) * (b[1] - a[1])) /
          lengthSq,
      );
    }
  }
  at.sort((x, y) => x - y);

  // (off the edge, out of its polygon: see `polygonSignedArea`)
  const length = Math.sqrt(lengthSq);
  const outX = ((b[1] - a[1]) / length) * COVER_TOLERANCE * 2;
  const outY = (-(b[0] - a[0]) / length) * COVER_TOLERANCE * 2;

  const closed = [...polygon, polygon[0]] as Polygon<GlobalPoint>;
  const ranges: [number, number][] = [];
  for (let i = 0; i < at.length - 1; i++) {
    const [from, to] = [at[i], at[i + 1]];
    if (to - from < 1e-9) {
      continue;
    }
    const middle = lerp(a, b, (from + to) / 2);
    const covered =
      distanceToPolygonOutline(middle, polygon) > COVER_TOLERANCE
        ? polygonIncludesPoint(middle, closed)
        : polygonIncludesPoint(translate(middle, outX, outY), closed) ||
          (sharedIsCovered &&
            polygonIncludesPoint(translate(middle, -outX, -outY), closed));
    if (covered) {
      ranges.push([from, to]);
    }
  }
  return ranges;
};

/** The parts of [0, 1] none of the ranges cover */
const uncoveredRanges = (covered: [number, number][]): [number, number][] => {
  const sorted = [...covered].sort((x, y) => x[0] - y[0]);
  const uncovered: [number, number][] = [];
  let from = 0;
  for (const [start, end] of sorted) {
    if (start > from) {
      uncovered.push([from, start]);
    }
    from = Math.max(from, end);
  }
  if (from < 1) {
    uncovered.push([from, 1]);
  }
  return uncovered;
};

type BindingShapeGeometry = {
  /** one element with a convex outline: all of it sees all of its outline */
  convex: boolean;
  /** the outline of all of the elements together, in pieces */
  outline: LineSegment<GlobalPoint>[];
  /**
   * where all of the outline of one element can be seen from (a convex
   * polygon), or null if from nowhere, or for a group, which arrows aim at
   * where they're pointed (see `clampFocusPointToBindingShape`)
   */
  kernel: GlobalPoint[] | null;
};

const computeGeometry = (
  shape: BindingShape,
  elementsMap: ElementsMap,
): BindingShapeGeometry => {
  const outlines = shape.members.map((member) =>
    getOutline(member, elementsMap),
  );

  if (outlines.length === 1 && outlines[0].convex) {
    const { polygon } = outlines[0];
    return {
      convex: true,
      outline: edgesOf(polygon),
      kernel: polygon,
    };
  }

  const polygons = outlines.map(({ polygon }) => polygon);
  const polygonBounds = polygons.map(getPolygonBounds);
  const outline: LineSegment<GlobalPoint>[] = [];
  // the edges with some of the outline on them: the kernel is on their inner
  // side (as with any polygon's)
  const kernelEdges: LineSegment<GlobalPoint>[] = [];

  polygons.forEach((polygon, index) => {
    for (const edge of edgesOf(polygon)) {
      const [a, b] = edge;
      const edgeBounds = getPolygonBounds(edge);
      const covered = polygons.flatMap((other, otherIndex) =>
        otherIndex !== index &&
        boundsOverlap(edgeBounds, polygonBounds[otherIndex], COVER_TOLERANCE)
          ? coveredRanges(a, b, other, otherIndex < index)
          : [],
      );
      const length = pointDistance(a, b);
      let outlineLength = 0;
      for (const [from, to] of uncoveredRanges(covered)) {
        if ((to - from) * length >= MIN_OUTLINE_PIECE) {
          outline.push(lineSegment(lerp(a, b, from), lerp(a, b, to)));
          outlineLength += (to - from) * length;
        }
      }
      if (outlineLength >= MIN_OUTLINE_PIECE) {
        kernelEdges.push(edge);
      }
    }
  });

  if (polygons.length > 1) {
    return { convex: false, outline, kernel: null };
  }

  const points = polygons.flat();
  const [minX, minY, maxX, maxY] = getPolygonBounds(points);
  let kernel: GlobalPoint[] = [
    pointFrom(minX - 1, minY - 1),
    pointFrom(maxX + 1, minY - 1),
    pointFrom(maxX + 1, maxY + 1),
    pointFrom(minX - 1, maxY + 1),
  ];
  for (const [a, b] of kernelEdges) {
    kernel = convexPolygonClipByLine(kernel, a, b);
    if (kernel.length < 3) {
      break;
    }
  }

  return {
    convex: false,
    outline,
    kernel:
      kernel.length >= 3 && polygonArea(kernel) >= MIN_KERNEL_AREA
        ? kernel
        : null,
  };
};

// Moving a shape whole keeps its geometry: it's kept relative to where its
// first element is, and looked up by where its elements are relative to it.
const geometryCache = new WeakMap<
  ExcalidrawElement,
  Map<
    GroupId | null,
    { key: string; x: number; y: number; geometry: BindingShapeGeometry }
  >
>();

const round = (value: number) => Math.round(value * 1e4) / 1e4;

const getGeometryKey = (shape: BindingShape) => {
  const [first] = shape.members;
  return shape.members
    .map((member) =>
      [
        member.id,
        member.type,
        round(member.x - first.x),
        round(member.y - first.y),
        round(member.width),
        round(member.height),
        member.angle,
        member.roundness?.type,
        member.roundness?.value,
        isEllipseArcElement(member)
          ? `${member.arc.start}/${member.arc.sweep}`
          : "",
      ].join(":"),
    )
    .join("|");
};

/**
 * The shape's geometry, which is where it was when it was worked out: move it
 * by `dx`, `dy` to where it is now
 */
const getGeometry = (
  shape: BindingShape,
  elementsMap: ElementsMap,
): { geometry: BindingShapeGeometry; dx: number; dy: number } => {
  const [first] = shape.members;
  const key = getGeometryKey(shape);
  let entries = geometryCache.get(first);
  const cached = entries?.get(shape.groupId);
  if (cached && cached.key === key) {
    return {
      geometry: cached.geometry,
      dx: first.x - cached.x,
      dy: first.y - cached.y,
    };
  }

  const geometry = computeGeometry(shape, elementsMap);
  if (!entries) {
    entries = new Map();
    geometryCache.set(first, entries);
  }
  entries.set(shape.groupId, { key, x: first.x, y: first.y, geometry });

  return { geometry, dx: 0, dy: 0 };
};

/**
 * The outline of the shape, in pieces: of all of its elements together,
 * where none of the others are (as polygons, their curves in pieces)
 */
export const getBindingShapeOutline = (
  shape: BindingShape,
  elementsMap: ElementsMap,
): LineSegment<GlobalPoint>[] => {
  const { geometry, dx, dy } = getGeometry(shape, elementsMap);
  return geometry.outline.map(([a, b]) =>
    lineSegment(translate(a, dx, dy), translate(b, dx, dy)),
  );
};

// ---------------------------------------------------------------------------
// hit testing

export const isPointInBindingShape = (
  point: GlobalPoint,
  shape: BindingShape,
  elementsMap: ElementsMap,
) =>
  shape.members.some((member) => isPointInElement(point, member, elementsMap));

/**
 * The element of the shape a binding at the point is anchored on: the
 * `preferred` one (e.g. the one bound to already) if the point is in it or
 * not beyond its binding gap off it, or else the frontmost one the point is
 * in, or else the one closest to it
 */
export const getBindingShapeElementAt = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
  preferred?: ExcalidrawBindableElement | null,
): NonDeleted<ExcalidrawBindableElement> => {
  if (shape.members.length === 1) {
    return shape.members[0];
  }
  const preferredMember =
    preferred && shape.members.find((member) => member.id === preferred.id);
  if (
    preferredMember &&
    (isPointInElement(point, preferredMember, elementsMap) ||
      distanceToElement(preferredMember, elementsMap, point) <=
        getBindingGap(preferredMember) + COVER_TOLERANCE)
  ) {
    return preferredMember;
  }
  for (let i = shape.members.length - 1; i >= 0; i--) {
    if (isPointInElement(point, shape.members[i], elementsMap)) {
      return shape.members[i];
    }
  }
  let closest = shape.members[0];
  let closestDistance = Infinity;
  for (const member of shape.members) {
    const distance = distanceToElement(member, elementsMap, point);
    if (distance < closestDistance) {
      closest = member;
      closestDistance = distance;
    }
  }
  return closest;
};

/** How far the point is from the shape's outline, whether in it or not */
export const distanceToBindingShape = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
): number => {
  if (shape.members.length === 1) {
    return distanceToElement(shape.members[0], elementsMap, point);
  }
  if (!isPointInBindingShape(point, shape, elementsMap)) {
    return Math.min(
      ...shape.members.map((member) =>
        distanceToElement(member, elementsMap, point),
      ),
    );
  }
  const { geometry, dx, dy } = getGeometry(shape, elementsMap);
  const p = translate(point, -dx, -dy);
  return Math.min(
    Infinity,
    ...geometry.outline.map((piece) => distanceToLineSegment(p, piece)),
  );
};

/**
 * Whether the point is in the shape or within `distance` of its outline
 * outside it
 */
export const isPointNearBindingShape = (
  point: GlobalPoint,
  shape: BindingShape,
  elementsMap: ElementsMap,
  distance: number,
) =>
  shape.members.some((member) =>
    hitElementItself({
      point,
      element: member,
      elementsMap,
      threshold: distance,
      overrideShouldTestInside: true,
    }),
  );

/** The binding gap of the shape: its elements' widest */
export const getBindingShapeGap = (shape: BindingShape) =>
  Math.max(...shape.members.map((member) => getBindingGap(member)));

/** The axis-aligned box of the shape, grown by `offset` (top, right, bottom, left) */
export const getBindingShapeAABB = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  offset?: [number, number, number, number],
): Bounds => {
  if (shape.members.length === 1) {
    return aabbForElement(shape.members[0], elementsMap, offset);
  }
  const [top, right, bottom, left] = offset ?? [0, 0, 0, 0];
  const boxes = shape.members.map((member) =>
    aabbForElement(member, elementsMap),
  );
  return [
    Math.min(...boxes.map((box) => box[0])) - left,
    Math.min(...boxes.map((box) => box[1])) - top,
    Math.max(...boxes.map((box) => box[2])) + right,
    Math.max(...boxes.map((box) => box[3])) + bottom,
  ];
};

/**
 * Whether the shape is one element that's convex and turned about the middle
 * of its box (e.g. a rectangle, diamond or ellipse, but not a wedge of an
 * ellipse, or a group): lines through the middle of its box cross it, and
 * its sides are where its box's are, which much of the elbow arrow binding
 * goes by. Arrows bind to other shapes by their outline alone.
 */
export const isCenteredBindingShape = (
  shape: BindingShape,
  elementsMap: ElementsMap,
) => {
  if (shape.members.length !== 1) {
    return false;
  }
  const [member] = shape.members;
  if (!getOutline(member, elementsMap).convex) {
    return false;
  }
  const [cx, cy] = elementCenterPoint(member, elementsMap);
  const [mx, my] = getCenterForBounds(aabbForElement(member, elementsMap));
  return Math.abs(cx - mx) < 0.5 && Math.abs(cy - my) < 0.5;
};

// ---------------------------------------------------------------------------
// where arrows meet the outline

/**
 * Where the segment crosses the shape's outline, or, `offset` off it, its
 * elements' outlines pushed out by that much (`"gap"`: by their binding gap),
 * where none of the others are.
 */
export const intersectBindingShapeWithLineSegment = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  segment: LineSegment<GlobalPoint>,
  offset: number | "gap" = 0,
): GlobalPoint[] => {
  const offsetFor = (member: ExcalidrawBindableElement) =>
    offset === "gap" ? getBindingGap(member) : offset;

  if (shape.members.length === 1) {
    return intersectElementWithLineSegment(
      shape.members[0],
      elementsMap,
      segment,
      offsetFor(shape.members[0]),
    );
  }

  // (where elements touch or share an edge, the segment crosses both of
  // their outlines at once, or neither of them is the shape's outline)
  if (offset === 0) {
    const { geometry, dx, dy } = getGeometry(shape, elementsMap);
    return withoutDuplicates(
      geometry.outline
        .map(([a, b]) =>
          lineSegmentIntersectionPoints(
            lineSegment(translate(a, dx, dy), translate(b, dx, dy)),
            segment,
          ),
        )
        .filter((point): point is GlobalPoint => point !== null),
    );
  }

  return withoutDuplicates(
    shape.members.flatMap((member) =>
      intersectElementWithLineSegment(
        member,
        elementsMap,
        segment,
        offsetFor(member),
      ).filter(
        (point) =>
          !shape.members.some(
            (other) =>
              other !== member &&
              (isPointInElement(point, other, elementsMap) ||
                distanceToElement(other, elementsMap, point) <
                  offsetFor(other) - COVER_TOLERANCE),
          ),
      ),
    ),
  );
};

/** The points, without any close to one before them */
const withoutDuplicates = (points: GlobalPoint[]) =>
  points.filter((point, index) =>
    points
      .slice(0, index)
      .every((other) => pointDistance(point, other) > COVER_TOLERANCE),
  );

/**
 * Where a simple arrow orbiting the shape aims for the point to aim at: the
 * point, unless the shape is one concave element, when the closest point
 * that sees all of its outline (its kernel). That way, wherever the arrow
 * comes from, it ends on the outline it meets first without jumping between
 * parts of the outline.
 *
 * A group keeps the point, so that arrows end next to where they're pointed
 * at, on the outline of its elements together that they meet first; they
 * switch from one part of it to another where one hides another. So does an
 * element no point sees all of the outline of.
 */
export const clampFocusPointToBindingShape = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
): GlobalPoint => {
  if (
    shape.members.length > 1 ||
    getOutline(shape.members[0], elementsMap).convex
  ) {
    return point;
  }
  const { geometry, dx, dy } = getGeometry(shape, elementsMap);
  if (geometry.convex || !geometry.kernel) {
    return point;
  }
  return translate(
    convexPolygonClosestPoint(translate(point, -dx, -dy), geometry.kernel),
    dx,
    dy,
  );
};

/** The point of the shape's outline closest to the point */
export const getClosestPointOnBindingShapeOutline = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
): GlobalPoint | null => {
  const { geometry, dx, dy } = getGeometry(shape, elementsMap);
  const p = translate(point, -dx, -dy);
  let closest: GlobalPoint | null = null;
  let closestDistanceSq = Infinity;
  for (const [a, b] of geometry.outline) {
    const lengthSq = pointDistanceSq(a, b);
    const t =
      lengthSq > 0
        ? Math.max(
            0,
            Math.min(
              1,
              ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) /
                lengthSq,
            ),
          )
        : 0;
    const candidate = lerp(a, b, t);
    const distanceSq = pointDistanceSq(candidate, p);
    if (distanceSq < closestDistanceSq) {
      closest = candidate;
      closestDistanceSq = distanceSq;
    }
  }
  return closest && translate(closest, dx, dy);
};

/**
 * Where a simple arrow coming from `from` through `point` aims at the shape:
 * the middle of its way through the shape, from where it goes into it to
 * where it leaves it next (the shape's middle isn't on its way through it,
 * as with a group, or may not be in it, as with a wedge of an ellipse)
 */
export const getBindingShapeAimPoint = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  from: GlobalPoint,
  point: GlobalPoint,
): GlobalPoint | null => {
  const [x1, y1, x2, y2] = getBindingShapeAABB(shape, elementsMap);
  const length = pointDistance(from, point);
  if (length === 0) {
    return null;
  }
  const reach = length + (x2 - x1 + y2 - y1) * 2;
  const through = intersectBindingShapeWithLineSegment(
    shape,
    elementsMap,
    lineSegment<GlobalPoint>(
      from,
      pointFrom<GlobalPoint>(
        from[0] + ((point[0] - from[0]) / length) * reach,
        from[1] + ((point[1] - from[1]) / length) * reach,
      ),
    ),
  ).sort((p, q) => pointDistanceSq(p, from) - pointDistanceSq(q, from));

  // (not the first two crossings when it starts in the shape, or at a corner,
  // which two parts of the outline share)
  for (let index = 0; index < through.length - 1; index++) {
    const middle = lerp(through[index], through[index + 1], 0.5);
    if (
      pointDistance(through[index], through[index + 1]) > 1 &&
      isPointInBindingShape(middle, shape, elementsMap)
    ) {
      return middle;
    }
  }

  return null;
};

// ---------------------------------------------------------------------------
// elbow arrows

/**
 * Whether an elbow arrow bound at the point can leave the shape heading that
 * way, with none of the shape ahead of it
 */
const isClearAhead = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
  heading: Heading,
  reach: number,
) => {
  const from = pointFrom<GlobalPoint>(
    point[0] + heading[0],
    point[1] + heading[1],
  );
  const ahead = lineSegment<GlobalPoint>(
    from,
    pointFrom<GlobalPoint>(
      point[0] + heading[0] * reach,
      point[1] + heading[1] * reach,
    ),
  );
  return !shape.members.some(
    (member) =>
      isPointInElement(from, member, elementsMap) ||
      intersectElementWithLineSegment(member, elementsMap, ahead).length > 0,
  );
};

/** how far to look ahead from a point in the box to be past all of it */
const getReachOut = (aabb: Bounds) =>
  (aabb[2] - aabb[0] + aabb[3] - aabb[1]) * 2;

/**
 * The way the side of the shape's element the point is by faces: the element
 * the end is bound to, while it's by it
 */
const getSideHeading = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
): Heading => {
  const element = getBindingShapeElementAt(
    shape,
    elementsMap,
    point,
    shape.element,
  );
  return headingForPointFromElement(
    element,
    aabbForElement(element, elementsMap),
    point,
  );
};

/**
 * The heading of an elbow arrow bound to the shape at the point, a shape that
 * isn't centered (see `isCenteredBindingShape`): the way the side of its
 * element the point is by faces, so that the arrow points into the element,
 * or else the way its box's side nearest the point faces, unless some of the
 * shape is that way, when the nearest way none of it is.
 */
export const getBindingShapeHeading = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
): Heading => {
  const aabb = getBindingShapeAABB(shape, elementsMap);
  const [cx, cy] = getCenterForBounds(aabb);
  const reach = getReachOut(aabb);
  const side = getSideHeading(shape, elementsMap, point);
  const sector = headingForPointFromBounds(aabb, point);
  const across = headingIsHorizontal(sector)
    ? point[1] < cy
      ? [HEADING_UP, HEADING_DOWN]
      : [HEADING_DOWN, HEADING_UP]
    : point[0] < cx
    ? [HEADING_LEFT, HEADING_RIGHT]
    : [HEADING_RIGHT, HEADING_LEFT];

  return (
    [side, sector, ...across, flipHeading(sector)].find((heading) =>
      isClearAhead(shape, elementsMap, point, heading, reach),
    ) ?? sector
  );
};

/**
 * Where an elbow arrow end at the point binds to the shape, a shape that
 * isn't centered (see `isCenteredBindingShape`): the binding gap off the
 * outline, straight across from the point on the side of the shape's box the
 * point is on. Of the places the line through the point crosses the outline,
 * it's the last one that way: the others have some of the shape between them
 * and the arrow, which would run through it.
 */
export const snapToBindingShapeOutline = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
): GlobalPoint | null => {
  const aabb = getBindingShapeAABB(shape, elementsMap);
  const [cx, cy] = getCenterForBounds(aabb);
  const reach =
    Math.max(aabb[2] - aabb[0], aabb[3] - aabb[1]) * 2 +
    getBindingShapeGap(shape) * 2 +
    pointDistance(point, pointFrom<GlobalPoint>(cx, cy));

  const outermostCrossing = (heading: Heading): GlobalPoint | undefined =>
    intersectBindingShapeWithLineSegment(
      shape,
      elementsMap,
      lineSegment(
        pointFrom<GlobalPoint>(
          point[0] - heading[0] * reach,
          point[1] - heading[1] * reach,
        ),
        pointFrom<GlobalPoint>(
          point[0] + heading[0] * reach,
          point[1] + heading[1] * reach,
        ),
      ),
      "gap",
    ).sort(
      (a, b) => (b[0] - a[0]) * heading[0] + (b[1] - a[1]) * heading[1],
    )[0];

  const heading = headingForPointFromBounds(aabb, point);
  // (the other way to it, where the line that way misses it: by a corner of
  // its box that the shape doesn't reach)
  const otherHeading = headingIsHorizontal(heading)
    ? point[1] < cy
      ? HEADING_UP
      : HEADING_DOWN
    : point[0] < cx
    ? HEADING_LEFT
    : HEADING_RIGHT;

  return outermostCrossing(heading) ?? outermostCrossing(otherHeading) ?? null;
};

/**
 * Where an elbow arrow end orbiting the shape is, bound at the point (its
 * fixed point, a binding gap off the element it's on): there, unless the
 * shape is a group and another of its elements has come over the point,
 * nearer to it than that element, or into its way out of the group (straight
 * off the element's side, which the arrow points into), when it's where
 * binding there puts it (see `snapToBindingShapeOutline`): an arrow can't come
 * into the group between its elements, as it's routed around the group's box.
 * As it's worked out from the point each time, the end goes back to the point
 * once the other element moves away.
 */
export const getElbowArrowEndOnBindingShape = (
  shape: BindingShape,
  elementsMap: ElementsMap,
  point: GlobalPoint,
): GlobalPoint => {
  if (shape.members.length < 2) {
    return point;
  }
  const distance = distanceToElement(shape.element, elementsMap, point);
  const isCovered = shape.members.some(
    (member) =>
      member.id !== shape.element.id &&
      (isPointInElement(point, member, elementsMap) ||
        distanceToElement(member, elementsMap, point) < distance),
  );
  const isWalledIn = () =>
    !isClearAhead(
      shape,
      elementsMap,
      point,
      getSideHeading(shape, elementsMap, point),
      getReachOut(getBindingShapeAABB(shape, elementsMap)),
    );
  return (
    ((isCovered || isWalledIn()) &&
      snapToBindingShapeOutline(shape, elementsMap, point)) ||
    point
  );
};
