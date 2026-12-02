import { FONT_FAMILY, TTA_DRAFT_KEY, getLineHeight } from "@excalidraw/common";
import {
  Scene,
  convertToExcalidrawElements,
  getCommonBounds,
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

/** a draft not repainted for this long is an orphan (its generator died)
 * and counts as committed (tta_bible.md D23) */
export const TTA_DRAFT_TTL_MS = 10 * 60_000;

/**
 * An uncommitted TTA preview version: hosts that must never persist previews
 * skip (or substitute) these. Expiry uses `paintedAt`, which only draft
 * paints refresh — edits keep `customData` as is — so it's irreversible.
 */
export const isTTADraftElement = (
  element: ExcalidrawElement,
  now = Date.now(),
) => {
  const draft = element.customData?.[TTA_DRAFT_KEY] as
    | { paintedAt?: unknown }
    | undefined;
  return (
    typeof draft?.paintedAt === "number" &&
    now - draft.paintedAt < TTA_DRAFT_TTL_MS
  );
};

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
 * The canvas ids a result's elements get (by the same rule as the
 * conversion). Over all of a chat's results, superseded attempts included,
 * they define which canvas elements belong to the chat's drawing —
 * duplicates and pastes get new ids, so they don't (tta_bible.md D17).
 */
export const resultElementIds = (skeletons: readonly TTASkeleton[]) =>
  withStableLabelIds(skeletons).flatMap((skeleton) => {
    const labelId = getLabel(skeleton)?.id;
    return labelId ? [skeleton.id!, labelId] : [skeleton.id!];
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

/**
 * A frame lists its children by id, and the converter fails on one that isn't
 * among the skeletons. While a drawing streams, a child can be missing (not
 * written yet, or held back by the server): the frame stands on its own
 * coordinates and takes the child in when it arrives.
 */
const withPresentFrameChildren = (skeletons: readonly TTASkeleton[]) => {
  const ids = new Set(skeletons.map((skeleton) => skeleton.id));
  return skeletons.map((skeleton) => {
    const children = (skeleton as { children?: unknown }).children;
    return Array.isArray(children) &&
      children.some((id) => !ids.has(id as string))
      ? ({
          ...skeleton,
          children: children.filter((id) => ids.has(id as string)),
        } as TTASkeleton)
      : skeleton;
  });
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
          ? withoutLabelIds(withPresentFrameChildren(skeletons))
          : withStableLabelIds(withPresentFrameChildren(skeletons)),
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

const MODEL_LABEL_FONT_SIZE = 12;
const MODEL_LABEL_GAP = 8;

/**
 * Dev builds: appends a small monospace label with the model's name just
 * above the drawing's top-left. In model coordinates, so it's placed (and
 * replaced by follow-ups, via the stable `id`) together with the drawing.
 */
export const withModelLabel = (
  skeletons: readonly TTASkeleton[],
  model: string,
  id: string,
): TTASkeleton[] => {
  const elements = skeletonsToElements(skeletons);
  if (!elements.length) {
    return [...skeletons];
  }
  const [minX, minY] = getCommonBounds(elements);
  const fontFamily = FONT_FAMILY["Comic Shanns"];
  return [
    ...skeletons,
    {
      type: "text",
      id,
      x: minX,
      y:
        minY -
        MODEL_LABEL_GAP -
        MODEL_LABEL_FONT_SIZE * getLineHeight(fontFamily),
      text: model,
      fontSize: MODEL_LABEL_FONT_SIZE,
      fontFamily,
      strokeColor: "#868e96",
    },
  ];
};
