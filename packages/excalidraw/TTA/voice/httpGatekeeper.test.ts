import { describe, expect, it } from "vitest";

import { createHttpVoiceGatekeeper } from "./httpGatekeeper";

import type { TTAVoiceGatekeeperInput } from "./types";

describe("createHttpVoiceGatekeeper", () => {
  it("fits the request to what the decide route accepts", async () => {
    let sent!: TTAVoiceGatekeeperInput;
    const gatekeeper = createHttpVoiceGatekeeper(async ({ payload }) => {
      sent = payload;
      return new Response(JSON.stringify({ action: "wait", confidence: 1 }));
    });

    const longText = "x".repeat(5_000);
    await gatekeeper.decide(
      {
        buffer: "make it twice as wide",
        // speech queued behind a long generation
        silenceMs: 200_000,
        generation: { status: "generating", prompt: longText, elapsedMs: 0 },
        recentPrompts: [longText],
        // a long text element on the canvas
        canvasLabels: ["API", longText],
      },
      new AbortController().signal,
    );

    expect(sent.buffer).toBe("make it twice as wide");
    expect(sent.silenceMs).toBe(120_000);
    expect(sent.generation).toMatchObject({ status: "generating" });
    expect(
      sent.generation.status === "generating" && sent.generation.prompt,
    ).toHaveLength(4_000);
    expect(sent.recentPrompts[0]).toHaveLength(2_000);
    expect(sent.canvasLabels).toEqual(["API", `${"x".repeat(199)}…`]);
  });
});
