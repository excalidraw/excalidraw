import clsx from "clsx";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { CLASSES, EVENT, KEYS } from "@excalidraw/common";

import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";

import { useCallbackRefState } from "../../hooks/useCallbackRefState";
import { useOutsideClick } from "../../hooks/useOutsideClick";
import { useStable } from "../../hooks/useStable";
import { useEditorInterface, useExcalidrawContainer } from "../App.context";
import { Island } from "../Island";
import Stack from "../Stack";

import { DropdownMenuContentPropsContext } from "./common";

const MENU_CONTROLS = '[role^="menuitem"], button, a[href], input, select';

/**
 * What the arrows move between in a menu: its items, and one control per
 * other row (its Tab stop), leaving out those in submenus and popups.
 */
export const getMenuRowControls = (menu: HTMLElement) =>
  Array.from(menu.querySelectorAll<HTMLElement>(MENU_CONTROLS)).filter(
    (control) =>
      !control.matches(":disabled") &&
      control.closest('[role="menu"], [role="dialog"]') === menu &&
      (control.matches('[role^="menuitem"]') || control.tabIndex >= 0),
  );

/**
 * Radix's arrow keys only reach menu items. This also moves them through the
 * other rows, e.g. the theme and language, without changing their value.
 * Handles submenus too, as their events reach the menu they're in.
 */
const handleMenuArrowKeys = (event: React.KeyboardEvent) => {
  const target = event.target as HTMLElement;
  const menu = target.closest<HTMLElement>('[role="menu"], [role="dialog"]');
  // picker popups handle their own keys
  if (menu?.getAttribute("role") !== "menu") {
    return;
  }
  if (target instanceof HTMLSelectElement) {
    // open it rather than let the arrows change the value in place
    if (event.key === KEYS.ENTER) {
      event.preventDefault();
      target.showPicker?.();
      return;
    }
    if (event.key === KEYS.ARROW_LEFT || event.key === KEYS.ARROW_RIGHT) {
      event.preventDefault();
      return;
    }
  }
  if (event.key !== KEYS.ARROW_UP && event.key !== KEYS.ARROW_DOWN) {
    return;
  }

  // an item, a select, or a group of controls
  const getRow = (control: HTMLElement) =>
    control.closest("[data-arrow-group]") ?? control;
  const controls = getMenuRowControls(menu);
  const rows = controls.map(getRow);
  const index = rows.indexOf(getRow(target));
  if (index === -1) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  controls[index + (event.key === KEYS.ARROW_UP ? -1 : 1)]?.focus();
};

const MenuContent = ({
  children,
  onClickOutside,
  className = "",
  onSelect,
  open = true,
  align = "end",
  side,
  sideOffset = 8,
  collisionPadding,
  style,
}: {
  children?: React.ReactNode;
  onClickOutside?: () => void;
  className?: string;
  /**
   * Called when any menu item is selected (clicked on).
   */
  onSelect?: (event: Event) => void;
  open?: boolean;
  style?: React.CSSProperties;
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  sideOffset?: number;
  collisionPadding?: number;
}) => {
  const editorInterface = useEditorInterface();
  const [menuNode, setMenuNode] = useCallbackRefState<HTMLDivElement>();
  // Radix mounts the content lazily. Rebind outside-click listeners when the
  // node becomes available so they attach to its owner document.
  const menuRef = useMemo(() => ({ current: menuNode }), [menuNode]);

  const callbacksRef = useStable({ onClickOutside });

  useOutsideClick(
    menuRef,
    useCallback(
      (event) => {
        // prevents closing if clicking on the trigger button
        if (
          !menuRef.current
            ?.closest(`.${CLASSES.DROPDOWN_MENU_EVENT_WRAPPER}`)
            ?.contains(event.target)
        ) {
          callbacksRef.onClickOutside?.();
        }
      },
      [callbacksRef, menuRef],
    ),
  );

  // for the focus ring, and to hand focus back to the trigger once a keyboard
  // user closes the menu
  const usedKeyboardRef = useRef(false);
  const [isUsingKeyboard, setIsUsingKeyboard] = useState(false);
  const { container } = useExcalidrawContainer();
  const wrapperRef = useRef<Element | null>(null);

  // tracked while closed, too, to know how the menu was opened
  useEffect(() => {
    const ownerDocument = container?.ownerDocument ?? document;
    const track = (event: Event) => {
      const isKeyboard = event.type === EVENT.KEYDOWN;
      usedKeyboardRef.current = isKeyboard;
      setIsUsingKeyboard(isKeyboard);
    };
    const events = [EVENT.KEYDOWN, EVENT.POINTER_DOWN, EVENT.POINTER_MOVE];
    events.forEach((type) => ownerDocument.addEventListener(type, track, true));
    return () =>
      events.forEach((type) =>
        ownerDocument.removeEventListener(type, track, true),
      );
  }, [container]);

  useEffect(() => {
    if (!open || !menuNode) {
      return;
    }
    wrapperRef.current = menuNode.closest(
      `.${CLASSES.DROPDOWN_MENU_EVENT_WRAPPER}`,
    );

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === KEYS.ESCAPE &&
        // a submenu closes on its own (see its content)
        !(event.target as Element | null)?.closest?.(".dropdown-submenu")
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        // before the focused item unmounts, or focus passes through <body>,
        // which screen readers announce as leaving for the window
        wrapperRef.current
          ?.querySelector<HTMLElement>('[aria-haspopup="menu"]')
          ?.focus();
        callbacksRef.onClickOutside?.();
      }
    };

    const option = {
      // so that we can stop propagation of the event before it reaches
      // event handlers that were bound before this one
      capture: true,
    };

    const ownerDocument = menuNode.ownerDocument;
    ownerDocument.addEventListener(EVENT.KEYDOWN, onKeyDown, option);
    return () => {
      ownerDocument.removeEventListener(EVENT.KEYDOWN, onKeyDown, option);
    };
  }, [callbacksRef, open, menuNode]);

  const classNames = clsx(`dropdown-menu ${className}`, {
    "dropdown-menu--mobile": editorInterface.formFactor === "phone",
  }).trim();

  return (
    <DropdownMenuContentPropsContext.Provider value={{ onSelect }}>
      <DropdownMenuPrimitive.Content
        ref={setMenuNode}
        className={classNames}
        style={style}
        data-testid="dropdown-menu"
        data-keyboard={isUsingKeyboard || undefined}
        onKeyDownCapture={handleMenuArrowKeys}
        align={align}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        onCloseAutoFocus={(event: Event) => {
          event.preventDefault();
          if (usedKeyboardRef.current) {
            wrapperRef.current
              ?.querySelector<HTMLElement>('[aria-haspopup="menu"]')
              ?.focus();
          }
        }}
      >
        {/* the zIndex ensures this menu has higher stacking order,
    see https://github.com/excalidraw/excalidraw/pull/1445 */}
        {editorInterface.formFactor === "phone" ? (
          <Stack.Col className="dropdown-menu-container">{children}</Stack.Col>
        ) : (
          <Island className="dropdown-menu-container" padding={2}>
            {children}
          </Island>
        )}
      </DropdownMenuPrimitive.Content>
    </DropdownMenuContentPropsContext.Provider>
  );
};
MenuContent.displayName = "DropdownMenuContent";

export default MenuContent;
