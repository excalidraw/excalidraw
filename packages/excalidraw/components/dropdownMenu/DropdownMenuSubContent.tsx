import clsx from "clsx";

import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";

import { useCallback, useContext, useState } from "react";

import { useEditorInterface } from "../App.context";
import { Island } from "../Island";
import Stack from "../Stack";

import { DropdownMenuSubContext } from "./common";
import { getMenuRowControls } from "./DropdownMenuContent";

const BASE_ALIGN_OFFSET = -4;
const BASE_SIDE_OFFSET = 4;

const DropdownMenuSubContent = ({
  children,
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}) => {
  const editorInterface = useEditorInterface();
  const subContext = useContext(DropdownMenuSubContext);

  const classNames = clsx(`dropdown-menu dropdown-submenu ${className}`, {
    "dropdown-menu--mobile": editorInterface.formFactor === "phone",
  }).trim();

  const callbacksRef = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      const parentContainer = node.closest(".dropdown-menu-container");
      const parentRect = parentContainer?.getBoundingClientRect();
      if (parentRect) {
        const menuWidth = node.getBoundingClientRect().width;

        const viewportWidth = window.innerWidth;
        const spaceRemaining = viewportWidth - parentRect.right;
        if (spaceRemaining < menuWidth + 20) {
          setSideOffset(spaceRemaining - menuWidth + BASE_ALIGN_OFFSET);
          setAlignOffset(BASE_ALIGN_OFFSET + 8);
        }
      }
    }
  }, []);

  const [sideOffset, setSideOffset] = useState(BASE_SIDE_OFFSET);
  const [alignOffset, setAlignOffset] = useState(BASE_ALIGN_OFFSET);

  return (
    <DropdownMenuPrimitive.SubContent
      className={classNames}
      sideOffset={sideOffset}
      alignOffset={alignOffset}
      collisionPadding={8}
      ref={callbacksRef}
      // Radix closes the whole menu on Escape, rather than only the submenu
      onEscapeKeyDown={(event: KeyboardEvent) => {
        if (subContext) {
          // skips Radix's own handling
          event.preventDefault();
          // else the editor gets it too, e.g. deselecting
          event.stopImmediatePropagation();
          subContext.close();
        }
      }}
      // Opened by keyboard, Radix focuses the submenu, then its first item.
      // Start at its first row instead, which may come before (e.g. radios)
      onFocusCapture={(event: React.FocusEvent<HTMLDivElement>) => {
        if (event.relatedTarget !== event.currentTarget) {
          return;
        }
        const [first] = getMenuRowControls(event.currentTarget);
        if (first && first !== event.target) {
          first.focus();
        }
      }}
    >
      {editorInterface.formFactor === "phone" ? (
        <Stack.Col className="dropdown-menu-container">{children}</Stack.Col>
      ) : (
        <Island
          className="dropdown-menu-container"
          padding={2}
          style={{ zIndex: 1 }}
        >
          {children}
        </Island>
      )}
    </DropdownMenuPrimitive.SubContent>
  );
};

export default DropdownMenuSubContent;
DropdownMenuSubContent.displayName = "DropdownMenuSubContent";
