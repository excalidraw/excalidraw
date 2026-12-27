import {
  FONT_FAMILY,
  SVG_NS,
  applyDarkModeFilter,
  getFontFamilyString,
  getFontString,
  isColorDark,
  isTransparent,
} from "@excalidraw/common";

import { getLineWidth, newTextElement } from "@excalidraw/element";

import type { RenderEnvironment } from "@excalidraw/element";
import type { Bounds } from "@excalidraw/common";
import type { FontString } from "@excalidraw/element/types";

/**
 * "Made with Excalidraw" badge (logo + text) that can be added to image
 * exports (PNG, SVG, clipboard). It goes in an empty corner of the drawing
 * area, so cropping it out also trims the drawing, and never covers any
 * element. When no corner is free it sits below the drawing instead. In SVG
 * it is a real link.
 */

/** address shown by the always-visible badge in the excalidraw.com app */
export const EXPORT_ATTRIBUTION_TEXT = "excalidraw.com";

/** text of the badge added to exported images */
export const EXPORT_WATERMARK_TEXT = "Made with Excalidraw";

/** tooltip shown when hovering the badge link (SVG and pasted images) */
export const EXPORT_ATTRIBUTION_LINK_TITLE = "Open in Excalidraw";

export type ExportAttributionFormat = "png" | "svg" | "clipboard";

/**
 * Link behind the badge. Clicks from the Center watermark also carry
 * `utm_term=center`, so visits can be compared by style; corner links stay
 * as they are.
 */
export const getExportAttributionUrl = (
  format: ExportAttributionFormat,
  style: "corner" | "center" = "corner",
) =>
  `https://excalidraw.com/?utm_source=excalidraw&utm_medium=export&utm_content=${format}${
    style === "center" ? "&utm_term=center" : ""
  }`;

/**
 * Label for export analytics: "attribution:off", or "attribution:on" plus
 * the style, so the brand visibility rate (on ÷ all) is counted as before and
 * Corner and Center can be compared.
 */
export const getAttributionTrackingLabel = (appState: {
  exportWithAttribution: boolean;
  exportAttributionStyle?: "corner" | "center";
}) =>
  appState.exportWithAttribution
    ? `attribution:on | style:${appState.exportAttributionStyle ?? "corner"}`
    : "attribution:off";

/** Excalidraw logo mark (pencil), drawn in a 40×40 box */
export const EXCALIDRAW_LOGO_ICON_VIEWBOX = 40;
export const EXCALIDRAW_LOGO_ICON_PATH =
  "M39.9 32.889a.326.326 0 0 0-.279-.056c-2.094-3.083-4.774-6-7.343-8.833l-.419-.472a.212.212 0 0 0-.056-.139.586.586 0 0 0-.167-.111l-.084-.083-.056-.056c-.084-.167-.28-.278-.475-.167-.782.39-1.507.973-2.206 1.528-.92.722-1.842 1.445-2.708 2.25a8.405 8.405 0 0 0-.977 1.028c-.14.194-.028.361.14.444-.615.611-1.23 1.223-1.843 1.861a.315.315 0 0 0-.084.223c0 .083.056.166.111.194l1.09.833v.028c1.535 1.528 4.244 3.611 7.12 5.861.418.334.865.667 1.284 1 .195.223.39.473.558.695.084.11.28.139.391.055.056.056.14.111.196.167a.398.398 0 0 0 .167.056.255.255 0 0 0 .224-.111.394.394 0 0 0 .055-.167c.029 0 .028.028.056.028a.318.318 0 0 0 .224-.084l5.082-5.528a.309.309 0 0 0 0-.444Zm-14.63-1.917a.485.485 0 0 0 .111.14c.586.5 1.2 1 1.843 1.555l-2.569-1.945-.251-.166c-.056-.028-.112-.084-.168-.111l-.195-.167.056-.056.055-.055.112-.111c.866-.861 2.346-2.306 3.1-3.028-.81.805-2.43 3.167-2.095 3.944Zm8.767 6.89-2.122-1.612a44.713 44.713 0 0 0-2.625-2.5c1.145.861 2.122 1.611 2.262 1.75 1.117.972 1.06.806 1.815 1.445l.921.666a1.06 1.06 0 0 1-.251.25Zm.558.416-.056-.028c.084-.055.168-.111.252-.194l-.196.222ZM1.089 5.75c.055.361.14.722.195 1.056.335 1.833.67 3.5 1.284 4.75l.252.944c.084.361.223.806.363.917 1.424 1.25 3.602 3.11 5.947 4.889a.295.295 0 0 0 .363 0s0 .027.028.027a.254.254 0 0 0 .196.084.318.318 0 0 0 .223-.084c2.988-3.305 5.221-6.027 6.813-8.305.112-.111.14-.278.14-.417.111-.111.195-.25.307-.333.111-.111.111-.306 0-.39l-.028-.027c0-.055-.028-.139-.084-.167-.698-.666-1.2-1.138-1.731-1.638-.922-.862-1.871-1.75-3.881-3.75l-.028-.028c-.028-.028-.056-.056-.112-.056-.558-.194-1.703-.389-3.127-.639C6.087 2.223 3.21 1.723.614.944c0 0-.168 0-.196.028l-.083.084c-.028.027-.056.055-.224.11h.056-.056c.028.167.028.278.084.473 0 .055.112.5.112.555l.782 3.556Zm15.496 3.278-.335-.334c.084.112.196.195.335.334Zm-3.546 4.666-.056.056c0-.028.028-.056.056-.056Zm-2.038-10c.168.167.866.834 1.033.973-.726-.334-2.54-1.167-3.379-1.445.838.167 1.983.334 2.346.472ZM1.424 2.306c.419.722.754 3.222 1.089 5.666-.196-.778-.335-1.555-.503-2.278-.251-1.277-.503-2.416-.838-3.416.056 0 .14 0 .252.028Zm-.168-.584c-.112 0-.223-.028-.307-.028 0-.027 0-.055-.028-.055.14 0 .223.028.335.083Zm-1.089.222c0-.027 0-.027 0 0ZM39.453 1.333c.028-.11-.558-.61-.363-.639.42-.027.42-.666 0-.666-.558.028-1.144.166-1.675.25-.977.194-1.982.389-2.96.61-2.205.473-4.383.973-6.561 1.557-.67.194-1.424.333-2.066.666-.224.111-.196.333-.084.472-.056.028-.084.028-.14.056-.195.028-.363.056-.558.083-.168.028-.252.167-.224.334 0 .027.028.083.028.11-1.173 1.556-2.485 3.195-3.909 4.945-1.396 1.611-2.876 3.306-4.356 5.056-4.719 5.5-10.052 11.75-15.943 17.25a.268.268 0 0 0 0 .389c.028.027.056.055.084.055-.084.084-.168.14-.252.222-.056.056-.084.111-.084.167a.605.605 0 0 0-.111.139c-.112.111-.112.305.028.389.111.11.307.11.39-.028.029-.028.029-.056.056-.056a.44.44 0 0 1 .615 0c.335.362.67.723.977 1.028l-.698-.583c-.112-.111-.307-.083-.39.028-.113.11-.085.305.027.389l7.427 6.194c.056.056.112.056.196.056s.14-.028.195-.084l.168-.166c.028.027.083.027.111.027.084 0 .14-.027.196-.083 10.052-10.055 18.15-17.639 27.42-24.417.083-.055.111-.166.111-.25.112 0 .196-.083.251-.194 1.704-5.194 2.039-9.806 2.15-12.083v-.028c0-.028.028-.056.028-.083.028-.056.028-.084.028-.084a1.626 1.626 0 0 0-.111-1.028ZM21.472 9.5c.446-.5.893-1.028 1.34-1.5-2.876 3.778-7.65 9.583-14.408 16.5 4.607-5.083 9.242-10.333 13.068-15ZM5.193 35.778h.084-.084Zm3.462 3.194c-.027-.028-.027-.028 0-.028v.028Zm4.16-3.583c.224-.25.448-.472.699-.722 0 0 0 .027.028.027-.252.223-.475.445-.726.695Zm1.146-1.111c.14-.14.279-.334.446-.5l.028-.028c1.648-1.694 3.351-3.389 5.082-5.111l.028-.028c.419-.333.921-.694 1.368-1.028a379.003 379.003 0 0 0-6.952 6.695ZM24.794 6.472c-.921 1.195-1.954 2.778-2.82 4.028-2.736 3.944-11.532 13.583-11.727 13.75a1976.983 1976.983 0 0 1-8.042 7.639l-.167.167c-.14-.167-.14-.417.028-.556C14.49 19.861 22.03 10.167 25.074 5.917c-.084.194-.14.36-.28.555Zm4.83 5.695c-1.116-.64-1.646-1.64-1.34-2.611l.084-.334c.028-.083.084-.194.14-.277.307-.5.754-.917 1.257-1.167.027 0 .055 0 .083-.028-.028-.056-.028-.139-.028-.222.028-.167.14-.278.335-.278.335 0 1.369.306 1.76.639.111.083.223.194.335.305.14.167.363.445.474.667.056.028.112.306.196.445.056.222.111.472.084.694-.028.028 0 .194-.028.194a2.668 2.668 0 0 1-.363 1.028c-.028.028-.028.056-.056.084l-.028.027c-.14.223-.335.417-.53.556-.643.444-1.369.583-2.095.389 0 0-.195-.084-.28-.111Zm8.154-.834a39.098 39.098 0 0 1-.893 3.167c0 .028-.028.083 0 .111-.056 0-.084.028-.14.056-2.206 1.61-4.356 3.305-6.506 5.028 1.843-1.64 3.686-3.306 5.613-4.945.558-.5.949-1.139 1.06-1.861l.28-1.667v-.055c.14-.334.67-.195.586.166Z";

const TEXT_COLOR = "#46464f";
const LOGO_COLOR = "#6965db";
/**
 * the corner credit is drawn like a watermark: one grey for the logo and the
 * text, partly see-through so it sits quietly on the drawing
 */
export const CORNER_WATERMARK_COLOR = "#6b6b75";
export const CORNER_WATERMARK_OPACITY = 0.45;
const FONT_FAMILY_ID = FONT_FAMILY.Excalifont;

// slightly smaller than before (12–32px, 1.5%): it's a quiet watermark now
const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 28;
/**
 * badge text grows with big diagrams so it stays readable when shrunk, but
 * stays small next to the drawing (testers found the first size too loud)
 */
const FONT_SIZE_TO_CONTENT_RATIO = 0.013;

export type ExportAttributionPlacement =
  | "bottom-right"
  | "bottom-left"
  | "top-right"
  | "top-left"
  | "below";

export type ExportAttributionLayout = {
  /** corner of the drawing the badge is in, or "below" the drawing */
  placement: ExportAttributionPlacement;
  /** export width/height including the badge */
  width: number;
  height: number;
  /** top-left corner of the badge */
  x: number;
  y: number;
  badgeWidth: number;
  badgeHeight: number;
  fontSize: number;
  font: FontString;
  logoSize: number;
};

export const getExportAttributionFontSize = (
  contentWidth: number,
  contentHeight: number,
) => {
  const size = Math.round(
    Math.max(contentWidth, contentHeight) * FONT_SIZE_TO_CONTENT_RATIO,
  );
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size));
};

/** text element used only to load and inline the badge font */
export const getExportAttributionFontElement = (
  fontSize: number,
  renderEnvironment?: RenderEnvironment,
) =>
  newTextElement({
    text: EXPORT_WATERMARK_TEXT,
    fontFamily: FONT_FAMILY_ID,
    fontSize,
    x: 0,
    y: 0,
    renderEnvironment,
  });

const CORNERS: Exclude<ExportAttributionPlacement, "below">[] = [
  "bottom-right",
  "bottom-left",
  "top-right",
  "top-left",
];

const boundsOverlap = (a: Bounds, b: Bounds) =>
  a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/**
 * Takes the export size without the badge and returns the export size with
 * the badge, plus where to draw it. The badge goes in the first empty corner
 * of the drawing area (bottom-right first); if every corner has something in
 * it, the export grows and the badge sits below the drawing.
 *
 * `obstacles` are the bounds of the exported elements, in export coordinates
 * (0,0 is the top-left of the exported image).
 */
export const layoutExportAttribution = ({
  width,
  height,
  exportPadding,
  obstacles = [],
  renderEnvironment,
}: {
  width: number;
  height: number;
  exportPadding: number;
  obstacles?: readonly Bounds[];
  /** measures the badge text (e.g. outside the browser) */
  renderEnvironment?: RenderEnvironment;
}): ExportAttributionLayout => {
  const fontSize = getExportAttributionFontSize(
    width - exportPadding * 2,
    height - exportPadding * 2,
  );
  const font = getFontString({ fontFamily: FONT_FAMILY_ID, fontSize });
  const textWidth = getLineWidth(
    EXPORT_WATERMARK_TEXT,
    font,
    renderEnvironment,
  );
  const logoSize = fontSize;
  const logoGap = Math.round(fontSize * 0.35);

  const badgeWidth = logoSize + logoGap + textWidth;
  const badgeHeight = logoSize;
  // keep the badge off the image edge even when exporting a frame (padding 0)
  const margin = Math.max(exportPadding, 8);
  const spacing = Math.round(fontSize * 0.35);

  // inside the drawing area: flush with the drawing's edges, so a crop that
  // removes the badge also cuts into the outermost shapes. Frame exports have
  // no padding, so keep a small inset from the frame border.
  const inset = exportPadding > 0 ? exportPadding : margin;
  // empty space kept between the badge and any element
  const clearance = Math.round(fontSize * 0.5);
  const innerWidth = width - inset * 2;
  const innerHeight = height - inset * 2;

  if (badgeWidth <= innerWidth && badgeHeight <= innerHeight) {
    for (const corner of CORNERS) {
      const x = corner.endsWith("right") ? width - inset - badgeWidth : inset;
      const y = corner.startsWith("bottom")
        ? height - inset - badgeHeight
        : inset;
      const area: Bounds = [
        x - clearance,
        y - clearance,
        x + badgeWidth + clearance,
        y + badgeHeight + clearance,
      ];
      if (!obstacles.some((obstacle) => boundsOverlap(area, obstacle))) {
        return {
          placement: corner,
          width,
          height,
          x,
          y,
          badgeWidth,
          badgeHeight,
          fontSize,
          font,
          logoSize,
        };
      }
    }
  }

  // every corner is taken (or the drawing is smaller than the badge):
  // grow the export and put the badge below the drawing
  const y = height - exportPadding + spacing;
  const nextWidth = Math.max(width, badgeWidth + margin * 2);
  const nextHeight = y + badgeHeight + margin;

  return {
    placement: "below",
    width: nextWidth,
    height: nextHeight,
    x: nextWidth - margin - badgeWidth,
    y,
    badgeWidth,
    badgeHeight,
    fontSize,
    font,
    logoSize,
  };
};

type AttributionColorOptions = {
  exportWithDarkMode: boolean;
  exportBackground: boolean;
  /** canvas background; the badge contrasts with it when it is exported */
  viewBackgroundColor: string | null;
};

const getAttributionColors = ({
  exportWithDarkMode,
  exportBackground,
  viewBackgroundColor,
}: AttributionColorOptions) => {
  if (
    !exportBackground ||
    !viewBackgroundColor ||
    isTransparent(viewBackgroundColor)
  ) {
    return {
      text: applyDarkModeFilter(TEXT_COLOR, exportWithDarkMode),
      logo: applyDarkModeFilter(LOGO_COLOR, exportWithDarkMode),
      mark: applyDarkModeFilter(CORNER_WATERMARK_COLOR, exportWithDarkMode),
      // transparent exports can land on any page colour, so give the badge a
      // thin contrasting outline to keep it readable on light and dark pages
      halo: exportWithDarkMode
        ? "rgba(18, 18, 18, 0.85)"
        : "rgba(255, 255, 255, 0.85)",
    };
  }
  // follow the colour the background is actually painted with, so a dark
  // custom background (or a light one in dark mode) still gets a readable badge
  const onDarkBackground = isColorDark(
    applyDarkModeFilter(viewBackgroundColor, exportWithDarkMode),
  );
  return {
    text: applyDarkModeFilter(TEXT_COLOR, onDarkBackground),
    logo: applyDarkModeFilter(LOGO_COLOR, onDarkBackground),
    mark: applyDarkModeFilter(CORNER_WATERMARK_COLOR, onDarkBackground),
    halo: null,
  };
};

/** text is right-aligned to the badge edge so it never overflows the image */
const getTextAnchor = (layout: ExportAttributionLayout) => ({
  x: layout.x + layout.badgeWidth,
  // approximate optical centre of the text next to the logo
  y: layout.y + layout.badgeHeight / 2 + layout.fontSize * 0.35,
});

export const renderExportAttributionToCanvas = (
  canvas: HTMLCanvasElement,
  layout: ExportAttributionLayout,
  opts: AttributionColorOptions & {
    scale: number;
    /** device pixels the canvas is shifted by (a tile of a larger image) */
    offsetX?: number;
    offsetY?: number;
    /** draws the logo, e.g. `renderEnvironment.createPath` */
    createPath?: (svgPath: string) => Path2D;
  },
) => {
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  const colors = getAttributionColors(opts);
  const haloWidth = layout.fontSize * 0.3;

  context.save();
  context.setTransform(
    opts.scale,
    0,
    0,
    opts.scale,
    -(opts.offsetX ?? 0),
    -(opts.offsetY ?? 0),
  );
  context.globalAlpha = CORNER_WATERMARK_OPACITY;

  // the export's own path factory (e.g. a popout window's, or Node's),
  // else the canvas window's Path2D
  const ownerWindow = canvas.ownerDocument?.defaultView as
    | (Window & typeof globalThis)
    | null
    | undefined;
  const createPath =
    opts.createPath ??
    (ownerWindow?.Path2D
      ? (path: string) => new ownerWindow.Path2D(path)
      : null);
  if (createPath) {
    const logoScale = layout.logoSize / EXCALIDRAW_LOGO_ICON_VIEWBOX;
    const logo = createPath(EXCALIDRAW_LOGO_ICON_PATH);
    context.save();
    context.translate(layout.x, layout.y);
    context.scale(logoScale, logoScale);
    if (colors.halo) {
      context.lineJoin = "round";
      context.lineWidth = haloWidth / logoScale;
      context.strokeStyle = colors.halo;
      context.stroke(logo);
    }
    context.fillStyle = colors.mark;
    context.fill(logo);
    context.restore();
  }

  const anchor = getTextAnchor(layout);
  context.font = layout.font;
  context.textAlign = "right";
  context.textBaseline = "alphabetic";
  if (colors.halo) {
    context.lineJoin = "round";
    context.lineWidth = haloWidth;
    context.strokeStyle = colors.halo;
    context.strokeText(EXPORT_WATERMARK_TEXT, anchor.x, anchor.y);
  }
  context.fillStyle = colors.mark;
  context.fillText(EXPORT_WATERMARK_TEXT, anchor.x, anchor.y);

  context.restore();
};

export const renderExportAttributionToSvg = (
  svgRoot: SVGSVGElement,
  layout: ExportAttributionLayout,
  opts: AttributionColorOptions & {
    format: ExportAttributionFormat;
    /** false draws the mark without the excalidraw.com link */
    link?: boolean;
  },
) => {
  const doc = svgRoot.ownerDocument;
  const colors = getAttributionColors(opts);
  const haloWidth = layout.fontSize * 0.3;

  const withLink = opts.link !== false;
  const link = doc.createElementNS(SVG_NS, withLink ? "a" : "g");
  link.setAttribute("class", "excalidraw-attribution");
  link.setAttribute("opacity", `${CORNER_WATERMARK_OPACITY}`);
  if (withLink) {
    link.setAttribute("href", getExportAttributionUrl(opts.format));
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }

  const title = doc.createElementNS(SVG_NS, "title");
  title.textContent = EXPORT_ATTRIBUTION_LINK_TITLE;
  if (withLink) {
    link.appendChild(title);
  }

  const logoScale = layout.logoSize / EXCALIDRAW_LOGO_ICON_VIEWBOX;
  const logo = doc.createElementNS(SVG_NS, "path");
  logo.setAttribute("d", EXCALIDRAW_LOGO_ICON_PATH);
  logo.setAttribute(
    "transform",
    `translate(${layout.x} ${layout.y}) scale(${logoScale})`,
  );
  logo.setAttribute("fill", colors.mark);
  if (colors.halo) {
    logo.setAttribute("stroke", colors.halo);
    logo.setAttribute("stroke-width", `${haloWidth / logoScale}`);
    logo.setAttribute("stroke-linejoin", "round");
    logo.setAttribute("paint-order", "stroke");
  }
  link.appendChild(logo);

  const anchor = getTextAnchor(layout);
  const text = doc.createElementNS(SVG_NS, "text");
  text.setAttribute("x", `${anchor.x}`);
  text.setAttribute("y", `${anchor.y}`);
  text.setAttribute("text-anchor", "end");
  text.setAttribute(
    "font-family",
    getFontFamilyString({ fontFamily: FONT_FAMILY_ID }),
  );
  text.setAttribute("font-size", `${layout.fontSize}px`);
  text.setAttribute("fill", colors.mark);
  if (colors.halo) {
    text.setAttribute("stroke", colors.halo);
    text.setAttribute("stroke-width", `${haloWidth}`);
    text.setAttribute("stroke-linejoin", "round");
    text.setAttribute("paint-order", "stroke");
  }
  text.textContent = EXPORT_WATERMARK_TEXT;
  link.appendChild(text);

  svgRoot.appendChild(link);
};

// ---------------------------------------------------------------------------
// center watermark ("center" style)
// ---------------------------------------------------------------------------

/**
 * "corner": the small "Made with Excalidraw" badge in an empty corner.
 * "center": a large faint "Excalidraw" across the middle, behind the shapes,
 * so the drawing stays readable and no crop can remove it.
 */
export type ExportAttributionStyle = "corner" | "center";

/** how visible the center watermark is */
export type ExportAttributionStrength = "faint" | "medium" | "strong";

export const EXPORT_ATTRIBUTION_STRENGTHS: readonly ExportAttributionStrength[] =
  ["faint", "medium", "strong"];

/** text of the large watermark behind the drawing */
export const CENTER_WATERMARK_TEXT = "Excalidraw";

/**
 * The center watermark is large, so it is drawn very faintly. Dark
 * backgrounds need a little more: the same opacity nearly disappears there.
 */
const CENTER_WATERMARK_OPACITY: Record<
  "light" | "dark",
  Record<ExportAttributionStrength, number>
> = {
  light: { faint: 0.08, medium: 0.14, strong: 0.22 },
  dark: { faint: 0.14, medium: 0.22, strong: 0.32 },
};

export type CenterWatermarkLayout = {
  /** centre of the text, in export coordinates (scene units) */
  x: number;
  /** text baseline */
  y: number;
  fontSize: number;
  font: FontString;
};

/** share of the drawing's width the center watermark spans */
// small: about a quarter of the drawing's width (was 70%)
const CENTER_WATERMARK_WIDTH_RATIO = 0.25;
const CENTER_WATERMARK_HEIGHT_RATIO = 0.2;
const CENTER_WATERMARK_MIN_FONT_SIZE = 12;

/** text element used only to load and inline the center watermark's font */
export const getCenterWatermarkFontElement = (
  fontSize: number,
  renderEnvironment?: RenderEnvironment,
) =>
  newTextElement({
    text: CENTER_WATERMARK_TEXT,
    fontFamily: FONT_FAMILY_ID,
    fontSize,
    x: 0,
    y: 0,
    renderEnvironment,
  });

/**
 * Sizes the center watermark to span most of the drawing's width (and no
 * more than about 60% of its height), centred in the export. The export size
 * doesn't change.
 */
export const layoutCenterWatermark = ({
  width,
  height,
  exportPadding,
  renderEnvironment,
}: {
  width: number;
  height: number;
  exportPadding: number;
  renderEnvironment?: RenderEnvironment;
}): CenterWatermarkLayout => {
  const contentWidth = Math.max(1, width - exportPadding * 2);
  const contentHeight = Math.max(1, height - exportPadding * 2);

  const baseSize = 100;
  const baseWidth =
    getLineWidth(
      CENTER_WATERMARK_TEXT,
      getFontString({ fontFamily: FONT_FAMILY_ID, fontSize: baseSize }),
      renderEnvironment,
    ) || baseSize * CENTER_WATERMARK_TEXT.length * 0.5;

  const fontSize = Math.max(
    CENTER_WATERMARK_MIN_FONT_SIZE,
    Math.round(
      Math.min(
        (baseSize * contentWidth * CENTER_WATERMARK_WIDTH_RATIO) / baseWidth,
        contentHeight * CENTER_WATERMARK_HEIGHT_RATIO,
      ),
    ),
  );

  return {
    x: width / 2,
    // baseline placed so the letters sit optically centred
    y: height / 2 + fontSize * 0.35,
    fontSize,
    font: getFontString({ fontFamily: FONT_FAMILY_ID, fontSize }),
  };
};

type CenterWatermarkOptions = AttributionColorOptions & {
  strength?: ExportAttributionStrength;
};

const isOnDarkBackground = ({
  exportWithDarkMode,
  exportBackground,
  viewBackgroundColor,
}: AttributionColorOptions) =>
  !exportBackground ||
  !viewBackgroundColor ||
  isTransparent(viewBackgroundColor)
    ? exportWithDarkMode
    : isColorDark(applyDarkModeFilter(viewBackgroundColor, exportWithDarkMode));

export const getCenterWatermarkOpacity = (opts: CenterWatermarkOptions) =>
  CENTER_WATERMARK_OPACITY[isOnDarkBackground(opts) ? "dark" : "light"][
    opts.strength ?? "faint"
  ] ?? CENTER_WATERMARK_OPACITY.light.faint;

/**
 * Draws the center watermark *behind* what is already on the canvas
 * (destination-over), then the background behind both. Call it after the
 * drawing has been rendered on a transparent canvas.
 */
export const renderCenterWatermarkToCanvas = (
  canvas: HTMLCanvasElement,
  layout: CenterWatermarkLayout,
  opts: CenterWatermarkOptions & {
    scale: number;
    /** device pixels the canvas is shifted by (a tile of a larger image) */
    offsetX?: number;
    offsetY?: number;
    /** background to paint behind the drawing and the watermark, if any */
    backgroundFill: string | null;
  },
) => {
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  const colors = getAttributionColors(opts);

  context.save();
  context.setTransform(
    opts.scale,
    0,
    0,
    opts.scale,
    -(opts.offsetX ?? 0),
    -(opts.offsetY ?? 0),
  );
  context.globalCompositeOperation = "destination-over";
  context.globalAlpha = getCenterWatermarkOpacity(opts);
  context.font = layout.font;
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  context.fillStyle = colors.logo;
  context.fillText(CENTER_WATERMARK_TEXT, layout.x, layout.y);
  context.restore();

  if (opts.backgroundFill) {
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = opts.backgroundFill;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.restore();
  }
};

/**
 * Adds the center watermark to an SVG as a link. Call it after the
 * background and before the elements, so it sits behind them.
 */
export const renderCenterWatermarkToSvg = (
  svgRoot: SVGSVGElement,
  layout: CenterWatermarkLayout,
  opts: CenterWatermarkOptions & {
    format: ExportAttributionFormat;
    /** false draws the mark without the excalidraw.com link */
    link?: boolean;
  },
) => {
  const doc = svgRoot.ownerDocument;
  const colors = getAttributionColors(opts);

  const withLink = opts.link !== false;
  const link = doc.createElementNS(SVG_NS, withLink ? "a" : "g");
  link.setAttribute(
    "class",
    "excalidraw-attribution excalidraw-attribution--center",
  );
  if (withLink) {
    link.setAttribute("href", getExportAttributionUrl(opts.format, "center"));
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }
  link.setAttribute("opacity", `${getCenterWatermarkOpacity(opts)}`);

  const title = doc.createElementNS(SVG_NS, "title");
  title.textContent = EXPORT_ATTRIBUTION_LINK_TITLE;
  if (withLink) {
    link.appendChild(title);
  }

  const text = doc.createElementNS(SVG_NS, "text");
  text.setAttribute("x", `${layout.x}`);
  text.setAttribute("y", `${layout.y}`);
  text.setAttribute("text-anchor", "middle");
  text.setAttribute(
    "font-family",
    getFontFamilyString({ fontFamily: FONT_FAMILY_ID }),
  );
  text.setAttribute("font-size", `${layout.fontSize}px`);
  text.setAttribute("fill", colors.logo);
  text.textContent = CENTER_WATERMARK_TEXT;
  link.appendChild(text);

  svgRoot.appendChild(link);
};
