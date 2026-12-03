import { Emitter } from "@excalidraw/common";

import {
  actionChangeBackgroundColor,
  actionChangeStrokeColor,
} from "../../actions/actionProperties";
import { t } from "../../i18n";

import { getActivePenPreset, getPenPresets } from "./penPresets";
import {
  RECENT_COLOR_SLOTS,
  getThemeColors,
  getThemeInks,
  rememberColor,
} from "./themeInks";

import { FLICK_DISTANCE, MAX_SLOTS } from "./radialLayout";

import { FAN_DOCK_RADIUS, fanFocus, fanTarget } from "./cornerFan";

import {
  STYLE_PROPERTIES,
  getStyleProperty,
  styleOptionId,
} from "./styleProperties";

import type {
  RadialHostPen,
  RadialHostSlot,
  ToolType,
  UnsubscribeCallback,
} from "../../types";
import type { ReactNode } from "react";

import type App from "../App";
import type { PenPreset } from "./penPresets";
import type { Fan, FanCorner, FanTarget } from "./cornerFan";

import type { StylePropertyId } from "./styleProperties";

/** the shapes and tools on the inner ring, clockwise from the top */
export const RADIAL_TOOLS = [
  "selection",
  "hand",
  "rectangle",
  "diamond",
  "ellipse",
  "arrow",
  "line",
  "freedraw",
  "text",
  "stickynote",
  "frame",
] as const;

export type RadialTool = typeof RADIAL_TOOLS[number];

/** the rings a controller can step through: shapes, pens and colors */
export const RADIAL_RINGS = ["tools", "pens", "colors", "style"] as const;

export type RadialRing = typeof RADIAL_RINGS[number];

export type RadialPaletteItem = Readonly<{
  /** a tool type, a pen preset id, `"eraser"`, or a color */
  id: string;
  label: string;
}>;

export type RadialPaletteState = Readonly<{
  open: boolean;
  /** the ring the highlight is on */
  ring: RadialRing;
  /** the highlighted item in `items` */
  index: number;
  /** the ring's items, in order */
  items: readonly RadialPaletteItem[];
}>;

/** a point in client coordinates, as on a `PointerEvent` */
export type ClientPoint = Readonly<{ x: number; y: number }>;

export type RadialPaletteOpenOptions = Readonly<{
  /** the ring to highlight; `"tools"` by default */
  ring?: RadialRing;
  /** the ring's center, in client coordinates; the last pointer position,
   * else the middle of the editor, by default */
  at?: ClientPoint;
  /** a pointer that is down as the ring opens, as when a host opens it on
   * a pen's held side button: sliding it to an item and lifting picks
   * that item, as a long press's flick does */
  pointerId?: number;
}>;

/** an item a host adds to the corner fan, as its own group */
export type RadialTraceItem = Readonly<{
  id: string;
  label: string;
  /** a glyph to draw for it; its label alone when none */
  icon?: ReactNode;
  pick: () => void;
}>;

/** a group a host adds to the corner fan, after the palette's own */
export type RadialTraceGroup = Readonly<{
  id: string;
  label: string;
  items: readonly RadialTraceItem[];
}>;

export type RadialTraceOptions = Readonly<{
  /** the screen corner the host's dock sits in */
  corner: FanCorner;
  /** that corner's point, in client coordinates */
  origin: ClientPoint;
  /** the dock's radius in CSS px: a trace that ends inside it picks
   * nothing; `FAN_DOCK_RADIUS` by default */
  inner?: number;
  /** the host's own groups, after the tools, pens and colors */
  extras?: readonly RadialTraceGroup[];
}>;

/** a group of the fan, as it draws and picks */
export type TraceGroup = Readonly<{
  id: string;
  label: string;
  items: readonly (RadialTraceItem &
    Readonly<{ ring?: RadialRing; index?: number }>)[];
}>;

/** the corner fan while a press holds it open */
export type TraceSession = Readonly<{
  fan: Fan;
  groups: readonly TraceGroup[];
  /** where the trace is, in client coordinates; null before it moves */
  point: ClientPoint | null;
  target: FanTarget;
  /** the group the trace zoomed into, while it stays among its items */
  focus: number | null;
}>;

/** the corner fan, driven by a host's dock: `start` on a held press,
 * `move` as it traces, `lift` to pick what it is over */
export type RadialTraceAPI = Readonly<{
  /** opens the fan round the corner, closing the ring if it is open */
  start: (options: RadialTraceOptions) => void;
  /** traces to `point`, in client coordinates, and says what it is over */
  move: (point: ClientPoint) => FanTarget | null;
  /** picks the item the trace is over and closes the fan; false when it
   * was over no item */
  lift: () => boolean;
  /** closes the fan, picking nothing */
  cancel: () => void;
  /** what the trace is over; null while no fan is open */
  target: () => FanTarget | null;
}>;

/**
 * Drives the radial palette without a pointer, e.g. from a MIDI knob. Every
 * call does nothing in view mode.
 */
export type RadialPaletteAPI = Readonly<{
  /** the corner fan a host's dock opens on a held press */
  trace: RadialTraceAPI;
  /** opens the palette, or moves the highlight to `ring` when it is open */
  open: (options?: RadialPaletteOpenOptions) => void;
  /** moves the highlight `delta` items round its ring, wrapping */
  step: (delta: number) => void;
  /** picks the highlighted item, as a tap on it would, and closes */
  choose: () => void;
  close: () => void;
  state: () => RadialPaletteState;
  /** called after every change to `state()`; returns the unsubscribe */
  onChange: (
    callback: (state: RadialPaletteState) => void,
  ) => UnsubscribeCallback;
}>;

/** the pointer that opened the ring and is still down: lifting it after a
 * drag picks what it is over */
export type RadialFlick = Readonly<{
  pointerId: number;
  /** where it was when the ring opened, in client coordinates */
  start: ClientPoint;
}>;

/** where the ring is open and what is highlighted */
export type RadialSession = Readonly<{
  at: ClientPoint;
  ring: RadialRing;
  index: number;
  flick: RadialFlick | null;
  /** on the style ring, the property whose options it shows; null for the
   * list of properties */
  style: StylePropertyId | null;
}>;

const wrap = (index: number, length: number) =>
  length ? ((index % length) + length) % length : 0;

/**
 * The palette's state and what its items do. The ring's pointer and keyboard
 * handling, the editor's gestures and `RadialPaletteAPI` all go through it.
 */
export class RadialPaletteController {
  private current: RadialSession | null = null;
  private tracing: TraceSession | null = null;
  /** the ring and highlight to report while closed */
  private last: Pick<RadialSession, "ring" | "index"> = {
    ring: "tools",
    index: 0,
  };
  private recent: readonly string[] = [];
  /** what a color pick paints: the stroke, or the fill after the chip flips it */
  private colorTarget: "stroke" | "fill" = "stroke";
  /** the opacity a pen preset set, to undo when a shape tool is picked */
  private presetOpacity: number | null = null;
  private readonly emitter = new Emitter<[]>();

  constructor(private readonly app: App) {}

  /** the open session, or null; a new object on every change */
  get session() {
    return this.current;
  }

  /** the corner fan while a held press traces it, else null; a new object
   * on every change */
  get traceSession() {
    return this.tracing;
  }

  get recentColors() {
    return this.recent;
  }

  get colorsFill() {
    return this.colorTarget === "fill";
  }

  /** for `useSyncExternalStore` */
  subscribe = (callback: () => void) => this.emitter.on(callback);

  private get enabled() {
    return !this.app.state.viewModeEnabled;
  }

  private update(session: RadialSession | null) {
    this.current = session;
    if (session) {
      this.last = { ring: session.ring, index: session.index };
    }
    this.emitter.trigger();
  }

  /** the host's own pens, from `radialPalette={{ pens }}` */
  hostPens(): readonly RadialHostPen[] {
    const { radialPalette } = this.app.props;
    return typeof radialPalette === "object" ? radialPalette.pens ?? [] : [];
  }

  /** the host's suggestions for the slots round the ring, from
   * `radialPalette={{ slots }}`, asked anew on every call */
  hostSlots(): readonly RadialHostSlot[] {
    const { radialPalette } = this.app.props;
    const slots =
      typeof radialPalette === "object" ? radialPalette.slots?.() ?? [] : [];
    return slots.slice(0, MAX_SLOTS);
  }

  /** places a slot's suggestion at `at`, in client coordinates, and closes */
  pickSlot(slot: RadialHostSlot, at: ClientPoint) {
    if (!this.enabled) {
      return;
    }
    this.close();
    slot.onPick({ x: at.x, y: at.y });
  }

  getPresets(): readonly PenPreset[] {
    return getPenPresets(this.app.cssTheme);
  }

  getThemeColors(): readonly string[] {
    const theme = this.app.cssTheme;
    return getThemeColors(theme, getThemeInks(theme));
  }

  /** the ring's color slots as drawn: the theme's, then every recent
   * slot, null where none is remembered yet */
  colorSlots(): readonly (string | null)[] {
    return [
      ...this.getThemeColors(),
      ...Array.from(
        { length: RECENT_COLOR_SLOTS },
        (_, index) => this.recent[index] ?? null,
      ),
    ];
  }

  items(ring: RadialRing): readonly RadialPaletteItem[] {
    switch (ring) {
      case "tools":
        return RADIAL_TOOLS.map((type) => ({
          id: type,
          label: t(`toolBar.${type}` as const),
        }));
      case "pens":
        return [
          ...this.getPresets().map(({ id }) => ({
            id,
            label: t(`radialPalette.pen_${id}` as const),
          })),
          ...this.hostPens().map(({ id, label }) => ({
            id: `host-${id}`,
            label,
          })),
          { id: "eraser", label: t("toolBar.eraser") },
        ];
      case "colors":
        return [
          // one item per drawn slot, so a slot's index is its item's
          ...this.colorSlots().map((color) =>
            color
              ? { id: color, label: color }
              : { id: "", label: t("radialPalette.emptyRecent") },
          ),
          { id: "fill", label: t("radialPalette.fill") },
        ];
      case "style": {
        const style = this.current?.style;
        const property = style && getStyleProperty(style);
        if (property) {
          return property.options.map((option) => ({
            id: styleOptionId(option),
            label:
              typeof option.label === "string"
                ? t(option.label)
                : option.label.text,
          }));
        }
        const elements = this.selectedElements();
        return STYLE_PROPERTIES.filter((candidate) =>
          candidate.applies(elements, this.app.state),
        ).map(({ id, label }) => ({ id, label: t(label) }));
      }
    }
  }

  /** the item in `ring` that is in use now, else the first */
  private activeIndex(ring: RadialRing) {
    const { state } = this.app;
    const ids = this.items(ring).map(({ id }) => id);
    const active =
      ring === "tools"
        ? state.activeTool.type
        : ring === "pens"
        ? state.activeTool.type === "eraser"
          ? "eraser"
          : this.hostPens().some(({ active }) => active)
          ? `host-${this.hostPens().find(({ active }) => active)!.id}`
          : state.activeTool.type === "freedraw"
          ? getActivePenPreset(this.getPresets(), state)?.id
          : undefined
        : this.colorsFill
        ? state.currentItemBackgroundColor.toLowerCase()
        : state.currentItemStrokeColor.toLowerCase();
    return Math.max(
      0,
      ids.findIndex((id) => id.toLowerCase() === active),
    );
  }

  /** the last pointer position, else the middle of the editor */
  private defaultPoint(): ClientPoint {
    const pointer = this.app.lastPointerMoveEvent;
    const { offsetLeft, offsetTop, width, height } = this.app.state;
    return pointer
      ? { x: pointer.clientX, y: pointer.clientY }
      : { x: offsetLeft + width / 2, y: offsetTop + height / 2 };
  }

  open = (
    options: RadialPaletteOpenOptions & { flick?: RadialFlick | null } = {},
  ) => {
    if (!this.enabled) {
      return;
    }
    const ring =
      options.ring && RADIAL_RINGS.includes(options.ring)
        ? options.ring
        : this.current?.ring ?? "tools";
    if (this.current) {
      if (this.current.ring !== ring) {
        this.update({
          ...this.current,
          ring,
          style: null,
          index: this.activeIndex(ring),
        });
      }
      return;
    }
    // one menu at a time: the ring takes the place of an open context menu
    if (this.app.state.contextMenu) {
      this.app.setAppState({ contextMenu: null });
    }
    // the color in use joins the recent colors when the ring opens
    this.recent = rememberColor(
      this.recent,
      this.app.state.currentItemStrokeColor,
      this.getThemeColors(),
    );
    this.update({
      at: options.at ?? this.defaultPoint(),
      ring,
      index: this.activeIndex(ring),
      flick: options.flick ?? null,
      style: null,
    });
  };

  toggle = () => {
    if (this.current) {
      this.close();
    } else {
      this.open();
    }
  };

  close = () => {
    if (this.current) {
      this.update(null);
    }
  };

  /** moves the open ring, as a drag of its hub does */
  moveTo = (at: ClientPoint) => {
    const { current } = this;
    if (current && (current.at.x !== at.x || current.at.y !== at.y)) {
      this.update({ ...current, at });
    }
  };

  /** the opening pointer was lifted or lost: no flick any more */
  endFlick = () => {
    if (this.current?.flick) {
      this.update({ ...this.current, flick: null });
    }
  };

  /** closes, and opens the context menu for what is under the ring's
   * center, else for the selection: the touch context menu's way in while
   * the palette has the long press */
  menu = () => {
    const { current } = this;
    if (current) {
      this.close();
      this.app.openContextMenu({
        clientX: current.at.x,
        clientY: current.at.y,
        forSelection: true,
      });
    }
  };

  /** highlights an item, as a pointer over it does */
  highlight = (ring: RadialRing, index: number) => {
    const { current } = this;
    if (current && (current.ring !== ring || current.index !== index)) {
      this.update({ ...current, ring, index });
    }
  };

  step = (delta: number) => {
    const { current } = this;
    if (!current || !Number.isFinite(delta)) {
      return;
    }
    // whole steps over the items that can be picked: empty recent color
    // slots are drawn but hold nothing
    const items = this.items(current.ring);
    // a ring with nothing in it (the style ring with nothing selected), as
    // a knob may open it: nothing to step to
    if (!items.length) {
      return;
    }
    const direction = Math.sign(Math.trunc(delta));
    let index = current.index;
    for (let left = Math.abs(Math.trunc(delta)); left > 0; ) {
      index = wrap(index + direction, items.length);
      if (items[index].id !== "" || index === current.index) {
        left--;
      }
    }
    if (index !== current.index) {
      this.update({ ...current, index });
    }
  };

  /** moves the highlight to the next ring out (or in), wrapping */
  stepRing = (delta: number) => {
    const { current } = this;
    if (!current) {
      return;
    }
    // a ring with nothing in it (the style ring with nothing selected) is
    // passed over, on in the same direction
    const direction = Math.sign(delta) || 1;
    let at = RADIAL_RINGS.indexOf(current.ring) + delta;
    for (
      let tries = 1;
      tries < RADIAL_RINGS.length &&
      !this.items(RADIAL_RINGS[wrap(at, RADIAL_RINGS.length)]).length;
      tries++
    ) {
      at += direction;
    }
    const ring = RADIAL_RINGS[wrap(at, RADIAL_RINGS.length)];
    this.update({
      ...current,
      ring,
      style: null,
      index: this.activeIndex(ring),
    });
  };

  choose = () => {
    if (this.current) {
      this.pick(this.current.ring, this.current.index);
    }
  };

  private holdTimer: ReturnType<typeof setTimeout> | null = null;

  /** a press held still on a tool for `delay` picks it locked, as Q does */
  hold = (
    ring: RadialRing,
    index: number,
    delay: number,
    at: ClientPoint = { x: 0, y: 0 },
  ) => {
    this.release();
    if (ring === "tools") {
      this.holdStart = at;
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null;
        this.pick(ring, index, true);
      }, delay);
    }
  };

  private holdStart: ClientPoint = { x: 0, y: 0 };

  /** a held press that moves more than FLICK_DISTANCE is not held still */
  drift = ({ x, y }: ClientPoint) => {
    if (
      Math.hypot(x - this.holdStart.x, y - this.holdStart.y) > FLICK_DISTANCE
    ) {
      this.release();
    }
  };

  release = () => {
    if (this.holdTimer !== null) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
  };

  /** does what the item does, then closes; false when there is no item */
  pick = (ring: RadialRing, index: number, locked = false): boolean => {
    const item = this.items(ring)[index];
    if (!this.enabled || !item?.id) {
      return false;
    }
    if (ring === "tools" || ring === "pens") {
      for (const pen of this.hostPens()) {
        if (pen.active && `host-${pen.id}` !== item.id) {
          pen.onLeave?.();
        }
      }
    }
    if (ring === "tools") {
      this.pickTool(item.id as RadialTool, locked);
    } else if (ring === "pens") {
      const preset = this.getPresets().find(({ id }) => id === item.id);
      const host = this.hostPens().find(({ id }) => `host-${id}` === item.id);
      if (preset) {
        this.pickPreset(preset);
      } else if (host) {
        host.onPick();
      } else {
        this.pickTool("eraser");
      }
    } else if (ring === "style") {
      const property =
        this.current?.style && getStyleProperty(this.current.style);
      if (!property) {
        // a property opens its options in place
        if (this.current) {
          this.update({
            ...this.current,
            style: item.id as StylePropertyId,
            index: 0,
          });
        }
        return true;
      }
      this.app.actionManager.executeAction(
        property.action,
        "ui",
        property.options[index].value,
      );
    } else if (item.id === "fill") {
      // the chip flips the arc and leaves the ring open for the pick
      this.colorTarget = this.colorsFill ? "stroke" : "fill";
      if (this.current) {
        this.update({ ...this.current });
      }
      return true;
    } else {
      this.pickColor(item.id);
    }
    this.close();
    return true;
  };

  private selectedElements() {
    return this.app.scene.getSelectedElements({
      selectedElementIds: this.app.state.selectedElementIds,
      includeBoundTextElement: true,
    });
  }

  private pickTool(type: ToolType, locked = false) {
    this.app.setActiveTool({ type, locked });
    if (type === "frame") {
      this.app.frameNavigation.frameToolPicked();
    }
  }

  /** the active tool changed, from the ring or anywhere else (a tool's key,
   * the host): the tool is picked, so the ring has done its job, and a pen
   * preset's see-through ink does not carry over to shapes */
  toolChanged() {
    this.close();
    const { app, presetOpacity } = this;
    const { type } = app.state.activeTool;
    if (presetOpacity === null || type === "freedraw" || type === "eraser") {
      return;
    }
    this.presetOpacity = null;
    if (app.state.currentItemOpacity === presetOpacity) {
      app.setAppState({ currentItemOpacity: 100 });
    }
  }

  private pickPreset(preset: PenPreset) {
    this.app.setAppState(preset.state);
    this.presetOpacity =
      preset.state.currentItemOpacity < 100
        ? preset.state.currentItemOpacity
        : null;
    this.app.setActiveTool({ type: "freedraw" });
  }

  private pickColor(color: string) {
    this.app.actionManager.executeAction(
      this.colorsFill ? actionChangeBackgroundColor : actionChangeStrokeColor,
      "ui",
      { color },
    );
    this.recent = rememberColor(this.recent, color, this.getThemeColors());
  }

  /** the fan's groups: the tools, the pens, the colors there are, then the
   * host's own */
  private traceGroups(extras: readonly RadialTraceGroup[]): TraceGroup[] {
    const ofRing = (ring: RadialRing) =>
      this.items(ring)
        .map((item, index) => ({
          ...item,
          ring,
          index,
          pick: () => {
            this.pick(ring, index);
          },
        }))
        // an empty recent color holds nothing, and the fill chip flips the
        // ring rather than picking: neither has a place in one trace
        .filter(({ id }) => id !== "" && !(ring === "colors" && id === "fill"));
    return [
      { id: "tools", label: t("radialPalette.tools"), items: ofRing("tools") },
      { id: "pens", label: t("radialPalette.pens"), items: ofRing("pens") },
      {
        id: "colors",
        label: t("radialPalette.colors"),
        items: ofRing("colors"),
      },
      ...extras,
    ].filter(({ items }) => items.length);
  }

  private setTrace(session: TraceSession | null) {
    this.tracing = session;
    this.emitter.trigger();
  }

  startTrace = ({
    corner,
    origin,
    inner = FAN_DOCK_RADIUS,
    extras = [],
  }: RadialTraceOptions) => {
    if (!this.enabled) {
      return;
    }
    this.close();
    // the color in use is one of the colors to trace to, as the ring shows it
    this.recent = rememberColor(
      this.recent,
      this.app.state.currentItemStrokeColor,
      this.getThemeColors(),
    );
    const groups = this.traceGroups(extras);
    this.setTrace({
      fan: {
        corner,
        origin,
        inner,
        groups: groups.map(({ items }) => items.length),
      },
      groups,
      point: null,
      target: { kind: "dock" },
      focus: null,
    });
  };

  traceTo = (point: ClientPoint): FanTarget | null => {
    const { tracing } = this;
    if (!tracing) {
      return null;
    }
    const target = fanTarget(tracing.fan, point, tracing.focus);
    this.setTrace({ ...tracing, point, target, focus: fanFocus(target) });
    return target;
  };

  liftTrace = (): boolean => {
    const { tracing } = this;
    if (!tracing) {
      return false;
    }
    this.setTrace(null);
    const { target } = tracing;
    if (target.kind !== "item" || !this.enabled) {
      return false;
    }
    tracing.groups[target.group]?.items[target.item]?.pick();
    return true;
  };

  cancelTrace = () => {
    if (this.tracing) {
      this.setTrace(null);
    }
  };

  state = (): RadialPaletteState => {
    const { ring, index } = this.current ?? this.last;
    const items = this.items(ring);
    return {
      open: !!this.current,
      ring,
      index: wrap(index, items.length),
      items,
    };
  };

  readonly api: RadialPaletteAPI = {
    trace: {
      start: (options) => this.startTrace(options),
      move: (point) => this.traceTo(point),
      lift: () => this.liftTrace(),
      cancel: () => this.cancelTrace(),
      target: () => this.tracing?.target ?? null,
    },
    open: ({ ring, at, pointerId } = {}) => {
      const point = at ?? this.defaultPoint();
      this.open({
        ring,
        at: point,
        flick: pointerId === undefined ? null : { pointerId, start: point },
      });
    },
    step: (delta) => this.step(delta),
    choose: () => this.choose(),
    close: () => this.close(),
    state: () => this.state(),
    onChange: (callback) => {
      // only what `state()` reports: a flick ending or the ring moving is
      // not a change to a knob
      let last = this.state();
      return this.emitter.on(() => {
        const next = this.state();
        if (
          next.open !== last.open ||
          next.ring !== last.ring ||
          next.index !== last.index
        ) {
          last = next;
          callback(next);
        }
      });
    },
  };

  /** the editor unmounted: no session, no listeners */
  destroy() {
    this.current = null;
    this.tracing = null;
    this.emitter.clear();
  }
}
