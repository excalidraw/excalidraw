import { useEffect, useState } from "react";

import { isBrave } from "@excalidraw/common";
import { isMeasureTextSupported } from "@excalidraw/element";

import { ErrorDialog } from "./ErrorDialog";
import Trans from "./Trans";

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
 * Warns Brave users whose fingerprinting protection breaks text measuring.
 */
export const BraveMeasureTextErrorDialog = () => {
  const [isShown, setIsShown] = useState(false);

  useEffect(() => {
    // note that this check seems to always pass in localhost
    setIsShown(isBrave() && !isMeasureTextSupported());
  }, []);

  if (!isShown) {
    return null;
  }

  return (
    <ErrorDialog onClose={() => setIsShown(false)}>
      <BraveMeasureTextError />
    </ErrorDialog>
  );
};
