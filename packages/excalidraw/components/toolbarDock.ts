import type { ToolbarPosition } from "../types";

/** each edge's snap zone reaches this share of the editor inward… */
export const DOCK_ZONE_RATIO = 0.15;
/** …kept within these bounds */
export const DOCK_ZONE_MIN_PX = 80;
export const DOCK_ZONE_MAX_PX = 200;
/** how far past its zone the highlighted edge holds on, against flicker */
export const DOCK_ZONE_HOLD_PX = 16;
/** the dock preview's length along its edge, at most (about a toolbar's) */
export const DOCK_PREVIEW_MAX_LENGTH_PX = 550;

type Rect = { left: number; top: number; width: number; height: number };

const clampZone = (size: number) =>
  Math.min(
    DOCK_ZONE_MAX_PX,
    Math.max(DOCK_ZONE_MIN_PX, size * DOCK_ZONE_RATIO),
  );

/**
 * The edge a toolbar dragged to `point` would dock to, or null when the
 * point is outside every edge's snap zone (the toolbar slides back).
 *
 * Each edge's zone is a band reaching inward from it: 15% of the editor's
 * size on that axis, kept between 80px and 200px. Where two zones overlap
 * (corners), the nearer edge wins. The `current` edge (the one highlighted
 * so far) holds on for 16px more, both past its zone's border and against
 * a nearer edge, so the highlight doesn't flicker along either line.
 *
 * Edges are physical: "left" is the editor's left in RTL too.
 */
export const getNearestToolbarDock = (
  point: { x: number; y: number },
  rect: Rect,
  current: ToolbarPosition | null = null,
): ToolbarPosition | null => {
  const zoneY = clampZone(rect.height);
  const zoneX = clampZone(rect.width);
  const edges: { edge: ToolbarPosition; distance: number; zone: number }[] = [
    { edge: "top", distance: point.y - rect.top, zone: zoneY },
    { edge: "bottom", distance: rect.top + rect.height - point.y, zone: zoneY },
    { edge: "left", distance: point.x - rect.left, zone: zoneX },
    { edge: "right", distance: rect.left + rect.width - point.x, zone: zoneX },
  ];

  let nearest: ToolbarPosition | null = null;
  let nearestDistance = Infinity;
  for (const { edge, distance, zone } of edges) {
    const hold = edge === current ? DOCK_ZONE_HOLD_PX : 0;
    if (distance > zone + hold) {
      continue;
    }
    if (distance - hold < nearestDistance) {
      nearest = edge;
      nearestDistance = distance - hold;
    }
  }
  return nearest;
};

/**
 * Where a toolbar `length` long goes along an edge whose free space runs
 * from `free.start` to `free.end`: centered on `center` (the editor's
 * center), moved aside to stay within the free space, and cut to it when
 * the space is shorter.
 */
export const fitAlongEdge = (
  free: { start: number; end: number },
  center: number,
  length: number,
) => {
  const fitted = Math.max(0, Math.min(length, free.end - free.start));
  const start = Math.min(
    Math.max(center - fitted / 2, free.start),
    free.end - fitted,
  );
  return { start, length: fitted };
};

const rectsOf = (root: HTMLElement, selector: string) =>
  Array.from(root.querySelectorAll(selector), (element) =>
    element.getBoundingClientRect(),
  ).filter((rect) => rect.width > 0 && rect.height > 0);

/**
 * Where a toolbar docked to `edge` would be, relative to `.exc-regions`:
 * along that edge, between the UI already there.
 *
 * - top: between the top-left and top-right UI;
 * - bottom: between the bottom-left controls and the footer content + help;
 * - left/right: in that side's column, between its top region and the
 *   footer band (and minimap).
 *
 * Measured rather than laid out in the target region, which isn't laid out
 * for a toolbar until it docks there.
 *
 * It's `DOCK_PREVIEW_MAX_LENGTH_PX` long, or shorter when the free space
 * is, and as thick as the toolbar.
 */
export const measureDockPreview = (
  regions: HTMLElement,
  edge: ToolbarPosition,
  thickness: number,
) => {
  const box = regions.getBoundingClientRect();
  const columns = regions.querySelector<HTMLElement>(".exc-region-columns");
  if (!columns) {
    return null;
  }
  const view = regions.ownerDocument.defaultView!;
  // the toolbar's clearance from the UI beside it
  const gap = parseFloat(view.getComputedStyle(columns).columnGap) || 0;

  if (edge === "top" || edge === "bottom") {
    const row =
      edge === "top"
        ? columns
        : regions.querySelector<HTMLElement>(".exc-region-bottom");
    if (!row) {
      return null;
    }
    const rowRect = row.getBoundingClientRect();
    const center = rowRect.left + rowRect.width / 2;
    let start = rowRect.left;
    let end = rowRect.right;
    for (const rect of rectsOf(
      regions,
      edge === "top"
        ? ".exc-region-top-left-content > *, .exc-region-top-right-content > *"
        : ".exc-region-bottom-left .exc-region-item, .exc-region-bottom-right .exc-region-item, .footer-center > *",
    )) {
      if (rect.left + rect.width / 2 < center) {
        start = Math.max(start, rect.right + gap);
      } else {
        end = Math.min(end, rect.left - gap);
      }
    }
    const fit = fitAlongEdge(
      { start, end },
      center,
      DOCK_PREVIEW_MAX_LENGTH_PX,
    );
    return {
      left: fit.start - box.left,
      top:
        (edge === "top" ? rowRect.top : rowRect.bottom - thickness) - box.top,
      width: fit.length,
      height: thickness,
    };
  }

  // the column physically on that side (they're mirrored in RTL)
  const sideColumns = Array.from(
    columns.querySelectorAll<HTMLElement>(
      ":scope > .exc-region-column-left, :scope > .exc-region-column-right",
    ),
  ).sort(
    (a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left,
  );
  const column = edge === "left" ? sideColumns[0] : sideColumns.at(-1);
  const topRegion = column?.firstElementChild;
  const centerRegion = topRegion?.nextElementSibling;
  if (!column || !topRegion || !centerRegion) {
    return null;
  }
  const columnRect = column.getBoundingClientRect();
  const start =
    topRegion.getBoundingClientRect().bottom +
    (parseFloat(view.getComputedStyle(column).rowGap) || 0);
  const end =
    columnRect.bottom -
    (parseFloat(view.getComputedStyle(centerRegion).marginBottom) || 0);
  const fit = fitAlongEdge(
    { start, end },
    (start + end) / 2,
    DOCK_PREVIEW_MAX_LENGTH_PX,
  );
  return {
    left:
      (edge === "left" ? columnRect.left : columnRect.right - thickness) -
      box.left,
    top: fit.start - box.top,
    width: thickness,
    height: fit.length,
  };
};
