/**
 * PROTOTYPE (dev and Vercel previews only): records what the browser reports
 * for each freedraw stroke, including the samples the editor doesn't use.
 */
import { freedrawConfig } from "@excalidraw/element";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

/** one position of the pointer, in viewport coordinates */
type Sample = [
  /** ms */
  time: number,
  x: number,
  y: number,
  /** `PointerEvent.pressure`, or `Touch.force` */
  pressure: number,
  altitudeAngle: number | null,
  azimuthAngle: number | null,
];

type PointerRecord = {
  type: string;
  /** when the page got the event, on the same clock as the samples */
  received: number;
  sample: Sample;
  /** every position since the previous event (`getCoalescedEvents`) */
  coalesced: Sample[] | null;
  /** where the browser expects the pointer to go (`getPredictedEvents`) */
  predicted: Sample[] | null;
};

export type StrokeRecording = {
  pointerType: string;
  /** when the stroke was started, as it may have changed since */
  view: { zoom: number; scrollX: number; scrollY: number };
  penSpeed: typeof freedrawConfig.penSpeed;
  penLiftCurls: typeof freedrawConfig.penLiftCurls;
  pointer: PointerRecord[];
  /** the same stroke as touch events, which can be more precise */
  touch: { type: string; sample: Sample }[];
};

const MAX_RECORDINGS = 5000;

const getAngles = (source: PointerEvent | Touch) => {
  // (not in every version of the DOM types, nor in every browser)
  const { altitudeAngle, azimuthAngle } = source as {
    altitudeAngle?: number;
    azimuthAngle?: number;
  };
  return [altitudeAngle ?? null, azimuthAngle ?? null] as const;
};

const getPointerSample = (event: PointerEvent): Sample => [
  event.timeStamp,
  event.clientX,
  event.clientY,
  event.pressure,
  ...getAngles(event),
];

/** Strokes by the id of the element they became. */
export class FreedrawRecorder {
  recordings = new Map<ExcalidrawElement["id"], StrokeRecording>();
  private current: (StrokeRecording & { pointerId: number }) | null = null;

  constructor(private excalidrawAPI: ExcalidrawImperativeAPI) {}

  /** @returns stops recording */
  start() {
    const pointerEvents = [
      "pointerdown",
      "pointermove",
      "pointerup",
      "pointercancel",
    ] as const;
    const touchEvents = [
      "touchstart",
      "touchmove",
      "touchend",
      "touchcancel",
    ] as const;
    // capturing, to be told before the editor finishes the stroke
    const options = { capture: true, passive: true };

    pointerEvents.forEach((type) =>
      window.addEventListener(type, this.onPointer, options),
    );
    touchEvents.forEach((type) =>
      window.addEventListener(type, this.onTouch, options),
    );
    return () => {
      pointerEvents.forEach((type) =>
        window.removeEventListener(type, this.onPointer, options),
      );
      touchEvents.forEach((type) =>
        window.removeEventListener(type, this.onTouch, options),
      );
    };
  }

  private onPointer = (event: PointerEvent) => {
    const { activeTool, newElement, zoom, scrollX, scrollY } =
      this.excalidrawAPI.getAppState();

    if (event.type === "pointerdown") {
      if (
        this.current ||
        activeTool.type !== "freedraw" ||
        !(event.target instanceof HTMLCanvasElement)
      ) {
        return;
      }
      this.current = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        view: { zoom: zoom.value, scrollX, scrollY },
        penSpeed: freedrawConfig.penSpeed,
        penLiftCurls: freedrawConfig.penLiftCurls,
        pointer: [],
        touch: [],
      };
    }
    if (!this.current || event.pointerId !== this.current.pointerId) {
      return;
    }

    this.current.pointer.push({
      type: event.type,
      received: performance.now(),
      sample: getPointerSample(event),
      coalesced: event.getCoalescedEvents
        ? event.getCoalescedEvents().map(getPointerSample)
        : null,
      predicted: event.getPredictedEvents
        ? event.getPredictedEvents().map(getPointerSample)
        : null,
    });

    if (event.type === "pointerup" || event.type === "pointercancel") {
      const { pointerId, ...recording } = this.current;
      this.current = null;
      if (newElement?.type === "freedraw") {
        this.recordings.set(newElement.id, recording);
        if (this.recordings.size > MAX_RECORDINGS) {
          this.recordings.delete(this.recordings.keys().next().value!);
        }
      }
    }
  };

  private onTouch = (event: TouchEvent) => {
    // (touch events come before the pointer event for the same contact or
    // after it, depending on the browser: the very first one may be missing)
    const touch = event.changedTouches[0];
    this.current?.touch.push({
      type: event.type,
      sample: [
        event.timeStamp,
        touch.clientX,
        touch.clientY,
        touch.force,
        ...getAngles(touch),
      ],
    });
  };
}
