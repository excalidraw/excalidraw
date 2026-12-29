import { useLayoutEffect, useRef } from "react";

import type React from "react";

// Actions which don't apply stay rendered, but hidden, and can't be focused.
// Told by their class, as computing styles on each render is slow
const CONTROLS =
  "button:not(:disabled, [hidden], .ToolIcon_type_button--hide), input[type=radio]:not(:disabled)";

const isSelected = (control: HTMLElement) =>
  control.matches(".active, :checked");

export const isRadio = (control: HTMLElement) =>
  control instanceof HTMLInputElement && control.type === "radio";

/**
 * Keeps a single Tab stop among the buttons and radios inside an element:
 * the one last focused, else the selected one, else the first. Tabbing back
 * in lands on the selected one. How focus moves between them is left to the
 * caller (see `useArrowKeyGroup`).
 *
 * Sets `tabIndex` on the controls directly, as they're often rendered by
 * actions which the group doesn't own. So don't set it on them yourself.
 */
export const useRovingTabIndex = <T extends HTMLElement>() => {
  const ref = useRef<T>(null);
  const focusedRef = useRef<EventTarget | null>(null);
  // a control pressed with a pointer leaves the arrows to the canvas
  const isPointerFocusRef = useRef(false);

  const getControls = () =>
    Array.from(
      ref.current?.querySelectorAll<HTMLElement>(CONTROLS) ?? [],
    ).filter(
      // an open picker handles its own keys
      (control) =>
        !ref.current!.contains(control.closest('[role="dialog"]') ?? null),
    );

  const updateTabStop = () => {
    const controls = getControls();
    const stop =
      controls.find((control) => control === focusedRef.current) ??
      controls.find(isSelected) ??
      controls[0];
    controls.forEach((control) => {
      control.tabIndex = control === stop ? 0 : -1;
    });
  };

  useLayoutEffect(updateTabStop);

  return {
    getControls,
    /** whether the control focused in the group was pressed with a pointer */
    isPointerFocus: () => isPointerFocusRef.current,
    /** to spread on the element holding the controls */
    props: {
      ref,
      onPointerDownCapture: () => {
        isPointerFocusRef.current = true;
      },
      onFocus: (event: React.FocusEvent<T>) => {
        focusedRef.current = event.target;
        updateTabStop();
      },
      onBlur: (event: React.FocusEvent<T>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          isPointerFocusRef.current = false;
          focusedRef.current = null;
          updateTabStop();
        }
      },
    },
  };
};
