import {
  COLLAB_UPDATE_INTERVAL,
  PointerBatcher,
  throttleCollabUpdate,
  type PointerBatch,
} from "../pointerBatcher";
import {
  RemoteCursors,
  RemoteCursorTimeline,
  type CollaboratorPointerSample,
  type RemotePointerPlaybackPoint,
} from "../remoteCursors";
import { glideDuration } from "../remoteAnimation";
import { Glide } from "../remoteTransforms";

import type { Collaborator, SocketId } from "../types";

const pointerAt = (x: number, y: number) => ({
  x,
  y,
  tool: "pointer" as const,
});

/**
 * Simulates a sender moving its pointer along `path(t)` from `start` to
 * `end` (sender clock), sampled every `sampleEvery` ms and flushed every
 * `flushEvery` ms, with per-update network latency from `latency()`. Like
 * the real sender, it marks the stop by repeating the last position
 * (unless `markStop` is off).
 * Returns the updates with their local arrival times, in arrival order.
 */
const simulateSender = ({
  path,
  start,
  end,
  sampleEvery = 16,
  flushEvery = 50,
  latency = () => 50,
  clockOffset = 100_000,
  markStop = true,
}: {
  path: (t: number) => { x: number; y: number };
  start: number;
  end: number;
  sampleEvery?: number;
  flushEvery?: number;
  latency?: (i: number) => number;
  clockOffset?: number;
  markStop?: boolean;
}) => {
  const updates: {
    arrival: number;
    samples: CollaboratorPointerSample[];
  }[] = [];
  let batch: CollaboratorPointerSample[] = [];
  let lastFlush = -Infinity;

  for (let t = start; t <= end; t += sampleEvery) {
    batch.push({ t: t + clockOffset, ...path(t) });
    // flush on the sample closest to the interval, like the real batcher
    if (
      t - lastFlush >= flushEvery - sampleEvery / 2 ||
      t + sampleEvery > end
    ) {
      updates.push({ arrival: t + latency(updates.length), samples: batch });
      batch = [];
      lastFlush = t;
    }
  }

  if (markStop) {
    const last = updates[updates.length - 1].samples.at(-1)!;
    const t = last.t - clockOffset + 40;
    updates.push({
      arrival: t + latency(updates.length),
      samples: [{ ...last, t: t + clockOffset }],
    });
  }

  return updates.sort((a, b) => a.arrival - b.arrival);
};

/** Feeds updates into a timeline while rendering frames at 60 fps. */
const play = (
  timeline: RemoteCursorTimeline,
  updates: ReturnType<typeof simulateSender>,
  until: number,
  onPlayback?: (points: RemotePointerPlaybackPoint[]) => void,
) => {
  const frames: { time: number; x: number; y: number; moving: boolean }[] = [];
  let next = 0;
  for (let now = updates[0].arrival; now <= until; now += 1000 / 60) {
    while (next < updates.length && updates[next].arrival <= now) {
      const { samples } = updates[next++];
      const last = samples[samples.length - 1];
      timeline.push(
        { pointer: pointerAt(last.x, last.y), button: "up", samples },
        now,
      );
    }
    const { cursor, moving } = timeline.frame(now, onPlayback);
    if (cursor) {
      frames.push({ time: now, x: cursor.x, y: cursor.y, moving });
    }
  }
  return frames;
};

describe("RemoteCursorTimeline", () => {
  it("comes to rest exactly on the last recorded position", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = simulateSender({
      path: (t) => ({ x: t * 0.731, y: Math.sin(t / 100) * 50 }),
      start: 0,
      end: 1000,
      latency: (i) => 40 + ((i * 37) % 30),
    });

    const frames = play(timeline, updates, 2000);
    const last = frames[frames.length - 1];
    const lastSample = updates
      .flatMap((update) => update.samples)
      .reduce((a, b) => (b.t > a.t ? b : a));

    expect(last.x).toBe(lastSample.x);
    expect(last.y).toBe(lastSample.y);
    expect(last.moving).toBe(false);
  });

  it.each([
    // latency creeping up by 3ms per update, then dropping back
    ["drifting", (i: number) => 40 + ((i * 3) % 50)],
    // latency jumping around within 40-90ms
    ["random", (i: number) => 40 + ((i * 7919 + 13) % 997) / 20],
  ])(
    "moves smoothly despite batching and %s delivery latency",
    (_, latency) => {
      const timeline = new RemoteCursorTimeline("samples");
      const speed = 0.5; // px per ms
      const updates = simulateSender({
        path: (t) => ({ x: t * speed, y: 0 }),
        start: 0,
        end: 3000,
        latency,
      });

      // after the first second the cadence is known
      const frames = play(timeline, updates, 4000).filter(
        (frame) => frame.x > 500 && frame.x < 1400,
      );
      expect(frames.length).toBeGreaterThan(100);

      const frameDistance = (1000 / 60) * speed;
      for (let i = 1; i < frames.length; i++) {
        const step = frames[i].x - frames[i - 1].x;
        // never stalls or jumps backward, never leaps ahead
        expect(step).toBeGreaterThan(frameDistance * 0.4);
        expect(step).toBeLessThan(frameDistance * 1.6);
      }
    },
  );

  it.each([COLLAB_UPDATE_INTERVAL, 50])(
    "keeps the delay it adds close to the update interval (%sms)",
    (flushEvery) => {
      const timeline = new RemoteCursorTimeline("samples");
      play(
        timeline,
        simulateSender({
          path: (t) => ({ x: t, y: 0 }),
          start: 0,
          end: 3000,
          flushEvery,
          latency: (i) => 40 + ((i * 7919 + 13) % 997) / 50, // 40-60ms
        }),
        3000,
      );
      // the flush interval + up to 20ms jitter + headroom
      expect(timeline.playbackDelay).toBeGreaterThanOrEqual(flushEvery + 10);
      expect(timeline.playbackDelay).toBeLessThan(flushEvery + 45);
    },
  );

  describe("with updates arriving 10ms after a frame", () => {
    const FRAME = 1000 / 60;
    const LATENCY = 3 * FRAME + 10;

    /**
     * Two moves an update, sent with the second one. Frames are drawn at
     * 60 fps while `isDrawing(now)`.
     */
    const run = (isDrawing: (now: number) => boolean, duration: number) => {
      const timeline = new RemoteCursorTimeline("samples");
      for (let frame = 0; frame * FRAME < duration; frame++) {
        const now = frame * FRAME;
        if (isDrawing(now)) {
          timeline.frame(now);
        }
        const sentAt = now + 10 - LATENCY;
        if (sentAt >= FRAME && frame % 2 === 1) {
          timeline.push(
            {
              pointer: { x: sentAt, y: 0, tool: "pointer" },
              button: "up",
              samples: [
                { t: sentAt - FRAME, x: sentAt - FRAME, y: 0 },
                { t: sentAt, x: sentAt, y: 0 },
              ],
            },
            now + 10,
          );
        }
      }
      return timeline;
    };

    it("adds no more delay than the frames it draws need", () => {
      const drawn = run(() => true, 2000);
      const notDrawn = run(() => false, 2000);
      // an update is first drawn a frame after the last one that needed the
      // update before it: the 10ms in between need no covering
      expect(notDrawn.playbackDelay - drawn.playbackDelay).toBeCloseTo(10, 1);
      expect(drawn.playbackDelay).toBeGreaterThan(2 * FRAME - 10);
    });

    it("goes by when updates arrive once frames stop being drawn", () => {
      // e.g. the tab got hidden
      const stopped = run((now) => now < 1000, 4000);
      const notDrawn = run(() => false, 4000);
      expect(stopped.playbackDelay).toBeCloseTo(notDrawn.playbackDelay, 1);
    });
  });

  it("moves smoothly at the pace scene changes are sent at", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const speed = 0.5; // px per ms
    const updates = simulateSender({
      path: (t) => ({ x: t * speed, y: 0 }),
      start: 0,
      end: 3000,
      flushEvery: COLLAB_UPDATE_INTERVAL,
      latency: (i) => 40 + ((i * 7919 + 13) % 997) / 20, // 40-90ms
    });
    const frames = play(timeline, updates, 4000).filter(
      (frame) => frame.x > 500 && frame.x < 1400,
    );
    expect(frames.length).toBeGreaterThan(100);

    const frameDistance = (1000 / 60) * speed;
    for (let i = 1; i < frames.length; i++) {
      const step = frames[i].x - frames[i - 1].x;
      expect(step).toBeGreaterThan(frameDistance * 0.4);
      expect(step).toBeLessThan(frameDistance * 1.6);
    }
  });

  it("stops without overshooting where the sender marks the stop", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = simulateSender({
      path: (t) => ({ x: t, y: 0 }),
      start: 0,
      end: 992,
      latency: (i) => 40 + ((i * 7919 + 13) % 997) / 25,
    });

    const frames = play(timeline, updates, 2500);
    expect(Math.max(...frames.map((f) => f.x))).toBeLessThan(992.5);
    expect(frames[frames.length - 1]).toMatchObject({ x: 992, moving: false });
  });

  it("stops a fast flick dead, without overshooting or bouncing back", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // 8px/ms, then the pointer stops abruptly
    const updates = simulateSender({
      path: (t) => ({ x: t * 8, y: 0 }),
      start: 0,
      end: 304,
      latency: (i) => 40 + ((i * 7919 + 13) % 997) / 25,
    });

    const xs = play(timeline, updates, 1500).map((f) => f.x);
    expect(Math.max(...xs)).toBe(304 * 8);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]).toBeGreaterThanOrEqual(xs[i - 1]);
    }
  });

  it("brings a slowing pointer to rest even without a stop marker", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // a natural 800px reach in 400ms: speeds up, then brakes
    const reach = (t: number) => {
      const u = Math.min(t / 400, 1);
      return { x: 800 * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5), y: 0 };
    };
    const updates = simulateSender({
      path: reach,
      start: 0,
      end: 400,
      latency: (i) => 40 + ((i * 7919 + 13) % 997) / 25,
      markStop: false,
    });

    const xs = play(timeline, updates, 1500).map((f) => f.x);
    // predicted the stop instead of carrying on past it
    expect(Math.max(...xs)).toBeLessThan(800.5);
    expect(xs[xs.length - 1]).toBe(800);
  });

  it("caps how far a guess can run ahead, in screen pixels", () => {
    // no stop marker, so the cursor runs on a little before settling
    const overshoot = (zoom: number) => {
      const timeline = new RemoteCursorTimeline("samples");
      const updates = simulateSender({
        path: (t) => ({ x: t * 8, y: 0 }),
        start: 0,
        end: 304,
        markStop: false,
      });
      let next = 0;
      let max = 0;
      for (let now = updates[0].arrival; now <= 1500; now += 1000 / 60) {
        while (next < updates.length && updates[next].arrival <= now) {
          const { samples } = updates[next++];
          const last = samples[samples.length - 1];
          timeline.push(
            { pointer: pointerAt(last.x, last.y), button: "up", samples },
            now,
          );
        }
        max = Math.max(max, timeline.frame(now, undefined, zoom).cursor!.x);
      }
      return (max - 304 * 8) * zoom;
    };

    expect(overshoot(1)).toBeLessThanOrEqual(10.01);
    expect(overshoot(4)).toBeLessThanOrEqual(10.01);
  });

  it("follows fast curves closely", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // ~1.9px/ms around a 300px circle
    const circle = (t: number) => ({
      x: Math.cos(t / 160) * 300,
      y: Math.sin(t / 160) * 300,
    });
    const updates = simulateSender({
      path: circle,
      start: 0,
      end: 2000,
      latency: (i) => 40 + ((i * 7919 + 13) % 997) / 25,
    });

    for (const frame of play(timeline, updates, 2000)) {
      if (frame.time > 300) {
        expect(Math.abs(Math.hypot(frame.x, frame.y) - 300)).toBeLessThan(1);
      }
    }
  });

  it("still ends exactly on the last position when no stop is marked", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = simulateSender({
      path: (t) => ({ x: t, y: 0 }),
      start: 0,
      end: 992,
      markStop: false,
    });

    const frames = play(timeline, updates, 2500);
    expect(frames[frames.length - 1]).toMatchObject({ x: 992, moving: false });
  });

  it("follows a sharp turn without jumping", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // right at 0.5px/ms, then straight down from t=1000
    const updates = simulateSender({
      path: (t) =>
        t < 1000 ? { x: t * 0.5, y: 0 } : { x: 500, y: (t - 1000) * 0.5 },
      start: 0,
      end: 2000,
      latency: (i) => 40 + ((i * 7919 + 13) % 997) / 25,
    });

    const frames = play(timeline, updates, 3000);
    const frameDistance = (1000 / 60) * 0.5;
    for (let i = 1; i < frames.length; i++) {
      const step = Math.hypot(
        frames[i].x - frames[i - 1].x,
        frames[i].y - frames[i - 1].y,
      );
      expect(step).toBeLessThan(frameDistance * 1.6);
    }
    // a prediction past the corner stays small
    expect(Math.max(...frames.map((f) => f.x))).toBeLessThan(500 + 20);
    expect(frames[frames.length - 1]).toMatchObject({ x: 500, y: 500 });
  });

  it("stays put while the remote pointer rests, then follows it", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = [
      ...simulateSender({
        path: (t) => ({ x: t, y: 0 }),
        start: 0,
        end: 192,
      }),
      // rest for 1s at x=192, then move again
      ...simulateSender({
        path: (t) => ({ x: 192 + (t - 1200), y: 0 }),
        start: 1200,
        end: 1392,
      }),
    ];

    const frames = play(timeline, updates, 2500);

    // a stop is marked 40ms after the last move, so by 600 the cursor rests
    const resting = frames.filter((f) => f.time > 600 && f.time < 1200);
    expect(resting.length).toBeGreaterThan(0);
    for (const frame of resting) {
      expect(frame.x).toBe(192);
      expect(frame.moving).toBe(false);
    }

    expect(frames[frames.length - 1].x).toBe(384);
    // resumes from rest without skipping the start of the movement
    const resumed = frames.filter((f) => f.x > 192 && f.x < 384);
    expect(resumed.length).toBeGreaterThan(8);
  });

  it("interpolates updates that carry no samples", () => {
    const timeline = new RemoteCursorTimeline("legacy");
    const xs: number[] = [];

    for (let i = 0; i <= 10; i++) {
      timeline.push({ pointer: pointerAt(i * 33, 0), button: "up" }, i * 33);
      for (let f = 0; f < 4; f++) {
        const { cursor } = timeline.frame(i * 33 + f * 8.25);
        xs.push(cursor!.x);
      }
    }

    // positions between the received ones show up
    expect(xs.some((x) => x % 33 !== 0)).toBe(true);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]).toBeGreaterThanOrEqual(xs[i - 1]);
    }

    const { cursor } = timeline.frame(10 * 33 + 1000);
    expect(cursor!.x).toBe(330);
  });

  it("hands every recorded point to playback once, in order", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = simulateSender({
      path: (t) => ({ x: t, y: t }),
      start: 0,
      end: 500,
      latency: (i) => 40 + ((i * 53) % 50),
    });

    const played: RemotePointerPlaybackPoint[] = [];
    play(timeline, updates, 1500, (points) => played.push(...points));

    const recorded = updates
      .flatMap((update) => update.samples)
      .sort((a, b) => a.t - b.t);
    expect(played.map((p) => p.x)).toEqual(recorded.map((s) => s.x));
  });

  it("ignores samples older than ones it already has", () => {
    const timeline = new RemoteCursorTimeline("samples");
    timeline.push(
      {
        pointer: pointerAt(20, 0),
        button: "up",
        samples: [
          { t: 100, x: 10, y: 0 },
          { t: 116, x: 20, y: 0 },
        ],
      },
      0,
    );
    // arrives late, out of order
    timeline.push(
      {
        pointer: pointerAt(5, 0),
        button: "up",
        samples: [{ t: 90, x: 5, y: 0 }],
      },
      1,
    );

    const { cursor } = timeline.frame(10_000);
    expect(cursor!.x).toBe(20);
  });

  it("doesn't pile up samples while nothing renders", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // ten minutes of movement with no frames (e.g. a background tab)
    for (let t = 0; t < 600_000; t += 16) {
      timeline.push(
        {
          pointer: pointerAt(t, 0),
          button: "up",
          samples: [{ t, x: t, y: 0 }],
        },
        t,
      );
    }
    expect((timeline as any).samples.length).toBeLessThan(100);

    const { cursor } = timeline.frame(600_000 + 10_000);
    expect(cursor!.x).toBe(599_984);
  });

  it("follows a sender whose clock restarted", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // an hour into the sender's session
    for (let i = 0; i <= 10; i++) {
      const t = 3_600_000 + i * 50;
      timeline.push(
        {
          pointer: pointerAt(i * 10, 0),
          button: "up",
          samples: [{ t, x: i * 10, y: 0 }],
        },
        i * 50 + 40,
      );
      timeline.frame(i * 50 + 40);
    }
    expect(timeline.frame(2000).cursor!.x).toBe(100);

    // the sender reloads and keeps its id: its clock starts over
    for (let i = 0; i <= 10; i++) {
      const t = 200 + i * 50;
      timeline.push(
        {
          pointer: pointerAt(500 + i * 10, 0),
          button: "up",
          samples: [{ t, x: 500 + i * 10, y: 0 }],
        },
        5000 + i * 50 + 40,
      );
      timeline.frame(5000 + i * 50 + 40);
    }
    expect(timeline.frame(8000)).toMatchObject({
      cursor: { x: 600 },
      moving: false,
    });
  });

  it("keeps up with a sender whose clock runs slower", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // 200ppm slower: 720ms behind after an hour
    const senderTime = (local: number) => 100_000 + local * (1 - 200e-6);

    // a second of movement every minute, for an hour
    for (let minute = 0; minute < 60; minute++) {
      for (let i = 0; i <= 20; i++) {
        const sent = minute * 60_000 + i * 50;
        const t = senderTime(sent);
        const x = minute * 1000 + i * 50;
        timeline.push(
          {
            pointer: pointerAt(x, 0),
            button: "up",
            samples: [
              { t: t - 32, x: x - 32, y: 0 },
              { t: t - 16, x: x - 16, y: 0 },
              { t, x, y: 0 },
            ],
          },
          sent + 50,
        );
        for (let f = 0; f < 3; f++) {
          timeline.frame(sent + 50 + f * 16);
        }
      }
    }

    // still playing as close behind the sender as in the first minute
    expect(timeline.playbackDelay).toBeLessThan(95);
    expect(timeline.frame(60 * 60_000).cursor!.x).toBe(60_000);
  });

  it("recovers quickly after updates were held up", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const push = (sent: number, arrival: number) =>
      timeline.push(
        {
          pointer: pointerAt(sent, 0),
          button: "up",
          samples: [{ t: 100_000 + sent, x: sent, y: 0 }],
        },
        arrival,
      );

    for (let sent = 0; sent < 1000; sent += 50) {
      push(sent, sent + 50);
      timeline.frame(sent + 50);
    }
    // the network stalls for 1.5s, then delivers everything at once
    for (let sent = 1000; sent < 2500; sent += 50) {
      push(sent, 2550);
    }
    timeline.frame(2550);
    // back to normal for two seconds
    for (let sent = 2500; sent < 4500; sent += 50) {
      push(sent, sent + 50);
      timeline.frame(sent + 50);
    }

    expect(timeline.playbackDelay).toBeLessThan(300);
  });

  it("hands a lasso to playback with the points it was drawn through", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const lasso = (x: number, t: number) => ({
      pointer: { ...pointerAt(x, 0), lassoOrigin: { x: 0, y: 0 } },
      button: "down" as const,
      samples: [{ t, x, y: 0 }],
    });
    timeline.push(lasso(0, 100_000), 1000);
    timeline.push(lasso(10, 100_016), 1016);
    timeline.push(
      {
        pointer: pointerAt(20, 0),
        button: "up",
        samples: [{ t: 100_032, x: 20, y: 0 }],
      },
      1032,
    );

    const played: RemotePointerPlaybackPoint[] = [];
    timeline.frame(2000, (points) => played.push(...points));

    expect(played.map(({ x, lassoOrigin }) => [x, lassoOrigin])).toEqual([
      [0, { x: 0, y: 0 }],
      [10, { x: 0, y: 0 }],
      [20, undefined],
    ]);
  });

  it("plays a box selection back with the cursor that drags it", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const origin = { x: 0, y: 0 };
    const updates = [
      // resting, then dragging a box selection, then letting go
      {
        arrival: 1000,
        update: {
          pointer: pointerAt(0, 0),
          button: "up" as const,
          samples: [{ t: 100_000, x: 0, y: 0 }],
        },
      },
      {
        arrival: 1250,
        update: {
          pointer: { ...pointerAt(20, 0), selectionBoxOrigin: origin },
          button: "down" as const,
          samples: [
            { t: 100_200, x: 10, y: 0 },
            { t: 100_216, x: 20, y: 0 },
          ],
        },
      },
      {
        arrival: 1450,
        update: {
          pointer: pointerAt(20, 0),
          button: "up" as const,
          samples: [{ t: 100_400, x: 20, y: 0 }],
        },
      },
    ];

    const frames: { x: number; button: string; origin: unknown }[] = [];
    let next = 0;
    for (let now = 1000; now <= 1800; now += 1000 / 60) {
      while (next < updates.length && updates[next].arrival <= now) {
        timeline.push(updates[next++].update, now);
      }
      const { cursor } = timeline.frame(now);
      frames.push({
        x: cursor!.x,
        button: cursor!.button,
        origin: cursor!.selectionBoxOrigin,
      });
    }

    const boxed = frames.filter((frame) => frame.origin);
    expect(boxed.length).toBeGreaterThan(5);
    for (const frame of boxed) {
      // only once the cursor plays back the drag, never before or after it
      expect(frame).toMatchObject({ button: "down", origin });
      expect(frame.x).toBeGreaterThanOrEqual(10);
    }
    expect(frames[0].origin).toBeUndefined();
    expect(frames[frames.length - 1]).toMatchObject({ x: 20, button: "up" });
    expect(frames[frames.length - 1].origin).toBeUndefined();
  });
});

describe("RemoteCursorTimeline with a button held", () => {
  type Move = {
    x: number;
    button: "up" | "down";
    tool?: "pointer" | "laser";
    /**
     * whether the move changes the scene, and the host sends a scene update
     * (by default while a button other than the laser's is held)
     */
    scene?: boolean;
  } | null;

  /**
   * Records a pointer with the real batcher, moving at 60 Hz along `script`
   * (`null`: no move), and delivers what it sends `latency(i)` ms later.
   * Scene updates go out like the app sends them, flushing the batcher.
   */
  const record = (
    script: (t: number) => Move,
    duration: number,
    latency: (i: number) => number = (i) => 40 + ((i * 7919 + 13) % 997) / 50,
  ) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const sent: { at: number; batch: PointerBatch }[] = [];
    try {
      const batcher = new PointerBatcher(
        (batch) => sent.push({ at: performance.now(), batch }),
        () => 100_000 + performance.now(),
      );
      const sendScene = throttleCollabUpdate(batcher.flush);
      for (let t = 0; t <= duration; t += 1000 / 60) {
        const move = script(t);
        if (move) {
          batcher.push(
            { x: move.x, y: 0, tool: move.tool ?? "pointer" },
            move.button,
          );
          if (move.scene ?? (move.button === "down" && move.tool !== "laser")) {
            sendScene();
          }
        }
        vi.advanceTimersByTime(1000 / 60);
      }
      vi.advanceTimersByTime(500);
    } finally {
      vi.useRealTimers();
    }
    return sent
      .map(({ at, batch }, i) => ({ arrival: at + latency(i), batch }))
      .sort((a, b) => a.arrival - b.arrival);
  };

  /**
   * Plays the updates at 60 fps. `shown` is where the newest update
   * received puts the pointer, i.e. what a scene change sent along with it
   * shows.
   */
  const playBatches = (
    timeline: RemoteCursorTimeline,
    updates: ReturnType<typeof record>,
    until: number,
    /** whether a frame is drawn at `now` (one isn't in a hidden tab, say) */
    drawsFrame: (now: number) => boolean = () => true,
  ) => {
    const frames: { time: number; x: number; shown: number }[] = [];
    let next = 0;
    let shown = 0;
    for (let now = updates[0].arrival; now <= until; now += 1000 / 60) {
      while (next < updates.length && updates[next].arrival <= now) {
        const { batch } = updates[next++];
        timeline.push(batch, now);
        shown = batch.pointer.x;
      }
      if (!drawsFrame(now)) {
        continue;
      }
      const { cursor } = timeline.frame(now);
      if (cursor) {
        frames.push({ time: now, x: cursor.x, shown });
      }
    }
    return frames;
  };

  const SPEED = 0.5; // px per ms
  const FRAME_DISTANCE = (1000 / 60) * SPEED;

  it("keeps a dragging cursor on what it drags", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // hovers for a second, then drags for a second
    const updates = record(
      (t) => ({ x: t * SPEED, button: t < 1000 ? "up" : "down" }),
      2000,
    );
    const frames = playBatches(timeline, updates, 2100);

    const hovering = frames.filter((f) => f.time > 500 && f.time < 1000);
    const dragging = frames.filter((f) => f.time > 1250 && f.time < 2000);
    const behind = (f: typeof frames[number]) => f.shown - f.x;

    // hovering, the cursor plays smoothly a little behind
    const hoveringBehind = hovering.map(behind).sort((a, b) => a - b);
    expect(hoveringBehind[hoveringBehind.length >> 1]).toBeGreaterThan(5);
    // dragging, it is where the last update put it, or catching up with
    // updates that arrived together
    expect(dragging.length).toBeGreaterThan(30);
    const on = dragging.filter((frame) => Math.abs(behind(frame)) < 0.5);
    expect(on.length / dragging.length).toBeGreaterThan(0.9);
    for (const frame of dragging) {
      expect(Math.abs(behind(frame))).toBeLessThan(FRAME_DISTANCE);
    }
  });

  it.each([
    // too short for the sender to mark a stop: a long update interval
    ["a frame or two", 250, 200, 233],
    // marked stops
    ["50ms", 150, 100, 150],
  ])("stays on what it drags through pauses of %s", (_, every, from, to) => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = record((t) => {
      if (t >= 1000 && t % every >= from && t % every < to) {
        return null;
      }
      return { x: t * SPEED, button: t < 1000 ? "up" : "down" };
    }, 2500);
    const dragging = playBatches(timeline, updates, 2600).filter(
      (f) => f.time > 1250 && f.time < 2500,
    );
    expect(dragging.length).toBeGreaterThan(60);
    for (const frame of dragging) {
      expect(Math.abs(frame.shown - frame.x)).toBeLessThan(FRAME_DISTANCE);
    }
  });

  it.each([
    ["", () => true, false],
    // from before the stop arrives until after the drag resumed
    [
      ", with no frame drawn while it's held still",
      (now: number) => now <= 1550 || now >= 11_600,
      false,
    ],
    [", with no stop marked", () => true, true],
  ] as const)(
    "stays on what it drags when the drag resumes after a long pause%s",
    (_, drawsFrame, dropStops) => {
      const timeline = new RemoteCursorTimeline("samples");
      // held still for 10s, then dragged on from there
      let updates = record((t) => {
        if (t >= 1500 && t < 11500) {
          return null;
        }
        const moved = t < 1500 ? t : t - 10_000;
        return { x: moved * SPEED, button: t < 1000 ? "up" : "down" };
      }, 13_000);
      if (dropStops) {
        updates = updates.filter(({ batch }) => {
          const t = batch.samples[0].t - 100_000;
          return t < 1500 || t >= 11500;
        });
      }
      const resumed = playBatches(timeline, updates, 13_100, drawsFrame).filter(
        (f) => f.time > 11_600 && f.time < 13_000,
      );
      expect(resumed.length).toBeGreaterThan(60);
      for (const frame of resumed) {
        expect(Math.abs(frame.shown - frame.x)).toBeLessThan(FRAME_DISTANCE);
      }
    },
  );

  it("catches up quickly when a button is pressed, never going back", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = record(
      (t) => ({ x: t * SPEED, button: t < 1000 ? "up" : "down" }),
      1600,
    );
    const frames = playBatches(timeline, updates, 1700);
    const pressedAt = updates.find((u) => u.batch.button === "down")!.arrival;

    const around = frames.filter(
      (f) => f.time > pressedAt - 200 && f.time < pressedAt + 300,
    );
    for (let i = 1; i < around.length; i++) {
      const step = around[i].x - around[i - 1].x;
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(FRAME_DISTANCE * 4.5);
    }
    const caughtUp = frames.find(
      (f) => f.time > pressedAt && Math.abs(f.shown - f.x) < 0.5,
    )!;
    expect(caughtUp.time - pressedAt).toBeLessThan(150);
  });

  it("plays smoothly behind again once the cursor rests after a release", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = record((t) => {
      if (t < 800) {
        // dragging
        return { x: t * SPEED, button: "down" };
      }
      if (t < 1100) {
        // released, still moving
        return { x: t * SPEED, button: "up" };
      }
      if (t < 1500) {
        // resting
        return null;
      }
      // hovering
      return { x: 1100 * SPEED + (t - 1500) * SPEED, button: "up" };
    }, 3000);
    const frames = playBatches(timeline, updates, 3100);

    for (let i = 1; i < frames.length; i++) {
      // never goes back
      expect(frames[i].x).toBeGreaterThanOrEqual(frames[i - 1].x);
    }
    const hovering = frames.filter((f) => f.time > 2000 && f.time < 2900);
    expect(hovering.length).toBeGreaterThan(40);
    for (let i = 1; i < hovering.length; i++) {
      const step = hovering[i].x - hovering[i - 1].x;
      expect(step).toBeGreaterThan(FRAME_DISTANCE * 0.4);
      expect(step).toBeLessThan(FRAME_DISTANCE * 1.6);
    }
    // behind the newest update, save for a late one it carries on through
    const behind = hovering.filter((f) => f.shown - f.x > 5);
    expect(behind.length / hovering.length).toBeGreaterThan(0.8);
  });

  it("glides along with what it drags, when that is shown gliding", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = record(
      (t) => ({ x: t * SPEED, button: t < 500 ? "up" : "down" }),
      2000,
    );
    const DURATION = glideDuration(COLLAB_UPDATE_INTERVAL);
    // what the pointer drags: each update puts it where the pointer is, and
    // it is shown gliding there
    const dragged = new Glide();
    let draggedAt = 0;

    const frames: { time: number; x: number; dragged: number }[] = [];
    let next = 0;
    for (let now = updates[0].arrival; now <= 2100; now += 1000 / 60) {
      while (next < updates.length && updates[next].arrival <= now) {
        const { batch, arrival } = updates[next++];
        timeline.push(batch, arrival);
        if (batch.button === "down") {
          dragged.follow(batch.pointer.x - draggedAt, 0, arrival, DURATION);
          timeline.glideHeld(DURATION, arrival);
        }
        draggedAt = batch.pointer.x;
      }
      const { cursor } = timeline.frame(now);
      frames.push({
        time: now,
        x: cursor!.x,
        dragged: draggedAt + dragged.offsetAt(now).x,
      });
    }

    const dragging = frames.filter((f) => f.time > 800 && f.time < 2000);
    expect(dragging.length).toBeGreaterThan(60);
    const steps = dragging.slice(1).map((f, i) => f.x - dragging[i].x);
    // it moves in nearly every frame instead of once an update, never back
    expect(
      steps.filter((step) => step > FRAME_DISTANCE * 0.25).length /
        steps.length,
    ).toBeGreaterThan(0.9);
    for (const step of steps) {
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(FRAME_DISTANCE * 2.5);
    }
    // and stays on what it drags
    for (const frame of dragging) {
      expect(Math.abs(frame.x - frame.dragged)).toBeLessThan(0.5);
    }
  });

  it("jumps to what it drags again on the next press", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = record((t) => {
      if (t >= 1000 && t < 1300) {
        // released, resting
        return t < 1050 ? { x: 1000 * SPEED, button: "up" } : null;
      }
      return {
        x: Math.min(t, 1000) * SPEED + Math.max(0, t - 1300) * SPEED,
        button: t < 1000 || t >= 1300 ? "down" : "up",
      };
    }, 2000);
    let next = 0;
    const steps: number[] = [];
    let last: number | null = null;
    for (let now = updates[0].arrival; now <= 2100; now += 1000 / 60) {
      while (next < updates.length && updates[next].arrival <= now) {
        const { batch, arrival } = updates[next++];
        timeline.push(batch, arrival);
        if (batch.button === "down" && arrival < 1000) {
          // only the first drag moves something that glides
          timeline.glideHeld(glideDuration(COLLAB_UPDATE_INTERVAL), arrival);
        }
      }
      const { cursor } = timeline.frame(now);
      if (now > 1600 && now < 2000 && last !== null) {
        steps.push(cursor!.x - last);
      }
      last = cursor!.x;
    }
    // the second drag: shown as it arrives, an update at a time
    expect(steps.length).toBeGreaterThan(20);
    expect(
      steps.filter((step) => step < 0.5).length / steps.length,
    ).toBeGreaterThan(0.35);
  });

  it("stops asking for frames once a sender goes silent mid-drag", () => {
    const timeline = new RemoteCursorTimeline("samples");
    // the sender's connection drops mid-drag: no stop is marked
    const updates = record(
      (t) => ({ x: t * SPEED, button: t < 1000 ? "up" : "down" }),
      2000,
    ).filter(({ batch }) => batch.samples.at(-1)!.t < 100_000 + 1500);

    let next = 0;
    let moving = true;
    for (let now = updates[0].arrival; now <= 2000; now += 1000 / 60) {
      while (next < updates.length && updates[next].arrival <= now) {
        timeline.push(updates[next++].batch, now);
      }
      ({ moving } = timeline.frame(now));
    }

    expect(next).toBe(updates.length);
    expect(moving).toBe(false);
  });

  it("keeps laser strokes smooth, also with scene updates going along", () => {
    const timeline = new RemoteCursorTimeline("samples");
    const updates = record(
      (t) => ({ x: t * SPEED, button: "down", tool: "laser", scene: true }),
      2000,
    );
    const frames = playBatches(timeline, updates, 2100).filter(
      (f) => f.time > 600 && f.time < 1900,
    );
    for (let i = 1; i < frames.length; i++) {
      const step = frames[i].x - frames[i - 1].x;
      expect(step).toBeGreaterThan(FRAME_DISTANCE * 0.4);
      expect(step).toBeLessThan(FRAME_DISTANCE * 1.6);
    }
  });

  it("keeps a held pointer smooth when no scene update goes with it", () => {
    // Erasing or panning, a host that sends its scene updates apart, an
    // older client: the pointer still comes at the batcher's own pace.
    const timeline = new RemoteCursorTimeline("samples");
    const updates = record(
      (t) => ({ x: t * SPEED, button: t < 1000 ? "up" : "down", scene: false }),
      2000,
    );
    const frames = playBatches(timeline, updates, 2100).filter(
      (f) => f.time > 600 && f.time < 1900,
    );
    expect(frames.length).toBeGreaterThan(60);
    for (let i = 1; i < frames.length; i++) {
      const step = frames[i].x - frames[i - 1].x;
      expect(step).toBeGreaterThan(FRAME_DISTANCE * 0.4);
      expect(step).toBeLessThan(FRAME_DISTANCE * 1.6);
    }
  });
});

describe("RemoteCursors", () => {
  const alice = "alice" as SocketId;
  const bob = "bob" as SocketId;

  it("drops cursors of collaborators who left", () => {
    const cursors = new RemoteCursors();
    const collaborators = new Map<SocketId, Collaborator>([
      [alice, {}],
      [bob, {}],
    ]);
    cursors.syncCollaborators(collaborators);
    cursors.update(alice, { pointer: pointerAt(1, 1), button: "up" }, 0);
    cursors.update(bob, { pointer: pointerAt(2, 2), button: "up" }, 0);

    cursors.syncCollaborators(new Map([[alice, {}]]));

    expect([...cursors.frame(1000).cursors.keys()]).toEqual([alice]);
  });

  it("plays back pointers set on collaborators", () => {
    const cursors = new RemoteCursors();
    const listener = vi.fn();
    cursors.subscribe(listener);

    cursors.syncCollaborators(
      new Map([[alice, { pointer: pointerAt(10, 20), button: "up" }]]),
      0,
    );

    expect(listener).toHaveBeenCalledTimes(1);
    expect(cursors.frame(1000).cursors.get(alice)).toMatchObject({
      x: 10,
      y: 20,
    });

    // unchanged pointer: nothing new to play
    cursors.syncCollaborators(
      new Map([[alice, { pointer: pointerAt(10, 20), button: "up" }]]),
      10,
    );
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("plays back a box selection set on a collaborator's pointer", () => {
    const cursors = new RemoteCursors();
    const box = { ...pointerAt(10, 20), selectionBoxOrigin: { x: 0, y: 0 } };

    cursors.syncCollaborators(
      new Map([[alice, { pointer: box, button: "down" }]]),
      0,
    );
    expect(cursors.frame(1000).cursors.get(alice)?.selectionBoxOrigin).toEqual({
      x: 0,
      y: 0,
    });

    // let go where it was: only the box changes
    cursors.syncCollaborators(
      new Map([[alice, { pointer: pointerAt(10, 20), button: "down" }]]),
      2000,
    );
    expect(
      cursors.frame(3000).cursors.get(alice)?.selectionBoxOrigin,
    ).toBeUndefined();
  });

  it("follows a pointer that the host changes in place", () => {
    const cursors = new RemoteCursors();
    // one pointer object kept per collaborator
    const pointer = pointerAt(10, 20);
    const collaborators = () =>
      new Map<SocketId, Collaborator>([[alice, { pointer, button: "up" }]]);

    cursors.syncCollaborators(collaborators(), 0);
    expect(cursors.frame(1000).cursors.get(alice)).toMatchObject({ x: 10 });

    pointer.x = 50;
    cursors.syncCollaborators(collaborators(), 2000);

    expect(cursors.frame(3000).cursors.get(alice)).toMatchObject({ x: 50 });
  });

  it("prefers sampled updates over pointers set on collaborators", () => {
    const cursors = new RemoteCursors();
    cursors.update(
      alice,
      {
        pointer: pointerAt(50, 50),
        button: "up",
        samples: [{ t: 0, x: 50, y: 50 }],
      },
      0,
    );
    cursors.syncCollaborators(
      new Map([[alice, { pointer: pointerAt(0, 0), button: "up" }]]),
      1,
    );

    expect(cursors.frame(1000).cursors.get(alice)).toMatchObject({
      x: 50,
      y: 50,
    });
  });

  it("plays back a pointer set on the current user's own entry too", () => {
    const cursors = new RemoteCursors();
    cursors.syncCollaborators(
      new Map([
        [
          alice,
          { pointer: pointerAt(10, 20), button: "up", isCurrentUser: true },
        ],
      ]),
      0,
    );
    expect(cursors.frame(1000).cursors.get(alice)).toMatchObject({
      x: 10,
      y: 20,
    });
  });

  it("doesn't run past the stop of a sender that sends no samples", () => {
    const cursors = new RemoteCursors();
    cursors.syncCollaborators(new Map([[alice, {}]]));

    // an older client: a position every 33ms, no timestamps, no stop marker
    const xs: number[] = [];
    let now = 0;
    for (let i = 0; i <= 10; i++) {
      cursors.update(
        alice,
        { pointer: pointerAt(i * 60, 0), button: "up" },
        now,
      );
      for (let f = 0; f < 2; f++) {
        xs.push(cursors.frame(now + f * 16.5).cursors.get(alice)!.x);
      }
      now += 33;
    }
    for (; now < 1000; now += 16.5) {
      xs.push(cursors.frame(now).cursors.get(alice)!.x);
    }

    // a guess would carry it up to 10px further
    expect(Math.max(...xs)).toBeLessThan(600.5);
    expect(xs[xs.length - 1]).toBe(600);
  });

  it("keeps ignoring a collaborator's own pointer once updated directly", () => {
    const cursors = new RemoteCursors();
    cursors.update(alice, { pointer: pointerAt(50, 50), button: "up" }, 0);
    cursors.syncCollaborators(
      new Map([[alice, { pointer: pointerAt(0, 0), button: "up" }]]),
      1,
    );
    // and a collaborator without a pointer keeps the cursor it was given
    cursors.syncCollaborators(new Map([[alice, {}]]), 2);

    expect(cursors.frame(1000).cursors.get(alice)).toMatchObject({
      x: 50,
      y: 50,
    });
  });
});
