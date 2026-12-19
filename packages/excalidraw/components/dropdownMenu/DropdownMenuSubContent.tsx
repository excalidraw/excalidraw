import clsx from "clsx";

import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";

import { useCallback, useState } from "react";

import { useEditorInterface } from "../App.context";
import { Island } from "../Island";
import Stack from "../Stack";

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

  const classNames = clsx(
    `exc-dropdown-menu exc-dropdown-submenu ${className}`,
    {
      "exc-dropdown-menu--mobile": editorInterface.formFactor === "phone",
    },
  ).trim();

  const callbacksRef = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      const parentContainer = node.closest(".exc-dropdown-menu-container");
      const parentRect = parentContainer?.getBoundingClientRect();
      if (parentRect) {
        const menuWidth = node.getBoundingClientRect().width;

        const viewportWidth = window.innerWidth;
        // the submenu opens on the parent's end side: its left in RTL
        const isRTL = getComputedStyle(node).direction === "rtl";
        const spaceRemaining = isRTL
          ? parentRect.left
          : viewportWidth - parentRect.right;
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
    >
      {editorInterface.formFactor === "phone" ? (
        <Stack.Col className="exc-dropdown-menu-container">
          {children}
        </Stack.Col>
      ) : (
        <Island
          className="exc-dropdown-menu-container"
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
