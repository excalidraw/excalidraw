import {validTrail, type CursorSample} from './cursorTrail';

type Position = { x: number; y: number };
type Pointer = Position & { tool: string; trail?: readonly CursorSample[]; settling?: boolean };
interface Track {
  target: Pointer;
  from: Position;
  start: number;
  sampleTime: number;
  interval: number;
  jitter: number;
  duration: number;
  button: string | undefined;
  senderTime?: number;
  fromTime?: number;
  path?: readonly CursorSample[];
}

function position(t: Track, now: number): Position {
  if (!t.duration || now >= t.start + t.duration) return t.target;
  const f = Math.max(0, (now - t.start) / t.duration);
  if (t.path && t.fromTime !== undefined && t.senderTime !== undefined) {
    const at = t.fromTime + f * (t.senderTime - t.fromTime);
    let time=t.fromTime, x=t.from.x, y=t.from.y;
    for (const [end,nx,ny] of t.path) {
      if (at <= end) {
        const u=(at-time)/(end-time);
        return {x:x+(nx-x)*u,y:y+(ny-y)*u};
      }
      time=end;x=nx;y=ny;
    }
    return t.target;
  }
  return { x: t.from.x + (t.target.x - t.from.x) * f,
    y: t.from.y + (t.target.y - t.from.y) * f };
}

// Per canvas, in scene coordinates: moving the viewport never creates a fake
// pointer sample. Nothing here changes collaborator state or sends a message.
export class RemoteCursorPlayback {
  private tracks = new Map<string, Track>();

  accept(id: string, target: Pointer, button: string | undefined, zoom: number, now: number) {
    const old = this.tracks.get(id);
    if (old?.target === target && old.button === button) return;
    const trail = validTrail(target.trail,target.x,target.y) ? target.trail : undefined;
    const senderTime = trail?.[trail.length-1][0];
    const hasNewTurn = trail?.some(([t,x,y]) => t > (old?.senderTime ?? -1) && (x !== target.x || y !== target.y));
    if (old && old.target.x === target.x && old.target.y === target.y &&
        old.button === button && old.target.tool === target.tool && !hasNewTurn) return;
    const from = old ? position(old, now) : target;
    const gap = old ? now - old.sampleTime : 0;
    const distance = Math.hypot(target.x - from.x, target.y - from.y) * zoom;
    // A wide sweep can cover most of the canvas between exchanges. Check
    // the distance between consecutive samples, not just the two endpoints.
    let continuousSweep = false;
    if (trail && old?.senderTime !== undefined && gap <= 700) {
      const fresh = trail.filter(([time]) => time > old.senderTime!);
      let previous: CursorSample = [old.senderTime, old.target.x, old.target.y];
      continuousSweep = fresh.length >= 2 && fresh.every(sample => {
        const connected = sample[0] - previous[0] <= 100 &&
          Math.hypot(sample[1] - previous[1], sample[2] - previous[2]) * zoom <= 480;
        previous = sample;
        return connected;
      });
    }
    const discontinuity = (distance > 480 && !continuousSweep) || (gap > 700 && distance > 96);
    // A resting hover can produce just one new endpoint. The peer is still
    // present: bridge from the displayed position, even without trail data.
    // Never synthesize motion for a click, a new tool or a newly seen peer.
    const bridgeHover = discontinuity && old?.button === 'up' && button === 'up';
    if (!old || target.tool !== 'pointer' || old.target.tool !== target.tool ||
        old.button !== button || (discontinuity && !bridgeHover)) {
      this.tracks.set(id, {target, from:target, start:now, sampleTime:now, interval:100, jitter:0, duration:0, button, senderTime});
      return;
    }
    const burst = gap < 32 && old.duration > 0;
    const interval = burst ? old.interval : gap > 700 ? 90 : .6 * old.interval + .4 * Math.min(320, gap);
    const jitter = burst ? old.jitter : gap > 700 ? 0 : .7 * old.jitter + .3 * Math.abs(Math.min(320, gap) - old.interval);
    const duration = burst ? Math.max(20, old.start + old.duration - now) : Math.max(70, Math.min(220, interval + jitter));
    // Continue from the point actually on screen, skipping overlapping samples
    // already painted. Never queue paths: one bounded window replaces the old one.
    let fromTime = old.senderTime;
    if (fromTime !== undefined && old.fromTime !== undefined && old.duration && now<old.start+old.duration) {
      fromTime = old.fromTime + Math.max(0,(now-old.start)/old.duration)*(fromTime-old.fromTime);
    }
    let path: readonly CursorSample[] | undefined;
    if (!bridgeHover && trail && senderTime !== undefined && fromTime !== undefined && senderTime>fromTime) {
      fromTime = Math.max(fromTime,trail[0][0]-33);
      path = trail.filter(([t])=>t>fromTime!);
      // A missing packet, teleport or drag across displays must not send the
      // cursor on a long excursion simply because its endpoint came back nearby.
      if (!path.length || (!continuousSweep && path.some(([,x,y])=>Math.hypot(x-from.x,y-from.y)*zoom>480))) path=undefined;
    }
    // Don't add a full animation window to a short tail that was already
    // delayed in transit. Relative sample times need no synchronized clocks.
    const capturedSpan = path && senderTime !== undefined && fromTime !== undefined ? senderTime - fromTime : duration;
    const playMs = bridgeHover ? 96 : path ? Math.min(duration, target.settling ? 55 : 150, Math.max(32,capturedSpan)) : duration;
    this.tracks.set(id, {target, from, start:now, sampleTime:burst ? old.sampleTime : now, interval, jitter,
      duration:playMs, button, senderTime, fromTime:path ? fromTime : undefined, path});
  }

  // Return only in-flight positions; the caller already has the exact target
  // for the final frame. Linear interpolation cannot overshoot a received point.
  movingPosition(id: string, now: number): Position | null {
    const t = this.tracks.get(id);
    return t && t.duration && now < t.start + t.duration ? position(t, now) : null;
  }

  retain(hasPointer: (id: string) => boolean) {
    for (const id of this.tracks.keys()) if (!hasPointer(id)) this.tracks.delete(id);
  }
}
