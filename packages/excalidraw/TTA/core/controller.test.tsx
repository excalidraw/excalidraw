import React from "react";
import { vi } from "vitest";

import {
  CaptureUpdateAction,
  newElementWith,
  validateFractionalIndices,
} from "@excalidraw/element";

import { Excalidraw } from "../../index";
import { serializeAsJSON } from "../../data/json";
import { API } from "../../tests/helpers/api";
import { Keyboard, Pointer, UI } from "../../tests/helpers/ui";
import { render, waitFor } from "../../tests/test-utils";

import { TTAController, getLatestAssistant } from "./controller";
import { TTA_GENERATION_KEY, isTTADraftElement } from "./convert";

import { summarizeChat } from "./storage";

import type {
  TTAChat,
  TTAGenerateRequest,
  TTAMessage,
  TTASkeleton,
  TTAStorage,
  TTAStreamEvent,
  TTATransport,
} from "./types";

const { h } = window;
const mouse = new Pointer("mouse");

/** transport driven by the test: `push()` events into the current stream */
const createTestTransport = () => {
  const requests: TTAGenerateRequest[] = [];
  let queue: TTAStreamEvent[] = [];
  let wake: (() => void) | null = null;
  const nextEvent = () =>
    new Promise<void>((resolve) => {
      wake = resolve;
    });
  const transport: TTATransport = {
    async *generate(request, signal) {
      requests.push(request);
      queue = [];
      const onAbort = () => wake?.();
      signal.addEventListener("abort", onAbort);
      try {
        while (!signal.aborted) {
          const event = queue.shift();
          if (!event) {
            await nextEvent();
            wake = null;
            continue;
          }
          yield event;
          if (event.type === "done" || event.type === "error") {
            return;
          }
        }
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    },
  };
  const push = (...events: TTAStreamEvent[]) => {
    queue.push(...events);
    wake?.();
  };
  return { transport, requests, push };
};

/** in-memory TTAStorage (the IndexedDB one's semantics, without idb) */
const createTestStorage = (
  chats: TTAChat[] = [],
): TTAStorage & { db: Map<string, TTAChat> } => {
  const db = new Map(chats.map((chat) => [chat.id, chat]));
  const storage = {
    db,
    listChats: vi.fn(async () => [...db.values()].map(summarizeChat)),
    loadChat: vi.fn(async (id: string) => db.get(id) ?? null),
    saveChat: vi.fn(async (chat: Omit<TTAChat, "messages">) => {
      db.set(chat.id, { ...chat, messages: db.get(chat.id)?.messages ?? [] });
    }),
    saveMessage: vi.fn(async (chatId: string, message: TTAMessage) => {
      const chat = db.get(chatId)!;
      const index = chat.messages.findIndex((m) => m.id === message.id);
      db.set(chatId, {
        ...chat,
        messages:
          index === -1
            ? [...chat.messages, message]
            : chat.messages.map((m, i) => (i === index ? message : m)),
      });
    }),
    deleteMessage: vi.fn(async (chatId: string, messageId: string) => {
      const chat = db.get(chatId)!;
      db.set(chatId, {
        ...chat,
        messages: chat.messages.filter((m) => m.id !== messageId),
      });
    }),
    deleteChat: vi.fn(async (id: string) => {
      db.delete(id);
    }),
  };
  return storage;
};

const rect = (
  id: string,
  extra: Partial<Record<string, unknown>> = {},
): TTASkeleton =>
  ({
    type: "rectangle",
    id,
    x: 0,
    y: 0,
    width: 100,
    height: 60,
    ...extra,
  } as TTASkeleton);

const el = (id: string) =>
  h.app.scene.getNonDeletedElements().find((element) => element.id === id);

const setup = async (chats: TTAChat[] = []) => {
  await render(<Excalidraw handleKeyboardGlobally={true} />);
  const { transport, requests, push } = createTestTransport();
  const storage = createTestStorage(chats);
  const controller = new TTAController(h.app, transport, storage);
  const send = (text: string) => {
    controller.setComposerText(text);
    return controller.send();
  };
  const settled = () =>
    waitFor(() => expect(controller.getSnapshot().generation).toBe(null));
  return { controller, requests, push, storage, send, settled };
};

describe("TTAController", () => {
  it("send while generating is a no-op that keeps the composer text", async () => {
    const { controller, push, send, settled } = await setup();
    expect(send("first")).toBe(true);
    expect(controller.getSnapshot().composer.text).toBe("");

    expect(send("second")).toBe(false);
    expect(controller.getSnapshot().composer.text).toBe("second");

    push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
    await settled();
    const chat = controller.getActiveChat()!;
    expect(chat.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("a finished generation is selected and costs exactly one undo entry", async () => {
    const { push, send, settled } = await setup();
    const undoBefore = API.getUndoStack().length;
    send("draw");
    push(
      { type: "upsert", skeletons: [rect("a")] },
      { type: "upsert", skeletons: [rect("b", { x: 200 })] },
      { type: "done" },
    );
    await settled();
    expect(el("a")).toBeDefined();
    expect(el("b")).toBeDefined();
    expect(h.state.selectedElementIds).toEqual({ a: true, b: true });
    expect(API.getUndoStack().length).toBe(undoBefore + 1);
  });

  it("a follow-up updates in place where the user moved the drawing, and one undo restores the previous version", async () => {
    const { push, send, settled } = await setup();
    send("draw");
    push(
      {
        type: "upsert",
        skeletons: [
          rect("a", { backgroundColor: "#ffc9c9" }),
          rect("b", { x: 200 }),
        ],
      },
      { type: "done" },
    );
    await settled();

    // the user moves the drawing
    const movedX = el("a")!.x + 500;
    API.updateScene({
      elements: h.elements.map((element) =>
        newElementWith(element, { x: element.x + 500 }),
      ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    expect(el("a")!.x).toBe(movedX);

    const undoBefore = API.getUndoStack().length;
    send("make it blue");
    push(
      {
        type: "upsert",
        skeletons: [
          rect("a", { backgroundColor: "#a5d8ff" }),
          rect("b", { x: 200 }),
        ],
      },
      { type: "done" },
    );
    await settled();
    expect(el("a")!.backgroundColor).toBe("#a5d8ff");
    expect(el("a")!.x).toBe(movedX);
    expect(API.getUndoStack().length).toBe(undoBefore + 1);

    Keyboard.undo();
    expect(el("a")!.backgroundColor).toBe("#ffc9c9");
    expect(el("a")!.x).toBe(movedX);
    Keyboard.redo();
    expect(el("a")!.backgroundColor).toBe("#a5d8ff");
  });

  it("an error keeps what was visible: the newest partial over the untouched rest of the previous version", async () => {
    const { controller, push, send, settled } = await setup();
    send("draw");
    push(
      {
        type: "upsert",
        skeletons: [rect("a"), rect("b", { x: 200 }), rect("c", { x: 400 })],
      },
      { type: "done" },
    );
    await settled();

    send("make it blue");
    // two snapshots inside one throttle window: the second is never painted
    push(
      {
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
      },
      {
        type: "upsert",
        skeletons: [rect("b", { x: 200, backgroundColor: "#a5d8ff" })],
      },
      {
        type: "error",
        error: { code: "INTERRUPTED", message: "cut", retryable: true },
      },
    );
    await settled();

    expect(el("a")!.backgroundColor).toBe("#a5d8ff");
    expect(el("b")!.backgroundColor).toBe("#a5d8ff");
    // not re-emitted before the failure → kept, now part of this generation
    expect(el("c")).toBeDefined();
    const message = controller.getActiveChat()!.messages[3];
    expect(message).toMatchObject({
      role: "assistant",
      kept: true,
      hadBaseline: true,
      status: { kind: "error" },
    });
    expect(el("c")!.customData?.[TTA_GENERATION_KEY]).toBe(message.id);

    Keyboard.undo();
    expect(el("a")!.backgroundColor).not.toBe("#a5d8ff");
    expect(el("c")).toBeDefined();
  });

  it("stop before any content leaves the canvas untouched", async () => {
    const { controller, send, settled } = await setup();
    const undoBefore = API.getUndoStack().length;
    send("draw");
    controller.stop();
    await settled();
    expect(h.elements.length).toBe(0);
    expect(API.getUndoStack().length).toBe(undoBefore);
    expect(controller.getActiveChat()!.messages[1]).toMatchObject({
      status: { kind: "stopped" },
      kept: false,
    });
  });

  it("a generation keeps writing to its own chat after switching chats", async () => {
    const { controller, push, send, settled } = await setup();
    send("draw");
    const chatId = controller.getSnapshot().activeChatId!;
    controller.newChat();
    push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
    await settled();
    expect(controller.getSnapshot().activeChatId).toBe(null);
    expect(controller.getLoadedChat(chatId)!.messages[1]).toMatchObject({
      status: { kind: "done" },
    });
  });

  it("retry supersedes the latest attempt (kept, hidden)", async () => {
    const { controller, requests, push, send, settled } = await setup();
    send("draw");
    push(
      { type: "meta", chat: { server: "c1" }, message: { attempt: 1 } },
      {
        type: "error",
        error: { code: "PROVIDER", message: "boom", retryable: true },
      },
    );
    await settled();
    const failed = controller.getActiveChat()!.messages[1];

    expect(controller.retry(failed.id)).toBe(true);
    expect(requests[1]).toMatchObject({
      prompt: "draw",
      userMessageId: requests[0].userMessageId,
      retry: { reason: "generation_error", replaces: failed.id },
      chatMeta: { server: "c1" },
    });
    push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
    await settled();
    const messages = controller.getActiveChat()!.messages;
    expect(messages.map((m) => m.id)).toEqual([
      messages[0].id,
      failed.id,
      requests[1].messageId,
    ]);
    expect(messages[1]).toMatchObject({ superseded: true });
    expect(messages[2]).toMatchObject({ status: { kind: "done" } });
    expect(getLatestAssistant(controller.getActiveChat())!.id).toBe(
      messages[2].id,
    );

    controller.retry(messages[2].id);
    expect(requests[2].retry).toEqual({
      reason: "user_not_happy",
      avoidSimilarity: true,
      replaces: messages[2].id,
    });
    controller.stop();
    await settled();
  });

  it("web search: only when offered, sticky across sends, and retry follows the toggle", async () => {
    const { controller, requests, push, send, settled } = await setup();
    controller.toggleWebSearch();
    expect(controller.getSnapshot().composer.webSearch).toBe(false);

    controller.setWebSearchAvailable(true);
    controller.toggleWebSearch();
    send("draw");
    expect(requests[0].webSearch).toBe(true);
    expect(controller.getSnapshot().composer.webSearch).toBe(true);
    push({
      type: "error",
      error: { code: "TOKEN_LIMIT", message: "cut off", retryable: true },
    });
    await settled();

    // e.g. after a token-limit error suggested turning it off
    controller.toggleWebSearch();
    controller.retry(controller.getActiveChat()!.messages[1].id);
    expect(requests[1].webSearch).toBe(false);
    expect(controller.getActiveChat()!.messages[0]).not.toHaveProperty(
      "webSearch",
    );
    controller.stop();
    await settled();

    controller.setWebSearchAvailable(false);
    controller.toggleWebSearch();
    expect(controller.getSnapshot().composer.webSearch).toBe(false);
  });

  it("undo this turn brings the previous version back and trims the chat", async () => {
    const { controller, push, send, settled } = await setup();
    send("draw");
    push(
      {
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#ffc9c9" })],
      },
      { type: "done" },
    );
    await settled();
    send("make it blue");
    push(
      {
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
      },
      { type: "done" },
    );
    await settled();

    const chat = controller.getActiveChat()!;
    controller.undoTurn(chat.messages[3].id);
    expect(el("a")!.backgroundColor).toBe("#ffc9c9");
    expect(controller.getActiveChat()!.messages).toHaveLength(2);

    // undoing the only turn removes the drawing and the chat
    controller.undoTurn(controller.getActiveChat()!.messages[1].id);
    expect(el("a")).toBeUndefined();
    expect(controller.getSnapshot().chats).toHaveLength(0);
  });

  it("hydration marks interrupted generations stopped and keeps chats created meanwhile", async () => {
    const stored: TTAChat = {
      id: "stored",
      title: "old",
      createdAt: 1,
      updatedAt: 2,
      messages: [
        { role: "user", id: "u", createdAt: 1, text: "hi" },
        {
          role: "assistant",
          id: "m",
          createdAt: 1,
          status: { kind: "streaming", startedAt: 1 },
        },
      ],
    };
    const { controller, push, send, settled } = await setup([stored]);
    send("new chat before hydration");
    push({ type: "done" });
    await settled();
    await controller.ensureHydrated();
    const { chats, hydrated } = controller.getSnapshot();
    expect(hydrated).toBe(true);
    expect(chats).toHaveLength(2);
    // listed as a summary; loaded (and normalized) when opened
    expect(controller.getChat("stored")!.messages).toBeUndefined();
    controller.openChat("stored");
    await waitFor(() =>
      expect(controller.getLoadedChat("stored")!.messages[1]).toMatchObject({
        status: { kind: "stopped" },
      }),
    );
  });

  it("an exhausted quota blocks sending", async () => {
    const { controller, push, send, settled } = await setup();
    send("draw");
    push(
      { type: "quota", quota: { limit: 20, remaining: 0 } },
      { type: "upsert", skeletons: [rect("a")] },
      { type: "done" },
    );
    await settled();
    expect(send("again")).toBe(false);
    expect(controller.getSnapshot().composer.text).toBe("again");
  });

  it("the model's element order is the z-order, also for elements a follow-up adds", async () => {
    const { push, send, settled } = await setup();
    send("a cat and a dog");
    push(
      {
        type: "upsert",
        skeletons: [
          rect("cat", { label: { text: "cat" } }),
          rect("dog", { x: 200 }),
        ],
      },
      { type: "done" },
    );
    await settled();

    send("add a background");
    push(
      {
        type: "upsert",
        skeletons: [
          rect("sky", { width: 600, height: 400, x: -100, y: -100 }),
          rect("cat", { label: { text: "cat" } }),
          rect("dog", { x: 200 }),
        ],
      },
      { type: "done" },
    );
    await settled();
    const order = h.elements
      .filter((element) => !element.isDeleted)
      .map((element) => element.id);
    expect(order.indexOf("sky")).toBeLessThan(order.indexOf("cat"));
    expect(order.indexOf("sky")).toBeLessThan(order.indexOf("dog"));
  });

  it("hands only valid fractional indices to the scene", async () => {
    const { controller, push, send, settled } = await setup();
    const invalid: unknown[] = [];
    const updateScene = h.app.api.updateScene;
    vi.spyOn(h.app.api, "updateScene").mockImplementation((data) => {
      if (data.elements) {
        try {
          validateFractionalIndices(data.elements as any, {
            shouldThrow: true,
            includeBoundTextValidation: true,
            ignoreLogs: true,
          });
        } catch (error) {
          invalid.push(error);
        }
      }
      return updateScene(data);
    });

    send("draw");
    push(
      { type: "upsert", skeletons: [rect("a", { label: { text: "A" } })] },
      {
        type: "upsert",
        skeletons: [rect("a", { label: { text: "A" } }), rect("b", { x: 200 })],
      },
      { type: "done" },
    );
    await settled();
    send("more");
    push(
      {
        type: "upsert",
        skeletons: [rect("bg"), rect("a", { label: { text: "A!" } })],
      },
      {
        type: "error",
        error: { code: "PROVIDER", message: "x", retryable: true },
      },
    );
    await settled();
    const chat = controller.getActiveChat()!;
    controller.insertCopy(chat.messages[1].id);
    controller.undoTurn(chat.messages[3].id);

    expect(invalid).toEqual([]);
  });

  it("keeps edits made during a generation to parts of the drawing it didn't touch", async () => {
    const { push, send, settled } = await setup();
    send("draw");
    push(
      { type: "upsert", skeletons: [rect("a"), rect("b", { x: 200 })] },
      { type: "done" },
    );
    await settled();

    send("make a blue");
    push({
      type: "upsert",
      skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
    });
    await waitFor(() => expect(el("a")!.backgroundColor).toBe("#a5d8ff"));
    // meanwhile, someone recolors "b" (not re-emitted yet)
    API.updateScene({
      elements: h.elements.map((element) =>
        element.id === "b"
          ? newElementWith(element, { backgroundColor: "#ffec99" })
          : element,
      ),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    push({
      type: "error",
      error: { code: "PROVIDER", message: "x", retryable: true },
    });
    await settled();
    expect(el("a")!.backgroundColor).toBe("#a5d8ff");
    expect(el("b")!.backgroundColor).toBe("#ffec99");
  });
  it("drawing something else while it streams stays a separate undo entry, even when a paint lands mid-drag", async () => {
    const { push, send, settled } = await setup();
    const undoBefore = API.getUndoStack().length;
    send("draw");
    push({ type: "upsert", skeletons: [rect("a")] });
    await waitFor(() => expect(el("a")).toBeDefined());

    UI.clickTool("rectangle");
    mouse.reset();
    mouse.down(10, 10);
    const viewport = () => [
      h.state.zoom.value,
      h.state.scrollX,
      h.state.scrollY,
    ];
    const atPointerDown = viewport();
    mouse.move(50, 40);
    // a paint lands while the user is still dragging: the camera must not
    // move under the drag (it would distort the rectangle)
    push({ type: "upsert", skeletons: [rect("b", { x: 200 })] });
    await waitFor(() => expect(el("b")).toBeDefined());
    mouse.move(50, 40);
    mouse.up();
    expect(viewport()).toEqual(atPointerDown);
    const drawn = h.elements.find(
      (element) => !element.customData?.[TTA_GENERATION_KEY],
    )!;
    expect(drawn.width * h.state.zoom.value).toBeCloseTo(100);
    expect(drawn.height * h.state.zoom.value).toBeCloseTo(80);

    push(
      { type: "upsert", skeletons: [rect("c", { x: 400 })] },
      { type: "done" },
    );
    await settled();
    // the user's rectangle stays above the drawing, which kept its z-range
    expect(h.elements.at(-1)!.id).toBe(drawn.id);
    expect(API.getUndoStack().length).toBe(undoBefore + 2);

    Keyboard.undo(); // the generation
    expect([el("a"), el("b"), el("c")]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(el(drawn.id)).toBeDefined();
    Keyboard.undo(); // the user's rectangle
    expect(el(drawn.id)).toBeUndefined();
    Keyboard.redo();
    Keyboard.redo();
    expect(el(drawn.id)).toBeDefined();
    expect(el("c")).toBeDefined();
  });

  it("remote updates during a generation stay out of the local history", async () => {
    const { push, send, settled } = await setup();
    send("draw");
    push(
      { type: "upsert", skeletons: [rect("a"), rect("b", { x: 200 })] },
      { type: "done" },
    );
    await settled();
    const undoBefore = API.getUndoStack().length;

    send("make a blue");
    push({
      type: "upsert",
      skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
    });
    await waitFor(() => expect(el("a")!.backgroundColor).toBe("#a5d8ff"));
    // a collaborator adds an element — applied the way Collab applies
    // remote scene updates
    API.updateScene({
      elements: [
        ...h.app.scene.getElementsIncludingDeleted(),
        API.createElement({ type: "ellipse", id: "remote", x: -500 }),
      ],
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    push(
      {
        type: "upsert",
        skeletons: [
          rect("a", { backgroundColor: "#a5d8ff" }),
          rect("b", { x: 200 }),
        ],
      },
      { type: "done" },
    );
    await settled();
    expect(API.getUndoStack().length).toBe(undoBefore + 1);

    Keyboard.undo();
    expect(el("a")!.backgroundColor).not.toBe("#a5d8ff");
    expect(el("remote")).toBeDefined();
    Keyboard.redo();
    expect(el("a")!.backgroundColor).toBe("#a5d8ff");
    expect(el("remote")).toBeDefined();
  });
  it("a follow-up leaves duplicates of the drawing alone", async () => {
    const { push, send, settled } = await setup();
    send("draw");
    push(
      { type: "upsert", skeletons: [rect("a"), rect("b", { x: 200 })] },
      { type: "done" },
    );
    await settled();
    // the result is selected after done → duplicate it
    Keyboard.withModifierKeys({ ctrl: true }, () => Keyboard.keyPress("d"));
    const duplicates = h.elements.filter(
      (element) => !["a", "b"].includes(element.id),
    );
    expect(duplicates).toHaveLength(2);

    send("make it blue");
    push(
      {
        type: "upsert",
        skeletons: [
          rect("a", { backgroundColor: "#a5d8ff" }),
          rect("b", { x: 200, backgroundColor: "#a5d8ff" }),
        ],
      },
      { type: "done" },
    );
    await settled();
    for (const duplicate of duplicates) {
      expect(el(duplicate.id)).toBeDefined();
    }
  });

  it("elements a superseded attempt drew stay part of the drawing", async () => {
    const { controller, push, send, settled } = await setup();
    send("draw");
    push(
      { type: "upsert", skeletons: [rect("a"), rect("b", { x: 200 })] },
      { type: "done" },
    );
    await settled();
    const first = getLatestAssistant(controller.getActiveChat())!;

    // regenerate, stopped after re-emitting only "a": "b" stays visible
    controller.retry(first.id);
    push({
      type: "upsert",
      skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
    });
    await waitFor(() => expect(el("a")!.backgroundColor).toBe("#a5d8ff"));
    controller.stop();
    await settled();
    expect(el("b")).toBeDefined();

    // …and a follow-up that drops "b" removes it (it's still a member)
    send("only a");
    push(
      {
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
      },
      { type: "done" },
    );
    await settled();
    expect(el("a")).toBeDefined();
    expect(el("b")).toBeUndefined();
  });

  it("a follow-up builds on the version on the canvas, also after an undo", async () => {
    const { controller, requests, push, send, settled } = await setup();
    send("draw");
    push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
    await settled();
    const first = getLatestAssistant(controller.getActiveChat())!;

    send("make it blue");
    push(
      {
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
      },
      { type: "done" },
    );
    await settled();
    expect(requests[0]).not.toHaveProperty("base");
    expect(requests[0]).not.toHaveProperty("canvas");
    expect(requests[0].title).toBe("draw");
    expect(requests[1].base).toBe(first.id);
    expect(requests[1]).not.toHaveProperty("title");
    // the drawing as it was when the follow-up was sent
    expect(requests[1].canvas).toEqual({
      elements: [
        expect.objectContaining({
          id: "a",
          type: "rectangle",
          backgroundColor: "transparent",
        }),
      ],
    });

    Keyboard.undo();
    expect(el("a")!.backgroundColor).not.toBe("#a5d8ff");
    send("make it red");
    expect(requests[2].base).toBe(first.id);
    controller.stop();
    await settled();
  });

  it("a follow-up keeps the drawing in place when the user moved just one shape", async () => {
    const { push, send, settled } = await setup();
    send("draw");
    push(
      {
        type: "upsert",
        skeletons: [rect("a"), rect("b", { x: 200 }), rect("c", { x: 400 })],
      },
      { type: "done" },
    );
    await settled();
    const before = { b: el("b")!.x, c: el("c")!.x };
    API.updateScene({
      elements: h.elements.map((element) =>
        element.id === "a"
          ? newElementWith(element, { x: element.x + 500 })
          : element,
      ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });

    send("make it blue");
    push(
      {
        type: "upsert",
        skeletons: [
          rect("a", { backgroundColor: "#a5d8ff" }),
          rect("b", { x: 200, backgroundColor: "#a5d8ff" }),
          rect("c", { x: 400, backgroundColor: "#a5d8ff" }),
        ],
      },
      { type: "done" },
    );
    await settled();
    // aligned on the majority, not on the first shared shape ("a")
    expect(el("b")!.x).toBe(before.b);
    expect(el("c")!.x).toBe(before.c);
  });

  it("a replace result takes the old drawing's place and removes it in one undo step", async () => {
    const { push, send, settled } = await setup();
    send("draw");
    push(
      { type: "upsert", skeletons: [rect("a", { x: 100, y: 50 })] },
      { type: "done" },
    );
    await settled();
    const old = { x: el("a")!.x, y: el("a")!.y };
    const undoBefore = API.getUndoStack().length;

    send("start over");
    push(
      { type: "start", placement: "replace" },
      { type: "upsert", skeletons: [rect("n1"), rect("n2", { x: 200 })] },
      { type: "done" },
    );
    await settled();
    expect(el("a")).toBeUndefined();
    expect(el("n1")).toMatchObject({ x: old.x, y: old.y });
    expect(API.getUndoStack().length).toBe(undoBefore + 1);

    Keyboard.undo();
    expect(el("a")).toBeDefined();
    expect(el("n1")).toBeUndefined();
  });

  it("deleting a chat lets the transport forget it", async () => {
    const { controller, push, send, settled } = await setup();
    const forgetChat = vi.fn(async () => {});
    controller.setTransport({
      ...(controller as any).transport,
      forgetChat,
    });
    send("draw");
    push(
      { type: "meta", chat: { server: "c1" } },
      { type: "upsert", skeletons: [rect("a")] },
      { type: "done" },
    );
    await settled();
    const chatId = controller.getActiveChat()!.id;
    controller.deleteChat(chatId);
    expect(forgetChat).toHaveBeenCalledWith({
      chatId,
      chatMeta: { server: "c1" },
    });
  });
  it("previews carry the transient draft marker; committed states, copies and files never do", async () => {
    const { push, send, settled } = await setup();
    send("draw");
    push({ type: "upsert", skeletons: [rect("a"), rect("b", { x: 200 })] });
    await waitFor(() => expect(el("a")).toBeDefined());
    expect(isTTADraftElement(el("a")!)).toBe(true);

    // a copy made mid-stream is the user's own element
    API.setSelectedElements([el("a")!]);
    Keyboard.withModifierKeys({ ctrl: true }, () => Keyboard.keyPress("d"));
    const copy = h.elements.find(
      (element) => !["a", "b"].includes(element.id),
    )!;
    expect(copy).toBeDefined();
    expect(isTTADraftElement(copy)).toBe(false);
    // …and so is a file
    const file = JSON.parse(serializeAsJSON(h.elements, h.state, {}, "local"));
    expect(
      file.elements.some((element: any) => element.customData?.ttaDraft),
    ).toBe(false);

    push({ type: "done" });
    await settled();
    const marked = () =>
      h.app.scene
        .getElementsIncludingDeleted()
        .filter((element) => element.customData?.ttaDraft);
    expect(marked()).toEqual([]);
    Keyboard.undo();
    expect(marked()).toEqual([]);
    Keyboard.redo();
    expect(marked()).toEqual([]);
  });
  it("saves granularly: chat fields and changed messages only, deletes on undo-turn", async () => {
    const { controller, storage, push, send, settled } = await setup();
    send("draw");
    push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
    await settled();
    send("make it blue");
    push(
      {
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
      },
      { type: "done" },
    );
    await settled();
    const chatId = controller.getActiveChat()!.id;
    await waitFor(() =>
      expect(storage.db.get(chatId)!.messages).toHaveLength(4),
    );
    expect(storage.db.get(chatId)!.messages[3]).toMatchObject({
      status: { kind: "done" },
      result: { v: 1, kind: "generate" },
    });

    vi.mocked(storage.saveChat).mockClear();
    vi.mocked(storage.saveMessage).mockClear();
    controller.renameChat(chatId, "renamed");
    await waitFor(() => expect(storage.saveChat).toHaveBeenCalledTimes(1));
    expect(storage.saveMessage).not.toHaveBeenCalled();
    expect(storage.db.get(chatId)!.title).toBe("renamed");

    const latest = getLatestAssistant(controller.getActiveChat())!;
    controller.undoTurn(latest.id);
    await waitFor(() => expect(storage.deleteMessage).toHaveBeenCalledTimes(2));
    expect(storage.db.get(chatId)!.messages).toHaveLength(2);
  });

  it("a storage swap starts over from the new storage", async () => {
    const { controller } = await setup();
    await controller.ensureHydrated();
    expect(controller.getSnapshot().chats).toEqual([]);
    const other = createTestStorage([
      {
        id: "other",
        title: "elsewhere",
        createdAt: 1,
        updatedAt: 1,
        messages: [],
      },
    ]);
    controller.setStorage(other);
    await waitFor(() =>
      expect(controller.getSnapshot().chats.map((chat) => chat.id)).toEqual([
        "other",
      ]),
    );
  });
  it("a follow-up follows the moved drawing when labels come as separate bound text (v1 server)", async () => {
    const { push, send, settled } = await setup();
    // the v1 server sends labels as text elements bound to their container
    const boxed = (id: string, x: number, backgroundColor = "transparent") => [
      rect(id, {
        x,
        y: 63,
        backgroundColor,
        boundElements: [{ type: "text", id: `${id}-t` }],
      }),
      {
        type: "text",
        id: `${id}-t`,
        x: x + 60,
        y: 90,
        text: id.toUpperCase(),
        containerId: id,
        textAlign: "center",
        verticalAlign: "middle",
      } as TTASkeleton,
    ];
    send("draw");
    push(
      {
        type: "upsert",
        skeletons: [...boxed("a", 40), ...boxed("b", 250), ...boxed("c", 480)],
      },
      { type: "done" },
    );
    await settled();
    const moved = { x: el("a")!.x, y: el("a")!.y - 1000 };
    API.updateScene({
      elements: h.elements.map((element) =>
        newElementWith(element, { y: element.y - 1000 }),
      ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });

    send("make the boxes blue");
    push(
      {
        type: "upsert",
        skeletons: [
          ...boxed("a", 40, "#a5d8ff"),
          ...boxed("b", 250, "#a5d8ff"),
          ...boxed("c", 480, "#a5d8ff"),
        ],
      },
      { type: "done" },
    );
    await settled();
    expect(el("a")!.backgroundColor).toBe("#a5d8ff");
    expect(el("a")!.x).toBeCloseTo(moved.x);
    expect(el("a")!.y).toBeCloseTo(moved.y);
  });
});
