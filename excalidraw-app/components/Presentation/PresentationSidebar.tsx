import clsx from "clsx";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { KEYS, isWritableElement } from "@excalidraw/common";
import { getFrameLikeTitle } from "@excalidraw/element";
import { useExcalidrawAPI } from "@excalidraw/excalidraw";
import {
  DragDropIcon,
  PlusIcon,
  chevronDownIcon,
  chevronLeftIcon,
  chevronRight,
  messageCircleIcon,
  pencilIcon,
  playerPlayIcon,
  presentationIcon,
  upIcon,
} from "@excalidraw/excalidraw/components/icons";
import { CaptureUpdateAction } from "@excalidraw/history";

import type { ExcalidrawFrameLikeElement } from "@excalidraw/element/types";

import { useAtom } from "../../app-jotai";

import {
  focusSlideInEditor,
  presentationStateAtom,
  startPresentation,
  useSceneSlides,
} from "./presentationState";
import {
  appendSlideFrameToElements,
  buildRenamedFrameElements,
  buildReorderedFrameElements,
  buildUpdatedFrameNotesElements,
  createSlideFrameElement,
  getFramePresentationData,
  reorderSlideIds,
} from "./presentationUtils";

import "./PresentationMode.scss";

const NOTES_SAVE_DEBOUNCE_MS = 300;

export const PresentationSidebar = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const { frames, childCounts } = useSceneSlides(excalidrawAPI);
  const [presentationState, setPresentationState] = useAtom(
    presentationStateAtom,
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const notesTimerRef = useRef<number | null>(null);
  const pendingNotesRef = useRef<{ slideId: string; notes: string } | null>(
    null,
  );

  const [draggedSlideId, setDraggedSlideId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    slideId: string;
    position: "before" | "after";
  } | null>(null);

  const [editingSlideId, setEditingSlideId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");

  const resolvedIndex = presentationState.activeSlideId
    ? frames.findIndex((frame) => frame.id === presentationState.activeSlideId)
    : -1;
  const activeIndex =
    frames.length === 0 ? -1 : resolvedIndex >= 0 ? resolvedIndex : 0;
  const activeSlide = activeIndex >= 0 ? frames[activeIndex] : null;
  const activeSlideNotes = activeSlide
    ? getFramePresentationData(activeSlide).notes ?? ""
    : "";

  const [notesDraft, setNotesDraft] = useState(activeSlideNotes);
  const [isNotesFocused, setIsNotesFocused] = useState(false);

  const commitNotes = useCallback(
    (slideId: string, notes: string) => {
      if (!excalidrawAPI || excalidrawAPI.isDestroyed) {
        return;
      }
      const currentElements = excalidrawAPI.getSceneElementsIncludingDeleted();
      const nextElements = buildUpdatedFrameNotesElements(
        currentElements,
        slideId,
        notes,
      );
      if (nextElements.some((el, idx) => el !== currentElements[idx])) {
        excalidrawAPI.updateScene({
          elements: nextElements,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      }
    },
    [excalidrawAPI],
  );

  const flushPendingNotes = useCallback(() => {
    if (notesTimerRef.current !== null) {
      const ownerWindow = rootRef.current?.ownerDocument.defaultView;
      ownerWindow?.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    if (pendingNotesRef.current) {
      const { slideId, notes } = pendingNotesRef.current;
      pendingNotesRef.current = null;
      commitNotes(slideId, notes);
    }
  }, [commitNotes]);

  useEffect(() => {
    return () => {
      flushPendingNotes();
    };
  }, [flushPendingNotes]);

  useEffect(() => {
    if (!isNotesFocused) {
      setNotesDraft(activeSlideNotes);
    }
  }, [activeSlide?.id, activeSlideNotes, isNotesFocused]);

  useEffect(() => {
    if (editingSlideId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [editingSlideId]);

  const selectSlide = useCallback(
    (frame: ExcalidrawFrameLikeElement) => {
      flushPendingNotes();
      setPresentationState((prev) => ({
        ...prev,
        activeSlideId: frame.id,
      }));
      if (excalidrawAPI) {
        focusSlideInEditor(excalidrawAPI, frame, true);
      }
    },
    [excalidrawAPI, flushPendingNotes, setPresentationState],
  );

  const goToSlideIndex = useCallback(
    (index: number) => {
      if (index < 0 || index >= frames.length) {
        return;
      }
      selectSlide(frames[index]);
    },
    [frames, selectSlide],
  );

  const commitReorderedSlides = useCallback(
    (orderedFrameIds: readonly string[]) => {
      if (!excalidrawAPI) {
        return;
      }
      const nextElements = buildReorderedFrameElements(
        excalidrawAPI.getSceneElementsIncludingDeleted(),
        orderedFrameIds,
      );
      excalidrawAPI.updateScene({
        elements: nextElements,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },
    [excalidrawAPI],
  );

  const moveSlide = useCallback(
    (fromIndex: number, toIndex: number) => {
      const nextIds = reorderSlideIds(
        frames.map((frame) => frame.id),
        fromIndex,
        toIndex,
      );
      commitReorderedSlides(nextIds);
    },
    [commitReorderedSlides, frames],
  );

  const handleAddSlide = () => {
    if (!excalidrawAPI) {
      return;
    }
    flushPendingNotes();
    const allElements = excalidrawAPI.getSceneElementsIncludingDeleted();
    const newFrame = createSlideFrameElement(
      allElements,
      excalidrawAPI.getAppState(),
    );
    const nextElements = appendSlideFrameToElements(allElements, newFrame);

    excalidrawAPI.updateScene({
      elements: nextElements,
      appState: {
        selectedElementIds: { [newFrame.id]: true },
      },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });

    setPresentationState((prev) => ({
      ...prev,
      activeSlideId: newFrame.id,
    }));
    focusSlideInEditor(excalidrawAPI, newFrame, true);
  };

  const handleStartPresentation = () => {
    if (!excalidrawAPI || frames.length === 0) {
      return;
    }
    flushPendingNotes();
    const fullscreenHost = rootRef.current?.closest(
      ".excalidraw-app",
    ) as HTMLElement | null;
    startPresentation(excalidrawAPI, activeSlide?.id, fullscreenHost);
  };

  const startRenamingSlide = (frame: ExcalidrawFrameLikeElement) => {
    setEditingSlideId(frame.id);
    setTitleDraft(getFrameLikeTitle(frame));
  };

  const commitSlideRename = () => {
    if (!editingSlideId || !excalidrawAPI) {
      setEditingSlideId(null);
      return;
    }
    const targetId = editingSlideId;
    setEditingSlideId(null);

    const currentElements = excalidrawAPI.getSceneElementsIncludingDeleted();
    const nextElements = buildRenamedFrameElements(
      currentElements,
      targetId,
      titleDraft,
    );
    if (nextElements.some((el, idx) => el !== currentElements[idx])) {
      excalidrawAPI.updateScene({
        elements: nextElements,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    }
  };

  const handleNotesChange = (value: string) => {
    setNotesDraft(value);
    if (!activeSlide) {
      return;
    }
    pendingNotesRef.current = { slideId: activeSlide.id, notes: value };
    const ownerWindow = rootRef.current?.ownerDocument.defaultView;
    if (notesTimerRef.current !== null) {
      ownerWindow?.clearTimeout(notesTimerRef.current);
    }
    if (ownerWindow) {
      notesTimerRef.current = ownerWindow.setTimeout(() => {
        flushPendingNotes();
      }, NOTES_SAVE_DEBOUNCE_MS);
    }
  };

  const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isWritableElement(event.target)) {
      return;
    }
    if (event.key === KEYS.ARROW_UP || event.key === KEYS.ARROW_LEFT) {
      event.preventDefault();
      event.stopPropagation();
      goToSlideIndex(activeIndex - 1);
      return;
    }
    if (event.key === KEYS.ARROW_DOWN || event.key === KEYS.ARROW_RIGHT) {
      event.preventDefault();
      event.stopPropagation();
      goToSlideIndex(activeIndex + 1);
      return;
    }
    if (event.key === KEYS.ENTER && event.target === event.currentTarget) {
      event.preventDefault();
      handleStartPresentation();
    }
  };

  const handleDragStart = (
    event: React.DragEvent<HTMLDivElement>,
    frameId: string,
  ) => {
    setDraggedSlideId(frameId);
    event.dataTransfer?.setData("text/plain", frameId);
  };

  const handleDragOver = (
    event: React.DragEvent<HTMLDivElement>,
    targetId: string,
  ) => {
    event.preventDefault();
    if (draggedSlideId === targetId) {
      setDropTarget(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const position: "before" | "after" =
      rect.height > 0 && event.clientY - rect.top >= rect.height / 2
        ? "after"
        : "before";
    setDropTarget({ slideId: targetId, position });
  };

  const handleDrop = (
    event: React.DragEvent<HTMLDivElement>,
    targetId: string,
  ) => {
    event.preventDefault();
    const sourceId =
      draggedSlideId || event.dataTransfer?.getData("text/plain") || null;
    const position = dropTarget?.position ?? "before";
    setDraggedSlideId(null);
    setDropTarget(null);

    if (!sourceId || sourceId === targetId) {
      return;
    }

    const currentIds = frames.map((frame) => frame.id);
    const fromIndex = currentIds.indexOf(sourceId);
    const targetIndex = currentIds.indexOf(targetId);
    if (fromIndex === -1 || targetIndex === -1) {
      return;
    }

    let insertIndex = position === "after" ? targetIndex + 1 : targetIndex;
    if (fromIndex < insertIndex) {
      insertIndex -= 1;
    }
    if (fromIndex === insertIndex) {
      return;
    }

    commitReorderedSlides(reorderSlideIds(currentIds, fromIndex, insertIndex));
  };

  const handleDragEnd = () => {
    setDraggedSlideId(null);
    setDropTarget(null);
  };

  return (
    <div
      ref={rootRef}
      className="presentation-sidebar"
      data-testid="presentation-sidebar"
    >
      <div className="presentation-sidebar__toolbar">
        <div className="presentation-sidebar__title-group">
          <h3 className="presentation-sidebar__heading">Slides</h3>
          <span
            className="presentation-sidebar__count"
            data-testid="presentation-slide-count"
          >
            {frames.length > 0
              ? `${activeIndex + 1} / ${frames.length}`
              : "0 slides"}
          </span>
        </div>

        <div className="presentation-sidebar__actions">
          <button
            type="button"
            className="presentation-sidebar__icon-btn"
            data-testid="presentation-add-slide"
            title="Add slide frame"
            aria-label="Add slide frame"
            onClick={handleAddSlide}
          >
            {PlusIcon}
          </button>
          <button
            type="button"
            className="presentation-sidebar__present-btn"
            data-testid="presentation-start-btn"
            disabled={frames.length === 0}
            onClick={handleStartPresentation}
          >
            {playerPlayIcon}
            <span>Present</span>
          </button>
        </div>
      </div>

      {frames.length === 0 ? (
        <div
          className="presentation-sidebar__empty"
          data-testid="presentation-empty"
        >
          <div className="presentation-sidebar__empty-icon" aria-hidden="true">
            {presentationIcon}
          </div>
          <p className="presentation-sidebar__empty-title">No slides yet</p>
          <p className="presentation-sidebar__empty-desc">
            Frames on your canvas become slides. Create your first slide frame
            or draw frames with the Frame tool (F).
          </p>
          <button
            type="button"
            className="presentation-sidebar__present-btn"
            data-testid="presentation-create-first-slide"
            onClick={handleAddSlide}
          >
            {PlusIcon}
            <span>Create first slide</span>
          </button>
        </div>
      ) : (
        <>
          <div className="presentation-sidebar__nav-bar">
            <div className="presentation-sidebar__nav-buttons">
              <button
                type="button"
                className="presentation-sidebar__icon-btn"
                data-testid="presentation-sidebar-prev"
                aria-label="Previous slide"
                title="Previous slide"
                disabled={activeIndex <= 0}
                onClick={() => goToSlideIndex(activeIndex - 1)}
              >
                {chevronLeftIcon}
              </button>
              <button
                type="button"
                className="presentation-sidebar__icon-btn"
                data-testid="presentation-sidebar-next"
                aria-label="Next slide"
                title="Next slide"
                disabled={activeIndex >= frames.length - 1}
                onClick={() => goToSlideIndex(activeIndex + 1)}
              >
                {chevronRight}
              </button>
            </div>
            <span className="presentation-sidebar__shortcut-hint">
              Drag to reorder · ↑/↓ navigate
            </span>
          </div>

          <div
            className="presentation-sidebar__list"
            role="listbox"
            tabIndex={0}
            aria-label="Presentation slides"
            onKeyDown={handleListKeyDown}
          >
            {frames.map((frame, index) => {
              const isActive = activeSlide?.id === frame.id;
              const isEditing = editingSlideId === frame.id;
              const title = getFrameLikeTitle(frame);
              const { notes } = getFramePresentationData(frame);
              const itemCount = childCounts.get(frame.id) ?? 0;

              return (
                <div
                  key={frame.id}
                  role="option"
                  aria-selected={isActive}
                  data-testid={`presentation-slide-item-${index}`}
                  data-slide-id={frame.id}
                  draggable={!isEditing}
                  onDragStart={(event) => handleDragStart(event, frame.id)}
                  onDragOver={(event) => handleDragOver(event, frame.id)}
                  onDrop={(event) => handleDrop(event, frame.id)}
                  onDragEnd={handleDragEnd}
                  onClick={() => {
                    if (!isEditing) {
                      selectSlide(frame);
                    }
                  }}
                  className={clsx("presentation-sidebar__slide", {
                    "presentation-sidebar__slide--active": isActive,
                    "presentation-sidebar__slide--dragging":
                      draggedSlideId === frame.id,
                    "presentation-sidebar__slide--drop-before":
                      dropTarget?.slideId === frame.id &&
                      dropTarget.position === "before",
                    "presentation-sidebar__slide--drop-after":
                      dropTarget?.slideId === frame.id &&
                      dropTarget.position === "after",
                  })}
                >
                  <span
                    className="presentation-sidebar__drag-handle"
                    aria-hidden="true"
                    title="Drag to reorder"
                  >
                    {DragDropIcon}
                  </span>

                  <span className="presentation-sidebar__slide-index">
                    {index + 1}
                  </span>

                  <div className="presentation-sidebar__slide-body">
                    {isEditing ? (
                      <input
                        ref={renameInputRef}
                        type="text"
                        className="presentation-sidebar__slide-title-input"
                        data-testid="presentation-slide-rename-input"
                        value={titleDraft}
                        aria-label="Slide title"
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => setTitleDraft(event.target.value)}
                        onBlur={commitSlideRename}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === KEYS.ENTER) {
                            event.preventDefault();
                            commitSlideRename();
                          } else if (event.key === KEYS.ESCAPE) {
                            event.preventDefault();
                            setEditingSlideId(null);
                          }
                        }}
                      />
                    ) : (
                      <span
                        className="presentation-sidebar__slide-title"
                        onDoubleClick={(event) => {
                          event.stopPropagation();
                          startRenamingSlide(frame);
                        }}
                        title={title}
                      >
                        {title}
                      </span>
                    )}

                    <div className="presentation-sidebar__slide-meta">
                      <span>
                        {itemCount} {itemCount === 1 ? "item" : "items"}
                      </span>
                      {notes?.trim() && (
                        <span
                          className="presentation-sidebar__notes-badge"
                          title="Has speaker notes"
                        >
                          {messageCircleIcon}
                          <span>Notes</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div
                    className="presentation-sidebar__slide-controls"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="presentation-sidebar__slide-control-btn"
                      data-testid={`presentation-rename-slide-${index}`}
                      aria-label={`Rename ${title}`}
                      title="Rename slide"
                      onClick={() => startRenamingSlide(frame)}
                    >
                      {pencilIcon}
                    </button>
                    <button
                      type="button"
                      className="presentation-sidebar__slide-control-btn"
                      data-testid={`presentation-move-up-${index}`}
                      aria-label={`Move ${title} up`}
                      title="Move up"
                      disabled={index === 0}
                      onClick={() => moveSlide(index, index - 1)}
                    >
                      {upIcon}
                    </button>
                    <button
                      type="button"
                      className="presentation-sidebar__slide-control-btn"
                      data-testid={`presentation-move-down-${index}`}
                      aria-label={`Move ${title} down`}
                      title="Move down"
                      disabled={index === frames.length - 1}
                      onClick={() => moveSlide(index, index + 1)}
                    >
                      {chevronDownIcon}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {activeSlide && (
            <div className="presentation-sidebar__notes-section">
              <div className="presentation-sidebar__notes-header">
                <label
                  htmlFor="presentation-speaker-notes"
                  className="presentation-sidebar__notes-label"
                >
                  Speaker notes
                </label>
                <span className="presentation-sidebar__notes-slide-name">
                  {getFrameLikeTitle(activeSlide)}
                </span>
              </div>
              <textarea
                id="presentation-speaker-notes"
                data-testid="presentation-speaker-notes"
                className="presentation-sidebar__notes-textarea"
                placeholder="Add speaker notes for this slide..."
                value={notesDraft}
                onFocus={() => setIsNotesFocused(true)}
                onBlur={() => {
                  setIsNotesFocused(false);
                  flushPendingNotes();
                }}
                onChange={(event) => handleNotesChange(event.target.value)}
                onKeyDown={(event) => {
                  // Prevent canvas shortcuts while typing speaker notes
                  event.stopPropagation();
                  event.nativeEvent.stopImmediatePropagation();
                }}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
};
