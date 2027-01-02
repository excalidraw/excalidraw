import { Emitter } from "@excalidraw/common";

import type { RenderEnvironment } from "@excalidraw/element";

import type { SceneElementsMap } from "@excalidraw/element/types";

import { Delta } from "./deltaBase";
import { ElementsDelta } from "./delta";
import { StoreChange, StoreDelta, type Store } from "./store";
import { CaptureUpdateAction } from "./captureUpdate";
import { type StoreSnapshot } from "./storeSnapshot";

import type { HistoryAppState } from "./types";

type ElementPartial = ElementsDelta["added"][string]["deleted"];

export class HistoryDelta extends StoreDelta {
  /**
   * Apply the delta to the passed elements and appState, does not modify the snapshot.
   */
  public applyTo<TAppState extends HistoryAppState>(
    elements: SceneElementsMap,
    appState: TAppState,
    snapshot: StoreSnapshot,
    /** measures the labels re-laid out after applying */
    renderEnvironment?: RenderEnvironment,
  ): [SceneElementsMap, TAppState, boolean] {
    const [nextElements, elementsContainVisibleChange] = this.elements.applyTo(
      elements,
      // used to fallback into local snapshot in case we couldn't apply the delta
      // due to a missing (force deleted) elements in the scene
      snapshot.elements,
      // we don't want to apply the `version` and `versionNonce` properties for history
      // as we always need to end up with a new version due to collaboration,
      // approaching each undo / redo as a new user action
      {
        excludedProperties: new Set(["version", "versionNonce"]),
        renderEnvironment,
      },
    );

    const [nextAppState, appStateContainsVisibleChange] = this.appState.applyTo(
      appState,
      nextElements,
    );

    const appliedVisibleChanges =
      elementsContainVisibleChange || appStateContainsVisibleChange;

    return [nextElements, nextAppState, appliedVisibleChanges];
  }

  /**
   * Overriding once to avoid type casting everywhere.
   */
  public static override calculate(
    prevSnapshot: StoreSnapshot,
    nextSnapshot: StoreSnapshot,
  ) {
    return super.calculate(prevSnapshot, nextSnapshot) as HistoryDelta;
  }

  /**
   * Overriding once to avoid type casting everywhere.
   */
  public static override inverse(delta: StoreDelta): HistoryDelta {
    return super.inverse(delta) as HistoryDelta;
  }

  /**
   * Overriding once to avoid type casting everywhere.
   */
  public static override applyLatestChanges(
    delta: StoreDelta,
    prevElements: SceneElementsMap,
    nextElements: SceneElementsMap,
    modifierOptions?: "deleted" | "inserted",
  ) {
    return super.applyLatestChanges(
      delta,
      prevElements,
      nextElements,
      modifierOptions,
    ) as HistoryDelta;
  }
}

export class HistoryChangedEvent {
  constructor(
    public readonly isUndoStackEmpty: boolean = true,
    public readonly isRedoStackEmpty: boolean = true,
  ) {}
}

export class History {
  public readonly onHistoryChangedEmitter = new Emitter<
    [HistoryChangedEvent]
  >();

  public readonly undoStack: HistoryDelta[] = [];
  public readonly redoStack: HistoryDelta[] = [];

  public get isUndoStackEmpty() {
    return this.undoStack.length === 0;
  }

  public get isRedoStackEmpty() {
    return this.redoStack.length === 0;
  }

  /**
   * An element whose creation was already recorded, and which is about to be
   * discarded again (see `foldNextRecordIntoCreationOf`).
   */
  private foldTarget: {
    elementId: string;
    /** the only other element the folded delta may touch */
    relatedElementId: string | null;
  } | null = null;

  constructor(private readonly store: Store) {}

  public clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.foldTarget = null;
  }

  /**
   * For an element that was created and recorded, then discarded before it
   * ever held anything (an empty label): the next recorded delta is folded
   * into the entry that created it, instead of becoming an entry of its own.
   * Otherwise redo would replay the creation and bring the element back, as
   * the discarding was never part of it.
   *
   * Falls back to a regular entry unless the last entry did create the
   * element and the delta touches nothing but it and `relatedElementId`
   * (the container whose `boundElements` pointed at it).
   */
  public foldNextRecordIntoCreationOf(
    elementId: string,
    relatedElementId: string | null = null,
  ) {
    this.foldTarget = { elementId, relatedElementId };
  }

  private tryFoldIntoLastEntry(delta: StoreDelta) {
    const target = this.foldTarget;
    this.foldTarget = null;
    const lastEntry = this.undoStack[this.undoStack.length - 1];

    if (!target || !lastEntry) {
      return false;
    }

    // entries on the stack are inversed, so a creation is a removal there
    if (!(target.elementId in lastEntry.elements.removed)) {
      return false;
    }

    const touchesOnlyTarget = [
      delta.elements.added,
      delta.elements.removed,
      delta.elements.updated,
    ].every((deltas) =>
      Object.keys(deltas).every(
        (id) => id === target.elementId || id === target.relatedElementId,
      ),
    );

    if (!touchesOnlyTarget) {
      return false;
    }

    // The element came and went within the entry that created it, so the
    // entry must not mention it at all: undoing or redoing it would otherwise
    // restore the element (it is already deleted in the scene).
    const { [target.elementId]: _discarded, ...removed } =
      lastEntry.elements.removed;
    const withoutReference = (partial: ElementPartial): ElementPartial =>
      partial.boundElements
        ? {
            ...partial,
            boundElements: partial.boundElements.filter(
              ({ id }) => id !== target.elementId,
            ),
          }
        : partial;

    if (target.relatedElementId && removed[target.relatedElementId]) {
      const { deleted, inserted } = removed[target.relatedElementId];
      removed[target.relatedElementId] = Delta.create(
        withoutReference(deleted),
        withoutReference(inserted),
      );
    }

    this.undoStack[this.undoStack.length - 1] = HistoryDelta.create(
      ElementsDelta.create(
        lastEntry.elements.added,
        removed,
        lastEntry.elements.updated,
      ),
      lastEntry.appState,
    ) as HistoryDelta;

    return true;
  }

  /**
   * Record a non-empty local durable increment, which will go into the undo stack..
   * Do not re-record history entries, which were already pushed to undo / redo stack, as part of history action.
   */
  public record(delta: StoreDelta) {
    if (delta.isEmpty() || delta instanceof HistoryDelta) {
      return;
    }

    if (this.tryFoldIntoLastEntry(delta)) {
      return;
    }

    // construct history entry, so once it's emitted, it's not recorded again
    const historyDelta = HistoryDelta.inverse(delta);

    this.undoStack.push(historyDelta);

    if (!historyDelta.elements.isEmpty()) {
      // don't reset redo stack on local appState changes,
      // as a simple click (unselect) could lead to losing all the redo entries
      // only reset on non empty elements changes!
      this.redoStack.length = 0;
    }

    this.onHistoryChangedEmitter.trigger(
      new HistoryChangedEvent(this.isUndoStackEmpty, this.isRedoStackEmpty),
    );
  }

  public undo<TAppState extends HistoryAppState>(
    elements: SceneElementsMap,
    appState: TAppState,
    /** measures the labels re-laid out after undoing (the host's, in the editor) */
    renderEnvironment?: RenderEnvironment,
  ) {
    return this.perform(
      elements,
      appState,
      () => History.pop(this.undoStack),
      (entry: HistoryDelta) => History.push(this.redoStack, entry),
      renderEnvironment,
    );
  }

  public redo<TAppState extends HistoryAppState>(
    elements: SceneElementsMap,
    appState: TAppState,
    /** measures the labels re-laid out after redoing (the host's, in the editor) */
    renderEnvironment?: RenderEnvironment,
  ) {
    return this.perform(
      elements,
      appState,
      () => History.pop(this.redoStack),
      (entry: HistoryDelta) => History.push(this.undoStack, entry),
      renderEnvironment,
    );
  }

  private perform<TAppState extends HistoryAppState>(
    elements: SceneElementsMap,
    appState: TAppState,
    pop: () => HistoryDelta | null,
    push: (entry: HistoryDelta) => void,
    renderEnvironment: RenderEnvironment | undefined,
  ): [SceneElementsMap, TAppState] | void {
    try {
      let historyDelta = pop();

      if (historyDelta === null) {
        return;
      }

      const action = CaptureUpdateAction.IMMEDIATELY;

      let prevSnapshot = this.store.snapshot;

      let nextElements = elements;
      let nextAppState = appState;
      let containsVisibleChange = false;

      // iterate through the history entries in case they result in no visible changes
      while (historyDelta) {
        try {
          [nextElements, nextAppState, containsVisibleChange] =
            historyDelta.applyTo(
              nextElements,
              nextAppState,
              prevSnapshot,
              renderEnvironment,
            );

          const prevElements = prevSnapshot.elements;
          const nextSnapshot = prevSnapshot.maybeClone(
            action,
            nextElements,
            nextAppState,
          );

          const change = StoreChange.create(prevSnapshot, nextSnapshot);
          const delta = HistoryDelta.applyLatestChanges(
            historyDelta,
            prevElements,
            nextElements,
          );

          if (!delta.isEmpty()) {
            // schedule immediate capture, so that it's emitted for the sync purposes
            this.store.scheduleMicroAction({
              action,
              change,
              delta,
            });

            historyDelta = delta;
          }

          prevSnapshot = nextSnapshot;
        } finally {
          push(historyDelta);
        }

        if (containsVisibleChange) {
          break;
        }

        historyDelta = pop();
      }

      return [nextElements, nextAppState];
    } finally {
      // trigger the history change event before returning completely
      // also trigger it just once, no need doing so on each entry
      this.onHistoryChangedEmitter.trigger(
        new HistoryChangedEvent(this.isUndoStackEmpty, this.isRedoStackEmpty),
      );
    }
  }

  private static pop(stack: HistoryDelta[]): HistoryDelta | null {
    if (!stack.length) {
      return null;
    }

    const entry = stack.pop();

    if (entry !== undefined) {
      return entry;
    }

    return null;
  }

  private static push(stack: HistoryDelta[], entry: HistoryDelta) {
    const inversedEntry = HistoryDelta.inverse(entry);
    return stack.push(inversedEntry);
  }
}
