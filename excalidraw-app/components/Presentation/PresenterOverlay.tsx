import clsx from "clsx";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { EVENT, KEYS, isWritableElement } from "@excalidraw/common";
import { getFrameLikeTitle } from "@excalidraw/element";
import { useExcalidrawAPI } from "@excalidraw/excalidraw";
import { Island } from "@excalidraw/excalidraw/components/Island";
import {
  chevronLeftIcon,
  chevronRight,
  fullscreenIcon,
  messageCircleIcon,
  playerStopFilledIcon,
} from "@excalidraw/excalidraw/components/icons";

import { useAtom } from "../../app-jotai";

import {
  exitPresentation,
  focusSlideInPresenter,
  presentationStateAtom,
  useSceneSlides,
} from "./presentationState";
import { getFramePresentationData } from "./presentationUtils";

import "./PresentationMode.scss";

export const PresenterOverlay = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const { frames } = useSceneSlides(excalidrawAPI);
  const [presentationState, setPresentationState] = useAtom(
    presentationStateAtom,
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const wasFullscreenRef = useRef(false);
  const manualFullscreenExitRef = useRef(false);
  const enteredZenModeRef = useRef(false);

  const [isFullscreen, setIsFullscreen] = useState(false);

  const { isPresenting, activeSlideId, showSpeakerNotes } = presentationState;

  const resolvedIndex = activeSlideId
    ? frames.findIndex((frame) => frame.id === activeSlideId)
    : -1;
  const activeIndex =
    frames.length === 0 ? -1 : resolvedIndex >= 0 ? resolvedIndex : 0;
  const activeSlide = activeIndex >= 0 ? frames[activeIndex] : null;

  const goToSlideIndex = useCallback(
    (index: number) => {
      if (!excalidrawAPI || index < 0 || index >= frames.length) {
        return;
      }
      const nextFrame = frames[index];
      setPresentationState((prev) => ({
        ...prev,
        activeSlideId: nextFrame.id,
      }));
      focusSlideInPresenter(excalidrawAPI, nextFrame, true);
    },
    [excalidrawAPI, frames, setPresentationState],
  );

  const toggleSpeakerNotes = useCallback(() => {
    setPresentationState((prev) => ({
      ...prev,
      showSpeakerNotes: !prev.showSpeakerNotes,
    }));
  }, [setPresentationState]);

  const toggleFullscreen = useCallback(() => {
    const ownerDocument = containerRef.current?.ownerDocument;
    if (!ownerDocument) {
      return;
    }

    if (ownerDocument.fullscreenElement) {
      manualFullscreenExitRef.current = true;
      ownerDocument.exitFullscreen?.().catch(() => {
        manualFullscreenExitRef.current = false;
      });
      return;
    }

    const host =
      (containerRef.current?.closest(
        ".excalidraw-app",
      ) as HTMLElement | null) ?? ownerDocument.documentElement;
    host?.requestFullscreen?.()?.catch(() => {});
  }, []);

  const handleExit = useCallback(() => {
    if (!excalidrawAPI) {
      return;
    }
    exitPresentation(excalidrawAPI, containerRef.current?.ownerDocument);
  }, [excalidrawAPI]);

  // Exit cleanly if all frames are deleted while presenting
  useEffect(() => {
    if (isPresenting && excalidrawAPI && frames.length === 0) {
      exitPresentation(excalidrawAPI, containerRef.current?.ownerDocument);
    }
  }, [isPresenting, excalidrawAPI, frames.length]);

  // Keep Presenter Mode in sync with browser fullscreen & Excalidraw Zen mode
  useEffect(() => {
    if (!isPresenting || !excalidrawAPI) {
      wasFullscreenRef.current = false;
      manualFullscreenExitRef.current = false;
      enteredZenModeRef.current = false;
      setIsFullscreen(false);
      return;
    }

    const ownerDocument = containerRef.current?.ownerDocument;
    const ownerWindow = ownerDocument?.defaultView;
    if (!ownerDocument || !ownerWindow) {
      return;
    }

    setIsFullscreen(Boolean(ownerDocument.fullscreenElement));
    if (ownerDocument.fullscreenElement) {
      wasFullscreenRef.current = true;
    }

    const handleFullscreenChange = () => {
      const activeFullscreen = Boolean(ownerDocument.fullscreenElement);
      setIsFullscreen(activeFullscreen);

      if (activeFullscreen) {
        wasFullscreenRef.current = true;
        if (activeSlide) {
          focusSlideInPresenter(excalidrawAPI, activeSlide, false);
        }
      } else if (wasFullscreenRef.current) {
        wasFullscreenRef.current = false;
        if (manualFullscreenExitRef.current) {
          manualFullscreenExitRef.current = false;
        } else {
          exitPresentation(excalidrawAPI, ownerDocument);
        }
      }
    };

    const unsubscribeScene = excalidrawAPI.onChange((_, appState) => {
      if (appState.zenModeEnabled) {
        enteredZenModeRef.current = true;
      } else if (enteredZenModeRef.current) {
        exitPresentation(excalidrawAPI, ownerDocument);
      }
    });

    ownerDocument.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => {
      ownerDocument.removeEventListener(
        "fullscreenchange",
        handleFullscreenChange,
      );
      unsubscribeScene();
    };
  }, [isPresenting, excalidrawAPI, activeSlide]);

  // Keyboard navigation while Presenter Mode is active
  useEffect(() => {
    if (!isPresenting || !excalidrawAPI) {
      return;
    }

    const ownerDocument = containerRef.current?.ownerDocument;
    const ownerWindow = ownerDocument?.defaultView;
    if (!ownerDocument || !ownerWindow) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (event.key === KEYS.ESCAPE) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        exitPresentation(excalidrawAPI, ownerDocument);
        return;
      }

      if (isWritableElement(event.target)) {
        return;
      }

      if (
        event.key === KEYS.ARROW_RIGHT ||
        event.key === KEYS.ARROW_DOWN ||
        event.key === "PageDown" ||
        event.key === KEYS.SPACE
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        goToSlideIndex(activeIndex + 1);
        return;
      }

      if (
        event.key === KEYS.ARROW_LEFT ||
        event.key === KEYS.ARROW_UP ||
        event.key === "PageUp"
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        goToSlideIndex(activeIndex - 1);
        return;
      }

      if (event.key === "Home") {
        event.preventDefault();
        event.stopPropagation();
        goToSlideIndex(0);
        return;
      }

      if (event.key === "End") {
        event.preventDefault();
        event.stopPropagation();
        goToSlideIndex(frames.length - 1);
        return;
      }

      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        event.stopPropagation();
        toggleSpeakerNotes();
        return;
      }

      if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopPropagation();
        toggleFullscreen();
      }

      if (event.key.toLowerCase() === "n") {
        console.log("N KEY DETECTED");
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        toggleSpeakerNotes();
        return;
      }
    };

    ownerWindow.addEventListener(EVENT.KEYDOWN, handleKeyDown, {
      capture: true,
    });

    return () => {
      ownerWindow.removeEventListener(EVENT.KEYDOWN, handleKeyDown, {
        capture: true,
      });
    };
  }, [
    isPresenting,
    excalidrawAPI,
    activeIndex,
    frames.length,
    goToSlideIndex,
    toggleSpeakerNotes,
    toggleFullscreen,
  ]);

  if (!isPresenting || !activeSlide) {
    return null;
  }

  const slideTitle = getFrameLikeTitle(activeSlide);
  const { notes } = getFramePresentationData(activeSlide);
  const hasNotes = Boolean(notes?.trim());

  return (
    <div
      ref={containerRef}
      className="presenter-overlay"
      data-testid="presenter-overlay"
    >
      {showSpeakerNotes && (
        <div data-testid="presenter-notes-card">
          <Island className="presenter-notes-card" padding={3}>
            <div className="presenter-notes-card__header">
              <span>Speaker notes</span>
              <span>{slideTitle}</span>
            </div>
            <div className="presenter-notes-card__body">
              {hasNotes ? (
                notes
              ) : (
                <span className="presenter-notes-card__empty">
                  No speaker notes for this slide.
                </span>
              )}
            </div>
          </Island>
        </div>
      )}

      <Island className="presenter-hud" padding={1}>
        <button
          type="button"
          className="presenter-hud__btn"
          data-testid="presenter-prev-btn"
          aria-label="Previous slide"
          title="Previous slide (←)"
          disabled={activeIndex <= 0}
          onClick={() => goToSlideIndex(activeIndex - 1)}
        >
          {chevronLeftIcon}
        </button>

        <div className="presenter-hud__status">
          <span
            className="presenter-hud__counter"
            data-testid="presenter-slide-counter"
          >
            {activeIndex + 1} / {frames.length}
          </span>
          <span className="presenter-hud__slide-title" title={slideTitle}>
            {slideTitle}
          </span>
        </div>

        <button
          type="button"
          className="presenter-hud__btn"
          data-testid="presenter-next-btn"
          aria-label="Next slide"
          title="Next slide (→)"
          disabled={activeIndex >= frames.length - 1}
          onClick={() => goToSlideIndex(activeIndex + 1)}
        >
          {chevronRight}
        </button>

        <div className="presenter-hud__divider" />

        <button
          type="button"
          className={clsx("presenter-hud__btn", {
            "presenter-hud__btn--active": showSpeakerNotes,
          })}
          data-testid="presenter-notes-toggle"
          aria-label="Toggle speaker notes"
          aria-pressed={showSpeakerNotes}
          title="Speaker notes (N)"
          onClick={toggleSpeakerNotes}
        >
          {messageCircleIcon}
          {hasNotes && <span className="presenter-hud__notes-dot" />}
        </button>

        <button
          type="button"
          className={clsx("presenter-hud__btn", {
            "presenter-hud__btn--active": isFullscreen,
          })}
          data-testid="presenter-fullscreen-toggle"
          aria-label="Toggle fullscreen"
          aria-pressed={isFullscreen}
          title="Fullscreen (F)"
          onClick={toggleFullscreen}
        >
          {fullscreenIcon}
        </button>

        <button
          type="button"
          className="presenter-hud__btn presenter-hud__btn--exit"
          data-testid="presenter-exit-btn"
          aria-label="Exit presentation"
          title="Exit presentation (Esc)"
          onClick={handleExit}
        >
          {playerStopFilledIcon}
          <span>Exit</span>
        </button>
      </Island>
    </div>
  );
};
