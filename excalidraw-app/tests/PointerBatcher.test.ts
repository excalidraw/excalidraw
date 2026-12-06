import {
  POINTER_FLUSH_INTERVAL,
  POINTER_STOP_DELAY,
  PointerBatcher,
  type PointerBatch,
} from "../collab/PointerBatcher";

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
    expect(sent[0].samples).toEqual([[1000, 10, 0]]);
  });

  it("batches a moving pointer and always sends its last position", () => {
    batcher.push(at(0), "up");

    // 60 Hz pointer moves for 500ms
    for (let i = 1; i <= 30; i++) {
      advance(1000 / 60);
      batcher.push(at(i * 10), "up");
    }
    advance(POINTER_FLUSH_INTERVAL);

    // ~12 messages in 550ms instead of ~33 at 60 Hz
    expect(sent.length).toBeLessThanOrEqual(12);
    const samples = sent.flatMap((batch) => batch.samples);
    // every move is kept, plus the stop
    expect(samples).toHaveLength(32);
    expect(samples[samples.length - 2].slice(1)).toEqual([300, 0]);
    expect(samples[samples.length - 1].slice(1)).toEqual([300, 0]);
    expect(sent[sent.length - 1].pointer).toMatchObject({ x: 300, y: 0 });
    // strictly increasing timestamps
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i][0]).toBeGreaterThan(samples[i - 1][0]);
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
    advance(POINTER_FLUSH_INTERVAL);

    expect(sent.flatMap((batch) => batch.samples)).toEqual([
      [1000, 0, 0],
      [1020, 1, 0],
      // 1024 was too close to 1020, so it moved to 1028
      [1028, 3, 0],
      // stopped
      [1028 + POINTER_STOP_DELAY, 3, 0],
    ]);
  });

  it("samples 144Hz pointer moves every other event", () => {
    batcher.push(at(0), "up");
    for (let i = 1; i <= 20; i++) {
      advance(7);
      batcher.push(at(i * 7), "up");
    }
    advance(POINTER_FLUSH_INTERVAL);

    const samples = sent.flatMap((batch) => batch.samples).slice(0, -1);
    // 1px per ms, so x always matches its timestamp
    for (const [t, x] of samples) {
      expect(x).toBe(t - 1000);
    }
    // about half of the 21 moves (a batch may end on a closer one)
    expect(samples.length).toBeLessThanOrEqual(14);
    expect(samples[samples.length - 1]).toEqual([1140, 140, 0]);
  });

  it("sends button changes right away, in their own batch", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(5), "up");
    advance(20);
    batcher.push(at(5), "down");

    expect(sent.map((batch) => batch.button)).toEqual(["up", "up", "down"]);
    expect(sent[2].samples).toEqual([[1040, 5, 0]]);
  });

  it("sends tool changes right away", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(0, 0, "laser"), "up");

    expect(sent).toHaveLength(2);
    expect(sent[1].pointer.tool).toBe("laser");
  });

  it("marks a stop once, by repeating the last position", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(7), "up");
    advance(POINTER_STOP_DELAY);

    expect(sent.flatMap((batch) => batch.samples)).toEqual([
      [1000, 0, 0],
      [1020, 7, 0],
      [1020 + POINTER_STOP_DELAY, 7, 0],
    ]);
    const count = sent.length;

    // a resting pointer sends nothing more, even for repeated moves
    advance(500);
    batcher.push(at(7), "up");
    advance(500);
    expect(sent).toHaveLength(count);
  });

  it("sends pending samples and the stop at once on stop()", () => {
    batcher.push(at(0), "up");
    advance(20);
    batcher.push(at(4), "up");
    advance(20);
    batcher.push(at(8), "up");
    batcher.stop();

    expect(sent).toHaveLength(2);
    expect(sent[1].samples).toEqual([
      [1020, 4, 0],
      [1040, 8, 0],
      [1041, 8, 0],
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
    advance(POINTER_FLUSH_INTERVAL);

    expect(sent).toHaveLength(1);
  });
});
