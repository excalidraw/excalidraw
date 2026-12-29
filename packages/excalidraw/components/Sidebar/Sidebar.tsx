import clsx from "clsx";
import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  forwardRef,
  useImperativeHandle,
  useCallback,
} from "react";

import {
  CLASSES,
  EVENT,
  isDevEnv,
  KEYS,
  updateObject,
} from "@excalidraw/common";

import { useUIAppState } from "../../context/ui-appState";
import { useTunnels } from "../../context/tunnels";
import { atom, useAtom, useSetAtom } from "../../editor-jotai";
import { useOutsideClick } from "../../hooks/useOutsideClick";
import {
  useEditorInterface,
  useExcalidrawContainer,
  useExcalidrawSetAppState,
} from "../App.context";
import { Island } from "../Island";

import { SidebarHeader } from "./SidebarHeader";
import { SidebarTabTrigger } from "./SidebarTabTrigger";
import { SidebarTabTriggers } from "./SidebarTabTriggers";
import { SidebarTrigger } from "./SidebarTrigger";
import { SidebarPropsContext, sidebarOpenerAtom } from "./common";
import { SidebarTabs } from "./SidebarTabs";
import { SidebarTab } from "./SidebarTab";

import "./Sidebar.scss";

import type { SidebarProps, SidebarPropsContextValue } from "./common";

/**
 * Flags whether the currently rendered Sidebar is docked or not, for use
 * in upstream components that need to act on this (e.g. LayerUI to shift the
 * UI). We use an atom because of potential host app sidebars (for the default
 * sidebar we could just read from appState.defaultSidebarDockedPreference).
 *
 * Since we can only render one Sidebar at a time, we can use a simple flag.
 */
export const isSidebarDockedAtom = atom(false);

const TABBABLE = [
  "button",
  "a[href]",
  'input:not([type="hidden"])',
  "select",
  "textarea",
  "[tabindex]",
]
  .map((selector) => `${selector}:not(:disabled, [tabindex="-1"], [hidden])`)
  .join(", ");

/**
 * Moves focus into the sidebar when its trigger opens it, and back out when
 * it closes with focus inside (else focus would fall to the page's body)
 */
const useSidebarFocus = (
  name: SidebarProps["name"],
  islandRef: React.RefObject<HTMLDivElement | null>,
) => {
  const { container } = useExcalidrawContainer();
  const [opener, setOpener] = useAtom(sidebarOpenerAtom);
  // as of opening
  const openerRef = useRef(opener);
  // Not just checked as it closes: its content can unmount first (e.g. the
  // tab panels, whose tab goes), dropping focus to the body
  const hasFocusRef = useRef(false);

  useLayoutEffect(() => {
    const island = islandRef.current;
    if (!island) {
      return;
    }
    const { ownerDocument } = island;
    const opener = openerRef.current;

    const onFocusIn = () => {
      hasFocusRef.current = true;
    };
    const onFocusOut = (event: FocusEvent) => {
      // focus dropped by unmounting content has no target
      if (
        event.relatedTarget &&
        !island.contains(event.relatedTarget as Node)
      ) {
        hasFocusRef.current = false;
      }
    };
    island.addEventListener("focusin", onFocusIn);
    island.addEventListener("focusout", onFocusOut);

    let frame: number | undefined;
    if (opener) {
      setOpener(null);
      // once the content has mounted, which may focus something in it itself
      frame = requestAnimationFrame(() => {
        if (island.contains(ownerDocument.activeElement)) {
          return;
        }
        const panel = island.querySelector<HTMLElement>(
          '[role="tabpanel"]:not([hidden])',
        );
        (
          panel?.querySelector<HTMLElement>(TABBABLE) ??
          panel ??
          island.querySelector<HTMLElement>(TABBABLE)
        )?.focus();
      });
    }

    return () => {
      island.removeEventListener("focusin", onFocusIn);
      island.removeEventListener("focusout", onFocusOut);
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
      const { activeElement } = ownerDocument;
      if (
        // still in the document here
        !island.contains(activeElement) &&
        !(
          hasFocusRef.current &&
          (!activeElement || activeElement === ownerDocument.body)
        )
      ) {
        return;
      }
      (opener?.isConnected
        ? opener
        : container?.querySelector<HTMLElement>(
            `[data-sidebar-trigger="${name}"]`,
          ) ?? container
      )?.focus();
    };
    // only as the sidebar opens and closes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
};

export const SidebarInner = forwardRef(
  (
    {
      name,
      children,
      onDock,
      docked,
      className,
      ...rest
    }: SidebarProps & Omit<React.RefAttributes<HTMLDivElement>, "onSelect">,
    ref: React.ForwardedRef<HTMLDivElement>,
  ) => {
    if (isDevEnv() && onDock && docked == null) {
      console.warn(
        "Sidebar: `docked` must be set when `onDock` is supplied for the sidebar to be user-dockable. To hide this message, either pass `docked` or remove `onDock`",
      );
    }

    const setAppState = useExcalidrawSetAppState();

    const setIsSidebarDockedAtom = useSetAtom(isSidebarDockedAtom);

    useLayoutEffect(() => {
      setIsSidebarDockedAtom(!!docked);
      return () => {
        setIsSidebarDockedAtom(false);
      };
    }, [setIsSidebarDockedAtom, docked]);

    const headerPropsRef = useRef<SidebarPropsContextValue>(
      {} as SidebarPropsContextValue,
    );
    headerPropsRef.current.onCloseRequest = () => {
      setAppState({ openSidebar: null });
    };
    headerPropsRef.current.onDock = (isDocked) => onDock?.(isDocked);
    // renew the ref object if the following props change since we want to
    // rerender. We can't pass down as component props manually because
    // the <Sidebar.Header/> can be rendered upstream.
    headerPropsRef.current = updateObject(headerPropsRef.current, {
      docked,
      // explicit prop to rerender on update
      shouldRenderDockButton: !!onDock && docked != null,
    });

    const islandRef = useRef<HTMLDivElement>(null);
    useSidebarFocus(name, islandRef);

    useImperativeHandle(ref, () => {
      return islandRef.current!;
    });

    const editorInterface = useEditorInterface();

    const closeLibrary = useCallback(() => {
      const isDialogOpen = !!document.querySelector(".Dialog");

      // Prevent closing if any dialog is open
      if (isDialogOpen) {
        return;
      }
      setAppState({ openSidebar: null });
    }, [setAppState]);

    useOutsideClick(
      islandRef,
      useCallback(
        (event) => {
          // If click on the library icon, do nothing so that LibraryButton
          // can toggle library menu
          if ((event.target as Element).closest(".sidebar-trigger")) {
            return;
          }
          if (!docked || !editorInterface.canFitSidebar) {
            closeLibrary();
          }
        },
        [closeLibrary, docked, editorInterface.canFitSidebar],
      ),
    );

    useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (
          event.key === KEYS.ESCAPE &&
          (!docked || !editorInterface.canFitSidebar)
        ) {
          closeLibrary();
        }
      };
      document.addEventListener(EVENT.KEYDOWN, handleKeyDown);
      return () => {
        document.removeEventListener(EVENT.KEYDOWN, handleKeyDown);
      };
    }, [closeLibrary, docked, editorInterface.canFitSidebar]);

    return (
      <Island
        {...rest}
        className={clsx(
          CLASSES.SIDEBAR,
          { "sidebar--docked": docked },
          className,
        )}
        // on mobile the sidebar shouldn't push the viewport around even
        // when opened (it's treated as a temporary overlay)
        data-viewport-ui={
          editorInterface.formFactor !== "phone" ? "side" : undefined
        }
        data-viewport-ui-name={
          editorInterface.formFactor !== "phone" ? "sidebar" : undefined
        }
        ref={islandRef}
      >
        <SidebarPropsContext.Provider value={headerPropsRef.current}>
          {children}
        </SidebarPropsContext.Provider>
      </Island>
    );
  },
);
SidebarInner.displayName = "SidebarInner";

export const Sidebar = Object.assign(
  forwardRef((props: SidebarProps, ref: React.ForwardedRef<HTMLDivElement>) => {
    const appState = useUIAppState();
    const { SidebarTunnel } = useTunnels();

    const { onStateChange } = props;

    const refPrevOpenSidebar = useRef(appState.openSidebar);
    useEffect(() => {
      if (
        // closing sidebar
        ((!appState.openSidebar &&
          refPrevOpenSidebar?.current?.name === props.name) ||
          // opening current sidebar
          (appState.openSidebar?.name === props.name &&
            refPrevOpenSidebar?.current?.name !== props.name) ||
          // switching tabs or switching to a different sidebar
          refPrevOpenSidebar.current?.name === props.name) &&
        appState.openSidebar !== refPrevOpenSidebar.current
      ) {
        onStateChange?.(
          appState.openSidebar?.name !== props.name
            ? null
            : appState.openSidebar,
        );
      }
      refPrevOpenSidebar.current = appState.openSidebar;
    }, [appState.openSidebar, onStateChange, props.name]);

    const [mounted, setMounted] = useState(false);
    useLayoutEffect(() => {
      setMounted(true);
      return () => setMounted(false);
    }, []);

    // We want to render in the next tick (hence `mounted` flag) so that it's
    // guaranteed to happen after unmount of the previous sidebar (in case the
    // previous sidebar is mounted after the next one). This is necessary to
    // prevent flicker of subcomponents that support fallbacks
    // (e.g. SidebarHeader). This is because we're using flags to determine
    // whether prefer the fallback component or not (otherwise both will render
    // initially), and the flag won't be reset in time if the unmount order
    // it not correct.
    //
    // Alternative, and more general solution would be to namespace the fallback
    // HoC so that state is not shared between subcomponents when the wrapping
    // component is of the same type (e.g. Sidebar -> SidebarHeader).
    const shouldRender = mounted && appState.openSidebar?.name === props.name;

    if (!shouldRender) {
      return null;
    }

    // rendered after the rest of the UI, wherever it's declared, so that it
    // comes after its trigger in Tab order
    return (
      <SidebarTunnel.In>
        <SidebarInner {...props} ref={ref} key={props.name} />
      </SidebarTunnel.In>
    );
  }),
  {
    Header: SidebarHeader,
    TabTriggers: SidebarTabTriggers,
    TabTrigger: SidebarTabTrigger,
    Tabs: SidebarTabs,
    Tab: SidebarTab,
    Trigger: SidebarTrigger,
  },
);
Sidebar.displayName = "Sidebar";
