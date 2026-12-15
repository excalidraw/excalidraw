import { seededRandom } from "@excalidraw/common";

import type { RenderEnvironment } from "@excalidraw/element";

/**
 * A texel's side, in device pixels. At one device pixel, the texture reads as
 * grain rather than as lines of words, and it's smeared anyway: the pattern
 * is anchored to the scene, which rarely lands on a whole device pixel.
 */
export const TEXT_STUB_TEXEL_SIZE = 2;
/**
 * A line of text: rows of ink sharing their word breaks, like the glyphs of
 * one line, then empty rows between it and the next.
 */
const LINE_INK_ROWS = 2;
const LINE_HEIGHT = 3;
/**
 * The texture's side, in texels: a multiple of the line height, so that the
 * texture tiles seamlessly.
 */
const TEXTURE_SIZE = 32 * LINE_HEIGHT;
/** A word's and a gap's lengths, in texels. */
const WORD_LENGTH = { min: 3, max: 8 };
const GAP_LENGTH = { min: 1, max: 2 };
/** A column's ink, at random within a word: glyphs' strokes are vertical. */
const MIN_INK = 0.5;
/**
 * The texture's mean alpha: that of small text in its box, as measured for
 * Excalifont and the system fonts (0.12 – 0.15). Any darker, and a text stub
 * reads as redaction rather than as text.
 */
const MEAN_ALPHA = 0.14;
/** Fixed, so that the texture never shimmers from one frame to the next. */
const SEED = 1;

/**
 * The texture's alpha, row by row: lines of words of random length and
 * column-wise ink, separated by gaps, scaled to the mean alpha.
 */
export const generateTextStubAlpha = () => {
  const random = seededRandom(SEED);
  const between = ({ min, max }: { min: number; max: number }) =>
    min + Math.floor(random() * (max - min + 1));
  const ink = new Float64Array(TEXTURE_SIZE * TEXTURE_SIZE);
  for (let line = 0; line < TEXTURE_SIZE; line += LINE_HEIGHT) {
    // start each line mid-word, so that the lines' word breaks don't align
    let x = -between({ min: 0, max: WORD_LENGTH.max });
    while (x < TEXTURE_SIZE) {
      const wordEnd = x + between(WORD_LENGTH);
      for (; x < wordEnd; x++) {
        const columnInk = MIN_INK + random() * (1 - MIN_INK);
        for (let y = line; y < line + LINE_INK_ROWS; y++) {
          if (x >= 0 && x < TEXTURE_SIZE) {
            ink[y * TEXTURE_SIZE + x] = columnInk;
          }
        }
      }
      x += between(GAP_LENGTH);
    }
  }
  const mean = ink.reduce((sum, value) => sum + value, 0) / ink.length;
  return Uint8ClampedArray.from(ink, (value) =>
    Math.round(((value * MEAN_ALPHA) / mean) * 255),
  );
};

const textStubPatterns = new WeakMap<
  RenderEnvironment,
  { texture: HTMLCanvasElement; patterns: Map<string, CanvasPattern> }
>();

const createTexture = (renderEnvironment: RenderEnvironment) => {
  const canvas = renderEnvironment.createCanvas();
  canvas.width = canvas.height = TEXTURE_SIZE;
  const context = canvas.getContext("2d")!;
  const imageData = context.createImageData(TEXTURE_SIZE, TEXTURE_SIZE);
  generateTextStubAlpha().forEach((alpha, index) => {
    imageData.data[index * 4 + 3] = alpha;
  });
  context.putImageData(imageData, 0, 0);
  return canvas;
};

/**
 * The text texture tinted with a color, as a repeating pattern: one per
 * color and render environment, and a scene has only a handful of text
 * colors. The caller sets its transform.
 */
export const getTextStubPattern = (
  renderEnvironment: RenderEnvironment,
  color: string,
) => {
  let entry = textStubPatterns.get(renderEnvironment);
  if (!entry) {
    entry = { texture: createTexture(renderEnvironment), patterns: new Map() };
    textStubPatterns.set(renderEnvironment, entry);
  }
  let pattern = entry.patterns.get(color);
  if (!pattern) {
    const canvas = renderEnvironment.createCanvas();
    canvas.width = canvas.height = TEXTURE_SIZE;
    const context = canvas.getContext("2d")!;
    context.drawImage(entry.texture, 0, 0);
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    pattern = context.createPattern(canvas, "repeat") ?? undefined;
    if (!pattern) {
      return color;
    }
    entry.patterns.set(color, pattern);
  }
  return pattern;
};
