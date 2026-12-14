import { useLayoutEffect } from "react";

const FLOOR_VAR = "--exc-footer-floor";

/**
 * With a bottom-docked toolbar, keeps room for the host's `<Footer>` content
 * in the footer band's end column (`.exc-region-bottom-end`), beside the
 * bottom-right controls.
 *
 * The footer slot (`.exc-region-bottom-center`) is a size container, so the
 * grid can't size its track from its content. This measures the content —
 * rendered at its own width there (`width: max-content`), so the width
 * doesn't depend on the track — and sets it as the track's minimum
 * (`--exc-footer-floor`).
 *
 * Inert where layout isn't measurable (no ResizeObserver, zero sizes —
 * e.g. jsdom).
 *
 * @param regionsRef the `.exc-regions` element
 */
export const useFooterFloor = (
  regionsRef: React.RefObject<HTMLElement | null>,
  enabled: boolean,
) => {
  useLayoutEffect(() => {
    const end = regionsRef.current?.querySelector<HTMLElement>(
      ".exc-region-bottom-end",
    );
    const slot = end?.querySelector<HTMLElement>(".exc-region-bottom-center");
    const win = end?.ownerDocument.defaultView;
    if (!enabled || !end || !slot || !win?.ResizeObserver) {
      return;
    }

    const update = () => {
      let floor = 0;
      for (const child of slot.children) {
        const style = win.getComputedStyle(child);
        floor = Math.max(
          floor,
          child.getBoundingClientRect().width +
            (parseFloat(style.marginInlineStart) || 0) +
            (parseFloat(style.marginInlineEnd) || 0),
        );
      }
      const value = `${Math.ceil(floor)}px`;
      if (end.style.getPropertyValue(FLOOR_VAR) !== value) {
        end.style.setProperty(FLOOR_VAR, value);
      }
    };

    let frame = 0;
    // deferred, so that reacting to a resize can't trip the ResizeObserver
    // loop limit
    const observer = new win.ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    });
    const observeChildren = () => {
      observer.disconnect();
      for (const child of slot.children) {
        observer.observe(child);
      }
      update();
    };
    // the footer content is tunneled in, and may come and go
    const mutations = new win.MutationObserver(observeChildren);
    mutations.observe(slot, { childList: true });
    observeChildren();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      mutations.disconnect();
      end.style.removeProperty(FLOOR_VAR);
    };
  }, [regionsRef, enabled]);
};
