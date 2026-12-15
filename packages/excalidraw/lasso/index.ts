import {
  type GlobalPoint,
  type LineSegment,
  pointFrom,
} from "@excalidraw/math";

import { getElementLineSegments } from "@excalidraw/element";
import { LinearElementEditor } from "@excalidraw/element";
import { isFrameLikeElement, isLinearElement } from "@excalidraw/element";

import { getFrameChildren } from "@excalidraw/element";

import { arrayToMap, isShallowEqual } from "@excalidraw/common";

import type {
  ExcalidrawElement,
  ExcalidrawLinearElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { selectGroupsForSelectedElements } from "../components/App.selection";

import { getClientColor } from "../clients";
import { getSelectionColor } from "../renderer/helpers";

import { LassoPath } from "./LassoPath";
import { getLassoSelectedElementIds } from "./utils";

import type App from "../components/App";
import type { RemotePointerPlaybackPoint } from "../remoteCursors";
import type { SocketId } from "../types";

type CanvasTranslate = {
  scrollX: number;
  scrollY: number;
  zoom: number;
};

export class LassoTrail extends LassoPath {
  private intersectedElements: Set<ExcalidrawElement["id"]> = new Set();
  private enclosedElements: Set<ExcalidrawElement["id"]> = new Set();
  private elementsSegments: Map<string, LineSegment<GlobalPoint>[]> | null =
    null;
  private canvasTranslate: CanvasTranslate | null = null;
  private keepPreviousSelection: boolean = false;

  constructor(app: App) {
    // Same theme-aware, host-overridable color as the marquee selection.
    super(app, () => getSelectionColor(app.interactiveCanvas));
  }

  startPath(x: number, y: number, keepPreviousSelection = false) {
    // clear any existing trails just in case
    this.endPath();

    super.startPath(x, y);
    this.keepPreviousSelection = keepPreviousSelection;

    if (!this.keepPreviousSelection) {
      this.app.setState({
        selectedElementIds: {},
        selectedGroupIds: {},
        selectedLinearElement: null,
      });
    }
    // collaborators are told at once, not with the next move
    this.app.rebroadcastPointer();
  }

  selectElementsFromIds = (ids: string[]) => {
    this.app.setState((prevState) => {
      const nextSelectedElementIds = ids.reduce((acc, id) => {
        acc[id] = true;
        return acc;
      }, {} as Record<ExcalidrawElement["id"], true>);

      if (this.keepPreviousSelection) {
        for (const id of Object.keys(prevState.selectedElementIds)) {
          nextSelectedElementIds[id] = true;
        }
      }

      // remove all children of selected frames
      for (const [id] of Object.entries(nextSelectedElementIds)) {
        const element = this.app.scene.getNonDeletedElement(id);

        if (element && isFrameLikeElement(element)) {
          const elementsInFrame = getFrameChildren(
            this.app.scene.getNonDeletedElementsMap(),
            element.id,
          );
          for (const child of elementsInFrame) {
            delete nextSelectedElementIds[child.id];
          }
        }
      }

      const nextSelection = selectGroupsForSelectedElements(
        {
          editingGroupId: prevState.editingGroupId,
          selectedElementIds: nextSelectedElementIds,
        },
        this.app.scene.getNonDeletedElements(),
        prevState,
        this.app,
      );

      const selectedIds = [...Object.keys(nextSelection.selectedElementIds)];
      const selectedGroupIds = [...Object.keys(nextSelection.selectedGroupIds)];

      return {
        selectedElementIds: nextSelection.selectedElementIds,
        selectedGroupIds: nextSelection.selectedGroupIds,
        selectedLinearElement:
          selectedIds.length === 1 &&
          !selectedGroupIds.length &&
          isLinearElement(this.app.scene.getNonDeletedElement(selectedIds[0]))
            ? new LinearElementEditor(
                this.app.scene.getNonDeletedElement(
                  selectedIds[0],
                ) as NonDeleted<ExcalidrawLinearElement>,
                this.app.scene.getNonDeletedElementsMap(),
              )
            : null,
      };
    });
  };

  addPointToPath = (x: number, y: number, keepPreviousSelection = false) => {
    super.addPointToPath(x, y);

    this.keepPreviousSelection = keepPreviousSelection;

    this.updateSelection();
  };

  private updateSelection = () => {
    const lassoPath = super
      .getCurrentTrail()
      ?.originalPoints?.map((p) => pointFrom<GlobalPoint>(p[0], p[1]));

    const currentCanvasTranslate: CanvasTranslate = {
      scrollX: this.app.state.scrollX,
      scrollY: this.app.state.scrollY,
      zoom: this.app.state.zoom.value,
    };

    if (
      !this.elementsSegments ||
      !isShallowEqual(currentCanvasTranslate, this.canvasTranslate ?? {})
    ) {
      this.canvasTranslate = currentCanvasTranslate;
      this.elementsSegments = new Map();
      const visibleElementsMap = arrayToMap(this.app.visibleElements);
      for (const element of this.app.visibleElements) {
        const segments = getElementLineSegments(element, visibleElementsMap);
        this.elementsSegments.set(element.id, segments);
      }
    }

    if (lassoPath) {
      const { selectedElementIds } = getLassoSelectedElementIds({
        lassoPath,
        elements: this.app.visibleElements,
        elementsMap: this.app.scene.getNonDeletedElementsMap(),
        elementsSegments: this.elementsSegments,
        intersectedElements: this.intersectedElements,
        enclosedElements: this.enclosedElements,
        simplifyDistance: 5 / this.app.state.zoom.value,
        mode: this.app.state.boxSelectionMode,
      });

      this.selectElementsFromIds(selectedElementIds);
    }
  };

  endPath(): void {
    super.endPath();
    this.intersectedElements.clear();
    this.enclosedElements.clear();
    this.elementsSegments = null;
  }
}

/**
 * The lasso selections collaborators draw, traced through their recorded
 * pointer path as their cursor plays it back: a lasso stays on its cursor.
 * Drawn like one's own, in the collaborator's color.
 */
export class CollabLassoTrails {
  private trails = new Map<SocketId, LassoPath>();
  private container?: SVGSVGElement;

  constructor(private app: App) {}

  start(container: SVGSVGElement) {
    this.container = container;
  }

  stop() {
    for (const trail of this.trails.values()) {
      trail.stop();
    }
    this.trails.clear();
    this.container = undefined;
  }

  /** Drops the trails of collaborators who left, or whose cursor went. */
  syncCollaborators(collaborators: App["state"]["collaborators"]) {
    const gone = (socketId: SocketId) =>
      !collaborators.has(socketId) || !this.app.remoteCursors.has(socketId);
    for (const [socketId, trail] of this.trails) {
      if (gone(socketId)) {
        trail.stop();
        this.trails.delete(socketId);
      }
    }
  }

  /** Traces a collaborator's lasso through the points their cursor passed. */
  addCollabPoints(
    socketId: SocketId,
    points: readonly RemotePointerPlaybackPoint[],
  ) {
    const container = this.container;
    const collaborator = this.app.state.collaborators.get(socketId);
    // the current user's own lasso is `LassoTrail`
    if (!container || !collaborator || collaborator.isCurrentUser) {
      return;
    }

    for (const { x, y, button, lassoOrigin } of points) {
      const trail = this.trails.get(socketId);
      if (button === "down" && lassoOrigin) {
        const drawing = trail ?? this.createTrail(socketId, container);
        const origin = drawing.origin;
        if (origin?.x !== lassoOrigin.x || origin?.y !== lassoOrigin.y) {
          // Another lasso: the end of the one before may not have been played
          // back (a cursor not drawn for a while drops what's old).
          drawing.startPath(lassoOrigin.x, lassoOrigin.y);
        }
        if (!drawing.hasLastPoint(x, y)) {
          drawing.addPointToPath(x, y);
        }
      } else if (trail?.hasCurrentTrail) {
        // let go: like one's own, the lasso is gone with the selection made
        trail.endPath();
      }
    }
  }

  private createTrail(socketId: SocketId, container: SVGSVGElement) {
    const trail = new LassoPath(this.app, () =>
      getClientColor(socketId, this.app.state.collaborators.get(socketId)),
    );
    trail.start(container);
    this.trails.set(socketId, trail);
    return trail;
  }
}
