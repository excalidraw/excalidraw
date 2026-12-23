import { createPortal } from "react-dom";

import { applyDarkModeFilter } from "@excalidraw/common";

import { useExcalidrawStateValue } from "@excalidraw/excalidraw";
import {
  useExcalidrawContainer,
  useExcalidrawElements,
} from "@excalidraw/excalidraw/components/App.context";
import { useUIAppState } from "@excalidraw/excalidraw/context/ui-appState";
import { getSceneAttributionLayout } from "@excalidraw/excalidraw/scene/export";
import {
  CORNER_WATERMARK_COLOR,
  CORNER_WATERMARK_OPACITY,
  EXCALIDRAW_LOGO_ICON_PATH,
  EXCALIDRAW_LOGO_ICON_VIEWBOX,
  EXPORT_WATERMARK_TEXT,
} from "@excalidraw/excalidraw/scene/exportAttribution";

import "./BoardWatermark.scss";

/**
 * Shows the small "Made with Excalidraw" corner badge on the board while the
 * watermark is on, in the same spot, size, grey and see-through look it will
 * have in the exported image. Ported from Abheeshu's board watermark.
 */
export const BoardWatermark = () => {
  const elements = useExcalidrawElements();
  const { container } = useExcalidrawContainer();
  const { exportWithAttribution, exportAttributionStyle, theme } =
    useUIAppState();
  const viewport = useExcalidrawStateValue(["scrollX", "scrollY", "zoom"]);

  if (
    !exportWithAttribution ||
    // the centre mark is drawn behind the drawing only in the export
    exportAttributionStyle !== "corner" ||
    !container ||
    !viewport
  ) {
    return null;
  }
  const layout = getSceneAttributionLayout(elements);
  if (!layout) {
    return null;
  }

  const zoom = viewport.zoom.value;
  const color = applyDarkModeFilter(CORNER_WATERMARK_COLOR, theme === "dark");
  const logoScale = layout.logoSize / EXCALIDRAW_LOGO_ICON_VIEWBOX;

  return createPortal(
    <svg
      className="board-watermark"
      data-testid="board-watermark"
      aria-hidden="true"
      viewBox={`0 0 ${layout.badgeWidth} ${layout.badgeHeight}`}
      opacity={CORNER_WATERMARK_OPACITY}
      style={{
        left: (layout.sceneX + viewport.scrollX) * zoom,
        top: (layout.sceneY + viewport.scrollY) * zoom,
        width: layout.badgeWidth * zoom,
        height: layout.badgeHeight * zoom,
      }}
    >
      <path
        d={EXCALIDRAW_LOGO_ICON_PATH}
        fill={color}
        transform={`scale(${logoScale})`}
      />
      <text
        x={layout.badgeWidth}
        y={layout.badgeHeight / 2 + layout.fontSize * 0.35}
        textAnchor="end"
        fill={color}
        style={{ font: layout.font }}
      >
        {EXPORT_WATERMARK_TEXT}
      </text>
    </svg>,
    container,
  );
};
