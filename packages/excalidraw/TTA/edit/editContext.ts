import type {
  ElementsMap,
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { buildView } from "./view";

import type { TTAEditContext } from "../core/types";

const textOf = (element: ExcalidrawElement) =>
  element.type === "text"
    ? element.originalText ?? element.text
    : element.type === "frame"
    ? element.name ?? ""
    : "";

/**
 * What a follow-up request says about the drawing it is asked on: the
 * drawing as the edit model reads it, and the short description the router
 * goes by (counts, labels, the selection). `names` maps the names of the view
 * to element ids: the patch that comes back refers to elements by them.
 */
export const buildEditContext = (
  members: readonly ExcalidrawElement[],
  selectedIds: Readonly<Record<string, unknown>>,
): { edit: TTAEditContext; names: Map<string, string> } => {
  const elements = members.filter(
    (element): element is NonDeletedExcalidrawElement => !element.isDeleted,
  );
  const byId: ElementsMap = new Map(
    elements.map((element) => [element.id, element]),
  );
  const isLabel = (element: ExcalidrawElement) =>
    element.type === "text" && Boolean(element.containerId);
  const selected = new Set(
    elements
      .filter((element) => selectedIds[element.id])
      .map((element) => element.id),
  );
  // a drawing is left selected when it is done: all of it selected says
  // nothing about what "this" is
  if (
    elements.every((element) => isLabel(element) || selected.has(element.id))
  ) {
    selected.clear();
  }
  const view = buildView(elements, { selected });
  const count = (...types: string[]) =>
    elements.filter((element) => types.includes(element.type)).length;
  const labelOf = (element: ExcalidrawElement) => {
    const id = element.boundElements?.find(
      (bound) => bound.type === "text",
    )?.id;
    const label = id ? byId.get(id) : undefined;
    return textOf(element) || (label ? textOf(label) : "") || element.type;
  };
  return {
    edit: {
      view: view.exml,
      counts: {
        shapes: count("rectangle", "ellipse", "diamond"),
        arrows: count("arrow"),
        texts: elements.filter(
          (element) => element.type === "text" && !element.containerId,
        ).length,
        frames: count("frame"),
        others: count("line", "freedraw", "image"),
      },
      labels: elements.map(textOf).filter(Boolean),
      ...(selected.size
        ? {
            selected: elements
              .filter(
                (element) =>
                  selected.has(element.id) &&
                  // a label is selected with its shape
                  !isLabel(element),
              )
              .map(labelOf),
          }
        : {}),
    },
    names: view.ids,
  };
};
