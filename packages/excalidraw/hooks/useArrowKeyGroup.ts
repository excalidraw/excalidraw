import { KEYS } from "@excalidraw/common";

import { isRadio, useRovingTabIndex } from "./useRovingTabIndex";

import type React from "react";

export type ArrowKeyGroupName =
  | { label: string; labelledBy?: never }
  | { labelledBy: string; label?: never };

/**
 * Makes the buttons and radios inside the element a toolbar: a single Tab
 * stop, moved through with the arrow keys, Home and End. Moving doesn't
 * activate them, that's left to Enter and Space, so stepping through styles
 * doesn't apply each one (nor add an undo step for it).
 *
 * Spread the returned props on the element that holds the controls.
 */
export const useArrowKeyGroup = <T extends HTMLElement>(
  name: ArrowKeyGroupName,
) => {
  const { getControls, isPointerFocus, props } = useRovingTabIndex<T>();

  return {
    ...props,
    role: "toolbar",
    "aria-label": name.label,
    "aria-labelledby": name.labelledBy,
    "data-arrow-group": "",
    onKeyDown: (event: React.KeyboardEvent<T>) => {
      const controls = getControls();
      const index = controls.indexOf(event.target as HTMLElement);
      if (
        index === -1 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
      const control = controls[index];
      // Radios keep their arrows however they were focused, as they did
      // before (the browser's own arrows would check the next radio, though)
      if (isPointerFocus() && !isRadio(control)) {
        return;
      }
      // radios don't press on Enter by themselves
      if (event.key === KEYS.ENTER && isRadio(control)) {
        event.preventDefault();
        control.click();
        return;
      }
      const isRTL = getComputedStyle(event.currentTarget).direction === "rtl";
      const step = (offset: number) =>
        (index + offset + controls.length) % controls.length;
      const nextIndex = {
        [KEYS.ARROW_LEFT]: step(isRTL ? 1 : -1),
        [KEYS.ARROW_RIGHT]: step(isRTL ? -1 : 1),
        [KEYS.ARROW_UP]: step(-1),
        [KEYS.ARROW_DOWN]: step(1),
        Home: 0,
        End: controls.length - 1,
      }[event.key];
      if (nextIndex !== undefined) {
        // also keeps the browser from checking the radio it moves to
        event.preventDefault();
        event.stopPropagation();
        controls[nextIndex].focus();
      }
    },
  };
};
