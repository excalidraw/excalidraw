import { describe, expect, it } from "vitest";

import { skeletonsToElements } from "../core/convert";

import { applyPatch } from "./apply";
import canvases from "./fixtures/canvases.json";
import patches from "./fixtures/patches.json";
import { overlaps } from "./geometry";
import { buildView } from "./view";

import type { Patch } from "./patch";
import type { TTASkeleton } from "../core/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type El = any;

/**
 * This file and the fixtures mirror the server repo's eval harness
 * (`apps/tta-eval/src/variants/patch/apply.test.ts`), where the canvases are
 * written as EXML and the patches are parsed. After changing a test there,
 * run it with `TTA_CLIENT_FIXTURES=<this directory>/fixtures` and copy the
 * test over.
 */
const fixture = (name: string) =>
  skeletonsToElements(
    (canvases as unknown as Record<string, TTASkeleton[]>)[name],
  ) as El[];

// elements as the tests read them: any property of any element type
const apply = (...args: Parameters<typeof applyPatch>) =>
  applyPatch(...args) as Omit<ReturnType<typeof applyPatch>, "elements"> & {
    elements: El[];
  };

const parsePatch = (xml: string): Patch => {
  const patch = (patches as unknown as Record<string, Patch>)[xml];
  if (!patch) {
    throw new Error(`no parsed patch for ${xml}: regenerate the fixtures`);
  }
  return structuredClone(patch);
};

const run = (patchXml: string, elements = fixture("architecture")) => {
  const view = buildView(elements);
  const result = apply(elements, parsePatch(patchXml), view.ids);
  const get = (name: string) =>
    result.elements.find(
      (element: El) => element.id === (view.ids.get(name) ?? `p-${name}`),
    ) as El;
  const label = (name: string) =>
    result.elements.find(
      (element: El) => element.containerId === get(name)?.id,
    ) as El;
  return { view, result, get, label, before: elements };
};

const shapes = (elements: El[]) =>
  elements.filter((element) =>
    ["rectangle", "ellipse", "diamond"].includes(element.type),
  );
const box = (element: El) => ({
  x: element.x,
  y: element.y,
  w: element.width,
  h: element.height,
});

describe("the view", () => {
  it("names elements by their labels and shows them where they are", () => {
    const { view } = run(`<P v="2.0"/>`);
    expect(view.exml).toContain(
      `<E id="orders-database" rel="520,300" w="160" h="80" fill="#e9ecef" stroke="#343a40"><B text="Orders database" /></E>`,
    );
    expect(view.exml).toContain(
      `<A id="a1" from="#web-client" to="#api-gateway" />`,
    );
    // a text is as wide as it measures, which the test environment decides
    expect(view.exml).toMatch(
      /<T id="order-processing" rel="\d+,-60" size="36" align="center" text="Order processing" \/>/,
    );
  });
});

describe("applyPatch", () => {
  it("restyles and touches nothing else", () => {
    const { result, get } = run(
      `<P v="2.0"><Set ref="#orders-database" fill="#ffc9c9" stroke="#e03131" /></P>`,
    );
    expect(result.errors).toEqual([]);
    expect(get("orders-database")).toMatchObject({
      backgroundColor: "#ffc9c9",
      strokeColor: "#e03131",
    });
    expect(result.changed).toEqual(["db"]);
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
  });

  it("renames a label and deletes a shape with its arrows", () => {
    const { result, get, label, before } = run(
      `<P v="2.0"><Set ref="#api-gateway" text="Edge proxy" /><Del ref="#legacy-billing" /></P>`,
    );
    expect(result.errors).toEqual([]);
    expect(label("api-gateway").text).toBe("Edge proxy");
    expect(get("legacy-billing")).toBeUndefined();
    // the box, its label, and the two arrows that ended on it
    expect(result.removed).toHaveLength(4);
    expect(result.elements).toHaveLength(before.length - 4);
    // nothing still points at what is gone
    const ids = new Set(result.elements.map((element: El) => element.id));
    for (const element of result.elements) {
      for (const bound of element.boundElements ?? []) {
        expect(ids.has(bound.id)).toBe(true);
      }
    }
  });

  it("adds a shape next to another, in free space, looking like its neighbour, and connects it", () => {
    const { result, get, label } = run(
      `<P v="2.0"><Add><R id="cache" near="#orders-api"><B text="Cache" /></R><A from="#orders-api" to="#cache" /></Add></P>`,
    );
    expect(result.errors).toEqual([]);
    const cache = get("cache");
    const api = get("orders-api");
    expect(cache).toMatchObject({
      width: 160,
      height: 60,
      backgroundColor: api.backgroundColor,
    });
    expect(label("cache").text).toBe("Cache");
    for (const other of shapes(result.elements)) {
      if (other !== cache) {
        expect(overlaps(box(cache), box(other))).toBe(false);
      }
    }
    const arrow = result.elements.find(
      (element: El) =>
        element.type === "arrow" && element.endBinding?.elementId === cache.id,
    );
    expect(arrow.startBinding.elementId).toBe(api.id);
    expect(cache.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });
    // all four sides of the api are taken: the corner below the queue is free
    expect(cache).toMatchObject({ x: 760, y: 180 });
    // nothing that was there moved, the api only gained an arrow
    expect(result.changed).toEqual(["api"]);
  });

  it("makes room on the side asked for and takes the bound arrows along", () => {
    const { result, get, before } = run(
      `<P v="2.0"><Add><R id="cache" near="#orders-api" side="below"><B text="Cache" /></R></Add></P>`,
    );
    expect(result.errors).toEqual([]);
    const legacyBefore = before.find((element: El) => element.id === "legacy");
    expect(get("cache")).toMatchObject({ x: 520, y: 180 });
    expect(get("legacy-billing").y).toBeGreaterThan(legacyBefore.y);
    // the arrow from the gateway to the legacy box still ends on it
    const arrow = result.elements.find((element: El) => element.id === "a5");
    const tip = {
      x: arrow.x + arrow.points.at(-1)[0],
      y: arrow.y + arrow.points.at(-1)[1],
    };
    const legacy = get("legacy-billing");
    expect(tip.y).toBeGreaterThan(legacy.y - 10);
    expect(tip.y).toBeLessThan(legacy.y + legacy.height + 10);
  });

  it("puts a shape between two others and rewires the arrow", () => {
    const { result, get } = run(
      `<P v="2.0"><Add><R id="limiter" between="#api-gateway #orders-api"><B text="Rate limiter" /></R></Add><Set ref="#a4" to="#limiter" /><Add><A from="#limiter" to="#orders-api" /></Add></P>`,
    );
    expect(result.errors).toEqual([]);
    const limiter = get("limiter");
    const gateway = get("api-gateway");
    const api = get("orders-api");
    expect(limiter.x).toBeGreaterThan(gateway.x + gateway.width);
    expect(api.x).toBeGreaterThan(limiter.x + limiter.width);
    const a4 = result.elements.find((element: El) => element.id === "a4");
    expect(a4.endBinding.elementId).toBe(limiter.id);
    expect(api.boundElements.some((bound: El) => bound.id === "a4")).toBe(
      false,
    );
  });

  it("moves, duplicates, aligns and swaps", () => {
    const { result, get, before } = run(
      `<P v="2.0"><Move ref="#email-provider" dy="40" /><Dup ref="#web-client" id="web2" /><Do op="swap" ref="#auth-service #orders-api" /><Do op="align-top" ref="#web-client #api-gateway" /></P>`,
    );
    expect(result.errors).toEqual([]);
    const original = (id: string) =>
      before.find((element: El) => element.id === id);
    expect(get("email-provider").y).toBe(original("mail").y + 40);
    expect(get("web2")).toMatchObject({
      width: 160,
      backgroundColor: "#a5d8ff",
    });
    expect(get("auth-service").y).toBe(original("api").y);
    expect(get("orders-api").y).toBe(original("auth").y);
    expect(get("api-gateway").y).toBe(get("web-client").y);
  });

  it("says what it couldn't do and does the rest", () => {
    const { result, get } = run(
      `<P v="2.0"><Set ref="#nope" fill="#fff" /><Set ref="#orders-api" fill="#fff" wobble="3" /></P>`,
    );
    expect(result.errors).toEqual([
      "<Set>: nothing is called #nope",
      "<Set>: can't set wobble on #orders-api",
    ]);
    expect(get("orders-api").backgroundColor).toBe("#fff");
  });

  it("wraps elements in a new frame, and unframes keeping the children", () => {
    const wrapped = run(
      `<P v="2.0"><Add><F id="clients" name="Clients" around="#web-client #mobile-app" /></Add></P>`,
    );
    expect(wrapped.result.errors).toEqual([]);
    const frame = wrapped.get("clients");
    expect(frame).toMatchObject({ type: "frame", name: "Clients" });
    for (const name of ["web-client", "mobile-app"]) {
      const child = wrapped.get(name);
      expect(child.frameId).toBe(frame.id);
      expect(wrapped.label(name).frameId).toBe(frame.id);
      expect(child.x).toBeGreaterThan(frame.x);
      expect(child.y + child.height).toBeLessThan(frame.y + frame.height);
    }
    // an arrow that leaves the frame isn't in it
    expect(wrapped.get("a1").frameId).toBe(null);
    expect(wrapped.get("api-gateway").frameId).toBe(null);

    const cards = fixture("cards");
    const unframed = run(
      `<P v="2.0"><Del ref="#q3-roadmap" keep="children" /></P>`,
      cards,
    );
    expect(unframed.result.errors).toEqual([]);
    expect(unframed.get("q3-roadmap")).toBeUndefined();
    const research = cards.find((element: El) => element.id === "card-1");
    expect(unframed.get("research")).toMatchObject({
      frameId: null,
      x: research.x,
      y: research.y,
    });
    expect(shapes(unframed.result.elements)).toHaveLength(5);
  });

  it("reorders a row: the same places, another order", () => {
    const { result, get } = run(
      `<P v="2.0"><Move ref="#build" before="#research" /></P>`,
      fixture("cards"),
    );
    expect(result.errors).toEqual([]);
    expect(
      ["build", "research", "design", "launch"].map((name) => get(name).x),
    ).toEqual([24, 248, 472, 696]);
    expect(
      new Set(
        ["build", "research", "design", "launch"].map((name) => get(name).y),
      ),
    ).toEqual(new Set([24]));
  });

  it("puts a copy at the end of its row, and the frame grows to hold it", () => {
    const { result, get, label, before } = run(
      `<P v="2.0"><Dup ref="#research" id="extra" /><Set ref="#extra" text="Review" /></P>`,
      fixture("cards"),
    );
    expect(result.errors).toEqual([]);
    const frame = get("q3-roadmap");
    expect(get("extra")).toMatchObject({
      x: 920,
      y: 24,
      frameId: frame.id,
      width: 200,
    });
    expect(label("extra").text).toBe("Review");
    expect(label("research").text).toBe("Research");
    expect(frame.width).toBe(920 + 200 + 24);
    expect(frame.height).toBe(188);
    // the heading above the frame and the legend below it stay where they are
    const heading = (elements: El[]) =>
      elements.find((element) => element.id === get("roadmap").id);
    expect(heading(result.elements)).toMatchObject({
      x: heading(before).x,
      y: -70,
    });
    expect(get("owner-product")).toMatchObject({ x: 0, y: 240 });
  });

  it("content added to a container goes on the way the container runs", () => {
    const { result, get } = run(
      `<P v="2.0"><Add in="#q3-roadmap"><R id="test"><B text="Test" /></R><R id="review"><B text="Review" /></R></Add></P>`,
      fixture("cards"),
    );
    expect(result.errors).toEqual([]);
    // a row of cards: two more at its end, and the legend below the frame stays
    expect(get("test")).toMatchObject({ x: 920, y: 24 });
    expect(get("review")).toMatchObject({ x: 1144, y: 24 });
    expect(get("q3-roadmap").height).toBe(188);
    expect(get("owner-product")).toMatchObject({ x: 0, y: 240 });
  });

  it("a slide that grows pushes its whole row of the grid, and nothing beside it", () => {
    const slides = fixture("slides");
    const { result, get } = run(
      `<P v="2.0"><Add in="#f1"><R id="chart" w="300" h="220"><B text="Chart" /></R></Add></P>`,
      slides,
    );
    expect(result.errors).toEqual([]);
    const first = get("f1");
    expect(get("chart").frameId).toBe(first.id);
    expect(first.height).toBeGreaterThan(270);
    const grownBy = first.height - 270;
    for (const [name, x, y] of [
      ["f2", 520, 0],
      ["f3", 1040, 0],
      ["f4", 0, 310 + grownBy],
      ["f5", 520, 310 + grownBy],
      ["f6", 1040, 310 + grownBy],
    ] as const) {
      expect(get(name)).toMatchObject({ x, y, width: 480, height: 270 });
    }
    // what is in a pushed slide moves with it
    expect(get("market").y).toBe(322 + grownBy);
  });

  it("replaces a shape where it is, with its arrows", () => {
    const { result, get, label, before } = run(
      `<P v="2.0"><Rep ref="#legacy-billing"><D id="billing" fill="#ffc9c9"><B text="Billing v2" /></D></Rep></P>`,
    );
    expect(result.errors).toEqual([]);
    const old = before.find((element: El) => element.id === "legacy");
    const billing = get("billing");
    expect(billing).toMatchObject({
      type: "diamond",
      backgroundColor: "#ffc9c9",
    });
    expect(label("billing").originalText).toBe("Billing v2");
    expect(billing.x + billing.width / 2).toBeCloseTo(old.x + old.width / 2);
    expect(billing.y + billing.height / 2).toBeCloseTo(old.y + old.height / 2);
    expect(result.elements.some((element: El) => element.id === "legacy")).toBe(
      false,
    );
    expect(get("a5").endBinding.elementId).toBe(billing.id);
    expect(get("a9").startBinding.elementId).toBe(billing.id);
    // the old shape and its label
    expect(result.removed).toHaveLength(2);
    expect(result.removed).toContain("legacy");
  });

  it("inserts into a flowchart and leaves the notes beside it alone", () => {
    const flow = fixture("flow-and-notes");
    const { result, get, before } = run(
      `<P v="2.0"><Add><R id="reserve" between="#receive-order #in-stock"><B text="Reserve stock" /></R><A from="#reserve" to="#in-stock" /></Add><Set ref="#a1" to="#reserve" /></P>`,
      flow,
    );
    expect(result.errors).toEqual([]);
    const was = (id: string) => before.find((element: El) => element.id === id);
    const pushed = get("in-stock").y - was("stock").y;
    expect(pushed).toBeGreaterThan(0);
    expect(get("ship").y - was("ship").y).toBe(pushed);
    expect(get("send-receipt").y - was("receipt").y).toBe(pushed);
    expect(get("receive-order").y).toBe(0);
    for (const [name, id] of [
      ["check-with-the", "note-warehouse"],
      ["refund-policy-14", "note-refund"],
    ]) {
      expect(get(name)).toMatchObject({ x: was(id).x, y: was(id).y });
    }
    const reserve = get("reserve");
    expect(reserve.y).toBeGreaterThan(get("receive-order").y + 60);
    expect(reserve.y + reserve.height).toBeLessThan(get("in-stock").y);
    expect(get("a1").endBinding.elementId).toBe(reserve.id);
    const all = shapes(result.elements).map(box);
    expect(
      all.some((a, i) => all.some((b, j) => i < j && overlaps(a, b))),
    ).toBe(false);
  });

  it("adds after an element the way its row runs, pushing the rest of the row", () => {
    const { result, get, before } = run(
      `<P v="2.0"><Add><R id="audit" after="#event-queue"><B text="Audit log" /></R></Add></P>`,
    );
    expect(result.errors).toEqual([]);
    const was = (id: string) => before.find((element: El) => element.id === id);
    expect(get("audit")).toMatchObject({ x: 1000, y: 90 });
    expect(get("fulfilment-worker").x).toBe(was("worker").x + 240);
    expect(get("orders-api").x).toBe(was("api").x);
  });

  it("puts a new step into the connection it is placed in, said or not", () => {
    const arrows = (elements: El[]) =>
      elements
        .filter((element) => element.type === "arrow")
        .map(
          (arrow) =>
            `${arrow.startBinding?.elementId} > ${arrow.endBinding?.elementId}`,
        )
        .sort();
    const expected = [
      "p-notify > receipt",
      "receive > stock",
      "ship > p-notify",
      "stock > ship",
    ];
    // only the place
    const implied = run(
      `<P v="2.0"><Add><R id="notify" after="#ship"><B text="Notify customer" /></R></Add></P>`,
      fixture("flow-and-notes"),
    );
    expect(implied.result.errors).toEqual([]);
    expect(arrows(implied.result.elements)).toEqual(expected);
    // the rewiring spelled out as well: the same, no arrow twice
    const spelled = run(
      `<P v="2.0"><Add><R id="notify" between="#ship #send-receipt"><B text="Notify customer" /></R><A from="#notify" to="#send-receipt" /></Add><Set ref="#a3" to="#notify" /></P>`,
      fixture("flow-and-notes"),
    );
    expect(spelled.result.errors).toEqual([]);
    expect(arrows(spelled.result.elements)).toEqual(expected);
    // or by two new arrows and deleting the old one
    const replaced = run(
      `<P v="2.0"><Add><R id="notify" after="#ship"><B text="Notify customer" /></R><A from="#ship" to="#notify" /><A from="#notify" to="#send-receipt" /></Add><Del ref="#a3" /></P>`,
      fixture("flow-and-notes"),
    );
    expect(replaced.result.errors).toEqual([]);
    expect(arrows(replaced.result.elements)).toEqual(expected);
  });

  it("finishes a connection the patch wired only one half of", () => {
    // in after ship: what went from ship to the receipt goes on from the new step
    const into = run(
      `<P v="2.0"><Add><R id="notify" after="#ship"><B text="Notify" /></R><A from="#ship" to="#notify" /></Add></P>`,
      fixture("flow-and-notes"),
    );
    const links = (elements: El[]) =>
      elements
        .filter((element) => element.type === "arrow")
        .map(
          (arrow) =>
            `${arrow.startBinding?.elementId}>${arrow.endBinding?.elementId}`,
        );
    expect(into.result.errors).toEqual([]);
    expect(links(into.result.elements)).toEqual(
      expect.arrayContaining(["ship>p-notify", "p-notify>receipt"]),
    );
    expect(links(into.result.elements)).not.toContain("ship>receipt");

    // and on from the new step: what came from ship ends there
    const onwards = run(
      `<P v="2.0"><Add><R id="notify" after="#ship"><B text="Notify" /></R><A from="#notify" to="#send-receipt" /></Add></P>`,
      fixture("flow-and-notes"),
    );
    expect(links(onwards.result.elements)).toEqual(
      expect.arrayContaining(["ship>p-notify", "p-notify>receipt"]),
    );
    expect(links(onwards.result.elements)).not.toContain("ship>receipt");
  });

  it("takes what can only mean one thing: a side as the attribute, a move to coordinates, a value each", () => {
    const { result, get } = run(
      `<P v="2.0"><Add><R id="sms" below="#fulfilment-worker"><B text="SMS" /></R></Add><Move ref="#web-client" rel="40,400" /><Set ref="#auth-service #orders-api" fill="#ffc9c9 #a5d8ff" /></P>`,
    );
    expect(result.errors).toEqual([]);
    expect(get("sms").y).toBeGreaterThan(get("fulfilment-worker").y + 60);
    expect(Math.abs(get("sms").x - get("fulfilment-worker").x)).toBeLessThan(1);
    expect(get("web-client")).toMatchObject({ x: 40, y: 400 });
    expect(get("auth-service").backgroundColor).toBe("#ffc9c9");
    expect(get("orders-api").backgroundColor).toBe("#a5d8ff");
  });

  it("a replacement that names no label keeps the one there was", () => {
    const { result, label } = run(
      `<P v="2.0"><Rep ref="#legacy-billing"><D id="b" /></Rep></P>`,
    );
    expect(result.errors).toEqual([]);
    expect(label("b").originalText).toBe("Legacy billing");
  });

  it("changes a copy in the same operation", () => {
    for (const patch of [
      `<Dup ref="#launch" id="retro" fill="#d0bfff" text="Retro" />`,
      `<Dup ref="#launch" id="retro" fill="#d0bfff"><B text="Retro" /></Dup>`,
    ]) {
      const { result, get, label } = run(
        `<P v="2.0">${patch}</P>`,
        fixture("cards"),
      );
      expect(result.errors).toEqual([]);
      expect(get("retro").backgroundColor).toBe("#d0bfff");
      expect(label("retro").text).toBe("Retro");
      expect(get("launch").backgroundColor).toBe("#ffc9c9");
      expect(label("launch").text).toBe("Launch");
    }
  });

  it("a shape that is made wider pushes its neighbours along", () => {
    const { result, get, before } = run(
      `<P v="2.0"><Set ref="#api-gateway" w="320" /></P>`,
    );
    expect(result.errors).toEqual([]);
    const was = (id: string) => before.find((element: El) => element.id === id);
    expect(get("api-gateway")).toMatchObject({
      x: was("gateway").x,
      width: 320,
    });
    // the row it is in moves by what it grew; what is left of it stays
    for (const id of ["api", "queue", "worker"]) {
      expect(result.elements.find((element: El) => element.id === id).x).toBe(
        was(id).x + 160,
      );
    }
    expect(get("web-client").x).toBe(was("web").x);
    const all = shapes(result.elements).map(box);
    expect(
      all.some((a, i) => all.some((b, j) => i < j && overlaps(a, b))),
    ).toBe(false);
  });

  it("lays a tidy tree out again around what a patch adds to it", () => {
    const { result, get, label, before } = run(
      `<P v="2.0"><Add near="#cfo" side="below"><R id="controller"><B text="Controller" /></R><R id="treasurer"><B text="Treasurer" /></R><A from="#cfo" to="#controller" /><A from="#cfo" to="#treasurer" /></Add></P>`,
      fixture("orgchart"),
    );
    expect(result.errors).toEqual([]);
    const middle = (name: string) => get(name).x + get(name).width / 2;
    // on the reports' line, in order, and spaced like the reports that were there
    const row = [
      "engineering-manager",
      "design-lead",
      "controller",
      "treasurer",
    ].map(get);
    expect(new Set(row.map((element) => element.y))).toEqual(new Set([320]));
    expect(
      row.slice(1).map((element, i) => element.x - (row[i].x + row[i].width)),
    ).toEqual([60, 60, 60]);
    // parents over the middle of their children, the managers' line where it was
    expect(middle("cfo")).toBeCloseTo(
      (middle("controller") + middle("treasurer")) / 2,
    );
    expect(middle("cto")).toBeCloseTo(
      (middle("engineering-manager") + middle("design-lead")) / 2,
    );
    expect(middle("ceo")).toBeCloseTo((middle("cto") + middle("coo")) / 2);
    expect(new Set(["cto", "cfo", "coo"].map((name) => get(name).y))).toEqual(
      new Set([180]),
    );
    // the new boxes look like the reports, and their lines like the chart's lines
    const report = before.find((element: El) => element.id === "eng");
    expect(get("controller")).toMatchObject({
      backgroundColor: report.backgroundColor,
      strokeColor: report.strokeColor,
      width: report.width,
    });
    expect(label("controller").fontSize).toBe(
      before.find((element: El) => element.containerId === "eng").fontSize,
    );
    const lines = result.elements.filter(
      (element: El) =>
        element.type === "arrow" &&
        element.endBinding?.elementId === "p-controller",
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ endArrowhead: null, elbowed: true });
    // out of the manager's bottom edge, into the report's top edge
    expect(lines[0].startBinding.fixedPoint[1]).toBe(1);
    expect(lines[0].endBinding.fixedPoint[1]).toBe(0);
    const all = shapes(result.elements).map(box);
    expect(
      all.some((a, i) => all.some((b, j) => i < j && overlaps(a, b))),
    ).toBe(false);
  });

  it("reads a table off the canvas: a cell is named by its row and column, and what is written in it is its label", () => {
    const { exml, ids } = buildView(fixture("pricing-table"));
    expect(exml).toContain(
      `<R id="c1-2" rel="208,8" w="220" h="44" fill="#f1f5f9" stroke="#cbd5e1"><B text="Free" /></R>`,
    );
    expect(exml).toMatch(/<R id="c3-3" [^>]*><B text="Unlimited" \/><\/R>/);
    // the texts aren't listed again
    expect(exml).not.toContain('<T id="team"');
    expect(ids.has("team")).toBe(false);
    // boxes that only stand in a row aren't a table
    expect(buildView(fixture("architecture")).exml).not.toMatch(
      /id="c\d+-\d+"/,
    );
    expect(buildView(fixture("cards")).exml).not.toMatch(/id="c\d+-\d+"/);
  });

  it("changes what is written in a table cell through the cell", () => {
    const { result, get } = run(
      `<P v="2.0"><Set ref="#c1-3 #c3-3" family="code" align="right" /><Set ref="#c2-3" text="$12" /><Set ref="#c1-2"><B stroke="#e03131" /></Set><Del ref="#c4-3" /></P>`,
      fixture("pricing-table"),
    );
    expect(result.errors).toEqual([]);
    // as typed: a text that no longer fits its cell's width is wrapped
    const written = (text: string) =>
      result.elements.find(
        (element) => (element.originalText ?? element.text) === text,
      );
    expect(written("Team")).toMatchObject({
      fontFamily: 8,
      textAlign: "right",
      containerId: null,
    });
    expect(written("Unlimited")).toMatchObject({ fontFamily: 8 });
    expect(written("$12")).toBeDefined();
    expect(written("$9")).toBeUndefined();
    expect(written("Free")).toMatchObject({ strokeColor: "#e03131" });
    // a deleted cell takes its text along, and the cells keep their places
    expect(get("c4-3")).toBeUndefined();
    expect(written("One business day")).toBeUndefined();
    expect(get("c1-3")).toMatchObject({ x: 428, y: 8 });
    expect(buildView(result.elements).exml).toMatch(
      /<R id="c1-3" [^>]*><B text="Team" family="code" align="right" \/><\/R>/,
    );
  });

  it("sets fonts and arrowheads, and shows them where they aren't the default", () => {
    const { result, get, label } = run(
      `<P v="2.0"><Set ref="#web-client" family="serif" /><Set ref="#mobile-app"><B family="lilita" /></Set><Set ref="#a1" startArrowhead="dot" endArrowhead="none" /><Set ref="#a2" family="code" /></P>`,
    );
    expect(label("web-client").fontFamily).toBe(6);
    expect(label("mobile-app").fontFamily).toBe(7);
    expect(get("a1")).toMatchObject({
      startArrowhead: "circle",
      endArrowhead: null,
    });
    expect(buildView(result.elements).exml).toContain(
      `<A id="a1" from="#web-client" to="#api-gateway" startArrowhead="dot" endArrowhead="none" />`,
    );
    expect(result.errors).toEqual([`<Set>: can't set family="code" on #a2`]);
  });

  it("rounds and sharpens corners, and shows which a shape has", () => {
    const chart = run(
      `<P v="2.0"><Set ref="#ceo #cto" corner="sharp" /></P>`,
      fixture("orgchart"),
    );
    expect(chart.view.exml).toMatch(/<R id="ceo"[^>]* corner="round"/);
    expect(chart.result.errors).toEqual([]);
    expect(chart.get("ceo").roundness).toBeNull();
    expect(chart.get("cfo").roundness).not.toBeNull();
    expect(buildView(chart.result.elements).exml).not.toMatch(
      /<R id="ceo"[^>]* corner=/,
    );

    const { result, get } = run(
      `<P v="2.0"><Set ref="#web-client" corner="round" /><Add><D id="check" near="#api-gateway" corner="round"><B text="Ok?" /></D></Add><Set ref="#a1" corner="round" /></P>`,
    );
    expect(get("web-client").roundness).toEqual({ type: 3 });
    expect(get("check").roundness).toEqual({ type: 2 });
    expect(result.errors).toEqual([
      "<Set>: only a shape has corners, #a1 is none",
    ]);
  });

  it("leaves a tree alone that the user has rearranged, and a recolour moves nothing", () => {
    const dragged = `<P v="2.0"><Move ref="#cfo" dy="50" /></P>`;
    const chart = fixture("orgchart");
    const moved = apply(
      chart,
      parsePatch(dragged),
      buildView(chart).ids,
    ).elements;
    // (the CFO was dragged out of its line: no longer laid out as a tree, so a new report is
    // placed next to it like anything else)
    const { result, get } = run(
      `<P v="2.0"><Add><R id="controller" near="#cfo" side="below"><B text="Controller" /></R><A from="#cfo" to="#controller" /></Add></P>`,
      moved as El[],
    );
    expect(result.errors).toEqual([]);
    expect(get("ceo")).toMatchObject({ x: 420, y: 40 });
    expect(get("cto")).toMatchObject({ x: 160, y: 180 });

    const recoloured = run(
      `<P v="2.0"><Set ref="#coo" fill="#ffec99" /></P>`,
      fixture("orgchart"),
    );
    expect(recoloured.result.changed).toEqual(["coo"]);
  });

  describe("a shape that grows", () => {
    const LONG =
      "Talk to the five customers who churned last quarter and write up what they said about onboarding, pricing and support before the planning meeting";
    const heights = (get: (name: string) => El, ...names: string[]) =>
      names.map((name) => Math.round(get(name).height));
    const noOverlap = (elements: El[]) => {
      const boxes = shapes(elements).map(box);
      return boxes.every((a, i) =>
        boxes.every((b, j) => i >= j || !overlaps(a, b)),
      );
    };

    it("takes its row along in a grid, and the rows below move", () => {
      const { result, get } = run(
        `<P v="2.0"><Set ref="#billing" h="240" /></P>`,
        fixture("sticky-grid"),
      );
      expect(result.errors).toEqual([]);
      // the notes beside it are as tall as it is now, the other rows as they were
      expect(heights(get, "support", "billing", "mobile")).toEqual([
        240, 240, 240,
      ]);
      expect(heights(get, "research", "pricing", "search", "export")).toEqual([
        120, 120, 120, 120,
      ]);
      // the row below moved whole, by what the middle row grew
      expect(
        ["search", "sharing", "export"].map((name) => get(name).y),
      ).toEqual([400, 400, 400]);
      expect(
        ["research", "support", "search"].map((name) => get(name).x),
      ).toEqual([0, 0, 0]);
    });

    it("takes its column along when it gets wider", () => {
      const { get } = run(
        `<P v="2.0"><Set ref="#billing" w="320" /></P>`,
        fixture("sticky-grid"),
      );
      expect(
        ["pricing", "billing", "sharing"].map((name) => get(name).width),
      ).toEqual([320, 320, 320]);
      expect(
        ["onboarding", "mobile", "export"].map((name) => get(name).x),
      ).toEqual([520, 520, 520]);
      expect(get("research").width).toBe(160);
    });

    it("makes room when it is its label that grew", () => {
      const { result, get } = run(
        `<P v="2.0"><Set ref="#billing" text="${LONG}" /></P>`,
        fixture("sticky-grid"),
      );
      const [support, billing, mobile] = heights(
        get,
        "support",
        "billing",
        "mobile",
      );
      expect(billing).toBeGreaterThan(200);
      expect([support, mobile]).toEqual([billing, billing]);
      expect(get("sharing").y).toBeGreaterThanOrEqual(
        get("billing").y + get("billing").height,
      );
      expect(get("search").y).toBe(get("sharing").y);
      expect(noOverlap(result.elements)).toBe(true);
    });

    it("keeps the gap to the row below, whatever stands close above, patch after patch", () => {
      // (a caption stands 8 px above the grid; the rows are 20 px apart)
      const taller = run(
        `<P v="2.0"><Set ref="#billing" h="240" /></P>`,
        fixture("sticky-grid"),
      );
      const { result, get } = run(
        `<P v="2.0"><Set ref="#research" text="${LONG}" /></P>`,
        taller.result.elements,
      );
      const top = get("research").height;
      expect(top).toBeGreaterThan(200);
      // the first row grew where it stood, and the rows below are 20 px under what is above them
      expect(
        ["research", "pricing", "onboarding"].map((name) => box(get(name))),
      ).toEqual([0, 180, 360].map((x) => ({ x, y: 0, w: 160, h: top })));
      expect(
        ["support", "billing", "mobile"].map((name) => get(name).y),
      ).toEqual([1, 2, 3].map(() => top + 20));
      expect(get("sharing").y).toBe(top + 20 + 240 + 20);
      expect(get("roadmap-topics").y).toBe(taller.get("roadmap-topics").y);
      expect(noOverlap(result.elements)).toBe(true);
    });

    it("leaves a neighbour the patch sized itself as it was sized", () => {
      const { get } = run(
        `<P v="2.0"><Set ref="#billing" h="240" /><Set ref="#support" h="150" /></P>`,
        fixture("sticky-grid"),
      );
      expect(heights(get, "support", "billing", "mobile")).toEqual([
        150, 240, 240,
      ]);
    });

    it("keeps a row of cards in a frame the same height, and the frame holds them", () => {
      const { result, get } = run(
        `<P v="2.0"><Set ref="#build" text="${LONG}" /></P>`,
        fixture("cards"),
      );
      const [research, design, build, launch] = heights(
        get,
        "research",
        "design",
        "build",
        "launch",
      );
      expect(build).toBeGreaterThan(140);
      expect([research, design, launch]).toEqual([build, build, build]);
      const frame = get("q3-roadmap");
      expect(frame.y + frame.height).toBeGreaterThan(
        get("build").y + get("build").height,
      );
      expect(noOverlap(result.elements)).toBe(true);
    });

    it("moves the paragraphs below a paragraph that got longer", () => {
      const before = fixture("paragraphs");
      const { result, get } = run(
        `<P v="2.0"><Set ref="#second-paragraph-consist" text="${LONG} ${LONG}" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      const [first, second, third] = [
        "first-paragraph-clear",
        "second-paragraph-consist",
        "third-paragraph-ending",
      ].map((name) => get(name));
      const was = (element: El) =>
        before.find((other: El) => other.id === element.id);
      expect(second.height).toBeGreaterThan(was(second).height);
      expect(box(first)).toEqual(box(was(first)));
      expect([second.x, second.y, second.width]).toEqual([
        was(second).x,
        was(second).y,
        was(second).width,
      ]);
      // the gap between them is the one they had
      expect(third.y - (second.y + second.height)).toBe(
        was(third).y - (was(second).y + was(second).height),
      );
    });

    it("keeps a heading on its line when its lettering changes", () => {
      // (the generator gives a text the width of what it says: in a wider font it broke)
      const { get } = run(
        `<P v="2.0"><Set ref="#order-processing" family="code" /></P>`,
        fixture("architecture"),
      );
      expect(get("order-processing").text).toBe("Order processing");
      expect(get("order-processing").fontFamily).toBe(8);
    });
  });

  describe("a table", () => {
    const LONG =
      "Alexandra Thompson-Richardson, lead design systems engineer, with the platform team since the migration";
    /** the cells of the table, row by row, and the text standing in each */
    const read = (elements: El[]) => {
      const names = new Map(
        [...buildView(elements).ids].map(([name, id]) => [id, name]),
      );
      const texts = elements.filter((element) => element.type === "text");
      const cells = new Map<string, { cell: El; text: El }>();
      for (const cell of shapes(elements)) {
        const text = texts.find(
          (candidate) =>
            candidate.x >= cell.x &&
            candidate.x < cell.x + cell.width &&
            candidate.y >= cell.y &&
            candidate.y < cell.y + cell.height,
        );
        cells.set(names.get(cell.id)!, { cell, text });
      }
      return (name: string) => cells.get(name)!;
    };
    const column = (at: ReturnType<typeof read>, col: number) =>
      [1, 2, 3, 4].map((row) => at(`c${row}-${col}`).cell);

    it("keeps its headings on their lines when their lettering changes", () => {
      const { result } = run(
        `<P v="2.0"><Set ref="#c1-1 #c1-2 #c1-3 #c1-4"><B family="code" /></Set></P>`,
        fixture("items-table"),
      );
      const at = read(result.elements);
      expect([1, 2, 3, 4].map((col) => at(`c1-${col}`).text.text)).toEqual([
        "Item",
        "Owner",
        "Status",
        "Notes",
      ]);
      // each as wide as its cell leaves it, where it stood
      expect(at("c1-1").text).toMatchObject({
        x: at("c1-1").cell.x + 12,
        width: 160 - 24,
      });
    });

    it("makes a column as wide as its cells are made, and stays a table", () => {
      const before = fixture("items-table");
      const was = read(before);
      const { result } = run(
        `<P v="2.0"><Set ref="#c1-4 #c2-4 #c3-4 #c4-4" w="560" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      const at = read(result.elements);
      expect(column(at, 4).map((cell) => [cell.x, cell.width])).toEqual(
        column(was, 4).map((cell) => [cell.x, 560]),
      );
      // the other columns are where they were, and every row is as tall as it was
      for (const col of [1, 2, 3]) {
        expect(column(at, col).map(box)).toEqual(column(was, col).map(box));
      }
      expect(column(at, 4).map((cell) => [cell.y, cell.height])).toEqual(
        column(was, 4).map((cell) => [cell.y, cell.height]),
      );
      // a text that was wrapped has the room now
      expect(at("c2-4").text.width).toBe(560 - 24);
      expect(at("c2-4").text.text.split("\n").length).toBeLessThanOrEqual(
        was("c2-4").text.text.split("\n").length,
      );
      // and one cell made wider is its column made wider
      const one = run(
        `<P v="2.0"><Set ref="#c3-2" w="200" /></P>`,
        fixture("items-table"),
      );
      const atOne = read(one.result.elements);
      expect(column(atOne, 2).map((cell) => cell.width)).toEqual([
        200, 200, 200, 200,
      ]);
      expect(column(atOne, 3).map((cell) => cell.x)).toEqual(
        column(was, 3).map((cell) => cell.x + 60),
      );
      expect(atOne("c2-3").text.x).toBe(was("c2-3").text.x + 60);
    });

    it("makes a row as tall as the text in its cells needs, and the rows below move", () => {
      const before = fixture("items-table");
      const was = read(before);
      const { result } = run(
        `<P v="2.0"><Set ref="#c3-2" text="${LONG}" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      const at = read(result.elements);
      const text = at("c3-2").text;
      const height = at("c3-2").cell.height;
      // wrapped in its column, which is as wide as it was
      expect(text.text).toContain("\n");
      expect(at("c3-2").cell.width).toBe(was("c3-2").cell.width);
      expect(text.x + text.width).toBeLessThanOrEqual(
        at("c3-2").cell.x + at("c3-2").cell.width,
      );
      expect(height).toBeGreaterThanOrEqual(text.height + 24);
      expect(height).toBeGreaterThan(was("c3-2").cell.height);
      expect([1, 2, 3, 4].map((col) => at(`c3-${col}`).cell.height)).toEqual([
        height,
        height,
        height,
        height,
      ]);
      // the row below is as far under it as before, with its texts
      const grewBy = height - was("c3-2").cell.height;
      expect(at("c4-1").cell.y).toBe(was("c4-1").cell.y + grewBy);
      expect(at("c4-1").text.y).toBe(was("c4-1").text.y + grewBy);
      expect(at("c2-1").cell.y).toBe(was("c2-1").cell.y);
    });

    it("leaves a table alone that the patch only recolours", () => {
      const before = fixture("items-table");
      const { result } = run(
        `<P v="2.0"><Set ref="#c2-1 #c2-2" fill="#b2f2bb" /></P>`,
        before,
      );
      expect(result.changed).toHaveLength(2);
    });

    it("gives a corner the radius that is asked for", () => {
      const { result, get } = run(
        `<P v="2.0"><Set ref="#c1-1" corner="6" /><Set ref="#c1-2" corner="round" /></P>`,
        fixture("items-table"),
      );
      expect(get("c1-1").roundness).toEqual({ type: 3, value: 6 });
      expect(get("c1-2").roundness).toEqual({ type: 3 });
      const view = buildView(result.elements).exml;
      expect(view).toMatch(/<R id="c1-1"[^>]* corner="6"/);
      expect(view).toMatch(/<R id="c1-2"[^>]* corner="round"/);
    });
  });

  describe("a shape put around what is there", () => {
    const ALL =
      "#research #pricing #onboarding #support #billing #mobile #search #sharing #export";

    it("holds it with room to spare, behind it, and moves nothing", () => {
      const before = fixture("sticky-grid");
      // (as the model wrote it for "wrap everything in a rectangle")
      const { result, get } = run(
        `<P v="2.0"><Add><R id="wrapper" around="${ALL}" /></Add><Do op="back" ref="#wrapper" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      expect(box(get("wrapper"))).toEqual({
        x: -24,
        y: -24,
        w: 520 + 48,
        h: 400 + 48,
      });
      expect(get("wrapper").backgroundColor).toBe("transparent");
      expect(result.elements[0].id).toBe(get("wrapper").id);
      for (const note of shapes(before)) {
        expect(
          box(
            get(note.id) ?? result.elements.find((e: El) => e.id === note.id),
          ),
        ).toEqual(box(note));
      }
      expect(result.added).toEqual([get("wrapper").id]);
    });

    it("can be an ellipse, a part of the drawing, with a fill and a name", () => {
      const { result, get } = run(
        `<P v="2.0"><Add><E id="core" around="#billing #mobile" fill="#d0ebff"><B text="Core" /></E></Add></P>`,
        fixture("sticky-grid"),
      );
      expect(result.errors).toEqual([]);
      const core = get("core");
      expect(core.type).toBe("ellipse");
      expect(core.backgroundColor).toBe("#d0ebff");
      // the two notes are inside it, and drawn over it
      for (const name of ["billing", "mobile"]) {
        const note = get(name);
        expect(core.x).toBeLessThan(note.x);
        expect(core.x + core.width).toBeGreaterThan(note.x + note.width);
        expect(core.y).toBeLessThan(note.y);
        expect(core.y + core.height).toBeGreaterThan(note.y + note.height);
        expect(result.elements.indexOf(core)).toBeLessThan(
          result.elements.indexOf(note),
        );
      }
      const label = result.elements.find((e: El) => e.containerId === core.id);
      expect(label).toMatchObject({ text: "Core", verticalAlign: "top" });
    });
  });

  describe("what a patch says and the applier doesn't do", () => {
    it("is said, not dropped", () => {
      const { result, get } = run(
        `<P v="2.0"><Add><R id="extra" near="#billing" side="right" tilt="12"><B text="Extra" /></R></Add></P>`,
        fixture("sticky-grid"),
      );
      // the rest of it is carried out, and the turn says that a part wasn't
      expect(get("extra")).toBeDefined();
      expect(result.errors).toEqual([
        `<R id="extra">: tilt="12" wasn't carried out`,
      ]);
    });

    it("is nothing, for what is said twice or holds anyway", () => {
      // the text on the shape as well as in its label; a frame named along with a neighbour in it
      const { result, get } = run(
        `<P v="2.0"><Add in="#q3-roadmap"><R id="test" after="#build" text="Test"><B text="Test" /></R></Add></P>`,
        fixture("cards"),
      );
      expect(result.errors).toEqual([]);
      expect(get("test").frameId).toBe(get("q3-roadmap").id);
    });

    it("gives a new text the alignment it was written with", () => {
      const { result, get } = run(
        `<P v="2.0"><Add><T id="note" near="#billing" side="below" align="center" text="Centred" /></Add></P>`,
        fixture("sticky-grid"),
      );
      expect(result.errors).toEqual([]);
      expect(get("note").textAlign).toBe("center");
    });
  });

  describe("a shape that grows, in a diagram", () => {
    const LONG =
      "Talk to the five customers who churned last quarter and write up what they said about onboarding, pricing and support before the planning meeting";
    it("doesn't size the other boxes of a diagram: they are joined by arrows", () => {
      const before = fixture("architecture");
      const { get } = run(
        `<P v="2.0"><Set ref="#api-gateway" text="${LONG}" /></P>`,
        before,
      );
      expect(get("api-gateway").height).toBeGreaterThan(
        before.find((element: El) => element.id === get("api-gateway").id)
          .height,
      );
      for (const shape of shapes(before)) {
        if (shape.id !== get("api-gateway").id) {
          const now = get(shape.id) ?? shape;
          expect([shape.id, now.width, now.height]).toEqual([
            shape.id,
            shape.width,
            shape.height,
          ]);
        }
      }
    });
  });

  describe("a shape that stands in another", () => {
    const moved = (
      before: El[],
      after: El[],
      view: { ids: Map<string, string> },
    ) => {
      const names = new Map([...view.ids].map(([name, id]) => [id, name]));
      return before
        .filter((was) => {
          const now = after.find((element: El) => element.id === was.id);
          return (
            !was.containerId && (!now || now.x !== was.x || now.y !== was.y)
          );
        })
        .map((was) => names.get(was.id))
        .sort();
    };

    it("grows where it is: the card it stands in is not in its way", () => {
      const before = fixture("postcard");
      // (as the model wrote it for "make the top right icon look better and make sure the text
      // fits in it": the stamp, and the two texts in it)
      const { result, get, view } = run(
        `<P v="2.0"><Set ref="#r7" w="96" h="104" strokeWidth="2" corner="sharp" /><Set ref="#t1" size="xl" /><Set ref="#north-pole" size="sm" family="code" /><Move ref="#r7" dx="-14" dy="-4" /><Move ref="#t1" dx="-6" dy="-4" /><Move ref="#north-pole" dx="-12" dy="2" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      // nothing else moved but the lines of the heading the stamp now reaches down to
      expect(
        moved(before, result.elements, view).filter(
          (name) =>
            ![
              "r7",
              "t1",
              "north-pole",
              "merry-christmas",
              "a-happy-new",
            ].includes(name!),
        ),
      ).toEqual([]);
      const was = (name: string) =>
        before.find((element: El) => element.id === view.ids.get(name));
      expect(get("merry-christmas").x).toBe(was("merry-christmas").x);
      expect(box(get("r1"))).toEqual(box(was("r1")));
    });

    it("grows to hold a text in it that got longer, with room to read it", () => {
      const before = fixture("panels");
      // (the model can't measure a text: that it fits is the applier's to see to)
      const { result, get } = run(
        `<P v="2.0"><Set ref="#backlog" text="Backlog for the next two quarters" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      const [panel, text] = [get("r1"), get("backlog")];
      // (it grows from where it starts: it wasn't in the middle of the panel)
      expect(text.x).toBe(
        before.find((element: El) => element.id === text.id).x,
      );
      expect(text.width).toBeGreaterThan(240);
      // as much room as the cards kept at that edge
      expect(panel.x + panel.width - (text.x + text.width)).toBe(16);
      // the panel beside it made room, with what stands in it
      expect(get("r2").x).toBeGreaterThan(panel.x + panel.width);
      expect(get("build").x - get("r2").x).toBe(16);
      // a text the patch only recolours is left where it is, however close to the edge
      const stamp = fixture("postcard");
      const recoloured = run(
        `<P v="2.0"><Set ref="#north-pole" stroke="#1971c2" /></P>`,
        stamp,
      );
      expect(recoloured.result.changed).toHaveLength(1);
    });

    it("grows to hold what is put in it, and the panel beside it with it", () => {
      const before = fixture("panels");
      // (as the model wrote it for "add a card Test to Backlog, under Review")
      const { result, get } = run(
        `<P v="2.0"><Dup ref="#review" id="test" text="Test" after="#review" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      const [panel, card] = [get("r1"), get("test")];
      expect(card.y).toBeGreaterThan(get("review").y + get("review").height);
      // with the room the cards kept at the panel's bottom edge before
      expect(panel.y + panel.height - (card.y + card.height)).toBe(32);
      expect(get("r2").height).toBe(panel.height);
      expect(get("build").y).toBe(56);
    });

    it("takes a place written on a <Set> as a move there, and an empty attribute as nothing", () => {
      const before = fixture("panels");
      // (as the model wrote it: `rel` as the view shows it, and `x=""`)
      const { result, get } = run(
        `<P v="2.0"><Set ref="#review" rel="16,130" x="" fill="#ffec99" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      expect(get("review")).toMatchObject({
        x: 16,
        y: 130,
        backgroundColor: "#ffec99",
      });
    });

    it("goes where what it stands in is pushed, and stays when that grows", () => {
      const before = fixture("panels");
      // (the first panel made wider by more than a panel is wide)
      const { result, get, view, label } = run(
        `<P v="2.0"><Set ref="#r1" w="640" /></P>`,
        before,
      );
      expect(result.errors).toEqual([]);
      // the panel beside it moved whole: its heading, its rule, its card
      expect(moved(before, result.elements, view)).toEqual([
        "build",
        "doing",
        "l1",
        "r2",
      ]);
      const was = (name: string) =>
        before.find((element: El) => element.id === view.ids.get(name));
      for (const name of ["r2", "doing", "l1", "build"]) {
        expect([name, get(name).x - was(name).x]).toEqual([name, 400]);
      }
      expect(label("build").x).toBeGreaterThan(get("build").x);
    });
  });
});
