import { actionToggleCanvasWatermark } from "@excalidraw/excalidraw/actions/actionExport";
import { useExcalidrawActionManager } from "@excalidraw/excalidraw/components/App.context";
import { Switch } from "@excalidraw/excalidraw/components/Switch";
import { Tooltip } from "@excalidraw/excalidraw/components/Tooltip";
import { useUIAppState } from "@excalidraw/excalidraw/context/ui-appState";
import { EXPORT_WATERMARK_TEXT } from "@excalidraw/excalidraw/scene/exportAttribution";

import "./WatermarkToggle.scss";

export const WATERMARK_TOGGLE_LABEL = "Watermark";
export const WATERMARK_TOGGLE_HINT = `Show "${EXPORT_WATERMARK_TEXT}" on the board and on exported images`;

/**
 * Watermark switch in the top-right of the board. It turns the
 * small "Made with Excalidraw" corner watermark on the board and on exports on or off:
 * the same setting as the export dialog's switch, counted as source:canvas.
 * Ported from Abheeshu's board watermark.
 * Its width never changes, so nothing around it moves when it flips.
 */
export const WatermarkToggle = () => {
  const { exportWithAttribution } = useUIAppState();
  const actionManager = useExcalidrawActionManager();

  const setOn = (value: boolean) =>
    actionManager.executeAction(actionToggleCanvasWatermark, "ui", value);

  return (
    <Tooltip label={WATERMARK_TOGGLE_HINT}>
      <label
        className="watermark-toggle"
        data-testid="watermark-toggle"
        htmlFor="watermark-toggle-switch"
      >
        <span className="watermark-toggle__label">
          {WATERMARK_TOGGLE_LABEL}
        </span>
        <Switch
          name="watermark-toggle-switch"
          title={WATERMARK_TOGGLE_HINT}
          checked={exportWithAttribution}
          onChange={setOn}
        />
      </label>
    </Tooltip>
  );
};
