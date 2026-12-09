import {
  COLLAB_UPDATE_INTERVAL,
  POINTER_STOP_DELAY,
  PointerBatcher,
  type PointerBatch,
} from "../pointerBatcher";

const at = (x: number, y = 0, tool: "pointer" | "laser" = "pointer") => ({
  x,
  y,
  tool,
});

describe("PointerBatcher", () => {
  let sent: PointerBatch[] = [];
  let batcher: PointerBatcher;

  // fake timers also drive the batcher's clock, so timer callbacks see the
  // time they fire at
  const advance = (ms: number) => vi.advanceTimersByTime(ms);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    sent = [];
    batcher = new PointerBatcher(
      (batch) => sent.push(batch),
      () => 1000 + performance.now(),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the first move right away", () => {
    batcher.push(at(10), "up");
    expect(sent).toHaveLength(1);
    expect(sent[0].samples).toEqual([{ t: 1000, x: 10, y: 0 }]);
  });

  it("batches a moving pointer and always sends its last position", () => {
    batcher.push(at(0), "up");

    // 60 Hz pointer moves for 500ms
    for (let i = 1; i <= 30; i++) {
      advance(1000 / 60);
      batcher.push(at(i * 10), "up");
    }
    advance(POINTER_STOP_DELAY);

    // ~18 messages in ~540ms instead of ~32 at 60 Hz
    expect(sent.length).toBeLessThanOrEqual(18);
    const samples = sent.flatMap((batch) => batch.samples);
    // every move is kept, plus the stop
    expect(samples).toHaveLength(32);
    expect(samples[samples.length - 2]).toMatchObject({ x: 300, y: 0 });
    expect(samples[samples.length - 1]).toMatchObject({ x: 300, y: 0 });
    expect(sent[sent.length - 1].pointer).toMatchObject({ x: 300, y: 0 });
    // strictly increasing timestamps
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].t).toBeGreaterThan(samples[i - 1].t);
    }
  });

  it("keeps samples a frame apart, with their real timestamps", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(1), "up");
    advance(4);
    batcher.push(at(2), "up");
    advance(4);
    batcher.push(at(3), "up");
    advance(POINTER_STOP_DELAY);

    expect(sent.flatMap((batch) => batch.samples)).toEqual([
      { t: 1000, x: 0, y: 0 },
      { t: 1020, x: 1, y: 0 },
      // 1024 was too close to 1020, so it moved to 1028
      { t: 1028, x: 3, y: 0 },
      // stopped
      { t: 1028 + POINTER_STOP_DELAY, x: 3, y: 0 },
    ]);
  });

  it("samples 144Hz pointer moves every other event", () => {
    batcher.push(at(0), "up");
    for (let i = 1; i <= 20; i++) {
      advance(7);
      batcher.push(at(i * 7), "up");
    }
    advance(POINTER_STOP_DELAY);

    const samples = sent.flatMap((batch) => batch.samples).slice(0, -1);
    // 1px per ms, so x always matches its timestamp
    for (const { t, x } of samples) {
      expect(x).toBe(t - 1000);
    }
    // about half of the 21 moves (a batch may end on a closer one)
    expect(samples.length).toBeLessThanOrEqual(14);
    expect(samples[samples.length - 1]).toEqual({ t: 1140, x: 140, y: 0 });
  });

  it("sends button changes right away, in their own batch", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(5), "up");
    advance(20);
    batcher.push(at(5), "down");

    expect(sent.map((batch) => batch.button)).toEqual(["up", "up", "down"]);
    expect(sent[2].samples).toEqual([{ t: 1040, x: 5, y: 0 }]);
  });

  it("sends tool changes right away", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(0, 0, "laser"), "up");

    expect(sent).toHaveLength(2);
    expect(sent[1].pointer.tool).toBe("laser");
  });

  it("sends a cursor hidden in place right away", () => {
    batcher.push(at(5), "up");
    // long enough for the stop to be marked: the pointer rests
    advance(POINTER_STOP_DELAY + COLLAB_UPDATE_INTERVAL);
    sent = [];

    batcher.push({ ...at(5), renderCursor: false }, "up");

    expect(sent).toHaveLength(1);
    expect(sent[0].pointer).toMatchObject({ x: 5, renderCursor: false });

    // and shown again, where leaving `renderCursor` out means shown
    batcher.push(at(5), "up");
    expect(sent).toHaveLength(2);
    expect(sent[1].pointer.renderCursor).toBeUndefined();
  });

  it("sends a laser recolored in place right away", () => {
    batcher.push({ ...at(5, 0, "laser"), laserColor: "red" }, "up");
    advance(POINTER_STOP_DELAY + COLLAB_UPDATE_INTERVAL);
    sent = [];

    batcher.push({ ...at(5, 0, "laser"), laserColor: "blue" }, "up");

    expect(sent).toHaveLength(1);
    expect(sent[0].pointer.laserColor).toBe("blue");
  });

  it("keeps what was recorded before the cursor got hidden visible", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(5), "up");
    advance(20);
    batcher.push({ ...at(9), renderCursor: false }, "up");

    expect(sent.map(({ pointer }) => pointer.renderCursor)).toEqual([
      undefined,
      undefined,
      false,
    ]);
    expect(sent[1].samples).toEqual([{ t: 1020, x: 5, y: 0 }]);
    expect(sent[2].samples).toEqual([{ t: 1040, x: 9, y: 0 }]);
  });

  it("doesn't send a resting pointer again when nothing changed", () => {
    batcher.push({ ...at(5), renderCursor: false, laserColor: "red" }, "up");
    advance(POINTER_STOP_DELAY + COLLAB_UPDATE_INTERVAL);
    sent = [];

    batcher.push({ ...at(5), renderCursor: false, laserColor: "red" }, "up");
    advance(POINTER_STOP_DELAY + COLLAB_UPDATE_INTERVAL);

    expect(sent).toHaveLength(0);
  });

  it("marks a stop once, by repeating the last position", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(7), "up");
    advance(POINTER_STOP_DELAY);

    expect(sent.flatMap((batch) => batch.samples)).toEqual([
      { t: 1000, x: 0, y: 0 },
      { t: 1020, x: 7, y: 0 },
      { t: 1020 + POINTER_STOP_DELAY, x: 7, y: 0 },
    ]);
    const count = sent.length;

    // a resting pointer sends nothing more, even for repeated moves
    advance(500);
    batcher.push(at(7), "up");
    advance(500);
    expect(sent).toHaveLength(count);
  });

  it("batches a held pointer like a moving one", () => {
    batcher.push(at(0), "down");
    for (let i = 1; i <= 30; i++) {
      advance(1000 / 60);
      batcher.push(at(i * 10), "down");
    }
    expect(sent.length).toBeLessThanOrEqual(17);
    expect(sent.every((batch) => batch.button === "down")).toBe(true);
  });

  it("sends what's pending at once on flush(), keeping the pace after", () => {
    batcher.push(at(0), "up");
    advance(16);
    batcher.push(at(5), "up");
    advance(16);
    batcher.push(at(9), "up");
    expect(sent).toHaveLength(1);

    // e.g. a scene update made by this pointer is being sent
    batcher.flush();
    expect(sent).toHaveLength(2);
    expect(sent[1].samples).toEqual([
      { t: 1016, x: 5, y: 0 },
      { t: 1032, x: 9, y: 0 },
    ]);

    // the next batch waits a whole interval from there
    advance(16);
    batcher.push(at(12), "up");
    advance(COLLAB_UPDATE_INTERVAL - 16 - 1);
    expect(sent).toHaveLength(2);
    advance(1);
    expect(sent).toHaveLength(3);
    expect(sent[2].samples).toEqual([{ t: 1048, x: 12, y: 0 }]);

    // nothing pending: nothing to send
    batcher.flush();
    expect(sent).toHaveLength(3);
  });

  describe("when the thread is too busy to run timers on time", () => {
    let clock = 0;

    beforeEach(() => {
      clock = 0;
      batcher = new PointerBatcher(
        (batch) => sent.push(batch),
        () => clock,
      );
    });

    it("lets a waiting pointer move go before marking a stop", () => {
      batcher.push(at(0), "up");
      // a 60ms frame: the stop timer was due at 40, and runs just before
      // the pointer move that waited behind the same frame
      clock = 60;
      advance(POINTER_STOP_DELAY);
      batcher.push(at(10), "up");

      expect(sent.flatMap((batch) => batch.samples)).toEqual([
        { t: 0, x: 0, y: 0 },
        { t: 60, x: 10, y: 0 },
      ]);

      // no move follows this time: the pointer did stop
      clock = 100;
      advance(POINTER_STOP_DELAY);
      expect(sent.flatMap((batch) => batch.samples)).toEqual([
        { t: 0, x: 0, y: 0 },
        { t: 60, x: 10, y: 0 },
        { t: 100, x: 10, y: 0 },
      ]);
    });

    it("still marks the stop when no move was waiting", () => {
      batcher.push(at(0), "up");
      clock = 60;
      advance(POINTER_STOP_DELAY);
      expect(sent).toHaveLength(1);

      // even if the thread stays busy
      clock = 200;
      advance(POINTER_STOP_DELAY);
      expect(sent.flatMap((batch) => batch.samples)).toEqual([
        { t: 0, x: 0, y: 0 },
        { t: 200, x: 0, y: 0 },
      ]);
    });
  });

  it("sends pending samples and the stop at once on stop()", () => {
    batcher.push(at(0), "up");
    advance(16);
    batcher.push(at(4), "up");
    advance(16);
    batcher.push(at(8), "up");
    batcher.stop();

    expect(sent).toHaveLength(2);
    expect(sent[1].samples).toEqual([
      { t: 1016, x: 4, y: 0 },
      { t: 1032, x: 8, y: 0 },
      { t: 1033, x: 8, y: 0 },
    ]);

    // nothing left for the timers to send
    advance(1000);
    expect(sent).toHaveLength(2);

    // already stopped: no second stop marker
    batcher.stop();
    expect(sent).toHaveLength(2);
  });

  it("drops pending samples on reset", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(10), "up");
    batcher.reset();
    advance(COLLAB_UPDATE_INTERVAL);

    expect(sent).toHaveLength(1);
  });
});
