import { rough } from "@excalidraw/sloppy";
import {
  createPlaceholderEmbeddableLabel,
  drawElementOnCanvas,
  getElementAbsoluteCoords,
  isIframeLikeElement,
  isImageElement,
  isTextElement,
} from "@excalidraw/element";
import { getRenderEnvironment } from "@excalidraw/element/renderEnvironment";
import {
  TEXT_RENDERING,
  THEME,
  applyDarkModeFilter,
  getFontFamilyString,
} from "@excalidraw/common";

import type { FontFamily } from "@excalidraw/common";
import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

import {
  getElementLinkImg,
  getExternalLinkImg,
} from "../../components/hyperlink/helpers";

import type { StaticSceneRenderConfig } from "../../scene/types";

declare const GPUTextureUsage: Record<string, number>;

/**
 * A picture is 14 words: which element, its place in the atlas and size, its scale, and where it starts from the element.
 * Then for letters: up to four characters, the colour (0xaabbggrr) and the font size.
 */
const WORDS = 14;
/** From here on it is no element but the sign of a link. */
const ICON = 0xfffffff0;
/** From here on it is a letter, in the font of this number: at four places between two pixels, side by side. */
const LETTERS = 0xffffff00;
const WIDTH = 2048;
const MOST = 4096;

/**
 * Paints what the module has no code for into its atlas, with the editor's own functions for the 2D canvas: emoji, text in
 * other scripts and fonts, SVG files, sticky notes, embeds, and see-through shapes. And the letters of all other text, each once: browsers fit
 * them to the pixels in their own way on every system.
 */
export class Painter {
  private canvas: HTMLCanvasElement;
  private context: CanvasRenderingContext2D;
  private rc: ReturnType<typeof rough.canvas>;
  private waiting = new Set<unknown>();
  private fonts: FontFaceSet;
  /** fonts that text waits for, for a moment, rather than show in another one */
  private blocked = new Set<FontFamily>();
  private painted = false;
  private sheet: any;

  /** `again`: what was painted would look different now. */
  constructor(
    private device: any,
    document: Document,
    private again: () => void,
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = WIDTH;
    this.canvas.height = 256;
    // Kept off the graphics card: getting many small pictures from there and back takes longer than painting them here.
    this.context = this.canvas.getContext("2d", {
      willReadFrequently: true,
    })!;
    this.rc = rough.canvas(this.canvas);
    this.fonts = document.fonts;
    this.fonts.addEventListener("loadingdone", this.onFonts);
  }

  private onFonts = () => this.painted && this.again();

  destroy() {
    this.fonts.removeEventListener("loadingdone", this.onFonts);
  }

  /** Paints texts whose fonts are no longer waited for. */
  unblock({ renderConfig }: StaticSceneRenderConfig) {
    for (const family of this.blocked) {
      if (!renderConfig.isFontBlocked?.(family)) {
        this.blocked.clear();
        return true;
      }
    }
    return false;
  }

  private later(key: unknown, when: Promise<unknown>) {
    if (!this.waiting.has(key)) {
      this.waiting.add(key);
      when.then(this.again);
    }
  }

  paint(
    list: Uint32Array,
    atlas: any,
    config: StaticSceneRenderConfig,
    elementOf: (slot: number) => ExcalidrawElement,
  ) {
    const floats = new Float32Array(list.buffer, list.byteOffset, list.length);
    this.painted = true;
    let from = 0;
    while (from < list.length) {
      // As many as fit, side by side in rows.
      const places: number[] = [];
      let x = 0;
      let y = 0;
      let row = 0;
      let width = WIDTH;
      let k = from;
      for (; k < list.length; k += WORDS) {
        const w = this.width(list, k);
        const h = list[k + 4];
        if (x && x + w > WIDTH) {
          x = 0;
          y += row;
          row = 0;
        }
        if (y && y + h > MOST) {
          break;
        }
        places.push(x, y);
        width = Math.max(width, x + w);
        x += w;
        row = Math.max(row, h);
      }
      const { canvas, context } = this;
      if (canvas.width < width || canvas.height < y + row) {
        canvas.width = Math.max(canvas.width, width);
        canvas.height = Math.max(
          canvas.height,
          Math.min(Math.max(y + row, canvas.height * 2), MOST),
        );
      } else {
        context.clearRect(0, 0, canvas.width, y + row);
      }
      for (let j = from, p = 0; j < k; j += WORDS, p += 2) {
        if (list[j] >= LETTERS && list[j] < ICON) {
          this.letter(list, floats, j, places[p], places[p + 1]);
          continue;
        }
        context.save();
        context.beginPath();
        context.rect(places[p], places[p + 1], list[j + 3], list[j + 4]);
        context.clip();
        const s = floats[j + 5];
        context.setTransform(
          s,
          0,
          0,
          s,
          places[p] - floats[j + 6],
          places[p + 1] - floats[j + 7],
        );
        try {
          if (list[j] >= ICON) {
            this.icon(list[j] - ICON === 2, config);
          } else {
            this.element(elementOf(list[j]), config);
          }
        } catch (error) {
          console.error(error);
        }
        context.restore();
      }
      // Out of the canvas at once, for that is slow however little it is, and from there each to its place.
      const { device } = this;
      if (
        this.sheet?.width !== canvas.width ||
        this.sheet?.height !== canvas.height
      ) {
        this.sheet?.destroy();
        this.sheet = device.createTexture({
          size: [canvas.width, canvas.height],
          format: "rgba8unorm",
          usage:
            GPUTextureUsage.COPY_SRC |
            GPUTextureUsage.COPY_DST |
            GPUTextureUsage.RENDER_ATTACHMENT,
        });
      }
      device.queue.copyExternalImageToTexture(
        { source: canvas },
        { texture: this.sheet, premultipliedAlpha: true },
        [canvas.width, Math.min(y + row, canvas.height)],
      );
      const encoder = device.createCommandEncoder();
      for (let j = from, p = 0; j < k; j += WORDS, p += 2) {
        encoder.copyTextureToTexture(
          { texture: this.sheet, origin: [places[p], places[p + 1]] },
          { texture: atlas, origin: [list[j + 1], list[j + 2]] },
          [this.width(list, j), list[j + 4]],
        );
      }
      device.queue.submit([encoder.finish()]);
      from = k;
    }
  }

  private width(list: Uint32Array, j: number) {
    return list[j] >= LETTERS && list[j] < ICON ? 4 * list[j + 3] : list[j + 3];
  }

  private families: string[] = [];

  private letter(
    list: Uint32Array,
    floats: Float32Array,
    j: number,
    left: number,
    top: number,
  ) {
    const { context } = this;
    const number = list[j] - LETTERS;
    const w = list[j + 3];
    const scale = floats[j + 5];
    const color = list[j + 12];
    const text = String.fromCodePoint(
      ...list.subarray(j + 8, j + 12).filter(Boolean),
    );
    const font = `${floats[j + 13]}px ${(this.families[number] ??=
      getFontFamilyString({ fontFamily: number }))}`;
    context.save();
    context.font = font;
    context.textRendering = TEXT_RENDERING;
    context.direction = "ltr";
    context.textAlign = "left";
    context.fillStyle = `rgb(${color & 255}, ${(color >> 8) & 255}, ${
      (color >> 16) & 255
    })`;
    for (let k = 0; k < 4; k++) {
      context.setTransform(
        scale,
        0,
        0,
        scale,
        left + k * w + k / 4 - floats[j + 6],
        top - floats[j + 7],
      );
      context.fillText(text, 0, 0);
    }
    context.restore();
  }

  /** Around the element's own corner. The module sees to how solid it is, but not for embeds, whose label always is. */
  private element(
    element: ExcalidrawElement,
    { renderConfig, scale: dpr, allElementsMap }: StaticSceneRenderConfig,
  ) {
    const { context } = this;
    const { width, height } = element;
    if (
      isTextElement(element) &&
      renderConfig.isFontBlocked?.(element.fontFamily)
    ) {
      this.blocked.add(element.fontFamily);
      return;
    }
    // not the middle of its size: lines can start anywhere
    const [, , , , cx, cy] = getElementAbsoluteCoords(element, allElementsMap);
    context.translate(cx - element.x, cy - element.y);
    context.rotate(element.angle);
    if (isImageElement(element)) {
      const image =
        element.fileId && renderConfig.imageCache.get(element.fileId)?.image;
      if (image && !(image instanceof Promise)) {
        context.scale(element.scale[0], element.scale[1]);
      } else {
        // The browser needs a moment for the icon that stands in for it.
        this.later(
          "placeholder",
          new Promise((resolve) => setTimeout(resolve, 200)),
        );
      }
    }
    context.translate(element.x - cx, element.y - cy);
    if (!isIframeLikeElement(element)) {
      drawElementOnCanvas(element as any, this.rc, context, renderConfig);
      return;
    }
    context.globalAlpha = element.opacity / 100;
    drawElementOnCanvas(element as any, this.rc, context, renderConfig);
    if (
      width &&
      height &&
      (element.type === "iframe" ||
        renderConfig.embedsValidationStatus.get(element.id) !== true)
    ) {
      const label = createPlaceholderEmbeddableLabel(
        element as any,
        renderConfig.renderEnvironment,
      );
      context.globalAlpha = 1;
      context.translate(label.x - element.x, label.y - element.y);
      if (!element.angle) {
        // On whole pixels, like other text: the corner of the canvas that it would have by itself.
        const { a, d, e, f } = context.getTransform();
        const margin =
          ((label as ExcalidrawTextElement).fontSize / 2 / dpr) * a;
        context.setTransform(
          a,
          0,
          0,
          d,
          Math.round(e - margin) + margin,
          Math.round(f - margin) + margin,
        );
      }
      drawElementOnCanvas(label, this.rc, context, renderConfig);
    }
  }

  private icon(
    toElement: boolean,
    { appState, renderConfig }: StaticSceneRenderConfig,
  ) {
    const { context } = this;
    const env = getRenderEnvironment(renderConfig.renderEnvironment);
    const sign = toElement ? getElementLinkImg(env) : getExternalLinkImg(env);
    if (sign.status !== "decoded") {
      this.later(sign, sign.settled);
      return;
    }
    context.fillStyle = "#ffffff";
    context.fillStyle = applyDarkModeFilter(
      appState.viewBackgroundColor || "#ffffff",
      appState.theme === THEME.DARK,
    );
    context.fillRect(0, 0, 12, 12);
    context.drawImage(sign.img, 0, 0, 12, 12);
  }

  private colors = new Map<string, string>();

  /** Any CSS colour as #rrggbbaa, which is all the module reads. */
  hex(color: string): string {
    if (color[0] === "#") {
      return color;
    }
    let hex = this.colors.get(color);
    if (hex === undefined) {
      const { context } = this;
      context.fillStyle = "#000000";
      context.fillStyle = color;
      const plain = context.fillStyle as string;
      const [r, g, b, a] = (plain.match(/[\d.]+/g) ?? []).map(Number);
      hex =
        plain[0] === "#"
          ? plain
          : `#${[r, g, b, a * 255]
              .map((v) => Math.round(v).toString(16).padStart(2, "0"))
              .join("")}`;
      this.colors.set(color, hex);
    }
    return hex;
  }
}
