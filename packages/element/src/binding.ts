import {
  arrayToMap,
  getFeatureFlag,
  getGridPoint,
  invariant,
  isTransparent,
} from "@excalidraw/common";

import {
  PRECISION,
  clamp,
  lineSegment,
  pointDistance,
  pointDistanceSq,
  pointFrom,
  pointFromArray,
  pointFromVector,
  pointRotateRads,
  pointsEqual,
  vectorFromPoint,
  vectorNormalize,
  vectorScale,
  type GlobalPoint,
} from "@excalidraw/math";

import { getCenterForBounds } from "@excalidraw/common";

import type { LineSegment, LocalPoint, Radians } from "@excalidraw/math";
import type { MapEntry, Mutable } from "@excalidraw/common/utility-types";
import type { Bounds } from "@excalidraw/common";

import type { NullableGridSize } from "@excalidraw/common";

import {
  getAllHoveredElementAtPoint,
  getHoveredElementForBinding,
  intersectElementWithLineSegment,
  isBindingShapeInsideOther,
  isPointInBindingArea,
  isPointInElement,
  isPointInsideBindable,
} from "./collision";
import {
  clampFocusPointToBindingShape,
  distanceToBindingShape,
  getBindingShape,
  getBindingShapeAABB,
  getBindingShapeElementAt,
  getBindingShapeGap,
  getBindingShapeHeading,
  getBindingGroupId,
  getClosestPointOnBindingShapeOutline,
  getGroupMembersIndex,
  intersectBindingShapeWithLineSegment,
  isCenteredBindingShape,
  isPointInBindingShape,
  isPointNearBindingShape,
  isSameBindingTarget,
  snapToBindingShapeOutline,
} from "./bindingShape";
import {
  headingForPointFromElement,
  headingIsHorizontal,
  vectorToHeading,
  type Heading,
} from "./heading";
import { LinearElementEditor } from "./linearElementEditor";
import { mutateElement } from "./mutateElement";
import { handleBindTextResize } from "./textElement";
import { getBoundTextElement } from "./boundText";
import {
  isArrowElement,
  isBindableElement,
  isBoundToContainer,
  isElbowArrow,
  isFrameLikeElement,
  isRectangularElement,
  isRectanguloidElement,
  isTextElement,
} from "./typeChecks";

import { aabbForElement, elementCenterPoint } from "./bounds";
import { updateElbowArrowPoints } from "./elbowArrow";
import {
  deconstructDiamondElement,
  deconstructRectanguloidElement,
  getElbowArrowSnapMidPoint,
  projectFixedPointOntoDiagonal,
} from "./utils";

import { isNonDeletedElement } from "./sceneElements";

import type { RenderEnvironment } from "./renderEnvironment";
import type { Scene } from "./Scene";

import type { ElementUpdate } from "./mutateElement";
import type {
  BindMode,
  ElementsMap,
  ExcalidrawArrowElement,
  ExcalidrawBindableElement,
  ExcalidrawElbowArrowElement,
  ExcalidrawElement,
  ExcalidrawRectanguloidElement,
  ExcalidrawTextElement,
  FixedPoint,
  FixedPointBinding,
  GroupId,
  NonDeleted,
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
  Ordered,
  PointsPositionUpdates,
} from "./types";
import type { ElementsState } from "./types";
import type { BindingShape, GroupMembersIndex } from "./bindingShape";

export type BindingStrategy =
  // Create a new binding with this mode
  | {
      mode: BindMode;
      element: NonDeleted<ExcalidrawBindableElement>;
      focusPoint: GlobalPoint;
    }
  // Break the binding
  | {
      mode: null;
      element?: undefined;
      focusPoint?: undefined;
    }
  // Keep the existing binding
  | {
      mode: undefined;
      element?: undefined;
      focusPoint?: undefined;
    };

/**
 * Whether the binding is to the element, or to what the element is a part of
 * when the arrow binds to its group as a whole (see `BindingShape`)
 */
const isBoundTo = <T extends ExcalidrawElement>(
  binding: FixedPointBinding | null | undefined,
  element: T | null | undefined,
  elementsMap: ElementsMap,
  arrow: Pick<ExcalidrawElement, "groupIds">,
): element is T =>
  !!binding &&
  isSameBindingTarget(elementsMap.get(binding.elementId), element, arrow);

/**
 * Whether what the arrow binds to by `inner` is inside what it binds to by
 * `outer` (nested shapes, see `BindingShape`)
 */
const isNestedIn = (
  inner: ExcalidrawBindableElement,
  outer: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
  arrow: Pick<ExcalidrawElement, "groupIds">,
) =>
  isBindingShapeInsideOther(
    getBindingShape(inner, elementsMap, arrow),
    getBindingShape(outer, elementsMap, arrow),
    elementsMap,
  );

/**
 * gaps exclude element strokeWidth
 *
 * IMPORTANT: currently must be > 0 (this also applies to the computed gap)
 */
export const BASE_BINDING_GAP = 5;
export const BASE_ARROW_MIN_LENGTH = 10;
export const FOCUS_POINT_SIZE = 10 / 1.5;

// Below this size (in px) a bindable element has no meaningful interior to
// anchor a proportional fixedPoint into
const MIN_BINDABLE_SIZE = 1;

export const getBindingGap = (
  // only the stroke width is needed, so the gap can also be computed for a
  // bind target that doesn't exist yet (see `getTextBindingForArrowEndpoint`)
  bindTarget: Pick<ExcalidrawBindableElement, "strokeWidth">,
): number => {
  return BASE_BINDING_GAP + bindTarget.strokeWidth / 2;
};

export const maxBindingDistance_simple = (
  zoom?: ElementsState["zoom"],
): number => {
  const BASE_BINDING_DISTANCE = Math.max(BASE_BINDING_GAP, 15);
  const zoomValue = zoom?.value && zoom.value < 1 ? zoom.value : 1;
  return clamp(
    // reducing zoom impact so that the diff between binding distance and
    // binding gap is kept to minimum when possible
    BASE_BINDING_DISTANCE / (zoomValue * 1.5),
    BASE_BINDING_DISTANCE,
    BASE_BINDING_DISTANCE * 2,
  );
};

export const isBindingEnabled = (appState: {
  isBindingEnabled: ElementsState["isBindingEnabled"];
}): boolean => {
  return appState.isBindingEnabled;
};

export const bindOrUnbindBindingElement = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  draggingPoints: PointsPositionUpdates,
  scenePointerX: number,
  scenePointerY: number,
  scene: Scene,
  appState: Pick<
    ElementsState,
    | "bindMode"
    | "gridModeEnabled"
    | "gridSize"
    | "isBindingEnabled"
    | "isMidpointSnappingEnabled"
    | "selectedLinearElement"
    | "zoom"
  >,
  opts?: {
    newArrow?: boolean;
    altKey?: boolean;
    angleLocked?: boolean;
    initialBinding?: boolean;
    gridSize?: NullableGridSize;
  },
) => {
  const { start, end } = getBindingStrategyForDraggingBindingElementEndpoints(
    arrow,
    draggingPoints,
    scenePointerX,
    scenePointerY,
    scene.getNonDeletedElementsMap(),
    scene.getNonDeletedElements(),
    appState,
    {
      ...opts,
      finalize: true,
    },
  );

  const isMidpointSnappingEnabled =
    appState.isMidpointSnappingEnabled &&
    !opts?.angleLocked &&
    !appState.gridModeEnabled;

  bindOrUnbindBindingElementEdge(
    arrow,
    start,
    "start",
    scene,
    appState.zoom,
    isMidpointSnappingEnabled,
  );
  bindOrUnbindBindingElementEdge(
    arrow,
    end,
    "end",
    scene,
    appState.zoom,
    isMidpointSnappingEnabled,
  );
  if (start.focusPoint || end.focusPoint) {
    // If the strategy dictates a focus point override, then
    // update the arrow points to point to the focus point.
    const updates: PointsPositionUpdates = new Map();
    const elementsMap = scene.getNonDeletedElementsMap();

    if (start.focusPoint) {
      updates.set(0, {
        point:
          updateBoundPoint(
            arrow,
            "startBinding",
            arrow.startBinding,
            getBoundElementOf(arrow.startBinding, elementsMap) ?? start.element,
            elementsMap,
          ) || arrow.points[0],
      });
    }

    if (end.focusPoint) {
      updates.set(arrow.points.length - 1, {
        point:
          updateBoundPoint(
            arrow,
            "endBinding",
            arrow.endBinding,
            getBoundElementOf(arrow.endBinding, elementsMap) ?? end.element,
            elementsMap,
          ) || arrow.points[arrow.points.length - 1],
      });
    }

    LinearElementEditor.movePoints(arrow, scene, updates);
  }

  return { start, end };
};

/**
 * The element the binding names, which its fixed point is on: binding to a
 * group as a whole may have named another of its elements than the hovered
 * one (see `bindBindingElement`)
 */
export const getBoundElementOf = (
  binding: Pick<FixedPointBinding, "elementId"> | null | undefined,
  elementsMap: ElementsMap,
): NonDeleted<ExcalidrawBindableElement> | undefined => {
  const element = binding && elementsMap.get(binding.elementId);
  return element && !element.isDeleted && isBindableElement(element)
    ? (element as NonDeleted<ExcalidrawBindableElement>)
    : undefined;
};

const bindOrUnbindBindingElementEdge = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  { mode, element, focusPoint }: BindingStrategy,
  startOrEnd: "start" | "end",
  scene: Scene,
  zoom: ElementsState["zoom"],
  isMidpointSnappingEnabled = true,
): void => {
  // Bound ends always snap to the outline: Ctrl (binding disabled) leaves
  // the dragged end unbound, and only a new elbow arrow's non-dragged start
  // reverting to orbit binds then, which must snap to its outline too
  if (mode === null) {
    // null means break the binding
    unbindBindingElement(arrow, startOrEnd, scene);
  } else if (mode !== undefined) {
    bindBindingElement(
      arrow,
      element,
      mode,
      startOrEnd,
      scene,
      zoom,
      focusPoint,
      true,
      isMidpointSnappingEnabled,
    );
  }
};

const bindingStrategyForElbowArrowEndpointDragging = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  draggingPoints: PointsPositionUpdates,
  elementsMap: NonDeletedSceneElementsMap,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  appState: Pick<
    ElementsState,
    "isBindingEnabled" | "selectedLinearElement" | "zoom"
  >,
  opts?: {
    altKey?: boolean;
    newArrow?: boolean;
    initialBinding?: boolean;
  },
): {
  start: BindingStrategy;
  end: BindingStrategy;
} => {
  invariant(draggingPoints.size === 1, "Bound elbow arrows cannot be moved");

  const update = draggingPoints.entries().next().value;

  invariant(
    update,
    "There should be a position update for dragging an elbow arrow endpoint",
  );

  const [pointIdx, { point }] = update;
  const globalPoint = LinearElementEditor.getPointGlobalCoordinates(
    arrow,
    point,
    elementsMap,
  );
  const hit = isBindingEnabled(appState)
    ? getHoveredElementForBinding(
        globalPoint,
        elements,
        elementsMap,
        appState.zoom,
        { arrow },
      )
    : null;

  // Shapes that enclosed the start of this creation or endpoint drag gesture
  // stay eligible for inside-binding until the gesture finishes (pointer up).
  const enclosingIds =
    appState.selectedLinearElement?.initialState.elbowDragEnclosingIds;
  const bindInside =
    !!hit &&
    (!!opts?.altKey ||
      (!!opts?.newArrow && !!opts?.initialBinding) ||
      !!enclosingIds?.some((id) =>
        isSameBindingTarget(elementsMap.get(id), hit, arrow),
      )) &&
    isPointInElement(globalPoint, hit, elementsMap);

  const current: BindingStrategy = hit
    ? bindInside
      ? {
          element: hit,
          mode: "inside",
          focusPoint: globalPoint,
        }
      : {
          element: hit,
          mode: "orbit",
          focusPoint: LinearElementEditor.getPointAtIndexGlobalCoordinates(
            arrow,
            pointIdx,
            elementsMap,
          ),
        }
    : {
        mode: null,
      };

  // A new elbow arrow started inside a shape without Alt begins inside-bound
  // and switches to orbiting its start shape whenever the end is outside it.
  let other: BindingStrategy = { mode: undefined };
  if (
    opts?.newArrow &&
    pointIdx !== 0 &&
    arrow.startBinding?.mode === "inside" &&
    !appState.selectedLinearElement?.initialState.arrowStartIsInside
  ) {
    const startElement = elementsMap.get(arrow.startBinding.elementId);
    if (
      startElement &&
      isBindableElement(startElement) &&
      !getBindingShape(startElement, elementsMap, arrow).members.some(
        (member) => isPointInsideBindable(globalPoint, member, elementsMap),
      )
    ) {
      other = {
        element: startElement,
        mode: "orbit",
        focusPoint: LinearElementEditor.getPointAtIndexGlobalCoordinates(
          arrow,
          0,
          elementsMap,
        ),
      };
    }
  }

  return pointIdx === 0
    ? { start: current, end: other }
    : { start: other, end: current };
};

const bindingStrategyForNewSimpleArrowEndpointDragging = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  draggingPoints: PointsPositionUpdates,
  elementsMap: NonDeletedSceneElementsMap,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  startDragged: boolean,
  endDragged: boolean,
  startIdx: number,
  endIdx: number,
  appState: Pick<ElementsState, "selectedLinearElement" | "zoom">,
  globalBindMode?: ElementsState["bindMode"],
  shiftKey?: boolean,
): {
  start: BindingStrategy;
  end: BindingStrategy;
} => {
  let start: BindingStrategy = { mode: undefined };
  let end: BindingStrategy = { mode: undefined };

  const isMultiPoint = arrow.points.length > 2;
  const point = LinearElementEditor.getPointGlobalCoordinates(
    arrow,
    draggingPoints.get(startDragged ? startIdx : endIdx)!.point,
    elementsMap,
  );
  const hitTestOptions = { arrow };
  const hit = getHoveredElementForBinding(
    point,
    elements,
    elementsMap,
    appState.zoom,
    hitTestOptions,
  );

  // With new arrows this handles the binding at arrow creation
  if (startDragged) {
    if (hit) {
      start = {
        element: hit,
        mode: "inside",
        focusPoint: point,
      };
    } else {
      start = { mode: null };
    }

    return { start, end };
  }

  // With new arrows it represents the continuous dragging of the end point
  if (endDragged) {
    const origin = appState?.selectedLinearElement?.initialState.origin;

    // Inside -> inside binding
    if (hit && isBoundTo(arrow.startBinding, hit, elementsMap, arrow)) {
      const center = pointFrom<GlobalPoint>(
        hit.x + hit.width / 2,
        hit.y + hit.height / 2,
      );

      return {
        start: isMultiPoint
          ? { mode: undefined }
          : {
              mode: "inside",
              element: hit,
              focusPoint: origin ?? center,
            },
        end: isMultiPoint
          ? { mode: "orbit", element: hit, focusPoint: point }
          : { mode: "inside", element: hit, focusPoint: point },
      };
    }

    // Check and handle nested shapes
    if (hit && arrow.startBinding) {
      const startBinding = arrow.startBinding;
      const allHits = getAllHoveredElementAtPoint(
        point,
        elements,
        elementsMap,
        appState.zoom,
        hitTestOptions,
      );

      if (
        allHits.some((el) => isBoundTo(startBinding, el, elementsMap, arrow))
      ) {
        const otherElement = elementsMap.get(
          arrow.startBinding.elementId,
        ) as NonDeleted<ExcalidrawBindableElement>;

        invariant(otherElement, "Other element must be in the elements map");

        return {
          start: isMultiPoint
            ? { mode: undefined }
            : {
                mode: isSameBindingTarget(otherElement, hit, arrow)
                  ? "inside"
                  : "orbit",
                element: otherElement,
                focusPoint: origin ?? pointFrom<GlobalPoint>(arrow.x, arrow.y),
              },
          end: {
            mode: "orbit",
            element: hit,
            focusPoint: point,
          },
        };
      }
    }

    // Inside -> outside binding
    if (
      arrow.startBinding &&
      !isBoundTo(arrow.startBinding, hit, elementsMap, arrow)
    ) {
      const otherElement = elementsMap.get(
        arrow.startBinding.elementId,
      ) as NonDeleted<ExcalidrawBindableElement>;
      invariant(otherElement, "Other element must be in the elements map");

      const otherIsInsideBinding =
        !!appState.selectedLinearElement?.initialState.arrowStartIsInside;
      const other: BindingStrategy = {
        mode: otherIsInsideBinding ? "inside" : "orbit",
        element: otherElement,
        focusPoint: shiftKey
          ? elementCenterPoint(otherElement, elementsMap)
          : origin ?? pointFrom<GlobalPoint>(arrow.x, arrow.y),
      };

      // We are hovering another element with the end point
      const isNested = hit && isNestedIn(otherElement, hit, elementsMap, arrow);
      let current: BindingStrategy;
      if (hit) {
        const isInsideBinding =
          globalBindMode === "inside" || globalBindMode === "skip";
        current = {
          mode: isInsideBinding && !isNested ? "inside" : "orbit",
          element: hit,
          focusPoint: isInsideBinding || isNested ? point : point,
        };
      } else {
        current = { mode: null };
      }

      return {
        start: isMultiPoint ? { mode: undefined } : other,
        end: current,
      };
    }

    // No start binding
    if (!arrow.startBinding) {
      if (hit) {
        const isInsideBinding =
          globalBindMode === "inside" || globalBindMode === "skip";

        end = {
          mode: isInsideBinding ? "inside" : "orbit",
          element: hit,
          focusPoint: point,
        };
      } else {
        end = { mode: null };
      }

      return { start, end };
    }
  }

  invariant(false, "New arrow creation should not reach here");
};

const bindingStrategyForSimpleArrowEndpointDragging_complex = (
  point: GlobalPoint,
  currentBinding: FixedPointBinding | null,
  oppositeBinding: FixedPointBinding | null,
  elementsMap: NonDeletedSceneElementsMap,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  globalBindMode: ElementsState["bindMode"],
  arrow: NonDeleted<ExcalidrawArrowElement>,
  zoom: ElementsState["zoom"],
  finalize?: boolean,
): { current: BindingStrategy; other: BindingStrategy } => {
  let current: BindingStrategy = { mode: undefined };
  let other: BindingStrategy = { mode: undefined };

  const isMultiPoint = arrow.points.length > 2;
  const hitTestOptions = { arrow };
  const hit = getHoveredElementForBinding(
    point,
    elements,
    elementsMap,
    zoom,
    hitTestOptions,
  );
  const isOverlapping = oppositeBinding
    ? getAllHoveredElementAtPoint(
        point,
        elements,
        elementsMap,
        zoom,
        hitTestOptions,
      ).some((el) => isBoundTo(oppositeBinding, el, elementsMap, arrow))
    : false;
  const oppositeElement = oppositeBinding
    ? (elementsMap.get(
        oppositeBinding.elementId,
      ) as NonDeleted<ExcalidrawBindableElement>)
    : null;
  const otherIsTransparent =
    isOverlapping && oppositeElement
      ? isTransparent(oppositeElement.backgroundColor)
      : false;
  const isNested =
    hit &&
    oppositeElement &&
    isNestedIn(oppositeElement, hit, elementsMap, arrow);

  // If the global bind mode is in free binding mode, just bind
  // where the pointer is and keep the other end intact
  if (globalBindMode === "inside" || globalBindMode === "skip") {
    current = hit
      ? {
          element:
            !isOverlapping || !oppositeElement || otherIsTransparent
              ? hit
              : oppositeElement,
          focusPoint: point,
          mode: "inside",
        }
      : { mode: null };
    other =
      finalize && hit && isBoundTo(oppositeBinding, hit, elementsMap, arrow)
        ? { mode: null }
        : other;

    return { current, other };
  }

  // Dragged point is outside of any bindable element
  // so we break any existing binding
  if (!hit) {
    return { current: { mode: null }, other };
  }

  // Already inside binding over the same hit element should remain inside bound
  if (
    isBoundTo(currentBinding, hit, elementsMap, arrow) &&
    currentBinding?.mode === "inside"
  ) {
    return {
      current: { mode: "inside", focusPoint: point, element: hit },
      other,
    };
  }

  // The dragged point is inside the hovered bindable element
  if (oppositeBinding) {
    // The opposite binding is on the same element
    if (isBoundTo(oppositeBinding, hit, elementsMap, arrow)) {
      // The opposite binding is on the binding gap of the same element
      if (oppositeBinding.mode === "orbit") {
        current = { element: hit, mode: "orbit", focusPoint: point };
        other = { mode: finalize ? null : undefined };

        return { current, other: isMultiPoint ? { mode: undefined } : other };
      }
      // The opposite binding is inside the same element
      // eslint-disable-next-line no-else-return
      else {
        current = { element: hit, mode: "inside", focusPoint: point };

        return { current, other: isMultiPoint ? { mode: undefined } : other };
      }
    }
    // The opposite binding is on a different element (or nested)
    // eslint-disable-next-line no-else-return
    else {
      // Handle the nested element case
      if (isOverlapping && oppositeElement && !otherIsTransparent) {
        current = {
          element: oppositeElement,
          mode: "inside",
          focusPoint: point,
        };
      } else {
        current = {
          element: hit,
          mode: "orbit",
          focusPoint: isNested ? point : point,
        };
      }

      return { current, other: isMultiPoint ? { mode: undefined } : other };
    }
  }
  // The opposite binding is on a different element or no binding
  else {
    current = {
      element: hit,
      mode: "orbit",
      focusPoint: point,
    };
  }

  // Must return as only one endpoint is dragged, therefore
  // the end binding strategy might accidentally gets overriden
  return { current, other: isMultiPoint ? { mode: undefined } : other };
};

export const getBindingStrategyForDraggingBindingElementEndpoints = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  draggingPoints: PointsPositionUpdates,
  screenPointerX: number,
  screenPointerY: number,
  elementsMap: NonDeletedSceneElementsMap,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  appState: Pick<
    ElementsState,
    | "bindMode"
    | "gridModeEnabled"
    | "gridSize"
    | "isBindingEnabled"
    | "isMidpointSnappingEnabled"
    | "selectedLinearElement"
    | "zoom"
  >,
  opts?: {
    newArrow?: boolean;
    angleLocked?: boolean;
    altKey?: boolean;
    finalize?: boolean;
    initialBinding?: boolean;
    gridSize?: NullableGridSize;
  },
): { start: BindingStrategy; end: BindingStrategy } => {
  if (getFeatureFlag("COMPLEX_BINDINGS")) {
    return getBindingStrategyForDraggingBindingElementEndpoints_complex(
      arrow,
      draggingPoints,
      elementsMap,
      elements,
      appState,
      opts,
    );
  }

  return getBindingStrategyForDraggingBindingElementEndpoints_simple(
    arrow,
    draggingPoints,
    screenPointerX,
    screenPointerY,
    elementsMap,
    elements,
    appState,
    opts,
  );
};

const getBindingStrategyForDraggingBindingElementEndpoints_simple = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  draggingPoints: PointsPositionUpdates,
  scenePointerX: number,
  scenePointerY: number,
  elementsMap: NonDeletedSceneElementsMap,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  appState: Pick<
    ElementsState,
    | "gridModeEnabled"
    | "gridSize"
    | "isBindingEnabled"
    | "isMidpointSnappingEnabled"
    | "selectedLinearElement"
    | "zoom"
  >,
  opts?: {
    newArrow?: boolean;
    angleLocked?: boolean;
    altKey?: boolean;
    finalize?: boolean;
    initialBinding?: boolean;
    gridSize?: NullableGridSize;
  },
): { start: BindingStrategy; end: BindingStrategy } => {
  const startIdx = 0;
  const endIdx = arrow.points.length - 1;
  const startDragged = draggingPoints.has(startIdx);
  const endDragged = draggingPoints.has(endIdx);

  let start: BindingStrategy = { mode: undefined };
  let end: BindingStrategy = { mode: undefined };

  if (arrow.points.length < 2) {
    console.error(
      "Attempting to bind a linear element with less than 2 points",
    );
    // a single-point can't be bound -> cancel
    return { start: { mode: undefined }, end: { mode: undefined } };
  }

  // If none of the ends are dragged, we don't change anything
  if (!startDragged && !endDragged) {
    return { start, end };
  }

  // If both ends are dragged, we don't bind to anything
  // and break existing bindings
  if (startDragged && endDragged) {
    return { start: { mode: null }, end: { mode: null } };
  }

  // Handle simpler elbow arrow binding (before the !isBindingEnabled early
  // return so Ctrl only disables the dragged end without losing a new arrow's
  // start orbit reversion when the end is outside its start shape)
  if (isElbowArrow(arrow)) {
    return bindingStrategyForElbowArrowEndpointDragging(
      arrow,
      draggingPoints,
      elementsMap,
      elements,
      appState,
      opts,
    );
  }

  // If binding is disabled and an endpoint is dragged,
  // we actively break the end binding
  if (!isBindingEnabled(appState)) {
    start = startDragged ? { mode: null } : start;
    end = endDragged ? { mode: null } : end;

    return { start, end };
  }

  const otherBinding = startDragged ? arrow.endBinding : arrow.startBinding;
  const localPoint = draggingPoints.get(
    startDragged ? startIdx : endIdx,
  )?.point;
  invariant(
    localPoint,
    `Local point must be defined for ${
      startDragged ? "start" : "end"
    } dragging`,
  );
  const globalPoint = LinearElementEditor.getPointGlobalCoordinates(
    arrow,
    localPoint,
    elementsMap,
  );
  const hit = getHoveredElementForBinding(
    opts?.angleLocked || appState.gridModeEnabled
      ? pointFrom<GlobalPoint>(scenePointerX, scenePointerY)
      : globalPoint,
    elements,
    elementsMap,
    appState.zoom,
    { arrow },
  );
  const pointInElement =
    hit &&
    (opts?.angleLocked
      ? isPointInElement(
          pointFrom<GlobalPoint>(scenePointerX, scenePointerY),
          hit,
          elementsMap,
        )
      : isPointInElement(globalPoint, hit, elementsMap));
  const otherBindableElement = otherBinding
    ? (elementsMap.get(
        otherBinding.elementId,
      ) as NonDeleted<ExcalidrawBindableElement>)
    : undefined;
  const otherFocusPoint =
    otherBinding &&
    otherBindableElement &&
    getGlobalFixedPointForBindableElement(
      otherBinding.fixedPoint,
      otherBindableElement,
      elementsMap,
    );
  const otherBindingShape =
    otherBindableElement &&
    getBindingShape(otherBindableElement, elementsMap, arrow);
  const otherFocusPointIsInElement =
    otherBindingShape &&
    otherFocusPoint &&
    isPointNearBindingShape(otherFocusPoint, otherBindingShape, elementsMap, 0);
  const otherEndpointInitialBinding =
    appState.selectedLinearElement?.initialState
      .arrowOtherEndpointInitialBinding;

  // Handle outside-outside binding to the same element
  if (
    otherBinding &&
    isBoundTo(otherBinding, hit, elementsMap, arrow) &&
    (!opts?.newArrow || appState.selectedLinearElement?.initialState.origin)
  ) {
    return {
      start: {
        mode: "inside",
        element: hit,
        focusPoint: startDragged
          ? globalPoint
          : // NOTE: Can only affect the start point because new arrows always drag the end point
          opts?.newArrow
          ? pointFromArray<GlobalPoint>(
              getGridPoint(
                appState.selectedLinearElement!.initialState.origin![0],
                appState.selectedLinearElement!.initialState.origin![1],
                opts.gridSize as NullableGridSize,
              ),
            )!
          : otherBindableElement
          ? getGlobalFixedPointForBindableElement(
              otherBinding.fixedPoint,
              otherBindableElement,
              elementsMap,
            )
          : LinearElementEditor.getPointAtIndexGlobalCoordinates(
              arrow,
              0,
              elementsMap,
            ), // startFixedPoint,
      },
      end: {
        mode: "inside",
        element: hit,
        focusPoint: endDragged
          ? globalPoint
          : otherBindableElement
          ? getGlobalFixedPointForBindableElement(
              otherBinding.fixedPoint,
              otherBindableElement,
              elementsMap,
            )
          : LinearElementEditor.getPointAtIndexGlobalCoordinates(
              arrow,
              -1,
              elementsMap,
            ), // endFixedPoint
      },
    };
  }

  // Handle special alt key case to inside bind no matter what
  if (opts?.altKey) {
    return {
      start: startDragged
        ? hit
          ? {
              mode: "inside",
              element: hit,
              focusPoint: globalPoint,
            }
          : { mode: null }
        : start,
      end: endDragged
        ? hit
          ? {
              mode: "inside",
              element: hit,
              focusPoint: globalPoint,
            }
          : { mode: null }
        : end,
    };
  }

  // Handle normal cases
  const current: BindingStrategy = hit
    ? pointInElement
      ? {
          mode: "inside",
          element: hit,
          focusPoint: globalPoint,
        }
      : {
          mode: "orbit",
          element: hit,
          focusPoint:
            projectFixedPointOntoDiagonal(
              arrow,
              opts?.angleLocked
                ? globalPoint
                : appState.gridModeEnabled
                ? snapBoundPointToGrid(
                    pointFrom<GlobalPoint>(scenePointerX, scenePointerY),
                    hit,
                    elementsMap,
                    appState.gridSize as NullableGridSize,
                    arrow,
                    LinearElementEditor.getPointAtIndexGlobalCoordinates(
                      arrow,
                      startDragged ? 1 : -2,
                      elementsMap,
                    ),
                  )
                : globalPoint,
              hit,
              startDragged ? "start" : "end",
              elementsMap,
              appState.zoom,
              appState.isMidpointSnappingEnabled &&
                !opts?.angleLocked &&
                !appState.gridModeEnabled,
            ) || globalPoint,
        }
    : { mode: null };

  const otherEndpoint = LinearElementEditor.getPointAtIndexGlobalCoordinates(
    arrow,
    startDragged ? -1 : 0,
    elementsMap,
  );
  const pointIsCloseToOtherElement =
    otherFocusPoint &&
    otherBindingShape &&
    isPointNearBindingShape(
      globalPoint,
      otherBindingShape,
      elementsMap,
      maxBindingDistance_simple(appState.zoom),
    );
  const otherPointWasInsideAtStart =
    otherEndpointInitialBinding?.mode === "inside";
  const otherNeverOverride = opts?.newArrow
    ? appState.selectedLinearElement?.initialState.arrowStartIsInside
    : otherBinding?.mode === "inside" && otherPointWasInsideAtStart;

  let other: BindingStrategy = { mode: undefined };
  if (!otherNeverOverride) {
    if (
      otherBinding?.mode === "inside" &&
      !otherPointWasInsideAtStart &&
      otherBindableElement &&
      !opts?.newArrow
    ) {
      other = {
        mode: "orbit",
        element: otherBindableElement,
        focusPoint: otherFocusPoint || otherEndpoint,
      };
    } else if (
      otherBindableElement &&
      !otherFocusPointIsInElement &&
      !pointIsCloseToOtherElement &&
      appState.selectedLinearElement?.initialState.altFocusPoint
    ) {
      other = {
        mode: "orbit",
        element: otherBindableElement,
        focusPoint: appState.selectedLinearElement.initialState.altFocusPoint,
      };
    } else if (opts?.angleLocked && otherBindableElement) {
      other = {
        mode: "orbit",
        element: otherBindableElement,
        focusPoint:
          projectFixedPointOntoDiagonal(
            arrow,
            otherEndpoint,
            otherBindableElement,
            startDragged ? "end" : "start",
            elementsMap,
            appState.zoom,
            appState.isMidpointSnappingEnabled,
          ) || otherEndpoint,
      };
    }
  }

  return {
    start: startDragged ? current : other,
    end: endDragged ? current : other,
  };
};

const getBindingStrategyForDraggingBindingElementEndpoints_complex = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  draggingPoints: PointsPositionUpdates,
  elementsMap: NonDeletedSceneElementsMap,
  elements: readonly Ordered<NonDeletedExcalidrawElement>[],
  appState: Pick<
    ElementsState,
    "bindMode" | "isBindingEnabled" | "selectedLinearElement" | "zoom"
  >,
  opts?: {
    newArrow?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    finalize?: boolean;
    initialBinding?: boolean;
  },
): { start: BindingStrategy; end: BindingStrategy } => {
  const globalBindMode = appState.bindMode || "orbit";
  const startIdx = 0;
  const endIdx = arrow.points.length - 1;
  const startDragged = draggingPoints.has(startIdx);
  const endDragged = draggingPoints.has(endIdx);

  let start: BindingStrategy = { mode: undefined };
  let end: BindingStrategy = { mode: undefined };

  if (arrow.points.length < 2) {
    console.error(
      "Attempting to bind a linear element with less than 2 points",
    );
    // a single-point can't be bound -> cancel
    return { start: { mode: undefined }, end: { mode: undefined } };
  }

  // If none of the ends are dragged, we don't change anything
  if (!startDragged && !endDragged) {
    return { start, end };
  }

  // If both ends are dragged, we don't bind to anything
  // and break existing bindings
  if (startDragged && endDragged) {
    return { start: { mode: null }, end: { mode: null } };
  }

  // Handle simpler elbow arrow binding (before the !isBindingEnabled early
  // return so Ctrl only disables the dragged end without losing a new arrow's
  // start orbit reversion when the end is outside its start shape)
  if (isElbowArrow(arrow)) {
    return bindingStrategyForElbowArrowEndpointDragging(
      arrow,
      draggingPoints,
      elementsMap,
      elements,
      appState,
      opts,
    );
  }

  // If binding is disabled and an endpoint is dragged,
  // we actively break the end binding
  if (!isBindingEnabled(appState)) {
    start = startDragged ? { mode: null } : start;
    end = endDragged ? { mode: null } : end;

    return { start, end };
  }

  // Handle new arrow creation separately, as it is special
  if (opts?.newArrow) {
    const { start, end } = bindingStrategyForNewSimpleArrowEndpointDragging(
      arrow,
      draggingPoints,
      elementsMap,
      elements,
      startDragged,
      endDragged,
      startIdx,
      endIdx,
      appState,
      globalBindMode,
      opts?.shiftKey,
    );

    return { start, end };
  }

  // Only the start point is dragged
  if (startDragged) {
    const localPoint = draggingPoints.get(startIdx)?.point;
    invariant(localPoint, "Local point must be defined for start dragging");
    const globalPoint = LinearElementEditor.getPointGlobalCoordinates(
      arrow,
      localPoint,
      elementsMap,
    );

    const { current, other } =
      bindingStrategyForSimpleArrowEndpointDragging_complex(
        globalPoint,
        arrow.startBinding,
        arrow.endBinding,
        elementsMap,
        elements,
        globalBindMode,
        arrow,
        appState.zoom,
        opts?.finalize,
      );

    return { start: current, end: other };
  }

  // Only the end point is dragged
  if (endDragged) {
    const localPoint = draggingPoints.get(endIdx)?.point;
    invariant(localPoint, "Local point must be defined for end dragging");
    const globalPoint = LinearElementEditor.getPointGlobalCoordinates(
      arrow,
      localPoint,
      elementsMap,
    );
    const { current, other } =
      bindingStrategyForSimpleArrowEndpointDragging_complex(
        globalPoint,
        arrow.endBinding,
        arrow.startBinding,
        elementsMap,
        elements,
        globalBindMode,
        arrow,
        appState.zoom,
        opts?.finalize,
      );

    return { start: other, end: current };
  }

  return { start, end };
};

export const bindOrUnbindBindingElements = (
  selectedArrows: NonDeleted<ExcalidrawArrowElement>[],
  scene: Scene,
  appState: Pick<
    ElementsState,
    | "bindMode"
    | "gridModeEnabled"
    | "gridSize"
    | "isBindingEnabled"
    | "isMidpointSnappingEnabled"
    | "selectedLinearElement"
    | "zoom"
  >,
): void => {
  selectedArrows.forEach((arrow) => {
    bindOrUnbindBindingElement(
      arrow,
      new Map(), // No dragging points in this case
      Infinity,
      Infinity,
      scene,
      appState,
    );
  });
};

/**
 * Writes a binding onto the arrow and records the arrow on the bind target,
 * keeping the two sides of the relationship in step: the element the end was
 * bound to before stops listing the arrow, unless the other end is bound to it.
 */
const applyBinding = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  bindableElement: NonDeleted<ExcalidrawBindableElement>,
  binding: FixedPointBinding,
  startOrEnd: "start" | "end",
  scene: Scene,
): void => {
  const field = startOrEnd === "start" ? "startBinding" : "endBinding";
  const otherField = startOrEnd === "start" ? "endBinding" : "startBinding";
  const previousId = arrow[field]?.elementId;
  const previous =
    previousId &&
    previousId !== bindableElement.id &&
    previousId !== arrow[otherField]?.elementId
      ? scene.getNonDeletedElementsMap().get(previousId)
      : null;

  scene.mutateElement(arrow, { [field]: binding });

  if (previous && isBindableElement(previous)) {
    scene.mutateElement(previous, {
      boundElements: previous.boundElements?.filter(
        (element) => element.id !== arrow.id,
      ),
    });
  }

  const boundElementsMap = arrayToMap(bindableElement.boundElements || []);
  if (!boundElementsMap.has(arrow.id)) {
    scene.mutateElement(bindableElement, {
      boundElements: (bindableElement.boundElements || []).concat({
        id: arrow.id,
        type: "arrow",
      }),
    });
  }
};

export const bindBindingElement = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  hoveredElement: NonDeleted<ExcalidrawBindableElement>,
  mode: BindMode,
  startOrEnd: "start" | "end",
  scene: Scene,
  zoom: ElementsState["zoom"],
  focusPoint?: GlobalPoint,
  shouldSnapToOutline = true,
  isMidpointSnappingEnabled = true,
): void => {
  const elementsMap = scene.getNonDeletedElementsMap();

  let binding: FixedPointBinding;
  let boundElement: NonDeleted<ExcalidrawBindableElement>;

  // An arrow binding to a group as a whole is bound by the element given if
  // its fixed point is on (or by) it, or else by the one it's on (or closest
  // to): see `getBindingShapeElementAt`.
  // Inside bound elbow arrow ends stay where they are within the element, with
  // no outline snapping, the same as other arrows
  if (isElbowArrow(arrow) && mode !== "inside") {
    const elbowBinding = getElbowArrowBinding(
      arrow,
      hoveredElement,
      startOrEnd,
      elementsMap,
      zoom,
      shouldSnapToOutline,
      isMidpointSnappingEnabled,
    );
    boundElement = elbowBinding.boundElement;
    binding = {
      elementId: boundElement.id,
      mode: "orbit",
      fixedPoint: elbowBinding.fixedPoint,
    };
  } else {
    boundElement = getBindingShapeElementAt(
      getBindingShape(hoveredElement, elementsMap, arrow),
      elementsMap,
      focusPoint ??
        LinearElementEditor.getPointAtIndexGlobalCoordinates(
          arrow,
          startOrEnd === "start" ? 0 : -1,
          elementsMap,
        ),
      hoveredElement,
    );
    binding = {
      elementId: boundElement.id,
      mode,
      ...calculateFixedPointForNonElbowArrowBinding(
        arrow,
        boundElement,
        startOrEnd,
        elementsMap,
        focusPoint,
      ),
    };
  }

  applyBinding(arrow, boundElement, binding, startOrEnd, scene);
};

/**
 * Whether the arrow's end is bound to an element it's beyond the binding area
 * of, i.e. that it couldn't be bound to in the editor (e.g. a participant's
 * header in a sequence diagram, as laid out by mermaid)
 */
export const isEndBoundBeyondBindingArea = (
  arrow: ExcalidrawArrowElement,
  startOrEnd: "start" | "end",
  elementsMap: NonDeletedSceneElementsMap,
  zoom: ElementsState["zoom"],
): boolean => {
  const binding =
    startOrEnd === "start" ? arrow.startBinding : arrow.endBinding;
  const bindableElement = binding && elementsMap.get(binding.elementId);
  return (
    !!bindableElement &&
    isBindableElement(bindableElement) &&
    !isPointInBindingArea(
      LinearElementEditor.getPointAtIndexGlobalCoordinates(
        arrow,
        startOrEnd === "start" ? 0 : -1,
        elementsMap,
      ),
      bindableElement,
      elementsMap,
      zoom,
      arrow,
    )
  );
};

// how far at least to extend an arrow's end segment looking for what it's
// bound to (see `getBoundEndExtension`)
const MIN_BOUND_END_EXTENSION = 100;

/**
 * Extends the arrow's bound end along its end segment, by the segment's length
 * (at least MIN_BOUND_END_EXTENSION), to find where it would reach the element
 * it's bound to, off the element by the binding gap. Moving the end there
 * restores bindings given to arrows that just fall short of their elements.
 *
 * @returns where to move the end to, or null if it doesn't reach the element
 */
export const getBoundEndExtension = (
  arrow: ExcalidrawArrowElement,
  startOrEnd: "start" | "end",
  elementsMap: NonDeletedSceneElementsMap,
): GlobalPoint | null => {
  const binding =
    startOrEnd === "start" ? arrow.startBinding : arrow.endBinding;
  const bindableElement = binding && elementsMap.get(binding.elementId);
  if (
    !bindableElement ||
    !isBindableElement(bindableElement) ||
    arrow.points.length < 2
  ) {
    return null;
  }

  const end = LinearElementEditor.getPointAtIndexGlobalCoordinates(
    arrow,
    startOrEnd === "start" ? 0 : -1,
    elementsMap,
  );
  const adjacent = LinearElementEditor.getPointAtIndexGlobalCoordinates(
    arrow,
    startOrEnd === "start" ? 1 : -2,
    elementsMap,
  );
  const segmentLength = pointDistance(adjacent, end);
  if (segmentLength < PRECISION) {
    return null;
  }

  const extension = lineSegment(
    end,
    pointFromVector(
      vectorScale(
        vectorNormalize(vectorFromPoint(end, adjacent)),
        Math.max(segmentLength, MIN_BOUND_END_EXTENSION),
      ),
      end,
    ),
  );
  return (
    intersectBindingShapeWithLineSegment(
      getBindingShape(bindableElement, elementsMap, arrow),
      elementsMap,
      extension,
      "gap",
    ).sort((a, b) => pointDistanceSq(a, end) - pointDistanceSq(b, end))[0] ??
    null
  );
};

export const unbindBindingElement = (
  arrow: ExcalidrawArrowElement,
  startOrEnd: "start" | "end",
  scene: Scene,
): ExcalidrawBindableElement["id"] | null => {
  const field = startOrEnd === "start" ? "startBinding" : "endBinding";
  const binding = arrow[field];

  if (binding == null) {
    return null;
  }

  const oppositeBinding =
    arrow[startOrEnd === "start" ? "endBinding" : "startBinding"];
  if (!oppositeBinding || oppositeBinding.elementId !== binding.elementId) {
    // Only remove the record on the bound element if the other
    // end is not bound to the same element
    const boundElement = scene
      .getNonDeletedElementsMap()
      .get(binding.elementId) as NonDeleted<ExcalidrawBindableElement>;
    scene.mutateElement(boundElement, {
      boundElements: boundElement.boundElements?.filter(
        (element) => element.id !== arrow.id,
      ),
    });
  }

  scene.mutateElement(arrow, { [field]: null });

  return binding.elementId;
};

/**
 * Mirrors where arrows are bound to an element that got flipped, for one
 * that isn't the same mirrored (an ellipse's wedge). The bindings are those
 * the arrows have in `originalElementsMap`, from before the element was
 * flipped, so that this can be done over as a resize goes on.
 */
export const flipBindingsToElement = (
  flippedElement: NonDeleted<ExcalidrawBindableElement>,
  flipX: boolean,
  flipY: boolean,
  scene: Scene,
  originalElementsMap: ElementsMap,
) => {
  const elementsMap = scene.getNonDeletedElementsMap();

  boundElementsVisitor(elementsMap, flippedElement, (arrow) => {
    const original = arrow && originalElementsMap.get(arrow.id);
    if (!isArrowElement(arrow) || !isArrowElement(original)) {
      return;
    }
    const updates: {
      startBinding?: FixedPointBinding;
      endBinding?: FixedPointBinding;
    } = {};
    for (const startOrEnd of ["startBinding", "endBinding"] as const) {
      const binding = original[startOrEnd];
      if (binding?.elementId === flippedElement.id) {
        const [x, y] = binding.fixedPoint;
        updates[startOrEnd] = {
          ...binding,
          fixedPoint: [flipX ? 1 - x : x, flipY ? 1 - y : y],
        };
      }
    }
    if (updates.startBinding || updates.endBinding) {
      mutateElement(arrow, elementsMap, updates);
    }
  });
};

/**
 * The arrow ends bound to what the element is (a part of): to the element, or
 * to another element of a group the arrow binds to as a whole that the element
 * is in (see `BindingShape`). Changing the element changes their outline.
 */
export const getArrowEndsBoundToShapeOf = (
  element: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
  /** the groups' elements, if already collected from `elementsMap` */
  groupMembers?: GroupMembersIndex,
): Map<
  NonDeleted<ExcalidrawArrowElement>,
  ("startBinding" | "endBinding")[]
> => {
  const ends = new Map<
    NonDeleted<ExcalidrawArrowElement>,
    ("startBinding" | "endBinding")[]
  >();

  const addEndsBoundTo = (boundElement: ExcalidrawBindableElement) => {
    for (const { id, type } of boundElement.boundElements ?? []) {
      const arrow = type === "arrow" ? elementsMap.get(id) : null;
      if (!isArrowElement(arrow) || !isNonDeletedElement(arrow)) {
        continue;
      }
      for (const bindingProp of ["startBinding", "endBinding"] as const) {
        if (arrow[bindingProp]?.elementId !== boundElement.id) {
          continue;
        }
        if (boundElement.id !== element.id) {
          const groupId = getBindingGroupId(boundElement, arrow);
          if (!groupId || !element.groupIds.includes(groupId)) {
            continue;
          }
        }
        const arrowEnds = ends.get(arrow) ?? [];
        if (!arrowEnds.includes(bindingProp)) {
          ends.set(arrow, [...arrowEnds, bindingProp]);
        }
      }
    }
  };

  addEndsBoundTo(element);
  if (element.groupIds.length > 0) {
    const index = groupMembers ?? getGroupMembersIndex(elementsMap);
    const others = new Set(
      element.groupIds.flatMap((groupId) => index.get(groupId) ?? []),
    );
    for (const other of others) {
      if (other.id !== element.id && other.boundElements?.length) {
        addEndsBoundTo(other);
      }
    }
  }

  return ends;
};

/** the point of the shape's outline to move a point that isn't by it to */
const getClosestOutlinePoint = (
  shape: BindingShape,
  point: GlobalPoint,
  elementsMap: ElementsMap,
): GlobalPoint | null => {
  // Other shapes (groups, wedges of ellipses) have no outline in some
  // directions from their middle: take the closest point of it.
  if (!isCenteredBindingShape(shape, elementsMap)) {
    return getClosestPointOnBindingShapeOutline(shape, elementsMap, point);
  }
  const center = elementCenterPoint(shape.element, elementsMap);
  const reach = Math.max(shape.element.width, shape.element.height) * 2;
  const direction = vectorFromPoint(point, center);
  if (direction[0] === 0 && direction[1] === 0) {
    return null;
  }
  return (
    intersectElementWithLineSegment(
      shape.element,
      elementsMap,
      lineSegment(
        center,
        pointFromVector(vectorScale(vectorNormalize(direction), reach), center),
      ),
    ).sort(
      (a, b) => pointDistanceSq(a, point) - pointDistanceSq(b, point),
    )[0] ?? null
  );
};

/**
 * Where an arrow end bound to the shape at the point (its fixed point, as a
 * global point) is to be bound instead, if the point isn't by the shape's
 * outline (as a part of the outline is gone): the closest point of the outline,
 * or for an orbiting elbow arrow end, which is where it's bound, the binding
 * gap off it. Null if it's by the outline as it is, or there's none to move to.
 */
const getBindPointByOutline = (
  arrow: ExcalidrawArrowElement,
  mode: BindMode,
  shape: BindingShape,
  point: GlobalPoint,
  elementsMap: ElementsMap,
): GlobalPoint | null => {
  const gap = getBindingShapeGap(shape);

  if (isElbowArrow(arrow) && mode !== "inside") {
    const inside = isPointInBindingShape(point, shape, elementsMap);
    if (
      !inside &&
      isPointNearBindingShape(point, shape, elementsMap, gap + 1)
    ) {
      // it's by the outline as it is
      return null;
    }
    const outlinePoint = getClosestOutlinePoint(shape, point, elementsMap);
    if (!outlinePoint) {
      return null;
    }
    const outwards = inside
      ? vectorFromPoint(outlinePoint, point)
      : vectorFromPoint(point, outlinePoint);
    return pointFromVector(
      vectorScale(vectorNormalize(outwards), gap),
      outlinePoint,
    );
  }

  if (isPointNearBindingShape(point, shape, elementsMap, gap)) {
    return null;
  }
  return getClosestOutlinePoint(shape, point, elementsMap);
};

export const reanchorBindingsToOutline = (
  changedElement: NonDeleted<ExcalidrawBindableElement>,
  scene: Scene,
  zoom: ElementsState["zoom"],
  /**
   * Whether elbow arrows are anchored from where they're bound alone, as
   * other arrows are: for a change made in steps (a drag), where the arrows'
   * routes are what the step before left, and each step is to give what it
   * would as the only one.
   */
  byBinding = false,
) => {
  const elementsMap = scene.getNonDeletedElementsMap();

  /** binds the arrow's end at the point, by the element of the shape there */
  const rebind = (
    arrow: NonDeleted<ExcalidrawArrowElement>,
    bindingProp: "startBinding" | "endBinding",
    shape: BindingShape,
    point: GlobalPoint,
    fixedPointOn: (element: NonDeleted<ExcalidrawBindableElement>) => {
      fixedPoint: FixedPoint;
    },
  ) => {
    const binding = arrow[bindingProp]!;
    const boundElement = getBindingShapeElementAt(
      shape,
      elementsMap,
      point,
      elementsMap.get(binding.elementId) as ExcalidrawBindableElement,
    );
    const update: FixedPointBinding = {
      ...binding,
      elementId: boundElement.id,
      ...fixedPointOn(boundElement),
    };
    if (boundElement.id === binding.elementId) {
      mutateElement(arrow, elementsMap, { [bindingProp]: update });
    } else {
      applyBinding(
        arrow,
        boundElement,
        update,
        bindingProp === "startBinding" ? "start" : "end",
        scene,
      );
    }
  };

  for (const [arrow, bindingProps] of getArrowEndsBoundToShapeOf(
    changedElement,
    elementsMap,
  )) {
    for (const bindingProp of bindingProps) {
      const binding = arrow[bindingProp];
      const boundElement = binding && elementsMap.get(binding.elementId);
      if (!binding || !isBindableElement(boundElement)) {
        continue;
      }
      const shape = getBindingShape(boundElement, elementsMap, arrow);
      const startOrEnd = bindingProp === "startBinding" ? "start" : "end";

      if (isElbowArrow(arrow) && binding.mode !== "inside") {
        if (!byBinding) {
          const point = getElbowArrowBindPoint(
            arrow,
            boundElement,
            startOrEnd,
            elementsMap,
            zoom,
          );
          rebind(arrow, bindingProp, shape, point, (element) =>
            getElbowArrowFixedPoint(element, point),
          );
          continue;
        }

        // From where the arrow is bound alone, a binding gap off the
        // outline: not from the arrow's route as above, which is where the
        // last of a series of changes left it.
        const point = getBindPointByOutline(
          arrow,
          binding.mode,
          shape,
          getGlobalFixedPointForBindableElement(
            binding.fixedPoint,
            boundElement,
            elementsMap,
          ),
          elementsMap,
        );
        if (!point) {
          continue;
        }
        rebind(arrow, bindingProp, shape, point, (element) =>
          calculateFixedPointForNonElbowArrowBinding(
            arrow,
            element,
            startOrEnd,
            elementsMap,
            point,
          ),
        );
        continue;
      }

      const outlinePoint = getBindPointByOutline(
        arrow,
        binding.mode,
        shape,
        getGlobalFixedPointForBindableElement(
          binding.fixedPoint,
          boundElement,
          elementsMap,
        ),
        elementsMap,
      );

      if (!outlinePoint) {
        continue;
      }

      rebind(arrow, bindingProp, shape, outlinePoint, (element) =>
        calculateFixedPointForNonElbowArrowBinding(
          arrow,
          element,
          startOrEnd,
          elementsMap,
          outlinePoint,
        ),
      );
    }
  }
};

/**
 * Places both bound ends of `arrow` where its bindings put them on the elements
 * in `elementsMap` they're bound to, and rewraps its label along it as placed.
 * Leaves the label's x/y as they were (the editor derives arrow labels' x/y as
 * it renders them), so callers returning the elements as data must store them
 * (see `LinearElementEditor.getBoundTextElementPosition`).
 */
export const updateBoundArrow = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  scene: Scene,
  elementsMap: ElementsMap,
  /** measures the arrow's label */
  renderEnvironment?: RenderEnvironment,
  /**
   * whether it's placed as what it's bound to moved: an arrow bound to one
   * element at both ends then moves with it whole (its midpoints with its
   * start), rather than only at its ends
   */
  boundElementMoved = true,
  /**
   * the ids of the elements changed together with what it's bound to (see
   * `getSimultaneouslyUpdatedElementIds`): an arrow bound to a group as a
   * whole by two of its elements (see `BindingShape`) moves with it whole, as
   * with one element, only if both are among them, as the group's elements
   * also move on their own (e.g. one dragged alone in the group)
   */
  simultaneouslyUpdatedElementIds?: ReadonlySet<ExcalidrawElement["id"]>,
) => {
  const startBindingElement = arrow.startBinding
    ? elementsMap.get(arrow.startBinding.elementId)
    : null;
  const endBindingElement = arrow.endBinding
    ? // PERF: If the arrow is bound to the same element on both ends.
      startBindingElement?.id === arrow.endBinding.elementId
      ? startBindingElement
      : elementsMap.get(arrow.endBinding.elementId)
    : null;

  LinearElementEditor.movePoints(
    arrow,
    scene,
    getBoundPointUpdates(arrow, elementsMap),
    undefined,
    {
      moveMidPointsWithElement:
        boundElementMoved &&
        !!startBindingElement &&
        (startBindingElement.id === endBindingElement?.id ||
          (!!endBindingElement &&
            !!simultaneouslyUpdatedElementIds?.has(startBindingElement.id) &&
            simultaneouslyUpdatedElementIds.has(endBindingElement.id) &&
            isSameBindingTarget(
              startBindingElement,
              endBindingElement,
              arrow,
            ))),
    },
  );

  updateArrowLabel(arrow, scene, elementsMap, renderEnvironment);
};

/**
 * Where `arrow`'s bindings put its bound ends on the elements in `elementsMap`
 * they're bound to.
 */
const getBoundPointUpdates = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  elementsMap: ElementsMap,
): PointsPositionUpdates =>
  new Map(
    bindableElementsVisitor(
      elementsMap,
      arrow,
      (bindableElement, bindingProp) => {
        if (
          bindableElement &&
          isBindableElement(bindableElement) &&
          (bindingProp === "startBinding" || bindingProp === "endBinding")
        ) {
          const point = updateBoundPoint(
            arrow,
            bindingProp,
            arrow[bindingProp],
            bindableElement,
            elementsMap,
          );

          if (point) {
            return [
              bindingProp === "startBinding" ? 0 : arrow.points.length - 1,
              { point },
            ] as MapEntry<PointsPositionUpdates>;
          }
        }

        return null;
      },
    ).filter(
      (update): update is MapEntry<PointsPositionUpdates> => update !== null,
    ),
  );

/** Rewraps `arrow`'s label (if any) along it as placed. */
const updateArrowLabel = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  scene: Scene,
  elementsMap: ElementsMap,
  renderEnvironment?: RenderEnvironment,
) => {
  const boundText = getBoundTextElement(arrow, elementsMap);
  if (boundText && !boundText.isDeleted) {
    handleBindTextResize(
      arrow,
      scene,
      false,
      false,
      false,
      false,
      renderEnvironment,
    );
  }
};

/** Whether `arrow` is bound to an element not in `elementIds`. */
export const isBoundToElementNotIn = (
  arrow: ExcalidrawArrowElement,
  elementIds: ReadonlySet<ExcalidrawElement["id"]>,
) =>
  (!!arrow.startBinding && !elementIds.has(arrow.startBinding.elementId)) ||
  (!!arrow.endBinding && !elementIds.has(arrow.endBinding.elementId));

/**
 * The arrows that move with a frame being moved (with `movedElements`) but are
 * bound to elements that don't (e.g. in other frames). They must neither be
 * unbound, nor be left for what they're bound to to move: move everything
 * else without them, and then them, with `moveFrameArrows()`.
 *
 * @param movedElements all the elements moving, frames included
 */
export const getFrameArrowIdsToReattach = (
  movedElements: readonly ExcalidrawElement[],
): ReadonlySet<ExcalidrawElement["id"]> => {
  const movedElementIds = getSimultaneouslyUpdatedElementIds(movedElements);
  const ids = new Set<ExcalidrawElement["id"]>();
  for (const element of movedElements) {
    if (
      isArrowElement(element) &&
      element.frameId &&
      movedElementIds.has(element.frameId) &&
      isBoundToElementNotIn(element, movedElementIds)
    ) {
      ids.add(element.id);
    }
  }
  return ids;
};

/**
 * Moves the arrows (see `getFrameArrowIdsToReattach()`) by `offset` from where
 * they were in `originalElements` (from where they are, without it), and puts
 * their bound ends on what they're bound to: an end bound to a moved element
 * thus follows it, and one bound to an unmoved element stays. Call it once
 * everything else has moved.
 */
export const moveFrameArrows = (
  arrowIds: ReadonlySet<ExcalidrawElement["id"]>,
  offset: { x: number; y: number },
  scene: Scene,
  opts?: {
    originalElements?: ElementsMap;
    /** measures the arrows' labels */
    renderEnvironment?: RenderEnvironment;
  },
) => {
  const elementsMap = scene.getNonDeletedElementsMap();
  for (const id of arrowIds) {
    const arrow = elementsMap.get(id);
    if (!isArrowElement(arrow)) {
      continue;
    }
    const original =
      (opts?.originalElements?.get(id) as typeof arrow | undefined) ?? arrow;
    // its points too, as putting its ends on what they're bound to (which
    // moving it from where it was undoes) changes them
    const moved = {
      x: original.x + offset.x,
      y: original.y + offset.y,
      points: original.points,
    };
    if (isElbowArrow(arrow)) {
      if (isElbowArrow(original) && original.fixedSegments?.length) {
        // routing it keeps its fixed segments, as placed relative to its
        // route where it is, so first put its route where it was, moved (which
        // doesn't route it, its fixed segments being given)
        scene.mutateElement(arrow, {
          ...moved,
          fixedSegments: original.fixedSegments,
          startIsSpecial: original.startIsSpecial,
          endIsSpecial: original.endIsSpecial,
        });
      }
      // updating its points routes it, so route it once, with its bound ends
      // already on what they're bound to (where its route heads off)
      const points = moved.points.slice();
      getBoundPointUpdates({ ...arrow, ...moved }, elementsMap).forEach(
        ({ point }, index) => {
          points[index] = point;
        },
      );
      scene.mutateElement(arrow, { ...moved, points });
      updateArrowLabel(arrow, scene, elementsMap, opts?.renderEnvironment);
    } else {
      scene.mutateElement(arrow, moved);
      updateBoundArrow(
        arrow,
        scene,
        elementsMap,
        opts?.renderEnvironment,
        // it moved, not what it's bound to: an arrow bound to one element at
        // both ends thus keeps its midpoints moved with the frame too
        false,
      );
    }
  }
};

/**
 * The order a batch of elements changed together (`simultaneouslyUpdated`)
 * is updated in, for the arrows bound to a group as a whole (see
 * `BindingShape`). Each of the group's elements in the batch changes them, but
 * only the last leaves the group where the batch does, so they're updated with
 * that one alone.
 */
type BatchGroups = {
  /**
   * the place in the batch of each element the update runs for: bindable,
   * and not a frame, as rotating skips frames (an arrow bound to a group of a
   * frame is then updated with the frame too, as for an element changed alone)
   */
  positions: ReadonlyMap<ExcalidrawElement["id"], number>;
  /** the last of these places of an element of each group */
  lastPositions: ReadonlyMap<GroupId, number>;
  /** the groups' elements, as collected from the elements given */
  members: { elementsMap: ElementsMap; index: GroupMembersIndex } | null;
};

// (see `simultaneouslyUpdatedElementIdsCache`)
const batchGroupsCache = new WeakMap<
  readonly ExcalidrawElement[],
  BatchGroups
>();

const getBatchGroups = (
  simultaneouslyUpdated: readonly ExcalidrawElement[],
): BatchGroups => {
  let batchGroups = batchGroupsCache.get(simultaneouslyUpdated);
  if (!batchGroups) {
    const positions = new Map<ExcalidrawElement["id"], number>();
    const lastPositions = new Map<GroupId, number>();
    simultaneouslyUpdated.forEach((element, position) => {
      if (isBindableElement(element) && !isFrameLikeElement(element)) {
        positions.set(element.id, position);
        for (const groupId of element.groupIds) {
          lastPositions.set(groupId, position);
        }
      }
    });
    batchGroups = { positions, lastPositions, members: null };
    batchGroupsCache.set(simultaneouslyUpdated, batchGroups);
  }
  return batchGroups;
};

// Supports translating, rotating and scaling `changedElement` with bound
// linear elements.
export const updateBoundElements = (
  changedElement: NonDeletedExcalidrawElement,
  scene: Scene,
  options?: {
    /**
     * see `getSimultaneouslyUpdatedElementIds` for how to pass it, and update
     * its elements in its order: an arrow bound to a group as a whole is
     * updated with the last of the group's elements in it (see `BatchGroups`)
     */
    simultaneouslyUpdated?: readonly NonDeletedExcalidrawElement[];
    changedElements?: Map<string, ExcalidrawElement>;
    /** measures the labels of the arrows it updates (the host's, in the editor) */
    renderEnvironment?: RenderEnvironment;
  },
) => {
  if (!isBindableElement(changedElement)) {
    return;
  }

  const { simultaneouslyUpdated } = options ?? {};
  const simultaneouslyUpdatedElementIds = getSimultaneouslyUpdatedElementIds(
    simultaneouslyUpdated,
  );

  let elementsMap: ElementsMap = scene.getNonDeletedElementsMap();
  if (options?.changedElements) {
    elementsMap = new Map(elementsMap) as typeof elementsMap;
    options.changedElements.forEach((element) => {
      elementsMap.set(element.id, element);
    });
  }

  const batchGroups =
    simultaneouslyUpdated && changedElement.groupIds.length > 0
      ? getBatchGroups(simultaneouslyUpdated)
      : null;
  const position = batchGroups?.positions.get(changedElement.id);
  /** whether an element of the group changes later in the batch */
  const changesLater = (groupId: GroupId) =>
    position !== undefined &&
    (batchGroups!.lastPositions.get(groupId) ?? -1) > position;
  /**
   * whether the arrow's end bound to the element is updated with an element
   * changing later in the batch, as it's bound to a group as a whole
   */
  const isEndUpdatedLater = (
    arrow: ExcalidrawArrowElement,
    boundElement: ExcalidrawElement | undefined,
  ) => {
    const groupId = boundElement && getBindingGroupId(boundElement, arrow);
    return !!groupId && changesLater(groupId);
  };

  const visitor = (element: ExcalidrawElement | undefined) => {
    // SAFETY: This should never happen, but log it just in case
    if (element && !isNonDeletedElement(element)) {
      console.error(
        "[NONDELETED][INVARIANT] updateBoundElements(): `isDeleted: true` in visitor",
      );
    }

    if (!isArrowElement(element) || !isNonDeletedElement(element)) {
      return;
    }

    // In case the boundElements are stale
    if (!doesNeedUpdate(element, changedElement)) {
      return;
    }

    // `linearElement` is being moved/scaled already, just update the binding
    if (simultaneouslyUpdatedElementIds.has(element.id)) {
      return;
    }

    if (isEndUpdatedLater(element, changedElement)) {
      return;
    }

    updateBoundArrow(
      element,
      scene,
      elementsMap,
      options?.renderEnvironment,
      true,
      simultaneouslyUpdatedElementIds,
    );
  };

  boundElementsVisitor(elementsMap, changedElement, visitor);

  // The arrows bound to a group it's in as a whole, by its other elements,
  // whose outline it's a part of (see `BindingShape`)
  if (
    changedElement.groupIds.length > 0 &&
    !changedElement.groupIds.every(changesLater)
  ) {
    // collected once for the batch, which may have many groups
    if (batchGroups && batchGroups.members?.elementsMap !== elementsMap) {
      batchGroups.members = {
        elementsMap,
        index: getGroupMembersIndex(elementsMap),
      };
    }
    for (const [arrow, bindingProps] of getArrowEndsBoundToShapeOf(
      changedElement,
      elementsMap,
      batchGroups?.members?.index,
    )) {
      if (
        !doesNeedUpdate(arrow, changedElement) &&
        !simultaneouslyUpdatedElementIds.has(arrow.id) &&
        !bindingProps.every((bindingProp) =>
          isEndUpdatedLater(
            arrow,
            elementsMap.get(arrow[bindingProp]!.elementId),
          ),
        )
      ) {
        updateBoundArrow(
          arrow,
          scene,
          elementsMap,
          options?.renderEnvironment,
          true,
          simultaneouslyUpdatedElementIds,
        );
      }
    }
  }
};

const updateArrowBindings = (
  latestElement: NonDeleted<ExcalidrawArrowElement>,
  startOrEnd: "startBinding" | "endBinding",
  elementsMap: NonDeletedSceneElementsMap,
  scene: Scene,
  appState: Pick<
    ElementsState,
    | "gridModeEnabled"
    | "gridSize"
    | "isBindingEnabled"
    | "isMidpointSnappingEnabled"
    | "selectedLinearElement"
    | "zoom"
  >,
) => {
  invariant(
    !isElbowArrow(latestElement),
    "Elbow arrows not supported for indirect updates",
  );

  const binding = latestElement[startOrEnd];
  const bindableElement =
    binding &&
    (elementsMap.get(
      binding.elementId,
    ) as NonDeleted<ExcalidrawBindableElement>);
  const point = LinearElementEditor.getPointAtIndexGlobalCoordinates(
    latestElement,
    startOrEnd === "startBinding" ? 0 : -1,
    elementsMap,
  );
  const hit =
    bindableElement &&
    isPointNearBindingShape(
      point,
      getBindingShape(bindableElement, elementsMap, latestElement),
      elementsMap,
      maxBindingDistance_simple(appState.zoom),
    );
  const strategyName = startOrEnd === "startBinding" ? "start" : "end";
  unbindBindingElement(latestElement, strategyName, scene);
  if (hit) {
    const pointIdx =
      startOrEnd === "startBinding" ? 0 : latestElement.points.length - 1;
    const localPoint = latestElement.points[pointIdx];
    const strategy =
      getBindingStrategyForDraggingBindingElementEndpoints_simple(
        latestElement,
        new Map([[pointIdx, { point: localPoint }]]),
        point[0],
        point[1],
        elementsMap,
        scene.getNonDeletedElements(),
        appState,
      );
    const strategyElement = strategy[strategyName]?.element;
    if (
      strategyElement &&
      isSameBindingTarget(strategyElement, bindableElement, latestElement) &&
      strategy[strategyName].mode
    ) {
      bindBindingElement(
        latestElement,
        strategyElement,
        strategy[strategyName].mode,
        strategyName,
        scene,
        appState.zoom,
        strategy[strategyName].focusPoint,
      );
    }
  }
};

export const updateBindings = (
  latestElement: NonDeletedExcalidrawElement,
  scene: Scene,
  appState: Pick<
    ElementsState,
    | "gridModeEnabled"
    | "gridSize"
    | "isBindingEnabled"
    | "isMidpointSnappingEnabled"
    | "selectedLinearElement"
    | "zoom"
  >,
  options?: {
    simultaneouslyUpdated?: readonly NonDeletedExcalidrawElement[];
    newSize?: { width: number; height: number };
    /** measures the labels of the bound arrows it updates */
    renderEnvironment?: RenderEnvironment;
  },
) => {
  if (isArrowElement(latestElement)) {
    const elementsMap = scene.getNonDeletedElementsMap();

    if (latestElement.startBinding) {
      updateArrowBindings(
        latestElement,
        "startBinding",
        elementsMap,
        scene,
        appState,
      );
    }

    if (latestElement.endBinding) {
      updateArrowBindings(
        latestElement,
        "endBinding",
        elementsMap,
        scene,
        appState,
      );
    }
  } else {
    updateBoundElements(latestElement, scene, {
      ...options,
      changedElements: new Map([[latestElement.id, latestElement]]),
    });
  }
};

const doesNeedUpdate = (
  boundElement: NonDeleted<ExcalidrawArrowElement>,
  changedElement: ExcalidrawBindableElement,
) => {
  return (
    boundElement.startBinding?.elementId === changedElement.id ||
    boundElement.endBinding?.elementId === changedElement.id
  );
};

// PERF: callers updating many elements invoke `updateBoundElements()` for each
// of them with the same `simultaneouslyUpdated` array, so cache the id set
// per array to avoid rebuilding it on every call (O(n^2) on multi-element
// transforms)
const simultaneouslyUpdatedElementIdsCache = new WeakMap<
  readonly ExcalidrawElement[],
  ReadonlySet<ExcalidrawElement["id"]>
>();

/**
 * The id set of `simultaneouslyUpdated`, shared by every `updateBoundElements()`
 * call given the same array. Pass one array instance for all elements of an
 * operation, and don't change its membership after the first lookup, or the
 * cached ids go stale.
 */
export const getSimultaneouslyUpdatedElementIds = (
  simultaneouslyUpdated: readonly ExcalidrawElement[] | undefined,
): ReadonlySet<ExcalidrawElement["id"]> => {
  if (!simultaneouslyUpdated) {
    return new Set();
  }
  let ids = simultaneouslyUpdatedElementIdsCache.get(simultaneouslyUpdated);
  if (!ids) {
    ids = new Set(simultaneouslyUpdated.map((element) => element.id));
    simultaneouslyUpdatedElementIdsCache.set(simultaneouslyUpdated, ids);
  }
  return ids;
};

export const getHeadingForElbowArrowSnap = (
  p: Readonly<GlobalPoint>,
  otherPoint: Readonly<GlobalPoint>,
  shape: BindingShape | undefined | null,
  aabb: Bounds | undefined | null,
  origPoint: GlobalPoint,
  elementsMap: ElementsMap,
  zoom?: ElementsState["zoom"],
): Heading => {
  const otherPointHeading = vectorToHeading(vectorFromPoint(otherPoint, p));

  if (!shape || !aabb) {
    return otherPointHeading;
  }

  const distance = getDistanceForBinding(origPoint, shape, elementsMap, zoom);

  if (!distance) {
    // (the box's center, which is the element's unless it's an ellipse's
    // wedge or a group: see `aabbForElement`, `getBindingShapeAABB`)
    return vectorToHeading(vectorFromPoint(p, getCenterForBounds(aabb)));
  }

  return isCenteredBindingShape(shape, elementsMap)
    ? headingForPointFromElement(shape.element, aabb, p)
    : getBindingShapeHeading(shape, elementsMap, p as GlobalPoint);
};

const getDistanceForBinding = (
  point: Readonly<GlobalPoint>,
  shape: BindingShape,
  elementsMap: ElementsMap,
  zoom?: ElementsState["zoom"],
) => {
  const distance = distanceToBindingShape(shape, elementsMap, point);
  const bindDistance = maxBindingDistance_simple(zoom);

  return distance > bindDistance ? null : distance;
};

export const bindPointToSnapToElementOutline = (
  arrowElement: ExcalidrawArrowElement,
  bindableElement: ExcalidrawBindableElement,
  startOrEnd: "start" | "end",
  elementsMap: ElementsMap,
  zoom: ElementsState["zoom"],
  customIntersector?: LineSegment<GlobalPoint>,
  isMidpointSnappingEnabled = true,
): GlobalPoint => {
  const elbowed = isElbowArrow(arrowElement);
  const point = LinearElementEditor.getPointAtIndexGlobalCoordinates(
    arrowElement,
    startOrEnd === "start" ? 0 : -1,
    elementsMap,
  );

  if (arrowElement.points.length < 2) {
    // New arrow creation, so no snapping
    return point;
  }

  // An arrow binding to a group as a whole binds to all of its outline
  const shape = getBindingShape(bindableElement, elementsMap, arrowElement);
  const centered = isCenteredBindingShape(shape, elementsMap);
  const [x1, y1, x2, y2] = getBindingShapeAABB(shape, elementsMap);
  const size = Math.max(x2 - x1, y2 - y1);

  const edgePoint =
    centered && isRectanguloidElement(bindableElement) && elbowed
      ? avoidRectangularCorner(
          arrowElement,
          bindableElement,
          elementsMap,
          point,
        )
      : point;
  const adjacentPoint =
    customIntersector && !elbowed
      ? customIntersector[1]
      : LinearElementEditor.getPointAtIndexGlobalCoordinates(
          arrowElement,
          startOrEnd === "start" ? 1 : -2,
          elementsMap,
        );
  const bindingGap = getBindingShapeGap(shape);
  const aabb = aabbForElement(bindableElement, elementsMap);
  const bindableCenter = getCenterForBounds(aabb);

  let intersection: GlobalPoint | null = null;
  if (elbowed && !centered && !customIntersector) {
    // its outline goes in and out (a wedge of an ellipse), or it's a group:
    // the arrow comes to its outline straight across its box's side
    intersection = snapToBindingShapeOutline(shape, elementsMap, point);
  } else if (elbowed) {
    const snap = isMidpointSnappingEnabled
      ? getElbowArrowSnapMidPoint(
          edgePoint,
          bindableElement,
          elementsMap,
          zoom,
          arrowElement,
        )
      : undefined;
    const resolved = snap?.point ?? point;
    // A midpoint on the element's axes fixes the side to bind to. The pointer
    // can report another side, e.g. horizontal when slightly inside a
    // diamond's top vertex, which would bind next to the vertex.
    const isHorizontal = headingIsHorizontal(
      snap?.onAxis
        ? vectorToHeading(vectorFromPoint(snap.point, bindableCenter))
        : headingForPointFromElement(bindableElement, aabb, point),
    );
    const otherPoint = pointFrom<GlobalPoint>(
      isHorizontal ? bindableCenter[0] : resolved[0],
      !isHorizontal ? bindableCenter[1] : resolved[1],
    );
    const intersector =
      customIntersector ??
      lineSegment(
        otherPoint,
        pointFromVector(
          vectorScale(
            vectorNormalize(vectorFromPoint(resolved, otherPoint)),
            size * 2,
          ),
          otherPoint,
        ),
      );
    // The ray can cross the outline twice (e.g. a thin rotated diamond), so
    // take the crossing nearest to the point we aim at
    const byDistanceToResolved = (a: GlobalPoint, b: GlobalPoint) =>
      pointDistanceSq(a, resolved) - pointDistanceSq(b, resolved);
    intersection = intersectBindingShapeWithLineSegment(
      shape,
      elementsMap,
      intersector,
      "gap",
    ).sort(byDistanceToResolved)[0];

    if (!intersection) {
      const anotherPoint = pointFrom<GlobalPoint>(
        !isHorizontal ? bindableCenter[0] : resolved[0],
        isHorizontal ? bindableCenter[1] : resolved[1],
      );
      const anotherIntersector = lineSegment(
        anotherPoint,
        pointFromVector(
          vectorScale(
            vectorNormalize(vectorFromPoint(resolved, anotherPoint)),
            size * 2,
          ),
          anotherPoint,
        ),
      );
      intersection = intersectBindingShapeWithLineSegment(
        shape,
        elementsMap,
        anotherIntersector,
        BASE_BINDING_GAP,
      ).sort(byDistanceToResolved)[0];
    }
  } else {
    let intersector = customIntersector;
    if (!intersector) {
      const halfVector = vectorScale(
        vectorNormalize(vectorFromPoint(edgePoint, adjacentPoint)),
        pointDistance(edgePoint, adjacentPoint) + size + bindingGap * 2,
      );
      intersector =
        customIntersector ??
        lineSegment(
          pointFromVector(halfVector, adjacentPoint),
          pointFromVector(vectorScale(halfVector, -1), adjacentPoint),
        );
    }

    intersection =
      pointDistance(edgePoint, adjacentPoint) < 1
        ? edgePoint
        : intersectBindingShapeWithLineSegment(
            shape,
            elementsMap,
            intersector,
            "gap",
          ).sort(
            (g, h) =>
              pointDistanceSq(g, adjacentPoint) -
              pointDistanceSq(h, adjacentPoint),
          )[0];
  }

  if (
    !intersection ||
    // Too close to determine vector from intersection to edgePoint
    pointDistanceSq(edgePoint, intersection) < PRECISION
  ) {
    return edgePoint;
  }

  return intersection;
};

export const avoidRectangularCorner = (
  arrowElement: ExcalidrawArrowElement,
  bindTarget: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
  p: GlobalPoint,
): GlobalPoint => {
  const center = elementCenterPoint(bindTarget, elementsMap);
  const nonRotatedPoint = pointRotateRads(
    p,
    center,
    -bindTarget.angle as Radians,
  );

  const bindingGap = getBindingGap(bindTarget);

  if (nonRotatedPoint[0] < bindTarget.x && nonRotatedPoint[1] < bindTarget.y) {
    // Top left
    if (nonRotatedPoint[1] - bindTarget.y > -bindingGap) {
      return pointRotateRads<GlobalPoint>(
        pointFrom(bindTarget.x - bindingGap, bindTarget.y),
        center,
        bindTarget.angle,
      );
    }
    return pointRotateRads(
      pointFrom(bindTarget.x, bindTarget.y - bindingGap),
      center,
      bindTarget.angle,
    );
  } else if (
    nonRotatedPoint[0] < bindTarget.x &&
    nonRotatedPoint[1] > bindTarget.y + bindTarget.height
  ) {
    // Bottom left
    if (nonRotatedPoint[0] - bindTarget.x > -bindingGap) {
      return pointRotateRads(
        pointFrom(bindTarget.x, bindTarget.y + bindTarget.height + bindingGap),
        center,
        bindTarget.angle,
      );
    }
    return pointRotateRads(
      pointFrom(bindTarget.x - bindingGap, bindTarget.y + bindTarget.height),
      center,
      bindTarget.angle,
    );
  } else if (
    nonRotatedPoint[0] > bindTarget.x + bindTarget.width &&
    nonRotatedPoint[1] > bindTarget.y + bindTarget.height
  ) {
    // Bottom right
    if (nonRotatedPoint[0] - bindTarget.x < bindTarget.width + bindingGap) {
      return pointRotateRads(
        pointFrom(
          bindTarget.x + bindTarget.width,
          bindTarget.y + bindTarget.height + bindingGap,
        ),
        center,
        bindTarget.angle,
      );
    }
    return pointRotateRads(
      pointFrom(
        bindTarget.x + bindTarget.width + bindingGap,
        bindTarget.y + bindTarget.height,
      ),
      center,
      bindTarget.angle,
    );
  } else if (
    nonRotatedPoint[0] > bindTarget.x + bindTarget.width &&
    nonRotatedPoint[1] < bindTarget.y
  ) {
    // Top right
    if (nonRotatedPoint[0] - bindTarget.x < bindTarget.width + bindingGap) {
      return pointRotateRads(
        pointFrom(bindTarget.x + bindTarget.width, bindTarget.y - bindingGap),
        center,
        bindTarget.angle,
      );
    }
    return pointRotateRads(
      pointFrom(bindTarget.x + bindTarget.width + bindingGap, bindTarget.y),
      center,
      bindTarget.angle,
    );
  }

  return p;
};

/**
 * Snaps a bound arrow endpoint to the grid on the axis parallel to the
 * bindable element's side, while preserving the binding gap distance on the
 * perpendicular axis. In other words, the grid axis closest to the side's
 * perpendicular (normal) is used as the snap axis and the other axis is kept at
 * the binding gap distance.
 */
const snapBoundPointToGrid = (
  outlinePoint: GlobalPoint,
  bindableElement: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
  gridSize: NullableGridSize,
  arrowElement: ExcalidrawArrowElement,
  adjacentPoint?: GlobalPoint,
): GlobalPoint => {
  if (!gridSize) {
    return outlinePoint;
  }

  const shape = getBindingShape(bindableElement, elementsMap, arrowElement);
  const centered = isCenteredBindingShape(shape, elementsMap);
  const aabb = getBindingShapeAABB(shape, elementsMap);
  // For ellipses and diamonds use the arrow's incoming direction instead of
  // the position-based heading, which can give the wrong axis when the
  // outline point is near a cardinal zone or an angled diamond face.
  const heading =
    adjacentPoint &&
    (!centered ||
      bindableElement.type === "ellipse" ||
      bindableElement.type === "diamond")
      ? vectorToHeading(vectorFromPoint(adjacentPoint, outlinePoint))
      : headingForPointFromElement(bindableElement, aabb, outlinePoint);

  const bindingGap = getBindingShapeGap(shape);
  const extent =
    Math.max(aabb[2] - aabb[0], aabb[3] - aabb[1]) + bindingGap * 2;
  const center = getCenterForBounds(aabb);

  // Both heading strategies above return global-axis directions.
  const absNX = Math.abs(heading[0]);
  const absNY = Math.abs(heading[1]);
  if (absNX >= absNY) {
    // Global X is closest to the perpendicular so snap Y, intersect horizontal line
    const [, snappedY] = getGridPoint(
      outlinePoint[0],
      outlinePoint[1],
      gridSize,
    );
    const intersector = lineSegment<GlobalPoint>(
      pointFrom<GlobalPoint>(center[0] - extent, snappedY),
      pointFrom<GlobalPoint>(center[0] + extent, snappedY),
    );
    const intersection = intersectBindingShapeWithLineSegment(
      shape,
      elementsMap,
      intersector,
      "gap",
    ).sort(
      (a, b) =>
        pointDistanceSq(a, outlinePoint) - pointDistanceSq(b, outlinePoint),
    )[0];

    return intersection ?? pointFrom<GlobalPoint>(outlinePoint[0], snappedY);
  }

  // Global Y is closest to the perpendicular so snap X, intersect vertical line
  const [snappedX] = getGridPoint(outlinePoint[0], outlinePoint[1], gridSize);
  const intersector = lineSegment<GlobalPoint>(
    pointFrom<GlobalPoint>(snappedX, center[1] - extent),
    pointFrom<GlobalPoint>(snappedX, center[1] + extent),
  );
  const intersection = intersectBindingShapeWithLineSegment(
    shape,
    elementsMap,
    intersector,
    "gap",
  ).sort(
    (a, b) =>
      pointDistanceSq(a, outlinePoint) - pointDistanceSq(b, outlinePoint),
  )[0];

  return intersection ?? pointFrom<GlobalPoint>(snappedX, outlinePoint[1]);
};

const bindingShapeArea = (shape: BindingShape, elementsMap: ElementsMap) => {
  if (shape.members.length === 1) {
    return shape.element.width * shape.element.height;
  }
  const [x1, y1, x2, y2] = getBindingShapeAABB(shape, elementsMap);
  return (x2 - x1) * (y2 - y1);
};

/**
 * Where an arrow end bound by the binding aims: its focus point, or, for an
 * end orbiting a concave element, the closest point that sees all of its
 * outline (see `clampFocusPointToBindingShape`)
 */
export const getBindingFocusPoint = (
  arrow: Pick<ExcalidrawElement, "groupIds">,
  binding: Pick<FixedPointBinding, "fixedPoint" | "mode">,
  bindableElement: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
): GlobalPoint => {
  const point = getGlobalFixedPointForBindableElement(
    normalizeFixedPoint(binding.fixedPoint),
    bindableElement,
    elementsMap,
  );
  return binding.mode === "orbit"
    ? clampFocusPointToBindingShape(
        getBindingShape(bindableElement, elementsMap, arrow),
        elementsMap,
        point,
      )
    : point;
};

export const updateBoundPoint = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  startOrEnd: "startBinding" | "endBinding",
  binding: FixedPointBinding | null | undefined,
  bindableElement: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
  dragging?: boolean,
): LocalPoint | null => {
  if (
    binding == null ||
    // We only need to update the other end if this is a 2 point line element
    (binding.elementId !== bindableElement.id && arrow.points.length > 2) ||
    // Initial arrow created on pointer down needs to not update the points
    pointsEqual(
      arrow.points[arrow.points.length - 1],
      pointFrom<LocalPoint>(0, 0),
    )
  ) {
    return null;
  }

  // (an end orbiting a concave element aims for where all of its outline is
  // in view from, if anywhere, so that it doesn't jump between parts of it)
  const focusPoint = getBindingFocusPoint(
    arrow,
    binding,
    bindableElement,
    elementsMap,
  );

  // 0. Short-circuit for inside binding as it doesn't require any
  // calculations and is not affected by other bindings
  if (binding.mode === "inside") {
    return LinearElementEditor.createPointAt(
      arrow,
      elementsMap,
      focusPoint[0],
      focusPoint[1],
      null,
    );
  }

  const shape = getBindingShape(bindableElement, elementsMap, arrow);
  const otherBinding =
    arrow[startOrEnd === "startBinding" ? "endBinding" : "startBinding"];
  const otherBindable = otherBinding
    ? (elementsMap.get(otherBinding.elementId) as
        | NonDeleted<ExcalidrawBindableElement>
        | undefined) ?? null
    : null;
  const otherShape =
    otherBindable && getBindingShape(otherBindable, elementsMap, arrow);
  const otherFocusPoint =
    otherBinding && otherBindable
      ? getBindingFocusPoint(arrow, otherBinding, otherBindable, elementsMap)
      : null;
  const otherArrowPoint = LinearElementEditor.getPointAtIndexGlobalCoordinates(
    arrow,
    startOrEnd === "startBinding" ? 1 : -2,
    elementsMap,
  );
  const otherFocusPointOrArrowPoint =
    arrow.points.length === 2
      ? otherFocusPoint || otherArrowPoint
      : otherArrowPoint;
  const intersector =
    otherFocusPointOrArrowPoint &&
    lineSegment(focusPoint, otherFocusPointOrArrowPoint);
  const otherOutlinePoint =
    otherShape &&
    intersector &&
    intersectBindingShapeWithLineSegment(
      otherShape,
      elementsMap,
      intersector,
      "gap",
    ).sort(
      (a, b) => pointDistanceSq(a, focusPoint) - pointDistanceSq(b, focusPoint),
    )[0];
  const outlinePoint =
    intersector &&
    intersectBindingShapeWithLineSegment(
      shape,
      elementsMap,
      intersector,
      "gap",
    ).sort(
      (a, b) =>
        pointDistanceSq(a, otherFocusPointOrArrowPoint) -
        pointDistanceSq(b, otherFocusPointOrArrowPoint),
    )[0];
  const startHasArrowhead = arrow.startArrowhead !== null;
  const endHasArrowhead = arrow.endArrowhead !== null;
  const resolvedTarget =
    (!startHasArrowhead && !endHasArrowhead) ||
    (startOrEnd === "startBinding" && startHasArrowhead) ||
    (startOrEnd === "endBinding" && endHasArrowhead)
      ? focusPoint
      : outlinePoint || focusPoint;

  // 1. Handle case when the outline point (or focus point) is inside
  // the other shape by short-circuiting to the focus point, otherwise
  // the arrow would invert
  if (
    otherShape &&
    outlinePoint &&
    !dragging &&
    // Arbitrary threshold to handle wireframing use cases
    bindingShapeArea(otherShape, elementsMap) <
      bindingShapeArea(shape, elementsMap) * 2 &&
    isPointNearBindingShape(
      outlinePoint,
      otherShape,
      elementsMap,
      getBindingShapeGap(otherShape),
    )
  ) {
    return LinearElementEditor.createPointAt(
      arrow,
      elementsMap,
      resolvedTarget[0],
      resolvedTarget[1],
      null,
    );
  }

  const otherTargetPoint = otherBindable
    ? otherOutlinePoint || otherFocusPoint || otherArrowPoint
    : otherArrowPoint;
  const arrowTooShort =
    pointDistance(otherTargetPoint, outlinePoint || focusPoint) <=
    BASE_ARROW_MIN_LENGTH;

  // 2. If the arrow is unconnected at the other end, just check arrow size
  // and short-circuit to the focus point if the arrow is too short to
  // avoid inversion
  if (!otherBindable) {
    return LinearElementEditor.createPointAt(
      arrow,
      elementsMap,
      arrowTooShort ? focusPoint[0] : outlinePoint?.[0] ?? focusPoint[0],
      arrowTooShort ? focusPoint[1] : outlinePoint?.[1] ?? focusPoint[1],
      null,
    );
  }

  // 3. If the arrow is too short while connected on both ends and
  // the other arrow endpoint will not be inside the bindable, just
  // check the arrow size and make a decision based on that
  if (arrowTooShort) {
    return LinearElementEditor.createPointAt(
      arrow,
      elementsMap,
      resolvedTarget?.[0] || focusPoint[0],
      resolvedTarget?.[1] || focusPoint[1],
      null,
    );
  }

  // 4. In the general case, snap to the outline if possible
  return LinearElementEditor.createPointAt(
    arrow,
    elementsMap,
    outlinePoint?.[0] || focusPoint[0],
    outlinePoint?.[1] || focusPoint[1],
    null,
  );
};

/**
 * Where an elbow arrow's end binds to the element (with the rest of its group,
 * for an arrow outside the group: see `BindingShape`): on its outline, or
 * where the end is
 */
const getElbowArrowBindPoint = (
  linearElement: NonDeleted<ExcalidrawElbowArrowElement>,
  hoveredElement: ExcalidrawBindableElement,
  startOrEnd: "start" | "end",
  elementsMap: ElementsMap,
  zoom: ElementsState["zoom"],
  shouldSnapToOutline = true,
  isMidpointSnappingEnabled = true,
): GlobalPoint =>
  shouldSnapToOutline
    ? bindPointToSnapToElementOutline(
        linearElement,
        hoveredElement,
        startOrEnd,
        elementsMap,
        zoom,
        undefined,
        isMidpointSnappingEnabled,
      )
    : LinearElementEditor.getPointAtIndexGlobalCoordinates(
        linearElement,
        startOrEnd === "start" ? 0 : -1,
        elementsMap,
      );

/** The fixed point on the element of an elbow arrow end bound at the point */
const getElbowArrowFixedPoint = (
  element: ExcalidrawBindableElement,
  snappedPoint: GlobalPoint,
): { fixedPoint: FixedPoint } => {
  const bounds = [
    element.x,
    element.y,
    element.x + element.width,
    element.y + element.height,
  ] as Bounds;
  const globalMidPoint = pointFrom(
    bounds[0] + (bounds[2] - bounds[0]) / 2,
    bounds[1] + (bounds[3] - bounds[1]) / 2,
  );
  const nonRotatedSnappedGlobalPoint = pointRotateRads(
    snappedPoint,
    globalMidPoint,
    -element.angle as Radians,
  );

  // A point-like element has no interior to anchor a proportional point into,
  // and outline snapping above can fall back to an unrelated point; bind to
  // the center so the arrow stays put when the element is later resized.
  if (element.width < MIN_BINDABLE_SIZE || element.height < MIN_BINDABLE_SIZE) {
    return { fixedPoint: normalizeFixedPoint([0.5, 0.5]) };
  }

  // Floor the divisor at the binding gap (rather than at ~0) so that
  // elements smaller than the gap don't blow up the ratio: the snapped
  // point sits at most one gap-width outside the outline, so this keeps
  // the resulting fixedPoint bounded even for zero/near-zero-size elements.
  const sizeFloor = getBindingGap(element);

  return {
    fixedPoint: normalizeFixedPoint([
      (nonRotatedSnappedGlobalPoint[0] - element.x) /
        Math.max(element.width, sizeFloor),
      (nonRotatedSnappedGlobalPoint[1] - element.y) /
        Math.max(element.height, sizeFloor),
    ]),
  };
};

/**
 * Where an elbow arrow's end binds to the element: the element of its binding
 * shape (see `BindingShape`) at the bind point, which for a group may be
 * another member than the one given, and the fixed point on that element
 */
const getElbowArrowBinding = (
  linearElement: NonDeleted<ExcalidrawElbowArrowElement>,
  hoveredElement: ExcalidrawBindableElement,
  startOrEnd: "start" | "end",
  elementsMap: ElementsMap,
  zoom: ElementsState["zoom"],
  shouldSnapToOutline: boolean,
  isMidpointSnappingEnabled: boolean,
): {
  boundElement: NonDeleted<ExcalidrawBindableElement>;
  fixedPoint: FixedPoint;
} => {
  const point = getElbowArrowBindPoint(
    linearElement,
    hoveredElement,
    startOrEnd,
    elementsMap,
    zoom,
    shouldSnapToOutline,
    isMidpointSnappingEnabled,
  );
  const boundElement = getBindingShapeElementAt(
    getBindingShape(hoveredElement, elementsMap, linearElement),
    elementsMap,
    point,
    hoveredElement,
  );
  return {
    boundElement,
    ...getElbowArrowFixedPoint(boundElement, point),
  };
};

/**
 * The fixed point of an elbow arrow's end on the element given: where the end
 * binds (on the outline, or where the end is without `shouldSnapToOutline`),
 * relative to `hoveredElement`'s box, so a binding naming `hoveredElement` can
 * take it as it is.
 *
 * It doesn't choose the element to bind by. For an arrow outside the element's
 * group the end binds to the group as a whole, on its outline, so the point
 * may be by another element of the group. Bind with `bindBindingElement` to
 * bind by the element of the group at the point, which keeps the elements'
 * `boundElements` in step.
 */
export const calculateFixedPointForElbowArrowBinding = (
  linearElement: NonDeleted<ExcalidrawElbowArrowElement>,
  hoveredElement: ExcalidrawBindableElement,
  startOrEnd: "start" | "end",
  elementsMap: ElementsMap,
  zoom: ElementsState["zoom"],
  shouldSnapToOutline = true,
  isMidpointSnappingEnabled = true,
): { fixedPoint: FixedPoint } =>
  getElbowArrowFixedPoint(
    hoveredElement,
    getElbowArrowBindPoint(
      linearElement,
      hoveredElement,
      startOrEnd,
      elementsMap,
      zoom,
      shouldSnapToOutline,
      isMidpointSnappingEnabled,
    ),
  );

export const calculateFixedPointForNonElbowArrowBinding = (
  linearElement: NonDeleted<ExcalidrawArrowElement>,
  hoveredElement: NonDeleted<ExcalidrawBindableElement>,
  startOrEnd: "start" | "end",
  elementsMap: ElementsMap,
  focusPoint?: GlobalPoint,
): { fixedPoint: FixedPoint } => {
  const edgePoint: GlobalPoint = focusPoint
    ? focusPoint
    : LinearElementEditor.getPointAtIndexGlobalCoordinates(
        linearElement,
        startOrEnd === "start" ? 0 : -1,
        elementsMap,
      );

  const elementCenter = elementCenterPoint(hoveredElement, elementsMap);

  // Rotate the point to account for element rotation
  const nonRotatedPoint = pointRotateRads(
    edgePoint,
    elementCenter,
    -hoveredElement.angle as Radians,
  );

  // A point-like element has no interior to anchor a proportional point into;
  // bind to the center so the arrow stays put when the element is later
  // resized.
  if (
    hoveredElement.width < MIN_BINDABLE_SIZE ||
    hoveredElement.height < MIN_BINDABLE_SIZE
  ) {
    return { fixedPoint: normalizeFixedPoint([0.5, 0.5]) };
  }

  // Floor the divisor at the binding gap (rather than at ~0) so that
  // elements smaller than the gap don't blow up the ratio: the bound
  // point sits at most one gap-width outside the outline, so this keeps
  // the resulting fixedPoint bounded even for zero/near-zero-size elements.
  const sizeFloor = getBindingGap(hoveredElement);

  // Calculate the ratio relative to the element's bounds
  const fixedPointX =
    (nonRotatedPoint[0] - hoveredElement.x) /
    Math.max(hoveredElement.width, sizeFloor);
  const fixedPointY =
    (nonRotatedPoint[1] - hoveredElement.y) /
    Math.max(hoveredElement.height, sizeFloor);

  return {
    fixedPoint: normalizeFixedPoint([fixedPointX, fixedPointY]),
  };
};

export const fixDuplicatedBindingsAfterDuplication = (
  duplicatedElements: ExcalidrawElement[],
  origIdToDuplicateId: Map<ExcalidrawElement["id"], ExcalidrawElement["id"]>,
  duplicateElementsMap: NonDeletedSceneElementsMap,
) => {
  for (const duplicateElement of duplicatedElements) {
    if ("boundElements" in duplicateElement && duplicateElement.boundElements) {
      Object.assign(duplicateElement, {
        boundElements: duplicateElement.boundElements.reduce(
          (
            acc: Mutable<NonNullable<ExcalidrawElement["boundElements"]>>,
            binding,
          ) => {
            const newBindingId = origIdToDuplicateId.get(binding.id);
            if (newBindingId) {
              acc.push({ ...binding, id: newBindingId });
            }
            return acc;
          },
          [],
        ),
      });
    }

    if ("containerId" in duplicateElement && duplicateElement.containerId) {
      Object.assign(duplicateElement, {
        containerId:
          origIdToDuplicateId.get(duplicateElement.containerId) ?? null,
      });
    }

    if ("endBinding" in duplicateElement && duplicateElement.endBinding) {
      const newEndBindingId = origIdToDuplicateId.get(
        duplicateElement.endBinding.elementId,
      );
      Object.assign(duplicateElement, {
        endBinding: newEndBindingId
          ? {
              ...duplicateElement.endBinding,
              elementId: newEndBindingId,
            }
          : null,
      });
    }
    if ("startBinding" in duplicateElement && duplicateElement.startBinding) {
      const newEndBindingId = origIdToDuplicateId.get(
        duplicateElement.startBinding.elementId,
      );
      Object.assign(duplicateElement, {
        startBinding: newEndBindingId
          ? {
              ...duplicateElement.startBinding,
              elementId: newEndBindingId,
            }
          : null,
      });
    }

    if (isElbowArrow(duplicateElement)) {
      Object.assign(
        duplicateElement,
        updateElbowArrowPoints(duplicateElement, duplicateElementsMap, {
          points: [
            duplicateElement.points[0],
            duplicateElement.points[duplicateElement.points.length - 1],
          ],
        }),
      );
    }
  }
};

/**
 * The binding the arrow's end bound by `deleted`, an element being deleted,
 * is to have instead of none, if it's bound to the element's group as a whole
 * (see `BindingShape`) and bindable elements of the group are left: by the one
 * of them at the point the end is bound at (or else the closest to it), bound
 * at that same point, in the same mode. Unless the point is no longer by the
 * group's outline, the deleted element's part of it being gone: then at the
 * closest point of what's left of it (see `getBindPointByOutline`), so that
 * the end doesn't stay where the element was, away from the group.
 *
 * @param elementsMap the elements, those deleted left out or marked deleted
 */
const getBindingAfterDeletion = (
  arrow: ExcalidrawArrowElement,
  bindingProp: "startBinding" | "endBinding",
  deleted: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
): {
  element: NonDeleted<ExcalidrawBindableElement>;
  binding: FixedPointBinding;
} | null => {
  const binding = arrow[bindingProp];
  const groupId =
    binding?.elementId === deleted.id
      ? getBindingGroupId(deleted, arrow)
      : null;
  if (!binding || !groupId) {
    return null;
  }

  let member: ExcalidrawBindableElement | undefined;
  for (const element of elementsMap.values()) {
    if (
      !element.isDeleted &&
      element.id !== deleted.id &&
      isBindableElement(element) &&
      element.groupIds.includes(groupId)
    ) {
      member = element;
      break;
    }
  }
  if (!member) {
    return null;
  }

  const shape = getBindingShape(member, elementsMap, arrow);
  const boundPoint = getGlobalFixedPointForBindableElement(
    binding.fixedPoint,
    deleted,
    elementsMap,
  );
  const point =
    getBindPointByOutline(
      arrow,
      binding.mode,
      shape,
      boundPoint,
      elementsMap,
    ) ?? boundPoint;
  const element = getBindingShapeElementAt(shape, elementsMap, point);

  return {
    element,
    binding: {
      ...binding,
      elementId: element.id,
      ...calculateFixedPointForNonElbowArrowBinding(
        arrow as NonDeleted<ExcalidrawArrowElement>,
        element,
        bindingProp === "startBinding" ? "start" : "end",
        elementsMap,
        point,
      ),
    },
  };
};

const newBoundElements = (
  boundElements: ExcalidrawElement["boundElements"],
  idsToRemove: Set<ExcalidrawElement["id"]>,
  elementsToAdd: Array<ExcalidrawElement> = [],
) => {
  // (null, as an element that's never had anything bound has it, is empty)
  const nextBoundElements = (boundElements ?? []).filter(
    (boundElement) => !idsToRemove.has(boundElement.id),
  );

  nextBoundElements.push(
    ...elementsToAdd.map(
      (x) =>
        ({ id: x.id, type: x.type } as
          | ExcalidrawArrowElement
          | ExcalidrawTextElement),
    ),
  );

  return nextBoundElements;
};

export const bindingProperties: Set<BindableProp | BindingProp> = new Set([
  "boundElements",
  "frameId",
  "containerId",
  "startBinding",
  "endBinding",
]);

export type BindableProp = "boundElements";

export type BindingProp =
  | "frameId"
  | "containerId"
  | "startBinding"
  | "endBinding";

type BoundElementsVisitingFunc = (
  boundElement: ExcalidrawElement | undefined,
  bindingProp: BindableProp,
  bindingId: string,
) => void;

type BindableElementVisitingFunc<T> = (
  bindableElement: ExcalidrawElement | undefined,
  bindingProp: BindingProp,
  bindingId: string,
) => T;

/**
 * Tries to visit each bound element (does not have to be found).
 */
const boundElementsVisitor = (
  elements: ElementsMap,
  element: ExcalidrawElement,
  visit: BoundElementsVisitingFunc,
) => {
  if (isBindableElement(element)) {
    // create new instance so that possible mutations won't play a role in visiting order
    const boundElements = element.boundElements?.slice() ?? [];

    // last added text should be the one we keep (~previous are duplicates)
    boundElements.forEach(({ id }) => {
      visit(elements.get(id), "boundElements", id);
    });
  }
};

/**
 * Tries to visit each bindable element (does not have to be found).
 */
const bindableElementsVisitor = <T>(
  elements: ElementsMap,
  element: ExcalidrawElement,
  visit: BindableElementVisitingFunc<T>,
): T[] => {
  const result: T[] = [];

  if (element.frameId) {
    const id = element.frameId;
    result.push(visit(elements.get(id), "frameId", id));
  }

  if (isBoundToContainer(element)) {
    const id = element.containerId;
    result.push(visit(elements.get(id), "containerId", id));
  }

  if (isArrowElement(element)) {
    if (element.startBinding) {
      const id = element.startBinding.elementId;
      result.push(visit(elements.get(id), "startBinding", id));
    }

    if (element.endBinding) {
      const id = element.endBinding.elementId;
      result.push(visit(elements.get(id), "endBinding", id));
    }
  }

  return result;
};

/**
 * Bound element containing bindings to `frameId`, `containerId`, `startBinding` or `endBinding`.
 */
export class BoundElement {
  /**
   * Unbind the affected non deleted bindable elements (removing element from `boundElements`).
   * - iterates non deleted bindable elements (`containerId` | `startBinding.elementId` | `endBinding.elementId`) of the current element
   * - prepares updates to unbind each bindable element's `boundElements` from the current element
   */
  public static unbindAffected(
    elements: ElementsMap,
    boundElement: ExcalidrawElement | undefined,
    updateElementWith: (
      affected: ExcalidrawElement,
      updates: ElementUpdate<ExcalidrawElement>,
    ) => void,
  ) {
    if (!boundElement) {
      return;
    }

    bindableElementsVisitor(elements, boundElement, (bindableElement) => {
      // bindable element is deleted, this is fine
      if (!bindableElement || bindableElement.isDeleted) {
        return;
      }

      boundElementsVisitor(
        elements,
        bindableElement,
        (_, __, boundElementId) => {
          if (boundElementId === boundElement.id) {
            updateElementWith(bindableElement, {
              boundElements: newBoundElements(
                bindableElement.boundElements,
                new Set([boundElementId]),
              ),
            });
          }
        },
      );
    });
  }

  /**
   * Rebind the next affected non deleted bindable elements (adding element to `boundElements`).
   * - iterates non deleted bindable elements (`containerId` | `startBinding.elementId` | `endBinding.elementId`) of the current element
   * - prepares updates to rebind each bindable element's `boundElements` to the current element
   *
   * NOTE: rebind expects that affected elements were previously unbound with `BoundElement.unbindAffected`
   */
  public static rebindAffected = (
    elements: ElementsMap,
    boundElement: ExcalidrawElement | undefined,
    updateElementWith: (
      affected: ExcalidrawElement,
      updates: ElementUpdate<ExcalidrawElement>,
    ) => void,
  ) => {
    // don't try to rebind element that is deleted
    if (!boundElement || boundElement.isDeleted) {
      return;
    }

    bindableElementsVisitor(
      elements,
      boundElement,
      (bindableElement, bindingProp) => {
        // unbind from bindable elements, as bindings from non deleted elements into deleted elements are incorrect
        if (!bindableElement || bindableElement.isDeleted) {
          updateElementWith(boundElement, { [bindingProp]: null });
          return;
        }

        // frame bindings are unidirectional, there is nothing to rebind
        if (bindingProp === "frameId") {
          return;
        }

        if (
          bindableElement.boundElements?.find((x) => x.id === boundElement.id)
        ) {
          return;
        }

        if (isArrowElement(boundElement)) {
          // rebind if not found!
          updateElementWith(bindableElement, {
            boundElements: newBoundElements(
              bindableElement.boundElements,
              new Set(),
              new Array(boundElement),
            ),
          });
        }

        if (isTextElement(boundElement)) {
          if (!bindableElement.boundElements?.find((x) => x.type === "text")) {
            // rebind only if there is no other text bound already
            updateElementWith(bindableElement, {
              boundElements: newBoundElements(
                bindableElement.boundElements,
                new Set(),
                new Array(boundElement),
              ),
            });
          } else {
            // unbind otherwise
            updateElementWith(boundElement, { [bindingProp]: null });
          }
        }
      },
    );
  };
}

/**
 * Bindable element containing bindings to `boundElements`.
 */
export class BindableElement {
  /**
   * Unbind the affected non deleted bound elements (resetting `containerId`, `startBinding`, `endBinding` to `null`).
   * - iterates through non deleted `boundElements` of the current element
   * - prepares updates to unbind each bound element from the current element
   * - except for an arrow end bound by the current element to its group as a
   *   whole, when the current element is deleted (deleted in `elements`, or
   *   not in it): that end is bound by an element of the group that's left
   *   instead, if any (see `getBindingAfterDeletion`)
   */
  public static unbindAffected(
    elements: ElementsMap,
    bindableElement: ExcalidrawElement | undefined,
    updateElementWith: (
      affected: ExcalidrawElement,
      updates: ElementUpdate<ExcalidrawElement>,
    ) => void,
  ) {
    if (!bindableElement) {
      return;
    }

    const isDeleted = elements.get(bindableElement.id)?.isDeleted ?? true;

    boundElementsVisitor(elements, bindableElement, (boundElement) => {
      // bound element is deleted, this is fine
      if (!boundElement || boundElement.isDeleted) {
        return;
      }

      bindableElementsVisitor(
        elements,
        boundElement,
        (_, bindingProp, bindableElementId) => {
          // making sure there is an element to be unbound
          if (bindableElementId !== bindableElement.id) {
            return;
          }

          const rebinding =
            isDeleted &&
            isArrowElement(boundElement) &&
            isBindableElement(bindableElement) &&
            (bindingProp === "startBinding" || bindingProp === "endBinding")
              ? getBindingAfterDeletion(
                  // (as updated, if its other end was)
                  (elements.get(boundElement.id) ??
                    boundElement) as ExcalidrawArrowElement,
                  bindingProp,
                  bindableElement,
                  elements,
                )
              : null;

          if (!rebinding) {
            updateElementWith(boundElement, { [bindingProp]: null });
            return;
          }

          // (as updated, if the arrow's other end was bound by it just now)
          const element =
            elements.get(rebinding.element.id) ?? rebinding.element;
          if (
            !element.boundElements?.some(({ id }) => id === boundElement.id)
          ) {
            updateElementWith(element, {
              boundElements: newBoundElements(
                element.boundElements,
                new Set(),
                [boundElement],
              ),
            });
          }
          updateElementWith(boundElement, { [bindingProp]: rebinding.binding });
        },
      );
    });
  }

  /**
   * Rebind the affected non deleted bound elements (for now setting only `containerId`, as we cannot rebind arrows atm).
   * - iterates through non deleted `boundElements` of the current element
   * - prepares updates to rebind each bound element to the current element or unbind it from `boundElements` in case of conflicts
   *
   * NOTE: rebind expects that affected elements were previously unbound with `BindaleElement.unbindAffected`
   */
  public static rebindAffected = (
    elements: ElementsMap,
    bindableElement: ExcalidrawElement | undefined,
    updateElementWith: (
      affected: ExcalidrawElement,
      updates: ElementUpdate<ExcalidrawElement>,
    ) => void,
  ) => {
    // don't try to rebind element that is deleted (i.e. updated as deleted)
    if (!bindableElement || bindableElement.isDeleted) {
      return;
    }

    boundElementsVisitor(
      elements,
      bindableElement,
      (boundElement, _, boundElementId) => {
        // unbind from bindable elements, as bindings from non deleted elements into deleted elements are incorrect
        if (!boundElement || boundElement.isDeleted) {
          updateElementWith(bindableElement, {
            boundElements: newBoundElements(
              bindableElement.boundElements,
              new Set([boundElementId]),
            ),
          });
          return;
        }

        if (isTextElement(boundElement)) {
          const boundElements = bindableElement.boundElements?.slice() ?? [];
          // check if this is the last element in the array, if not, there is an previously bound text which should be unbound
          if (
            boundElements.reverse().find((x) => x.type === "text")?.id ===
            boundElement.id
          ) {
            if (boundElement.containerId !== bindableElement.id) {
              // rebind if not bound already!
              updateElementWith(boundElement, {
                containerId: bindableElement.id,
              } as ElementUpdate<ExcalidrawTextElement>);
            }
          } else {
            if (boundElement.containerId !== null) {
              // unbind if not unbound already
              updateElementWith(boundElement, {
                containerId: null,
              } as ElementUpdate<ExcalidrawTextElement>);
            }

            // unbind from boundElements as the element got bound to some other element in the meantime
            updateElementWith(bindableElement, {
              boundElements: newBoundElements(
                bindableElement.boundElements,
                new Set([boundElement.id]),
              ),
            });
          }
        }
      },
    );
  };
}

export const getGlobalFixedPointForBindableElement = (
  fixedPointRatio: FixedPoint,
  element: ExcalidrawBindableElement,
  elementsMap: ElementsMap,
): GlobalPoint => {
  const [fixedX, fixedY] = normalizeFixedPoint(fixedPointRatio);

  return pointRotateRads(
    pointFrom(
      element.x + element.width * fixedX,
      element.y + element.height * fixedY,
    ),
    elementCenterPoint(element, elementsMap),
    element.angle,
  );
};

export const getGlobalFixedPoints = (
  arrow: ExcalidrawArrowElement,
  elementsMap: ElementsMap,
): [GlobalPoint, GlobalPoint] => {
  const startElement =
    arrow.startBinding &&
    (elementsMap.get(arrow.startBinding.elementId) as
      | ExcalidrawBindableElement
      | undefined);
  const endElement =
    arrow.endBinding &&
    (elementsMap.get(arrow.endBinding.elementId) as
      | ExcalidrawBindableElement
      | undefined);
  const startPoint =
    startElement && arrow.startBinding
      ? getGlobalFixedPointForBindableElement(
          arrow.startBinding.fixedPoint,
          startElement as ExcalidrawBindableElement,
          elementsMap,
        )
      : pointFrom<GlobalPoint>(
          arrow.x + arrow.points[0][0],
          arrow.y + arrow.points[0][1],
        );
  const endPoint =
    endElement && arrow.endBinding
      ? getGlobalFixedPointForBindableElement(
          arrow.endBinding.fixedPoint,
          endElement as ExcalidrawBindableElement,
          elementsMap,
        )
      : pointFrom<GlobalPoint>(
          arrow.x + arrow.points[arrow.points.length - 1][0],
          arrow.y + arrow.points[arrow.points.length - 1][1],
        );

  return [startPoint, endPoint];
};

export const getArrowLocalFixedPoints = (
  arrow: ExcalidrawElbowArrowElement,
  elementsMap: ElementsMap,
) => {
  const [startPoint, endPoint] = getGlobalFixedPoints(arrow, elementsMap);

  return [
    LinearElementEditor.pointFromAbsoluteCoords(arrow, startPoint, elementsMap),
    LinearElementEditor.pointFromAbsoluteCoords(arrow, endPoint, elementsMap),
  ];
};

export const isFixedPoint = (
  fixedPoint: any,
): fixedPoint is FixedPointBinding["fixedPoint"] => {
  return (
    Array.isArray(fixedPoint) &&
    fixedPoint.length === 2 &&
    fixedPoint.every((coord) => Number.isFinite(coord))
  );
};

// Fixed point ratios should stay close to the 0.0-1.0 range.
const FIXED_POINT_BOUND = 10;

export const normalizeFixedPoint = <T extends FixedPoint>(
  fixedPoint: T,
): FixedPoint => {
  if (!isFixedPoint(fixedPoint)) {
    return [0.5001, 0.5001];
  }

  const EPSILON = 0.0001;

  const clamped = fixedPoint.map((ratio) =>
    clamp(ratio, -FIXED_POINT_BOUND, FIXED_POINT_BOUND),
  ) as FixedPoint;

  // Do not allow a precise 0.5 for fixed point ratio
  // to avoid jumping arrow heading due to floating point imprecision
  if (
    Math.abs(clamped[0] - 0.5) < EPSILON ||
    Math.abs(clamped[1] - 0.5) < EPSILON
  ) {
    return clamped.map((ratio) =>
      Math.abs(ratio - 0.5) < EPSILON ? 0.5001 : ratio,
    ) as FixedPoint;
  }

  return clamped;
};

type Side =
  | "top"
  | "top-right"
  | "right"
  | "bottom-right"
  | "bottom"
  | "bottom-left"
  | "left"
  | "top-left";
type ShapeType = "rectangle" | "ellipse" | "diamond";
const getShapeType = (element: ExcalidrawBindableElement): ShapeType => {
  if (element.type === "ellipse" || element.type === "diamond") {
    return element.type;
  }
  return "rectangle";
};

interface SectorConfig {
  // center angle of the sector in degrees
  centerAngle: number;
  // width of the sector in degrees
  sectorWidth: number;
  side: Side;
}

// Define sector configurations for different shape types
const SHAPE_CONFIGS: Record<ShapeType, SectorConfig[]> = {
  // rectangle: 15° corners, 75° edges
  rectangle: [
    { centerAngle: 0, sectorWidth: 75, side: "right" },
    { centerAngle: 45, sectorWidth: 15, side: "bottom-right" },
    { centerAngle: 90, sectorWidth: 75, side: "bottom" },
    { centerAngle: 135, sectorWidth: 15, side: "bottom-left" },
    { centerAngle: 180, sectorWidth: 75, side: "left" },
    { centerAngle: 225, sectorWidth: 15, side: "top-left" },
    { centerAngle: 270, sectorWidth: 75, side: "top" },
    { centerAngle: 315, sectorWidth: 15, side: "top-right" },
  ],

  // diamond: 15° vertices, 75° edges
  diamond: [
    { centerAngle: 0, sectorWidth: 15, side: "right" },
    { centerAngle: 45, sectorWidth: 75, side: "bottom-right" },
    { centerAngle: 90, sectorWidth: 15, side: "bottom" },
    { centerAngle: 135, sectorWidth: 75, side: "bottom-left" },
    { centerAngle: 180, sectorWidth: 15, side: "left" },
    { centerAngle: 225, sectorWidth: 75, side: "top-left" },
    { centerAngle: 270, sectorWidth: 15, side: "top" },
    { centerAngle: 315, sectorWidth: 75, side: "top-right" },
  ],

  // ellipse: 15° cardinal points, 75° diagonals
  ellipse: [
    { centerAngle: 0, sectorWidth: 15, side: "right" },
    { centerAngle: 45, sectorWidth: 75, side: "bottom-right" },
    { centerAngle: 90, sectorWidth: 15, side: "bottom" },
    { centerAngle: 135, sectorWidth: 75, side: "bottom-left" },
    { centerAngle: 180, sectorWidth: 15, side: "left" },
    { centerAngle: 225, sectorWidth: 75, side: "top-left" },
    { centerAngle: 270, sectorWidth: 15, side: "top" },
    { centerAngle: 315, sectorWidth: 75, side: "top-right" },
  ],
};

const getSectorBoundaries = (
  config: SectorConfig[],
): Array<{ start: number; end: number; side: Side }> => {
  return config.map((sector, index) => {
    const halfWidth = sector.sectorWidth / 2;
    let start = sector.centerAngle - halfWidth;
    let end = sector.centerAngle + halfWidth;

    // normalize angles to [0, 360) range
    start = ((start % 360) + 360) % 360;
    end = ((end % 360) + 360) % 360;

    return { start, end, side: sector.side };
  });
};

// determine which side a point falls into using adaptive sectors
const getShapeSideAdaptive = (
  fixedPoint: FixedPoint,
  shapeType: ShapeType,
): Side => {
  const [x, y] = fixedPoint;

  // convert to centered coordinates
  const centerX = x - 0.5;
  const centerY = y - 0.5;

  // calculate angle
  let angle = Math.atan2(centerY, centerX);
  if (angle < 0) {
    angle += 2 * Math.PI;
  }
  const degrees = (angle * 180) / Math.PI;

  // get sector configuration for this shape type
  const config = SHAPE_CONFIGS[shapeType];
  const boundaries = getSectorBoundaries(config);

  // find which sector the angle falls into
  for (const boundary of boundaries) {
    if (boundary.start <= boundary.end) {
      // Normal case: sector doesn't cross 0°
      if (degrees >= boundary.start && degrees <= boundary.end) {
        return boundary.side;
      }
    } else if (degrees >= boundary.start || degrees <= boundary.end) {
      return boundary.side;
    }
  }

  // fallback - find nearest sector center
  let minDiff = Infinity;
  let nearestSide = config[0].side;

  for (const sector of config) {
    let diff = Math.abs(degrees - sector.centerAngle);
    // handle wraparound
    if (diff > 180) {
      diff = 360 - diff;
    }

    if (diff < minDiff) {
      minDiff = diff;
      nearestSide = sector.side;
    }
  }

  return nearestSide;
};

export const getBindingSideMidPoint = (
  binding: FixedPointBinding,
  elementsMap: ElementsMap,
) => {
  const bindableElement = elementsMap.get(binding.elementId);
  if (
    !bindableElement ||
    bindableElement.isDeleted ||
    !isBindableElement(bindableElement)
  ) {
    return null;
  }

  const center = elementCenterPoint(bindableElement, elementsMap);
  const shapeType = getShapeType(bindableElement);
  const side = getShapeSideAdaptive(
    normalizeFixedPoint(binding.fixedPoint),
    shapeType,
  );

  // small offset to avoid precision issues in elbow
  const OFFSET = 0.01;

  if (bindableElement.type === "diamond") {
    const [sides, corners] = deconstructDiamondElement(bindableElement);
    const [bottomRight, bottomLeft, topLeft, topRight] = sides;

    let x: number;
    let y: number;
    switch (side) {
      case "left": {
        // left vertex - use the center of the left corner curve
        if (corners.length >= 3) {
          const leftCorner = corners[2];
          const midPoint = leftCorner[1];
          x = midPoint[0] - OFFSET;
          y = midPoint[1];
        } else {
          // fallback for non-rounded diamond
          const midPoint = getMidPoint(bottomLeft[1], topLeft[0]);
          x = midPoint[0] - OFFSET;
          y = midPoint[1];
        }
        break;
      }
      case "right": {
        if (corners.length >= 1) {
          const rightCorner = corners[0];
          const midPoint = rightCorner[1];
          x = midPoint[0] + OFFSET;
          y = midPoint[1];
        } else {
          const midPoint = getMidPoint(topRight[1], bottomRight[0]);
          x = midPoint[0] + OFFSET;
          y = midPoint[1];
        }
        break;
      }
      case "top": {
        if (corners.length >= 4) {
          const topCorner = corners[3];
          const midPoint = topCorner[1];
          x = midPoint[0];
          y = midPoint[1] - OFFSET;
        } else {
          const midPoint = getMidPoint(topLeft[1], topRight[0]);
          x = midPoint[0];
          y = midPoint[1] - OFFSET;
        }
        break;
      }
      case "bottom": {
        if (corners.length >= 2) {
          const bottomCorner = corners[1];
          const midPoint = bottomCorner[1];
          x = midPoint[0];
          y = midPoint[1] + OFFSET;
        } else {
          const midPoint = getMidPoint(bottomRight[1], bottomLeft[0]);
          x = midPoint[0];
          y = midPoint[1] + OFFSET;
        }
        break;
      }
      case "top-right": {
        const midPoint = getMidPoint(topRight[0], topRight[1]);

        x = midPoint[0] + OFFSET * 0.707;
        y = midPoint[1] - OFFSET * 0.707;
        break;
      }
      case "bottom-right": {
        const midPoint = getMidPoint(bottomRight[0], bottomRight[1]);

        x = midPoint[0] + OFFSET * 0.707;
        y = midPoint[1] + OFFSET * 0.707;
        break;
      }
      case "bottom-left": {
        const midPoint = getMidPoint(bottomLeft[0], bottomLeft[1]);
        x = midPoint[0] - OFFSET * 0.707;
        y = midPoint[1] + OFFSET * 0.707;
        break;
      }
      case "top-left": {
        const midPoint = getMidPoint(topLeft[0], topLeft[1]);
        x = midPoint[0] - OFFSET * 0.707;
        y = midPoint[1] - OFFSET * 0.707;
        break;
      }
      default: {
        return null;
      }
    }

    return pointRotateRads(pointFrom(x, y), center, bindableElement.angle);
  }

  if (bindableElement.type === "ellipse") {
    const ellipseCenterX = bindableElement.x + bindableElement.width / 2;
    const ellipseCenterY = bindableElement.y + bindableElement.height / 2;
    const radiusX = bindableElement.width / 2;
    const radiusY = bindableElement.height / 2;

    let x: number;
    let y: number;

    switch (side) {
      case "top": {
        x = ellipseCenterX;
        y = ellipseCenterY - radiusY - OFFSET;
        break;
      }
      case "right": {
        x = ellipseCenterX + radiusX + OFFSET;
        y = ellipseCenterY;
        break;
      }
      case "bottom": {
        x = ellipseCenterX;
        y = ellipseCenterY + radiusY + OFFSET;
        break;
      }
      case "left": {
        x = ellipseCenterX - radiusX - OFFSET;
        y = ellipseCenterY;
        break;
      }
      case "top-right": {
        const angle = -Math.PI / 4;
        const ellipseX = radiusX * Math.cos(angle);
        const ellipseY = radiusY * Math.sin(angle);
        x = ellipseCenterX + ellipseX + OFFSET * 0.707;
        y = ellipseCenterY + ellipseY - OFFSET * 0.707;
        break;
      }
      case "bottom-right": {
        const angle = Math.PI / 4;
        const ellipseX = radiusX * Math.cos(angle);
        const ellipseY = radiusY * Math.sin(angle);
        x = ellipseCenterX + ellipseX + OFFSET * 0.707;
        y = ellipseCenterY + ellipseY + OFFSET * 0.707;
        break;
      }
      case "bottom-left": {
        const angle = (3 * Math.PI) / 4;
        const ellipseX = radiusX * Math.cos(angle);
        const ellipseY = radiusY * Math.sin(angle);
        x = ellipseCenterX + ellipseX - OFFSET * 0.707;
        y = ellipseCenterY + ellipseY + OFFSET * 0.707;
        break;
      }
      case "top-left": {
        const angle = (-3 * Math.PI) / 4;
        const ellipseX = radiusX * Math.cos(angle);
        const ellipseY = radiusY * Math.sin(angle);
        x = ellipseCenterX + ellipseX - OFFSET * 0.707;
        y = ellipseCenterY + ellipseY - OFFSET * 0.707;
        break;
      }
      default: {
        return null;
      }
    }

    return pointRotateRads(pointFrom(x, y), center, bindableElement.angle);
  }

  if (isRectangularElement(bindableElement)) {
    const [sides, corners] = deconstructRectanguloidElement(
      bindableElement as ExcalidrawRectanguloidElement,
    );
    const [top, right, bottom, left] = sides;

    let x: number;
    let y: number;
    switch (side) {
      case "top": {
        const midPoint = getMidPoint(top[0], top[1]);
        x = midPoint[0];
        y = midPoint[1] - OFFSET;
        break;
      }
      case "right": {
        const midPoint = getMidPoint(right[0], right[1]);
        x = midPoint[0] + OFFSET;
        y = midPoint[1];
        break;
      }
      case "bottom": {
        const midPoint = getMidPoint(bottom[0], bottom[1]);
        x = midPoint[0];
        y = midPoint[1] + OFFSET;
        break;
      }
      case "left": {
        const midPoint = getMidPoint(left[0], left[1]);
        x = midPoint[0] - OFFSET;
        y = midPoint[1];
        break;
      }
      case "top-left": {
        if (corners.length >= 1) {
          const corner = corners[0];

          const p1 = corner[0];
          const p2 = corner[3];
          const midPoint = getMidPoint(p1, p2);

          x = midPoint[0] - OFFSET * 0.707;
          y = midPoint[1] - OFFSET * 0.707;
        } else {
          x = bindableElement.x - OFFSET;
          y = bindableElement.y - OFFSET;
        }
        break;
      }
      case "top-right": {
        if (corners.length >= 2) {
          const corner = corners[1];
          const p1 = corner[0];
          const p2 = corner[3];
          const midPoint = getMidPoint(p1, p2);

          x = midPoint[0] + OFFSET * 0.707;
          y = midPoint[1] - OFFSET * 0.707;
        } else {
          x = bindableElement.x + bindableElement.width + OFFSET;
          y = bindableElement.y - OFFSET;
        }
        break;
      }
      case "bottom-right": {
        if (corners.length >= 3) {
          const corner = corners[2];
          const p1 = corner[0];
          const p2 = corner[3];
          const midPoint = getMidPoint(p1, p2);

          x = midPoint[0] + OFFSET * 0.707;
          y = midPoint[1] + OFFSET * 0.707;
        } else {
          x = bindableElement.x + bindableElement.width + OFFSET;
          y = bindableElement.y + bindableElement.height + OFFSET;
        }
        break;
      }
      case "bottom-left": {
        if (corners.length >= 4) {
          const corner = corners[3];
          const p1 = corner[0];
          const p2 = corner[3];
          const midPoint = getMidPoint(p1, p2);

          x = midPoint[0] - OFFSET * 0.707;
          y = midPoint[1] + OFFSET * 0.707;
        } else {
          x = bindableElement.x - OFFSET;
          y = bindableElement.y + bindableElement.height + OFFSET;
        }
        break;
      }
      default: {
        return null;
      }
    }

    return pointRotateRads(pointFrom(x, y), center, bindableElement.angle);
  }

  return null;
};

const getMidPoint = (p1: GlobalPoint, p2: GlobalPoint): GlobalPoint => {
  return pointFrom((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2);
};

/**
 * Binds an arrow endpoint to an explicit fixed point on a bindable element,
 * bypassing the "derive the ratio from where the endpoint currently is"
 * strategy used when dragging. Needed when the binding target is placed to fit
 * the arrow rather than the other way round.
 */
export const bindBindingElementToFixedPoint = (
  arrow: NonDeleted<ExcalidrawArrowElement>,
  bindableElement: NonDeleted<ExcalidrawBindableElement>,
  startOrEnd: "start" | "end",
  fixedPoint: FixedPoint,
  scene: Scene,
): void => {
  applyBinding(
    arrow,
    bindableElement,
    {
      elementId: bindableElement.id,
      fixedPoint: normalizeFixedPoint(fixedPoint),
      mode: "orbit",
    },
    startOrEnd,
    scene,
  );
};
