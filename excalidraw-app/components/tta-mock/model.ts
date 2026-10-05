// TTA sidebar MOCK — scripted "model". Not product code (see tta_bible.md).
//
// Produces diagram specs from prompts and applies follow-up edits to the
// previous spec, keeping element ids stable across turns (like the real
// server's chat-scoped stable ids) so follow-ups update the canvas in place.

import type { ExcalidrawElementSkeleton } from "@excalidraw/element";

export type Skeleton = ExcalidrawElementSkeleton;

type Shape = "rectangle" | "ellipse" | "diamond";
type Tone = "primary" | "accent" | "neutral" | "danger" | "solid" | "none";

export type SpecNode = {
  id: string;
  shape: Shape;
  text?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: Tone;
  muted?: boolean;
};

export type SpecEdge = {
  id: string;
  from: string;
  to: string;
  label?: string;
  /** relative waypoints (from the start point) for non-straight edges */
  via?: [number, number][];
  noHead?: boolean;
};

export type SpecText = {
  id: string;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  muted?: boolean;
};

export type Palette = {
  primary: string;
  accent: string;
  neutral: string;
  danger: string;
  solid: string;
};

export type Spec = {
  kind: "flow" | "mind" | "wire" | "arch" | "generic";
  nodes: SpecNode[];
  edges: SpecEdge[];
  texts: SpecText[];
  palette: Palette;
};

const PALETTES: Record<string, Palette> = {
  default: {
    primary: "#a5d8ff",
    accent: "#b2f2bb",
    neutral: "#e9ecef",
    danger: "#ffc9c9",
    solid: "#6965db",
  },
  green: {
    primary: "#b2f2bb",
    accent: "#d3f9d8",
    neutral: "#e9ecef",
    danger: "#ffc9c9",
    solid: "#2f9e44",
  },
  violet: {
    primary: "#d0bfff",
    accent: "#e5dbff",
    neutral: "#e9ecef",
    danger: "#ffc9c9",
    solid: "#7048e8",
  },
  orange: {
    primary: "#ffd8a8",
    accent: "#ffec99",
    neutral: "#e9ecef",
    danger: "#ffc9c9",
    solid: "#e8590c",
  },
};

const COLOR_WORDS: Record<string, string> = {
  blue: "#a5d8ff",
  green: "#b2f2bb",
  red: "#ffc9c9",
  yellow: "#ffec99",
  purple: "#d0bfff",
  violet: "#d0bfff",
  orange: "#ffd8a8",
  pink: "#fcc2d7",
  teal: "#96f2d7",
  cyan: "#99e9f2",
  gray: "#e9ecef",
  grey: "#e9ecef",
};

const n = (
  id: string,
  shape: Shape,
  text: string | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  tone: Tone,
  muted?: boolean,
): SpecNode => ({ id, shape, text, x, y, w, h, tone, muted });

const flowSpec = (): Spec => ({
  kind: "flow",
  palette: PALETTES.default,
  nodes: [
    n("start", "ellipse", "Start", 60, 0, 160, 64, "neutral"),
    n(
      "input",
      "rectangle",
      "Enter email & password",
      20,
      124,
      240,
      76,
      "primary",
    ),
    n("valid", "diamond", "Valid?", 65, 260, 150, 110, "accent"),
    n("error", "rectangle", "Show error", 350, 277, 170, 76, "danger"),
    n("create", "rectangle", "Create account", 40, 430, 200, 72, "primary"),
    n("email", "rectangle", "Send welcome email", 40, 562, 200, 72, "primary"),
    n("done", "ellipse", "Done", 60, 694, 160, 64, "neutral"),
  ],
  edges: [
    { id: "e1", from: "start", to: "input" },
    { id: "e2", from: "input", to: "valid" },
    { id: "e3", from: "valid", to: "create", label: "yes" },
    { id: "e4", from: "valid", to: "error", label: "no" },
    { id: "e5", from: "error", to: "input", via: [[0, -115]] },
    { id: "e6", from: "create", to: "email" },
    { id: "e7", from: "email", to: "done" },
  ],
  texts: [],
});

const mindSpec = (): Spec => ({
  kind: "mind",
  palette: PALETTES.violet,
  nodes: [
    n("hub", "ellipse", "Product launch", 250, 190, 230, 96, "primary"),
    n("goals", "rectangle", "Goals", 0, 0, 170, 64, "accent"),
    n("audience", "rectangle", "Audience", 560, 0, 170, 64, "accent"),
    n("channels", "rectangle", "Channels", 600, 206, 170, 64, "accent"),
    n("timeline", "rectangle", "Timeline", 560, 410, 170, 64, "accent"),
    n("budget", "rectangle", "Budget", 0, 410, 170, 64, "accent"),
    n("risks", "rectangle", "Risks", -40, 206, 170, 64, "accent"),
  ],
  edges: ["goals", "audience", "channels", "timeline", "budget", "risks"].map(
    (to, i) => ({ id: `m${i}`, from: "hub", to, noHead: true }),
  ),
  texts: [],
});

const wireSpec = (): Spec => ({
  kind: "wire",
  palette: PALETTES.default,
  nodes: [
    n("frame", "rectangle", undefined, 0, 0, 360, 500, "none"),
    n("email", "rectangle", "you@example.com", 40, 132, 280, 48, "none", true),
    n("password", "rectangle", "••••••••", 40, 222, 280, 48, "none", true),
    n("submit", "rectangle", "Sign in", 40, 304, 280, 52, "solid"),
  ],
  edges: [],
  texts: [
    { id: "title", text: "Welcome back", x: 40, y: 40, fontSize: 28 },
    {
      id: "emailLabel",
      text: "Email",
      x: 40,
      y: 104,
      fontSize: 16,
      muted: true,
    },
    {
      id: "pwLabel",
      text: "Password",
      x: 40,
      y: 194,
      fontSize: 16,
      muted: true,
    },
    {
      id: "forgot",
      text: "Forgot password?",
      x: 40,
      y: 378,
      fontSize: 16,
      muted: true,
    },
    {
      id: "signup",
      text: "New here? Create an account",
      x: 40,
      y: 440,
      fontSize: 16,
    },
  ],
});

const archSpec = (): Spec => ({
  kind: "arch",
  palette: PALETTES.default,
  nodes: [
    n("web", "ellipse", "Web app", 0, 150, 170, 76, "neutral"),
    n("gw", "rectangle", "API gateway", 250, 150, 180, 76, "primary"),
    n("auth", "rectangle", "Auth service", 520, 20, 190, 70, "accent"),
    n("orders", "rectangle", "Orders service", 520, 154, 190, 70, "accent"),
    n("pay", "rectangle", "Payments service", 520, 288, 190, 70, "accent"),
    n("db", "rectangle", "Postgres", 800, 154, 150, 70, "neutral"),
    n("queue", "rectangle", "Event queue", 800, 288, 150, 70, "neutral"),
  ],
  edges: [
    { id: "a1", from: "web", to: "gw" },
    { id: "a2", from: "gw", to: "auth" },
    { id: "a3", from: "gw", to: "orders" },
    { id: "a4", from: "gw", to: "pay" },
    { id: "a5", from: "orders", to: "db" },
    { id: "a6", from: "pay", to: "queue" },
  ],
  texts: [],
});

const genericSpec = (prompt: string): Spec => {
  const words = prompt
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .split(/\s+/)
    .filter((word) => word.length > 3)
    .slice(0, 4);
  const steps = words.length >= 3 ? words : ["Idea", "Plan", "Build", "Ship"];
  return {
    kind: "generic",
    palette: PALETTES.green,
    nodes: steps.map((word, i) =>
      n(
        `s${i}`,
        "rectangle",
        word[0].toUpperCase() + word.slice(1),
        i * 230,
        0,
        170,
        72,
        i === 0 ? "accent" : "primary",
      ),
    ),
    edges: steps
      .slice(1)
      .map((_, i) => ({ id: `g${i}`, from: `s${i}`, to: `s${i + 1}` })),
    texts: [],
  };
};

export const createSpec = (prompt: string): Spec => {
  const p = prompt.toLowerCase();
  if (/mind ?map|brainstorm|ideas/.test(p)) {
    return mindSpec();
  }
  if (/wireframe|login|screen|mockup|\bui\b|page/.test(p)) {
    return wireSpec();
  }
  if (/architecture|microservice|system|backend|infra|service/.test(p)) {
    return archSpec();
  }
  if (/flow|process|sign ?up|onboarding|steps/.test(p)) {
    return flowSpec();
  }
  return genericSpec(prompt);
};

const clone = (spec: Spec): Spec => JSON.parse(JSON.stringify(spec));

const nodeBounds = (spec: Spec) => {
  const xs = spec.nodes.map((node) => [node.x, node.x + node.w]).flat();
  const ys = spec.nodes.map((node) => [node.y, node.y + node.h]).flat();
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
};

let addCounter = 0;

/** Applies a follow-up prompt to the previous spec. */
export const applyFollowUp = (prev: Spec, prompt: string): Spec => {
  const spec = clone(prev);
  const p = prompt.toLowerCase();
  let changed = false;

  const color = Object.keys(COLOR_WORDS).find((word) =>
    new RegExp(`\\b${word}\\b`).test(p),
  );
  if (color) {
    spec.palette = {
      ...spec.palette,
      primary: COLOR_WORDS[color],
      accent: COLOR_WORDS[color],
    };
    changed = true;
  }

  const removeMatch = p.match(/\b(?:remove|delete|drop)\s+(?:the\s+)?(.+)/);
  if (removeMatch) {
    const needle = removeMatch[1].split(/\s+/)[0];
    const victim = spec.nodes.find((node) =>
      node.text?.toLowerCase().includes(needle),
    );
    if (victim) {
      spec.nodes = spec.nodes.filter((node) => node !== victim);
      spec.edges = spec.edges.filter(
        (edge) => edge.from !== victim.id && edge.to !== victim.id,
      );
      changed = true;
    }
  }

  const addMatch = prompt.match(/\badd\s+(?:an?\s+|the\s+)?(.+)/i);
  if (addMatch) {
    const label = addMatch[1]
      .replace(/\b(step|node|box|stage)\b/gi, "")
      .replace(/\s+(at|to|after|before)\s+.*$/i, "")
      .trim();
    const text =
      (label[0]?.toUpperCase() ?? "") + label.slice(1, 26) || "New step";
    const id = `add${++addCounter}`;
    const { maxX, maxY, minX } = nodeBounds(spec);
    if (spec.kind === "mind") {
      const hub = spec.nodes[0];
      spec.nodes.push(
        n(id, "rectangle", text, hub.x + 30, maxY + 90, 170, 64, "accent"),
      );
      spec.edges.push({ id: `${id}e`, from: hub.id, to: id, noHead: true });
    } else if (spec.kind === "arch" || spec.kind === "generic") {
      const last = spec.nodes[spec.nodes.length - 1];
      spec.nodes.push(
        n(
          id,
          "rectangle",
          text,
          spec.kind === "arch" ? last.x : maxX + 60,
          spec.kind === "arch" ? maxY + 64 : last.y,
          190,
          70,
          "primary",
        ),
      );
      spec.edges.push({ id: `${id}e`, from: last.id, to: id });
    } else if (spec.kind === "wire") {
      const submit = spec.nodes.find((node) => node.id === "submit");
      spec.nodes.push(
        n(
          id,
          "rectangle",
          text,
          40,
          submit ? submit.y : 300,
          280,
          48,
          "none",
          true,
        ),
      );
      for (const node of spec.nodes) {
        if (node.id === "submit") {
          node.y += 80;
        }
        if (node.id === "frame") {
          node.h += 80;
        }
      }
      for (const t of spec.texts) {
        if (t.id === "forgot" || t.id === "signup") {
          t.y += 80;
        }
      }
    } else {
      // flow: insert before the terminal node
      const done = spec.nodes.find((node) => node.id === "done");
      const intoDone = spec.edges.find((edge) => edge.to === "done");
      if (done && intoDone) {
        spec.nodes.push(
          n(id, "rectangle", text, 40, done.y, 200, 72, "primary"),
        );
        done.y += 132;
        intoDone.to = id;
        spec.edges.push({ id: `${id}e`, from: id, to: "done" });
      } else {
        spec.nodes.push(
          n(id, "rectangle", text, minX, maxY + 60, 200, 72, "primary"),
        );
      }
    }
    changed = true;
  }

  if (/horizontal|left to right|sideways/.test(p) && spec.kind === "flow") {
    for (const node of spec.nodes) {
      const cx = node.x + node.w / 2;
      const cy = node.y + node.h / 2;
      node.x = cy * 1.25 - node.w / 2;
      node.y = cx - node.h / 2;
    }
    for (const edge of spec.edges) {
      edge.via = edge.via?.map(([dx, dy]) => [dy, dx]);
    }
    changed = true;
  }

  if (/bigger|larger/.test(p) || /smaller/.test(p)) {
    const f = /smaller/.test(p) ? 0.8 : 1.25;
    for (const node of spec.nodes) {
      node.x *= f;
      node.y *= f;
      node.w *= f;
      node.h *= f;
    }
    for (const t of spec.texts) {
      t.x *= f;
      t.y *= f;
      t.fontSize *= f;
    }
    changed = true;
  }

  if (!changed) {
    // unknown instruction — "the model" still does something related
    const { minX, maxY } = nodeBounds(spec);
    spec.texts.push({
      id: `note${++addCounter}`,
      text: `Note: ${prompt.slice(0, 40)}`,
      x: minX,
      y: maxY + 40,
      fontSize: 16,
      muted: true,
    });
  }
  return spec;
};

const PALETTE_CYCLE = ["default", "green", "violet", "orange"];

/** "Regenerate": same structure, different look (avoid-similarity stand-in). */
export const varySpec = (prev: Spec): Spec => {
  const spec = clone(prev);
  const currentIndex = PALETTE_CYCLE.findIndex(
    (name) => PALETTES[name].solid === prev.palette.solid,
  );
  spec.palette =
    PALETTES[PALETTE_CYCLE[(currentIndex + 1) % PALETTE_CYCLE.length]];
  return spec;
};

// -----------------------------------------------------------------------------

const toneColor = (palette: Palette, tone: Tone) =>
  tone === "none" ? "transparent" : palette[tone];

const anchor = (node: SpecNode, towards: SpecNode) => {
  const dx = towards.x + towards.w / 2 - (node.x + node.w / 2);
  const dy = towards.y + towards.h / 2 - (node.y + node.h / 2);
  if (Math.abs(dy) >= Math.abs(dx)) {
    return dy > 0
      ? { x: node.x + node.w / 2, y: node.y + node.h }
      : { x: node.x + node.w / 2, y: node.y };
  }
  return dx > 0
    ? { x: node.x + node.w, y: node.y + node.h / 2 }
    : { x: node.x, y: node.y + node.h / 2 };
};

/**
 * Skeletons in stream order: each node, then any edge whose endpoints are
 * both already emitted. Ids are namespaced per chat and stable across turns.
 */
export const toSkeletons = (spec: Spec, ns: string): Skeleton[] => {
  const out: Skeleton[] = [];
  const emitted = new Set<string>();
  const byId = new Map(spec.nodes.map((node) => [node.id, node]));
  const pendingEdges = [...spec.edges];

  const flushEdges = () => {
    for (const edge of [...pendingEdges]) {
      if (!emitted.has(edge.from) || !emitted.has(edge.to)) {
        continue;
      }
      pendingEdges.splice(pendingEdges.indexOf(edge), 1);
      const from = byId.get(edge.from)!;
      const to = byId.get(edge.to)!;
      const target = edge.via ? { ...to } : to;
      const start = anchor(
        from,
        edge.via ? { ...from, y: from.y - 1000 } : target,
      );
      const end = edge.via
        ? { x: to.x + to.w, y: to.y + to.h / 2 }
        : anchor(to, from);
      const points: [number, number][] = [[0, 0]];
      for (const [vx, vy] of edge.via ?? []) {
        points.push([vx, vy]);
      }
      points.push([end.x - start.x, end.y - start.y]);
      out.push({
        type: "arrow",
        id: `${ns}-${edge.id}`,
        x: start.x,
        y: start.y,
        points,
        strokeColor: "#1e1e1e",
        endArrowhead: edge.noHead ? null : "arrow",
        start: { id: `${ns}-${edge.from}` },
        end: { id: `${ns}-${edge.to}` },
        ...(edge.label
          ? {
              label: {
                id: `${ns}-${edge.id}-label`,
                text: edge.label,
                fontSize: 16,
              },
            }
          : {}),
      } as unknown as Skeleton);
    }
  };

  for (const node of spec.nodes) {
    out.push({
      type: node.shape,
      id: `${ns}-${node.id}`,
      x: node.x,
      y: node.y,
      width: node.w,
      height: node.h,
      backgroundColor: toneColor(spec.palette, node.tone),
      fillStyle: "solid",
      strokeColor: node.tone === "none" ? "#868e96" : "#1e1e1e",
      roundness: node.shape === "rectangle" ? { type: 3 } : null,
      ...(node.text
        ? {
            label: {
              id: `${ns}-${node.id}-label`,
              text: node.text,
              fontSize: node.h < 60 ? 16 : 20,
              strokeColor:
                node.tone === "solid"
                  ? "#ffffff"
                  : node.muted
                  ? "#868e96"
                  : "#1e1e1e",
              ...(node.muted ? { textAlign: "left" } : {}),
            },
          }
        : {}),
    } as Skeleton);
    emitted.add(node.id);
    flushEdges();
  }

  for (const t of spec.texts) {
    out.push({
      type: "text",
      id: `${ns}-${t.id}`,
      x: t.x,
      y: t.y,
      text: t.text,
      fontSize: t.fontSize,
      strokeColor: t.muted ? "#868e96" : "#1e1e1e",
    } as Skeleton);
  }
  return out;
};
