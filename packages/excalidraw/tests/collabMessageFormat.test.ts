import { mutateElement, newElementWith } from "@excalidraw/element";
import { pointFrom } from "@excalidraw/math";
import { deflateRaw } from "pako";
import { vi } from "vitest";

import type { LocalPoint } from "@excalidraw/math";
import type {
  ExcalidrawElement,
  OrderedExcalidrawElement,
} from "@excalidraw/element/types";

import { getDefaultAppState } from "../appState";
import {
  ElementRequests,
  LegacyPeers,
  MessageOutbox,
  SentElements,
  ToldSelection,
  UnknownFrameFormatError,
  applyElementPatch,
  decodeMessages,
  encodeMessages,
  isElementPatch,
  mergeByIndex,
  resolveElementPatches,
} from "../collabMessageFormat";

import { API } from "./helpers/api";

import type { ElementPatch } from "../collabMessageFormat";
import type { AppState } from "../types";

/** what a collaborator gets of something sent: it went through JSON */
const received = <T>(sent: T): T => JSON.parse(JSON.stringify(sent));

const rectangle = (id = "rectangle") =>
  API.createElement({ type: "rectangle", id, width: 100, height: 50 });

const points = (...xs: number[]) =>
  xs.map((x) => pointFrom<LocalPoint>(x, x / 2));

const freedraw = (xs: number[], pressures: number[]) =>
  newElementWith(
    API.createElement({ type: "freedraw", id: "line", points: points(...xs) }),
    { pressures },
  );

/** a JSON text of `bytes` bytes, as the only message of a frame */
const messagesOfSize = (bytes: number) => ["x".repeat(bytes - 4)];

describe("collab frames", () => {
  it("hold messages in the order they were given", () => {
    const messages = [
      { type: "MOUSE_LOCATION", payload: { pointer: { x: 1, y: 2 } } },
      { type: "SCENE_UPDATE", payload: { elements: [] } },
    ];
    const frame = encodeMessages(messages);

    expect(frame[0]).toBe(0);
    expect(decodeMessages(frame)).toEqual(messages);
  });

  it("are written as they are below 256 bytes", () => {
    const messages = messagesOfSize(255);
    const frame = encodeMessages(messages);

    expect(frame[0]).toBe(0);
    expect(frame.length).toBe(1 + 255);
    expect(decodeMessages(frame)).toEqual(messages);
  });

  it("are compressed from 256 bytes on", () => {
    const messages = messagesOfSize(256);
    const frame = encodeMessages(messages);

    expect(frame[0]).toBe(1);
    expect(frame.length).toBeLessThan(40);
    expect(decodeMessages(frame)).toEqual(messages);
  });

  it("are compressed faster from 32 kB on", () => {
    const elements = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        newElementWith(rectangle(`element-${index}`), {
          x: index * 13.37,
          y: index * 7.77,
        }),
      );
    // a little under and a little over 32 kB
    const below = [{ payload: { elements: elements(60) } }];
    const above = [{ payload: { elements: elements(80) } }];
    const size = (messages: unknown[]) => JSON.stringify(messages).length;
    expect(size(below)).toBeLessThan(32 * 1024);
    expect(size(above)).toBeGreaterThan(32 * 1024);

    const compressed = (messages: unknown[], level: 1 | 6) =>
      deflateRaw(new TextEncoder().encode(JSON.stringify(messages)), { level })
        .length;
    // the two levels give another size, or this would test nothing
    expect(compressed(below, 6)).toBeLessThan(compressed(below, 1));
    expect(compressed(above, 6)).toBeLessThan(compressed(above, 1));

    expect(encodeMessages(below).length).toBe(1 + compressed(below, 6));
    expect(encodeMessages(above).length).toBe(1 + compressed(above, 1));
    expect(decodeMessages(encodeMessages(above))).toEqual(received(above));
  });

  it("keep text that takes more than a byte per character", () => {
    const short = ["žluťoučký kůň 🎨"];
    const long = ["žluťoučký kůň 🎨".repeat(40)];

    expect(encodeMessages(short)[0]).toBe(0);
    expect(decodeMessages(encodeMessages(short))).toEqual(short);
    expect(encodeMessages(long)[0]).toBe(1);
    expect(decodeMessages(encodeMessages(long))).toEqual(long);
  });

  it("are refused in a format that isn't known", () => {
    const frame = encodeMessages(["message"]);
    frame[0] = 2;

    // what a newer version sends: it's told from a frame that can't be read
    expect(() => decodeMessages(frame)).toThrow(UnknownFrameFormatError);
    expect(() => decodeMessages(frame)).toThrow(
      "Unknown collab frame format: 2",
    );
  });

  it("are refused when they hold something else than a list", () => {
    const text = new TextEncoder().encode(`{"type":"SCENE_UPDATE"}`);
    const frame = new Uint8Array(1 + text.length);
    frame.set(text, 1);

    expect(() => decodeMessages(frame)).toThrow(
      "A collab frame holds a list of messages",
    );
  });

  it("are refused when they hold more text than allowed", () => {
    const messages = messagesOfSize(1000);
    const frame = encodeMessages(messages);

    expect(decodeMessages(frame, 1000)).toEqual(messages);
    expect(() => decodeMessages(frame, 999)).toThrow(
      "A collab frame is too long",
    );
  });

  it("stop being read once they hold more text than allowed", () => {
    // 2 MB of text in a few kB
    const frame = encodeMessages(["0".repeat(2_000_000)]);
    expect(frame.length).toBeLessThan(10_000);

    const parse = vi.spyOn(JSON, "parse");
    expect(() => decodeMessages(frame, 10_000)).toThrow(
      "A collab frame is too long",
    );
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();

    // and are read whole when it's allowed
    expect(decodeMessages(frame)).toHaveLength(1);
  });

  it("are refused when what they hold isn't compressed text", () => {
    const frame = new Uint8Array(300).fill(0xff);
    frame[0] = 1;

    expect(() => decodeMessages(frame)).toThrow("A collab frame can't be read");
  });
});

describe("elements sent to the room", () => {
  it("go whole the first time", () => {
    const sent = new SentElements();
    const element = rectangle();

    expect(sent.prepare([element], { patch: true })).toEqual({
      elements: [element],
      patches: [],
    });
  });

  it("go as what changed after that", () => {
    const sent = new SentElements();
    const element = rectangle();
    sent.prepare([element], { patch: true });

    const moved = newElementWith(element, { x: 30, y: 40 });
    const { elements, patches } = sent.prepare([moved], { patch: true });

    expect(elements).toEqual([]);
    // (`updated` would be among them, but tests stop the clock)
    expect(patches).toEqual([
      [
        element.id,
        element.version,
        element.versionNonce,
        {
          x: 30,
          y: 40,
          version: moved.version,
          versionNonce: moved.versionNonce,
        },
      ],
    ]);
    expect(applyElementPatch(received(element), patches[0])).toEqual(
      received(moved),
    );
  });

  it("are compared to what was sent, not to what they are now", () => {
    const sent = new SentElements();
    const element = freedraw([0, 1], [0.5, 0.5]);
    const before = received(element);
    sent.prepare([element], { patch: true });

    // changed in place, as while dragging or drawing
    mutateElement(element, new Map(), {
      x: 12,
      groupIds: ["group"],
      points: points(0, 1, 2),
    });
    const { elements, patches } = sent.prepare([element], { patch: true });

    expect(elements).toEqual([]);
    expect(patches).toEqual([
      [
        element.id,
        before.version,
        before.versionNonce,
        {
          x: 12,
          // the line is as large as its points
          width: element.width,
          height: element.height,
          groupIds: ["group"],
          version: element.version,
          versionNonce: element.versionNonce,
        },
        { points: points(2) },
      ],
    ]);
    expect(applyElementPatch(before, patches[0])).toEqual(received(element));
  });

  it("go as the points added to a line being drawn", () => {
    const sent = new SentElements();
    const line = freedraw([0, 1, 2], [0.5, 0.6, 0.7]);
    sent.prepare([line], { patch: true });

    const longer = newElementWith(line, {
      points: points(0, 1, 2, 3, 4),
      pressures: [0.5, 0.6, 0.7, 0.8, 0.9],
    });
    const { patches } = sent.prepare([longer], { patch: true });

    expect(patches).toHaveLength(1);
    const [, , , changes, appended] = patches[0];
    expect(Object.keys(changes).sort()).toEqual(["version", "versionNonce"]);
    expect(appended).toEqual({ points: points(3, 4), pressures: [0.8, 0.9] });
    expect(applyElementPatch(received(line), patches[0])).toEqual(
      received(longer),
    );
  });

  it("go with all the points when an earlier one changed", () => {
    const sent = new SentElements();
    const line = freedraw([0, 1, 2], [0.5, 0.6, 0.7]);
    sent.prepare([line], { patch: true });

    const redrawn = newElementWith(line, { points: points(0, 5, 2, 3) });
    const { patches } = sent.prepare([redrawn], { patch: true });

    expect(patches).toHaveLength(1);
    expect(patches[0][3].points).toEqual(points(0, 5, 2, 3));
    expect(patches[0][4]).toBeUndefined();
    expect(applyElementPatch(received(line), patches[0])).toEqual(
      received(redrawn),
    );
  });

  it("go with all the points when there are fewer of them", () => {
    const sent = new SentElements();
    const line = freedraw([0, 1, 2], [0.5, 0.6, 0.7]);
    sent.prepare([line], { patch: true });

    const shorter = newElementWith(line, { points: points(0, 1) });
    const { patches } = sent.prepare([shorter], { patch: true });

    expect(patches[0][3].points).toEqual(points(0, 1));
    expect(patches[0][4]).toBeUndefined();
  });

  it("go with all the points when a point only starts like the last one did", () => {
    const sent = new SentElements();
    const line = newElementWith(freedraw([0], []), { pressures: [0.5, 1] });
    sent.prepare([line], { patch: true });

    // `[0.5,1]` is the start of `[0.5,12,3]`, but not a shorter list of it
    const changed = newElementWith(line, { pressures: [0.5, 12, 3] });
    const { patches } = sent.prepare([changed], { patch: true });

    expect(patches[0][3].pressures).toEqual([0.5, 12, 3]);
    expect(patches[0][4]).toBeUndefined();
  });

  it("go with the first items of a list that was empty", () => {
    const sent = new SentElements();
    const line = freedraw([0, 1], []);
    sent.prepare([line], { patch: true });

    const pressed = newElementWith(line, { pressures: [0.5] });
    const { patches } = sent.prepare([pressed], { patch: true });

    expect(patches[0][3].pressures).toEqual([0.5]);
    expect(patches[0][4]).toBeUndefined();
    expect(applyElementPatch(received(line), patches[0])).toEqual(
      received(pressed),
    );
  });

  it("go with the lists that aren't drawn whole", () => {
    const sent = new SentElements();
    const element = newElementWith(rectangle(), { groupIds: ["a"] });
    sent.prepare([element], { patch: true });

    const grouped = newElementWith(element, { groupIds: ["a", "b"] });
    const { patches } = sent.prepare([grouped], { patch: true });

    expect(patches[0][3].groupIds).toEqual(["a", "b"]);
    expect(patches[0][4]).toBeUndefined();
  });

  it("go with a value that became a list, or stopped being one", () => {
    const sent = new SentElements();
    const element = rectangle();
    expect(element.boundElements).toBe(null);
    sent.prepare([element], { patch: true });

    const bound = newElementWith(element, {
      boundElements: [{ id: "arrow", type: "arrow" }],
    });
    const first = sent.prepare([bound], { patch: true });
    expect(first.patches[0][3].boundElements).toEqual([
      { id: "arrow", type: "arrow" },
    ]);
    expect(applyElementPatch(received(element), first.patches[0])).toEqual(
      received(bound),
    );

    const unbound = newElementWith(bound, { boundElements: null });
    const second = sent.prepare([unbound], { patch: true });
    expect(second.patches[0][3].boundElements).toBe(null);
    expect(applyElementPatch(received(bound), second.patches[0])).toEqual(
      received(unbound),
    );
  });

  it("go whole when they lost a property", () => {
    const sent = new SentElements();
    const element = newElementWith(rectangle(), { customData: { a: 1 } });
    sent.prepare([element], { patch: true });

    const { customData, ...rest } = element;
    const without = newElementWith(rest as ExcalidrawElement, { x: 1 });

    expect(sent.prepare([without], { patch: true })).toEqual({
      elements: [without],
      patches: [],
    });
  });

  it("go whole when a property was set to nothing", () => {
    const sent = new SentElements();
    const element = newElementWith(rectangle(), { link: "https://a.example" });
    sent.prepare([element], { patch: true });

    const without = {
      ...newElementWith(element, { x: 1 }),
      link: undefined as unknown as null,
    };

    expect(sent.prepare([without], { patch: true })).toEqual({
      elements: [without],
      patches: [],
    });
  });

  it("go whole when they became another type", () => {
    const sent = new SentElements();
    const element = rectangle();
    sent.prepare([element], { patch: true });

    const ellipse = {
      ...newElementWith(element, { x: 1 }),
      type: "ellipse",
    } as ExcalidrawElement;

    expect(sent.prepare([ellipse], { patch: true })).toEqual({
      elements: [ellipse],
      patches: [],
    });
  });

  it("go whole when nothing changed in them", () => {
    const sent = new SentElements();
    const element = rectangle();
    sent.prepare([element], { patch: true });

    expect(sent.prepare([element], { patch: true })).toEqual({
      elements: [element],
      patches: [],
    });
  });

  it("go whole after someone else changed them", () => {
    const sent = new SentElements();
    const mine = rectangle("mine");
    const theirs = rectangle("theirs");
    sent.prepare([mine, theirs], { patch: true });

    sent.forget("theirs");
    const movedMine = newElementWith(mine, { x: 1 });
    const movedTheirs = newElementWith(theirs, { x: 1 });
    const { elements, patches } = sent.prepare([movedMine, movedTheirs], {
      patch: true,
    });

    expect(elements).toEqual([movedTheirs]);
    expect(patches.map(([id]) => id)).toEqual(["mine"]);
  });

  it("go whole after someone joined", () => {
    const sent = new SentElements();
    const element = rectangle();
    sent.prepare([element], { patch: true });

    sent.clear();
    const moved = newElementWith(element, { x: 1 });

    expect(sent.prepare([moved], { patch: true })).toEqual({
      elements: [moved],
      patches: [],
    });
  });

  it("go whole with the full scene, and as what changed since", () => {
    const sent = new SentElements();
    const dragged = rectangle("dragged");
    const still = rectangle("still");
    sent.prepare([dragged], { patch: true });

    const draggedOn = newElementWith(dragged, { x: 1 });
    expect(sent.prepare([draggedOn, still], { patch: false })).toEqual({
      elements: [draggedOn, still],
      patches: [],
    });

    const draggedFurther = newElementWith(draggedOn, { x: 2 });
    const stillMoved = newElementWith(still, { x: 2 });
    const { elements, patches } = sent.prepare([draggedFurther, stillMoved], {
      patch: true,
    });

    // from the revision in the full scene, not from the one before it
    expect(patches).toEqual([
      [
        "dragged",
        draggedOn.version,
        draggedOn.versionNonce,
        expect.objectContaining({ x: 2 }),
      ],
    ]);
    // the full scene isn't kept: what wasn't changing goes whole once
    expect(elements).toEqual([stillMoved]);
  });

  it("go whole again once they were left alone for 10 seconds", () => {
    const sent = new SentElements();
    const kept = rectangle("kept");
    const left = rectangle("left");
    sent.prepare([kept, left], { patch: true, now: 0 });

    const moved = (element: ExcalidrawElement, x: number) =>
      newElementWith(element, { x });

    // still known after exactly 10 seconds
    const atLimit = sent.prepare([moved(left, 1), moved(kept, 1)], {
      patch: true,
      now: 10_000,
    });
    expect(atLimit.patches.map(([id]) => id)).toEqual(["left", "kept"]);

    // `left` isn't sent for longer than that
    sent.prepare([moved(kept, 2)], { patch: true, now: 15_000 });
    const afterLimit = sent.prepare([moved(left, 3), moved(kept, 3)], {
      patch: true,
      now: 20_001,
    });
    expect(afterLimit.elements.map(({ id }) => id)).toEqual(["left"]);
    expect(afterLimit.patches.map(([id]) => id)).toEqual(["kept"]);
  });
});

describe("applying what changed in an element", () => {
  const element = rectangle();
  const patch = (changes: Record<string, unknown> = { x: 5 }): ElementPatch => [
    element.id,
    element.version,
    element.versionNonce,
    changes,
  ];

  it("needs the element", () => {
    expect(applyElementPatch(undefined, patch())).toBe(null);
  });

  it("needs the version the change was made from", () => {
    expect(
      applyElementPatch({ ...element, version: element.version + 1 }, patch()),
    ).toBe(null);
    expect(
      applyElementPatch({ ...element, version: element.version - 1 }, patch()),
    ).toBe(null);
  });

  it("needs the revision of that version", () => {
    expect(
      applyElementPatch(
        { ...element, versionNonce: element.versionNonce + 1 },
        patch(),
      ),
    ).toBe(null);
  });

  it("leaves the element it was applied to as it is", () => {
    const line = freedraw([0, 1], [0.5, 0.5]);
    const before = received(line);

    const longer = applyElementPatch(line, [
      line.id,
      line.version,
      line.versionNonce,
      { x: 5 },
      { points: points(2) },
    ]);

    expect(longer).not.toBe(line);
    expect(longer?.x).toBe(5);
    expect(longer?.points).toEqual(points(0, 1, 2));
    expect(received(line)).toEqual(before);
  });

  it("can't make it another element", () => {
    expect(applyElementPatch(element, patch({ id: "other", x: 5 }))).toEqual({
      ...element,
      x: 5,
    });
  });

  it("starts a list the element doesn't have", () => {
    const { groupIds, ...without } = element;

    expect(
      applyElementPatch(without as ExcalidrawElement, [
        element.id,
        element.version,
        element.versionNonce,
        {},
        { groupIds: ["a"] },
      ]),
    ).toEqual({ ...without, groupIds: ["a"] });
  });
});

describe("an update's whole and changed elements as one list", () => {
  const at = (id: string, index: string | null) => ({
    id,
    index: index as ExcalidrawElement["index"],
  });
  const merged = (
    whole: ReturnType<typeof at>[],
    patched: ReturnType<typeof at>[],
  ) => mergeByIndex(whole, patched).map(({ id }) => id);

  it("has each element where its index says", () => {
    expect(
      merged(
        [at("b", "a1"), at("e", "a4")],
        [at("a", "a0"), at("c", "a2"), at("d", "a3"), at("f", "a5")],
      ),
    ).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(
      merged([at("a", "a0"), at("c", "a1")], [at("b", "a0V"), at("d", "a2")]),
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("is either of them when the other is empty", () => {
    expect(merged([at("a", "a0"), at("b", "a1")], [])).toEqual(["a", "b"]);
    expect(merged([], [at("a", "a0"), at("b", "a1")])).toEqual(["a", "b"]);
    expect(merged([], [])).toEqual([]);
  });

  it("has the whole ones first where an index is missing", () => {
    expect(merged([at("b", null), at("c", "a2")], [at("a", "a0")])).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(merged([at("c", "a2")], [at("a", null), at("b", "a1")])).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("leaves the lists as they are", () => {
    const whole = [at("b", "a1")];
    const patched = [at("a", "a0")];

    mergeByIndex(whole, patched);

    expect(whole).toEqual([at("b", "a1")]);
    expect(patched).toEqual([at("a", "a0")]);
  });
});

describe("what a collaborator sends as changes", () => {
  it("is taken when it has the shape of them", () => {
    expect(isElementPatch(["id", 1, 2, {}])).toBe(true);
    expect(isElementPatch(["id", 1, 2, { x: 1 }, { points: [[1, 2]] }])).toBe(
      true,
    );
  });

  it.each([
    ["nothing", undefined],
    ["an element", { id: "id", version: 1, versionNonce: 2 }],
    ["no id", [1, 1, 2, {}]],
    ["no version", ["id", "1", 2, {}]],
    ["no revision", ["id", 1, null, {}]],
    ["no changes", ["id", 1, 2]],
    ["a list of changes", ["id", 1, 2, []]],
    ["changes that are nothing", ["id", 1, 2, null]],
    ["added items that are a list", ["id", 1, 2, {}, []]],
    ["added items that are nothing", ["id", 1, 2, {}, null]],
    ["added items that aren't lists", ["id", 1, 2, {}, { points: 1 }]],
  ])("is left out with %s", (_, value) => {
    expect(isElementPatch(value)).toBe(false);
  });
});

describe("members that only read the first format", () => {
  it("may be there until the server listed the members", () => {
    const peers = new LegacyPeers();
    expect(peers.present).toBe(true);

    peers.update(["me", "a"], []);
    expect(peers.present).toBe(false);
  });

  it("may be there when a list doesn't say", () => {
    const peers = new LegacyPeers();

    peers.update(["me", "a"], undefined);
    expect(peers.present).toBe(true);
    peers.update(["me", "a"], "a" as unknown as string[]);
    expect(peers.present).toBe(true);
  });

  it("are the ones the server lists", () => {
    const peers = new LegacyPeers();

    peers.update(["me", "a", "b"], ["a"], 0);
    expect(peers.present).toBe(true);
    expect(peers.has("a")).toBe(true);
    expect(peers.has("b")).toBe(false);

    peers.update(["me", "b"], [], 10_000);
    expect(peers.present).toBe(false);
    expect(peers.has("a")).toBe(false);
  });

  it("stay when a list doesn't say", () => {
    const peers = new LegacyPeers();
    peers.update(["me", "a"], ["a"]);

    peers.update(["me"], undefined);
    expect(peers.has("a")).toBe(true);

    const none = new LegacyPeers();
    none.update(["me", "a"], []);
    none.update(["me", "a", "b"], undefined);
    expect(none.present).toBe(false);
  });

  it("are there from the moment they join", () => {
    const peers = new LegacyPeers();
    peers.update(["me"], []);

    peers.joined("a", 1000);
    expect(peers.present).toBe(true);
    expect(peers.has("a")).toBe(true);
  });

  it("stay when a list made before they joined comes after", () => {
    const peers = new LegacyPeers();
    peers.update(["me"], []);
    peers.joined("a", 1000);

    peers.update(["me"], [], 1000 + 9_999);
    expect(peers.has("a")).toBe(true);
  });

  it("are gone when lists still miss them 10 seconds after they joined", () => {
    const peers = new LegacyPeers();
    peers.update(["me"], []);
    peers.joined("a", 1000);

    peers.update(["me"], [], 1000 + 10_000);
    expect(peers.present).toBe(false);
  });

  it("stay when a list misses them soon after one had them: it may be an older one", () => {
    const peers = new LegacyPeers();
    peers.joined("a", 1000);
    peers.update(["me", "a"], ["a"], 1001);

    peers.update(["me"], [], 1002);
    peers.update(["me", "b"], [], 1001 + 9_999);
    expect(peers.present).toBe(true);
    expect(peers.has("a")).toBe(true);
  });

  it("are gone with a list that misses them 10 seconds after one had them", () => {
    const peers = new LegacyPeers();
    peers.update(["me", "a"], ["a"], 1001);
    peers.update(["me"], [], 1002);

    peers.update(["me"], [], 1001 + 10_000);
    expect(peers.present).toBe(false);
  });

  it("aren't the ones a list says read the second format", () => {
    const peers = new LegacyPeers();
    peers.joined("a", 1000);

    peers.update(["me", "a"], [], 1001);
    expect(peers.present).toBe(false);
  });

  it("may be there again in the next room", () => {
    const peers = new LegacyPeers();
    peers.update(["me", "a"], ["a"]);

    peers.reset();
    expect(peers.has("a")).toBe(false);
    expect(peers.present).toBe(true);

    peers.update(["me"], []);
    expect(peers.present).toBe(false);
  });
});

describe("messages sent from one task", () => {
  it("leave as one frame, after the task", async () => {
    const send = vi.fn();
    const outbox = new MessageOutbox<string>(send);

    outbox.push("pointer", true);
    outbox.push("scene");
    expect(send).not.toHaveBeenCalled();

    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(["pointer", "scene"], false);
  });

  it("may be dropped on the way only when each of them may", async () => {
    const send = vi.fn();
    const outbox = new MessageOutbox<string>(send);

    outbox.push("pointer", true);
    outbox.push("idle", true);
    await Promise.resolve();
    expect(send).toHaveBeenLastCalledWith(["pointer", "idle"], true);

    outbox.push("scene");
    await Promise.resolve();
    expect(send).toHaveBeenLastCalledWith(["scene"], false);
  });

  it("leave in a frame of their own when sent from the next task", async () => {
    const send = vi.fn();
    const outbox = new MessageOutbox<string>(send);

    outbox.push("first");
    await Promise.resolve();
    outbox.push("second");
    await Promise.resolve();

    expect(send.mock.calls).toEqual([
      [["first"], false],
      [["second"], false],
    ]);
  });

  it("are told what sending their frame came to", async () => {
    const outbox = new MessageOutbox<string>(async () => "sent");

    const first = outbox.push("pointer", true);
    const second = outbox.push("scene");

    await expect(first).resolves.toBe("sent");
    await expect(second).resolves.toBe("sent");
  });

  it("don't leave once the room they were for is left", async () => {
    const send = vi.fn();
    const outbox = new MessageOutbox<string>(send);

    outbox.push("for the room that is left");
    outbox.clear();
    await Promise.resolve();

    expect(send).not.toHaveBeenCalled();
  });

  it("of the next room leave in their own turn", async () => {
    const send = vi.fn();
    const outbox = new MessageOutbox<string>(send);

    outbox.push("for the room that is left");
    outbox.clear();
    const sent = outbox.push("for the next room");
    await sent;

    expect(send.mock.calls).toEqual([[["for the next room"], false]]);
  });

  it("leave at once when they can't wait for the task to end", async () => {
    const send = vi.fn(() => "sent");
    const outbox = new MessageOutbox<string>(send);

    outbox.push("a pointer", true);
    outbox.push("an element");

    expect(outbox.flush()).toBe("sent");
    expect(send.mock.calls).toEqual([[["a pointer", "an element"], false]]);

    // and not once more when the task ends
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("have nothing to send at once when none waits", () => {
    const send = vi.fn();
    const outbox = new MessageOutbox<string>(send);

    expect(outbox.flush()).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it("sent at once are told nothing more, those after them of their own frame", async () => {
    const send = vi.fn((messages: string[]) => `sent ${messages.join()}`);
    const outbox = new MessageOutbox<string>(send);

    const first = outbox.push("first");
    expect(outbox.flush()).toBe("sent first");
    const second = outbox.push("second");

    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBe("sent second");
  });

  it("pushed after the ones sent at once leave in a frame of their own", async () => {
    const send = vi.fn();
    const outbox = new MessageOutbox<string>(send);

    outbox.push("before");
    outbox.flush();
    await outbox.push("after", true);
    await outbox.push("in the next task");

    expect(send.mock.calls).toEqual([
      [["before"], false],
      [["after"], true],
      [["in the next task"], false],
    ]);
  });
});

describe("what changes make of the elements here", () => {
  const appState = getDefaultAppState() as AppState;
  const ordered = (element: ExcalidrawElement) =>
    element as OrderedExcalidrawElement;
  const here = (...elements: ExcalidrawElement[]) =>
    new Map(elements.map((element) => [element.id, ordered(element)]));

  /** what a sender who sent `before` sends once it's `after` */
  const changeOf = (before: ExcalidrawElement, after: ExcalidrawElement) => {
    const sent = new SentElements();
    sent.prepare([before], { patch: true });
    return received(sent.prepare([after], { patch: true }).patches);
  };

  it("is the elements as their sender has them", () => {
    const element = rectangle();
    const moved = newElementWith(element, { x: 40 });

    const { elements, missing } = resolveElementPatches(
      changeOf(element, moved),
      here(received(element)),
      appState,
    );

    expect(elements).toEqual([received(moved)]);
    expect(missing).toEqual([]);
  });

  it("lists an element that isn't here to ask for", () => {
    const element = rectangle();

    const { elements, missing } = resolveElementPatches(
      changeOf(element, newElementWith(element, { x: 40 })),
      here(),
      appState,
    );

    expect(elements).toEqual([]);
    expect(missing).toEqual([element.id]);
  });

  it("lists an element that is here in an older revision to ask for", () => {
    const element = rectangle();
    const moved = newElementWith(element, { x: 40 });
    const movedAgain = newElementWith(moved, { x: 80 });

    const { elements, missing } = resolveElementPatches(
      changeOf(moved, movedAgain),
      here(received(element)),
      appState,
    );

    expect(elements).toEqual([]);
    expect(missing).toEqual([element.id]);
  });

  it("doesn't ask for an element that is newer here", () => {
    const element = rectangle();
    const moved = newElementWith(element, { x: 40 });
    const newerHere = newElementWith(newElementWith(element, { y: 5 }), {
      y: 10,
    });

    const { elements, missing } = resolveElementPatches(
      changeOf(element, moved),
      here(newerHere),
      appState,
    );

    expect(elements).toEqual([]);
    expect(missing).toEqual([]);
  });

  it("doesn't ask for the element this user is resizing", () => {
    const element = rectangle();
    const resizedHere = newElementWith(element, { width: 300 });
    const changedThere = newElementWith(newElementWith(element, { x: 40 }), {
      x: 80,
    });

    const { missing } = resolveElementPatches(
      changeOf(newElementWith(element, { x: 40 }), changedThere),
      here(resizedHere),
      { ...appState, resizingElement: resizedHere as never },
    );

    expect(missing).toEqual([]);
  });

  it("leaves out what doesn't have the shape of a change", () => {
    const element = rectangle();

    const { elements, missing } = resolveElementPatches(
      [null, "x", [element.id], { id: element.id }],
      here(element),
      appState,
    );

    expect(elements).toEqual([]);
    expect(missing).toEqual([]);
  });
});

describe("asking for elements", () => {
  it("asks for each once while it's on its way", () => {
    const requests = new ElementRequests();

    expect(requests.take(["a", "b"], 1000)).toEqual(["a", "b"]);
    expect(requests.take(["a", "b", "c"], 1500)).toEqual(["c"]);
    expect(requests.take(["a"], 2000)).toEqual([]);
  });

  it("asks again for one that didn't come within a second", () => {
    const requests = new ElementRequests();
    requests.take(["a"], 1000);

    expect(requests.take(["a"], 2001)).toEqual(["a"]);
    // and waits for that one as long
    expect(requests.take(["a"], 3000)).toEqual([]);
  });

  it("asks again in the next room", () => {
    const requests = new ElementRequests();
    requests.take(["a"], 1000);

    requests.clear();
    expect(requests.take(["a"], 1001)).toEqual(["a"]);
  });
});

describe("the selection a pointer update tells", () => {
  const selection = { a: true } as const;

  it("is told first, and then not while it stays the same", () => {
    const told = new ToldSelection();

    expect(told.shouldTell(selection, 1000)).toBe("change");
    expect(told.shouldTell(selection, 1033)).toBeNull();
    expect(told.shouldTell(selection, 1999)).toBeNull();
  });

  it("is told when it's another one", () => {
    const told = new ToldSelection();
    told.shouldTell(selection, 1000);

    expect(told.shouldTell({ a: true, b: true }, 1033)).toBe("change");
    // even with the same elements in it: the editor makes another object of
    // a selection only when it changes
    expect(told.shouldTell({ a: true, b: true }, 1066)).toBe("change");
  });

  it("is told again every second, in case that update was lost", () => {
    const told = new ToldSelection();
    told.shouldTell(selection, 1000);

    expect(told.shouldTell(selection, 2000)).toBe("repeat");
    expect(told.shouldTell(selection, 2999)).toBeNull();
    expect(told.shouldTell(selection, 3000)).toBe("repeat");
  });

  it("is told again once someone wasn't told", () => {
    const told = new ToldSelection();
    told.shouldTell(selection, 1000);

    told.reset();
    expect(told.shouldTell(selection, 1033)).toBe("change");
  });
});
