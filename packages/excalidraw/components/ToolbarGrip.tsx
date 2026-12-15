import clsx from "clsx";
import { useEffect, useRef } from "react";

import { KEYS } from "@excalidraw/common";

import { t } from "../i18n";

import { useExcalidrawContainer } from "./App.context";
import { GripIcon } from "./icons";

import { getNearestToolbarDock } from "./toolbarDock";

import "./ToolbarGrip.scss";

import type { ToolbarPosition } from "../types";

/** how far the pointer moves before a press on the grip becomes a drag */
const DRAG_THRESHOLD_PX = 4;
const SLIDE_BACK_MS = 200;

const KEY_TO_EDGE: Partial<Record<string, ToolbarPosition>> = {
  [KEYS.ARROW_UP]: "top",
  [KEYS.ARROW_DOWN]: "bottom",
  [KEYS.ARROW_LEFT]: "left",
  [KEYS.ARROW_RIGHT]: "right",
};

/** the element that moves with the grip: the toolbar + the laser button */
const getToolbarRow = (grip: HTMLElement) =>
  grip.closest<HTMLElement>(".App-toolbar-container");

/**
 * The area whose edges the toolbar docks to: the editor's UI layer, which
 * stops at a docked sidebar (the container runs underneath it, so its edge
 * on the sidebar's side would be hidden by the sidebar).
 */
const getDockArea = (row: HTMLElement, container: HTMLElement | null) =>
  row.closest<HTMLElement>(".layer-ui__wrapper") ?? container;

export const prefersReducedMotion = (element: Element) =>
  !!element.ownerDocument.defaultView?.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches;

/** while the grip is held: where the toolbar can dock, and would */
export type ToolbarDockPreview = {
  /** the edge it would dock to if released now */
  target: ToolbarPosition | null;
  /** whether it's being dragged (rather than only pressed) */
  dragging: boolean;
  /** the toolbar's size across its edge */
  thickness: number;
};

/**
 * The toolbar's drag handle, at its start. Drag it to an edge of the editor
 * (see `getNearestToolbarDock`) to dock the toolbar there; dropping it
 * anywhere else, or pressing Escape, slides it back. Double-click docks it
 * back to the top. With the grip focused, the arrow keys dock the toolbar
 * to that edge, and Escape leaves for the canvas.
 */
export const ToolbarGrip = ({
  position,
  onDock,
  onPreview,
  onExit,
}: {
  position: ToolbarPosition;
  /**
   * @param from where the toolbar is now (it animates from there into its
   *   new slot), or undefined to skip the animation
   * @param focus whether to focus the grip in the new slot
   */
  onDock: (
    edge: ToolbarPosition,
    snap: { from?: DOMRect; focus?: boolean },
  ) => void;
  /** the edge the toolbar would dock to, while dragging */
  onPreview: (preview: ToolbarDockPreview | null) => void;
  /** leaves the grip, for the canvas */
  onExit: () => void;
}) => {
  const { container } = useExcalidrawContainer();
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    dragging: boolean;
    target: ToolbarPosition | null;
    row: HTMLElement;
    thickness: number;
    removeKeyListener: () => void;
  } | null>(null);

  // stop listening if the grip unmounts mid-drag (e.g. the toolbar is
  // hidden)
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;
  useEffect(
    () => () => {
      if (dragRef.current) {
        dragRef.current.removeKeyListener();
        onPreviewRef.current(null);
      }
    },
    [],
  );

  const slideBack = (row: HTMLElement) => {
    const from = row.style.transform;
    row.style.transform = "";
    if (from && row.animate && !prefersReducedMotion(row)) {
      row.animate([{ transform: from }, { transform: "none" }], {
        duration: SLIDE_BACK_MS,
        easing: "ease-out",
      });
    }
  };

  /** ends the press or drag: docks to its target if `commit`, else cancels */
  const end = (commit: boolean) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    dragRef.current = null;
    drag.removeKeyListener();
    onPreview(null);
    if (!drag.dragging) {
      return;
    }
    drag.row.classList.remove("App-toolbar-container--dragging");
    const target = commit ? drag.target : null;
    if (target && target !== position) {
      const from = drag.row.getBoundingClientRect();
      drag.row.style.transform = "";
      onDock(target, { from });
    } else {
      slideBack(drag.row);
    }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || dragRef.current) {
      return;
    }
    const row = getToolbarRow(event.currentTarget);
    if (!row) {
      return;
    }
    // the canvas (and the App's pointer handling) never sees the drag
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);

    const ownerWindow = event.currentTarget.ownerDocument.defaultView!;
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === KEYS.ESCAPE) {
        keyEvent.preventDefault();
        keyEvent.stopImmediatePropagation();
        end(false);
      }
    };
    // capture: before the App's own Escape handling
    ownerWindow.addEventListener("keydown", onKeyDown, true);

    const rowRect = row.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      target: null,
      row,
      thickness: Math.min(rowRect.width, rowRect.height),
      removeKeyListener: () =>
        ownerWindow.removeEventListener("keydown", onKeyDown, true),
    };
    // where the toolbar can dock, while the grip is held
    onPreview({
      target: null,
      dragging: false,
      thickness: dragRef.current.thickness,
    });
  };

  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    const started = !drag.dragging;
    if (started) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
        return;
      }
      drag.dragging = true;
      drag.row.classList.add("App-toolbar-container--dragging");
    }
    drag.row.style.transform = `translate(${dx}px, ${dy}px)`;

    const dockArea = getDockArea(drag.row, container);
    const target = dockArea
      ? getNearestToolbarDock(
          { x: event.clientX, y: event.clientY },
          dockArea.getBoundingClientRect(),
          drag.target,
        )
      : null;
    if (started || target !== drag.target) {
      drag.target = target;
      onPreview({ target, dragging: true, thickness: drag.thickness });
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    end(true);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const edge = KEY_TO_EDGE[event.key];
    if (edge) {
      // not a nudge or a flowchart shortcut on the canvas
      event.preventDefault();
      event.stopPropagation();
      if (edge !== position) {
        const row = getToolbarRow(event.currentTarget);
        onDock(edge, { from: row?.getBoundingClientRect(), focus: true });
      }
    } else if (event.key === KEYS.ESCAPE) {
      event.preventDefault();
      event.stopPropagation();
      onExit();
    }
  };

  return (
    <button
      type="button"
      className={clsx("App-toolbar__grip", {
        "App-toolbar__grip--vertical":
          position === "left" || position === "right",
      })}
      data-testid="toolbar-grip"
      aria-label={t("toolBar.moveToolbar")}
      title={`${t("toolBar.moveToolbar")} — ${t("toolBar.moveToolbarHint")}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => end(false)}
      onLostPointerCapture={() => end(false)}
      onKeyDown={onKeyDown}
      onDoubleClick={(event) => {
        if (position !== "top") {
          const row = getToolbarRow(event.currentTarget);
          onDock("top", { from: row?.getBoundingClientRect() });
        }
      }}
    >
      {GripIcon}
    </button>
  );
};
