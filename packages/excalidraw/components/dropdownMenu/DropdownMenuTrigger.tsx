import clsx from "clsx";

import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";

import { KEYS } from "@excalidraw/common";

import { useEditorInterface } from "../App.context";

const MenuTrigger = ({
  className = "",
  children,
  onToggle,
  title,
  onKeyDown,
  ...rest
}: {
  className?: string;
  children: React.ReactNode;
  onToggle: () => void;
  title?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onSelect">) => {
  const editorInterface = useEditorInterface();
  const classNames = clsx(
    `dropdown-menu-button ${className}`,
    "zen-mode-transition",
    {
      "dropdown-menu-button--mobile": editorInterface.formFactor === "phone",
    },
  ).trim();
  return (
    <DropdownMenuPrimitive.Trigger
      className={classNames}
      onClick={onToggle}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        const opensMenu =
          event.key === KEYS.ARROW_DOWN &&
          event.currentTarget.getAttribute("aria-expanded") !== "true";
        if (event.key === KEYS.ENTER || event.key === KEYS.SPACE || opensMenu) {
          // the menu is controlled, so Radix can't toggle it itself. This
          // also stops the native click from toggling it a second time
          event.preventDefault();
          onToggle();
        }
      }}
      type="button"
      data-testid="dropdown-menu-button"
      title={title}
      {...rest}
    >
      {children}
    </DropdownMenuPrimitive.Trigger>
  );
};

export default MenuTrigger;
MenuTrigger.displayName = "DropdownMenuTrigger";
