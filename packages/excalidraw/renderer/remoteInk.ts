import type { ExcalidrawElement, NonDeletedExcalidrawElement } from '@excalidraw/element/types';
import type { LocalPoint } from '@excalidraw/math';

// Presentation only. Room reconciliation, exports and saves always see the full
// element, never the shortened copy handed to the interactive editor's canvas.
interface Reveal { from: number; to: number; start: number; duration: number; nonce: number; packet: number; cadence: number; jitter: number }
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const reveals = new WeakMap<ExcalidrawElement, Reveal>();
const extent = (r: Reveal, now: number) => r.from + (r.to-r.from)*Math.min(1,Math.max(0,(now-r.start)/r.duration));

export function markRemoteInk(prev: ExcalidrawElement | undefined, next: ExcalidrawElement, now: number, activeInkId?: string | null) {
  if (!prev && next.type === 'freedraw' && next.id === activeInkId && !next.isDeleted && !next.angle && next.points.length > 1 && next.points.length <= 32) {
    // A brand-new live stroke, not a pasted element or an initial room snapshot.
    reveals.set(next,{from:1,to:next.points.length,start:now,duration:80,nonce:next.versionNonce,packet:now,cadence:100,jitter:0});
    return;
  }
  if (prev?.type !== 'freedraw' || next.type !== 'freedraw' || prev.isDeleted || next.isDeleted ||
      prev.id !== next.id || next.version <= prev.version || prev.angle || next.angle ||
      prev.x !== next.x || prev.y !== next.y) return;
  const n = prev.points.length, end = next.points.length;
  // Only animate small append-only updates. Restores, replacements and large
  // catch-ups should appear immediately, not replay the drawing's history.
  if (!n || end<=n || end-n>96 || end>4096 ||
      !prev.points.every(([x,y],i)=>next.points[i][0]===x && next.points[i][1]===y)) return;
  const previous = reveals.get(prev);
  const prior = previous?.nonce === prev.versionNonce ? previous : undefined;
  const from = prior ? extent(prior, now) : n;
  // One exchange can deliver several packets for the same stroke back to back.
  // Those are one arrival, not evidence that the next packet is 1 ms away.
  const gap = prior ? now - prior.packet : 0;
  const burst = !!prior && gap < 32;
  const sample = clamp(gap, 50, 360);
  const cadence = !prior ? 100 : burst ? prior.cadence : prior.cadence + .4 * (sample - prior.cadence);
  const jitter = !prior ? 0 : burst ? prior.jitter : .65 * prior.jitter + .35 * Math.abs(sample - prior.cadence);
  // Reserve a little real ink for uneven arrivals. Never extrapolate past a
  // received point, and don't leave a long animation running after pen-up.
  const windowMs = burst ? Math.max(1, prior.start + prior.duration - now) : clamp(cadence + jitter, 65, 300);
  const duration = activeInkId !== undefined && activeInkId !== next.id ? Math.min(65, windowMs) : windowMs;
  reveals.set(next,{from,to:end,start:now,duration,nonce:next.versionNonce,cadence,jitter,packet:burst ? prior.packet : now});
}

export function hasActiveRemoteInk(el: ExcalidrawElement, now: number) {
  const r=reveals.get(el);
  return !!r && r.nonce===el.versionNonce && now<r.start+r.duration;
}

export function visibleRemoteInk(el: NonDeletedExcalidrawElement, now: number): NonDeletedExcalidrawElement {
  const r = reveals.get(el);
  if (!r || el.type!=='freedraw' || r.nonce!==el.versionNonce || now>=r.start+r.duration) return el;
  const count = extent(r,now), whole = Math.floor(count), fraction = count-whole;
  const points=el.points.slice(0,whole), pressures=el.pressures.slice(0,whole);
  if (fraction>0 && whole<r.to) {
    const [x,y]=points[whole-1], [nx,ny]=el.points[whole];
    points.push([x+(nx-x)*fraction,y+(ny-y)*fraction] as LocalPoint);
    if (el.pressures.length===r.to) pressures.push(el.pressures[whole-1]+(el.pressures[whole]-el.pressures[whole-1])*fraction);
  }
  return {...el,points,pressures};
}
