import clsx from "clsx";
import { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";

import { EVENT, KEYS } from "@excalidraw/common";

import { useCreatePortalContainer } from "../hooks/useCreatePortalContainer";

import "./Modal.scss";

import type { AppState } from "../types";

export const Modal: React.FC<{
  className?: string;
  children: React.ReactNode;
  maxWidth?: number;
  onCloseRequest(): void;
  labelledBy: string;
  theme?: AppState["theme"];
  closeOnClickOutside?: boolean;
}> = (props) => {
  const { closeOnClickOutside = true } = props;
  const modalRoot = useCreatePortalContainer({
    className: "excalidraw-modal-container",
  });
  const modalRef = useRef<HTMLDivElement>(null);
  const onCloseRequestRef = useRef(props.onCloseRequest);
  onCloseRequestRef.current = props.onCloseRequest;

  const animationsDisabled = useMemo(
    () =>
      modalRoot?.ownerDocument.body.classList.contains(
        "excalidraw-animations-disabled",
      ) ?? false,
    [modalRoot],
  );

  useEffect(() => {
    if (!modalRoot) {
      return;
    }

    const ownerDocument = modalRoot.ownerDocument;

    const handleDocumentKeydown = (event: KeyboardEvent) => {
      if (event.key !== KEYS.ESCAPE || event.defaultPrevented) {
        return;
      }

      const modalEl = modalRef.current;
      if (!modalEl) {
        return;
      }

      const NodeCtor = ownerDocument.defaultView?.Node ?? Node;
      // When focus is inside this Modal, React's onKeyDown handles Escape
      // so child elements can still intercept and stop propagation.
      if (event.target instanceof NodeCtor && modalEl.contains(event.target)) {
        return;
      }

      const openModals = ownerDocument.querySelectorAll(
        ".excalidraw-modal-container .Modal",
      );
      if (openModals[openModals.length - 1] !== modalEl) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
      event.stopPropagation();
      onCloseRequestRef.current();
    };

    ownerDocument.addEventListener(EVENT.KEYDOWN, handleDocumentKeydown, {
      capture: true,
    });

    return () => {
      ownerDocument.removeEventListener(EVENT.KEYDOWN, handleDocumentKeydown, {
        capture: true,
      });
    };
  }, [modalRoot]);

  if (!modalRoot) {
    return null;
  }

  const handleKeydown = (event: React.KeyboardEvent) => {
    if (event.key === KEYS.ESCAPE) {
      event.preventDefault();
      event.nativeEvent.stopImmediatePropagation();
      event.stopPropagation();
      props.onCloseRequest();
    }
  };

  return createPortal(
    <div
      ref={modalRef}
      className={clsx("Modal", props.className, {
        "animations-disabled": animationsDisabled,
      })}
      role="dialog"
      aria-modal="true"
      onKeyDown={handleKeydown}
      aria-labelledby={props.labelledBy}
    >
      <div
        className="Modal__background"
        onClick={closeOnClickOutside ? props.onCloseRequest : undefined}
      />
      <div
        className="Modal__content"
        style={{ "--max-width": `${props.maxWidth}px` }}
        tabIndex={0}
      >
        {props.children}
      </div>
    </div>,
    modalRoot,
  );
};
