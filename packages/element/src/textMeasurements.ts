import {
  BOUND_TEXT_PADDING,
  DEFAULT_FONT_SIZE,
  DEFAULT_FONT_FAMILY,
  TEXT_RENDERING,
  getFontString,
  isTestEnv,
  normalizeEOL,
} from "@excalidraw/common";

import { getRenderEnvironment } from "./renderEnvironment";

import type { RenderEnvironment } from "./renderEnvironment";

import type { FontString, ExcalidrawTextElement } from "./types";

export const measureText = (
  text: string,
  font: FontString,
  lineHeight: ExcalidrawTextElement["lineHeight"],
  env?: RenderEnvironment,
) => {
  const _text = text
    .split("\n")
    // replace empty lines with single space because leading/trailing empty
    // lines would be stripped from computation
    .map((x) => x || " ")
    .join("\n");
  const fontSize = parseFloat(font);
  const height = getTextHeight(_text, fontSize, lineHeight);
  const width = getTextWidth(_text, font, env);
  return { width, height };
};

const DUMMY_TEXT = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".toLocaleUpperCase();

// FIXME rename to getApproxMinContainerWidth
export const getApproxMinLineWidth = (
  font: FontString,
  lineHeight: ExcalidrawTextElement["lineHeight"],
  env?: RenderEnvironment,
) => {
  const maxCharWidth = getMaxCharWidth(font, env);
  if (maxCharWidth === 0) {
    return (
      measureText(DUMMY_TEXT.split("").join("\n"), font, lineHeight, env)
        .width +
      BOUND_TEXT_PADDING * 2
    );
  }
  return maxCharWidth + BOUND_TEXT_PADDING * 2;
};

export const getMinTextElementWidth = (
  font: FontString,
  lineHeight: ExcalidrawTextElement["lineHeight"],
  env?: RenderEnvironment,
) => {
  return measureText("", font, lineHeight, env).width + BOUND_TEXT_PADDING * 2;
};

export const isMeasureTextSupported = () => {
  const width = getTextWidth(
    DUMMY_TEXT,
    getFontString({
      fontSize: DEFAULT_FONT_SIZE,
      fontFamily: DEFAULT_FONT_FAMILY,
    }),
  );
  return width > 0;
};

export const normalizeText = (text: string) => {
  return (
    normalizeEOL(text)
      // replace tabs with spaces so they render and measure correctly
      .replace(/\t/g, "        ")
  );
};

const splitIntoLines = (text: string) => {
  return normalizeText(text).split("\n");
};

/**
 * To get unitless line-height (if unknown) we can calculate it by dividing
 * height-per-line by fontSize.
 *
 * Single-size on purpose: it only runs for old data without a `lineHeight`,
 * which never has range font sizes (`fontScale`).
 */
export const detectLineHeight = (textElement: ExcalidrawTextElement) => {
  const lineCount = splitIntoLines(textElement.text).length;
  return (textElement.height /
    lineCount /
    textElement.fontSize) as ExcalidrawTextElement["lineHeight"];
};

/**
 * We calculate the line height from the font size and the unitless line height,
 * aligning with the W3C spec.
 */
export const getLineHeightInPx = (
  fontSize: ExcalidrawTextElement["fontSize"],
  lineHeight: ExcalidrawTextElement["lineHeight"],
) => {
  return fontSize * lineHeight;
};

// FIXME rename to getApproxMinContainerHeight
// (single-size on purpose: a lower bound at the base size; a label's larger
// runs (`fontScale`) only make its lines taller)
export const getApproxMinLineHeight = (
  fontSize: ExcalidrawTextElement["fontSize"],
  lineHeight: ExcalidrawTextElement["lineHeight"],
) => {
  return getLineHeightInPx(fontSize, lineHeight) + BOUND_TEXT_PADDING * 2;
};

let customTextMetricsProvider: TextMetricsProvider | undefined;
/**
 * The lazily-built canvas-backed default provider per environment -- each
 * environment (e.g. each editor's owner window) measures on a canvas of its
 * own. A custom provider (the environment's `textMetrics`, or the global one
 * set with `setCustomTextMetricsProvider`) replaces it.
 */
const defaultTextMetricsProviders = new WeakMap<
  RenderEnvironment,
  TextMetricsProvider
>();

/**
 * Set a custom text metrics provider, for all text measured in an environment
 * without its own (`RenderEnvironment["textMetrics"]`) -- e.g. elements
 * created outside the editor, on a server. Pass `undefined` to go back to
 * measuring on a canvas.
 *
 * Useful for overriding the width calculation algorithm where canvas API is not available / desired.
 */
export const setCustomTextMetricsProvider = (
  provider: TextMetricsProvider | undefined,
) => {
  customTextMetricsProvider = provider;
  bumpTextMetricsEpoch();
};

let textMetricsEpoch = 0;

/**
 * A counter that changes whenever measured widths may have changed (a new
 * metrics provider, a font that finished loading). Caches of laid-out text
 * (the rich text layout) keep it in their keys.
 */
export const getTextMetricsEpoch = () => textMetricsEpoch;

export const bumpTextMetricsEpoch = () => {
  textMetricsEpoch++;
};

export interface TextMetricsProvider {
  /**
   * `fontString` is a CSS font shorthand. Styled (rich) text is measured per
   * run, so besides `getFontString`'s `"20px <family>"` it can carry a style
   * and weight, e.g. `"italic bold 20px <family>"`. SVG export measures
   * styled text too, so a server-side provider sees these strings.
   */
  getLineWidth(text: string, fontString: FontString): number;
}

class CanvasTextMetricsProvider implements TextMetricsProvider {
  private canvas: HTMLCanvasElement;

  constructor(env: RenderEnvironment) {
    this.canvas = getRenderEnvironment(env).createCanvas();
  }

  /**
   * We need to use the advance width as that's the closest thing to the browser wrapping algo, hence using it for:
   * - text wrapping
   * - wysiwyg editor (+padding)
   *
   * > The advance width is the distance between the glyph's initial pen position and the next glyph's initial pen position.
   */
  public getLineWidth(text: string, fontString: FontString): number {
    const context = this.canvas.getContext("2d")!;
    context.font = fontString;
    context.textRendering = TEXT_RENDERING;
    const metrics = context.measureText(text);
    const advanceWidth = metrics.width;

    // since in test env the canvas measureText algo
    // doesn't measure text and instead just returns number of
    // characters hence we assume that each letteris 10px
    if (isTestEnv()) {
      return advanceWidth * 10;
    }

    return advanceWidth;
  }
}

const getDefaultTextMetricsProvider = (
  env: RenderEnvironment | undefined,
): TextMetricsProvider => {
  const resolvedEnv = getRenderEnvironment(env);
  let provider = defaultTextMetricsProviders.get(resolvedEnv);
  if (!provider) {
    provider = new CanvasTextMetricsProvider(resolvedEnv);
    defaultTextMetricsProviders.set(resolvedEnv, provider);
  }
  return provider;
};

export const getLineWidth = (
  text: string,
  font: FontString,
  env?: RenderEnvironment,
) => {
  const resolvedEnv = getRenderEnvironment(env);
  const provider =
    resolvedEnv.textMetrics ??
    customTextMetricsProvider ??
    getDefaultTextMetricsProvider(resolvedEnv);
  return provider.getLineWidth(text, font);
};

export const getTextWidth = (
  text: string,
  font: FontString,
  env?: RenderEnvironment,
) => {
  const lines = splitIntoLines(text);
  let width = 0;
  lines.forEach((line) => {
    width = Math.max(width, getLineWidth(line, font, env));
  });

  return width;
};

export const getTextHeight = (
  text: string,
  fontSize: number,
  lineHeight: ExcalidrawTextElement["lineHeight"],
) => {
  const lineCount = splitIntoLines(text).length;
  return getLineHeightInPx(fontSize, lineHeight) * lineCount;
};

export const charWidth = (() => {
  // one env's metrics at a time: two realms measure the same font string
  // differently, so a different env drops the cache rather than mixing them.
  // Held weakly -- an editor's env closes over its owner window, and a strong
  // ref here would pin a closed popout's realm for the life of the process.
  let cachedEnv: WeakRef<RenderEnvironment> | undefined;
  let cachedCharWidth: { [key: FontString]: Array<number> } = {};

  const isCachedEnv = (resolvedEnv: RenderEnvironment) =>
    cachedEnv?.deref() === resolvedEnv;

  const selectEnv = (env: RenderEnvironment | undefined) => {
    const resolvedEnv = getRenderEnvironment(env);
    if (!isCachedEnv(resolvedEnv)) {
      cachedEnv = new WeakRef(resolvedEnv);
      cachedCharWidth = {};
    }
  };

  const calculate = (
    char: string,
    font: FontString,
    env?: RenderEnvironment,
  ) => {
    selectEnv(env);
    const unicode = char.charCodeAt(0);
    if (!cachedCharWidth[font]) {
      cachedCharWidth[font] = [];
    }
    if (cachedCharWidth[font][unicode] === undefined) {
      cachedCharWidth[font][unicode] = getLineWidth(char, font, env);
    }
    return cachedCharWidth[font][unicode];
  };

  const getCache = (font: FontString, env?: RenderEnvironment) =>
    isCachedEnv(getRenderEnvironment(env)) ? cachedCharWidth[font] : undefined;

  // dropped rather than emptied, so that the approximation helpers fall back
  // to measuring instead of reducing over an empty array
  const clearCache = (font: FontString) => {
    delete cachedCharWidth[font];
  };

  /**
   * Drops every size, weight and style of one family (every font string
   * ending in `px <fontFamilyString>`), as bold and italic runs cache under
   * their own font strings.
   */
  const clearCacheForFamily = (fontFamilyString: string) => {
    const suffix = `px ${fontFamilyString}`;
    for (const font of Object.keys(cachedCharWidth) as FontString[]) {
      if (font.endsWith(suffix)) {
        delete cachedCharWidth[font];
      }
    }
  };

  return {
    calculate,
    getCache,
    clearCache,
    clearCacheForFamily,
  };
})();

export const getMinCharWidth = (font: FontString, env?: RenderEnvironment) => {
  const cache = charWidth.getCache(font, env);
  if (!cache) {
    return 0;
  }
  const cacheWithOutEmpty = cache.filter((val) => val !== undefined);

  return Math.min(...cacheWithOutEmpty);
};

export const getMaxCharWidth = (font: FontString, env?: RenderEnvironment) => {
  const cache = charWidth.getCache(font, env);
  if (!cache) {
    return 0;
  }
  const cacheWithOutEmpty = cache.filter((val) => val !== undefined);
  return Math.max(...cacheWithOutEmpty);
};
