import { memoize } from "@excalidraw/common";
import {
  deepCopyElement,
  getBoundTextElement,
  getElementAbsoluteCenter,
  getElementRenderPose,
  getRenderElementWithPose,
  IDENTITY_RENDER_POSE,
  isBoundToContainer,
  isFrameLikeElement,
  isIdentityRenderPose,
  Scene,
  unposeRenderPoint,
} from "@excalidraw/element";

import type { GlobalPoint } from "@excalidraw/math";

import type {
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
} from "@excalidraw/element/types";

import type { RenderableElementsMap } from "../scene/types";
import type {
  ElementRenderOverrides,
  ElementRenderOverridesOptions,
  ElementRenderPoseChange,
  ElementRenderPoses,
  PointerDownState,
} from "../types";

import type App from "./App";

type PendingChange = {
  changes: ReadonlyMap<ExcalidrawElement["id"], ElementRenderPoseChange>;
  /** reported to the host, shown until its next snapshot */
  released: boolean;
};

/**
 * A resize or rotation while pose editing: the editor's own transform runs
 * on posed copies of the selection in a scene of their own, and how the
 * copies end up becomes the pose change.
 */
type PoseTransform = {
  scene: Scene;
  originalElements: PointerDownState["originalElements"];
  selectedElements: readonly NonDeletedExcalidrawElement[];
};

/** The shortest turn from `from` to `to`, in (-π, π]. */
const getTurn = (from: number, to: number) => {
  const turn = (to - from) % (2 * Math.PI);
  return turn > Math.PI
    ? turn - 2 * Math.PI
    : turn <= -Math.PI
    ? turn + 2 * Math.PI
    : turn;
};

/** Bound labels follow their container, so they don't change themselves. */
const getChangedIds = (elements: readonly ExcalidrawElement[]) =>
  elements
    .filter((element) => !isBoundToContainer(element))
    .map((element) => element.id);

/**
 * Pose editing (see {@link ElementRenderOverridesOptions}): while the host's
 * render overrides come with `onPoseChange`, the editor hits, outlines and
 * transforms elements where and how the overrides draw them, and reports
 * drags, nudges, resizes and rotations instead of changing the document.
 */
export class AppPoseEditing {
  private onPoseChange: ElementRenderOverridesOptions["onPoseChange"] | null =
    null;
  private pending: PendingChange | null = null;
  private transform: PoseTransform | null = null;

  constructor(private app: App) {}

  get isEnabled() {
    return !!this.onPoseChange;
  }

  /** A drag, resize or rotation is under way. */
  get isChanging() {
    return !!this.pending && !this.pending.released;
  }

  /**
   * Takes the options of a new snapshot. A released change ends with it: the
   * snapshot shows where the host put the elements.
   */
  setOptions(options: ElementRenderOverridesOptions | undefined) {
    this.onPoseChange = options?.onPoseChange ?? null;
    if (!this.onPoseChange || this.pending?.released) {
      this.pending = null;
    }
    if (!this.onPoseChange) {
      this.transform = null;
    }
  }

  reset() {
    this.onPoseChange = null;
    this.pending = null;
    this.transform = null;
  }

  /** The host's snapshot with the pending change applied to the changed elements. */
  withChanges(overrides: ElementRenderOverrides): ElementRenderOverrides {
    if (!this.pending) {
      return overrides;
    }
    const next = new Map(overrides);
    for (const [id, change] of this.pending.changes) {
      const override = overrides.get(id);
      next.set(id, {
        ...override,
        offset: {
          x: (override?.offset?.x ?? 0) + change.offset.x,
          y: (override?.offset?.y ?? 0) + change.offset.y,
        },
        angle: (override?.angle ?? 0) + change.angle,
        scale: {
          x: (override?.scale?.x ?? 1) * change.scale.x,
          y: (override?.scale?.y ?? 1) * change.scale.y,
        },
      });
    }
    return next;
  }

  /**
   * How the element is drawn, for interaction: none unless pose editing. A
   * bound label goes with its container.
   */
  private getPose(element: ExcalidrawElement) {
    return this.onPoseChange
      ? getElementRenderPose(
          element,
          this.app.scene.getNonDeletedElementsMap(),
          this.app.getElementRenderOverrides(),
        )
      : undefined;
  }

  /** The document point under `point` for this element, which is drawn in its pose. */
  unposePoint(element: ExcalidrawElement, point: GlobalPoint) {
    const pose = this.getPose(element);
    return pose
      ? unposeRenderPoint(
          point,
          element,
          this.app.scene.getNonDeletedElementsMap(),
          pose,
        )
      : point;
  }

  /** The element where and how it's drawn, for interaction. */
  pose<TElement extends ExcalidrawElement>(element: TElement): TElement {
    const pose = this.getPose(element);
    return pose
      ? getRenderElementWithPose(
          element,
          pose,
          this.app.scene.getNonDeletedElementsMap(),
        )
      : element;
  }

  poseAll<TElement extends ExcalidrawElement>(
    elements: readonly TElement[],
  ): readonly TElement[] {
    return this.onPoseChange
      ? elements.map((element) => this.pose(element))
      : elements;
  }

  poseMap<TMap extends ReadonlyMap<string, ExcalidrawElement>>(map: TMap) {
    return this.onPoseChange
      ? (new Map(
          [...map].map(([id, element]) => [id, this.pose(element)]),
        ) as unknown as TMap)
      : map;
  }

  /** The interactive canvas's elements, posed while pose editing. */
  poseCanvasElements = memoize(
    (canvasElements: {
      elementsMap: RenderableElementsMap;
      allElementsMap: NonDeletedSceneElementsMap;
      visibleElements: readonly NonDeletedExcalidrawElement[];
      selectedElements: readonly NonDeletedExcalidrawElement[];
      /** the drawn poses, for memoizing */
      poses: ElementRenderPoses;
      isEnabled: boolean;
    }) => {
      const { elementsMap, allElementsMap, visibleElements, selectedElements } =
        canvasElements;
      if (!canvasElements.isEnabled || !canvasElements.poses.size) {
        return {
          elementsMap,
          allElementsMap,
          visibleElements,
          selectedElements,
        };
      }
      return {
        elementsMap: this.poseMap(elementsMap),
        allElementsMap: this.poseMap(allElementsMap),
        visibleElements: this.poseAll(visibleElements),
        selectedElements: this.poseAll(selectedElements),
      };
    },
  );

  /** Moves the dragged elements on screen, by `offset` since the drag began. */
  dragTo(
    elements: readonly ExcalidrawElement[],
    offset: { x: number; y: number },
  ) {
    if (!this.onPoseChange) {
      return;
    }
    const elementIds =
      this.pending && !this.pending.released
        ? [...this.pending.changes.keys()]
        : getChangedIds(elements);
    this.pending = {
      changes: new Map(
        elementIds.map((id) => [id, { ...IDENTITY_RENDER_POSE, offset }]),
      ),
      released: false,
    };
    this.app.refreshElementRenderOverrides();
  }

  /** Whether the selection can be resized and rotated: while pose editing, frames can't. */
  canTransform(selectedElements: readonly ExcalidrawElement[]) {
    return !this.onPoseChange || !selectedElements.some(isFrameLikeElement);
  }

  /**
   * The scene to resize or rotate the selection in while pose editing (see
   * {@link PoseTransform}), set up when the transform starts.
   */
  getTransform(
    selectedElements: readonly NonDeletedExcalidrawElement[],
  ): PoseTransform | null {
    if (!this.onPoseChange) {
      return null;
    }
    if (!this.transform) {
      const elementsMap = this.app.scene.getNonDeletedElementsMap();
      const labels = selectedElements.flatMap(
        (element) => getBoundTextElement(element, elementsMap) ?? [],
      );
      const copies = [...selectedElements, ...labels].map((element) =>
        deepCopyElement(this.pose(element)),
      );
      const scene = new Scene(copies, { skipValidation: true });
      const scratchMap = scene.getNonDeletedElementsMap();
      this.transform = {
        scene,
        originalElements: new Map(
          copies.map((copy) => [copy.id, deepCopyElement(copy)]),
        ),
        selectedElements: selectedElements.flatMap(
          (element) => scratchMap.get(element.id) ?? [],
        ),
      };
    }
    return this.transform;
  }

  /** Shows the transform's latest step: each copy's change from where it began. */
  transformed() {
    const { transform } = this;
    if (!transform) {
      return;
    }
    const scratchMap = transform.scene.getNonDeletedElementsMap();
    const changes = new Map<ExcalidrawElement["id"], ElementRenderPoseChange>();
    for (const id of getChangedIds(transform.selectedElements)) {
      const element = scratchMap.get(id);
      const original = transform.originalElements.get(id);
      if (!element || !original) {
        continue;
      }
      const [cx, cy] = getElementAbsoluteCenter(element, scratchMap);
      const [ox, oy] = getElementAbsoluteCenter(
        original,
        transform.originalElements,
      );
      changes.set(id, {
        offset: { x: cx - ox, y: cy - oy },
        angle: getTurn(original.angle, element.angle),
        scale: {
          x: original.width ? element.width / original.width : 1,
          y: original.height ? element.height / original.height : 1,
        },
      });
    }
    this.pending = { changes, released: false };
    this.app.refreshElementRenderOverrides();
  }

  /** Ends a drag or transform, reporting it unless nothing changed. */
  release() {
    this.transform = null;
    if (!this.pending || this.pending.released) {
      return;
    }
    const { changes } = this.pending;
    this.pending.released = true;
    if ([...changes.values()].some((change) => !isIdentityRenderPose(change))) {
      this.onPoseChange?.({ changes });
    } else {
      this.pending = null;
      this.app.refreshElementRenderOverrides();
    }
  }

  /**
   * Moves the elements by `offset` at once (an arrow-key nudge). Nudges
   * repeated before the host's next snapshot add up on screen, and each is
   * reported on its own.
   */
  nudge(
    elements: readonly ExcalidrawElement[],
    offset: { x: number; y: number },
  ) {
    if (!this.onPoseChange) {
      return;
    }
    const elementIds = getChangedIds(elements);
    const previous = this.pending?.released ? this.pending.changes : null;
    const previousOffset =
      (previous?.size === elementIds.length &&
        elementIds.every((id) => previous.has(id)) &&
        previous.get(elementIds[0])?.offset) ||
      IDENTITY_RENDER_POSE.offset;
    this.pending = {
      changes: new Map(
        elementIds.map((id) => [
          id,
          {
            ...IDENTITY_RENDER_POSE,
            offset: {
              x: previousOffset.x + offset.x,
              y: previousOffset.y + offset.y,
            },
          },
        ]),
      ),
      released: true,
    };
    this.app.refreshElementRenderOverrides();
    this.onPoseChange?.({
      changes: new Map(
        elementIds.map((id) => [id, { ...IDENTITY_RENDER_POSE, offset }]),
      ),
    });
  }
}
