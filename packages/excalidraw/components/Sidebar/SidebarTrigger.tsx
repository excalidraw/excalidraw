import clsx from "clsx";

import { useUIAppState } from "../../context/ui-appState";
import { useSetAtom } from "../../editor-jotai";
import { useExcalidrawSetAppState } from "../App.context";

import "./SidebarTrigger.scss";

import { sidebarOpenerAtom } from "./common";

import type { SidebarTriggerProps } from "./common";

export const SidebarTrigger = ({
  name,
  tab,
  icon,
  title,
  children,
  onToggle,
  className,
  style,
}: SidebarTriggerProps) => {
  const setAppState = useExcalidrawSetAppState();
  const appState = useUIAppState();
  const setOpener = useSetAtom(sidebarOpenerAtom);

  const isOpen = appState.openSidebar?.name === name;

  return (
    <button
      type="button"
      title={title}
      className="sidebar-trigger__label-element"
      aria-label={title}
      aria-keyshortcuts="0"
      aria-pressed={isOpen}
      data-sidebar-trigger={name}
      onClick={(event) => {
        document
          .querySelector(".layer-ui__wrapper")
          ?.classList.remove("animate");
        const nextOpen = !isOpen;
        setOpener(nextOpen ? event.currentTarget : null);
        setAppState({
          openSidebar: nextOpen ? { name, tab } : null,
          openMenu: null,
          openPopup: null,
        });
        onToggle?.(nextOpen);
      }}
    >
      <div className={clsx("sidebar-trigger", className)} style={style}>
        {icon && <div>{icon}</div>}
        {children && <div className="sidebar-trigger__label">{children}</div>}
      </div>
    </button>
  );
};
SidebarTrigger.displayName = "SidebarTrigger";
