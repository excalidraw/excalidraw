import { useEffect } from "react";

const isOverKidsModeUI = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest(".kids-ui");

/**
 * Keeps the page in place, so that kids can't lose their drawing off-screen.
 *
 * Only one pointer draws at a time and the others are ignored. The editor thus
 * never sees a two-finger gesture, and a hand resting on the screen doesn't
 * interrupt a stroke.
 *
 * Listens on window in the capture phase, i.e. before the editor.
 */
export const useKidsModePageLock = () => {
  useEffect(() => {
    let active: { id: number; type: string } | null = null;
    const ignored = new Set<number>();

    const onPointerDown = (event: PointerEvent) => {
      ignored.delete(event.pointerId);
      if (isOverKidsModeUI(event.target)) {
        return;
      }
      const isPanButton = event.pointerType === "mouse" && event.button > 0;
      const isExtraPointer =
        active !== null &&
        active.id !== event.pointerId &&
        // the pen wins over a resting hand
        event.pointerType !== "pen" &&
        // a new primary pointer means that the last one is gone, even if its
        // pointerup never came
        !(event.isPrimary && event.pointerType === active.type);

      if (isPanButton || isExtraPointer) {
        // a mouse has a single id for all of its buttons, and may be drawing
        if (isExtraPointer) {
          ignored.add(event.pointerId);
        }
        event.stopPropagation();
        return;
      }
      active = { id: event.pointerId, type: event.pointerType };
    };

    const onPointerMove = (event: PointerEvent) => {
      if (ignored.has(event.pointerId)) {
        event.stopPropagation();
      }
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (ignored.delete(event.pointerId)) {
        event.stopPropagation();
      } else if (active?.id === event.pointerId) {
        active = null;
      }
    };

    // wheel and trackpad scrolling, and Safari's own pinch events
    const block = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };

    const controller = new AbortController();
    const options = {
      capture: true,
      passive: false,
      signal: controller.signal,
    };
    window.addEventListener("pointerdown", onPointerDown, options);
    window.addEventListener("pointermove", onPointerMove, options);
    window.addEventListener("pointerup", onPointerEnd, options);
    window.addEventListener("pointercancel", onPointerEnd, options);
    for (const type of [
      "wheel",
      "gesturestart",
      "gesturechange",
      "gestureend",
    ]) {
      window.addEventListener(type, block, options);
    }
    return () => controller.abort();
  }, []);
};
