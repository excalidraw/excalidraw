import clsx from "clsx";

import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";

import { useCallback, useState } from "react";

import { useEditorInterface } from "../App.context";
import { Island } from "../Island";
import Stack from "../Stack";

const BASE_ALIGN_OFFSET = -4;
const BASE_SIDE_OFFSET = 4;
const SUBMENU_COLLISION_MARGIN = 20;

const DropdownMenuSubContent = ({
  children,
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}) => {
  const editorInterface = useEditorInterface();

  const classNames = clsx(`dropdown-menu dropdown-submenu ${className}`, {
    "dropdown-menu--mobile": editorInterface.formFactor === "phone",
  }).trim();

  const callbacksRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) {
      return;
    }

    const parentContainer = node.closest(".dropdown-menu-container");
    const parentRect = parentContainer?.getBoundingClientRect();
    const ownerWindow = node.ownerDocument.defaultView;
    if (!parentRect || !ownerWindow) {
      return;
    }

    const menuWidth = node.getBoundingClientRect().width;
    const viewportWidth = ownerWindow.innerWidth;
    const isRTL = node.dir === "rtl";
    const spaceRemaining = isRTL
      ? parentRect.left
      : viewportWidth - parentRect.right;
    const oppositeSpace = isRTL
      ? viewportWidth - parentRect.right
      : parentRect.left;

    // In narrow viewports where neither side fits, pull the submenu inward
    // from the viewport edge and shift it vertically to remain usable.
    if (
      spaceRemaining < menuWidth + SUBMENU_COLLISION_MARGIN &&
      oppositeSpace < menuWidth + SUBMENU_COLLISION_MARGIN
    ) {
      setSideOffset(spaceRemaining - menuWidth + BASE_ALIGN_OFFSET);
      setAlignOffset(BASE_ALIGN_OFFSET + 8);
    } else {
      setSideOffset(BASE_SIDE_OFFSET);
      setAlignOffset(BASE_ALIGN_OFFSET);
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
