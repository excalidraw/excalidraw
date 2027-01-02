import {
  DEFAULT_SIDEBAR,
  viewportCoordsToSceneCoords,
} from "@excalidraw/common";
import {
  isFrameLikeElement,
  isTextElement,
  newElementWith,
  newFrameElement,
  syncInvalidIndices,
} from "@excalidraw/element";

import type {
  ExcalidrawElement,
  ExcalidrawFrameElement,
  ExcalidrawFrameLikeElement,
  NonDeleted,
} from "@excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";

export const PRESENTATION_SIDEBAR_TAB = "presentation" as const;
export const DEFAULT_SLIDE_WIDTH = 960;
export const DEFAULT_SLIDE_HEIGHT = 540;
export const DEFAULT_SLIDE_GAP = 80;

export interface FramePresentationData {
  order?: number;
  notes?: string;
}

export const getFramePresentationData = (
  frame: ExcalidrawFrameLikeElement,
): FramePresentationData => {
  const raw = frame.customData?.presentation;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const order =
    typeof raw.order === "number" && Number.isFinite(raw.order)
      ? raw.order
      : undefined;
  const notes = typeof raw.notes === "string" ? raw.notes : undefined;

  return { order, notes };
};

/**
 * Clusters frames into top-to-bottom reading rows and sorts left-to-right
 * within each row so newly created frames follow an intuitive slide order.
 */
const sortUnorderedFrames = (
  frames: NonDeleted<ExcalidrawFrameLikeElement>[],
): NonDeleted<ExcalidrawFrameLikeElement>[] => {
  if (frames.length <= 1) {
    return [...frames];
  }

  const byY = [...frames].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: NonDeleted<ExcalidrawFrameLikeElement>[][] = [];
  let currentRow: NonDeleted<ExcalidrawFrameLikeElement>[] = [];
  let currentRowThreshold = 0;

  for (const frame of byY) {
    if (currentRow.length === 0) {
      currentRow.push(frame);
      currentRowThreshold = frame.y + frame.height * 0.5;
    } else if (frame.y < currentRowThreshold) {
      currentRow.push(frame);
      currentRowThreshold = Math.max(
        currentRowThreshold,
        frame.y + frame.height * 0.5,
      );
    } else {
      rows.push(currentRow);
      currentRow = [frame];
      currentRowThreshold = frame.y + frame.height * 0.5;
    }
  }
  if (currentRow.length > 0) {
    rows.push(currentRow);
  }

  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x || a.y - b.y));
};

export const getOrderedSlideFrames = (
  elements: readonly ExcalidrawElement[],
): NonDeleted<ExcalidrawFrameLikeElement>[] => {
  const frames = elements.filter(
    (el): el is NonDeleted<ExcalidrawFrameLikeElement> =>
      !el.isDeleted && isFrameLikeElement(el),
  );

  const ordered: {
    frame: NonDeleted<ExcalidrawFrameLikeElement>;
    order: number;
  }[] = [];
  const unordered: NonDeleted<ExcalidrawFrameLikeElement>[] = [];

  for (const frame of frames) {
    const { order } = getFramePresentationData(frame);
    if (order !== undefined) {
      ordered.push({ frame, order });
    } else {
      unordered.push(frame);
    }
  }

  ordered.sort(
    (a, b) =>
      a.order - b.order || a.frame.y - b.frame.y || a.frame.x - b.frame.x,
  );

  return [
    ...ordered.map((entry) => entry.frame),
    ...sortUnorderedFrames(unordered),
  ];
};

export const reorderSlideIds = (
  ids: readonly string[],
  fromIndex: number,
  toIndex: number,
): string[] => {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= ids.length ||
    toIndex >= ids.length
  ) {
    return [...ids];
  }

  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
};

const withPresentationPatch = (
  frame: ExcalidrawFrameLikeElement,
  patch: Partial<FramePresentationData>,
): ExcalidrawFrameLikeElement => {
  const existing = getFramePresentationData(frame);
  const nextPresentation: FramePresentationData = {
    ...existing,
    ...patch,
  };

  if (nextPresentation.order === undefined) {
    delete nextPresentation.order;
  }
  if (!nextPresentation.notes) {
    delete nextPresentation.notes;
  }

  const nextCustomData: Record<string, any> = {
    ...(frame.customData ?? {}),
  };

  if (Object.keys(nextPresentation).length > 0) {
    nextCustomData.presentation = nextPresentation;
  } else {
    delete nextCustomData.presentation;
  }

  return newElementWith(frame, {
    customData:
      Object.keys(nextCustomData).length > 0 ? nextCustomData : undefined,
  });
};

export const buildReorderedFrameElements = (
  elements: readonly ExcalidrawElement[],
  orderedFrameIds: readonly string[],
): ExcalidrawElement[] => {
  const orderById = new Map<string, number>();
  orderedFrameIds.forEach((id, index) => orderById.set(id, index));

  return elements.map((element) => {
    if (element.isDeleted || !isFrameLikeElement(element)) {
      return element;
    }
    const nextOrder = orderById.get(element.id);
    if (nextOrder === undefined) {
      return element;
    }
    const { order: currentOrder } = getFramePresentationData(element);
    if (currentOrder === nextOrder) {
      return element;
    }
    return withPresentationPatch(element, { order: nextOrder });
  });
};

export const buildUpdatedFrameNotesElements = (
  elements: readonly ExcalidrawElement[],
  frameId: string,
  notes: string,
): ExcalidrawElement[] => {
  return elements.map((element) => {
    if (
      element.isDeleted ||
      element.id !== frameId ||
      !isFrameLikeElement(element)
    ) {
      return element;
    }
    const normalizedNotes = notes.length > 0 ? notes : undefined;
    const { notes: currentNotes } = getFramePresentationData(element);
    if (currentNotes === normalizedNotes) {
      return element;
    }
    return withPresentationPatch(element, { notes: normalizedNotes });
  });
};

export const buildRenamedFrameElements = (
  elements: readonly ExcalidrawElement[],
  frameId: string,
  name: string,
): ExcalidrawElement[] => {
  const trimmedName = name.trim() || null;
  return elements.map((element) => {
    if (
      element.isDeleted ||
      element.id !== frameId ||
      !isFrameLikeElement(element)
    ) {
      return element;
    }
    if (element.name === trimmedName) {
      return element;
    }
    return newElementWith(element, { name: trimmedName });
  });
};

export const getSlideChildCounts = (
  elements: readonly ExcalidrawElement[],
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const element of elements) {
    if (
      element.isDeleted ||
      !element.frameId ||
      (isTextElement(element) && element.containerId)
    ) {
      continue;
    }
    counts.set(element.frameId, (counts.get(element.frameId) ?? 0) + 1);
  }
  return counts;
};

export const createSlideFrameElement = (
  elements: readonly ExcalidrawElement[],
  viewport: Pick<
    AppState,
    | "scrollX"
    | "scrollY"
    | "zoom"
    | "width"
    | "height"
    | "offsetLeft"
    | "offsetTop"
  >,
): NonDeleted<ExcalidrawFrameElement> => {
  const orderedFrames = getOrderedSlideFrames(elements);
  const lastFrame = orderedFrames[orderedFrames.length - 1];

  const width = lastFrame ? lastFrame.width : DEFAULT_SLIDE_WIDTH;
  const height = lastFrame ? lastFrame.height : DEFAULT_SLIDE_HEIGHT;

  let x: number;
  let y: number;

  if (lastFrame) {
    x = lastFrame.x + lastFrame.width + DEFAULT_SLIDE_GAP;
    y = lastFrame.y;
  } else {
    const center = viewportCoordsToSceneCoords(
      {
        clientX: viewport.offsetLeft + viewport.width / 2,
        clientY: viewport.offsetTop + viewport.height / 2,
      },
      viewport,
    );
    x = Math.round(center.x - width / 2);
    y = Math.round(center.y - height / 2);
  }

  return newFrameElement({
    x,
    y,
    width,
    height,
    name: `Slide ${orderedFrames.length + 1}`,
    customData: {
      presentation: {
        order: orderedFrames.length,
      },
    },
  });
};

export const appendSlideFrameToElements = (
  elements: readonly ExcalidrawElement[],
  newFrame: NonDeleted<ExcalidrawFrameElement>,
): ExcalidrawElement[] => {
  return syncInvalidIndices([...elements, newFrame]);
};

export const getPresentationRestoreSidebar = (
  previousSidebar: AppState["openSidebar"],
): AppState["openSidebar"] =>
  previousSidebar ?? {
    name: DEFAULT_SIDEBAR.name,
    tab: PRESENTATION_SIDEBAR_TAB,
  };
