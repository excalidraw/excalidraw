// Sender-local times, never wall-clock timestamps. Room messages are coalesced,
// so a small overlapping window lets a newer pointer packet retain recent turns.
export type CursorSample = readonly [time: number, x: number, y: number];
export const SAMPLE_LIMIT = 10;
export const WINDOW_MS = 320;

export class CursorTrail {
  private points: CursorSample[] = [];
  private button?: string;
  reset() { this.points = []; this.button = undefined; }
  append(x: number, y: number, button: string, now: number): readonly CursorSample[] {
    if (this.button !== button) this.reset();
    this.button = button;
    const time = Math.max(Math.round(now), (this.points.at(-1)?.[0] ?? -1) + 1);
    this.points = [...this.points.filter(([t]) => time - t <= WINDOW_MS).slice(1 - SAMPLE_LIMIT), [time, x, y]];
    return this.points;
  }
}

export function validTrail(value: unknown, x: number, y: number): value is readonly CursorSample[] {
  if (!Array.isArray(value) || !value.length || value.length > SAMPLE_LIMIT) return false;
  let prev = -1;
  for (const p of value) {
    if (!Array.isArray(p) || p.length !== 3 || !Number.isSafeInteger(p[0]) || p[0] <= prev ||
        !Number.isFinite(p[1]) || !Number.isFinite(p[2])) return false;
    prev = p[0];
  }
  const last = value[value.length - 1];
  return last[1] === x && last[2] === y && last[0] - value[0][0] <= WINDOW_MS;
}
