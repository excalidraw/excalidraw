import clsx from "clsx";
import React, { useEffect, useState } from "react";

import { KEYS, queryFocusableElements } from "@excalidraw/common";

import { useSetAtom } from "../editor-jotai";
import { useCallbackRefState } from "../hooks/useCallbackRefState";
import { t } from "../i18n";

import {
  useExcalidrawContainer,
  useEditorInterface,
  useExcalidrawSetAppState,
} from "./App.context";
import { Island } from "./Island";
import { isLibraryMenuOpenAtom } from "./libraryMenuAtoms";
import { Modal } from "./Modal";
import { CloseIcon } from "./icons";

import "./Dialog.scss";

export type DialogSize = number | "small" | "regular" | "wide" | undefined;

export interface DialogProps {
  children: React.ReactNode;
  className?: string;
  size?: DialogSize;
  onCloseRequest(): void;
  title: React.ReactNode | false;
  /** `true` focuses the first control (after the close button), "dialog" the
   * dialog itself */
  autofocus?: boolean | "dialog";
  closeOnClickOutside?: boolean;
  /** phones always show the button */
  showCloseButton?: boolean;
}

function getDialogSize(size: DialogSize): number {
  if (size && typeof size === "number") {
    return size;
  }

  switch (size) {
    case "small":
      return 550;
    case "wide":
      return 1024;
    case "regular":
    default:
      return 800;
  }
}

/** islands of open dialogs rendered with autofocus={false} */
const islandsWithoutAutofocus = new WeakSet<HTMLElement>();

/** what a modal focuses when it opens (see Dialog's autofocus below) */
const getModalFocusTarget = (modal: HTMLElement): HTMLElement | null => {
  const island = modal.querySelector<HTMLElement>(".Dialog .Island");
  if (!island || islandsWithoutAutofocus.has(island)) {
    return modal.querySelector<HTMLElement>(".Modal__content");
  }
  const focusableElements = queryFocusableElements(island);
  // If there's an element other than close, focus it.
  return focusableElements[1] || focusableElements[0] || null;
};

/**
 * Moves keyboard focus after a dialog closes. If another Excalidraw modal is
 * still open (e.g. another editor's dialog, when several editors handle the
 * keyboard globally), `returnTo` usually sits behind that modal's backdrop,
 * out of keyboard reach, so focus moves into the top-most remaining modal
 * instead, unless `returnTo` is inside it. With no other modal open,
 * `returnTo` gets focus, as before.
 *
 * Only modals in the same document count. "Top-most" is the last one in DOM
 * order: each modal's portal container is appended to <body> when it mounts.
 */
export const restoreFocusAfterDialog = ({
  returnTo,
  closingModal,
}: {
  returnTo: Element | null | undefined;
  closingModal: Element | null | undefined;
}) => {
  const ownerDocument =
    closingModal?.ownerDocument ?? returnTo?.ownerDocument ?? document;
  const remainingModals = Array.from(
    ownerDocument.querySelectorAll<HTMLElement>(
      ".excalidraw-modal-container > .Modal",
    ),
  ).filter((modal) => modal !== closingModal);
  const topModal = remainingModals[remainingModals.length - 1];

  if (topModal && !(returnTo && topModal.contains(returnTo))) {
    const target = getModalFocusTarget(topModal);
    if (target) {
      target.focus();
      return;
    }
  }
  (returnTo as HTMLElement | null | undefined)?.focus?.();
};

export const Dialog = (props: DialogProps) => {
  const [islandNode, setIslandNode] = useCallbackRefState<HTMLDivElement>();
  const [lastActiveElement] = useState(document.activeElement);
  const { id } = useExcalidrawContainer();
  const isFullscreen = useEditorInterface().formFactor === "phone";

  useEffect(() => {
    if (!islandNode) {
      return;
    }

    // the modal's content, which can be focused, too
    const container = islandNode.parentElement!;
    const focusableElements = queryFocusableElements(islandNode);

    if (props.autofocus === false) {
      islandsWithoutAutofocus.add(islandNode);
    } else {
      islandsWithoutAutofocus.delete(islandNode);
    }

    setTimeout(() => {
      if (props.autofocus === "dialog") {
        container.focus();
      } else if (focusableElements.length > 0 && props.autofocus !== false) {
        // If there's an element other than close, focus it.
        (focusableElements[1] || focusableElements[0]).focus();
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === KEYS.TAB) {
        const focusableElements = queryFocusableElements(islandNode);
        const { activeElement } = document;
        const currentIndex = focusableElements.findIndex(
          (element) => element === activeElement,
        );

        if (
          (currentIndex === 0 || activeElement === container) &&
          event.shiftKey
        ) {
          focusableElements[focusableElements.length - 1].focus();
          event.preventDefault();
        } else if (
          currentIndex === focusableElements.length - 1 &&
          !event.shiftKey
        ) {
          focusableElements[0].focus();
          event.preventDefault();
        }
      }
    };

    container.addEventListener("keydown", handleKeyDown);

    return () => container.removeEventListener("keydown", handleKeyDown);
  }, [islandNode, props.autofocus]);

  const setAppState = useExcalidrawSetAppState();
  const setIsLibraryMenuOpen = useSetAtom(isLibraryMenuOpenAtom);

  const onClose = () => {
    setAppState({ openMenu: null });
    setIsLibraryMenuOpen(false);
    restoreFocusAfterDialog({
      returnTo: lastActiveElement,
      closingModal: islandNode?.closest(".Modal"),
    });
    // onCloseRequest handlers shouldn't move focus again (see ErrorDialog)
    props.onCloseRequest();
  };

  return (
    <Modal
      className={clsx("Dialog", props.className, {
        "Dialog--fullscreen": isFullscreen,
      })}
      labelledBy="dialog-title"
      maxWidth={getDialogSize(props.size)}
      onCloseRequest={onClose}
      closeOnClickOutside={props.closeOnClickOutside}
    >
      <Island ref={setIslandNode}>
        {props.title && (
          <h2 id={`${id}-dialog-title`} className="Dialog__title">
            <span className="Dialog__titleContent">{props.title}</span>
          </h2>
        )}
        {(isFullscreen || props.showCloseButton) && (
          <button
            className="Dialog__close"
            onClick={onClose}
            title={t("buttons.close")}
            aria-label={t("buttons.close")}
            type="button"
          >
            {CloseIcon}
          </button>
        )}
        <div className="Dialog__content">{props.children}</div>
      </Island>
    </Modal>
  );
};
