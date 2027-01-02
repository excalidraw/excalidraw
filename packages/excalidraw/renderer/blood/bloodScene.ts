/**
 * Draws the static canvas with the Blood renderer (WASM and WebGPU) instead of the 2D canvas.
 *
 * The elements stay here. The module has a copy, and after each change it gets only what is different: elements that only
 * moved or turned as numbers, the others as JSON. Until the module is loaded, or without WebGPU, the caller draws as before.
 */
import {
  ELEMENT_READY_TO_ERASE_OPACITY,
  THEME,
  applyDarkModeFilter,
  debounce,
} from "@excalidraw/common";
import {
  getBoundTextElement,
  getCommonFrameId,
  getFrameChildrenInsertionIndex,
  getTargetFrame,
  isElementLink,
  isImageElement,
  shouldApplyFrameClip,
} from "@excalidraw/element";

import type { GroupMove } from "@excalidraw/element";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import { Painter } from "./painter";
import { SceneGpu } from "./sceneGpu";

import type { StaticSceneRenderConfig } from "../../scene/types";

/** More elements or images than this that are gone, and more than there are left, are worth starting over for. */
const MOST_GONE = { elements: 2000, images: 8 };

const NONE = 0xffffffff;
const REFS = 5;
/** How long elements have to be at rest, in ms, before those that were turned are painted anew. */
const REST = 150;

/** What a drawing depends on besides its place and angle. Read from the element by these names, for every type the same. */
const LOOKS = [
  "type",
  "width",
  "height",
  "strokeColor",
  "backgroundColor",
  "fillStyle",
  "strokeWidth",
  "strokeStyle",
  "roughness",
  "frameId",
  "roundness",
  "seed",
  "boundElements",
  "link",
  "customData",
] as const;
const MORE: Record<string, readonly string[]> = {
  arrow: ["points", "startArrowhead", "endArrowhead", "elbowed"],
  line: ["points", "startArrowhead", "endArrowhead", "polygon"],
  freedraw: ["points", "pressures", "simulatePressure", "strokeOptions"],
  text: [
    "text",
    "fontSize",
    "fontFamily",
    "textAlign",
    "verticalAlign",
    "lineHeight",
    "containerId",
    "labelPosition",
  ],
  ellipse: ["arc"],
  image: ["fileId", "scale", "crop", "status"],
  frame: ["name"],
  magicframe: ["name"],
  stickynote: ["created"],
};
const KEYS = new Map<string, string[]>();
const keysOf = (type: string) => {
  let keys = KEYS.get(type);
  if (!keys) {
    KEYS.set(type, (keys = [...LOOKS, ...(MORE[type] ?? [])]));
  }
  return keys;
};

const gridColor = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).concat(1);
const GRID_COLORS = {
  light: { regular: gridColor("#e5e5e5"), bold: gridColor("#dddddd") },
  dark: {
    regular: gridColor(applyDarkModeFilter("#e5e5e5")),
    bold: gridColor(applyDarkModeFilter("#dddddd")),
  },
};

type Slot = {
  id: string;
  element: ExcalidrawElement;
  version: number;
  x: number;
  y: number;
  angle: number;
  opacity: number;
  clip: number;
  /** the slot of its label, as the module knows it */
  label: number;
  looks: unknown[];
  /** the pass it was last seen in */
  seen: number;
  shown: boolean;
  /** the sign of its link: 0 none, 1 a link, 2 one to another element */
  sign: number;
};

/** The module's exports and its memory. */
class Core {
  h: any;
  private lent = { at: 0, bytes: 0 };
  constructor(public x: any) {
    x.__wasm_call_ctors?.();
  }
  get memory(): ArrayBuffer {
    return this.x.memory.buffer;
  }
  alloc(bytes: number): number {
    return Number(this.x.blood_alloc(bytes, 16));
  }
  free(at: number, bytes: number) {
    this.x.blood_free(at, bytes, 16);
  }
  /** Room that is good until the next call. */
  room(bytes: number) {
    if (this.lent.bytes < bytes) {
      if (this.lent.at) {
        this.free(this.lent.at, this.lent.bytes);
      }
      this.lent = { at: 0, bytes: Math.max(bytes, this.lent.bytes * 2, 65536) };
      this.lent.at = this.alloc(this.lent.bytes);
    }
    return this.lent.at;
  }
  lend<T>(bytes: Uint8Array, f: (at: number, n: number) => T): T {
    const n = Math.max(bytes.byteLength, 1);
    const at = this.alloc(n);
    new Uint8Array(this.memory, at, bytes.byteLength).set(bytes);
    try {
      return f(at, bytes.byteLength);
    } finally {
      this.free(at, n);
    }
  }
}

let compiled: Promise<WebAssembly.Module> | null = null;

/** Kept for other editors, and for starting over: by then the host may have a new version, and this file be gone. */
const compile = () => {
  compiled ??= WebAssembly.compileStreaming(
    // Written like this, bundlers find the file and serve it. The package has it at the same place, see buildPackage.js.
    fetch(new URL("./renderer.wasm", import.meta.url)),
  ).catch((error) => {
    compiled = null;
    throw error;
  });
  return compiled;
};

const loadCore = async () => {
  const instance = await WebAssembly.instantiate(await compile(), {});
  const core = new Core(instance.exports);
  core.h = core.x.rd_new();
  return core;
};

export class BloodScene {
  readonly canvas: HTMLCanvasElement;
  private slots = new Map<string, number>();
  private all: Slot[] = [];
  private stack: number[] = [];
  /** Most of what it holds is no longer in the scene. It never lets go of anything, so better start over. */
  isWorn = false;
  private pass = 0;
  private moves = new Float64Array(0);
  /** how many elements there are */
  private shown = 0;
  /** the elements the module moves by itself, and how far they had moved when it was told about them */
  private moving: {
    move: GroupMove;
    x: number;
    y: number;
    dragged: boolean;
  } | null = null;
  private lastMap: unknown = null;
  private lastNonce: unknown = undefined;
  private lastFrames = "";
  private special = false;
  private background: string | null = null;
  private files = new Set<string>();
  /** those with a link, and the selection their signs were last looked up for */
  private linked = new Set<number>();
  private lastSelection: unknown = null;
  private lastDragged: string[] = [];
  private awaited = new Set<string>();
  private encoder = new TextEncoder();
  stats = { diff: 0, send: 0, plan: 0, upload: 0, moved: 0, put: 0, made: 0 };

  /** `redraw`: something has arrived that the last picture lacks. */
  static async open(
    statics: HTMLCanvasElement,
    redraw: () => void,
    debug = false,
  ) {
    const document = statics.ownerDocument;
    // first, for without one the module isn't needed
    const adapter = await SceneGpu.findAdapter(document.defaultView!, debug);
    if (!adapter) {
      return null;
    }
    const canvas = document.createElement("canvas");
    canvas.className = "excalidraw__canvas blood";
    canvas.style.pointerEvents = "none";
    const core = await loadCore();
    const gpu = await SceneGpu.open(canvas, core, adapter);
    return new BloodScene(statics, canvas, core, gpu, redraw);
  }

  private painter: Painter;
  /**
   * What the module has to be told the next time it draws. It is only called from `draw`, for when it fails there, the 2D
   * canvas takes over.
   */
  private news = {
    settle: false,
    repaint: false,
    textures: new Map<string, number>(),
  };
  /** embeds, and whether each was known to be good when it was last drawn: then the page covers it, and it has no label */
  private embeds = new Map<number, boolean>();

  private constructor(
    private statics: HTMLCanvasElement,
    canvas: HTMLCanvasElement,
    readonly core: Core,
    readonly gpu: SceneGpu,
    private redraw: () => void,
  ) {
    this.canvas = canvas;
    this.painter = new Painter(gpu.device, canvas.ownerDocument, () => {
      this.news.repaint = true;
      redraw();
    });
  }

  /** Elements that are being turned show the picture they had, turned. Once they rest they get a new one, which is sharper. */
  private settle = debounce(() => {
    this.news.settle = true;
    this.redraw();
  }, REST);

  private words(
    list: number[] | Uint32Array,
    f: (at: number, n: number) => void,
  ) {
    const at = this.core.room(list.length * 4);
    new Uint32Array(this.core.memory, at, list.length).set(list);
    f(at, list.length);
  }

  draw(config: StaticSceneRenderConfig) {
    const { appState, scale, renderConfig } = config;
    const { statics } = this;
    const { x, h } = this.core;
    const canvas = this.canvas;
    if (!statics.width || !statics.height) {
      // The editor is hidden. WebGPU would see an error in it.
      return;
    }
    if (canvas.width !== statics.width || canvas.height !== statics.height) {
      canvas.width = statics.width;
      canvas.height = statics.height;
      canvas.style.width = statics.style.width;
      canvas.style.height = statics.style.height;
    }
    if (canvas.previousSibling !== statics && statics.parentNode) {
      statics.after(canvas);
      // It would show through where the background does, with what it had last.
      statics.style.visibility = "hidden";
    }
    const t0 = performance.now();
    const background = appState.viewBackgroundColor ?? "transparent";
    if (background !== this.background) {
      this.background = background;
      this.core.lend(
        this.encoder.encode(this.painter.hex(background)),
        (p, n) => x.rd_background(h, p, n),
      );
    }
    this.stats.send = 0;
    this.stats.moved = this.stats.put = 0;
    const { news } = this;
    if (news.settle) {
      news.settle = false;
      x.rd_settle(h);
    }
    for (const [id, number] of news.textures) {
      news.textures.delete(id);
      this.setTexture(id, number);
    }
    this.sync(config);
    this.sign(config);
    if (this.painter.unblock(config) || news.repaint) {
      news.repaint = false;
      x.rd_repaint(h);
    }
    for (const [ix, was] of this.embeds) {
      const good =
        renderConfig.embedsValidationStatus.get(this.all[ix].id) === true;
      if (good !== was) {
        this.embeds.set(ix, good);
        x.rd_repaint(h);
      }
    }
    x.rd_crop(
      h,
      (appState.croppingElementId &&
        this.slots.get(appState.croppingElementId)) ??
        NONE,
    );
    this.stats.diff = performance.now() - t0 - this.stats.send;
    const zoom = appState.zoom.value;
    const dark = appState.theme === THEME.DARK;
    x.rd_look(
      h,
      appState.scrollX,
      appState.scrollY,
      zoom,
      canvas.width / scale,
      canvas.height / scale,
      scale,
      dark ? 1 : 0,
    );
    this.gpu.draw(
      appState.shouldCacheIgnoreZoom,
      scale,
      renderConfig.renderGrid && appState.gridSize
        ? {
            size: appState.gridSize,
            step: appState.gridStep,
            dpr: scale,
            ...GRID_COLORS[dark ? "dark" : "light"],
          }
        : null,
      (list: Uint32Array, atlas: unknown) =>
        this.painter.paint(list, atlas, config, (ix) => this.all[ix].element),
    );
    this.stats.plan = this.gpu.stats.plan;
    this.stats.upload = this.gpu.stats.upload;
    this.stats.made = this.gpu.stats.made;
  }

  /** Finds what changed since the last time and tells the module. */
  private sync(config: StaticSceneRenderConfig) {
    const { elementsMap, appState, renderConfig, canvasNonce, groupMove } =
      config;
    const {
      elementRenderOverrides,
      elementsPendingErasure,
      pendingFlowchartNodes,
      imageCache,
    } = renderConfig;
    const dragging = !!(
      appState.selectedElementsAreBeingDragged && appState.frameToHighlight
    );
    const special = !!(
      config.isGliding ||
      elementRenderOverrides?.size ||
      elementsPendingErasure.size ||
      pendingFlowchartNodes?.length ||
      dragging
    );
    const { enabled, clip, outline } = appState.frameRendering;
    const frames = `${enabled}${clip}${outline}`;
    const onlyMoved =
      elementsMap === this.lastMap &&
      frames === this.lastFrames &&
      !special &&
      !this.special;
    if (
      onlyMoved &&
      canvasNonce !== undefined &&
      canvasNonce === this.lastNonce
    ) {
      return;
    }
    if (
      onlyMoved &&
      this.moving &&
      this.moving.move === groupMove &&
      this.moving.dragged === appState.selectedElementsAreBeingDragged
    ) {
      // Nothing else is new: two numbers will do.
      this.lastNonce = canvasNonce;
      this.shift(groupMove.x - this.moving.x, groupMove.y - this.moving.y);
      return;
    }
    if (this.moving) {
      this.moving = null;
      this.words([], (p) => this.core.x.rd_group(this.core.h, p, 0));
      this.shift(0, 0);
    }
    // Something about all of them may be different, though none was changed.
    const close = special || this.special || frames !== this.lastFrames;
    this.lastNonce = canvasNonce;
    this.lastMap = elementsMap;
    this.lastFrames = frames;
    this.special = special;
    const pass = ++this.pass;
    const { all, slots } = this;
    // The order is only written down anew from where it differs.
    let stack = this.stack;
    let depth = 0;
    let count = 0;
    let framed = false;
    if (this.moves.length < (elementsMap.size + 64) * 4) {
      this.moves = new Float64Array((elementsMap.size + 64) * 5);
    }
    const { moves } = this;
    let moved = 0;
    let turned = false;
    const put: number[] = [];
    const clips: number[] = [];
    const signs: number[] = [];
    let same = true;
    const checkedGroups = new Map<string, boolean>();

    const visit = (element: ExcalidrawElement, pending: boolean) => {
      let ix = slots.get(element.id);
      if (ix === undefined) {
        ix = all.length;
        slots.set(element.id, ix);
        all.push({
          id: element.id,
          element,
          version: -1,
          x: 0,
          y: 0,
          angle: 0,
          opacity: 0,
          clip: NONE,
          label: NONE,
          looks: [],
          seen: pass,
          shown: false,
          sign: 0,
        });
      }
      const s = all[ix];
      s.seen = pass;
      count++;
      const isFrame = element.type === "frame" || element.type === "magicframe";
      framed ||= isFrame;
      if ((enabled && outline) || !isFrame) {
        if (same && this.stack[depth] !== ix) {
          same = false;
          stack = this.stack.slice(0, depth);
        }
        if (!same) {
          stack.push(ix);
        }
        depth++;
      }
      if (
        !close &&
        s.shown &&
        s.element === element &&
        s.version === element.version
      ) {
        return;
      }
      let { x, y, opacity } = element;
      if (special) {
        const own = elementRenderOverrides?.get(element.id);
        const offset = elementRenderOverrides?.get(
          (element as any).containerId ?? element.id,
        )?.offset;
        x += offset?.x ?? 0;
        y += offset?.y ?? 0;
        // A frame's opacity reaches its children in the module.
        opacity = Math.min(Math.max(own?.opacity ?? opacity, 0), 100);
        if (pending || elementsPendingErasure.has(element.id)) {
          opacity *= ELEMENT_READY_TO_ERASE_OPACITY / 100;
        }
      }
      const keys = keysOf(element.type);
      const { looks } = s;
      let other =
        !s.shown || opacity !== s.opacity || looks.length !== keys.length;
      for (let k = 0; !other && k < keys.length; k++) {
        other = looks[k] !== (element as any)[keys[k]];
      }
      s.element = element;
      s.version = element.version;
      if (other) {
        s.looks = keys.map((key) => (element as any)[key]);
        s.opacity = opacity;
        this.shown += s.shown ? 0 : 1;
        s.shown = true;
        put.push(ix);
        if (element.link) {
          this.linked.add(ix);
          this.lastSelection = null;
        } else if (this.linked.delete(ix) && s.sign) {
          signs.push(ix, (s.sign = 0));
        }
        if (element.type === "embeddable" && !this.embeds.has(ix)) {
          this.embeds.set(ix, false);
        }
        if (
          isImageElement(element) &&
          element.fileId &&
          !this.files.has(element.fileId)
        ) {
          this.awaited.add(element.fileId);
        }
      } else if (x !== s.x || y !== s.y || element.angle !== s.angle) {
        moves[moved++] = ix;
        moves[moved++] = x;
        moves[moved++] = y;
        moves[moved++] = element.angle;
        turned ||= element.angle !== s.angle;
      }
      s.x = x;
      s.y = y;
      s.angle = element.angle;
    };
    for (const element of elementsMap.values()) {
      visit(element, false);
    }
    pendingFlowchartNodes?.forEach((element) => visit(element, true));

    if (same && depth !== this.stack.length) {
      same = false;
      stack = this.stack.slice(0, depth);
    }

    // Elements dragged over a frame already lie where they will be when dropped, as in Renderer.ts.
    if (dragging) {
      const chosen = stack.filter(
        (ix) => appState.selectedElementIds[all[ix].id],
      );
      const elements = chosen.map((ix) => all[ix].element);
      if (
        chosen.length &&
        getCommonFrameId(elements) !== appState.frameToHighlight!.id
      ) {
        const rest = stack.filter(
          (ix) => !appState.selectedElementIds[all[ix].id],
        );
        const at = getFrameChildrenInsertionIndex(
          rest.map((ix) => all[ix].element),
          appState.frameToHighlight!.id,
        );
        if (at !== null) {
          const next = [...rest.slice(0, at), ...chosen, ...rest.slice(at)];
          same =
            next.length === this.stack.length &&
            next.every((ix, k) => ix === this.stack[k]);
          stack = next;
        }
      }
    }

    // The frames that cut elements off. Those being dragged go by the frame they are over.
    const owner = (s: Slot) => {
      const { element } = s;
      if (!enabled || !clip) {
        return NONE;
      }
      if (
        appState.selectedElementsAreBeingDragged &&
        appState.selectedElementIds[element.id]
      ) {
        const target = getTargetFrame(element, elementsMap, appState);
        return target &&
          shouldApplyFrameClip(
            element,
            target,
            appState,
            elementsMap,
            checkedGroups,
          )
          ? slots.get(target.id) ?? NONE
          : NONE;
      }
      return element.frameId ? slots.get(element.frameId) ?? NONE : NONE;
    };
    const t = performance.now();
    const { x, h } = this.core;
    let restack = !same;
    const putting = new Set(put);
    // A label that comes back, as after it was edited: its container may have been sent without it meanwhile.
    for (let k = put.length - 1; k >= 0; k--) {
      const id = (all[put[k]].element as any).containerId;
      const container = id ? slots.get(id) : undefined;
      if (
        container !== undefined &&
        all[container].shown &&
        all[container].label !== put[k] &&
        !putting.has(container)
      ) {
        putting.add(container);
        put.push(container);
      }
    }
    if (put.length) {
      // New ones in the order of their slots.
      put.sort((a, b) => a - b);
      const refs = new Uint32Array(put.length * REFS);
      const ref = (id: string | null | undefined) =>
        id ? slots.get(id) ?? NONE : NONE;
      const json = `[${put
        .map((ix, k) => {
          const s = all[ix];
          const e = s.element as any;
          s.clip = owner(s);
          s.label = ref(getBoundTextElement(e, elementsMap)?.id);
          refs.set(
            [ix, ref(e.containerId), ref(e.frameId), s.label, s.clip],
            k * REFS,
          );
          const strokeColor = this.painter.hex(e.strokeColor);
          const backgroundColor = this.painter.hex(e.backgroundColor);
          return JSON.stringify(
            e.x === s.x &&
              e.y === s.y &&
              e.opacity === s.opacity &&
              strokeColor === e.strokeColor &&
              backgroundColor === e.backgroundColor
              ? e
              : {
                  ...e,
                  x: s.x,
                  y: s.y,
                  opacity: s.opacity,
                  strokeColor,
                  backgroundColor,
                },
          );
        })
        .join()}]`;
      const ok = this.core.lend(this.encoder.encode(json), (p, n) =>
        this.core.lend(new Uint8Array(refs.buffer), (at) =>
          x.rd_put(h, p, n, at, refs.length),
        ),
      );
      if (ok < 0) {
        throw new Error("the Blood renderer could not read an element");
      }
      restack = true;
    }
    if (signs.length) {
      this.words(signs, (p, n) => x.rd_signs(h, p, n));
    }
    if (moved) {
      const at = this.core.room(moved * 8);
      new Float64Array(this.core.memory, at, moved).set(
        moves.subarray(0, moved),
      );
      x.rd_move(h, at, moved);
      if (turned) {
        this.settle();
      }
    }
    const gone: number[] = [];
    for (let ix = 0; this.shown !== count && ix < all.length; ix++) {
      if (all[ix].shown && all[ix].seen !== pass) {
        all[ix].shown = false;
        this.shown--;
        gone.push(ix);
      }
    }
    if (gone.length) {
      this.words(gone, (p, n) => x.rd_gone(h, p, n));
      restack = true;
      this.isWorn = this.isMostlyGone();
    }
    // Only what is dragged, or was until now, can be cut off by another frame than its own.
    const dragged =
      framed && appState.selectedElementsAreBeingDragged
        ? Object.keys(appState.selectedElementIds)
        : [];
    if (close || dragged.length || this.lastDragged.length) {
      const check = close
        ? stack
        : [...dragged, ...this.lastDragged]
            .map((id) => slots.get(id))
            .filter((ix): ix is number => ix !== undefined);
      this.lastDragged = dragged;
      for (const ix of check) {
        const now = owner(all[ix]);
        if (now !== all[ix].clip) {
          all[ix].clip = now;
          clips.push(ix, now);
        }
      }
      if (clips.length) {
        this.words(clips, (p, n) => x.rd_clip(h, p, n));
        restack = true;
      }
    }
    if (restack) {
      this.stack = stack;
      this.words(stack, (p, n) => x.rd_stack(h, p, n));
    }
    for (const id of this.awaited) {
      const entry = imageCache.get(id as any);
      const image = entry?.image;
      if (image && !(image instanceof Promise)) {
        this.awaited.delete(id);
        this.files.add(id);
        if (entry!.mimeType === "image/svg+xml") {
          // Painted at every size anew, to stay sharp.
          this.setTexture(id, 0);
        } else {
          this.addImage(id, image);
        }
      }
    }
    // Which frame cuts off what is dragged only changes with the one that is highlighted, and then it is special.
    if (
      groupMove &&
      !special &&
      (!framed || appState.selectedElementsAreBeingDragged)
    ) {
      const ids: number[] = [];
      for (const id of groupMove.ids) {
        const ix = slots.get(id);
        ix !== undefined && all[ix].shown && ids.push(ix);
      }
      this.words(ids, (p, n) => x.rd_group(h, p, n));
      this.moving = {
        move: groupMove,
        x: groupMove.x,
        y: groupMove.y,
        dragged: appState.selectedElementsAreBeingDragged,
      };
    }
    this.stats.send = performance.now() - t;
    this.stats.moved = moved / 4;
    this.stats.put = put.length;
  }

  private shift(x: number, y: number) {
    this.core.x.rd_shift(this.core.h, x, y);
    this.gpu.shift = [x, y];
  }

  /** Selected elements don't show that they have a link. */
  private sign({ appState, renderConfig }: StaticSceneRenderConfig) {
    const on = renderConfig.renderLinks !== false;
    const selection = on && appState.selectedElementIds;
    if (!this.linked.size || selection === this.lastSelection) {
      return;
    }
    this.lastSelection = selection;
    const signs: number[] = [];
    for (const ix of this.linked) {
      const s = this.all[ix];
      const sign =
        !on || !s.element.link || appState.selectedElementIds[s.id]
          ? 0
          : isElementLink(s.element.link)
          ? 2
          : 1;
      if (sign !== s.sign) {
        signs.push(ix, (s.sign = sign));
      }
    }
    if (signs.length) {
      this.words(signs, (p, n) => this.core.x.rd_signs(this.core.h, p, n));
    }
  }

  private async addImage(id: string, image: HTMLImageElement) {
    const number = await this.gpu.addImage(image).catch((error: unknown) => {
      console.error(error);
      return 0;
    });
    if (number) {
      this.news.textures.set(id, number);
      this.redraw();
    }
  }

  /** `number`: 0 for an image that is painted like text. */
  private setTexture(id: string, number: number) {
    this.core.lend(this.encoder.encode(id), (p, n) =>
      this.core.x.rd_texture(this.core.h, p, n, number),
    );
  }

  private isMostlyGone() {
    const gone = this.all.length - this.shown;
    if (gone > MOST_GONE.elements && gone > this.shown) {
      return true;
    }
    if (this.files.size <= MOST_GONE.images) {
      return false;
    }
    const used = new Set<string>();
    for (const { shown, element } of this.all) {
      if (shown && isImageElement(element) && element.fileId) {
        used.add(element.fileId);
      }
    }
    const unused = this.files.size - used.size;
    return unused > MOST_GONE.images && unused > used.size;
  }

  destroy() {
    this.settle.cancel();
    this.painter.destroy();
    this.gpu.destroy();
    this.canvas.remove();
    this.statics.style.visibility = "";
  }
}
