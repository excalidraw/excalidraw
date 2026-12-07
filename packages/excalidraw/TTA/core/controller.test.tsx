import React from "react";
import { vi } from "vitest";

import { newElementWith, validateFractionalIndices } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import { Excalidraw } from "../../index";
import { serializeAsJSON } from "../../data/json";
import { API } from "../../tests/helpers/api";
import { Keyboard, Pointer, UI } from "../../tests/helpers/ui";
import { fireEvent, render, waitFor } from "../../tests/test-utils";

import { SAVE_RETRY_MS } from "./chatWriter";
import { TTAController, getLatestAssistant, getTurnNumber } from "./controller";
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
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("sending while a generation runs", () => {
    it("adds to the request of the turn being drawn, which starts over; what it drew stays until then", async () => {
      const { controller, requests, push, send, settled } = await setup();
      expect(send("draw a box")).toBe(true);
      push({ type: "upsert", skeletons: [rect("a")] });
      await waitFor(() => expect(el("a")).toBeDefined());
      const [prompt, attempt] = controller.getActiveChat()!.messages;

      expect(send("and make it red")).toBe(true);
      expect(controller.getSnapshot().composer.text).toBe("");
      // not a stop the user asked for (voice mode stays on over it)
      expect(controller.isBeingReplaced(attempt.id)).toBe(true);
      await waitFor(() => expect(requests).toHaveLength(2));
      expect(controller.isBeingReplaced(attempt.id)).toBe(false);

      // the same turn, asked again as a whole
      expect(requests[1]).toMatchObject({
        userMessageId: prompt.id,
        prompt: "draw a box\nand make it red",
        retry: { reason: "amended", replaces: attempt.id },
      });
      // the half-drawn attempt is still there while the new one thinks
      expect(el("a")).toBeDefined();

      push(
        {
          type: "upsert",
          skeletons: [rect("b", { backgroundColor: "#ffc9c9" })],
        },
        { type: "done" },
      );
      await settled();
      expect([el("a"), el("b")].map(Boolean)).toEqual([false, true]);
      expect(controller.getActiveChat()!.messages).toMatchObject([
        { role: "user", text: "draw a box\nand make it red" },
        { role: "assistant", superseded: true, status: { kind: "stopped" } },
        { role: "assistant", status: { kind: "done" } },
      ]);
    });

    it("is a no-op that keeps the input when the generation runs in another chat", async () => {
      const { controller, requests, push, send, settled } = await setup();
      expect(send("first")).toBe(true);
      controller.newChat();

      expect(send("second")).toBe(false);
      expect(controller.getSnapshot().composer.text).toBe("second");

      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();
      expect(requests).toHaveLength(1);
    });
  });

  describe("text attached to a prompt", () => {
    const table = "region,total\nEMEA,12\nAPAC,7";
    const pending = (controller: TTAController) =>
      controller.getSnapshot().composer.data;

    it("goes with the next prompt (alone, it is one) and stays with that message", async () => {
      const { controller, requests, push, send, storage, settled } =
        await setup();
      expect(controller.addData(table, "sales.csv")).toBe(true);
      expect(controller.send()).toBe(true);
      expect(pending(controller)).toEqual([]);
      expect(requests[0]).toMatchObject({
        prompt: "",
        title: "sales.csv",
        data: [{ name: "sales.csv", text: table }],
      });
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();

      // the next prompt has its own (the server keeps what the turns before
      // it had, for as long as it shows them to the model)
      expect(controller.send()).toBe(false);
      send("make it a bar chart");
      expect(requests[1]).not.toHaveProperty("data");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();

      const chat = controller.getActiveChat()!;
      expect(chat.messages[0]).toMatchObject({
        role: "user",
        text: "",
        data: [{ name: "sales.csv", text: table }],
      });
      expect(chat.messages[2]).not.toHaveProperty("data");
      await waitFor(() =>
        expect(storage.db.get(chat.id)!.messages[0]).toMatchObject({
          data: [{ name: "sales.csv", text: table }],
        }),
      );

      // a retry asks with what the prompt had
      push();
      controller.retry(chat.messages[3].id);
      expect(requests[2]).not.toHaveProperty("data");
    });

    it("goes with a spoken prompt too, and with what is added to a running turn", async () => {
      const { controller, requests, push } = await setup();
      controller.addData(table);
      controller.sendPrompt("make a table from this", { inputSource: "voice" });
      expect(requests[0].data).toEqual([{ text: table }]);
      expect(pending(controller)).toEqual([]);

      push({ type: "upsert", skeletons: [rect("a")] });
      await waitFor(() => expect(el("a")).toBeDefined());
      controller.addData("LATAM,3", "more.csv");
      expect(controller.send()).toBe(true);
      await waitFor(() => expect(requests).toHaveLength(2));
      expect(requests[1]).toMatchObject({
        prompt: "make a table from this",
        data: [{ text: table }, { name: "more.csv", text: "LATAM,3" }],
        retry: { reason: "amended" },
      });
    });

    it("is edited in the input, which gets its draft back", async () => {
      const { controller, requests } = await setup();
      controller.addData(table);
      controller.setComposerText("a draft");
      const { id } = pending(controller)[0];

      controller.editData(id);
      expect(controller.getSnapshot().composer.text).toBe(table);
      controller.setComposerText(`${table}\nLATAM,3`);
      // Enter ends the edit: nothing is sent
      expect(controller.send()).toBe(false);
      expect(requests).toHaveLength(0);
      expect(pending(controller)).toEqual([{ id, text: `${table}\nLATAM,3` }]);
      expect(controller.getSnapshot().composer).toMatchObject({
        text: "a draft",
        editing: null,
      });

      // cancelled: as it was. Emptied: removed
      controller.editData(id);
      controller.setComposerText("something else");
      controller.finishDataEdit(false);
      expect(pending(controller)[0].text).toBe(`${table}\nLATAM,3`);
      controller.editData(id);
      controller.setComposerText("  ");
      controller.finishDataEdit(true);
      expect(pending(controller)).toEqual([]);
    });

    it("has a limit per prompt, not per chat", async () => {
      const { controller, push, settled } = await setup();
      expect(controller.addData("x".repeat(20_000))).toBe(true);
      expect(controller.addData("y".repeat(5_000))).toBe(false);
      expect(controller.addData("y".repeat(4_000))).toBe(true);

      controller.send();
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();
      expect(controller.addData("z".repeat(24_000))).toBe(true);
    });
  });

  it("a spoken prompt takes what is waiting in the input: its images, and its text as attached text", async () => {
    const { controller, requests } = await setup();
    controller.setComposerText(" Repository,LOC\nOSS,263457 ");
    controller.addComposerImages([{ id: "i1", dataURL: "data:image/1" }], 4);
    // the gatekeeper is told, so "this" in the speech has something to mean
    expect(controller.getVoiceContext().attached).toEqual({
      images: 1,
      data: [{ chars: 25, preview: "Repository,LOC\nOSS,263457" }],
    });

    expect(
      controller.sendPrompt("make a table from this", {
        inputSource: "voice",
      }),
    ).toBe(true);
    expect(requests[0]).toMatchObject({
      prompt: "make a table from this",
      images: ["data:image/1"],
      data: [{ text: "Repository,LOC\nOSS,263457" }],
    });
    expect(controller.getSnapshot().composer).toMatchObject({
      text: "",
      images: [],
    });
    expect(controller.getActiveChat()!.messages[0]).toMatchObject({
      text: "make a table from this",
      data: [{ text: "Repository,LOC\nOSS,263457" }],
    });
  });

  it("text that doesn't fit with what is attached already stays in the input", async () => {
    const { controller, requests } = await setup();
    for (const name of ["a", "b", "c", "d"]) {
      controller.addData("x", name);
    }
    controller.setComposerText("one more");
    controller.sendPrompt("draw these", { inputSource: "voice" });
    expect(requests[0].data).toHaveLength(4);
    expect(controller.getSnapshot().composer.text).toBe("one more");
  });

  describe("a follow-up answered with a patch", () => {
    /** a finished drawing: "API" and "Queue", connected */
    const drawn = async () => {
      const ctx = await setup();
      ctx.controller.setEdits(true);
      ctx.send("draw");
      ctx.push(
        {
          type: "upsert",
          skeletons: [
            rect("api", { label: { text: "API" } }),
            rect("queue", { x: 240, label: { text: "Queue" } }),
            {
              type: "arrow",
              id: "link",
              x: 100,
              y: 30,
              start: { id: "api" },
              end: { id: "queue" },
            } as TTASkeleton,
          ],
        },
        { type: "done" },
      );
      await ctx.settled();
      return ctx;
    };

    it("says what is on the canvas, edits it in one undo step, and undoing the turn puts it back", async () => {
      const { controller, requests, push, send, settled } = await drawn();
      // the finished drawing is selected as a whole: that isn't a selection
      // to tell the server about
      expect(Object.keys(h.state.selectedElementIds)).toHaveLength(3);
      send("x");
      expect(requests[1].edit).toMatchObject({ labels: ["API", "Queue"] });
      expect(requests[1].edit!.selected).toBeUndefined();
      push({ type: "done" });
      await settled();
      controller.undoTurn(getLatestAssistant(controller.getActiveChat())!.id);
      requests.splice(1);

      API.setSelectedElements([el("queue")!]);
      const undoBefore = API.getUndoStack().length;
      send("make this red and add a cache next to the API");
      const { edit } = requests[1];
      expect(edit).toMatchObject({
        counts: { shapes: 2, arrows: 1, texts: 0, frames: 0, others: 0 },
        labels: ["API", "Queue"],
        selected: ["Queue"],
      });
      expect(edit!.view).toContain('<R id="queue" selected="true"');
      push(
        { type: "start", turn: 2 },
        {
          type: "patch",
          ops: [
            { op: "set", refs: ["queue"], attrs: { fill: "#ffc9c9" } },
            {
              op: "add",
              where: { near: "api", side: "below" },
              nodes: [
                {
                  tag: "R",
                  attrs: { id: "cache" },
                  children: [
                    { tag: "B", attrs: { text: "Cache" }, children: [] },
                  ],
                },
              ],
            },
          ],
        },
        { type: "done" },
      );
      await settled();

      expect(el("queue")!.backgroundColor).toBe("#ffc9c9");
      const chat = controller.getActiveChat()!;
      const turn = chat.messages[3];
      expect(turn).toMatchObject({
        role: "assistant",
        status: { kind: "done" },
        result: { v: 2, kind: "patch", changed: 1, removed: 0 },
      });
      const { added } = (turn as { result: { added: string[] } }).result;
      const cache = el(added[0])!;
      // below the API, and the drawing's from now on: tagged with its turn
      expect(cache.y).toBeGreaterThan(el("api")!.y + el("api")!.height);
      expect(cache.customData?.[TTA_GENERATION_KEY]).toBe(chat.messages[1].id);
      expect(API.getUndoStack().length).toBe(undoBefore + 1);
      expect(() =>
        validateFractionalIndices(h.app.scene.getElementsIncludingDeleted(), {
          shouldThrow: true,
          includeBoundTextValidation: true,
          ignoreLogs: true,
        }),
      ).not.toThrow();

      // the next request builds on the same drawing turn, and reads the edit
      send("and make the cache green");
      expect(requests[2].base).toBe(chat.messages[1].id);
      expect(requests[2].edit!.view).toContain('<B text="Cache" />');
      push({
        type: "error",
        error: { code: "PROVIDER", message: "x", retryable: true },
      });
      await settled();
      controller.undoTurn(getLatestAssistant(controller.getActiveChat())!.id);

      controller.undoTurn(turn.id);
      expect(el("queue")!.backgroundColor).toBe("transparent");
      expect(el(added[0])).toBeUndefined();
      expect(controller.getActiveChat()!.messages).toHaveLength(2);
    });

    it("a turn that is taken back before it changed anything leaves earlier edits alone", async () => {
      const { controller, push, send, settled, requests } = await drawn();
      send("make the queue red");
      push(
        {
          type: "patch",
          ops: [{ op: "set", refs: ["queue"], attrs: { fill: "#ffc9c9" } }],
        },
        { type: "done" },
      );
      await settled();
      expect(el("queue")!.backgroundColor).toBe("#ffc9c9");

      // voice: the next prompt went out before the sentence was finished, so
      // it is stopped and sent again whole
      send("and the api");
      await controller.replaceLatestTurn("and the api should be blue");
      expect(requests.at(-1)!.prompt).toBe("and the api should be blue");
      expect(controller.getActiveChat()!.messages.map((m) => m.role)).toEqual([
        "user",
        "assistant",
        "user",
        "assistant",
        "user",
        "assistant",
      ]);
      // the edit before it is still there, on the canvas and in what is sent
      expect(el("queue")!.backgroundColor).toBe("#ffc9c9");
      expect(requests.at(-1)!.edit!.view).toContain('fill="#ffc9c9"');
      push({ type: "done" });
      await settled();

      // and a turn that failed with nothing drawn, undone
      send("x");
      push({
        type: "error",
        error: { code: "PROVIDER", message: "x", retryable: true },
      });
      await settled();
      controller.undoTurn(getLatestAssistant(controller.getActiveChat())!.id);
      expect(el("queue")!.backgroundColor).toBe("#ffc9c9");
    });

    it("a retry starts from the drawing as it was before the edit", async () => {
      const { controller, requests, push, send, settled } = await drawn();
      send("make the queue red");
      push(
        {
          type: "patch",
          ops: [{ op: "set", refs: ["queue"], attrs: { fill: "#ffc9c9" } }],
        },
        { type: "done" },
      );
      await settled();
      expect(el("queue")!.backgroundColor).toBe("#ffc9c9");

      controller.retry(getLatestAssistant(controller.getActiveChat())!.id);
      expect(el("queue")!.backgroundColor).toBe("transparent");
      expect(requests[2].retry?.reason).toBe("user_not_happy");
      expect(requests[2].edit!.view).not.toContain("#ffc9c9");
      push({ type: "done" });
      await settled();
    });

    it("changes what is written in a table cell through the cell", async () => {
      const ctx = await setup();
      ctx.controller.setEdits(true);
      // two rows of two cells, each with its text standing in it (as tables are drawn)
      const cell = (id: string, x: number, y: number, text: string) => [
        rect(id, { x, y, width: 120, height: 40 }),
        {
          type: "text",
          id: `${id}-text`,
          x: x + 10,
          y: y + 10,
          text,
        } as TTASkeleton,
      ];
      ctx.send("draw a table");
      ctx.push(
        {
          type: "upsert",
          skeletons: [
            ...cell("a", 0, 0, "Name"),
            ...cell("b", 120, 0, "Status"),
            ...cell("c", 0, 40, "Edits"),
            ...cell("d", 120, 40, "Done"),
          ],
        },
        { type: "done" },
      );
      await ctx.settled();

      ctx.send("set the second column in the code font and say Shipped");
      const { view } = ctx.requests[1].edit!;
      expect(view).toContain('<R id="c2-2"');
      expect(view).toContain('<B text="Done" />');
      expect(view).not.toContain("<T ");
      ctx.push(
        {
          type: "patch",
          ops: [
            { op: "set", refs: ["c1-2", "c2-2"], attrs: { family: "code" } },
            { op: "set", refs: ["c2-2"], attrs: { text: "Shipped" } },
          ],
        },
        { type: "done" },
      );
      await ctx.settled();
      expect(getLatestAssistant(ctx.controller.getActiveChat())).toMatchObject({
        status: { kind: "done" },
      });
      expect(el("b-text")).toMatchObject({ fontFamily: 8, text: "Status" });
      expect(el("d-text")).toMatchObject({ fontFamily: 8, text: "Shipped" });
      expect(el("a-text")).toMatchObject({ fontFamily: 5 });
    });

    it("an answer that asks for what is there already is a turn that changed nothing", async () => {
      const { controller, push, send, settled } = await drawn();
      const undoBefore = API.getUndoStack().length;
      send("the queue should have no fill");
      push(
        {
          type: "patch",
          ops: [{ op: "set", refs: ["queue"], attrs: { fill: "" } }],
        },
        { type: "done" },
      );
      await settled();
      expect(getLatestAssistant(controller.getActiveChat())).toMatchObject({
        status: { kind: "done" },
        result: { v: 2, kind: "patch", added: [], changed: 0, removed: 0 },
      });
      expect(API.getUndoStack().length).toBe(undoBefore);
    });

    it("an empty patch is a turn that changed nothing, not a failure", async () => {
      const { controller, push, send, settled } = await drawn();
      const undoBefore = API.getUndoStack().length;
      send("keep it as it is");
      push({ type: "patch", ops: [] }, { type: "done" });
      await settled();
      expect(getLatestAssistant(controller.getActiveChat())).toMatchObject({
        status: { kind: "done" },
        result: { v: 2, kind: "patch", added: [], changed: 0, removed: 0 },
      });
      expect(API.getUndoStack().length).toBe(undoBefore);
      // voice is told: the same thing said again is then a request, not chatter
      expect(controller.getVoiceContext()).toMatchObject({
        recentPrompts: ["draw", "keep it as it is"],
        lastResult: "unchanged",
      });
      send("make the queue red");
      push(
        {
          type: "patch",
          ops: [{ op: "set", refs: ["queue"], attrs: { fill: "#ffc9c9" } }],
        },
        { type: "done" },
      );
      await settled();
      expect(controller.getVoiceContext().lastResult).toBeUndefined();
    });

    it("a patch that can't be carried out leaves the canvas alone, and the request is drawn instead", async () => {
      const { controller, requests, push, send, settled } = await drawn();
      const undoBefore = API.getUndoStack().length;
      send("make the database red");
      const sent = requests.length;
      push(
        {
          type: "patch",
          ops: [{ op: "set", refs: ["database"], attrs: { fill: "#ffc9c9" } }],
        },
        { type: "done" },
      );
      // the same request goes out again, as an attempt the server draws
      await waitFor(() => expect(requests).toHaveLength(sent + 1));
      expect(API.getUndoStack().length).toBe(undoBefore);
      const chat = controller.getActiveChat()!;
      const failed = chat.messages.find(
        (message) =>
          message.role === "assistant" && message.status.kind === "error",
      )!;
      expect(failed).toMatchObject({
        superseded: true,
        status: { error: { code: "INVALID_OUTPUT" } },
      });
      expect(requests).toHaveLength(sent + 1);
      expect(requests.at(-1)).toMatchObject({
        prompt: "make the database red",
        retry: { reason: "generation_error", replaces: failed.id },
      });
      expect(getLatestAssistant(chat)).toMatchObject({
        status: { kind: "streaming" },
      });
      push({ type: "done" });
      await settled();
    });

    it("sends no edit context when edits are off", async () => {
      const { controller, requests, send } = await drawn();
      controller.setEdits(false);
      send("make the queue red");
      expect(requests[1].edit).toBeUndefined();
    });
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

  it("a spoken turn, or a spoken undo, leaves the drawing unselected and the user's own selection alone", async () => {
    const { controller, push, send, settled } = await setup();
    send("draw");
    push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
    await settled();
    expect(h.state.selectedElementIds).toEqual({ a: true });

    const mine = API.createElement({ type: "rectangle", id: "mine", x: 500 });
    API.setElements([...h.elements, mine]);
    API.setSelectedElements([el("a")!, mine]);

    controller.sendPrompt("make it blue", { inputSource: "voice" });
    push(
      {
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
      },
      { type: "done" },
    );
    await settled();
    expect(el("a")!.backgroundColor).toBe("#a5d8ff");
    expect(h.state.selectedElementIds).toEqual({ mine: true });

    API.setSelectedElements([el("a")!, mine]);
    await waitFor(() =>
      expect(h.state.selectedElementIds).toEqual({ a: true, mine: true }),
    );
    controller.undoLatestTurn({ select: false });
    expect(el("a")!.backgroundColor).not.toBe("#a5d8ff");
    await waitFor(() =>
      expect(h.state.selectedElementIds).toEqual({ mine: true }),
    );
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

  describe("a follow-up on an attempt that never finished", () => {
    /** a finished drawing of a, b, c, then a follow-up that fails midway */
    const failedFollowUp = async () => {
      const ctx = await setup();
      ctx.send("draw");
      ctx.push(
        {
          type: "upsert",
          skeletons: [rect("a"), rect("b", { x: 200 }), rect("c", { x: 400 })],
        },
        { type: "done" },
      );
      await ctx.settled();
      ctx.send("make it blue and add one");
      ctx.push(
        {
          type: "upsert",
          skeletons: [
            rect("a", { backgroundColor: "#a5d8ff" }),
            rect("d", { x: 600 }),
          ],
        },
        {
          type: "error",
          error: { code: "INTERRUPTED", message: "cut", retryable: true },
        },
      );
      await ctx.settled();
      expect(el("a")!.backgroundColor).toBe("#a5d8ff");
      expect(el("d")).toBeDefined();
      return ctx;
    };

    it("with the first content, shows the last finished version instead of what the attempt left", async () => {
      const { controller, push, send, settled, requests } =
        await failedFollowUp();

      send("add a title");
      // nothing has arrived yet: the canvas is as the attempt left it
      expect(el("a")!.backgroundColor).toBe("#a5d8ff");
      expect(el("d")).toBeDefined();
      // the request names the attempt: the server decides what to build on
      const failed = controller.getActiveChat()!.messages[3];
      expect(requests.at(-1)!.base).toBe(failed.id);

      push({ type: "upsert", skeletons: [rect("t", { y: -80 })] });
      await waitFor(() => expect(el("t")).toBeDefined());
      expect(el("a")!.backgroundColor).not.toBe("#a5d8ff");
      expect(el("d")).toBeUndefined();
      expect(["b", "c"].map((id) => Boolean(el(id)))).toEqual([true, true]);

      push(
        {
          type: "upsert",
          skeletons: [rect("a"), rect("b", { x: 200 })],
        },
        { type: "done" },
      );
      await settled();
      expect(["a", "b", "c", "d", "t"].map((id) => Boolean(el(id)))).toEqual([
        true,
        true,
        false,
        false,
        true,
      ]);
      expect(el("a")!.backgroundColor).not.toBe("#a5d8ff");

      // one step back: the canvas as it was before this turn
      Keyboard.undo();
      expect(el("a")!.backgroundColor).toBe("#a5d8ff");
      expect(["c", "d", "t"].map((id) => Boolean(el(id)))).toEqual([
        true,
        true,
        false,
      ]);
    });

    it("keeps that version, not the attempt, when it is stopped itself", async () => {
      const { controller, push, send, settled } = await failedFollowUp();

      send("add a title");
      push({ type: "upsert", skeletons: [rect("t", { y: -80 })] });
      await waitFor(() => expect(el("t")).toBeDefined());
      controller.stop();
      await settled();

      expect(["a", "b", "c", "d", "t"].map((id) => Boolean(el(id)))).toEqual([
        true,
        true,
        true,
        false,
        true,
      ]);
      expect(el("a")!.backgroundColor).not.toBe("#a5d8ff");
      const stopped = controller.getActiveChat()!.messages.at(-1)!;
      expect(el("a")!.customData?.[TTA_GENERATION_KEY]).toBe(stopped.id);
      expect(isTTADraftElement(el("a")!)).toBe(false);
    });

    it("leaves the attempt where it is when the follow-up produces nothing", async () => {
      const { push, send, settled } = await failedFollowUp();
      const undoBefore = API.getUndoStack().length;

      send("add a title");
      push({
        type: "error",
        error: { code: "PROVIDER", message: "down", retryable: true },
      });
      await settled();

      expect(el("a")!.backgroundColor).toBe("#a5d8ff");
      expect(el("d")).toBeDefined();
      expect(API.getUndoStack().length).toBe(undoBefore);
    });

    it("clears the canvas of a drawing that never had a finished version", async () => {
      const { controller, push, send, settled } = await setup();
      send("draw");
      push({ type: "upsert", skeletons: [rect("a"), rect("b", { x: 200 })] });
      await waitFor(() => expect(el("b")).toBeDefined());
      controller.stop();
      await settled();
      expect(["a", "b"].map((id) => Boolean(el(id)))).toEqual([true, true]);

      send("and make it green");
      expect(["a", "b"].map((id) => Boolean(el(id)))).toEqual([true, true]);

      push({ type: "upsert", skeletons: [rect("x", { y: 200 })] });
      await waitFor(() => expect(el("x")).toBeDefined());
      expect(["a", "b"].map((id) => Boolean(el(id)))).toEqual([false, false]);

      push(
        {
          type: "upsert",
          skeletons: [rect("a", { backgroundColor: "#b2f2bb" })],
        },
        { type: "remove", ids: ["x"] },
        { type: "done" },
      );
      await settled();
      expect(el("a")!.backgroundColor).toBe("#b2f2bb");
      expect(el("b")).toBeUndefined();
    });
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

  describe("replacing the latest turn (a sentence that went out unfinished)", () => {
    const userTexts = (controller: TTAController) =>
      controller
        .getActiveChat()!
        .messages.flatMap((message) =>
          message.role === "user" ? [message.text] : [],
        );

    it("while it runs: the chat shows only the whole sentence", async () => {
      const { controller, push, send, settled, requests } = await setup();
      send("draw");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();

      controller.sendPrompt("make it green");
      push({
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#b2f2bb" })],
      });
      await vi.waitFor(() => expect(el("a")!.backgroundColor).toBe("#b2f2bb"));

      const replaced = controller.replaceLatestTurn("make it green background");
      expect(await replaced).toBe(true);
      push(
        {
          type: "upsert",
          skeletons: [rect("a", { backgroundColor: "#d3f9d8" })],
        },
        { type: "done" },
      );
      await settled();
      expect(userTexts(controller)).toEqual([
        "draw",
        "make it green background",
      ]);
      expect(controller.getActiveChat()!.messages).toHaveLength(4);
      expect(el("a")!.backgroundColor).toBe("#d3f9d8");
      // built on the version before the replaced turn
      expect(requests.at(-1)!.history).toEqual([{ prompt: "draw" }]);
    });

    it("after it finished: its result leaves the canvas too, and a first turn keeps its chat", async () => {
      const { controller, push, settled } = await setup();
      controller.sendPrompt("draw a box");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();
      const chatId = controller.getActiveChat()!.id;

      expect(
        await controller.replaceLatestTurn("draw a box with a label"),
      ).toBe(true);
      expect(el("a")).toBeUndefined();
      push({ type: "upsert", skeletons: [rect("b")] }, { type: "done" });
      await settled();
      expect(controller.getActiveChat()!.id).toBe(chatId);
      expect(userTexts(controller)).toEqual(["draw a box with a label"]);
      expect(el("b")).toBeDefined();
    });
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

  it("a spent quota lapses at its reset time, so the next send asks the server again", async () => {
    const { controller, push, send, settled } = await setup();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    send("draw");
    push(
      {
        type: "quota",
        quota: { limit: 20, remaining: 0, resetAt: Date.now() + 60_000 },
      },
      { type: "upsert", skeletons: [rect("a")] },
      { type: "done" },
    );
    await settled();
    expect(send("again")).toBe(false);

    vi.advanceTimersByTime(59_000);
    expect(controller.getSnapshot().quota).not.toBe(null);
    vi.advanceTimersByTime(1_000);
    expect(controller.getSnapshot().quota).toBe(null);
    expect(send("again")).toBe(true);
  });

  describe("saving", () => {
    /** makes the first write that matches fail, like a storage that is briefly away */
    const failOnce = (
      storage: ReturnType<typeof createTestStorage>,
      matches: (message: TTAMessage) => boolean,
    ) => {
      const saveMessage = vi.mocked(storage.saveMessage);
      const save = saveMessage.getMockImplementation()!;
      const state = { failed: false };
      saveMessage.mockImplementation(async (chatId, message) => {
        if (!state.failed && matches(message)) {
          state.failed = true;
          throw new Error("offline");
        }
        return save(chatId, message);
      });
      return state;
    };
    const isDone = (message: TTAMessage) =>
      message.role === "assistant" && message.status.kind === "done";
    const stored = (
      storage: ReturnType<typeof createTestStorage>,
      chatId: string,
    ) => storage.db.get(chatId)?.messages ?? [];

    it("tries a failed save again by itself", async () => {
      const { controller, push, send, settled, storage } = await setup();
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const failure = failOnce(storage, isDone);
      send("draw");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();
      await waitFor(() => expect(failure.failed).toBe(true));
      const chatId = controller.getSnapshot().activeChatId!;
      expect(stored(storage, chatId).some(isDone)).toBe(false);

      // nothing else happens to the chat. (The fake clock also follows the
      // real one, so "not yet" is checked a second short of the retry.)
      vi.advanceTimersByTime(SAVE_RETRY_MS - 1_000);
      await Promise.resolve();
      expect(stored(storage, chatId).some(isDone)).toBe(false);
      vi.advanceTimersByTime(1_000);
      await waitFor(() =>
        expect(stored(storage, chatId).some(isDone)).toBe(true),
      );
    });

    it("undoing a turn whose last save failed leaves nothing of it in storage", async () => {
      const { controller, push, send, settled, storage } = await setup();
      send("draw");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();
      const chatId = controller.getSnapshot().activeChatId!;
      await waitFor(() => expect(stored(storage, chatId)).toHaveLength(2));

      // the second answer is stored while it streams, but not once it is done
      const failure = failOnce(storage, isDone);
      send("make it blue");
      push({
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#a5d8ff" })],
      });
      await waitFor(() => expect(stored(storage, chatId)).toHaveLength(4));
      push({ type: "done" });
      await settled();
      await waitFor(() => expect(failure.failed).toBe(true));

      controller.undoTurn(getLatestAssistant(controller.getActiveChat())!.id);
      await waitFor(() => expect(stored(storage, chatId)).toHaveLength(2));
      expect(stored(storage, chatId).map((message) => message.role)).toEqual([
        "user",
        "assistant",
      ]);
    });

    it("keeps messages in order when an earlier write failed", async () => {
      const { controller, push, send, settled, storage } = await setup();
      const failure = failOnce(storage, (message) => message.role === "user");
      send("draw");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();
      await waitFor(() => expect(failure.failed).toBe(true));
      const chatId = controller.getSnapshot().activeChatId!;

      // the next save of the chat carries what is missing, first things first
      controller.renameChat(chatId, "Renamed");
      await waitFor(() => expect(stored(storage, chatId)).toHaveLength(2));
      expect(stored(storage, chatId).map((message) => message.role)).toEqual([
        "user",
        "assistant",
      ]);
    });

    it("a change still unsaved when the storage is swapped reaches the storage it belongs to", async () => {
      const { controller, push, send, settled, storage } = await setup();
      vi.useFakeTimers({ shouldAdvanceTime: true });
      send("draw");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();
      const chatId = controller.getSnapshot().activeChatId!;
      await waitFor(() => expect(stored(storage, chatId)).toHaveLength(2));

      // the old storage is away for the first attempt
      const saveChat = vi.mocked(storage.saveChat);
      const save = saveChat.getMockImplementation()!;
      saveChat.mockImplementationOnce(async () => {
        throw new Error("offline");
      });
      saveChat.mockImplementation(save);
      controller.renameChat(chatId, "Renamed");
      const other = createTestStorage();
      controller.setStorage(other);
      await waitFor(() => expect(saveChat).toHaveBeenCalled());
      expect(storage.db.get(chatId)!.title).not.toBe("Renamed");

      vi.advanceTimersByTime(SAVE_RETRY_MS);
      await waitFor(() =>
        expect(storage.db.get(chatId)!.title).toBe("Renamed"),
      );
      expect(other.db.size).toBe(0);
    });
  });

  it("a turn restored with nothing in it offers no retry", async () => {
    const chat: TTAChat = {
      id: "chat",
      title: "",
      createdAt: 1,
      updatedAt: 1,
      messages: [
        // a host that doesn't keep prompt images restores an image-only turn
        // like this
        { role: "user", id: "u", createdAt: 1, text: "" },
        {
          role: "assistant",
          id: "a",
          createdAt: 1,
          status: {
            kind: "error",
            elapsedMs: 1,
            error: { code: "PROVIDER", message: "x", retryable: true },
          },
        },
      ],
    };
    const { controller, requests } = await setup([chat]);
    await controller.ensureHydrated();
    controller.openChat("chat");
    await waitFor(() => expect(controller.getActiveChat()).not.toBe(null));

    expect(controller.canRetry("a")).toBe(false);
    expect(controller.retry("a")).toBe(false);
    expect(requests).toHaveLength(0);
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

  it("restacks in the final order when the server says the elements arrived in another", async () => {
    const { push, send, settled } = await setup();
    send("cards");
    // a card's text arrived before the card (the card was still being written)
    push(
      {
        type: "upsert",
        skeletons: [rect("text-1", { width: 50, height: 20 })],
      },
      { type: "upsert", skeletons: [rect("card-1")] },
      { type: "order", ids: ["card-1", "text-1"] },
      { type: "done" },
    );
    await settled();
    const order = h.elements
      .filter((element) => !element.isDeleted)
      .map((element) => element.id);
    expect(order).toEqual(["card-1", "text-1"]);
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

  it("a follow-up keeps its context when the canvas shows a turn the chat took back", async () => {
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

    // undo this turn, then the canvas gets that turn's version back (the
    // editor's undo, or a canvas saved before the chat was): the shape is
    // tagged with a turn the chat doesn't have any more
    const second = getLatestAssistant(controller.getActiveChat())!;
    controller.undoTurn(second.id);
    API.updateScene({
      elements: h.elements.map((element) =>
        newElementWith(element, {
          backgroundColor: "#a5d8ff",
          customData: { [TTA_GENERATION_KEY]: second.id },
        }),
      ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });

    send("make it red");
    expect(requests[2].base).toBe(first.id);
    expect(requests[2].canvas!.elements).toEqual([
      expect.objectContaining({ id: "a", backgroundColor: "#a5d8ff" }),
    ]);
    push(
      {
        type: "upsert",
        skeletons: [rect("a", { backgroundColor: "#ffc9c9" })],
      },
      { type: "done" },
    );
    await settled();
    // updated in place, not drawn a second time beside it
    expect(h.app.scene.getNonDeletedElements()).toHaveLength(1);
    expect(el("a")!.backgroundColor).toBe("#ffc9c9");
  });

  describe("the camera follows the drawing", () => {
    const scroll = () => [h.state.scrollX, h.state.scrollY];
    const growFar = async (
      push: (...events: TTAStreamEvent[]) => void,
      settled: () => Promise<unknown>,
    ) => {
      const before = scroll();
      push(
        {
          type: "upsert",
          skeletons: [rect("a"), rect("far", { x: 4000, y: 3000 })],
        },
        { type: "done" },
      );
      await settled();
      return before;
    };

    it("also when the user panned while the model was still thinking", async () => {
      const { push, send, settled } = await setup();
      send("draw");
      fireEvent.wheel(h.app.interactiveCanvas!, { deltaY: 50 });
      push({ type: "upsert", skeletons: [rect("a")] });
      await waitFor(() => expect(el("a")).toBeDefined());
      // the rest of that scroll (its momentum) arrives after the first paint
      fireEvent.wheel(h.app.interactiveCanvas!, { deltaY: 20 });
      const before = await growFar(push, settled);
      await waitFor(() => expect(scroll()).not.toEqual(before));
    });

    it("not once the user scrolls the canvas after it appeared", async () => {
      const { push, send, settled } = await setup();
      send("draw");
      push({ type: "upsert", skeletons: [rect("a")] });
      await waitFor(() => expect(el("a")).toBeDefined());
      await new Promise((resolve) => setTimeout(resolve, 200));
      fireEvent.wheel(h.app.interactiveCanvas!, { deltaY: 50 });
      const before = await growFar(push, settled);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(scroll()).toEqual(before);
    });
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

  describe("a follow-up that moved the old drawing in its own coordinates to fit something beside it", () => {
    const draw = async () => {
      const context = await setup();
      context.send("draw");
      context.push(
        {
          type: "upsert",
          skeletons: [rect("a"), rect("b", { x: 200 }), rect("c", { x: 400 })],
        },
        { type: "done" },
      );
      await context.settled();
      const before = Object.fromEntries(
        ["a", "b", "c"].map((id) => [id, { x: el(id)!.x, y: el(id)!.y }]),
      );
      const stayed = (...ids: string[]) => {
        for (const id of ids) {
          expect(el(id)!.x).toBeCloseTo(before[id].x);
          expect(el(id)!.y).toBeCloseTo(before[id].y);
        }
      };
      return { ...context, before, stayed };
    };

    it("leaves the old shapes where they are and puts the new ones around them", async () => {
      const { push, send, settled, before, stayed } = await draw();
      send("add boxes around it");
      push(
        {
          type: "upsert",
          skeletons: [
            rect("a", { x: 300, y: 200 }),
            rect("b", { x: 500, y: 200 }),
            rect("c", { x: 700, y: 200 }),
            rect("left", { x: 100, y: 200 }),
            rect("top", { x: 500, y: 0 }),
          ],
        },
        { type: "done" },
      );
      await settled();
      stayed("a", "b", "c");
      expect(el("left")!.x).toBeCloseTo(before.a.x - 200);
      expect(el("top")!.y).toBeCloseTo(before.b.y - 200);
    });

    it("puts a second drawing to the left of the first, also when it streams first", async () => {
      const { push, send, settled, before, stayed } = await draw();
      send("add a second one to the left");
      push({
        type: "upsert",
        skeletons: [rect("d"), rect("e", { x: 200 })],
      });
      push(
        {
          type: "upsert",
          skeletons: [
            rect("a", { x: 1000 }),
            rect("b", { x: 1200 }),
            rect("c", { x: 1400 }),
          ],
        },
        { type: "done" },
      );
      await settled();
      stayed("a", "b", "c");
      expect(el("d")!.x).toBe(before.a.x - 1000);
      expect(el("e")!.x).toBe(before.a.x - 800);
    });

    it("doesn't move the first old shape that arrives when the server said how far the drawing moved", async () => {
      const { controller, push, send, settled, stayed } = await draw();
      send("wrap it in a rectangle");
      // the wrapper is new, and one old shape of three has arrived: too few
      // to tell by itself, but the server saw the containers still open
      push(
        { type: "shift", dx: 24, dy: 24 },
        {
          type: "upsert",
          skeletons: [
            rect("wrapper", { width: 600, height: 120 }),
            rect("a", { x: 24, y: 24 }),
          ],
        },
      );
      await vi.waitFor(() => expect(el("wrapper")).toBeDefined());
      stayed("a", "b", "c");

      push(
        {
          type: "upsert",
          skeletons: [
            rect("b", { x: 224, y: 24 }),
            rect("c", { x: 424, y: 24 }),
          ],
        },
        { type: "done" },
      );
      await settled();
      stayed("a", "b", "c");
      expect(controller.getSnapshot().generation).toBeNull();
    });

    it("takes the server's word for it when an old shape came back under another id", async () => {
      const { push, send, settled, before } = await draw();
      send("put boxes around it");
      // nothing here has an id of the old drawing: only the server can tell
      // that "a2" is "a", moved by 300
      push(
        { type: "shift", dx: 300, dy: 0 },
        {
          type: "upsert",
          skeletons: [rect("a2", { x: 300 }), rect("left", { x: 100 })],
        },
        { type: "done" },
      );
      await settled();
      expect(el("a2")!.x).toBeCloseTo(before.a.x);
      expect(el("left")!.x).toBeCloseTo(before.a.x - 200);
    });

    it("keeps a move of the whole drawing, which is what was asked for", async () => {
      const { push, send, settled, before } = await draw();
      send("move everything to the right");
      push(
        {
          type: "upsert",
          skeletons: [
            rect("a", { x: 300 }),
            rect("b", { x: 500 }),
            rect("c", { x: 700 }),
          ],
        },
        { type: "done" },
      );
      await settled();
      for (const id of ["a", "b", "c"]) {
        expect(el(id)!.x).toBe(before[id].x + 300);
      }
    });

    it("keeps a move of one shape", async () => {
      const { push, send, settled, before, stayed } = await draw();
      send("move a down and add a box");
      push(
        {
          type: "upsert",
          skeletons: [
            rect("a", { y: 100 }),
            rect("b", { x: 200 }),
            rect("c", { x: 400 }),
            rect("d", { x: 600 }),
          ],
        },
        { type: "done" },
      );
      await settled();
      stayed("b", "c");
      expect(el("a")!.y).toBeCloseTo(before.a.y + 100);
    });

    it("the next follow-up finds the drawing where this one left it", async () => {
      const { push, send, settled, before, stayed } = await draw();
      send("add a box to the left");
      push(
        {
          type: "upsert",
          skeletons: [
            rect("a", { x: 300 }),
            rect("b", { x: 500 }),
            rect("c", { x: 700 }),
            rect("left"),
          ],
        },
        { type: "done" },
      );
      await settled();
      send("make a blue");
      push(
        {
          type: "upsert",
          skeletons: [
            rect("a", { x: 300, backgroundColor: "#a5d8ff" }),
            rect("b", { x: 500 }),
            rect("c", { x: 700 }),
            rect("left"),
          ],
        },
        { type: "done" },
      );
      await settled();
      stayed("a", "b", "c");
      expect(el("a")!.backgroundColor).toBe("#a5d8ff");
      expect(el("left")!.x).toBe(before.a.x - 300);
    });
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

  it("a turn has the number the server gave it (saved with the chat), otherwise its place among the prompts", async () => {
    const { controller, push, send, settled, storage } = await setup();
    send("draw");
    push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
    await settled();
    send("more");
    push(
      { type: "start", turn: 7 },
      { type: "upsert", skeletons: [rect("b", { x: 200 })] },
      { type: "done" },
    );
    await settled();

    const chat = controller.getActiveChat()!;
    const [, counted, prompt, numbered] = chat.messages;
    expect(getTurnNumber(chat.messages, counted.id)).toBe(1);
    expect(getTurnNumber(chat.messages, prompt.id)).toBe(7);
    expect(getTurnNumber(chat.messages, numbered.id)).toBe(7);
    await waitFor(() =>
      expect(storage.db.get(chat.id)!.messages[3]).toMatchObject({ turn: 7 }),
    );
  });

  describe("something said in voice mode that wasn't sent", () => {
    it("opens a chat with it, which the first prompt then goes on, without it in the context", async () => {
      const { controller, requests, push, storage, send, settled } =
        await setup();
      const saveUnsent = vi.fn(() => ({
        chatMeta: { secret: "minted" },
        sent: Promise.resolve(),
      }));
      controller.setTransport({
        ...(controller as any).transport,
        saveUnsent,
      });

      const chatId = controller.saveUnsentPrompt("hmm, a login flow maybe", {
        reason: "ignored",
        voice: { sessionId: "session-1", slug: "v1" },
      });
      expect(chatId).toBe(controller.getSnapshot().activeChatId);
      expect(saveUnsent).toHaveBeenCalledWith({
        chatId,
        chatMeta: undefined,
        title: "hmm, a login flow maybe",
        message: expect.objectContaining({
          role: "unsent",
          text: "hmm, a login flow maybe",
          reason: "ignored",
          voice: { sessionId: "session-1", slug: "v1" },
        }),
      });

      send("draw a login flow");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();

      // the same chat, with the secret the transport minted; the server may
      // not have the chat yet, so the title goes along
      expect(requests[0]).toMatchObject({
        chatId,
        title: "hmm, a login flow maybe",
        chatMeta: { secret: "minted" },
        history: [],
      });
      expect(
        controller
          .getActiveChat()!
          .messages.map((message) => `${message.role}`),
      ).toEqual(["unsent", "user", "assistant"]);
      await waitFor(() =>
        expect(storage.db.get(chatId!)!.messages[0]).toMatchObject({
          role: "unsent",
          text: "hmm, a login flow maybe",
        }),
      );
    });

    it("stays when the turn before it is undone", async () => {
      const { controller, push, send, settled } = await setup();
      send("draw");
      push({ type: "upsert", skeletons: [rect("a")] }, { type: "done" });
      await settled();
      controller.saveUnsentPrompt("make it, uh", { reason: "expired" });

      controller.undoTurn(controller.getActiveChat()!.messages[1].id);
      expect(controller.getActiveChat()!.messages).toMatchObject([
        { role: "unsent", text: "make it, uh", reason: "expired" },
      ]);
    });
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
