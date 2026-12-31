import { exportScene, useExcalidrawAPI } from "@excalidraw/excalidraw";
import { FilledButton } from "@excalidraw/excalidraw/components/FilledButton";
import {
  chevronRight,
  CloseIcon,
  playerPlayIcon,
} from "@excalidraw/excalidraw/components/icons";
import { useUIAppState } from "@excalidraw/excalidraw/context/ui-appState";
import { KEYS } from "@excalidraw/common";
import { getFrameLikeElements, getFrameLikeTitle } from "@excalidraw/element";
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  ExcalidrawFrameLikeElement,
  NonDeleted,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { atom, useAtom, useSetAtom } from "../app-jotai";

import "./Presentation.scss";

type Slide = NonDeleted<ExcalidrawFrameLikeElement>;

const presentationAtom = atom<{
  slides: readonly Slide[];
  elements: readonly NonDeletedExcalidrawElement[];
  index: number;
} | null>(null);

/** Frames in reading order: rows top to bottom, each left to right. */
export const getSlides = (
  elements: readonly NonDeletedExcalidrawElement[],
): Slide[] => {
  const rows: Slide[][] = [];
  const frames = (getFrameLikeElements(elements) as Slide[]).sort(
    (a, b) => a.y - b.y,
  );
  for (const frame of frames) {
    const row = rows[rows.length - 1];
    // same row if it starts above the middle of the row's topmost frame
    if (row && frame.y < row[0].y + row[0].height / 2) {
      row.push(frame);
    } else {
      rows.push([frame]);
    }
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
};

export const PresentationPanel = () => {
  const excalidrawAPI = useExcalidrawAPI();
  const setPresentation = useSetAtom(presentationAtom);
  const [slides, setSlides] = useState<Slide[]>([]);

  useEffect(() => {
    if (!excalidrawAPI) {
      return;
    }
    const refresh = () =>
      setSlides(getSlides(excalidrawAPI.getSceneElements()));
    refresh();
    return excalidrawAPI.onChange(refresh);
  }, [excalidrawAPI]);

  const start = (index: number) => {
    if (excalidrawAPI) {
      const elements = excalidrawAPI.getSceneElements();
      setPresentation({ slides: getSlides(elements), elements, index });
    }
  };

  return (
    <div className="presentation-panel">
      <h3>Trình chiếu ({slides.length})</h3>
      <FilledButton
        label="Bắt đầu trình chiếu"
        icon={playerPlayIcon}
        disabled={!slides.length}
        onClick={() => start(0)}
      />
      {slides.length ? (
        <>
          <p>
            Mỗi khung là một slide, xếp theo vị trí trên bản vẽ: trái sang phải,
            trên xuống dưới. Bấm vào slide để chiếu từ đó.
          </p>
          <ol className="presentation-panel__slides">
            {slides.map((slide, index) => (
              <li key={slide.id}>
                <button type="button" onClick={() => start(index)}>
                  <span>{index + 1}</span>
                  {getFrameLikeTitle(slide)}
                </button>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p>
          Chưa có slide nào. Nhấn <kbd>F</kbd> rồi kéo trên bản vẽ để tạo khung,
          mỗi khung sẽ là một slide.
        </p>
      )}
    </div>
  );
};

export const PresentationOverlay = () => {
  const [presentation] = useAtom(presentationAtom);
  return presentation ? <Slideshow {...presentation} /> : null;
};

const Slideshow = ({
  slides,
  elements,
  index: initialIndex,
}: {
  slides: readonly Slide[];
  elements: readonly NonDeletedExcalidrawElement[];
  index: number;
}) => {
  const excalidrawAPI = useExcalidrawAPI();
  const { theme, viewBackgroundColor } = useUIAppState();
  const setPresentation = useSetAtom(presentationAtom);
  const [index, setIndex] = useState(initialIndex);
  const [error, setError] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const slideRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setPresentation(null), [setPresentation]);
  const go = useCallback(
    (next: number) => setIndex(Math.min(Math.max(next, 0), slides.length - 1)),
    [slides.length],
  );

  useEffect(() => {
    let isCurrent = true;
    exportScene({
      type: "svg",
      data: {
        elements,
        appState: { viewBackgroundColor },
        files: excalidrawAPI?.getFiles(),
      },
      config: {
        exportingFrame: slides[index],
        padding: 0,
        theme,
        // the editor has them loaded already
        skipInliningFonts: true,
      },
    })
      .then((svg) => {
        if (isCurrent) {
          svg.setAttribute("width", "100%");
          svg.setAttribute("height", "100%");
          slideRef.current?.replaceChildren(svg);
          setError(false);
        }
      })
      .catch((error) => {
        console.error("Failed to render slide", error);
        if (isCurrent) {
          slideRef.current?.replaceChildren();
          setError(true);
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [excalidrawAPI, elements, slides, index, theme, viewBackgroundColor]);

  useEffect(() => {
    const overlay = overlayRef.current!;
    const { ownerDocument } = overlay;
    const previouslyFocused = ownerDocument.activeElement;
    overlay.focus();

    // may be unsupported (iPhone) or denied: the overlay still fills the page
    overlay.requestFullscreen?.().catch(() => {});

    const onFullscreenChange = () => {
      if (!ownerDocument.fullscreenElement) {
        close();
      }
    };
    ownerDocument.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      ownerDocument.removeEventListener("fullscreenchange", onFullscreenChange);
      (previouslyFocused as HTMLElement | null)?.focus?.();
    };
  }, [close]);

  useEffect(() => {
    const overlay = overlayRef.current!;
    const ownerWindow = overlay.ownerDocument.defaultView!;

    // capturing, so that no key reaches the editor behind
    const onKeyDown = (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const buttons = Array.from(overlay.querySelectorAll("button"));
      const focused = buttons.indexOf(event.target as HTMLButtonElement);

      switch (event.key) {
        case KEYS.ESCAPE:
          close();
          break;
        case KEYS.ENTER:
        case KEYS.SPACE:
          if (focused > -1) {
            // let the button be pressed
            return;
          }
          go(index + 1);
          break;
        case KEYS.ARROW_RIGHT:
        case KEYS.ARROW_DOWN:
        case KEYS.PAGE_DOWN:
          go(index + 1);
          break;
        case KEYS.ARROW_LEFT:
        case KEYS.ARROW_UP:
        case KEYS.PAGE_UP:
          go(index - 1);
          break;
        case "Home":
          go(0);
          break;
        case "End":
          go(slides.length - 1);
          break;
        case KEYS.TAB: {
          // keep the focus inside
          const step = event.shiftKey ? -1 : 1;
          const next =
            focused < 0 && event.shiftKey
              ? buttons.length - 1
              : (focused + step + buttons.length) % buttons.length;
          buttons[next].focus();
          break;
        }
        default:
          return;
      }
      event.preventDefault();
    };
    ownerWindow.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      ownerWindow.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [close, go, index, slides.length]);

  return (
    <div
      ref={overlayRef}
      className="presentation-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Trình chiếu"
      tabIndex={-1}
      data-prevent-outside-click
    >
      <div
        ref={slideRef}
        className="presentation-overlay__slide"
        onClick={() => go(index + 1)}
      />
      {error && (
        <div className="presentation-overlay__error" role="alert">
          Không hiển thị được slide này.
        </div>
      )}
      <div className="presentation-overlay__controls">
        {/* aria-disabled rather than disabled, which would drop the focus */}
        <button
          type="button"
          className="presentation-overlay__previous"
          title="Slide trước (←)"
          aria-disabled={index === 0}
          onClick={() => go(index - 1)}
        >
          {chevronRight}
        </button>
        <span role="status">
          {index + 1} / {slides.length}
        </span>
        <button
          type="button"
          title="Slide sau (→)"
          aria-disabled={index === slides.length - 1}
          onClick={() => go(index + 1)}
        >
          {chevronRight}
        </button>
        <button type="button" title="Thoát (Esc)" onClick={close}>
          {CloseIcon}
        </button>
      </div>
    </div>
  );
};
