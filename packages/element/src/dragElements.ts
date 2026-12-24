import {
  type Bounds,
  TEXT_AUTOWRAP_THRESHOLD,
  getGridPoint,
  getFontString,
  DRAGGING_THRESHOLD,
} from "@excalidraw/common";

import type { NormalizedZoomValue, NullableGridSize } from "@excalidraw/common";

import {
  getFrameArrowIdsToReattach,
  isBoundToElementNotIn,
  getSimultaneouslyUpdatedElementIds,
  moveFrameArrows,
  unbindBindingElement,
  updateBoundElements,
} from "./binding";
import { getCommonBounds } from "./bounds";
import { getPerfectElementSize } from "./sizeHelpers";
import { getBoundTextElement } from "./boundText";
import { getMinTextElementWidth } from "./textMeasurements";
import {
  isArrowElement,
  isBindableElement,
  isElbowArrow,
  isFrameLikeElement,
  isImageElement,
  isTextElement,
} from "./typeChecks";

import type { NonDeletedExcalidrawElement } from "./types";

import type { RenderEnvironment } from "./renderEnvironment";
import type { Scene } from "./Scene";

import type { ExcalidrawElement, ExcalidrawTextElement } from "./types";
import type { ElementsState } from "./types";
import type { OriginalElementsMap } from "./types";

export const dragSelectedElements = (
  ...args: Parameters<typeof _dragSelectedElements>
) => {
  if (!dragTogether(...args)) {
    args[3].batchUpdates(() => _dragSelectedElements(...args));
  }
};

/** A drag whose elements all only change their place, by the same offset. */
type JointDrag = {
  selectedElements: readonly NonDeletedExcalidrawElement[];
  originalElements: OriginalElementsMap;
  /** the scene's after the last step */
  nonce: number | undefined;
  elements: readonly ExcalidrawElement[];
  ids: ReadonlySet<ExcalidrawElement["id"]>;
  /** x and y of each when the drag started */
  places: Float64Array;
  versions: Float64Array;
  steps: number;
  bounds: Bounds;
  from: { x: number; y: number };
  offset: { x: number; y: number };
};

const jointDrags = new WeakMap<Scene, JointDrag>();

/**
 * Whether the drag changes nothing but the places of these elements. Not so if
 * an arrow has to be unbound, or one that stays is bound to one of them.
 */
const getJointDrag = (
  originalElements: OriginalElementsMap,
  selectedElements: readonly NonDeletedExcalidrawElement[],
  scene: Scene,
): JointDrag | null => {
  const elementsMap = scene.getNonDeletedElementsMap();
  const moving = new Set<ExcalidrawElement>(selectedElements);
  const frameIds = new Set<string>();
  for (const element of selectedElements) {
    if (isFrameLikeElement(element)) {
      frameIds.add(element.id);
    }
  }
  if (frameIds.size) {
    for (const element of scene.getNonDeletedElements()) {
      if (element.frameId !== null && frameIds.has(element.frameId)) {
        moving.add(element);
      }
    }
  }
  const ids = new Set<string>();
  // the elements a drag was started with, which its bounds are of
  const dragged: ExcalidrawElement[] = [];
  for (const element of moving) {
    ids.add(element.id);
    dragged.push(element);
  }
  for (const element of dragged) {
    const label = getBoundTextElement(element, elementsMap);
    if (label) {
      ids.add(label.id);
      if (!isArrowElement(element)) {
        moving.add(label);
      }
    }
    if (isArrowElement(element)) {
      if (isBoundToElementNotIn(element, ids)) {
        return null;
      }
    } else if (isBindableElement(element)) {
      for (const { id, type } of element.boundElements ?? []) {
        const arrow = type === "arrow" ? elementsMap.get(id) : null;
        if (
          isArrowElement(arrow) &&
          !moving.has(arrow) &&
          (arrow.startBinding?.elementId === element.id ||
            arrow.endBinding?.elementId === element.id)
        ) {
          return null;
        }
      }
    }
  }

  const elements = Array.from(moving);
  if (!elements.length) {
    return null;
  }
  const places = new Float64Array(2 * elements.length);
  const versions = new Float64Array(elements.length);
  const first = originalElements.get(elements[0].id);
  if (!first) {
    return null;
  }
  const from = { x: elements[0].x - first.x, y: elements[0].y - first.y };
  for (let i = 0; i < elements.length; i++) {
    const element = elements[i];
    const original = originalElements.get(element.id);
    if (
      !original ||
      Math.abs(element.x - original.x - from.x) > 1e-6 ||
      Math.abs(element.y - original.y - from.y) > 1e-6
    ) {
      return null;
    }
    places[2 * i] = original.x;
    places[2 * i + 1] = original.y;
    versions[i] = element.version;
  }
  return {
    selectedElements,
    originalElements,
    nonce: scene.getSceneNonce(),
    elements,
    ids,
    places,
    versions,
    steps: 0,
    bounds: getCommonBounds(
      dragged.map((element) => originalElements.get(element.id)!),
      originalElements,
    ),
    from,
    offset: from,
  };
};

/** Drags the elements if that only changes their places. False: it did nothing. */
const dragTogether = (
  ...[
    pointerDownState,
    selectedElements,
    offset,
    scene,
    snapOffset,
    gridSize,
  ]: Parameters<typeof _dragSelectedElements>
): boolean => {
  if (selectedElements.length === 1 && isArrowElement(selectedElements[0])) {
    // has rules of its own
    return false;
  }
  let drag = jointDrags.get(scene) ?? null;
  if (
    drag?.selectedElements !== selectedElements ||
    drag.originalElements !== pointerDownState.originalElements ||
    drag.nonce !== scene.getSceneNonce() ||
    // changed by something that didn't tell the scene
    drag.elements.some(
      (element, index) =>
        element.version !== drag!.versions[index] + drag!.steps,
    )
  ) {
    drag = getJointDrag(
      pointerDownState.originalElements,
      selectedElements,
      scene,
    );
    if (!drag) {
      jointDrags.delete(scene);
      return false;
    }
    jointDrags.set(scene, drag);
  }
  const next = calculateOffset(drag.bounds, offset, snapOffset, gridSize);
  if (next.x !== drag.offset.x || next.y !== drag.offset.y) {
    drag.offset = next;
    drag.steps++;
    scene.moveTogether(drag.elements, drag.ids, drag.places, next, drag.from);
    drag.nonce = scene.getSceneNonce();
  }
  return true;
};

const _dragSelectedElements = (
  pointerDownState: { originalElements: OriginalElementsMap },
  _selectedElements: NonDeletedExcalidrawElement[],
  offset: { x: number; y: number },
  scene: Scene,
  snapOffset: {
    x: number;
    y: number;
  },
  gridSize: NullableGridSize,
  /** measures the labels of the bound arrows the drag moves */
  renderEnvironment?: RenderEnvironment,
) => {
  if (
    _selectedElements.length === 1 &&
    isElbowArrow(_selectedElements[0]) &&
    (_selectedElements[0].startBinding || _selectedElements[0].endBinding)
  ) {
    return;
  }

  const selectedElements = _selectedElements.filter((element) => {
    if (isElbowArrow(element) && element.startBinding && element.endBinding) {
      const startElement = _selectedElements.find(
        (el) => el.id === element.startBinding?.elementId,
      );
      const endElement = _selectedElements.find(
        (el) => el.id === element.endBinding?.elementId,
      );

      return startElement && endElement;
    }

    return true;
  });

  // we do not want a frame and its elements to be selected at the same time
  // but when it happens (due to some bug), we want to avoid updating element
  // in the frame twice, hence the use of set
  const elementsToUpdate = new Set<NonDeletedExcalidrawElement>(
    selectedElements,
  );
  const frames = selectedElements
    .filter((e) => isFrameLikeElement(e))
    .map((f) => f.id);

  if (frames.length > 0) {
    for (const element of scene.getNonDeletedElements()) {
      if (element.frameId !== null && frames.includes(element.frameId)) {
        elementsToUpdate.add(element);
      }
    }
  }

  const origElements: ExcalidrawElement[] = [];

  for (const element of elementsToUpdate) {
    const origElement = pointerDownState.originalElements.get(element.id);
    // if original element is not set (e.g. when you duplicate during a drag
    // operation), exit to avoid undefined behavior
    if (!origElement) {
      return;
    }
    origElements.push(origElement);
  }

  const adjustedOffset = calculateOffset(
    getOriginalBounds(origElements, pointerDownState.originalElements),
    offset,
    snapOffset,
    gridSize,
  );

  // one array for the whole update, so that every element's bound-arrow
  // update and the unbinding checks share its cached id set
  const elementsToUpdateArray = Array.from(elementsToUpdate);
  const elementsToUpdateIds = getSimultaneouslyUpdatedElementIds(
    elementsToUpdateArray,
  );
  const frameArrowIds = getFrameArrowIdsToReattach(elementsToUpdateArray);

  elementsToUpdate.forEach((element) => {
    if (frameArrowIds.has(element.id)) {
      // moved with their frame once the rest has (below)
      return;
    }
    if (!isArrowElement(element)) {
      updateElementCoords(pointerDownState, element, scene, adjustedOffset);

      // skip arrow labels since we calculate its position during render
      const textElement = getBoundTextElement(
        element,
        scene.getNonDeletedElementsMap(),
      );
      if (textElement) {
        updateElementCoords(
          pointerDownState,
          textElement,
          scene,
          adjustedOffset,
        );
      }
      updateBoundElements(element, scene, {
        simultaneouslyUpdated: elementsToUpdateArray,
        renderEnvironment,
      });
    } else if (
      // NOTE: Add a little initial drag to the arrow dragging when the arrow
      // is the single element being dragged to avoid accidentally unbinding
      // the arrow when the user just wants to select it.
      elementsToUpdate.size > 1 ||
      Math.max(Math.abs(adjustedOffset.x), Math.abs(adjustedOffset.y)) >
        DRAGGING_THRESHOLD ||
      (!element.startBinding && !element.endBinding)
    ) {
      updateElementCoords(pointerDownState, element, scene, adjustedOffset);

      const shouldUnbindStart = element.startBinding
        ? !elementsToUpdateIds.has(element.startBinding.elementId)
        : true;
      const shouldUnbindEnd = element.endBinding
        ? !elementsToUpdateIds.has(element.endBinding.elementId)
        : true;
      if (shouldUnbindStart || shouldUnbindEnd) {
        // NOTE: Moving the bound arrow should unbind it, otherwise we would
        // have weird situations, like 0 lenght arrow when the user moves
        // the arrow outside a filled shape suddenly forcing the arrow start
        // and end point to jump "outside" the shape.
        if (shouldUnbindStart) {
          unbindBindingElement(element, "start", scene);
        }
        if (shouldUnbindEnd) {
          unbindBindingElement(element, "end", scene);
        }
      }
    }
  });

  moveFrameArrows(frameArrowIds, adjustedOffset, scene, {
    originalElements: pointerDownState.originalElements,
    renderEnvironment,
  });
};

let originalBounds: {
  elements: readonly ExcalidrawElement[];
  bounds: Bounds;
} | null = null;

/** Common bounds of where a drag started, the same for as long as it lasts. */
const getOriginalBounds = (
  elements: readonly ExcalidrawElement[],
  elementsMap: OriginalElementsMap,
) => {
  // the originals are snapshots: the same objects have the same bounds
  if (
    originalBounds?.elements.length !== elements.length ||
    !elements.every(
      (element, index) => element === originalBounds!.elements[index],
    )
  ) {
    originalBounds = {
      elements,
      bounds: getCommonBounds(elements, elementsMap),
    };
  }
  return originalBounds!.bounds;
};

const calculateOffset = (
  commonBounds: Bounds,
  dragOffset: { x: number; y: number },
  snapOffset: { x: number; y: number },
  gridSize: NullableGridSize,
): { x: number; y: number } => {
  const [x, y] = commonBounds;
  let nextX = x + dragOffset.x + snapOffset.x;
  let nextY = y + dragOffset.y + snapOffset.y;

  if (snapOffset.x === 0 || snapOffset.y === 0) {
    const [nextGridX, nextGridY] = getGridPoint(
      x + dragOffset.x,
      y + dragOffset.y,
      gridSize,
    );

    if (snapOffset.x === 0) {
      nextX = nextGridX;
    }

    if (snapOffset.y === 0) {
      nextY = nextGridY;
    }
  }
  return {
    x: nextX - x,
    y: nextY - y,
  };
};

const updateElementCoords = (
  pointerDownState: { originalElements: OriginalElementsMap },
  element: ExcalidrawElement,
  scene: Scene,
  dragOffset: { x: number; y: number },
) => {
  const originalElement =
    pointerDownState.originalElements.get(element.id) ?? element;

  const nextX = originalElement.x + dragOffset.x;
  const nextY = originalElement.y + dragOffset.y;

  scene.mutateElement(element, {
    x: nextX,
    y: nextY,
  });
};

export const getDragOffsetXY = (
  selectedElements: NonDeletedExcalidrawElement[],
  x: number,
  y: number,
): [number, number] => {
  const [x1, y1] = getCommonBounds(selectedElements);
  return [x - x1, y - y1];
};

/**
 * Sizes a text element as it is dragged out.
 *
 * A dragged text pins one point and grows away from it; `anchorRatio` says
 * where along the box that point sits — 0 for its left edge, 1 for its right,
 * 0.5 for its centre.
 *
 * A free text pins the point the drag started from and takes the ratio from
 * the drag direction, so it can be pulled either way. A text bound to an arrow
 * endpoint instead pins whatever the binding placed it against and takes the
 * ratio from its alignment — which is also what keeps it from growing back
 * over the arrow, since dragging that way makes no progress rather than
 * flipping the box around.
 */
export const dragNewTextElement = ({
  newElement,
  anchorX,
  anchorRatio,
  pointerX,
  nextY,
  zoom,
  scene,
  renderEnvironment,
  informMutation = true,
}: {
  newElement: ExcalidrawTextElement;
  anchorX: number;
  /** 0 = anchored by its left edge, 1 = by its right, 0.5 = by its centre */
  anchorRatio: number;
  pointerX: number;
  /** free text re-tops itself to the drag origin; a bound one must not move */
  nextY?: number;
  zoom: NormalizedZoomValue;
  scene: Scene;
  renderEnvironment?: RenderEnvironment;
  informMutation?: boolean;
}) => {
  const offset = pointerX - anchorX;

  // how far the pointer has travelled away from the anchor along the direction
  // the box may grow — negative once it heads back the other way
  const reach =
    anchorRatio === 0 ? offset : anchorRatio === 1 ? -offset : Math.abs(offset);

  const width = Math.max(
    // a centred box grows on both sides, so it widens at twice the reach
    anchorRatio === 0.5 ? reach * 2 : reach,
    getMinTextElementWidth(
      getFontString({
        fontSize: newElement.fontSize,
        fontFamily: newElement.fontFamily,
      }),
      newElement.lineHeight,
      renderEnvironment,
    ),
  );

  scene.mutateElement(
    newElement,
    {
      x: anchorX - width * anchorRatio,
      ...(nextY === undefined ? {} : { y: nextY }),
      width,
      ...(reach > TEXT_AUTOWRAP_THRESHOLD / zoom ? { autoResize: false } : {}),
    },
    { informMutation, isDragging: false },
  );
};

export const dragNewElement = ({
  newElement,
  elementType,
  originX,
  originY,
  x,
  y,
  width,
  height,
  shouldMaintainAspectRatio,
  shouldResizeFromCenter,
  zoom,
  scene,
  renderEnvironment,
  widthAspectRatio = null,
  originOffset = null,
  informMutation = true,
}: {
  newElement: NonDeletedExcalidrawElement;
  elementType: ElementsState["activeTool"]["type"];
  originX: number;
  originY: number;
  x: number;
  y: number;
  width: number;
  height: number;
  shouldMaintainAspectRatio: boolean;
  shouldResizeFromCenter: boolean;
  zoom: NormalizedZoomValue;
  scene: Scene;
  renderEnvironment?: RenderEnvironment;
  /** whether to keep given aspect ratio when `isResizeWithSidesSameLength` is
      true */
  widthAspectRatio?: number | null;
  originOffset?: {
    x: number;
    y: number;
  } | null;
  informMutation?: boolean;
}) => {
  if (shouldMaintainAspectRatio && newElement.type !== "selection") {
    if (widthAspectRatio) {
      height = width / widthAspectRatio;
    } else {
      // Depending on where the cursor is at (x, y) relative to where the starting point is
      // (originX, originY), we use ONLY width or height to control size increase.
      // This allows the cursor to always "stick" to one of the sides of the bounding box.
      if (Math.abs(y - originY) > Math.abs(x - originX)) {
        ({ width, height } = getPerfectElementSize(
          elementType,
          height,
          x < originX ? -width : width,
        ));
      } else {
        ({ width, height } = getPerfectElementSize(
          elementType,
          width,
          y < originY ? -height : height,
        ));
      }

      if (height < 0) {
        height = -height;
      }
    }
  }

  if (isTextElement(newElement)) {
    // a text is only ever sized horizontally — its height follows the wrapped
    // content — so it grows away from the point the drag started at
    dragNewTextElement({
      newElement,
      anchorX: originX + (originOffset?.x ?? 0),
      anchorRatio: shouldResizeFromCenter ? 0.5 : x < originX ? 1 : 0,
      pointerX: x,
      nextY: originY + (originOffset?.y ?? 0),
      zoom,
      scene,
      renderEnvironment,
      informMutation,
    });
    return;
  }

  let newX = x < originX ? originX - width : originX;
  let newY = y < originY ? originY - height : originY;

  if (shouldResizeFromCenter) {
    width += width;
    height += height;
    newX = originX - width / 2;
    newY = originY - height / 2;
  }

  if (width !== 0 && height !== 0) {
    let imageInitialDimension = null;
    if (isImageElement(newElement)) {
      imageInitialDimension = {
        initialWidth: width,
        initialHeight: height,
      };
    }

    scene.mutateElement(
      newElement,
      {
        x: newX + (originOffset?.x ?? 0),
        y: newY + (originOffset?.y ?? 0),
        width,
        height,
        ...imageInitialDimension,
      },
      { informMutation, isDragging: false },
    );
  }
};
