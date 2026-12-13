import { arrayToMap } from "@excalidraw/common";
import {
  LinearElementEditor,
  mutateElement,
  newElement,
  newFrameElement,
  newFreeDrawElement,
  newLinearElement,
  newTextElement,
} from "@excalidraw/element";
import { pointFrom } from "@excalidraw/math";

import type { LocalPoint, Radians } from "@excalidraw/math";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import { COLLAB_UPDATE_INTERVAL } from "../pointerBatcher";
import {
  MAX_GLIDING_ELEMENTS,
  MAX_RESHAPING_ELEMENTS,
  MAX_RESHAPING_POINTS,
  MAX_RESHAPING_VALUES,
  glideDuration,
} from "../remoteAnimation";
import {
  Glide,
  RemoteTransforms,
  UpdatePace,
  ValuesGlide,
  withShownElements,
} from "../remoteTransforms";
import { addElementRenderOffsets } from "../renderOverrides";
import { getNormalizedZoom } from "../scene/normalize";

const FRAME = 1000 / 60;

/** where `element` is and how big */
const sized = ({ x, y, width, height }: ExcalidrawElement) => ({
  x,
  y,
  width,
  height,
});

/** `element` as an update from a collaborator has it: another object */
const moved = <T extends ExcalidrawElement>(
  element: T,
  dx: number,
  dy = 0,
  updates: Partial<ExcalidrawElement> = {},
): T => ({
  ...element,
  x: element.x + dx,
  y: element.y + dy,
  version: element.version + 1,
  versionNonce: element.versionNonce + 1,
  ...updates,
});

const rectangle = (id: string, x = 0) => ({
  ...newElement({ type: "rectangle", x, y: 0, width: 100, height: 50 }),
  id,
});

describe("Glide", () => {
  it("shows what moved where it was, then on its way, then where it is", () => {
    const glide = new Glide();
    glide.follow(30, -10, 1000, 40);

    expect(glide.offsetAt(1000)).toEqual({ x: -30, y: 10 });
    expect(glide.offsetAt(1020)).toEqual({ x: -15, y: 5 });
    expect(glide.isMoving(1020)).toBe(true);
    expect(glide.offsetAt(1040)).toEqual({ x: 0, y: 0 });
    expect(glide.isMoving(1040)).toBe(false);
    expect(glide.offsetAt(5000)).toEqual({ x: 0, y: 0 });
  });

  it("stays where it was shown until the step it follows", () => {
    const glide = new Glide();
    glide.follow(30, 0, 1000, 40);
    // a frame whose time is from before the step arrived
    expect(glide.offsetAt(990)).toEqual({ x: -30, y: 0 });
  });

  it.each([
    ["30 a second", 1000 / 30],
    ["20 a second", 50],
  ])("shows steps coming %s as one move at a constant speed", (_, every) => {
    const glide = new Glide();
    const STEP = 20;
    const shown: number[] = [];
    let at = 0;
    let nextStep = 0;
    for (let now = 0; now < 1000; now += FRAME) {
      while (nextStep <= now) {
        at += STEP;
        glide.follow(STEP, 0, nextStep, glideDuration(every));
        nextStep += every;
      }
      shown.push(at + glide.offsetAt(now).x);
    }

    const steps = shown.slice(1).map((x, i) => x - shown[i]);
    // once under way, every frame moves it as far as the sender moved it
    const perFrame = (STEP / every) * FRAME;
    for (const step of steps.slice(12)) {
      expect(step).toBeGreaterThan(perFrame * 0.98);
      expect(step).toBeLessThan(perFrame * 1.02);
    }
  });

  it("goes on from where it is shown when a step comes early", () => {
    const glide = new Glide();
    glide.follow(40, 0, 0, 40);
    // half way there: 20 short
    glide.follow(40, 0, 20, 40);
    expect(glide.offsetAt(20)).toEqual({ x: -60, y: 0 });
    expect(glide.offsetAt(60)).toEqual({ x: 0, y: 0 });
  });

  it("is where it is once stopped", () => {
    const glide = new Glide();
    glide.follow(40, 0, 0, 40);
    glide.stop();
    expect(glide.offsetAt(10)).toEqual({ x: 0, y: 0 });
    expect(glide.isMoving(10)).toBe(false);
  });
});

describe("UpdatePace", () => {
  const margin = new UpdatePace().next(0) - COLLAB_UPDATE_INTERVAL;

  it("assumes the usual pace until it has seen two steps", () => {
    expect(margin).toBeGreaterThan(0);
    expect(margin).toBeLessThan(COLLAB_UPDATE_INTERVAL);
  });

  it("glides for as long as steps are apart, and a little longer", () => {
    const pace = new UpdatePace();
    let duration = 0;
    for (let now = 0; now < 1000; now += 50) {
      duration = pace.next(now);
    }
    expect(duration).toBeCloseTo(50 + margin, 5);
  });

  it("goes by steps that came one after another only", () => {
    const pace = new UpdatePace();
    pace.next(0);
    pace.next(50);
    // held up on the way, then delivered together
    pace.next(400);
    pace.next(401);
    pace.next(402);
    expect(pace.next(450)).toBeCloseTo(50 + margin, 5);
  });
});

describe("RemoteTransforms", () => {
  const viewport = {
    width: 400,
    height: 200,
    zoom: { value: getNormalizedZoom(2) },
    scrollX: -100,
    scrollY: 0,
  };

  it("doesn't request animation frames for a move entirely outside the viewport", () => {
    const transforms = new RemoteTransforms();
    const draw = vi.fn();
    transforms.subscribe(draw);
    const before = rectangle("a", 340);
    expect(
      transforms.update(
        arrayToMap([before]),
        [moved(before, -30)],
        1000,
        viewport,
      ),
    ).toBeNull();
    expect(draw).not.toHaveBeenCalled();
    expect(transforms.isAnimating(1000)).toBe(false);
  });

  it("keeps a move across the viewport even when both ends are outside", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a", -200);
    const after = moved(before, 700);
    const duration = transforms.update(
      arrayToMap([before]),
      [after],
      1000,
      viewport,
    )!;
    expect(duration).toBeGreaterThan(0);
    expect(
      transforms.show(1000 + duration / 2, arrayToMap([after])).offsets.get("a")
        ?.x,
    ).toBe(-350);
  });

  it("culls a distant frame and its child but keeps the title's path in view", () => {
    const transforms = new RemoteTransforms();
    const frame = newFrameElement({
      name: "Slide",
      x: 120,
      y: 5000,
      width: 140,
      height: 80,
    });
    const child = { ...rectangle("child", 130), y: 5010, frameId: frame.id };
    const before = arrayToMap<ExcalidrawElement>([frame, child]);
    const after = [moved(frame, 10), moved(child, 10)];
    expect(transforms.update(before, after, 1000, viewport)).toBeNull();

    // At 2x zoom the viewport ends at y=100. Only the title can be seen.
    const offsets = new Map([[frame.id, { x: 0, y: -4892 }]]);
    expect(
      transforms.update(before, after, 1033, viewport, offsets),
    ).toBeGreaterThan(0);
    expect([
      ...transforms.show(1033, arrayToMap(after)).offsets.keys(),
    ]).toEqual([frame.id]);
  });

  it("culls a label with its resized container and uses the container's render offset", () => {
    const transforms = new RemoteTransforms();
    const container = rectangle("box", 5000);
    const label = newTextElement({
      text: "label",
      x: 5030,
      y: 10,
      containerId: container.id,
    });
    // The label may come first. Its own host offset is ignored when drawn.
    const before = arrayToMap<ExcalidrawElement>([label, container]);
    const after = [moved(label, 20), moved(container, 0, 0, { width: 140 })];
    const offsets = new Map([[label.id, { x: -4900, y: 0 }]]);
    expect(
      transforms.update(before, after, 1000, viewport, offsets),
    ).toBeNull();
    offsets.clear();
    offsets.set(container.id, { x: -4900, y: 0 });
    expect(
      transforms.update(before, after, 1033, viewport, offsets),
    ).toBeGreaterThan(0);
    const shown = transforms.show(1033, arrayToMap(after));
    expect(shown.elements.get(label.id)).toMatchObject({ x: label.x });
    expect(shown.elements.get(container.id)).toMatchObject({ width: 100 });
  });

  it("uses the full container path even when a label barely moves", () => {
    const transforms = new RemoteTransforms();
    const container = rectangle("box", -900);
    const label = newTextElement({
      text: "label",
      x: -890,
      y: 10,
      containerId: container.id,
    });
    const after = [moved(container, 0, 0, { width: 1200 }), moved(label, 5)];
    const before = arrayToMap<ExcalidrawElement>([container, label]);
    transforms.update(before, after, 1000, viewport);
    expect(
      transforms.show(1000, arrayToMap(after)).elements.has(label.id),
    ).toBe(true);
  });

  it("stops counting an old resize after the viewport has moved away", () => {
    const transforms = new RemoteTransforms();
    const original = rectangle("a", 160);
    const wider = moved(original, 0, 0, { width: 130 });
    const duration = transforms.update(
      arrayToMap([original]),
      [wider],
      1000,
      viewport,
    )!;
    expect(duration).toBeGreaterThan(0);
    expect(
      transforms.update(
        arrayToMap([wider]),
        [moved(wider, 10)],
        1000 + duration + 1,
        { ...viewport, scrollX: -5000 },
      ),
    ).toBeNull();
  });

  it("only charges visible moves and resizes against the animation limits", () => {
    const transforms = new RemoteTransforms();
    const hidden = Array.from(
      { length: MAX_GLIDING_ELEMENTS + MAX_RESHAPING_ELEMENTS + 2 },
      (_, i) => rectangle(`hidden${i}`, 10000),
    );
    const after = hidden.map((element, i) =>
      moved(
        element,
        10,
        0,
        i > MAX_GLIDING_ELEMENTS ? { width: 120, angle: 0.3 as Radians } : {},
      ),
    );
    const visible = rectangle("visible", 150);
    const next = [...after, moved(visible, 20, 0, { width: 80 })];
    expect(
      transforms.update(arrayToMap([...hidden, visible]), next, 1000, viewport),
    ).toBeGreaterThan(0);
    const shown = transforms.show(1000, arrayToMap(next));
    expect(shown.offsets.size).toBe(0);
    expect([...shown.elements.keys()]).toEqual([visible.id]);
  });

  it("accounts for the host's render offset and the unfinished part of a drag", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a", 950);
    const after = moved(before, 400);
    const offsets = new Map([["a", { x: -800, y: 0 }]]);
    transforms.update(arrayToMap([before]), [after], 1000, viewport, offsets);
    const next = moved(after, 100);
    expect(
      transforms.update(arrayToMap([after]), [next], 1005, viewport, offsets),
    ).toBeGreaterThan(0);
    expect(
      transforms.show(1005, arrayToMap([next])).offsets.get("a")!.x,
    ).toBeLessThan(-400);
  });

  it("glides an element that only moved", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a");
    const after = moved(before, 30, 12);

    const duration = transforms.update(arrayToMap([before]), [after], 1000)!;
    expect(duration).toBeGreaterThan(0);
    const drawn = arrayToMap([after]);
    expect(transforms.show(1000, drawn).offsets.get("a")).toEqual({
      x: -30,
      y: -12,
    });
    expect(transforms.isAnimating(1000 + duration / 2)).toBe(true);
    expect(
      transforms.show(1000 + duration / 2, drawn).offsets.get("a"),
    ).toEqual({
      x: -15,
      y: -6,
    });
    expect(transforms.show(1000 + duration, drawn).offsets.size).toBe(0);
    expect(transforms.isAnimating(1000 + duration)).toBe(false);
  });

  it("uses the same duration for a selection even when its elements moved separately", () => {
    const transforms = new RemoteTransforms();
    const first = rectangle("a");
    const other = rectangle("b");
    const last = moved(first, 20);
    transforms.update(arrayToMap([first, other]), [last, other], 1000);

    const next = [moved(last, 40), moved(other, 40)];
    const duration = transforms.update(arrayToMap([last, other]), next, 1080)!;
    const { offsets } = transforms.show(1080 + duration / 2, arrayToMap(next));
    expect(offsets.get("a")!.x).toBeCloseTo(-20);
    expect(offsets.get("b")!.x).toBeCloseTo(-20);
  });

  it("shows it at the same place when what is drawn is from before the step", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a", 100);
    const after = moved(before, 30, 12);
    const duration = transforms.update(arrayToMap([before]), [after], 1000)!;

    // the scene has the step, what is drawn doesn't yet: it hasn't moved
    const stale = arrayToMap([before]);
    expect(transforms.show(1000, stale).offsets.size).toBe(0);
    // and then moves as it does once the step is drawn
    const fresh = arrayToMap([after]);
    for (const now of [1000 + duration / 3, 1000 + duration / 2]) {
      const fromStale = transforms.show(now, stale).offsets.get("a")!;
      const fromFresh = transforms.show(now, fresh).offsets.get("a")!;
      expect(before.x + fromStale.x).toBeCloseTo(after.x + fromFresh.x, 9);
      expect(before.y + fromStale.y).toBeCloseTo(after.y + fromFresh.y, 9);
      expect(fromStale.x).toBeGreaterThan(0);
    }
    // to where the step has it, also when the glide is over by then
    expect(transforms.show(1000 + duration, stale).offsets.get("a")).toEqual({
      x: 30,
      y: 12,
    });
    expect(transforms.show(1000 + duration, fresh).offsets.size).toBe(0);

    // a second step before the first was drawn
    const last = moved(after, 30, 12);
    transforms.update(arrayToMap([after]), [last], 1000 + duration);
    const later = 1000 + duration + 10;
    const fromStale = transforms.show(later, stale).offsets.get("a")!;
    const fromLast = transforms
      .show(later, arrayToMap([last]))
      .offsets.get("a")!;
    expect(before.x + fromStale.x).toBeCloseTo(last.x + fromLast.x, 9);
  });

  it("shows where it is an element that changed since the step it glides for", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a");
    const after = moved(before, 30);
    transforms.update(arrayToMap([before]), [after], 1000);

    // moved on, by its user for one
    const since = moved(after, -200);
    expect(transforms.show(1010, arrayToMap([since])).offsets.size).toBe(0);
    // and one that is not drawn
    expect(transforms.show(1010, new Map()).offsets.size).toBe(0);
  });

  it("drops the offset when the target is edited in place, even before the next frame", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a");
    const after = moved(before, 30);
    const drawn = arrayToMap([after]);
    transforms.update(arrayToMap([before]), [after], 1000);
    mutateElement(after, drawn, { x: 200 });

    expect(transforms.show(1010, drawn).offsets.size).toBe(0);
    expect(transforms.isAnimating(1010)).toBe(false);
    const next = moved(after, 10);
    transforms.update(drawn, [next], 1020);
    expect(transforms.show(1020, arrayToMap([next])).offsets.get("a")?.x).toBe(
      -10,
    );
  });

  it("keeps a move in steps going at the pace they arrive at", () => {
    const transforms = new RemoteTransforms();
    let element = rectangle("a");
    let shownBefore = element.x;
    const steps: number[] = [];
    let nextStep = 0;
    for (let now = 0; now < 1000; now += FRAME) {
      while (nextStep <= now) {
        const next = moved(element, 25);
        transforms.update(arrayToMap([element]), [next], nextStep);
        element = next;
        nextStep += 50;
      }
      const shown =
        element.x +
        (transforms.show(now, arrayToMap([element])).offsets.get("a")?.x ?? 0);
      steps.push(shown - shownBefore);
      shownBefore = shown;
    }

    // 25 every 50 ms is 8.33 a frame: never still, never a step at once
    for (const step of steps.slice(12)) {
      expect(step).toBeGreaterThan(7);
      expect(step).toBeLessThan(10);
    }
  });

  it.each([
    ["was recolored too", { strokeColor: "#ff0000" }],
    ["got another stroke too", { strokeWidth: 4 }],
    ["was deleted", { isDeleted: true }],
  ])("shows an element as it is when it %s", (_, updates) => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a");
    const after = moved(before, 30, 0, updates as Partial<ExcalidrawElement>);

    expect(transforms.update(arrayToMap([before]), [after], 1000)).toBe(null);
    const shown = transforms.show(1000, arrayToMap([after]));
    expect(shown.offsets.size).toBe(0);
    expect(shown.elements.size).toBe(0);
  });

  it("goes on gliding an element that comes again, drawn the same", () => {
    const transforms = new RemoteTransforms();
    const first = rectangle("a");
    const second = moved(first, 30);
    const again = moved(second, 0);

    const duration = transforms.update(arrayToMap([first]), [second], 1000)!;
    expect(transforms.update(arrayToMap([second]), [again], 1010)).toBe(null);

    const now = 1000 + duration / 2;
    expect(transforms.show(now, arrayToMap([again])).offsets.get("a")).toEqual({
      x: -15,
      y: 0,
    });
  });

  it("leaves alone what is new, unchanged or back from deletion", () => {
    const transforms = new RemoteTransforms();
    const unchanged = rectangle("a");
    const deleted = { ...rectangle("b"), isDeleted: true };
    const next = [
      unchanged,
      moved(deleted, 30, 0, { isDeleted: false }),
      rectangle("c"),
    ];

    expect(
      transforms.update(arrayToMap([unchanged, deleted]), next, 1000),
    ).toBe(null);
    expect(transforms.show(1000, arrayToMap(next)).offsets.size).toBe(0);
  });

  it("stops gliding an element that then changes in another way", () => {
    const transforms = new RemoteTransforms();
    const first = rectangle("a");
    const second = moved(first, 30);
    const third = moved(second, 30, 0, { strokeColor: "#ff0000" });

    transforms.update(arrayToMap([first]), [second], 1000);
    transforms.update(arrayToMap([second]), [third], 1010);

    const shown = transforms.show(1010, arrayToMap([third]));
    expect(shown.offsets.size).toBe(0);
    expect(shown.elements.size).toBe(0);
    expect(transforms.isAnimating(1010)).toBe(false);
  });

  it("drops a label's own glide when it moves offscreen with its container", () => {
    const transforms = new RemoteTransforms();
    const box = rectangle("box", 150);
    const label = newTextElement({
      text: "label",
      x: 160,
      y: 10,
      containerId: box.id,
    });
    const before = [box, moved(label, 20)];
    transforms.update(arrayToMap([box, label]), before, 1000, viewport);
    expect(transforms.isAnimating(1010)).toBe(true);

    const after = before.map((element) => moved(element, 30));
    transforms.update(arrayToMap(before), after, 1010, {
      ...viewport,
      scrollX: -5000,
    });
    expect(transforms.isAnimating(1010)).toBe(false);
    expect(transforms.show(1010, arrayToMap(after)).elements.size).toBe(0);
  });

  it("leaves a bound label to its container", () => {
    const transforms = new RemoteTransforms();
    const container = rectangle("a");
    const label = {
      ...newTextElement({ text: "label", x: 0, y: 0, containerId: "a" }),
      id: "t",
    };

    const next = [moved(container, 30), moved(label, 30)];
    transforms.update(arrayToMap([container, label]), next, 1000);
    expect(transforms.show(1000, arrayToMap(next)).elements.size).toBe(0);
    expect([...transforms.show(1000, arrayToMap(next)).offsets.keys()]).toEqual(
      ["a"],
    );
  });

  it("skips an oversized translation without interrupting an unrelated glide", () => {
    const transforms = new RemoteTransforms();
    const other = rectangle("other");
    const many = Array.from({ length: MAX_GLIDING_ELEMENTS }, (_, i) =>
      rectangle(`many${i}`),
    );
    const extra = rectangle("extra");
    const initial = [other, ...many, extra];
    const dragging = [moved(other, 30), ...many, extra];
    transforms.update(arrayToMap(initial), dragging, 1000);

    // At the limit all translations in this update still animate.
    const atLimit = [dragging[0], ...many.map((el) => moved(el, 10)), extra];
    transforms.update(arrayToMap(dragging), atLimit, 1005);
    const before = arrayToMap(atLimit);
    const shown = transforms.show(1010, before);
    expect(shown.offsets.size).toBe(MAX_GLIDING_ELEMENTS + 1);

    // The selection grows by one. Its previous offsets must be dropped too.
    const next = [atLimit[0], ...atLimit.slice(1).map((el) => moved(el, 10))];
    expect(transforms.update(before, next, 1010)).toBeNull();
    expect(transforms.show(1010, arrayToMap(next)).offsets).toEqual(
      new Map([[other.id, shown.offsets.get(other.id)]]),
    );
    expect(transforms.isAnimating(1010)).toBe(true);
  });

  it("tells when elements start gliding, and when it is reset", () => {
    const transforms = new RemoteTransforms();
    const listener = vi.fn();
    const unsubscribe = transforms.subscribe(listener);
    const before = rectangle("a");

    transforms.update(arrayToMap([before]), [before], 1000);
    expect(listener).not.toHaveBeenCalled();

    const after = moved(before, 30);
    transforms.update(arrayToMap([before]), [after], 1000);
    expect(listener).toHaveBeenCalledTimes(1);

    transforms.reset();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(transforms.show(1001, arrayToMap([after])).offsets.size).toBe(0);
    expect(transforms.isAnimating(1001)).toBe(false);

    unsubscribe();
    transforms.update(arrayToMap([before]), [moved(before, 30)], 1100);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("RemoteTransforms, for elements that change in size, angle or shape", () => {
  const line = (id: string, ...points: [number, number][]) => ({
    ...newLinearElement({
      type: "line",
      x: 0,
      y: 0,
      points: points.map(([x, y]) => pointFrom<LocalPoint>(x, y)),
    }),
    id,
  });

  it("shows a resized element on its way, between the sizes", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a");
    // by the handle at the top left
    const after = moved(before, -40, -20, { width: 140, height: 70 });

    const duration = transforms.update(arrayToMap([before]), [after], 1000)!;
    const drawn = arrayToMap([after]);

    const start = transforms.show(1000, drawn);
    expect(start.offsets.size).toBe(0);
    expect(start.elements.get("a")).toEqual({ ...after, ...sized(before) });
    expect(start.elements.get("a")).not.toBe(after);

    expect(transforms.isAnimating(1000 + duration / 2)).toBe(true);
    expect(
      transforms.show(1000 + duration / 2, drawn).elements.get("a"),
    ).toEqual({
      ...after,
      x: -20,
      y: -10,
      width: 120,
      height: 60,
    });

    expect(transforms.show(1000 + duration, drawn).elements.size).toBe(0);
    expect(transforms.isAnimating(1000 + duration)).toBe(false);
  });

  it("keeps a resize in steps going at the pace they arrive at", () => {
    const transforms = new RemoteTransforms();
    let element = rectangle("a");
    let shownBefore = element.width;
    const steps: number[] = [];
    let nextStep = 0;
    for (let now = 0; now < 1000; now += FRAME) {
      while (nextStep <= now) {
        const next = moved(element, 0, 0, { width: element.width + 25 });
        transforms.update(arrayToMap([element]), [next], nextStep);
        element = next;
        nextStep += 50;
      }
      const shown =
        transforms.show(now, arrayToMap([element])).elements.get("a") ??
        element;
      steps.push(shown.width - shownBefore);
      shownBefore = shown.width;
    }

    // 25 every 50 ms is 8.33 a frame: never still, never a step at once
    for (const step of steps.slice(12)) {
      expect(step).toBeGreaterThan(7);
      expect(step).toBeLessThan(10);
    }
  });

  it("turns a rotated element the shorter way around", () => {
    const transforms = new RemoteTransforms();
    const before = { ...rectangle("a"), angle: 0.1 as Radians };
    const after = moved(before, 0, 0, {
      angle: (2 * Math.PI - 0.1) as Radians,
    });

    const duration = transforms.update(arrayToMap([before]), [after], 1000)!;
    const angleAt = (part: number) =>
      transforms
        .show(1000 + duration * part, arrayToMap([after]))
        .elements.get("a")!.angle;

    // through 0, not all the way around through π
    expect(angleAt(0.25)).toBeCloseTo(0.05, 9);
    expect(angleAt(0.75)).toBeCloseTo(2 * Math.PI - 0.05, 9);
  });

  it("reuses unchanged points during rotation", () => {
    const transforms = new RemoteTransforms();
    const before = line("l", [0, 0], [100, 50]);
    const after = moved(before, 0, 0, { angle: 1 as Radians });
    const duration = transforms.update(arrayToMap([before]), [after], 1000)!;
    const shown = transforms
      .show(1000 + duration / 2, arrayToMap([after]))
      .elements.get("l") as typeof after;

    expect(shown.angle).toBeCloseTo(0.5);
    expect(shown.points).toBe(after.points);
  });

  it("scales a text", () => {
    const transforms = new RemoteTransforms();
    const before = {
      ...newTextElement({ text: "text", x: 0, y: 0, fontSize: 20 }),
      id: "t",
    };
    const after = moved(before, 0, 0, {
      fontSize: 40,
      width: before.width * 2,
      height: before.height * 2,
    } as Partial<ExcalidrawElement>);

    const duration = transforms.update(arrayToMap([before]), [after], 1000)!;
    expect(
      transforms
        .show(1000 + duration / 2, arrayToMap([after]))
        .elements.get("t"),
    ).toMatchObject({
      fontSize: 30,
      width: before.width * 1.5,
      height: before.height * 1.5,
      text: "text",
    });

    // one that got another text is shown as it is
    const retyped = moved(after, 0, 0, {
      text: "another",
      originalText: "another",
    } as Partial<ExcalidrawElement>);
    expect(transforms.update(arrayToMap([after]), [retyped], 1010)).toBe(null);
    expect(transforms.show(1011, arrayToMap([retyped])).elements.size).toBe(0);
  });

  it("keeps an arrow label's drawn positions separate from its scene position", () => {
    const transforms = new RemoteTransforms();
    const arrow = newLinearElement({
      type: "arrow",
      x: 0,
      y: 0,
      width: 100,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(100, 0)],
    });
    const label = {
      ...newTextElement({ text: "label", x: 0, y: 0 }),
      containerId: arrow.id,
    };
    const after = moved(arrow, 0, 0, {
      width: 200,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(200, 0)],
    });
    const duration = transforms.update(arrayToMap([arrow]), [after], 1000)!;
    const scene = arrayToMap<ExcalidrawElement>([after, label]);
    const center = (element: typeof arrow) =>
      LinearElementEditor.getBoundTextElementPosition(element, label, scene).x +
      label.width / 2;
    const shown = (time: number) =>
      transforms.show(time, scene).elements.get(arrow.id) as typeof arrow;
    expect(center(shown(1000))).toBeCloseTo(50);
    expect(center(after)).toBeCloseTo(100);
    expect(center(shown(1000 + duration / 2))).toBeCloseTo(75);
    expect(center(after)).toBeCloseTo(100);
  });

  it("caps rotations and resizes of long freehand strokes but still translates them", () => {
    const transforms = new RemoteTransforms();
    const stroke = newFreeDrawElement({
      type: "freedraw",
      x: 0,
      y: 0,
      simulatePressure: true,
      points: Array.from({ length: MAX_RESHAPING_VALUES / 2 }, (_, i) =>
        pointFrom<LocalPoint>(i, i % 2),
      ),
    });
    const prev = arrayToMap([stroke]);
    expect(
      transforms.update(
        prev,
        [moved(stroke, 0, 0, { angle: 1 as Radians })],
        1000,
      ),
    ).toBeNull();
    expect(
      transforms.update(prev, [moved(stroke, 0, 0, { width: 20 })], 1010),
    ).toBeNull();
    expect(transforms.update(prev, [moved(stroke, 30)], 1020)).toBeGreaterThan(
      0,
    );
  });

  it("budgets points across a selection for rotations and resizes but keeps translations cached", () => {
    const count = 16;
    const strokes = (length: number) =>
      Array.from({ length: count }, () =>
        newFreeDrawElement({
          type: "freedraw",
          x: 0,
          y: 0,
          simulatePressure: true,
          points: Array.from({ length }, (_, i) =>
            pointFrom<LocalPoint>(i, i % 2),
          ),
        }),
      );
    const atLimit = strokes(MAX_RESHAPING_POINTS / count);
    const overLimit = strokes(MAX_RESHAPING_POINTS / count + 1);
    const rotate = (elements: typeof atLimit) =>
      elements.map((element) => moved(element, 0, 0, { angle: 1 as Radians }));
    const transforms = new RemoteTransforms();
    expect(
      transforms.update(arrayToMap(atLimit), rotate(atLimit), 1000),
    ).toBeGreaterThan(0);
    transforms.reset();
    const rotated = rotate(overLimit);
    const draw = vi.fn();
    transforms.subscribe(draw);
    expect(transforms.update(arrayToMap(overLimit), rotated, 1100)).toBeNull();
    expect(draw).not.toHaveBeenCalled();
    expect(transforms.show(1110, arrayToMap(rotated)).elements.size).toBe(0);
    expect(
      transforms.update(
        arrayToMap(rotated),
        rotated.map((element) => moved(element, 10)),
        1150,
      ),
    ).toBeGreaterThan(0);
  });

  it("moves the points of a line", () => {
    const transforms = new RemoteTransforms();
    const before = line("l", [0, 0], [100, 0]);
    const after = moved(before, 0, 0, {
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(100, 80)],
      height: 80,
    } as Partial<ExcalidrawElement>);

    const duration = transforms.update(arrayToMap([before]), [after], 1000)!;
    const shown = transforms
      .show(1000 + duration / 2, arrayToMap([after]))
      .elements.get("l") as typeof before;
    expect(shown.points).toEqual([
      [0, 0],
      [100, 40],
    ]);
    expect(shown.height).toBe(40);

    // one that got another point is shown as it is
    const longer = moved(after, 0, 0, {
      points: [...after.points, pointFrom<LocalPoint>(200, 80)],
    } as Partial<ExcalidrawElement>);
    expect(transforms.update(arrayToMap([after]), [longer], 1010)).toBe(null);
    expect(transforms.show(1011, arrayToMap([longer])).elements.size).toBe(0);
  });

  it("keeps a line's size and points continuous when a nudge interrupts a resize", () => {
    const transforms = new RemoteTransforms();
    const before = { ...line("l", [0, 0], [100, 0]), width: 100 };
    const resized = moved(before, 0, 0, {
      width: 200,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(200, 0)],
    });
    const nudged = moved(resized, 1);
    const duration = transforms.update(arrayToMap([before]), [resized], 1000)!;
    const now = 1000 + duration / 2;
    const nextDuration = transforms.update(
      arrayToMap([resized]),
      [nudged],
      now,
    )!;
    const shown = (time: number) =>
      transforms.show(time, arrayToMap([nudged])).elements.get("l") ?? nudged;

    expect(shown(now)).toMatchObject({
      x: 0,
      width: 150,
      points: [
        [0, 0],
        [150, 0],
      ],
    });
    expect(shown(now + nextDuration / 2)).toMatchObject({
      x: 0.5,
      width: 175,
      points: [
        [0, 0],
        [175, 0],
      ],
    });
    expect(shown(now + nextDuration)).toBe(nudged);
  });

  it("goes back to cached translation when dragging continues after a resize", () => {
    const transforms = new RemoteTransforms();
    const before = line("l", [0, 0], [100, 0]);
    let current = moved(before, 0, 0, {
      width: 200,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(200, 0)],
    });
    transforms.update(arrayToMap([before]), [current], 0);

    for (let now = 33; now < 1000; now += 33) {
      const next = moved(current, 1);
      transforms.update(arrayToMap([current]), [next], now);
      current = next;
    }

    const shown = transforms.show(1000, arrayToMap([current]));
    expect(shown.elements.size).toBe(0);
    expect(shown.offsets.has("l")).toBe(true);
  });

  it("glides a line that only moved by where it is drawn", () => {
    const transforms = new RemoteTransforms();
    const before = line("l", [0, 0], [100, 50]);
    // as it comes from a collaborator: with points of its own
    const after = moved(before, 30, 0, {
      points: before.points.map(([x, y]) => pointFrom<LocalPoint>(x, y)),
    } as Partial<ExcalidrawElement>);

    transforms.update(arrayToMap([before]), [after], 1000);

    const shown = transforms.show(1000, arrayToMap([after]));
    expect(shown.offsets.get("l")).toEqual({ x: -30, y: 0 });
    expect(shown.elements.size).toBe(0);
  });

  it("glides a label that moves in its container as that is resized", () => {
    const transforms = new RemoteTransforms();
    const container = rectangle("a");
    const label = {
      ...newTextElement({ text: "label", x: 30, y: 10, containerId: "a" }),
      id: "t",
    };
    const next = [moved(container, 0, 0, { width: 140 }), moved(label, 20)];

    const duration = transforms.update(
      arrayToMap([container, label]),
      next,
      1000,
    )!;

    const shown = transforms.show(1000 + duration / 2, arrayToMap(next));
    expect(shown.offsets.size).toBe(0);
    expect(shown.elements.get("a")).toMatchObject({ width: 120 });
    expect(shown.elements.get("t")).toMatchObject({ x: 40, y: 10 });
  });

  it("keeps a label centered from an interrupted resize through the return to cached moves", () => {
    const transforms = new RemoteTransforms();
    const box = rectangle("box");
    const label = {
      ...newTextElement({ text: "label", x: 30, y: 10, containerId: box.id }),
      width: 40,
    };
    let scene = [moved(label, 20), moved(box, 0, 0, { width: 140 })];
    transforms.update(arrayToMap([label, box]), scene, 0);

    // The label comes first. While the box is still resizing, both need
    // temporary geometry. Once it stops, both share the same cached offset.
    for (let now = 33; now < 1000; now += 33) {
      const next = scene.map((element) => moved(element, 30));
      transforms.update(arrayToMap(scene), next, now);
      scene = next;
      const shown = transforms.show(now + 10, arrayToMap(scene));
      const shownBox = shown.elements.get(box.id) ?? scene[1];
      const shownLabel = shown.elements.get(label.id) ?? scene[0];
      expect(shownLabel.x + shownLabel.width / 2).toBeCloseTo(
        shownBox.x + shownBox.width / 2,
      );
      expect(shown.elements.has(label.id)).toBe(!shown.offsets.has(box.id));
      if (now === 33) {
        expect(shown.elements.has(box.id)).toBe(true);
      }
    }
    expect(transforms.show(1000, arrayToMap(scene)).elements.size).toBe(0);
  });

  it("shows it the same when what is drawn is from before the step", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a");
    const after = moved(before, 0, 0, { width: 140 });
    const duration = transforms.update(arrayToMap([before]), [after], 1000)!;
    const stale = arrayToMap([before]);
    const fresh = arrayToMap([after]);

    const now = 1000 + duration / 2;
    expect(transforms.show(now, stale).elements.get("a")).toEqual(
      transforms.show(now, fresh).elements.get("a"),
    );
    // as the step has it, also when the glide is over by then
    expect(transforms.show(1000 + duration, stale).elements.get("a")).toBe(
      after,
    );
    expect(transforms.show(1000 + duration, fresh).elements.size).toBe(0);
    // and as it is when it changed since
    const since = moved(after, 0, 0, { width: 20 });
    expect(transforms.show(now, arrayToMap([since])).elements.size).toBe(0);
  });

  it("shows the same element to every canvas that draws a frame", () => {
    const transforms = new RemoteTransforms();
    const before = rectangle("a");
    const after = moved(before, 0, 0, { width: 140 });
    transforms.update(arrayToMap([before]), [after], 1000);

    const first = transforms.show(1010, arrayToMap([after])).elements.get("a");
    expect(transforms.show(1010, arrayToMap([after])).elements.get("a")).toBe(
      first,
    );
    expect(
      transforms.show(1020, arrayToMap([after])).elements.get("a"),
    ).not.toBe(first);
  });

  it("shows as they are more of them than it can draw anew in every frame", () => {
    const transforms = new RemoteTransforms();
    const many = Array.from({ length: MAX_RESHAPING_ELEMENTS + 1 }, (_, i) =>
      rectangle(`many${i}`),
    );
    const one = rectangle("one");
    const next = [
      ...many.map((element) => moved(element, 0, 0, { width: 140 })),
      moved(one, 30),
    ];

    transforms.update(arrayToMap([...many, one]), next, 1000);

    // the one that only moved still glides
    const shown = transforms.show(1001, arrayToMap(next));
    expect(shown.elements.size).toBe(0);
    expect([...shown.offsets.keys()]).toEqual(["one"]);
  });
});

describe("ValuesGlide", () => {
  it("glides each value from where it was shown", () => {
    const glide = new ValuesGlide();
    glide.follow([10, 0, -4], 1000, 40);

    expect(glide.leftAt(1000)).toEqual([-10, 0, 4]);
    expect(glide.leftAt(1020)).toEqual([-5, 0, 2]);
    expect(glide.leftAt(1040)).toBe(null);
    expect(glide.hasLeftFrom(1)).toBe(true);
    expect(glide.hasLeftFrom(3)).toBe(false);

    // a step on the way adds to what is left
    glide.follow([10, 0, 0], 1020, 40);
    expect(glide.leftAt(1020)).toEqual([-15, 0, 2]);
  });

  it("preserves unfinished offsets as point deltas are added and omitted", () => {
    const glide = new ValuesGlide();
    glide.follow([10, 10], 1000, 40);
    glide.follow([1, 2, 3], 1020, 40);
    expect(glide.leftAt(1020)).toEqual([-6, -7, -3]);

    glide.follow([1, 2], 1040, 40);
    expect(glide.leftAt(1040)).toEqual([-4, -5.5, -1.5]);

    glide.follow([1, 2], 1080, 40);
    expect(glide.leftAt(1080)).toEqual([-1, -2]);
  });
});

describe("withShownElements", () => {
  it("has the shown elements in place of the ones they are drawn for", () => {
    const a = rectangle("a");
    const b = rectangle("b");
    const elements = arrayToMap([a, b]);
    const shownA = { ...a, width: 120 };

    const first = withShownElements(
      elements,
      new Map([
        ["a", shownA],
        ["gone", rectangle("gone")],
      ]),
    );
    expect([...first.values()]).toEqual([shownA, b]);
    expect(first.get("a")).toBe(shownA);
    // what was asked for stays as it is
    expect(elements.get("a")).toBe(a);

    // asked again for the same elements: the same map, with what is shown now
    const shownB = { ...b, width: 80 };
    const second = withShownElements(elements, new Map([["b", shownB]]));
    expect(second).toBe(first);
    expect(second.get("a")).toBe(a);
    expect(second.get("b")).toBe(shownB);
  });
});

describe("addElementRenderOffsets", () => {
  it("adds to the offsets a host set, and keeps the rest of what it set", () => {
    const overrides = new Map([
      ["a", { opacity: 50, offset: { x: 10, y: 20 } }],
      ["b", { opacity: 30 }],
      ["c", { offset: { x: 1, y: 1 } }],
    ]);

    const sum = addElementRenderOffsets(
      overrides,
      new Map([
        ["a", { x: -4, y: 2 }],
        ["b", { x: 5, y: 5 }],
        ["d", { x: 7, y: 0 }],
      ]),
    );

    expect(Object.fromEntries(sum)).toEqual({
      a: { opacity: 50, offset: { x: 6, y: 22 } },
      b: { opacity: 30, offset: { x: 5, y: 5 } },
      c: { offset: { x: 1, y: 1 } },
      d: { offset: { x: 7, y: 0 } },
    });
    // the host's snapshot is left as it was
    expect(overrides.get("a")).toEqual({
      opacity: 50,
      offset: { x: 10, y: 20 },
    });
  });
});
