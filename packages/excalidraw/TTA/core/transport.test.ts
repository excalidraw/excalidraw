import { vi } from "vitest";

import { createTTATransport } from "./transport";

import type { TTAGenerateRequest, TTAStreamEvent } from "./types";

const encoder = new TextEncoder();

const sse = (frames: unknown[], init: ResponseInit = {}) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const frame of frames) {
          controller.enqueue(
            encoder.encode(
              typeof frame === "string" && frame.startsWith(":")
                ? `${frame}\n\n`
                : `data: ${
                    typeof frame === "string" ? frame : JSON.stringify(frame)
                  }\n\n`,
            ),
          );
        }
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" }, ...init },
  );

const request = (
  extra: Partial<TTAGenerateRequest> = {},
): TTAGenerateRequest => ({
  chatId: "chat",
  userMessageId: "prompt",
  messageId: "message",
  prompt: "draw a flowchart",
  history: [],
  ...extra,
});

const collect = async (
  response: Response,
  req: TTAGenerateRequest = request(),
  opts?: Parameters<typeof createTTATransport>[1],
) => {
  const stream = vi.fn(async () => response);
  const transport = createTTATransport({ stream }, opts);
  const events: TTAStreamEvent[] = [];
  for await (const event of transport.generate(
    req,
    new AbortController().signal,
  )) {
    events.push(event);
  }
  return { events, payload: (stream.mock.calls[0] as any)[0].payload };
};

const rect = { type: "rectangle", id: "a", x: 0, y: 0 } as const;

describe("TTA transport", () => {
  it("sends the request and passes the server's events through", async () => {
    const { events, payload } = await collect(
      sse([
        { type: "start", placement: "replace", turn: 3 },
        ": ping",
        { type: "label", label: "Fixing…" },
        { type: "upsert", skeletons: [rect] },
        { type: "remove", ids: ["b"] },
        { type: "done", finishReason: "stop", model: "m" },
        "[DONE]",
      ]),
      request({
        base: "previous",
        canvas: {
          elements: [
            { id: "a", type: "rectangle", x: 0, y: 0, width: 1, height: 1 },
          ],
        },
        history: [{ prompt: "before" }],
        retry: { reason: "user_not_happy", replaces: "previous" },
        title: "Flowchart",
        chatMeta: { other: 1 },
      }),
    );
    expect(payload).toEqual({
      v: 1,
      chatId: "chat",
      userMessageId: "prompt",
      messageId: "message",
      prompt: "draw a flowchart",
      base: "previous",
      canvas: {
        elements: [
          { id: "a", type: "rectangle", x: 0, y: 0, width: 1, height: 1 },
        ],
      },
      history: [{ prompt: "before" }],
      retry: { reason: "user_not_happy", replaces: "previous" },
      webSearch: false,
      title: "Flowchart",
    });
    expect(events).toEqual([
      { type: "start", placement: "replace", turn: 3 },
      { type: "label", label: "Fixing…" },
      { type: "upsert", skeletons: [rect] },
      { type: "remove", ids: ["b"] },
      { type: "done", finishReason: "stop", model: "m" },
    ]);
  });

  it("mints a chat secret once and keeps sending it", async () => {
    const first = await collect(
      sse([{ type: "done", finishReason: "stop" }, "[DONE]"]),
      request(),
      { chatSecrets: true },
    );
    const secret = first.payload.secret;
    expect(secret).toMatch(/^[0-9a-f]{48}$/);
    expect(first.events[0]).toEqual({ type: "meta", chat: { secret } });

    const second = await collect(
      sse([{ type: "done", finishReason: "stop" }, "[DONE]"]),
      request({ chatMeta: { secret } }),
      { chatSecrets: true },
    );
    expect(second.payload.secret).toBe(secret);
    expect(second.events.map((event) => event.type)).toEqual(["done"]);
  });

  it("maps server error codes", async () => {
    const { events } = await collect(
      sse([
        { type: "upsert", skeletons: [rect] },
        {
          type: "error",
          error: {
            status: 404,
            code: "NOT_FOUND",
            message: "Chat not found.",
            retryable: false,
          },
        },
        "[DONE]",
      ]),
    );
    expect(events[1]).toEqual({
      type: "error",
      error: {
        code: "BAD_REQUEST",
        message: "Chat not found.",
        retryable: false,
      },
    });
  });

  it("an EOF without a terminal event is an interruption", async () => {
    const { events } = await collect(
      sse([{ type: "upsert", skeletons: [rect] }]),
    );
    expect(events[1]).toMatchObject({
      type: "error",
      error: { code: "INTERRUPTED", retryable: true },
    });
  });

  it("maps HTTP errors and reports the quota", async () => {
    const { events } = await collect(
      new Response(JSON.stringify({ message: "slow down" }), {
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

  it("forgets a chat that has a secret", async () => {
    const forget = vi.fn(async () => new Response("{}"));
    const transport = createTTATransport({ stream: vi.fn(), forget });
    await transport.forgetChat!({ chatId: "local", chatMeta: undefined });
    await transport.forgetChat!({
      chatId: "chat",
      chatMeta: { secret: "s3cret" },
    });
    expect(forget.mock.calls.map((call: any) => call[0].payload)).toEqual([
      { chatId: "chat", secret: "s3cret" },
    ]);
  });

  it("keeps an unsent message, minting the chat's secret when it has none", async () => {
    const unsent = vi.fn(async () => new Response("{}"));
    const transport = createTTATransport(
      { stream: vi.fn(), unsent },
      { chatSecrets: true },
    );
    const message = {
      role: "unsent" as const,
      id: "m1",
      createdAt: 0,
      text: "a login flow maybe",
      reason: "ignored" as const,
      voice: { slug: "v3" },
    };

    const first = transport.saveUnsent!({
      chatId: "chat",
      chatMeta: undefined,
      title: "a login flow maybe",
      message,
    });
    await first.sent;
    const secret = first.chatMeta?.secret as string;
    expect(secret).toMatch(/^[0-9a-f]{48}$/);

    const second = transport.saveUnsent!({
      chatId: "chat",
      chatMeta: { secret },
      message: { ...message, id: "m2" },
    });
    await second.sent;
    expect(second.chatMeta).toBeUndefined();

    expect(unsent.mock.calls.map((call: any) => call[0].payload)).toEqual([
      {
        v: 1,
        chatId: "chat",
        messageId: "m1",
        text: "a login flow maybe",
        reason: "ignored",
        voice: { slug: "v3" },
        secret,
        title: "a login flow maybe",
      },
      {
        v: 1,
        chatId: "chat",
        messageId: "m2",
        text: "a login flow maybe",
        reason: "ignored",
        voice: { slug: "v3" },
        secret,
      },
    ]);
  });
});
