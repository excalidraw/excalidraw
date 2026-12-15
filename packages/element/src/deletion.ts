import { arrayToMap } from "@excalidraw/common";

import {
  BindableElement,
  BoundElement,
  getArrowEndsBoundToShapeOf,
  updateBoundArrow,
} from "./binding";
import { getGroupMembersIndex } from "./bindingShape";
import { mutateElement } from "./mutateElement";
// (why this is in a module of its own: binding.ts, which Scene.ts imports
// through mutateElement.ts, can't import Scene.ts back)
import { Scene } from "./Scene";
import { isBindableElement } from "./typeChecks";

import type { GroupMembersIndex } from "./bindingShape";
import type { ElementUpdate } from "./mutateElement";
import type { RenderEnvironment } from "./renderEnvironment";
import type {
  ExcalidrawArrowElement,
  ExcalidrawElement,
  NonDeleted,
} from "./types";

/**
 * Fixes the bindings of what deleting the elements leaves: what's bound to a
 * deleted element, or that one is bound to, is unbound from it, but for an
 * arrow end bound to a group as a whole by it, which is bound by an element of
 * the group that's left instead, if any (see `BindableElement.unbindAffected`).
 * Then the arrows bound to a group a deleted element was in are put on the
 * group's outline as it's left.
 *
 * @param sceneElements the elements (any deleted, before or now, left out)
 * @param deletedElements the elements deleted, whether marked deleted yet or not
 */
export const fixBindingsAfterDeletion = (
  sceneElements: readonly ExcalidrawElement[],
  deletedElements: readonly ExcalidrawElement[],
  opts?: {
    /** measures the labels of the arrows it moves */
    renderEnvironment?: RenderEnvironment;
  },
): void => {
  const deletedIds = new Set(deletedElements.map(({ id }) => id));
  const remainingElements = sceneElements.filter(
    (element) => !element.isDeleted && !deletedIds.has(element.id),
  );
  const elements = arrayToMap(remainingElements);
  const update = (
    element: ExcalidrawElement,
    updates: ElementUpdate<ExcalidrawElement>,
  ) => mutateElement(element, elements, updates);

  for (const element of deletedElements) {
    BoundElement.unbindAffected(elements, element, update);
    BindableElement.unbindAffected(elements, element, update);
  }

  // The arrows bound to a group a deleted element was in as a whole (by its
  // other elements, the deleted element's arrows included now): the group's
  // outline has lost the deleted element's part.
  const arrows = new Set<NonDeleted<ExcalidrawArrowElement>>();
  let groupMembers: GroupMembersIndex | undefined;
  for (const element of deletedElements) {
    if (isBindableElement(element) && element.groupIds.length > 0) {
      groupMembers ??= getGroupMembersIndex(elements);
      for (const arrow of getArrowEndsBoundToShapeOf(
        element,
        elements,
        groupMembers,
      ).keys()) {
        arrows.add(arrow);
      }
    }
  }
  if (!arrows.size) {
    return;
  }

  // (the elements themselves, updated in place, as they are above)
  const scene = new Scene(remainingElements, { skipValidation: true });
  const elementsMap = scene.getNonDeletedElementsMap();
  for (const arrow of arrows) {
    updateBoundArrow(
      arrow,
      scene,
      elementsMap,
      opts?.renderEnvironment,
      // what it's bound to has lost a part, not moved: its midpoints stay
      false,
    );
  }
};
