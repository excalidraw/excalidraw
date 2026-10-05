import {
  Scene,
  convertToExcalidrawElements,
  getContainerElement,
  isBoundToContainer,
  normalizeElbowArrows,
  redrawTextBoundingBox,
} from "@excalidraw/element";

import type {
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { restoreElements } from "../../data/restore";

import type { TTASkeleton } from "./types";

/** customData key: the assistant message (generation) that produced it */
export const TTA_GENERATION_KEY = "ttaGeneration";
/** customData key: a copy of a generation's result inserted from the chat */
export const TTA_COPY_KEY = "ttaCopyOf";

const getLabel = (skeleton: TTASkeleton) =>
  // the label's id isn't in the skeleton type, but the converter honors it
  ("label" in skeleton ? skeleton.label : undefined) as
    | { id?: string }
    | undefined;

/**
 * Bound labels get deterministic ids (`<container id>-label`) unless the
 * server sent one. Otherwise every conversion mints fresh text ids, and a
 * follow-up that updates a container in place would leave the previous
 * label lingering next to the new one.
 */
const withStableLabelIds = (skeletons: readonly TTASkeleton[]) =>
  skeletons.map((skeleton, index) => {
    const id = skeleton.id ?? `tta-${index}`;
    const label = getLabel(skeleton);
    return {
      ...skeleton,
      id,
      ...(label && !label.id ? { label: { ...label, id: `${id}-label` } } : {}),
    } as TTASkeleton;
  });

/**
 * For copies: the converter re-ids elements with `regenerateIds` but keeps
 * explicit label ids, so a copy's labels would collide with the original's.
 */
const withoutLabelIds = (skeletons: readonly TTASkeleton[]) =>
  skeletons.map((skeleton) => {
    const label = getLabel(skeleton);
    if (!label?.id) {
      return skeleton;
    }
    const { id: _id, ...rest } = label;
    return { ...skeleton, label: rest } as TTASkeleton;
  });

/**
 * Makes the container-declared text binding authoritative and fits bound
 * text to its container (`restoreElements` repairs only the other
 * direction). Mutates via the given scene.
 */
const fixBoundTextElements = (
  elements: readonly NonDeletedExcalidrawElement[],
  scene: Scene,
) => {
  const elementsMap = scene.getNonDeletedElementsMap();
  for (const element of elements) {
    const boundTextId = element.boundElements?.find(
      (bound) => bound.type === "text",
    )?.id;
    const text = boundTextId && elementsMap.get(boundTextId);
    if (text && text.type === "text" && text.containerId !== element.id) {
      scene.mutateElement(text, { containerId: element.id });
    }
  }
  for (const element of elements) {
    if (isBoundToContainer(element)) {
      const container = getContainerElement(element, elementsMap);
      if (container) {
        redrawTextBoundingBox(element, container, scene);
      }
    }
  }
};

/** skeletons → scene elements in model coordinates (not positioned) */
export const skeletonsToElements = (
  skeletons: readonly TTASkeleton[],
  opts: { regenerateIds?: boolean; customData?: Record<string, unknown> } = {},
): NonDeletedExcalidrawElement[] => {
  if (!skeletons.length) {
    return [];
  }
  const converted = convertToExcalidrawElements(
    // the converter mutates its input; skeletons are stored on messages
    JSON.parse(
      JSON.stringify(
        opts.regenerateIds
          ? withoutLabelIds(skeletons)
          : withStableLabelIds(skeletons),
      ),
    ),
    { regenerateIds: opts.regenerateIds ?? false },
  );
  const elements = normalizeElbowArrows(
    restoreElements(converted, null, {
      repairBindings: true,
    }) as NonDeletedExcalidrawElement[],
  );
  const scene = new Scene(elements, { skipValidation: true });
  fixBoundTextElements(elements, scene);
  const fixed = scene.getNonDeletedElements() as NonDeletedExcalidrawElement[];
  return opts.customData
    ? fixed.map((element) => ({
        ...element,
        customData: { ...element.customData, ...opts.customData },
      }))
    : [...fixed];
};

export const isTopLevelElement = (element: ExcalidrawElement) =>
  !(element.type === "text" && element.containerId);
