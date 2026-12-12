import { EVENT, viewportCoordsToSceneCoords } from "@excalidraw/common";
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
  PointerType,
} from "@excalidraw/element/types";

import { editorJotaiStore } from "../editor-jotai";
import { ARC_UNITS, arcUnitAtom, arcUnitToRadians } from "../ellipseArcUnit";
import {
  getEllipseArcAngleAt,
  getEllipseArcSideAt,
  getEllipseArcSideCursor,
  isEllipseArcThin,
} from "../ellipseArcSide";
import { withBatchedUpdates, withBatchedUpdatesThrottled } from "../reactUtils";

import type { EllipseArcSide } from "../ellipseArcSide";
import type { ArcUnit } from "../ellipseArcUnit";
import type App from "./App";

const FULL_TURN = Math.PI * 2;
// the least of a wedge a drag of its side leaves
const MIN_DRAGGED_SWEEP = Math.PI / 180;

type Size = { width: number; height: number };

/**
 * The ellipses that have grown to fit their labels in the course of a change
 * to their arcs (a drag, which the map of the elements as it began stands
 * for), with the sizes they grew from and to.
 *
 * A whole ellipse grows to fit a label, which is in it then. It's not to stay
 * that large once the same drag has it a wedge again: it's a slice of the
 * same pie as before.
 */
const labelGrowth = new WeakMap<
  ElementsMap,
  Map<ExcalidrawElement["id"], { from: Size; to: Size }>
>();

/**
 * The ellipse at the size it had before its label grew it in the change, if
 * that's the size it's still at: anything else to have resized it since (a
 * collaborator) is what it's left at.
 */
const withoutLabelGrowth = <T extends ExcalidrawEllipseElement>(
  element: T,
  originalElementsMap: ElementsMap,
): T => {
  const growth = labelGrowth.get(originalElementsMap)?.get(element.id);

  return growth &&
    element.width === growth.to.width &&
    element.height === growth.to.height
    ? { ...element, ...growth.from }
    : element;
};

/**
 * Dragging the sides of a selected wedge: the one it ends at sets its sweep,
 * and the one it starts at turns it around its ellipse.
 */
export class AppEllipseArc {
  /**
   * The side that's being dragged, and the ellipse it's of. The cursor is the
   * drag's meanwhile (see `App.handleCanvasPointerMove`), and a dragged sweep
   * is shown next to the wedge (see `renderEllipseArcSweepLabel`).
   */
  public draggedSide: {
    elementId: ExcalidrawElement["id"];
    side: EllipseArcSide;
  } | null = null;

  constructor(private app: App) {}

  /**
   * what arcs are shown and stepped in, on the canvas as in the stats panel
   * (where it's set)
   */
  public get unit(): ArcUnit {
    return editorJotaiStore.get(arcUnitAtom);
  }

  /**
   * Sets an ellipse's arc, and has what's attached to the ellipse follow: its
   * label, and the arrows bound to it.
   *
   * The arrows do from where they were bound as the change began (which
   * `originalElementsMap` has them at), for them to be back there when a drag
   * returns to where it started.
   */
  public setArc = (
    element: NonDeleted<ExcalidrawEllipseElement>,
    arc: EllipseArc | null,
    originalElementsMap: ElementsMap,
  ) => {
    const { app } = this;
    const { scene } = app;
    const { width, height } = withoutLabelGrowth(element, originalElementsMap);
    scene.mutateElement(element, { arc, width, height });

    // a wedge's label follows the middle of its arc, and is back inside once
    // the ellipse is whole
    const elementsMap = scene.getNonDeletedElementsMap();
    const boundText = getBoundTextElement(element, elementsMap);
    if (boundText) {
      redrawTextBoundingBox(boundText, element, scene, app.renderEnvironment);
    }
    if (element.width !== width || element.height !== height) {
      const grown = labelGrowth.get(originalElementsMap) ?? new Map();
      grown.set(element.id, {
        from: { width, height },
        to: { width: element.width, height: element.height },
      });
      labelGrowth.set(originalElementsMap, grown);
    } else {
      labelGrowth.get(originalElementsMap)?.delete(element.id);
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
   * The side of the selected wedge that's dragged from the point, if any, of
   * a wedge selected on its own.
   */
  private getSideAt(
    selectedElements: readonly NonDeleted<ExcalidrawElement>[],
    point: Readonly<{ x: number; y: number }>,
    pointerType: PointerType,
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

    if (
      // what a frame clips of the wedge isn't there to drag
      app.isClippedByFrameAt(point.x, point.y, element) ||
      // and the selection's handles and border come first, where a side (or
      // a thin wedge) reaches them
      app.selectionTool.getTransformHandleAt(
        selectedElements,
        point.x,
        point.y,
        pointerType,
      )
    ) {
      return null;
    }

    const zoomValue = app.state.zoom.value;
    const hitThreshold = app.getElementHitThreshold(element);
    const side = getEllipseArcSideAt(point, element, zoomValue, hitThreshold);
    if (side) {
      return { element, side };
    }
    // A thin wedge is all sides, so a press anywhere on it drags its end
    // rather than moving it (which it has to be deselected for).
    return isEllipseArcThin(element, zoomValue) &&
      hitElementItself({
        point: pointFrom<GlobalPoint>(point.x, point.y),
        element,
        threshold: hitThreshold,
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
    pointerType: PointerType,
  ): string | null => {
    const hit = this.getSideAt(selectedElements, point, pointerType);

    return hit && getEllipseArcSideCursor(hit.element, hit.side);
  };

  /**
   * Starts a drag of a side, if one is what the pointer is on: the side then
   * follows the pointer around the ellipse, until the pointer is up.
   */
  public handleSidePointerDown = (
    selectedElements: readonly NonDeleted<ExcalidrawElement>[],
    origin: Readonly<{ x: number; y: number }>,
    pointerDownEvent: Readonly<{
      clientX: number;
      clientY: number;
      pointerType: PointerType;
    }>,
  ): boolean => {
    const { pointerType } = pointerDownEvent;
    const hit = this.getSideAt(selectedElements, origin, pointerType);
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

    const cursor = getEllipseArcSideCursor(element, side);

    // How far the side has been turned. It's counted on as the pointer moves
    // around the centre, for it to tell a full turn from none.
    let turned = 0;
    let lastAngle = getEllipseArcAngleAt(element, origin);
    // (where the pointer was last, for when it's gone without an event to
    // say where: a press that's cancelled)
    let lastPointer: Readonly<{ clientX: number; clientY: number }> =
      pointerDownEvent;

    const onPointerMove = withBatchedUpdatesThrottled((event: PointerEvent) => {
      lastPointer = event;
      const latestElement = app.scene
        .getNonDeletedElementsMap()
        .get(element.id);
      if (latestElement?.type !== "ellipse") {
        return;
      }

      // (around the ellipse that it's a slice of: a whole ellipse may have
      // grown, to fit its label)
      const angle = getEllipseArcAngleAt(
        withoutLabelGrowth(latestElement, originalElementsMap),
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

      // (in steps of what the stats panel's inputs are stepped by: 5%, or 15°
      // when they're set to degrees)
      const snapStep = arcUnitToRadians(
        ARC_UNITS[this.unit].stepSize,
        this.unit,
      );
      const snap = (value: number) =>
        event.shiftKey ? Math.round(value / snapStep) * snapStep : value;

      this.setArc(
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
        originalElementsMap,
      );
      // (the side has turned)
      app.cursor.set(
        isEllipseArcElement(latestElement)
          ? getEllipseArcSideCursor(latestElement, side)
          : cursor,
      );
    }, app.ownerWindow);

    const onPointerUp = withBatchedUpdates((event?: PointerEvent) => {
      app.host.setPointerUp(null);
      app.ownerWindow.removeEventListener(EVENT.POINTER_MOVE, onPointerMove);
      app.ownerWindow.removeEventListener(EVENT.POINTER_UP, onPointerUp);
      onPointerMove.flush();

      this.draggedSide = null;
      const { clientX, clientY } = event ?? lastPointer;
      app.setState(
        { cursorButton: "up" },
        // The cursor for what's under the pointer now, as its next move would
        // set it, and by the same rules: the side's still, as a rule, or the
        // ellipse's, a handle's, another element's, or none. Once the button
        // is up, which the pointer is told to be along with it. (It's the
        // drag's until then, rather than the default one for a flash.)
        () => {
          app.cursor.reset();
          app.cursor.refreshHover({ pointerType, clientX, clientY });
        },
      );
      // (collaborators are told the button is up here, as after any drag:
      // the hover above is a mouse's only)
      app.savePointer(clientX, clientY, "up");
      app.syncActionResult({ captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    });

    app.host.setPointerUp(onPointerUp);
    app.ownerWindow.addEventListener(EVENT.POINTER_MOVE, onPointerMove);
    app.ownerWindow.addEventListener(EVENT.POINTER_UP, onPointerUp);
    this.draggedSide = { elementId: element.id, side };
    app.cursor.set(cursor);

    return true;
  };
}
