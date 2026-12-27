/** A draw.io style string, `ellipse;fillColor=#dae8fc;dashed=1;`, as a map. A
 * bare first token (`ellipse`, `text`, `swimlane`) is kept under `base`. */
export type DrawioStyle = Record<string, string | undefined> & {
  base?: string;
};

export const parseStyle = (style: string | null | undefined): DrawioStyle => {
  const result: DrawioStyle = {};
  for (const [index, part] of (style ?? "").split(";").entries()) {
    if (!part) {
      continue;
    }
    const separator = part.indexOf("=");
    if (separator === -1) {
      if (index === 0) {
        result.base = part;
      } else {
        result[part] = "1";
      }
      continue;
    }
    result[part.slice(0, separator)] = part.slice(separator + 1);
  }
  // draw.io's stylesheet sets these for its `text` style
  return result.base === "text"
    ? { align: "left", verticalAlign: "top", ...result }
    : result;
};

export const styleNumber = (
  style: DrawioStyle,
  key: string,
  fallback: number,
) => {
  const value = Number.parseFloat(style[key] ?? "");
  return Number.isFinite(value) ? value : fallback;
};

export const styleFlag = (style: DrawioStyle, key: string, fallback = false) =>
  style[key] === undefined
    ? fallback
    : style[key] === "1" || style[key] === "true";

/** Excalidraw's palette (`COLOR_PALETTE` in `@excalidraw/common`), which the
 * editor package doesn't export. Shades are open-color 50/200/400/600/800. */
const PALETTE = {
  gray: ["#f8f9fa", "#e9ecef", "#ced4da", "#868e96", "#343a40"],
  red: ["#fff5f5", "#ffc9c9", "#ff8787", "#fa5252", "#e03131"],
  pink: ["#fff0f6", "#fcc2d7", "#f783ac", "#e64980", "#c2255c"],
  grape: ["#f8f0fc", "#eebefa", "#da77f2", "#be4bdb", "#9c36b5"],
  violet: ["#f3f0ff", "#d0bfff", "#9775fa", "#7950f2", "#6741d9"],
  blue: ["#e7f5ff", "#a5d8ff", "#4dabf7", "#228be6", "#1971c2"],
  cyan: ["#e3fafc", "#99e9f2", "#3bc9db", "#15aabf", "#0c8599"],
  teal: ["#e6fcf5", "#96f2d7", "#38d9a9", "#12b886", "#099268"],
  green: ["#ebfbee", "#b2f2bb", "#69db7c", "#40c057", "#2f9e44"],
  yellow: ["#fff9db", "#ffec99", "#ffd43b", "#fab005", "#f08c00"],
  orange: ["#fff4e6", "#ffd8a8", "#ffa94d", "#fd7e14", "#e8590c"],
  bronze: ["#f8f1ee", "#eaddd7", "#d2bab0", "#a18072", "#846358"],
} as const;

export const BLACK = "#1e1e1e";
export const WHITE = "#ffffff";
export const TRANSPARENT = "transparent";

type Rgb = [number, number, number];

const NAMED: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ffa500",
  gray: "#808080",
  grey: "#808080",
  purple: "#800080",
};

const parseRgb = (value: string): Rgb | null => {
  const key = value.toLowerCase();
  const hex = (Object.hasOwn(NAMED, key) ? NAMED[key]! : value).replace(
    /^#/,
    "",
  );
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return [0, 1, 2].map((i) => Number.parseInt(hex[i]! + hex[i]!, 16)) as Rgb;
  }
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) {
    return [0, 2, 4].map((i) =>
      Number.parseInt(hex.slice(i, i + 2), 16),
    ) as Rgb;
  }
  const rgb = value.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
};

const toHsl = ([r, g, b]: Rgb) => {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) {
    return { h: 0, s: 0, l };
  }
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === rn
      ? ((gn - bn) / d + 6) % 6
      : max === gn
      ? (bn - rn) / d + 2
      : (rn - gn) / d + 4;
  return { h: h * 60, s, l };
};

const HUES = [
  ...(Object.keys(PALETTE) as (keyof typeof PALETTE)[])
    .filter((name) => name !== "gray" && name !== "bronze")
    .map((name) => ({ name, hue: toHsl(parseRgb(PALETTE[name][3])!).h })),
  // the palette has no lime: yellow-greens read as green, not as yellow
  { name: "green" as const, hue: 85 },
];

const hueDistance = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

export type ColorRole = "stroke" | "fill" | "text";

/** Too light to draw lines with on a white canvas (also true for "none"). */
export const isLight = (value: string) => {
  const rgb = parseRgb(value);
  return !rgb || toHsl(rgb).l > 0.8;
};

/**
 * A draw.io colour moved into Excalidraw's palette: the nearest hue, in the
 * shade Excalidraw uses for that role (dark strokes and text, light fills,
 * darker fills only where the original was dark, so light text stays legible).
 * `undefined` means draw.io's default for the role, `none` means no colour.
 */
export const mapColor = (
  value: string | undefined,
  role: ColorRole,
): string => {
  if (value === undefined || value === "default" || value === "inherit") {
    return role === "fill" ? TRANSPARENT : BLACK;
  }
  if (value === "none" || value === "transparent") {
    return TRANSPARENT;
  }
  const lightDark = value.match(/^light-dark\(\s*([^,]+),/i);
  const rgb = parseRgb(lightDark ? lightDark[1]!.trim() : value);
  if (!rgb) {
    return role === "fill" ? TRANSPARENT : BLACK;
  }
  const { h, s, l } = toHsl(rgb);
  // near-black text and strokes (AWS's #232F3E navy) read as black, not as a hue
  if (s < 0.12 || l > 0.97 || l < 0.08 || (role !== "fill" && l < 0.25)) {
    if (role === "fill") {
      // an explicit white fill stays white (a card on a coloured panel); only
      // draw.io's unset default fill becomes transparent, above
      return l > 0.97
        ? WHITE
        : l > 0.85
        ? PALETTE.gray[1]
        : l > 0.6
        ? PALETTE.gray[2]
        : l > 0.35
        ? PALETTE.gray[3]
        : PALETTE.gray[4];
    }
    return l > 0.85 ? WHITE : l > 0.4 ? PALETTE.gray[3] : BLACK;
  }
  const family =
    s < 0.35 && h >= 10 && h <= 45
      ? "bronze"
      : HUES.reduce((best, candidate) =>
          hueDistance(candidate.hue, h) < hueDistance(best.hue, h)
            ? candidate
            : best,
        ).name;
  const shades = PALETTE[family];
  if (role !== "fill") {
    return l > 0.85 ? shades[1] : shades[4];
  }
  return l >= 0.93
    ? shades[0]
    : l >= 0.75
    ? shades[1]
    : l >= 0.55
    ? shades[2]
    : l >= 0.3
    ? shades[3]
    : shades[4];
};
