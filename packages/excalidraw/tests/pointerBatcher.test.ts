import {
  COLLAB_UPDATE_INTERVAL,
  POINTER_STOP_DELAY,
  PointerBatcher,
  throttleCollabUpdate,
  type PointerBatch,
} from "../pointerBatcher";

/**
 * Time between frames on a 60 Hz screen, which is never quite even: two of
 * them add up to a little under or over the update interval.
 */
const FRAME_GAPS = [16, 16, 17, 18];

const at = (x: number, y = 0, tool: "pointer" | "laser" = "pointer") => ({
  x,
  y,
  tool,
});

describe("PointerBatcher", () => {
  let sent: PointerBatch[] = [];
  /** when each batch was sent, on the batcher's clock */
  let sentAt: number[] = [];
  /** whether each batch may be dropped on the way */
  let volatile: boolean[] = [];
  let batcher: PointerBatcher;

  // fake timers also drive the batcher's clock, so timer callbacks see the
  // time they fire at
  const advance = (ms: number) => vi.advanceTimersByTime(ms);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    sent = [];
    sentAt = [];
    volatile = [];
    batcher = new PointerBatcher(
      (batch, delivery) => {
        sent.push(batch);
        sentAt.push(1000 + performance.now());
        volatile.push(delivery.volatile);
      },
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

  it("ends a batch on the pointer move that comes around the interval", () => {
    batcher.push(at(0), "up");
    for (let i = 1; i <= 30; i++) {
      advance(FRAME_GAPS[(i - 1) % FRAME_GAPS.length]);
      batcher.push(at(i * 10), "up");
    }

    // two moves a batch, which leaves with the second one: no move waits
    // for the batch after
    expect(sent).toHaveLength(16);
    for (let i = 1; i < sent.length; i++) {
      const { samples } = sent[i];
      expect(samples).toHaveLength(2);
      expect(samples[1].t).toBe(Math.round(sentAt[i]));
    }
  });

  it("sends a batch no move came to end, a little past the interval", () => {
    batcher.push(at(0), "up");
    advance(16);
    batcher.push(at(5), "up");
    expect(sent).toHaveLength(1);

    advance(COLLAB_UPDATE_INTERVAL - 16);
    expect(sent).toHaveLength(1);
    advance(POINTER_STOP_DELAY - (COLLAB_UPDATE_INTERVAL - 16) - 1);
    // sent before the pointer counts as stopped
    expect(sent).toHaveLength(2);
    expect(sent[1].samples).toEqual([{ t: 1016, x: 5, y: 0 }]);
  });

  it("sends what's pending at once on flush()", () => {
    batcher.push(at(0), "up");
    advance(16);
    batcher.push(at(5), "up");
    expect(sent).toHaveLength(1);

    // e.g. a scene update made by this pointer is being sent
    batcher.flush();
    expect(sent).toHaveLength(2);
    expect(sent[1].samples).toEqual([{ t: 1016, x: 5, y: 0 }]);

    // nothing pending: nothing to send
    batcher.flush();
    expect(sent).toHaveLength(2);
  });

  it("leaves with the host's updates while they keep coming", () => {
    // a drag: the scene change a pointer move makes is ready a little after
    // the move, and is sent every other frame
    const flushedAt: number[] = [];
    batcher.push(at(0), "down");
    advance(3);
    batcher.flush();
    for (let i = 1; i <= 30; i++) {
      advance(1000 / 60 - 3);
      batcher.push(at(i * 10), "down");
      advance(3);
      if (i % 2 === 0) {
        const count = sent.length;
        batcher.flush();
        // the batch waited for it, with both moves
        expect(sent).toHaveLength(count + 1);
        expect(sent[count].samples).toHaveLength(2);
        expect(sent[count].pointer.x).toBe(i * 10);
        flushedAt.push(sent.length);
      }
    }
    // nothing was sent in between
    expect(flushedAt).toEqual(flushedAt.map((_, i) => i + 2));

    // the host stops (the drag ended, the pointer moves on): the batch
    // doesn't wait for long, and soon batches end on a move again
    const count = sent.length;
    const stoppedAt = sentAt[count - 1];
    for (let i = 31; i <= 42; i++) {
      advance(1000 / 60);
      batcher.push(at(i * 10), "down");
    }
    expect(sentAt[count] - stoppedAt).toBeGreaterThan(COLLAB_UPDATE_INTERVAL);
    expect(sentAt[count] - stoppedAt).toBeLessThan(COLLAB_UPDATE_INTERVAL + 10);
    for (const i of [sent.length - 2, sent.length - 1]) {
      const { samples } = sent[i];
      expect(i).toBeGreaterThan(count);
      expect(samples[samples.length - 1].t).toBe(Math.round(sentAt[i]));
    }
    for (let i = count + 1; i < sent.length; i++) {
      expect(sentAt[i] - sentAt[i - 1]).toBeLessThan(
        COLLAB_UPDATE_INTERVAL + 10,
      );
    }
  });

  it("keeps a pointer and the scene change it makes together", () => {
    const log: string[] = [];
    batcher = new PointerBatcher(
      (batch) => log.push(`pointer ${batch.pointer.x}`),
      () => 1000 + performance.now(),
    );
    const sendScene = throttleCollabUpdate((x: number) => {
      batcher.flush();
      log.push(`scene ${x}`);
    });

    batcher.push(at(0), "down");
    for (let i = 1; i <= 20; i++) {
      advance(1000 / 60 - 3);
      batcher.push(at(i * 10), "down");
      // what the pointer drags follows it a little later
      advance(3);
      sendScene(i * 10);
    }
    advance(30);

    const scenes = log.filter((entry) => entry.startsWith("scene"));
    // every other frame, and the last one
    expect(scenes).toHaveLength(11);
    expect(scenes[scenes.length - 1]).toBe("scene 200");
    // each right after the pointer that made it, and no pointer in between
    expect(log).toEqual([
      "pointer 0",
      ...scenes.flatMap((scene) => [scene.replace("scene", "pointer"), scene]),
    ]);
  });

  it("sends the first move after the host's update without waiting", () => {
    batcher.push(at(0), "up");
    advance(500);
    // e.g. a scene change made with the keyboard
    batcher.flush();
    const count = sent.length;

    advance(5);
    batcher.push(at(10), "up");
    advance(1);
    expect(sent).toHaveLength(count + 1);
    expect(sent[count].pointer.x).toBe(10);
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
    batcher.stop();

    expect(sent).toHaveLength(2);
    expect(sent[1].samples).toEqual([
      { t: 1016, x: 4, y: 0 },
      { t: 1017, x: 4, y: 0 },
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

  it("doesn't wait for the host's updates after a reset", () => {
    batcher.push(at(0), "down");
    batcher.flush();
    batcher.reset();

    // another room, where nothing is dragged
    batcher.push(at(0), "up");
    advance(16);
    batcher.push(at(10), "up");
    advance(16);
    batcher.push(at(20), "up");
    expect(sent).toHaveLength(3);
    expect(sent[2].pointer.x).toBe(20);
  });

  describe("tells how a batch may travel", () => {
    it("a moving pointer's may be dropped on the way", () => {
      batcher.push(at(0), "up");
      for (let i = 1; i <= 8; i++) {
        advance(FRAME_GAPS[(i - 1) % FRAME_GAPS.length]);
        batcher.push(at(i * 10), "up");
      }

      expect(sent.length).toBeGreaterThan(3);
      // the first one says the pointer is there, and what it holds
      expect(volatile).toEqual([false, ...sent.slice(1).map(() => true)]);
    });

    it("a button or tool change has to arrive, the movement before it doesn't", () => {
      batcher.push(at(0), "up");
      advance(20);
      batcher.push(at(5), "up");
      advance(20);
      batcher.push(at(9), "down");
      advance(20);
      batcher.push(at(12), "down");
      advance(1);
      batcher.push(at(12, 0, "laser"), "down");

      expect(sent.map(({ pointer, button }) => [pointer.x, button])).toEqual([
        [0, "up"],
        [5, "up"],
        [9, "down"],
        [12, "down"],
        [12, "down"],
      ]);
      expect(sent[4].pointer.tool).toBe("laser");
      expect(volatile).toEqual([false, true, false, true, false]);
    });

    it.each([
      ["box", { selectionBoxOrigin: { x: 0, y: 0 } }],
      ["lasso", { lassoOrigin: { x: 0, y: 0 } }],
    ])(
      "a %s selection starting or ending has to arrive, at once",
      (_, selecting) => {
        const selection = (x: number) => ({ ...at(x), ...selecting });
        batcher.push(at(0), "down");
        advance(20);
        batcher.push(at(5), "down");
        advance(1);
        batcher.push(selection(9), "down");
        advance(20);
        batcher.push(selection(12), "down");
        advance(1);
        batcher.push(at(12), "up");

        expect(
          sent.map(({ pointer }) => [
            pointer.x,
            !!(pointer.selectionBoxOrigin || pointer.lassoOrigin),
          ]),
        ).toEqual([
          [0, false],
          [5, false],
          [9, true],
          [12, true],
          [12, false],
        ]);
        expect(volatile).toEqual([false, true, false, true, false]);
      },
    );

    it("a selection starting over elsewhere has to arrive, also where the pointer stays", () => {
      batcher.push({ ...at(5), lassoOrigin: { x: 0, y: 0 } }, "down");
      advance(20);
      batcher.push({ ...at(5), lassoOrigin: { x: 5, y: 5 } }, "down");

      expect(sent.map(({ pointer }) => pointer.lassoOrigin)).toEqual([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ]);
      expect(volatile).toEqual([false, false]);
    });

    it("the pointer coming to rest has to arrive", () => {
      batcher.push(at(0), "up");
      advance(20);
      batcher.push(at(7), "up");
      advance(POINTER_STOP_DELAY);

      // the move, then the stop
      expect(sent.slice(1).map(({ samples }) => samples.length)).toEqual([
        1, 1,
      ]);
      expect(volatile).toEqual([false, true, false]);
    });

    it("what the host flushes has to arrive: it goes with a scene update", () => {
      batcher.push(at(0), "up");
      advance(30);
      batcher.push(at(5), "up");
      advance(16);
      batcher.push(at(9), "up");
      batcher.flush();

      expect(sent.map(({ pointer }) => pointer.x)).toEqual([0, 5, 9]);
      expect(volatile).toEqual([false, true, false]);
      // and only that is marked as going with one
      expect(sent.map(({ withScene }) => withScene)).toEqual([
        false,
        false,
        true,
      ]);
    });

    it("what stop() sends has to arrive", () => {
      batcher.push(at(0), "up");
      advance(30);
      batcher.push(at(5), "up");
      advance(16);
      batcher.push(at(9), "up");
      batcher.stop();

      expect(sent.map(({ pointer }) => pointer.x)).toEqual([0, 5, 9]);
      expect(volatile).toEqual([false, true, false]);
    });
  });
});

describe("throttleCollabUpdate", () => {
  const advance = (ms: number) => vi.advanceTimersByTime(ms);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the first call at once, then the newest one an interval later", () => {
    const sent: number[] = [];
    const send = throttleCollabUpdate((value: number) => sent.push(value));

    send(1);
    expect(sent).toEqual([1]);

    advance(10);
    send(2);
    advance(10);
    send(3);
    advance(COLLAB_UPDATE_INTERVAL - 20);
    expect(sent).toEqual([1]);
    // no call came to send it: it waits a little longer for one
    advance(10);
    expect(sent).toEqual([1, 3]);

    // nothing waiting, nothing sent
    advance(200);
    expect(sent).toEqual([1, 3]);
  });

  it("sends a change made around the interval as it's made", () => {
    const sent: { value: number; at: number }[] = [];
    const send = throttleCollabUpdate((value: number) =>
      sent.push({ value, at: performance.now() }),
    );

    // one change a frame
    const madeAt: number[] = [];
    for (let i = 0; i <= 30; i++) {
      madeAt.push(performance.now());
      send(i);
      advance(FRAME_GAPS[i % FRAME_GAPS.length]);
    }

    // every other one, none of them waiting for a timer
    expect(sent.map(({ value }) => value)).toEqual(
      Array.from({ length: 16 }, (_, i) => i * 2),
    );
    for (const { value, at } of sent) {
      expect(at).toBe(madeAt[value]);
    }
  });

  it("sends what's waiting on flush(), and drops it on cancel()", () => {
    const sent: number[] = [];
    const send = throttleCollabUpdate((value: number) => sent.push(value));

    send(1);
    send(2);
    send.flush();
    expect(sent).toEqual([1, 2]);
    send.flush();
    expect(sent).toEqual([1, 2]);

    // right after one was sent: the next waits
    send(3);
    expect(sent).toEqual([1, 2]);
    send.cancel();
    send.flush();
    advance(200);
    expect(sent).toEqual([1, 2]);

    send(4);
    expect(sent).toEqual([1, 2, 4]);
  });
});
