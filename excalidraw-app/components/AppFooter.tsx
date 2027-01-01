import { Footer } from "@excalidraw/excalidraw/index";
import { useAppStateValue } from "@excalidraw/excalidraw/hooks/useAppStateValue";
import React from "react";

import { localSaveStatusAtom, LocalData } from "../data/LocalData";
import { useAtomValue } from "../app-jotai";

import { isExcalidrawPlusSignedUser } from "../app_constants";

import { DebugFooter, isVisualDebuggerEnabled } from "./DebugCanvas";
import { EncryptedIcon } from "./EncryptedIcon";

export const AppFooter = React.memo(
  ({
    onChange,
    onSaveError,
    isCollaborating,
  }: {
    onChange: () => void;
    onSaveError: () => void;
    isCollaborating: boolean;
  }) => {
    const status = useAtomValue(localSaveStatusAtom);
    const hidden = useAppStateValue(
      (appState) =>
        appState.viewModeEnabled || appState.zenModeEnabled || isCollaborating,
    );
    const rootRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
      const ownerWindow = rootRef.current?.ownerDocument.defaultView;
      if (!ownerWindow) {
        return;
      }
      const onStorage = (event: StorageEvent) => {
        if (
          event.key === null ||
          event.key === "excalidraw" ||
          event.key === "excalidraw-state"
        ) {
          LocalData.markExternalChange();
        }
      };
      ownerWindow.addEventListener("storage", onStorage);
      return () => ownerWindow.removeEventListener("storage", onStorage);
    }, []);

    const saveLabel =
      status.state === "saving"
        ? "Saving…"
        : status.state === "saved"
        ? `Last saved ${new Date(status.lastSavedAt).toLocaleTimeString()}`
        : status.state === "error"
        ? status.reason === "external"
          ? "Changed in another tab"
          : "Save failed"
        : "";
    const saveTitle = `${saveLabel}. Export a backup before clearing browser data.`;

    return (
      <Footer>
        <div
          ref={rootRef}
          style={{
            display: "flex",
            gap: ".5rem",
            alignItems: "center",
          }}
        >
          {!hidden && status.state !== "idle" && (
            <button
              type="button"
              className={`local-save-status local-save-status--${status.state}`}
              title={saveTitle}
              aria-label={saveTitle}
              onClick={() => {
                if (status.state === "error") {
                  onSaveError();
                }
              }}
            >
              <span className="local-save-status__dot" aria-hidden="true" />
              <span className="local-save-status__text">{saveLabel}</span>
            </button>
          )}
          {isVisualDebuggerEnabled() && <DebugFooter onChange={onChange} />}
          {!isExcalidrawPlusSignedUser && <EncryptedIcon />}
        </div>
      </Footer>
    );
  },
);
