import { vi } from "vitest";

import { createLegacyTTATransport } from "./legacyTransport";

import type { TTAGenerateRequest, TTAStreamEvent } from "./types";

const encoder = new TextEncoder();

const sse = (frames: unknown[], init: ResponseInit = {}) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const frame of frames) {
          const data =
            typeof frame === "string" ? frame : JSON.stringify(frame);
          controller.enqueue(encoder.encode(`data: ${data}\n\n`));
        }
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" }, ...init },
  );

const request = (
  extra: Partial<TTAGenerateRequest> = {},
): TTAGenerateRequest => ({
  chatId: "local-chat",
  userMessageId: "local-prompt",
  messageId: "local-message",
  prompt: "draw a flowchart",
  history: [],
  ...extra,
});

const collect = async (
  response: Response,
  req: TTAGenerateRequest = request(),
) => {
  const stream = vi.fn(async () => response);
  const transport = createLegacyTTATransport({ stream });
  const events: TTAStreamEvent[] = [];
  for await (const event of transport.generate(
    req,
    new AbortController().signal,
  )) {
    events.push(event);
  }
  return { events, payload: (stream.mock.calls[0] as any)[0].payload };
};

const rect = (id: string, fill = "#fff") => ({
  type: "rectangle",
  id,
  x: 0,
  y: 0,
  backgroundColor: fill,
});

describe("legacy TTA transport", () => {
  it("maps v1 snapshots to diffs and ids to transport meta", async () => {
    const { events, payload } = await collect(
      sse([
        { type: "started", chatId: "srv-chat", turnId: "t1", messageId: "m1" },
        { type: "partial", skeletons: [] },
        { type: "partial", skeletons: [rect("a")] },
        { type: "partial", skeletons: [rect("a"), rect("b")] },
        { type: "message", message: "Retrying…" },
        { type: "done", skeletons: [rect("a", "#000")], finishReason: "stop" },
        "[DONE]",
      ]),
    );
    // explicit: the server keeps web search on when the flag is absent
    expect(payload).toEqual({
      prompt: "draw a flowchart",
      chatId: null,
      webSearch: false,
    });
    expect(events).toEqual([
      {
        type: "meta",
        chat: { serverChatId: "srv-chat" },
        message: {
          serverTurnId: "t1",
          serverMessageId: "m1",
          lastCompletedServerMessageId: undefined,
        },
      },
      { type: "upsert", skeletons: [rect("a")] },
      { type: "upsert", skeletons: [rect("b")] },
      { type: "label", label: "Retrying…" },
      { type: "upsert", skeletons: [rect("a", "#000")] },
      { type: "remove", ids: ["b"] },
      {
        type: "meta",
        message: {
          serverTurnId: "t1",
          serverMessageId: "m1",
          lastCompletedServerMessageId: "m1",
        },
      },
      { type: "done", finishReason: "stop" },
    ]);
  });

  it("targets retries at the turn's last successful attempt only (N1)", async () => {
    const neverSucceeded = await collect(
      sse([{ type: "done", skeletons: [] }]),
      request({
        chatMeta: { serverChatId: "srv-chat" },
        previousMeta: { serverMessageId: "failed-attempt" },
        retry: { reason: "generation_error", replaces: "failed-local" },
      }),
    );
    expect(neverSucceeded.payload).toEqual({
      prompt: "draw a flowchart",
      chatId: "srv-chat",
      webSearch: false,
      retry: { reason: "generation_error", avoidSimilarity: false },
    });

    const regenerate = await collect(
      sse([
        { type: "started", chatId: "srv-chat", turnId: "t1", messageId: "m2" },
        { type: "error", error: { code: 422, message: "bad exml" } },
      ]),
      request({
        chatMeta: { serverChatId: "srv-chat" },
        previousMeta: { lastCompletedServerMessageId: "m1" },
        retry: {
          reason: "user_not_happy",
          avoidSimilarity: true,
          replaces: "done-local",
        },
      }),
    );
    expect(regenerate.payload.retry).toEqual({
      reason: "user_not_happy",
      avoidSimilarity: true,
      retryAssistantMessageId: "m1",
    });
    // the failed attempt keeps pointing at the last success
    expect(regenerate.events[0]).toMatchObject({
      message: { serverMessageId: "m2", lastCompletedServerMessageId: "m1" },
    });
    expect(regenerate.events[1]).toMatchObject({
      type: "error",
      error: { code: "INVALID_OUTPUT" },
    });
  });

  it("reports a stream that ends without a result as interrupted", async () => {
    const { events } = await collect(
      sse([{ type: "partial", skeletons: [rect("a")] }]),
    );
    expect(events.at(-1)).toMatchObject({
      type: "error",
      error: { code: "INTERRUPTED", retryable: true },
    });
  });

  it("maps a token-limit stream error to TOKEN_LIMIT", async () => {
    const { events } = await collect(
      sse([
        {
          type: "error",
          error: { code: 422, reason: "token_limit", message: "cut off" },
        },
      ]),
    );
    expect(events.at(-1)).toMatchObject({
      type: "error",
      error: { code: "TOKEN_LIMIT", retryable: true },
    });
  });

  it("maps HTTP errors and forwards the quota headers", async () => {
    const { events } = await collect(
      new Response(JSON.stringify({ error: "slow down" }), {
        status: 429,
        headers: { "X-Ratelimit-Limit": "20", "X-Ratelimit-Remaining": "0" },
      }),
    );
    expect(events).toEqual([
      { type: "quota", quota: { limit: 20, remaining: 0 } },
      {
        type: "error",
        error: { code: "RATE_LIMITED", message: "slow down", retryable: false },
      },
    ]);
  });

  it("truncates through the latest remaining server turn", async () => {
    const truncate = vi.fn(async () => new Response("{}"));
    const transport = createLegacyTTATransport({
      stream: vi.fn(),
      truncate,
    });
    await transport.truncate!({
      chatMeta: { serverChatId: "srv-chat" },
      keepThrough: { serverTurnId: "t1" },
    });
    await transport.truncate!({
      chatMeta: { serverChatId: "srv-chat" },
      keepThrough: null,
    });
    expect(truncate.mock.calls.map((call: any) => call[0].payload)).toEqual([
      { chatId: "srv-chat", keepThroughTurnId: "t1" },
      { chatId: "srv-chat", keepThroughTurnId: null },
    ]);
  });
});
