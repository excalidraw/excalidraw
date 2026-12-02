import { describe, expect, it } from "vitest";

import { createVoiceActivityDetector } from "./audio";

/** feeds 100ms chunks of the given levels and returns what the detector
 * said after each */
const run = (levels: number[]) => {
  const vad = createVoiceActivityDetector();
  return levels.map((rms, i) => vad.push(rms, i * 100));
};

const repeat = (rms: number, chunks: number) =>
  Array.from({ length: chunks }, () => rms);

describe("createVoiceActivityDetector", () => {
  it("hears a quiet speaker in a quiet room", () => {
    const result = run([...repeat(0.001, 20), ...repeat(0.01, 10)]);
    expect(result[19]).toBe(false);
    expect(result[20]).toBe(true);
  });

  it("stops taking steady noise for speech, and still hears speech over it", () => {
    // a fan starts: at first it can't be told from someone talking
    const fan = [...repeat(0.001, 20), ...repeat(0.03, 80)];
    const result = run([...fan, ...repeat(0.12, 5), ...repeat(0.03, 10)]);
    expect(result[20]).toBe(true);
    // ...but it never pauses the way speech does
    expect(result[99]).toBe(false);
    // someone talks over it
    expect(result[100]).toBe(true);
    // and stops
    expect(result[114]).toBe(false);
  });

  it("isn't thrown off by a dropout in steady noise", () => {
    const noise = [...repeat(0.001, 20), ...repeat(0.03, 60)];
    // one chunk reading silence in the middle of the noise
    const result = run([...noise, 0, ...repeat(0.03, 10)]);
    expect(result.slice(81)).toEqual(repeat(0.03, 10).map(() => false));
  });

  it("keeps hearing speech through the short gaps between words", () => {
    const words = [0.1, 0.1, 0.004, 0.1, 0.1, 0.004, 0.004, 0.1];
    const result = run([...repeat(0.001, 20), ...words]);
    expect(result.slice(20)).toEqual(words.map(() => true));
  });
});
