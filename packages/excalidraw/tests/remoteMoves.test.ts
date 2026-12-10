import { arrayToMap } from "@excalidraw/common";
import { newElement, newTextElement } from "@excalidraw/element";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { COLLAB_UPDATE_INTERVAL } from "../pointerBatcher";
import {
  Glide,
  MAX_GLIDING_ELEMENTS,
  RemoteMoves,
  UpdatePace,
} from "../remoteMoves";
import { addElementRenderOffsets } from "../renderOverrides";

const FRAME = 1000 / 60;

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
        glide.follow(STEP, 0, nextStep, every + 12);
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

describe("RemoteMoves", () => {
  it("glides an element that only moved", () => {
    const moves = new RemoteMoves();
    const before = rectangle("a");
    const after = moved(before, 30, 12);

    const durations = moves.update(arrayToMap([before]), [after], 1000);

    expect([...durations!.keys()]).toEqual(["a"]);
    const duration = durations!.get("a")!;
    const drawn = arrayToMap([after]);
    expect(moves.offsets(1000, drawn).get("a")).toEqual({ x: -30, y: -12 });
    expect(moves.isMoving(1000 + duration / 2)).toBe(true);
    expect(moves.offsets(1000 + duration / 2, drawn).get("a")).toEqual({
      x: -15,
      y: -6,
    });
    expect(moves.offsets(1000 + duration, drawn).size).toBe(0);
    expect(moves.isMoving(1000 + duration)).toBe(false);
  });

  it("shows it at the same place when what is drawn is from before the step", () => {
    const moves = new RemoteMoves();
    const before = rectangle("a", 100);
    const after = moved(before, 30, 12);
    const duration = moves
      .update(arrayToMap([before]), [after], 1000)!
      .get("a")!;

    // the scene has the step, what is drawn doesn't yet: it hasn't moved
    const stale = arrayToMap([before]);
    expect(moves.offsets(1000, stale).size).toBe(0);
    // and then moves as it does once the step is drawn
    const fresh = arrayToMap([after]);
    for (const now of [1000 + duration / 3, 1000 + duration / 2]) {
      const fromStale = moves.offsets(now, stale).get("a")!;
      const fromFresh = moves.offsets(now, fresh).get("a")!;
      expect(before.x + fromStale.x).toBeCloseTo(after.x + fromFresh.x, 9);
      expect(before.y + fromStale.y).toBeCloseTo(after.y + fromFresh.y, 9);
      expect(fromStale.x).toBeGreaterThan(0);
    }
    // to where the step has it, also when the glide is over by then
    expect(moves.offsets(1000 + duration, stale).get("a")).toEqual({
      x: 30,
      y: 12,
    });
    expect(moves.offsets(1000 + duration, fresh).size).toBe(0);

    // a second step before the first was drawn
    const last = moved(after, 30, 12);
    moves.update(arrayToMap([after]), [last], 1000 + duration);
    const later = 1000 + duration + 10;
    const fromStale = moves.offsets(later, stale).get("a")!;
    const fromLast = moves.offsets(later, arrayToMap([last])).get("a")!;
    expect(before.x + fromStale.x).toBeCloseTo(last.x + fromLast.x, 9);
  });

  it("shows where it is an element that changed since the step it glides for", () => {
    const moves = new RemoteMoves();
    const before = rectangle("a");
    const after = moved(before, 30);
    moves.update(arrayToMap([before]), [after], 1000);

    // moved on, by its user for one
    const since = moved(after, -200);
    expect(moves.offsets(1010, arrayToMap([since])).size).toBe(0);
    // and one that is not drawn
    expect(moves.offsets(1010, new Map()).size).toBe(0);
  });

  it("keeps a move in steps going at the pace they arrive at", () => {
    const moves = new RemoteMoves();
    let element = rectangle("a");
    let shownBefore = element.x;
    const steps: number[] = [];
    let nextStep = 0;
    for (let now = 0; now < 1000; now += FRAME) {
      while (nextStep <= now) {
        const next = moved(element, 25);
        moves.update(arrayToMap([element]), [next], nextStep);
        element = next;
        nextStep += 50;
      }
      const shown =
        element.x +
        (moves.offsets(now, arrayToMap([element])).get("a")?.x ?? 0);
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
    ["was resized too", { width: 140 }],
    ["was recolored too", { strokeColor: "#ff0000" }],
    ["was rotated too", { angle: 1 }],
    ["was deleted", { isDeleted: true }],
  ])("shows an element where it is when it %s", (_, updates) => {
    const moves = new RemoteMoves();
    const before = rectangle("a");
    const after = moved(before, 30, 0, updates as Partial<ExcalidrawElement>);

    expect(moves.update(arrayToMap([before]), [after], 1000)).toBe(null);
    expect(moves.offsets(1000, arrayToMap([after])).size).toBe(0);
  });

  it("leaves alone what is new, unchanged or back from deletion", () => {
    const moves = new RemoteMoves();
    const unchanged = rectangle("a");
    const deleted = { ...rectangle("b"), isDeleted: true };
    const next = [
      unchanged,
      moved(deleted, 30, 0, { isDeleted: false }),
      rectangle("c"),
    ];

    expect(moves.update(arrayToMap([unchanged, deleted]), next, 1000)).toBe(
      null,
    );
    expect(moves.offsets(1000, arrayToMap(next)).size).toBe(0);
  });

  it("stops gliding an element that then changes in another way", () => {
    const moves = new RemoteMoves();
    const first = rectangle("a");
    const second = moved(first, 30);
    const third = moved(second, 30, 0, { width: 140 });

    moves.update(arrayToMap([first]), [second], 1000);
    moves.update(arrayToMap([second]), [third], 1010);

    expect(moves.offsets(1010, arrayToMap([third])).size).toBe(0);
    expect(moves.isMoving(1010)).toBe(false);
  });

  it("leaves a bound label to its container", () => {
    const moves = new RemoteMoves();
    const container = rectangle("a");
    const label = {
      ...newTextElement({ text: "label", x: 0, y: 0, containerId: "a" }),
      id: "t",
    };

    const next = [moved(container, 30), moved(label, 30)];
    const durations = moves.update(arrayToMap([container, label]), next, 1000);

    expect([...durations!.keys()]).toEqual(["a"]);
    expect([...moves.offsets(1000, arrayToMap(next)).keys()]).toEqual(["a"]);
  });

  it("shows where they are more elements than it can glide smoothly", () => {
    const moves = new RemoteMoves();
    const one = rectangle("one");
    const oneMoved = moved(one, 30);
    moves.update(arrayToMap([one]), [oneMoved], 1000);
    expect(moves.offsets(1001, arrayToMap([oneMoved])).size).toBe(1);

    const many = Array.from({ length: MAX_GLIDING_ELEMENTS + 1 }, (_, i) =>
      rectangle(`many${i}`),
    );
    const manyMoved = many.map((element) => moved(element, 30));
    expect(moves.update(arrayToMap([oneMoved, ...many]), manyMoved, 1002)).toBe(
      null,
    );
    // and what was gliding with them
    expect(moves.offsets(1003, arrayToMap([oneMoved, ...manyMoved])).size).toBe(
      0,
    );
    expect(moves.isMoving(1003)).toBe(false);
  });

  it("tells when elements start gliding, and when it is reset", () => {
    const moves = new RemoteMoves();
    const listener = vi.fn();
    const unsubscribe = moves.subscribe(listener);
    const before = rectangle("a");

    moves.update(arrayToMap([before]), [before], 1000);
    expect(listener).not.toHaveBeenCalled();

    const after = moved(before, 30);
    moves.update(arrayToMap([before]), [after], 1000);
    expect(listener).toHaveBeenCalledTimes(1);

    moves.reset();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(moves.offsets(1001, arrayToMap([after])).size).toBe(0);
    expect(moves.isMoving(1001)).toBe(false);

    unsubscribe();
    moves.update(arrayToMap([before]), [moved(before, 30)], 1100);
    expect(listener).toHaveBeenCalledTimes(2);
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
