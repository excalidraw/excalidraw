import {
  EVENT,
  SHIFT_LOCKING_ANGLE,
  viewportCoordsToSceneCoords,
} from "@excalidraw/common";
import {
  DEFAULT_ELLIPSE_ARC_START,
  deepCopyElement,
  getBoundTextElement,
  hitElementItself,
  isArrowElement,
  isEllipseArcElement,
  normalizeEllipseArc,
  reanchorBindingsToOutline,
  redrawTextBoundingBox,
  updateBindings,
} from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import { pointFrom } from "@excalidraw/math";

import type { GlobalPoint, Radians } from "@excalidraw/math";
import type {
  ElementsMap,
  EllipseArc,
  ExcalidrawElement,
  ExcalidrawEllipseArcElement,
  ExcalidrawEllipseElement,
  NonDeleted,
} from "@excalidraw/element/types";

import {
  getEllipseArcAngleAt,
  getEllipseArcSideAt,
  getEllipseArcSideCursor,
  isEllipseArcThin,
} from "../ellipseArcSide";
import { withBatchedUpdates, withBatchedUpdatesThrottled } from "../reactUtils";

import type { EllipseArcSide } from "../ellipseArcSide";
import type { AppClassProperties } from "../types";
import type App from "./App";

const FULL_TURN = Math.PI * 2;
// the least of a wedge a drag of its side leaves
const MIN_DRAGGED_SWEEP = Math.PI / 180;

/**
 * Sets an ellipse's arc, and has what's attached to the ellipse follow: its
 * label, and the arrows bound to it.
 *
 * The arrows do from where they were bound as the change began (which
 * `originalElementsMap` has them at), for them to be back there when a drag
 * returns to where it started.
 */
export const setEllipseArc = (
  element: NonDeleted<ExcalidrawEllipseElement>,
  arc: EllipseArc | null,
  app: Pick<AppClassProperties, "scene" | "state" | "renderEnvironment">,
  originalElementsMap: ElementsMap,
) => {
  const { scene } = app;
  scene.mutateElement(element, { arc });

  // a wedge's label follows the middle of its arc, and is back inside once
  // the ellipse is whole
  const elementsMap = scene.getNonDeletedElementsMap();
  const boundText = getBoundTextElement(element, elementsMap);
  if (boundText) {
    redrawTextBoundingBox(boundText, element, scene, app.renderEnvironment);
  }

  // arrows bound to a part of the outline that's now gone move to what's
  // drawn
  for (const { id } of element.boundElements ?? []) {
    const arrow = elementsMap.get(id);
    const original = originalElementsMap.get(id);
    if (isArrowElement(arrow) && isArrowElement(original)) {
      // (only the ends bound to this ellipse: the other may have changed
      // meanwhile, for a reason of its own)
      for (const end of ["startBinding", "endBinding"] as const) {
        if (
          arrow[end]?.elementId === element.id &&
          original[end]?.elementId === element.id
        ) {
          scene.mutateElement(arrow, { [end]: original[end] });
        }
      }
    }
  }
  reanchorBindingsToOutline(element, scene, app.state.zoom, true);
  updateBindings(element, scene, app.state, {
    renderEnvironment: app.renderEnvironment,
  });
};

/**
 * Dragging the sides of a selected wedge: the one it ends at sets its sweep,
 * and the one it starts at turns it around its ellipse.
 */
export class AppEllipseArc {
  /**
   * whether a side is being dragged, which is when the cursor is the drag's
   * (see `App.handleCanvasPointerMove`)
   */
  public isDraggingSide = false;

  constructor(private app: App) {}

  /**
   * The side of the selected wedge that's dragged from the point, if any, of
   * a wedge selected on its own.
   */
  private getSideAt(
    selectedElements: readonly NonDeleted<ExcalidrawElement>[],
    point: Readonly<{ x: number; y: number }>,
  ): {
    element: NonDeleted<ExcalidrawEllipseArcElement>;
    side: EllipseArcSide;
  } | null {
    const { app } = this;
    const element = selectedElements.length === 1 ? selectedElements[0] : null;
    if (
      !element ||
      !isEllipseArcElement(element) ||
      element.locked ||
      app.state.activeTool.type !== "selection" ||
      app.state.viewModeEnabled
    ) {
      return null;
    }

    const zoomValue = app.state.zoom.value;
    const side = getEllipseArcSideAt(point, element, zoomValue);
    if (side) {
      return { element, side };
    }
    // A thin wedge is all sides, so a press anywhere on it drags its end
    // rather than moving it (which it has to be deselected for).
    return isEllipseArcThin(element, zoomValue) &&
      hitElementItself({
        point: pointFrom<GlobalPoint>(point.x, point.y),
        element,
        threshold: app.getElementHitThreshold(element),
        elementsMap: app.scene.getNonDeletedElementsMap(),
        overrideShouldTestInside: true,
      })
      ? { element, side: "end" }
      : null;
  }

  /** The cursor over the side at the point, if the point is on one. */
  public getSideCursorAt = (
    selectedElements: readonly NonDeleted<ExcalidrawElement>[],
    point: Readonly<{ x: number; y: number }>,
  ): string | null => {
    const hit = this.getSideAt(selectedElements, point);

    return hit && getEllipseArcSideCursor(hit.element, hit.side);
  };

  /**
   * Starts a drag of a side, if one is what the pointer is on: the side then
   * follows the pointer around the ellipse, until the pointer is up.
   */
  public handleSidePointerDown = (
    selectedElements: readonly NonDeleted<ExcalidrawElement>[],
    origin: Readonly<{ x: number; y: number }>,
  ): boolean => {
    const hit = this.getSideAt(selectedElements, origin);
    if (!hit) {
      return false;
    }

    const { app } = this;
    const { element, side } = hit;
    const { arc } = element;

    // the ellipse's arrows as they are now, which is where they are bound
    // from as the arc changes
    const originalElementsMap: ElementsMap = new Map();
    for (const { id } of element.boundElements ?? []) {
      const boundElement = app.scene.getNonDeletedElementsMap().get(id);
      if (boundElement) {
        originalElementsMap.set(id, deepCopyElement(boundElement));
      }
    }

    const cursor = getEllipseArcSideCursor(element, side, true);

    // How far the side has been turned. It's counted on as the pointer moves
    // around the centre, for it to tell a full turn from none.
    let turned = 0;
    let lastAngle = getEllipseArcAngleAt(element, origin);

    const onPointerMove = withBatchedUpdatesThrottled((event: PointerEvent) => {
      const latestElement = app.scene
        .getNonDeletedElementsMap()
        .get(element.id);
      if (latestElement?.type !== "ellipse") {
        return;
      }

      const angle = getEllipseArcAngleAt(
        latestElement,
        viewportCoordsToSceneCoords(event, app.state),
      );
      // (the shorter way around from where the pointer last was)
      turned +=
        ((((angle - lastAngle + Math.PI) % FULL_TURN) + FULL_TURN) %
          FULL_TURN) -
        Math.PI;
      lastAngle = angle;
      if (side === "end") {
        // The sweep may be turned past either end of what a sweep can be: no
        // wedge at all, or more than the whole ellipse. The wedge stays at
        // that end until the pointer is back at its side. That's for up to
        // half a turn past the end, though: from there on, the pointer is
        // closer to where it'd be had it gone around the other way, which is
        // what it's taken to have done (a full turn doesn't move the side).
        const sweep = arc.sweep + turned;
        if (sweep < -Math.PI) {
          turned += FULL_TURN;
        } else if (sweep > FULL_TURN + Math.PI) {
          turned -= FULL_TURN;
        }
      }

      const snap = (value: number) =>
        event.shiftKey
          ? Math.round(value / SHIFT_LOCKING_ANGLE) * SHIFT_LOCKING_ANGLE
          : value;

      setEllipseArc(
        latestElement,
        normalizeEllipseArc(
          side === "end"
            ? {
                start: arc.start,
                sweep: Math.min(
                  Math.max(snap(arc.sweep + turned), MIN_DRAGGED_SWEEP),
                  FULL_TURN,
                ) as Radians,
              }
            : {
                // (snapped as counted from 12 o'clock)
                start: (DEFAULT_ELLIPSE_ARC_START +
                  snap(
                    arc.start + turned - DEFAULT_ELLIPSE_ARC_START,
                  )) as Radians,
                sweep: arc.sweep,
              },
        ),
        app,
        originalElementsMap,
      );
      // (the side has turned)
      app.cursor.set(
        isEllipseArcElement(latestElement)
          ? getEllipseArcSideCursor(latestElement, side, true)
          : cursor,
      );
    }, app.ownerWindow);

    const onPointerUp = withBatchedUpdates(() => {
      app.host.setPointerUp(null);
      app.ownerWindow.removeEventListener(EVENT.POINTER_MOVE, onPointerMove);
      app.ownerWindow.removeEventListener(EVENT.POINTER_UP, onPointerUp);
      onPointerMove.flush();

      this.isDraggingSide = false;
      app.cursor.reset();
      app.setState({ cursorButton: "up" });
      app.syncActionResult({ captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    });

    app.host.setPointerUp(onPointerUp);
    app.ownerWindow.addEventListener(EVENT.POINTER_MOVE, onPointerMove);
    app.ownerWindow.addEventListener(EVENT.POINTER_UP, onPointerUp);
    this.isDraggingSide = true;
    app.cursor.set(cursor);

    return true;
  };
}
