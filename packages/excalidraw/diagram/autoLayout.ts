import { DEFAULT_ZOOM } from "@excalidraw/common";
import {
  bindBindingElement,
  deepCopyElement,
  getBoundTextElement,
  isArrowElement,
  isElbowArrow,
  isFlowchartNodeElement,
  Scene,
  updateBoundArrow,
} from "@excalidraw/element";
import { pointFrom, type LocalPoint } from "@excalidraw/math";

import type {
  ExcalidrawArrowElement,
  ExcalidrawFlowchartNodeElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";
import type { RenderEnvironment } from "@excalidraw/element/renderEnvironment";

import type { ElkExtendedEdge, ElkNode, ELK } from "elkjs/lib/elk-api";

export type AutoLayoutOptions = {
  direction: "horizontal" | "vertical";
  gap: 60 | 100 | 140;
};

type Node = NonDeleted<ExcalidrawFlowchartNodeElement>;
type Arrow = NonDeleted<ExcalidrawArrowElement>;

export type LayoutSelection = {
  sceneNonce: ReturnType<Scene["getSceneNonce"]>;
  selectedIds: readonly string[];
  elements: readonly NonDeletedExcalidrawElement[];
};

const canMove = (element: NonDeletedExcalidrawElement) =>
  !element.locked && !element.frameId && !element.groupIds.length;

const collectLayoutIds = (
  selected: readonly NonDeletedExcalidrawElement[],
  scene: Scene,
): Set<string> | null => {
  const nodes = selected.filter(isFlowchartNodeElement);
  if (
    nodes.length < 2 ||
    nodes.some(
      (node) =>
        !canMove(node) ||
        node.angle !== 0 ||
        ![node.x, node.y, node.width, node.height].every(Number.isFinite) ||
        node.width <= 0 ||
        node.height <= 0,
    )
  ) {
    return null;
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  const ids = new Set(nodeIds);
  const connectedIds = new Set<string>();
  const arrows: Arrow[] = [];
  const elementsMap = scene.getNonDeletedElementsMap();
  for (const element of elementsMap.values()) {
    if (!isArrowElement(element)) {
      continue;
    }
    const start = element.startBinding?.elementId;
    const end = element.endBinding?.elementId;
    if (!nodeIds.has(start ?? "") && !nodeIds.has(end ?? "")) {
      continue;
    }
    // A partial selection must not silently detach or reposition an edge
    // connected to a shape the user did not select.
    if (
      !start ||
      !end ||
      !nodeIds.has(start) ||
      !nodeIds.has(end) ||
      !canMove(element) ||
      element.angle !== 0 ||
      (isElbowArrow(element) && !!element.fixedSegments?.length)
    ) {
      return null;
    }
    ids.add(element.id);
    connectedIds.add(start);
    connectedIds.add(end);
    arrows.push(element);
  }

  for (const element of [...nodes, ...arrows]) {
    const label = getBoundTextElement(element, elementsMap);
    if (label) {
      if (!canMove(label)) {
        return null;
      }
      ids.add(label.id);
    }
  }
  if (
    connectedIds.size !== nodeIds.size ||
    selected.some((element) => !ids.has(element.id))
  ) {
    return null;
  }
  return ids;
};

export const canAutoLayout = (
  selected: readonly NonDeletedExcalidrawElement[],
  scene: Scene,
) => !!collectLayoutIds(selected, scene);

export const captureLayoutSelection = (
  selected: readonly NonDeletedExcalidrawElement[],
  scene: Scene,
): LayoutSelection | null => {
  const ids = collectLayoutIds(selected, scene);
  if (!ids) {
    return null;
  }
  return {
    sceneNonce: scene.getSceneNonce(),
    selectedIds: selected.map((element) => element.id).sort(),
    // Clone the scene's records, not merely the selected elements: arrows
    // and bound text may follow a selection even when not explicitly selected.
    elements: scene
      .getNonDeletedElements()
      .filter((element) => ids.has(element.id))
      .map(deepCopyElement),
  };
};

export const isLayoutSelectionCurrent = (
  selection: LayoutSelection,
  selected: readonly NonDeletedExcalidrawElement[],
  scene: Scene,
) => {
  if (
    selection.sceneNonce !== scene.getSceneNonce() ||
    selected.length !== selection.selectedIds.length
  ) {
    return false;
  }
  const current = selected.map((element) => element.id).sort();
  return current.every((id, i) => id === selection.selectedIds[i]);
};

let enginePromise: Promise<ELK> | undefined;
const getEngine = () => {
  // Do not load the large graph-layout dependency on initial editor load.
  enginePromise ??= import("elkjs/lib/elk.bundled.js")
    .then(({ default: Elk }) => new Elk())
    .catch((error) => {
      enginePromise = undefined;
      throw error;
    });
  return enginePromise;
};

const arrowDirection = (arrow: Arrow) => {
  const start = arrow.startBinding!.elementId;
  const end = arrow.endBinding!.elementId;
  const reversed = !!arrow.startArrowhead && !arrow.endArrowhead;
  return {
    source: reversed ? end : start,
    target: reversed ? start : end,
    reversed,
  };
};

const validatePlacement = (node: ElkNode) => {
  if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
    throw new Error("Invalid layout position");
  }
};

const edgePoints = (edge: ElkExtendedEdge) => {
  // A flat graph has a single section per edge. Reject incomplete or malformed
  // results as a transaction rather than leaving some elements half laid out.
  if (edge.sections?.length !== 1) {
    throw new Error("Invalid layout route");
  }
  const section = edge.sections[0];
  const points = [
    section.startPoint,
    ...(section.bendPoints ?? []),
    section.endPoint,
  ];
  if (points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
    throw new Error("Invalid layout route point");
  }
  return points;
};

export const prepareAutoLayout = async (
  selection: LayoutSelection,
  options: AutoLayoutOptions,
  renderEnvironment?: RenderEnvironment,
): Promise<readonly NonDeletedExcalidrawElement[]> => {
  // All layout and binding updates happen in an isolated Scene. Its records
  // are used for BOTH preview and eventual apply; cancellation has no effects.
  const scene = new Scene(selection.elements.map(deepCopyElement));
  try {
    const elements = scene.getNonDeletedElements();
    const nodes = elements.filter(isFlowchartNodeElement);
    const arrows = elements.filter(isArrowElement);
    const elementsMap = scene.getNonDeletedElementsMap();
    const graph: ElkNode = {
      id: "layout-root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": options.direction === "horizontal" ? "RIGHT" : "DOWN",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.spacing.nodeNode": String(options.gap),
        "elk.layered.spacing.nodeNodeBetweenLayers": String(options.gap),
        "elk.spacing.componentComponent": String(options.gap),
        "elk.spacing.edgeNode": "12",
        "elk.layered.spacing.edgeNodeBetweenLayers": "12",
        "elk.spacing.edgeEdge": "12",
        "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
        "elk.layered.cycleBreaking.strategy": "DEPTH_FIRST",
        "elk.randomSeed": "1",
      },
      children: nodes.map(({ id, width, height }) => ({ id, width, height })),
      edges: arrows.map((arrow) => {
        const { source, target } = arrowDirection(arrow);
        const label = getBoundTextElement(arrow, elementsMap);
        return {
          id: arrow.id,
          sources: [source],
          targets: [target],
          ...(label
            ? {
                labels: [
                  {
                    id: label.id,
                    text: label.text,
                    width: label.width,
                    height: label.height,
                  },
                ],
              }
            : {}),
        };
      }),
    };

    const elk = await getEngine();
    const result = await elk.layout(graph);
    if (
      result.children?.length !== nodes.length ||
      result.edges?.length !== arrows.length
    ) {
      throw new Error("Incomplete diagram layout");
    }
    const positioned = new Map(
      result.children.map((child) => [child.id, child]),
    );
    const routes = new Map(result.edges.map((edge) => [edge.id, edge]));
    // Anchor the top-left corner of the selected diagram (not ELK's padding).
    // Keep this translation constant for every node and edge.
    for (const child of result.children) {
      validatePlacement(child);
    }
    const origin = {
      x:
        nodes.reduce((min, n) => Math.min(min, n.x), Infinity) -
        result.children.reduce((min, n) => Math.min(min, n.x!), Infinity),
      y:
        nodes.reduce((min, n) => Math.min(min, n.y), Infinity) -
        result.children.reduce((min, n) => Math.min(min, n.y!), Infinity),
    };

    for (const node of nodes) {
      const placement = positioned.get(node.id);
      if (!placement) {
        throw new Error("Missing node placement");
      }
      const x = origin.x + placement.x!;
      const y = origin.y + placement.y!;
      const dx = x - node.x;
      const dy = y - node.y;
      const label = getBoundTextElement(node, elementsMap);
      if (dx || dy) {
        scene.mutateElement(node, { x, y });
        if (label) {
          scene.mutateElement(label, { x: label.x + dx, y: label.y + dy });
        }
      }
    }

    const nodesById = new Map<string, Node>(
      nodes.map((node) => [node.id, node]),
    );
    for (const arrow of arrows) {
      const route = routes.get(arrow.id);
      if (!route) {
        throw new Error("Missing arrow route");
      }
      const { reversed } = arrowDirection(arrow);
      const points = edgePoints(route);
      const ordered = reversed ? points.reverse() : points;
      const start = nodesById.get(arrow.startBinding!.elementId)!;
      const end = nodesById.get(arrow.endBinding!.elementId)!;
      const startMode = arrow.startBinding!.mode;
      const endMode = arrow.endBinding!.mode;
      const x = ordered[0].x + origin.x;
      const y = ordered[0].y + origin.y;

      if (!isElbowArrow(arrow)) {
        scene.mutateElement(arrow, {
          x,
          y,
          points: ordered.map((point) =>
            pointFrom<LocalPoint>(
              point.x + origin.x - x,
              point.y + origin.y - y,
            ),
          ),
        });
        // ELK works with rectangular node bounds. Keep the original binding
        // identity, but ask the editor to adapt orbit ports to the actual
        // rectangle, ellipse or diamond outline. Preserve inside anchor ratios.
        if (startMode !== "inside") {
          bindBindingElement(
            arrow,
            start,
            startMode,
            "start",
            scene,
            DEFAULT_ZOOM,
          );
        }
        if (endMode !== "inside") {
          bindBindingElement(arrow, end, endMode, "end", scene, DEFAULT_ZOOM);
        }
      }
      // Elbows continue to use Excalidraw's own elbow geometry and fixed-point
      // binding logic. Ordinary arrows retain ELK waypoints and native styles.
      updateBoundArrow(arrow, scene, elementsMap, renderEnvironment, false);
      if (
        arrow.startBinding?.elementId !== start.id ||
        arrow.endBinding?.elementId !== end.id ||
        arrow.points.some(
          ([px, py]) => !Number.isFinite(px) || !Number.isFinite(py),
        )
      ) {
        throw new Error("Layout failed to preserve arrow binding");
      }
    }
    return [...scene.getNonDeletedElements()];
  } finally {
    scene.destroy();
  }
};

// Preview calculations use temporary element versions and floating-point
// binding geometry. Ignore only that collaboration bookkeeping and numerical
// noise when deciding whether a layout actually changed anything.
const layoutContent = (element: NonDeletedExcalidrawElement) => {
  const { version, versionNonce, updated, ...content } = element;
  return JSON.stringify(content, (_key, value) =>
    typeof value === "number" ? Math.round(value * 1e6) / 1e6 : value,
  );
};

export const applyPreparedLayout = (
  selection: LayoutSelection,
  prepared: readonly NonDeletedExcalidrawElement[],
  selected: readonly NonDeletedExcalidrawElement[],
  scene: Scene,
) => {
  if (!isLayoutSelectionCurrent(selection, selected, scene)) {
    return null;
  }
  const replacements = new Map(
    prepared.map((element) => [element.id, element]),
  );
  // Preserve the full original scene order, all unrelated elements and
  // tombstones; never replace the scene with the subset used in the preview.
  let changed = false;
  const elements = scene.getElementsIncludingDeleted().map((element) => {
    const replacement = replacements.get(element.id);
    if (
      !replacement ||
      element.isDeleted ||
      layoutContent(replacement) ===
        layoutContent(element as NonDeletedExcalidrawElement)
    ) {
      return element;
    }
    changed = true;
    return replacement;
  });
  return { elements, changed };
};
