import { isArrowElement, isBoundToContainer } from "@excalidraw/element";

import type { ElementsMap, ExcalidrawElement } from "@excalidraw/element/types";

import type { TTACanvasElement } from "./types";

/** the server's request limits (E+ `AISchemas.ttaGenerate`) */
const MAX_ELEMENTS = 2_000;
const MAX_TEXT = 2_000;

/**
 * A drawing as it is on the canvas, compact — sent with `base` so the server
 * can rebuild context when its own copy is gone (tta_bible.md §7.1). Labels
 * are folded into their containers.
 */
export const toCanvasContext = (
  elements: readonly ExcalidrawElement[],
  elementsMap: ElementsMap,
) => {
  const canvas: TTACanvasElement[] = [];
  for (const element of elements) {
    if (canvas.length === MAX_ELEMENTS) {
      break;
    }
    if (element.isDeleted || isBoundToContainer(element)) {
      continue;
    }
    const labelId = element.boundElements?.find(
      (bound) => bound.type === "text",
    )?.id;
    const label = labelId ? elementsMap.get(labelId) : undefined;
    const text =
      element.type === "text"
        ? element.text
        : label?.type === "text" && !label.isDeleted
        ? label.text
        : undefined;
    canvas.push({
      id: element.id,
      type: element.type,
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
      ...(text ? { text: text.slice(0, MAX_TEXT) } : {}),
      strokeColor: element.strokeColor,
      backgroundColor: element.backgroundColor,
      ...(isArrowElement(element) && element.startBinding
        ? { start: element.startBinding.elementId }
        : {}),
      ...(isArrowElement(element) && element.endBinding
        ? { end: element.endBinding.elementId }
        : {}),
    });
  }
  return { elements: canvas };
};
