import { CaptureUpdateAction } from "@excalidraw/history";
import { arrayToMap } from "@excalidraw/common";

import type {
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { TTA_GENERATION_KEY } from "../core/convert";
import { bump, withBlock } from "../core/draft";

import { applyPatch } from "./apply";

import type { AppClassProperties } from "../../types";
import type { TTAPatchResult } from "../core/types";
import type { PatchOp } from "./patch";

const same = (a: ExcalidrawElement, b: ExcalidrawElement) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Carries a patch out on the chat's drawing, as one undo step. `names` are
 * the names the request's view gave the drawing's elements; `tag` is the
 * drawing turn what the patch adds belongs to from now on. Returns null when
 * nothing of the patch could be carried out.
 */
export const applyEdit = (
  app: AppClassProperties,
  opts: {
    ops: PatchOp[];
    names: ReadonlyMap<string, string>;
    /** ids of the drawing's elements, as it was when the view was made: not all of them have
     * a name in it (the text standing in a table cell is shown as the cell's label) */
    members: readonly string[];
    /** the patch's turn: starts the ids of what it adds */
    messageId: string;
    tag: string;
  },
): TTAPatchResult | null => {
  const scene = app.scene.getElementsIncludingDeleted();
  const sceneById = arrayToMap(scene);
  // the drawing as it is now: what the view was made from and is still there
  const memberIds = new Set([...opts.members, ...opts.names.values()]);
  const members = scene.filter(
    (element) => memberIds.has(element.id) && !element.isDeleted,
  );
  // labels belong to their shapes and aren't named in the view
  for (const element of scene) {
    if (
      !element.isDeleted &&
      element.type === "text" &&
      element.containerId &&
      memberIds.has(element.containerId) &&
      !memberIds.has(element.id)
    ) {
      members.push(element);
      memberIds.add(element.id);
    }
  }
  // in scene order (labels were appended out of it)
  members.sort((a, b) => scene.indexOf(a) - scene.indexOf(b));

  const result = applyPatch(
    members as readonly ExcalidrawElement[] as NonDeletedExcalidrawElement[],
    { handover: null, ops: opts.ops, errors: [] },
    opts.names,
    { idPrefix: `${opts.messageId.slice(0, 8)}-` },
  );

  const after = new Set(result.elements.map((element) => element.id));
  const added: string[] = [];
  const before: ExcalidrawElement[] = [];
  const block: ExcalidrawElement[] = result.elements.map((element) => {
    const current = sceneById.get(element.id);
    if (!current || current.isDeleted) {
      added.push(element.id);
      return bump(element, current, {
        customData: { ...element.customData, [TTA_GENERATION_KEY]: opts.tag },
      });
    }
    if (same(current, element)) {
      return current;
    }
    before.push(current);
    return bump(element, current);
  });
  let removed = 0;
  for (const member of members) {
    if (!after.has(member.id)) {
      removed++;
      before.push(member);
      block.push(bump(member, member, { isDeleted: true }));
    }
  }
  if (!added.length && !before.length) {
    // nothing could be carried out, or what was asked for is how it is already (the answer
    // repeated an earlier edit): that one is a turn that changed nothing, not a failure
    return result.errors.length
      ? null
      : { v: 2, kind: "patch", added: [], changed: 0, removed: 0 };
  }

  const gone = new Set(
    members.filter((member) => !after.has(member.id)).map(({ id }) => id),
  );
  const { selectedElementIds } = app.state;
  app.api.updateScene({
    elements: withBlock(scene, new Set([...memberIds, ...added]), block),
    ...(Object.keys(selectedElementIds).some((id) => gone.has(id))
      ? {
          appState: {
            selectedElementIds: Object.fromEntries(
              Object.entries(selectedElementIds).filter(
                ([id]) => !gone.has(id),
              ),
            ),
          },
        }
      : {}),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });

  return {
    v: 2,
    kind: "patch",
    added,
    changed: before.length - removed,
    removed,
    before,
    ...(result.errors.length ? { errors: result.errors } : {}),
  };
};

/**
 * Takes a patch back (one undo step): what it changed or removed is as it
 * was before, what it added is gone. Elements the user has deleted since stay
 * deleted.
 */
export const revertEdit = (app: AppClassProperties, edit: TTAPatchResult) => {
  const scene = app.scene.getElementsIncludingDeleted();
  const sceneById = arrayToMap(scene);
  const restored = new Map<string, ExcalidrawElement>();
  for (const element of edit.before ?? []) {
    const current = sceneById.get(element.id);
    if (current) {
      // in place: where it is stacked now is where it stays
      restored.set(
        element.id,
        bump(element, current, { index: current.index }),
      );
    }
  }
  for (const id of edit.added) {
    const current = sceneById.get(id);
    if (current && !current.isDeleted) {
      restored.set(id, bump(current, current, { isDeleted: true }));
    }
  }
  if (!restored.size) {
    return;
  }
  const { selectedElementIds } = app.state;
  app.api.updateScene({
    elements: scene.map((element) => restored.get(element.id) ?? element),
    appState: {
      selectedElementIds: Object.fromEntries(
        Object.entries(selectedElementIds).filter(
          ([id]) => !restored.get(id)?.isDeleted,
        ),
      ),
    },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};
