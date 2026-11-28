import {
  CaptureUpdateAction,
  getCommonBounds,
  syncMovedIndices,
  withoutDraftMarker,
} from "@excalidraw/element";
import {
  TTA_DRAFT_KEY,
  arrayToMap,
  randomInteger,
  viewportCoordsToSceneCoords,
} from "@excalidraw/common";

import type {
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { throttle } from "./throttle";

import {
  TTA_COPY_KEY,
  TTA_GENERATION_KEY,
  isTopLevelElement,
  skeletonsToElements,
} from "./convert";

import type { AppClassProperties } from "../../types";
import type { TTAResult, TTASkeleton } from "./types";

const RENDER_THROTTLE_MS = 300;
const FOLLOW_THROTTLE_MS = 700;

/** new instance with a version strictly above `over` (store + collab) */
const bump = <T extends ExcalidrawElement>(
  element: T,
  over: ExcalidrawElement | undefined,
  updates?: Partial<ExcalidrawElement>,
): T =>
  ({
    ...element,
    ...updates,
    version: Math.max(element.version, over?.version ?? 0) + 1,
    versionNonce: randomInteger(),
    updated: Date.now(),
  } as T);

/**
 * A drawing occupies ONE contiguous z-range. All `owned` elements
 * (tombstones included) are pulled out of the scene array and `block` is
 * inserted where the first of them was, or on top for a new drawing. So the
 * model's element order is the z-order (a background it adds first lands
 * below the rest), and only the block gets new fractional indices: the array
 * handed to `updateScene` is always valid.
 */
const withBlock = (
  scene: readonly ExcalidrawElement[],
  owned: ReadonlySet<string>,
  block: ExcalidrawElement[],
) => {
  const rest: ExcalidrawElement[] = [];
  let insertAt = -1;
  for (const element of scene) {
    if (owned.has(element.id)) {
      if (insertAt === -1) {
        insertAt = rest.length;
      }
    } else {
      rest.push(element);
    }
  }
  if (insertAt === -1) {
    insertAt = rest.length;
  }
  // the block holds fresh copies — `syncMovedIndices` may mutate them
  return syncMovedIndices(
    [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)],
    arrayToMap(block),
  );
};

/**
 * The offset most shapes agree on (to the pixel): a majority, or a clear
 * plurality (2+ shapes, ahead of the runner-up); otherwise the stored one,
 * else the per-axis median.
 */
const pickOffset = (
  deltas: readonly { dx: number; dy: number }[],
  stored: { dx: number; dy: number } | undefined,
) => {
  if (!deltas.length) {
    return stored ?? null;
  }
  const groups = new Map<string, { dx: number; dy: number; count: number }>();
  for (const delta of deltas) {
    const key = `${Math.round(delta.dx)},${Math.round(delta.dy)}`;
    const group = groups.get(key);
    if (group) {
      group.count++;
    } else {
      groups.set(key, { ...delta, count: 1 });
    }
  }
  const [best, runnerUp] = [...groups.values()].sort(
    (a, b) => b.count - a.count,
  );
  if (
    best.count > deltas.length / 2 ||
    (best.count >= 2 && best.count > (runnerUp?.count ?? 0))
  ) {
    return { dx: best.dx, dy: best.dy };
  }
  if (stored) {
    return stored;
  }
  const median = (values: number[]) =>
    values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  return {
    dx: median(deltas.map((delta) => delta.dx)),
    dy: median(deltas.map((delta) => delta.dy)),
  };
};

const selectionOf = (elements: readonly ExcalidrawElement[]) =>
  Object.fromEntries(
    elements
      .filter(isTopLevelElement)
      .map((element) => [element.id, true as const]),
  );

export const getTaggedElements = (
  app: AppClassProperties,
  key: string,
  value: string,
) =>
  app.scene
    .getNonDeletedElements()
    .filter((element) => element.customData?.[key] === value);

/** the visible canvas (minus docked sidebar, toolbars…) in scene coords */
export const getVisibleSceneRect = (app: AppClassProperties) => {
  const { state } = app;
  const offsets = app.api.getViewportOffsets();
  const toScene = (x: number, y: number) =>
    viewportCoordsToSceneCoords(
      { clientX: state.offsetLeft + x, clientY: state.offsetTop + y },
      state,
    );
  const topLeft = toScene(offsets.left ?? 0, offsets.top ?? 0);
  const bottomRight = toScene(
    state.width - (offsets.right ?? 0),
    state.height - (offsets.bottom ?? 0),
  );
  return {
    minX: topLeft.x,
    minY: topLeft.y,
    maxX: bottomRight.x,
    maxY: bottomRight.y,
  };
};

const translate = (
  elements: readonly NonDeletedExcalidrawElement[],
  dx: number,
  dy: number,
) =>
  elements.map((element) => ({
    ...element,
    x: element.x + dx,
    y: element.y + dy,
  })) as NonDeletedExcalidrawElement[];

const showElements = (
  app: AppClassProperties,
  elements: readonly ExcalidrawElement[],
) => {
  app.api.setViewport({
    target: elements,
    fit: "scale-down",
    animation: true,
    offsets: { ui: true },
  });
};

/**
 * One generation's canvas draft: "baseline → draft" (tta_bible.md §3.4).
 *
 * - `baseline`: the chat's drawing as it was on canvas when the generation
 *   started (its member elements, tta_bible.md D17), and the result it shows.
 * - `render()` previews the latest snapshot with `NEVER` (throttled,
 *   leading + trailing). Draft elements replace baseline elements by id;
 *   baseline-only elements stay visible until commit.
 * - `commit()` produces exactly ONE undo entry "baseline → result": first
 *   restore the baseline with `NEVER` (so the store snapshot is "before"),
 *   then apply the result with `IMMEDIATELY`.
 * - The placement offset is computed once, from the first render: in the
 *   base result's frame for follow-ups (honors the user moving the drawing),
 *   on the old drawing's top-left for a `replace`, otherwise in free space of
 *   the visible canvas. Elements never move after that; the camera follows.
 * - A baseline that shows an attempt which never finished (`unfinished`) is
 *   not built on: the generation continues from the last finished version.
 *   So with the first content the attempt leaves the canvas, and that
 *   version (or nothing) is what the draft streams over. The baseline stays
 *   the "before" of the undo entry.
 */
export class CanvasDraft {
  private readonly baseline = new Map<string, ExcalidrawElement>();
  /** ids this draft currently has in the scene */
  private rendered = new Set<string>();
  /**
   * Baseline ids this draft changed in the scene without drawing them: hidden
   * (a `replace`, or what an unfinished attempt added), or showing the
   * previous version instead.
   */
  private overridden = new Set<string>();
  /**
   * Set when the baseline shows an unfinished attempt: the elements of the
   * last finished version that are still part of the drawing, by id.
   */
  private readonly previous: Map<string, ExcalidrawElement> | null = null;
  private offset: { dx: number; dy: number } | null = null;
  private placement: "update" | "replace" = "update";
  private lastFollow = 0;
  /**
   * The user pressed or scrolled on the canvas during this generation: they
   * own the camera now, so stop following (moving the viewport under a drag
   * would distort what they draw; following a user who panned away fights
   * them).
   */
  private userHasCamera = false;
  private readonly takeCamera = () => {
    this.userHasCamera = true;
    // a follow animation still in flight would move the viewport under the
    // gesture that just started — stop it (as a user pan/zoom does)
    if (Date.now() - this.lastFollow < FOLLOW_THROTTLE_MS) {
      this.app.viewport.translate(null);
    }
  };
  /** newest snapshot received — may be ahead of what's painted */
  private latest: TTASkeleton[] = [];
  private readonly throttledPaint = throttle(
    () => this.paint(),
    RENDER_THROTTLE_MS,
  );

  constructor(
    private readonly app: AppClassProperties,
    private readonly generationId: string,
    baseline: {
      elements: readonly ExcalidrawElement[];
      /** the result the baseline shows (its model frame → the offset) */
      result?: TTAResult;
      /**
       * The baseline shows an attempt that never finished (stopped, failed).
       * `previous`: the result of the last finished version before it, or
       * `null` when the drawing never had one.
       */
      unfinished?: { previous: TTAResult | null };
    } | null,
  ) {
    app.interactiveCanvas?.addEventListener("pointerdown", this.takeCamera);
    app.interactiveCanvas?.addEventListener("wheel", this.takeCamera, {
      passive: true,
    });
    for (const element of baseline?.elements ?? []) {
      this.baseline.set(element.id, element);
    }
    this.baseResult = baseline?.result ?? null;
    if (baseline?.unfinished && this.baseline.size) {
      // applied by the first paint: the attempt stays until the new drawing
      // starts to arrive, then gives way to it in one step
      this.previous = this.placePrevious(baseline.unfinished.previous);
    }
  }

  /**
   * The last finished version where the drawing is now. Only what is still
   * part of the drawing: an element the user deleted since doesn't come back.
   */
  private placePrevious(previous: TTAResult | null) {
    const { dx, dy } = this.offsetFromBase() ??
      previous?.offset ?? { dx: 0, dy: 0 };
    const elements = translate(
      skeletonsToElements(previous?.skeletons ?? [], {
        customData: { [TTA_GENERATION_KEY]: this.generationId },
      }),
      dx,
      dy,
    );
    return new Map(
      elements
        .filter((element) => this.baseline.has(element.id))
        .map((element) => [element.id, element]),
    );
  }

  private readonly baseResult: TTAResult | null;

  get hasBaseline() {
    return this.baseline.size > 0;
  }

  /** where the result was placed (model coordinates → canvas) */
  get placedOffset() {
    return this.offset ?? undefined;
  }

  /** `replace`: the result is a new drawing that replaces the baseline (set
   * before the first content arrives) */
  setPlacement(placement: "update" | "replace") {
    if (!this.offset) {
      this.placement = placement;
    }
  }

  private place(skeletons: readonly TTASkeleton[]) {
    const elements = skeletonsToElements(skeletons, {
      customData: { [TTA_GENERATION_KEY]: this.generationId },
    });
    if (!this.offset && elements.length) {
      this.offset = this.computeOffset(elements);
    }
    return translate(elements, this.offset?.dx ?? 0, this.offset?.dy ?? 0);
  }

  private computeOffset(elements: readonly NonDeletedExcalidrawElement[]) {
    if (this.baseline.size && this.placement === "replace") {
      const [baseX, baseY] = getCommonBounds([...this.baseline.values()]);
      const [minX, minY] = getCommonBounds(elements);
      return { dx: baseX - minX, dy: baseY - minY };
    }
    const fromBase = this.offsetFromBase();
    if (fromBase) {
      return fromBase;
    }
    // legacy records without a base result: align the first shared element
    const shared = elements.find((element) => this.baseline.has(element.id));
    if (shared) {
      const was = this.baseline.get(shared.id)!;
      return { dx: was.x - shared.x, dy: was.y - shared.y };
    }
    const [minX, minY, maxX, maxY] = getCommonBounds(elements);
    const rect = getVisibleSceneRect(this.app);
    // first chunk: horizontally centered, upper third (diagrams mostly grow
    // down/right)
    let targetX = (rect.minX + rect.maxX) / 2;
    let targetY = rect.minY + (rect.maxY - rect.minY) * 0.3;
    // don't draw over existing content: the final size is unknown, so
    // reserve a generous area; if taken, start right of everything
    const reserve = 320 / this.app.state.zoom.value;
    const existing = this.app.scene
      .getNonDeletedElements()
      .filter((element) => !this.baseline.has(element.id));
    const blocked = existing.some((element) => {
      const [x1, y1, x2, y2] = getCommonBounds([element]);
      return (
        x2 > targetX - reserve &&
        x1 < targetX + reserve &&
        y2 > targetY - reserve / 2 &&
        y1 < targetY + reserve * 1.5
      );
    });
    if (blocked) {
      const [, sceneMinY, sceneMaxX] = getCommonBounds(existing);
      targetX = sceneMaxX + 160 + (maxX - minX) / 2;
      targetY = Math.max(sceneMinY, rect.minY + 40) + (maxY - minY) / 2;
    }
    return {
      dx: targetX - (minX + maxX) / 2,
      dy: targetY - (minY + maxY) / 2,
    };
  }

  /**
   * Where the base result sits now: canvas − model position of the shapes it
   * still has on the canvas. They agree unless the user moved some shapes
   * individually; then the majority wins, else the stored offset (the
   * drawing itself didn't move), else the median (tta_bible.md D19).
   */
  private offsetFromBase() {
    if (!this.baseResult || !this.baseline.size) {
      return null;
    }
    const deltas: { dx: number; dy: number }[] = [];
    for (const skeleton of this.baseResult.skeletons) {
      const element = skeleton.id && this.baseline.get(skeleton.id);
      if (
        element &&
        // only shapes keep the model's x/y: arrows are re-routed by bindings,
        // bound text is re-centered in its container (the v1 server sends
        // labels as separate text elements)
        isTopLevelElement(element) &&
        element.type !== "arrow" &&
        element.type !== "line" &&
        typeof skeleton.x === "number" &&
        typeof skeleton.y === "number"
      ) {
        deltas.push({ dx: element.x - skeleton.x, dy: element.y - skeleton.y });
      }
    }
    return pickOffset(deltas, this.baseResult.offset);
  }

  /** previews the latest snapshot (throttled) */
  render(skeletons: TTASkeleton[]) {
    this.latest = skeletons;
    this.throttledPaint();
  }

  private paint() {
    const next = this.place(this.latest);
    const nextIds = new Set(next.map((element) => element.id));
    const scene = this.app.scene.getElementsIncludingDeleted();
    const sceneById = arrayToMap(scene);
    // uncommitted versions carry the transient draft marker (D23) — commit
    // and restore write fresh, unmarked ones
    const draftMarker = {
      [TTA_DRAFT_KEY]: { generation: this.generationId, paintedAt: Date.now() },
    };
    const marked = (element: ExcalidrawElement) => ({
      customData: { ...element.customData, ...draftMarker },
    });

    const block: ExcalidrawElement[] = next.map((element) =>
      bump(element, sceneById.get(element.id), marked(element)),
    );
    // the previous version's elements not re-emitted (yet) stay visible,
    // above the draft (e.g. the model adds a background first) — unless the
    // result replaces the drawing, which then hides it while streaming. Of an
    // unfinished attempt nothing stays: what it added is hidden, what it
    // changed shows the last finished version.
    for (const [id, base] of this.baseline) {
      if (!nextIds.has(id)) {
        const current = sceneById.get(id);
        const previous = this.previous?.get(id);
        if (this.placement === "replace" || (this.previous && !previous)) {
          this.overridden.add(id);
          block.push(
            bump(current ?? base, current, {
              isDeleted: true,
              ...marked(current ?? base),
            }),
          );
        } else if (previous) {
          this.overridden.add(id);
          block.push(bump(previous, current, marked(previous)));
        } else {
          block.push(
            this.rendered.has(id) || !current
              ? bump(base, current)
              : bump(current, current),
          );
        }
      }
    }
    // rendered earlier, gone from this snapshot
    for (const id of this.rendered) {
      const current = sceneById.get(id);
      if (current && !nextIds.has(id) && !this.baseline.has(id)) {
        block.push(
          bump(current, current, { isDeleted: true, ...marked(current) }),
        );
      }
    }
    this.app.api.updateScene({
      elements: withBlock(
        scene,
        new Set([...this.baseline.keys(), ...this.rendered, ...nextIds]),
        block,
      ),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    this.rendered = nextIds;
    this.follow(next);
  }

  /** keep the camera on the drawing (elements never move) */
  private follow(
    elements: readonly NonDeletedExcalidrawElement[],
    force = false,
  ) {
    const now = Date.now();
    if (
      !elements.length ||
      this.userHasCamera ||
      // a gesture or text edit that started before this generation
      this.app.state.cursorButton === "down" ||
      this.app.state.editingTextElement ||
      (!force && now - this.lastFollow < FOLLOW_THROTTLE_MS)
    ) {
      return;
    }
    const [minX, minY, maxX, maxY] = getCommonBounds(elements);
    const rect = getVisibleSceneRect(this.app);
    const pad = 20 / this.app.state.zoom.value;
    if (
      minX >= rect.minX + pad &&
      minY >= rect.minY + pad &&
      maxX <= rect.maxX - pad &&
      maxY <= rect.maxY - pad
    ) {
      return;
    }
    this.lastFollow = now;
    this.app.api.setViewport({
      target: [minX, minY, maxX, maxY],
      fit: "scale-down",
      animation: true,
      offsets: { ui: true },
    });
  }

  /**
   * Terminal state. `complete`: the model's final answer — previous-version
   * elements it didn't re-emit are removed. Otherwise (stop / error) commit
   * exactly what was visible: the latest snapshot over the baseline, with
   * the kept baseline elements retagged to this generation.
   *
   * Returns whether anything was committed (nothing rendered/received and
   * nothing to remove → baseline untouched, no undo entry).
   */
  commit(
    result: TTASkeleton[] | null,
    opts: { complete: boolean; select: boolean },
  ): boolean {
    this.detach();
    const skeletons = result ?? this.latest;
    if (!skeletons.length && !(opts.complete && this.baseline.size)) {
      this.revert();
      return false;
    }
    const final = this.place(skeletons);
    const finalIds = new Set(final.map((element) => element.id));

    // 1) NEVER: back to the baseline → the store snapshot is "before"
    this.restoreBaseline();

    // 2) IMMEDIATELY: "before → after" as one history entry
    const scene = this.app.scene.getElementsIncludingDeleted();
    const sceneById = arrayToMap(scene);
    const block: ExcalidrawElement[] = final.map((element) =>
      bump(element, sceneById.get(element.id)),
    );
    // a replaced drawing was hidden while streaming: what's visible is the
    // result alone, also on stop/error
    const removeBaseline = opts.complete || this.placement === "replace";
    for (const id of this.baseline.keys()) {
      const current = sceneById.get(id);
      if (current && !finalIds.has(id)) {
        // of an unfinished attempt, the last finished version was showing
        const kept = this.previous ? this.previous.get(id) : current;
        block.push(
          removeBaseline || !kept
            ? bump(current, current, { isDeleted: true })
            : // kept, and now part of this generation's drawing
              bump(kept, current, {
                customData: {
                  ...kept.customData,
                  [TTA_GENERATION_KEY]: this.generationId,
                },
              }),
        );
      }
    }
    this.app.api.updateScene({
      elements: withBlock(
        scene,
        new Set([...this.baseline.keys(), ...finalIds]),
        block,
      ),
      appState: opts.select
        ? { selectedElementIds: selectionOf(final) }
        : undefined,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    this.rendered.clear();
    // fit everything that's now this generation's drawing (a partial commit
    // also keeps the untouched rest of the previous version)
    this.follow(
      getTaggedElements(this.app, TTA_GENERATION_KEY, this.generationId),
      true,
    );
    return true;
  }

  /** drops the preview, restoring the baseline, without any undo entry */
  revert() {
    this.detach();
    if (this.rendered.size || this.overridden.size) {
      this.restoreBaseline();
    }
  }

  private detach() {
    this.throttledPaint.cancel();
    this.app.interactiveCanvas?.removeEventListener(
      "pointerdown",
      this.takeCamera,
    );
    this.app.interactiveCanvas?.removeEventListener("wheel", this.takeCamera);
  }

  /**
   * NEVER: undo the draft — elements it overwrote go back to their baseline
   * version, its own new ids are removed. Baseline elements it never touched
   * keep their current state (edits made meanwhile, e.g. by a collaborator,
   * must survive).
   */
  private restoreBaseline() {
    const scene = this.app.scene.getElementsIncludingDeleted();
    const sceneById = arrayToMap(scene);
    const block: ExcalidrawElement[] = [...this.baseline].map(([id, base]) => {
      const current = sceneById.get(id);
      return this.rendered.has(id) || this.overridden.has(id) || !current
        ? bump(base, current)
        : bump(current, current);
    });
    for (const id of this.rendered) {
      const current = sceneById.get(id);
      if (current && !this.baseline.has(id)) {
        // unmarked: this tombstone is the "before" of the commit's history
        // entry, and undo would bring a marker back with it
        block.push(
          withoutDraftMarker(bump(current, current, { isDeleted: true })),
        );
      }
    }
    this.app.api.updateScene({
      elements: withBlock(
        scene,
        new Set([...this.baseline.keys(), ...this.rendered]),
        block,
      ),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    this.rendered.clear();
    this.overridden.clear();
  }
}

/**
 * Inserts a re-id'd copy of a result (one undo entry), next to `avoid` if
 * given, otherwise centered in the visible canvas. Tagged as a copy of
 * `copyOf` so clicking the result again scrolls to it.
 */
export const insertCopy = (
  app: AppClassProperties,
  skeletons: readonly TTASkeleton[],
  copyOf: string,
  avoid: readonly ExcalidrawElement[],
) => {
  const elements = skeletonsToElements(skeletons, {
    regenerateIds: true,
    customData: { [TTA_COPY_KEY]: copyOf },
  });
  if (!elements.length) {
    return [];
  }
  const [minX, minY, maxX, maxY] = getCommonBounds(elements);
  let dx: number;
  let dy: number;
  if (avoid.length) {
    const [, avoidMinY, avoidMaxX] = getCommonBounds(avoid);
    dx = avoidMaxX + 120 - minX;
    dy = avoidMinY - minY;
  } else {
    const rect = getVisibleSceneRect(app);
    dx = (rect.minX + rect.maxX) / 2 - (minX + maxX) / 2;
    dy = (rect.minY + rect.maxY) / 2 - (minY + maxY) / 2;
  }
  const placed = translate(elements, dx, dy);
  app.api.updateScene({
    elements: withBlock(
      app.scene.getElementsIncludingDeleted(),
      new Set(placed.map((element) => element.id)),
      placed,
    ),
    appState: { selectedElementIds: selectionOf(placed) },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  showElements(app, placed);
  return placed;
};

export const revealElements = (
  app: AppClassProperties,
  elements: readonly ExcalidrawElement[],
) => {
  app.api.updateScene({
    appState: { selectedElementIds: selectionOf(elements) },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  showElements(app, elements);
};
