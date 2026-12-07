import { useState } from "react";

import { isBrave } from "@excalidraw/common";
import { isMeasureTextSupported } from "@excalidraw/element";

import { useApp } from "./App.context";
import { ErrorDialog } from "./ErrorDialog";
import Trans from "./Trans";

import type { AppClassProperties } from "../types";

const BraveMeasureTextError = () => {
  return (
    <div data-testid="brave-measure-text-error">
      <p>
        <Trans
          i18nKey="errors.brave_measure_text_error.line1"
          bold={(el) => <span style={{ fontWeight: 600 }}>{el}</span>}
        />
      </p>
      <p>
        <Trans
          i18nKey="errors.brave_measure_text_error.line2"
          bold={(el) => <span style={{ fontWeight: 600 }}>{el}</span>}
        />
      </p>
      <p>
        <Trans
          i18nKey="errors.brave_measure_text_error.line3"
          link={(el) => (
            <a href="http://docs.excalidraw.com/docs/@excalidraw/excalidraw/faq#turning-off-aggresive-block-fingerprinting-in-brave-browser">
              {el}
            </a>
          )}
        />
      </p>
      <p>
        <Trans
          i18nKey="errors.brave_measure_text_error.line4"
          issueLink={(el) => (
            <a href="https://github.com/excalidraw/excalidraw/issues/new">
              {el}
            </a>
          )}
          discordLink={(el) => <a href="https://discord.gg/UexuTaE">{el}.</a>}
        />
      </p>
    </div>
  );
};

/**
 * Whether the warning is still to be shown, per editor instance. Detected
 * once per editor and cleared on dismissal, so remounting the default UI
 * doesn't bring it back.
 */
const isWarningPending = new WeakMap<AppClassProperties, boolean>();

/**
 * Warns Brave users whose fingerprinting protection breaks text measuring.
 */
export const BraveMeasureTextErrorDialog = () => {
  const app = useApp();
  const [isShown, setIsShown] = useState(() => {
    if (!isWarningPending.has(app)) {
      // note that this check seems to always pass in localhost
      isWarningPending.set(app, isBrave() && !isMeasureTextSupported());
    }
    return isWarningPending.get(app)!;
  });

  if (!isShown) {
    return null;
  }

  return (
    <ErrorDialog
      onClose={() => {
        isWarningPending.set(app, false);
        setIsShown(false);
      }}
    >
      <BraveMeasureTextError />
    </ErrorDialog>
  );
};
