import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { useMemo, useRef, useState } from "react";

import { DropdownMenuSubContext } from "./common";

import DropdownMenuSubContent from "./DropdownMenuSubContent";
import DropdownMenuSubTrigger from "./DropdownMenuSubTrigger";
import {
  getSubMenuContentComponent,
  getSubMenuTriggerComponent,
} from "./dropdownMenuUtils";

const DropdownMenuSub = ({ children }: { children?: React.ReactNode }) => {
  const MenuTriggerComp = getSubMenuTriggerComponent(children);
  const MenuContentComp = getSubMenuContentComponent(children);
  // controlled, for Escape to close only the submenu (see its content)
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const subContext = useMemo(
    () => ({
      triggerRef,
      close: () => {
        // first, or focus passes through <body> as the submenu unmounts
        triggerRef.current?.focus();
        setOpen(false);
      },
    }),
    [],
  );
  return (
    <DropdownMenuSubContext.Provider value={subContext}>
      <DropdownMenuPrimitive.Sub open={open} onOpenChange={setOpen}>
        {MenuTriggerComp}
        {MenuContentComp}
      </DropdownMenuPrimitive.Sub>
    </DropdownMenuSubContext.Provider>
  );
};

DropdownMenuSub.Trigger = DropdownMenuSubTrigger;
DropdownMenuSub.Content = DropdownMenuSubContent;

DropdownMenuSub.displayName = "DropdownMenuSub";

export default DropdownMenuSub;
