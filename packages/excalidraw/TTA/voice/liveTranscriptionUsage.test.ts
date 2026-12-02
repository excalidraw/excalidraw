import { expect, it } from "vitest";

import { LiveTranscriptionUsage } from "./liveTranscriptionUsage";

it("counts the final snapshot of each turn once and estimates the unfinished audio on close", () => {
  const usage = new LiveTranscriptionUsage();
  usage.sentSamples(16000);
  usage.update({ promptTokenCount: 30, responseTokenCount: 2 });
  usage.update({ promptTokenCount: 35, responseTokenCount: 5 });
  usage.finishTurn();
  usage.sentSamples(32000);
  expect(usage.totals()).toEqual({
    audioMs: 3000,
    tokensIn: 85,
    tokensOut: 11,
    estimatedTokens: true,
  });
});

it("preserves reported zero token counts", () => {
  const usage = new LiveTranscriptionUsage();
  usage.sentSamples(16000);
  usage.update({ promptTokenCount: 30, responseTokenCount: 0 });
  expect(usage.totals()).toEqual({
    audioMs: 1000,
    tokensIn: 30,
    tokensOut: 0,
    estimatedTokens: false,
  });
});
