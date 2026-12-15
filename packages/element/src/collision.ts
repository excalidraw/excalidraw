import { invariant, isTransparent, type Bounds } from "@excalidraw/common";
import {
  curveIntersectLineSegment,
  isPointWithinBounds,
  lineSegment,
  lineSegmentIntersectionPoints,
  pointFrom,
  pointFromVector,
  pointRotateRads,
  pointsEqual,
  polygonIncludesPoint,
  vectorFromPoint,
  vectorNormalize,
  vectorScale,
} from "@excalidraw/math";

import {
  ellipse,
  ellipseSegmentInterceptPoints,
} from "@excalidraw/math/ellipse";

import type {
  Curve,
  GlobalPoint,
  LineSegment,
  LocalPoint,
  Radians,
} from "@excalidraw/math";

import { isPathALoop } from "./utils";
import { ellipseArcIncludesAngle } from "./ellipseArc";
import {
  doBoundsIntersect,
  elementCenterPoint,
  getCenterForBounds,
  getCubicBezierCurveBound,
  getDiamondPoints,
  getElementBounds,
  pointInsideBounds,
} from "./bounds";
import {
  hasBoundTextElement,
  isBindableElement,
  isBoundToContainer,
  isEllipseArcElement,
  isFrameLikeElement,
  isFreeDrawElement,
  isIframeLikeElement,
  isImageElement,
  isLinearElement,
  isTextElement,
} from "./typeChecks";
import {
  deconstructDiamondElement,
  deconstructEllipseArcElement,
  deconstructLinearOrFreeDrawElement,
  deconstructRectanguloidElement,
} from "./utils";

import { getTextElementWithAccuratePosition } from "./textElement";
import { getBoundTextElement } from "./boundText";

import { distanceToElement } from "./distance";

import { maxBindingDistance_simple } from "./binding";
import {
  distanceToBindingShape,
  getBindableOutlinePolygon,
  getBindingGroupId,
  getBindingShape,
  getBindingShapeAABB,
  getBindingShapeElementAt,
  getGroupMembersIndex,
  intersectBindingShapeWithLineSegment,
  isCenteredBindingShape,
  isPointInBindingShape,
  isSameBindingTarget,
} from "./bindingShape";

import { hasBackground } from "./comparisons";

import { getFreedrawFillPolygon, getFreedrawMaxStrokeRadius } from "./shape";

import type { BindingShape, GroupMembersIndex } from "./bindingShape";

import type {
  ElementsMap,
  ExcalidrawBindableElement,
  ExcalidrawDiamondElement,
  ExcalidrawElement,
  ExcalidrawEllipseArcElement,
  ExcalidrawEllipseElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
  ExcalidrawRectanguloidElement,
  FixedPointBinding,
  GroupId,
  NonDeleted,
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
  Ordered,
} from "./types";
import type { FrameNameBounds } from "./types";
import type { ElementsState } from "./types";

export const shouldTestInside = (element: ExcalidrawElement) => {
  if (element.type === "arrow") {
    return false;
  }

  const isDraggableFromInside =
    (hasBackground(element.type) && !isTransparent(element.backgroundColor)) ||
    hasBoundTextElement(element) ||
    isIframeLikeElement(element) ||
    isTextElement(element);

  if (element.type === "line") {
    return isDraggableFromInside && isPathALoop(element.points);
  }

  if (element.type === "freedraw") {
    return isDraggableFromInside && isPathALoop(element.points);
  }

  return isDraggableFromInside || isImageElement(element);
};

export type HitTestArgs = {
  point: GlobalPoint;
  element: ExcalidrawElement;
  threshold: number;
  elementsMap: ElementsMap;
  frameNameBound?: FrameNameBounds | null;
  overrideShouldTestInside?: boolean;
};

let cachedPoint: GlobalPoint | null = null;
let cachedElement: WeakRef<ExcalidrawElement> | null = null;
// The ellipse's arc the result was cached for. Elements are mutated in
// place, which the version check below can't see (it compares the element
// with itself), and a changed arc changes what is hit at a point.
let cachedArc: ExcalidrawEllipseElement["arc"] | undefined;
let cachedThreshold: number = Infinity;
let cachedHit: boolean = false;
let cachedOverrideShouldTestInside = false;
let cachedFrameNameBound: FrameNameBounds | null = null;

const frameNameBoundsEqual = (
  a: FrameNameBounds | null,
  b: FrameNameBounds | null,
) =>
  a === b ||
  (!!a &&
    !!b &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height);

export const hitElementItself = ({
  point,
  element,
  threshold,
  elementsMap,
  frameNameBound = null,
  overrideShouldTestInside = false,
}: HitTestArgs) => {
  // Return cached result if the same point and element version is tested again.
  // A cached hit stays valid for any larger threshold, while a cached miss
  // stays valid only for a threshold no larger than the cached one (a larger
  // threshold could turn a miss into a hit).
  // Skipped for container-bound labels — their position can change without
  // their version being bumped (see ElementBounds.getBounds).
  if (
    !isBoundToContainer(element) &&
    cachedPoint &&
    pointsEqual(point, cachedPoint) &&
    (cachedHit ? cachedThreshold <= threshold : cachedThreshold >= threshold) &&
    overrideShouldTestInside === cachedOverrideShouldTestInside &&
    frameNameBoundsEqual(frameNameBound, cachedFrameNameBound)
  ) {
    const derefElement = cachedElement?.deref();
    if (
      derefElement &&
      derefElement.id === element.id &&
      derefElement.version === element.version &&
      derefElement.versionNonce === element.versionNonce &&
      cachedArc === (element.type === "ellipse" ? element.arc : undefined)
    ) {
      return cachedHit;
    }
  }

  // Hit test against a frame's name
  const hitFrameName = frameNameBound
    ? isPointWithinBounds(
        pointFrom(frameNameBound.x - threshold, frameNameBound.y - threshold),
        point,
        pointFrom(
          frameNameBound.x + frameNameBound.width + threshold,
          frameNameBound.y + frameNameBound.height + threshold,
        ),
      )
    : false;

  // Hit test against the extended, rotated bounding box of the element first
  const bounds = getElementBounds(element, elementsMap, true);
  const hitBounds = isPointInRotatedBounds(
    point,
    bounds,
    element.angle,
    // Freedraw bounds follow the centerline points, but the ink extends past them
    isFreeDrawElement(element)
      ? threshold + getFreedrawMaxStrokeRadius(element)
      : threshold,
  );

  // PERF: Bail out early if the point is not even in the
  // rotated bounding box or not hitting the frame name (saves 99%)
  if (!hitBounds && !hitFrameName) {
    return false;
  }

  // Do the precise (and relatively costly) hit test
  const hitElement = (
    overrideShouldTestInside ? true : shouldTestInside(element)
  )
    ? // Since `inShape` tests STRICTLY againt the insides of a shape
      // we would need `onShape` as well to include the "borders"
      isPointInElement(point, element, elementsMap) ||
      isPointOnElementOutline(point, element, elementsMap, threshold)
    : isPointOnElementOutline(point, element, elementsMap, threshold);

  const result = hitElement || hitFrameName;

  // Cache end result (skipped for container-bound labels, whose cache entry
  // is never read above and would otherwise evict a sibling element's entry)
  if (!isBoundToContainer(element)) {
    cachedPoint = point;
    cachedElement = new WeakRef(element);
    cachedArc = element.type === "ellipse" ? element.arc : undefined;
    cachedThreshold = threshold;
    cachedOverrideShouldTestInside = overrideShouldTestInside;
    cachedFrameNameBound = frameNameBound;
    cachedHit = result;
  }

  return result;
};

const isPointInRotatedBounds = (
  point: GlobalPoint,
  bounds: Bounds,
  angle: Radians,
  tolerance = 0,
) => {
  const adjustedPoint =
    angle === 0
      ? point
      : pointRotateRads(point, getCenterForBounds(bounds), -angle as Radians);

  return isPointWithinBounds(
    pointFrom(bounds[0] - tolerance, bounds[1] - tolerance),
    adjustedPoint,
    pointFrom(bounds[2] + tolerance, bounds[3] + tolerance),
  );
};

export const hitElementBoundingBox = (
  point: GlobalPoint,
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  tolerance = 0,
) => {
  const bounds = getElementBounds(element, elementsMap, true);
  return isPointInRotatedBounds(point, bounds, element.angle, tolerance);
};

export const hitElementBoundingBoxOnly = (
  hitArgs: HitTestArgs,
  elementsMap: ElementsMap,
) =>
  !hitElementItself(hitArgs) &&
  // bound text is considered part of the element (even if it's outside the bounding box)
  !hitElementBoundText(
    hitArgs.point,
    hitArgs.element,
    elementsMap,
    hitArgs.threshold,
  ) &&
  hitElementBoundingBox(hitArgs.point, hitArgs.element, elementsMap);

export const hitElementBoundText = (
  point: GlobalPoint,
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  threshold = 0,
): boolean => {
  const boundTextElementCandidate = getBoundTextElement(element, elementsMap);

  if (!boundTextElementCandidate) {
    return false;
  }

  return hitElementItself({
    point,
    element: boundTextElementCandidate,
    threshold,
    elementsMap,
  });
};

// Frame children are clipped to their enclosing frame, so a point outside
// the frame cannot hit them
const isPointClippedByEnclosingFrame = (
  element: ExcalidrawElement,
  point: Readonly<GlobalPoint>,
  elementsMap: ElementsMap,
) => {
  if (!element.frameId) {
    return false;
  }

  const enclosingFrame = elementsMap.get(element.frameId);

  return (
    !!enclosingFrame &&
    isFrameLikeElement(enclosingFrame) &&
    !pointInsideBounds(point, getElementBounds(enclosingFrame, elementsMap))
  );
};

/**
 * How far the point is from the outline of the shape an arrow end there would
 * bind to: positive inside it, negative outside it, and -Infinity when it's
 * further outside than `tolerance` (or in a frame, as frames are only bound to
 * from outside, so that arrows ending in one bind to what's in it)
 */
const bindingShapeBorderDistanceIfClose = (
  shape: BindingShape,
  point: GlobalPoint,
  elementsMap: ElementsMap,
  tolerance: number = 0,
) => {
  // PERF: Run a cheap test to see if the binding element
  // is even close to the element
  const [x, y] = point;
  const t = Math.max(1, tolerance);
  const bounds = [x - t, y - t, x + t, y + t] as Bounds;
  if (
    !shape.members.some((member) =>
      doBoundsIntersect(bounds, getElementBounds(member, elementsMap)),
    )
  ) {
    return -Infinity;
  }

  const isInside = isPointInBindingShape(point, shape, elementsMap);
  if (isInside && isFrameLikeElement(shape.element)) {
    return -Infinity;
  }

  const distance = distanceToBindingShape(shape, elementsMap, point);
  if (isInside) {
    return distance;
  }

  return distance > tolerance ? -Infinity : -distance;
};

/**
 * Whether an arrow endpoint at the point could bind to the element (with the
 * rest of its group, for an arrow outside the group: see `BindingShape`):
 * inside it, or within binding distance of its outline. Unlike
 * `getBindingCandidates`, it ignores frame clipping, as frames may not be
 * sized yet (e.g. while converting skeletons, where frames are sized around
 * their children last)
 */
export const isPointInBindingArea = (
  point: GlobalPoint,
  element: NonDeleted<ExcalidrawBindableElement>,
  elementsMap: ElementsMap,
  zoom: ElementsState["zoom"],
  arrow?: Pick<ExcalidrawElement, "groupIds"> | null,
) => {
  const maxDistance = maxBindingDistance_simple(zoom);
  return (
    bindingShapeBorderDistanceIfClose(
      getBindingShape(element, elementsMap, arrow),
      point,
      elementsMap,
      maxDistance,
    ) > -maxDistance
  );
};

type BindingCandidate = {
  /**
   * what an arrow end at the point binds to: for a group, its element the
   * point is in, or else the closest
   */
  element: NonDeleted<ExcalidrawBindableElement>;
  /** what it binds to: the element alone, or its group */
  shape: BindingShape;
  /** distance to the outline: positive inside, negative outside */
  distance: number;
};

/**
 * Whether the element hides what is behind it from binding — an arrow's or a
 * text label's. Images count as opaque, and frames once they support a
 * background.
 */
export const isOpaqueForBinding = (element: ExcalidrawElement) =>
  isImageElement(element) ||
  (hasBackground(element.type) && !isTransparent(element.backgroundColor));

export type BindingHitTestOptions = {
  /**
   * The arrow to bind, if it exists yet: it binds to the groups it isn't in
   * as a whole (see `BindingShape`), and to the elements of its own as usual
   */
  arrow?: Pick<ExcalidrawElement, "groupIds"> | null;
};

/**
 * What an arrow end at the point could bind to, front to back: elements, and
 * groups (as one shape: see `BindingShape`), within binding distance of the
 * point. Stops at the first opaque element containing the point, since it
 * hides everything behind it. Locked elements can't be bound to, but still
 * hide what is behind them.
 */
const getBindingCandidates = (
  point: Readonly<GlobalPoint>,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  elementsMap: NonDeletedSceneElementsMap,
  zoom: ElementsState["zoom"],
  opts?: BindingHitTestOptions,
): BindingCandidate[] => {
  const maxDistance = maxBindingDistance_simple(zoom);
  const candidates: BindingCandidate[] = [];
  // A frame's children sit just below it in z-order, so a frame's background
  // can't end the search: it only hides the non-children behind it
  let occludingFrameId: ExcalidrawElement["id"] | null = null;
  // a group is tested whole, where its frontmost element is
  const testedGroupIds = new Set<GroupId>();
  // the groups' elements, collected at the first group met, for all of them
  let groupMembers: GroupMembersIndex | undefined;
  // We need to do hit testing from front (end of the array) to back (beginning of the array)
  // because array is ordered from lower z-index to highest and we want element z-index
  // with higher z-index
  for (let index = elements.length - 1; index >= 0; --index) {
    const element = elements[index];

    invariant(
      !element.isDeleted,
      "Elements passed to binding hit tests should not contain deleted elements",
    );

    if (occludingFrameId && element.frameId !== occludingFrameId) {
      continue;
    }

    if (!isBindableElement(element)) {
      continue;
    }

    if (isFrameLikeElement(element)) {
      if (
        isOpaqueForBinding(element) &&
        isPointInElement(point, element, elementsMap)
      ) {
        occludingFrameId = element.id;
      }
    }

    if (isPointClippedByEnclosingFrame(element, point, elementsMap)) {
      continue;
    }

    const groupId = getBindingGroupId(element, opts?.arrow);
    if (groupId) {
      if (testedGroupIds.has(groupId)) {
        continue;
      }
      testedGroupIds.add(groupId);
      groupMembers ??= getGroupMembersIndex(elementsMap);
    }

    const shape = getBindingShape(
      element,
      elementsMap,
      opts?.arrow,
      groupMembers,
    );
    const distance = bindingShapeBorderDistanceIfClose(
      shape,
      point,
      elementsMap,
      maxDistance,
    );

    if (distance > -maxDistance) {
      const bound = getBindingShapeElementAt(shape, elementsMap, point);
      if (!bound.locked) {
        candidates.push({ element: bound, shape, distance });
      }

      if (
        distance >= 0 &&
        shape.members.some(
          (member) =>
            isOpaqueForBinding(member) &&
            isPointInElement(point, member, elementsMap),
        )
      ) {
        break;
      }
    }
  }

  return candidates;
};

/**
 * Whether `point` is inside the bindable element and not clipped away by the
 * frame enclosing it.
 */
export const isPointInsideBindable = (
  point: Readonly<GlobalPoint>,
  element: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
) =>
  !isPointClippedByEnclosingFrame(element, point, elementsMap) &&
  isPointInElement(point, element, elementsMap);

/**
 * All bindable non-frame elements containing `point`, front to back. Unlike
 * `getBindingCandidates`, it does not stop at opaque non-frame shapes so
 * enclosing containers behind a filled child are included too.
 */
const getEnclosingBindableElements = (
  point: Readonly<GlobalPoint>,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  elementsMap: NonDeletedSceneElementsMap,
): ExcalidrawBindableElement[] => {
  const enclosing: ExcalidrawBindableElement[] = [];
  let occludingFrameId: ExcalidrawElement["id"] | null = null;
  for (let index = elements.length - 1; index >= 0; --index) {
    const element = elements[index];
    if (occludingFrameId && element.frameId !== occludingFrameId) {
      continue;
    }
    if (!isBindableElement(element)) {
      continue;
    }
    if (isFrameLikeElement(element)) {
      if (
        isOpaqueForBinding(element) &&
        isPointInElement(point, element, elementsMap)
      ) {
        occludingFrameId = element.id;
      }
      continue;
    }
    if (!element.locked && isPointInsideBindable(point, element, elementsMap)) {
      enclosing.push(element);
    }
  }
  return enclosing;
};

/**
 * The shapes enclosing an elbow arrow endpoint at the start of a creation or
 * endpoint drag gesture, which stay eligible for inside-binding until the
 * gesture finishes. `null` when no shape encloses it.
 *
 * Only the shape the gesture starts in and the shapes enclosing it count, not
 * shapes that merely overlap it, e.g. hidden behind it or touching it. That is
 * the endpoint's bound shape, or for an unbound endpoint the shape the binding
 * hit test picks there. An orbiting end sits in its shape's binding gap,
 * outside the shape, so that shape itself doesn't count.
 */
export const getElbowDragEnclosingIds = (
  point: Readonly<GlobalPoint>,
  draggedBinding: FixedPointBinding | null,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  elementsMap: NonDeletedSceneElementsMap,
  zoom: ElementsState["zoom"],
  arrow: Pick<ExcalidrawElement, "groupIds">,
): readonly ExcalidrawBindableElement["id"][] | null => {
  const candidates = getEnclosingBindableElements(point, elements, elementsMap);
  // PERF: Skip the hit test below when nothing encloses the point (e.g. a
  // gesture starting on empty canvas)
  if (candidates.length === 0) {
    return null;
  }
  const startElement = draggedBinding
    ? elementsMap.get(draggedBinding.elementId)
    : getHoveredElementForBinding(point, elements, elementsMap, zoom, {
        arrow,
      });
  if (!startElement || !isBindableElement(startElement)) {
    return null;
  }
  const startShape = getBindingShape(startElement, elementsMap, arrow);
  const enclosing = candidates.filter((element) =>
    isSameBindingTarget(element, startElement, arrow)
      ? draggedBinding?.mode !== "orbit"
      : isBindingShapeInsideOther(
          startShape,
          getBindingShape(element, elementsMap, arrow),
          elementsMap,
        ),
  );
  return enclosing.length > 0 ? enclosing.map((element) => element.id) : null;
};

/**
 * All elements an arrow endpoint at the point could bind to. Always includes
 * the result of `getHoveredElementForBinding` for the same arguments.
 */
export const getAllHoveredElementAtPoint = (
  point: Readonly<GlobalPoint>,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  elementsMap: NonDeletedSceneElementsMap,
  zoom: ElementsState["zoom"],
  opts?: BindingHitTestOptions,
): NonDeleted<ExcalidrawBindableElement>[] =>
  getBindingCandidates(point, elements, elementsMap, zoom, opts).map(
    ({ element }) => element,
  );

export const getHoveredElementForBinding = (
  point: Readonly<GlobalPoint>,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  elementsMap: NonDeletedSceneElementsMap,
  zoom: ElementsState["zoom"],
  opts?: BindingHitTestOptions,
): NonDeleted<ExcalidrawBindableElement> | null => {
  const candidates = getBindingCandidates(
    point,
    elements,
    elementsMap,
    zoom,
    opts,
  );

  if (candidates.length === 0) {
    return null;
  }

  if (candidates.length === 1) {
    return candidates[0].element;
  }

  const closestElements = candidates.sort(
    (a, b) => Math.abs(a.distance) - Math.abs(b.distance),
  );

  // The box of what a candidate binds to: a group's whole, not its element
  // at the point. An element alone keeps its own bounds, which differ from its
  // binding shape's box (e.g. for a rotated ellipse, or an ellipse's wedge).
  const getBounds = ({ shape }: BindingCandidate) =>
    shape.members.length === 1
      ? getElementBounds(shape.members[0], elementsMap)
      : getBindingShapeAABB(shape, elementsMap);

  const candidate = closestElements[0];
  const [cx1, cy1, cx2, cy2] = getBounds(candidate);
  const candidateArea = Math.max(
    0.00001,
    Math.abs(cx2 - cx1) * Math.abs(cy2 - cy1),
  );
  // A smaller element overlapping the closest one takes precedence, but only
  // when the point is inside it: otherwise the closest outline wins, e.g. an
  // arrow ending just inside a container's edge next to a nested element
  const overlaps = closestElements
    .filter((c) => c.element !== candidate.element && c.distance >= 0)
    .map((c) => {
      const [x1, y1, x2, y2] = getBounds(c);
      const overlapWidth = Math.max(0, Math.min(x2, cx2) - Math.max(x1, cx1));
      const overlapHeight = Math.max(0, Math.min(y2, cy2) - Math.max(y1, cy1));
      const area = Math.max(0.00001, Math.abs(x2 - x1) * Math.abs(y2 - y1));

      return {
        ...c,
        overlapPercent: (overlapHeight * overlapWidth) / area,
        relativeArea: area / candidateArea,
      };
    })
    .filter((c) => c.overlapPercent > 0.25 && c.relativeArea < 0.75);

  return candidate.distance >= 0 && overlaps.length > 0
    ? overlaps[0].element
    : candidate.element;
};

/**
 * Intersect a line with an element for binding test
 *
 * @param element
 * @param line
 * @param offset
 * @returns
 */
export const intersectElementWithLineSegment = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  line: LineSegment<GlobalPoint>,
  offset: number = 0,
  onlyFirst = false,
): GlobalPoint[] => {
  // First check if the line intersects the element's axis-aligned bounding box
  // as it is much faster than checking intersection against the element's shape
  const intersectorBounds = [
    Math.min(line[0][0] - offset, line[1][0] - offset),
    Math.min(line[0][1] - offset, line[1][1] - offset),
    Math.max(line[0][0] + offset, line[1][0] + offset),
    Math.max(line[0][1] + offset, line[1][1] + offset),
  ] as Bounds;
  const elementBounds = getElementBounds(element, elementsMap);

  if (!doBoundsIntersect(intersectorBounds, elementBounds)) {
    return [];
  }

  // Do the actual intersection test against the element's shape
  switch (element.type) {
    case "text":
      return intersectRectanguloidWithLineSegment(
        getTextElementWithAccuratePosition(element, elementsMap),
        elementsMap,
        line,
        offset,
        onlyFirst,
      );
    case "rectangle":
    case "stickynote":
    case "image":
    case "iframe":
    case "embeddable":
    case "frame":
    case "selection":
    case "magicframe":
      return intersectRectanguloidWithLineSegment(
        element,
        elementsMap,
        line,
        offset,
        onlyFirst,
      );
    case "diamond":
      return intersectDiamondWithLineSegment(
        element,
        elementsMap,
        line,
        offset,
        onlyFirst,
      );
    case "ellipse":
      return isEllipseArcElement(element)
        ? intersectEllipseArcWithLineSegment(
            element,
            elementsMap,
            line,
            offset,
            onlyFirst,
          )
        : intersectEllipseWithLineSegment(element, elementsMap, line, offset);
    case "line":
    case "freedraw":
    case "arrow":
      return intersectLinearOrFreeDrawWithLineSegment(
        element,
        line,
        elementsMap,
        onlyFirst,
      );
  }
};

const CURVE_BOUNDS_EPSILON = 1e-6;

const curveIntersections = (
  curves: Curve<GlobalPoint>[],
  segment: LineSegment<GlobalPoint>,
  intersections: GlobalPoint[],
  center: GlobalPoint,
  angle: Radians,
  onlyFirst = false,
) => {
  // Pad the segment bounds so an axis-aligned segment passing exactly through
  // the joint of two curves still overlaps their bounds, as
  // `doBoundsIntersect` treats bounds that only touch as not intersecting
  const b2 = [
    Math.min(segment[0][0], segment[1][0]) - CURVE_BOUNDS_EPSILON,
    Math.min(segment[0][1], segment[1][1]) - CURVE_BOUNDS_EPSILON,
    Math.max(segment[0][0], segment[1][0]) + CURVE_BOUNDS_EPSILON,
    Math.max(segment[0][1], segment[1][1]) + CURVE_BOUNDS_EPSILON,
  ] as Bounds;

  for (const c of curves) {
    // Optimize by doing a cheap bounding box check first
    const b1 = getCubicBezierCurveBound(c[0], c[1], c[2], c[3]);

    if (!doBoundsIntersect(b1, b2)) {
      continue;
    }

    const hits = curveIntersectLineSegment(c, segment);

    if (hits.length > 0) {
      for (const j of hits) {
        intersections.push(pointRotateRads(j, center, angle));
      }

      if (onlyFirst) {
        return intersections;
      }
    }
  }

  return intersections;
};

const lineIntersections = (
  lines: LineSegment<GlobalPoint>[],
  segment: LineSegment<GlobalPoint>,
  intersections: GlobalPoint[],
  center: GlobalPoint,
  angle: Radians,
  onlyFirst = false,
) => {
  for (const l of lines) {
    const intersection = lineSegmentIntersectionPoints(l, segment);
    if (intersection) {
      intersections.push(pointRotateRads(intersection, center, angle));

      if (onlyFirst) {
        return intersections;
      }
    }
  }

  return intersections;
};

const intersectLinearOrFreeDrawWithLineSegment = (
  element: ExcalidrawLinearElement | ExcalidrawFreeDrawElement,
  segment: LineSegment<GlobalPoint>,
  elementsMap: ElementsMap,
  onlyFirst = false,
): GlobalPoint[] => {
  // NOTE: This is the only one which return the decomposed elements
  // rotated! This is due to taking advantage of roughjs definitions.
  const [lines, curves] = deconstructLinearOrFreeDrawElement(
    element,
    elementsMap,
  );
  const intersections: GlobalPoint[] = [];

  for (const l of lines) {
    const intersection = lineSegmentIntersectionPoints(l, segment);
    if (intersection) {
      intersections.push(intersection);

      if (onlyFirst) {
        return intersections;
      }
    }
  }

  for (const c of curves) {
    // Optimize by doing a cheap bounding box check first
    const b1 = getCubicBezierCurveBound(c[0], c[1], c[2], c[3]);
    const b2 = [
      Math.min(segment[0][0], segment[1][0]),
      Math.min(segment[0][1], segment[1][1]),
      Math.max(segment[0][0], segment[1][0]),
      Math.max(segment[0][1], segment[1][1]),
    ] as Bounds;

    if (!doBoundsIntersect(b1, b2)) {
      continue;
    }

    const hits = curveIntersectLineSegment(c, segment, {
      iterLimit: 10,
    });

    if (hits.length > 0) {
      intersections.push(...hits);

      if (onlyFirst) {
        return intersections;
      }
    }
  }

  return intersections;
};

const intersectRectanguloidWithLineSegment = (
  element: ExcalidrawRectanguloidElement,
  elementsMap: ElementsMap,
  segment: LineSegment<GlobalPoint>,
  offset: number = 0,
  onlyFirst = false,
): GlobalPoint[] => {
  const center = elementCenterPoint(element, elementsMap);
  // To emulate a rotated rectangle we rotate the point in the inverse angle
  // instead. It's all the same distance-wise.
  const rotatedA = pointRotateRads<GlobalPoint>(
    segment[0],
    center,
    -element.angle as Radians,
  );
  const rotatedB = pointRotateRads<GlobalPoint>(
    segment[1],
    center,
    -element.angle as Radians,
  );
  const rotatedIntersector = lineSegment(rotatedA, rotatedB);

  // Get the element's building components we can test against
  const [sides, corners] = deconstructRectanguloidElement(element, offset);

  const intersections: GlobalPoint[] = [];

  lineIntersections(
    sides,
    rotatedIntersector,
    intersections,
    center,
    element.angle,
    onlyFirst,
  );

  if (onlyFirst && intersections.length > 0) {
    return intersections;
  }

  curveIntersections(
    corners,
    rotatedIntersector,
    intersections,
    center,
    element.angle,
    onlyFirst,
  );

  return intersections;
};

/**
 *
 * @param element
 * @param a
 * @param b
 * @returns
 */
const intersectDiamondWithLineSegment = (
  element: ExcalidrawDiamondElement,
  elementsMap: ElementsMap,
  l: LineSegment<GlobalPoint>,
  offset: number = 0,
  onlyFirst = false,
): GlobalPoint[] => {
  const center = elementCenterPoint(element, elementsMap);

  // Rotate the point to the inverse direction to simulate the rotated diamond
  // points. It's all the same distance-wise.
  const rotatedA = pointRotateRads(l[0], center, -element.angle as Radians);
  const rotatedB = pointRotateRads(l[1], center, -element.angle as Radians);
  const rotatedIntersector = lineSegment(rotatedA, rotatedB);

  const [sides, corners] = deconstructDiamondElement(element, offset);
  const intersections: GlobalPoint[] = [];

  lineIntersections(
    sides,
    rotatedIntersector,
    intersections,
    center,
    element.angle,
    onlyFirst,
  );

  if (onlyFirst && intersections.length > 0) {
    return intersections;
  }

  curveIntersections(
    corners,
    rotatedIntersector,
    intersections,
    center,
    element.angle,
    onlyFirst,
  );

  return intersections;
};

/**
 * Where a line segment crosses the outline of an ellipse's wedge: its two
 * edges, and the ellipse where the arc runs. (Not the arc's curves from
 * `deconstructEllipseArcElement()`: a segment through the joint of two of
 * them, as one towards the centre often is, can miss both.)
 */
const intersectEllipseArcWithLineSegment = (
  element: ExcalidrawEllipseArcElement,
  elementsMap: ElementsMap,
  l: LineSegment<GlobalPoint>,
  offset: number = 0,
  onlyFirst = false,
): GlobalPoint[] => {
  const center = elementCenterPoint(element, elementsMap);
  const rotatedIntersector = lineSegment(
    pointRotateRads(l[0], center, -element.angle as Radians),
    pointRotateRads(l[1], center, -element.angle as Radians),
  );

  const [edges] = deconstructEllipseArcElement(element, offset);
  const intersections: GlobalPoint[] = [];

  lineIntersections(
    edges,
    rotatedIntersector,
    intersections,
    center,
    element.angle,
    onlyFirst,
  );

  if (onlyFirst && intersections.length > 0) {
    return intersections;
  }

  const rx = element.width / 2 + offset;
  const ry = element.height / 2 + offset;
  for (const p of ellipseSegmentInterceptPoints(
    ellipse(center, rx, ry),
    rotatedIntersector,
  )) {
    const angle = Math.atan2((p[1] - center[1]) / ry, (p[0] - center[0]) / rx);
    if (ellipseArcIncludesAngle(element.arc, angle)) {
      intersections.push(pointRotateRads(p, center, element.angle));
    }
  }

  return intersections;
};

/**
 *
 * @param element
 * @param a
 * @param b
 * @returns
 */
const intersectEllipseWithLineSegment = (
  element: ExcalidrawEllipseElement,
  elementsMap: ElementsMap,
  l: LineSegment<GlobalPoint>,
  offset: number = 0,
): GlobalPoint[] => {
  const center = elementCenterPoint(element, elementsMap);

  const rotatedA = pointRotateRads(l[0], center, -element.angle as Radians);
  const rotatedB = pointRotateRads(l[1], center, -element.angle as Radians);

  return ellipseSegmentInterceptPoints(
    ellipse(center, element.width / 2 + offset, element.height / 2 + offset),
    lineSegment(rotatedA, rotatedB),
  ).map((p) => pointRotateRads(p, center, element.angle));
};

/**
 * Check if the given point is considered on the given shape's border
 *
 * @param point
 * @param element
 * @param tolerance
 * @returns
 */
const isPointOnElementOutline = (
  point: GlobalPoint,
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  tolerance = 1,
) => distanceToElement(element, elementsMap, point) <= tolerance;

/**
 * Check if the given point is considered inside the element's border
 *
 * @param point
 * @param element
 * @returns
 */
export const isPointInElement = (
  point: GlobalPoint,
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
) => {
  if (
    (isLinearElement(element) || isFreeDrawElement(element)) &&
    !isPathALoop(element.points)
  ) {
    // There isn't any "inside" for a non-looping path
    return false;
  }

  if (isEllipseArcElement(element)) {
    // Not by counting crossings as below: the ray used there runs from the
    // centre, where the wedge's edges meet.
    const center = elementCenterPoint(element, elementsMap);
    const [px, py] = pointRotateRads(point, center, -element.angle as Radians);
    const x = (px - center[0]) / (element.width / 2);
    const y = (py - center[1]) / (element.height / 2);
    return (
      x * x + y * y <= 1 &&
      ellipseArcIncludesAngle(element.arc, Math.atan2(y, x), 0)
    );
  }

  if (isFreeDrawElement(element)) {
    // Test before the rotated-bounds check below: the smoothed fill can bulge
    // past the recorded points, and how much of it those bounds would clip
    // depends on the angle. An asymmetric loop's rotated bounds center is also
    // not its rotation pivot.
    const [x1, y1, x2, y2] = getElementBounds(element, elementsMap, true);
    const [px, py] = pointRotateRads(
      point,
      pointFrom<GlobalPoint>((x1 + x2) / 2, (y1 + y2) / 2),
      -element.angle as Radians,
    );

    // The fill follows the centerline rather than the stroke outline, and uses
    // the same even-odd rule as RoughJS's filled curves.
    return polygonIncludesPoint(
      pointFrom<LocalPoint>(px - element.x, py - element.y),
      getFreedrawFillPolygon(element),
    );
  }

  const [x1, y1, x2, y2] = getElementBounds(element, elementsMap);

  if (!isPointWithinBounds(pointFrom(x1, y1), point, pointFrom(x2, y2))) {
    return false;
  }

  const center = pointFrom<GlobalPoint>((x1 + x2) / 2, (y1 + y2) / 2);
  const otherPoint = pointFromVector(
    vectorScale(
      vectorNormalize(vectorFromPoint(point, center, 0.1)),
      Math.max(element.width, element.height) * 2,
    ),
    center,
  );
  const intersector = lineSegment(point, otherPoint);
  const intersections = intersectElementWithLineSegment(
    element,
    elementsMap,
    intersector,
  ).filter((p, pos, arr) => arr.findIndex((q) => pointsEqual(q, p)) === pos);

  return intersections.length % 2 === 1;
};

/**
 * Points of the element to test whether it's inside another: its corners (the
 * tips of a diamond, an ellipse's ends), a little in from its outline
 */
const getContainmentTestPoints = (
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
): GlobalPoint[] => {
  const { x, y, width, height, angle } = element;
  const center = elementCenterPoint(element, elementsMap);
  const offset = (-1 * Math.max(width, height)) / 20; // 5% offset

  if (element.type === "diamond") {
    // Diamond has 4 corner points at the middle of each side
    const [topX, topY, rightX, rightY, bottomX, bottomY, leftX, leftY] =
      getDiamondPoints(element);
    const corners: GlobalPoint[] = [
      pointFrom(x + topX, y + topY - offset), // top
      pointFrom(x + rightX + offset, y + rightY), // right
      pointFrom(x + bottomX, y + bottomY + offset), // bottom
      pointFrom(x + leftX - offset, y + leftY), // left
    ];
    return corners.map((corner) => pointRotateRads(corner, center, angle));
  }
  if (element.type === "ellipse") {
    // For ellipse, test points at the extremes (top, right, bottom, left)
    const cx = x + width / 2;
    const cy = y + height / 2;
    const rx = width / 2;
    const ry = height / 2;
    const corners: GlobalPoint[] = [
      pointFrom(cx, cy - ry - offset), // top
      pointFrom(cx + rx + offset, cy), // right
      pointFrom(cx, cy + ry + offset), // bottom
      pointFrom(cx - rx - offset, cy), // left
    ];
    return corners.map((corner) => pointRotateRads(corner, center, angle));
  }
  // Rectangle and other rectangular shapes (image, text, etc.)
  const corners: GlobalPoint[] = [
    pointFrom(x - offset, y - offset), // top-left
    pointFrom(x + width + offset, y - offset), // top-right
    pointFrom(x + width + offset, y + height + offset), // bottom-right
    pointFrom(x - offset, y + height + offset), // bottom-left
  ];
  return corners.map((corner) => pointRotateRads(corner, center, angle));
};

export const isBindableElementInsideOtherBindable = (
  innerElement: ExcalidrawBindableElement,
  outerElement: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
): boolean =>
  // Check if all corner points of the inner element are inside the outer element
  getContainmentTestPoints(innerElement, elementsMap).every((corner) =>
    isPointInElement(corner, outerElement, elementsMap),
  );

/**
 * Whether what one arrow end binds to is inside what another binds to (see
 * `BindingShape`): its elements' corners are, and, as the outer one may have
 * notches between them (as a group or a wedge of an ellipse may), none of
 * their outlines cross its own
 */
export const isBindingShapeInsideOther = (
  inner: BindingShape,
  outer: BindingShape,
  elementsMap: ElementsMap,
): boolean =>
  (inner.groupId === null || inner.groupId !== outer.groupId) &&
  inner.members.every((member) =>
    getContainmentTestPoints(member, elementsMap).every((corner) =>
      isPointInBindingShape(corner, outer, elementsMap),
    ),
  ) &&
  (isCenteredBindingShape(outer, elementsMap) ||
    inner.members.every((member) => {
      const polygon = getBindableOutlinePolygon(member, elementsMap);
      return polygon.every(
        (point, index) =>
          intersectBindingShapeWithLineSegment(
            outer,
            elementsMap,
            lineSegment(point, polygon[(index + 1) % polygon.length]),
          ).length === 0,
      );
    }));
