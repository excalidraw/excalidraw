/**
 * A patch as the server sends it (`patch` stream event): the edit model's answer, parsed there
 * (`libs/server/tta/src/lib/edit/patch.ts` in the server repo, whose types and placement helpers
 * these are; the XML parser stays on the server). Refs are the names of the view the request
 * carried (`buildView`).
 */
/** the side of an element something is put on */
export type Side = "right" | "left" | "above" | "below";

/** An element written inside `<Add>` or `<Rep>`, as the model wrote it. */
export type PatchNode = {
  tag: string;
  attrs: Record<string, string>;
  children: PatchNode[];
};

/** Where an added or moved element goes: by relation to what is there, never by coordinates. */
export type Where = {
  near?: string;
  side?: Side;
  between?: [string, string];
  in?: string;
  before?: string;
  after?: string;
  around?: string[];
  dx?: number;
  dy?: number;
  /** a move to a place given as coordinates (the top-left corner, as the view shows `rel`) */
  at?: { x: number; y: number };
};

export type PatchOp =
  | {
      op: "set";
      refs: string[];
      attrs: Record<string, string>;
      /** attributes for the elements' bound labels (the `<B>` child) */
      label?: Record<string, string>;
    }
  | { op: "del"; refs: string[]; keepChildren: boolean }
  | { op: "add"; where: Where; nodes: PatchNode[] }
  | { op: "move"; refs: string[]; where: Where }
  | {
      op: "dup";
      ref: string;
      id?: string;
      where: Where;
      /** changes to the copy, as a `<Set>` on it would make them */
      attrs: Record<string, string>;
      label?: Record<string, string>;
    }
  | { op: "do"; action: string; refs: string[] }
  | { op: "rep"; ref: string; nodes: PatchNode[] };

export type Patch = {
  /** set when the model says the request is not a patch (`handover="generate"`) */
  handover: string | null;
  ops: PatchOp[];
  errors: string[];
};

const SIDES: readonly string[] = ["right", "left", "above", "below"];
/** what models write for the sides */
const SIDE_ALIASES: Record<string, Side> = {
  top: "above",
  bottom: "below",
  under: "below",
};
/** a side written as the attribute (`below="#x"`): what `near="#x" side="below"` says */
const SIDE_ATTRS: Record<string, Side> = {
  below: "below",
  under: "below",
  above: "above",
  over: "above",
  right: "right",
  rightOf: "right",
  "right-of": "right",
  left: "left",
  leftOf: "left",
  "left-of": "left",
};
const WHERE_ATTRS = [
  "near",
  "side",
  "between",
  "in",
  "before",
  "after",
  "around",
  "dx",
  "dy",
  ...Object.keys(SIDE_ATTRS),
];

/** `#a #b`, `#a,#b` or `a b` → `["a", "b"]` */
export const parseRefs = (value: string | undefined): string[] =>
  (value ?? "")
    .split(/[\s,;]+/)
    .map((ref) => ref.replace(/^#/, ""))
    .filter(Boolean);

/** `#id`, or `#id;right;0.5` as arrows are written in a drawing → `id` */
export const parseRef = (value: string | undefined): string | undefined =>
  value?.trim().split(";")[0].replace(/^#/, "") || undefined;

const parseWhere = (
  attrs: Record<string, string>,
  errors: string[],
  context: string,
): Where => {
  const where: Where = {};
  if (attrs.near) {
    where.near = parseRef(attrs.near);
  }
  if (attrs.side) {
    const side = SIDE_ALIASES[attrs.side] ?? attrs.side;
    if (SIDES.includes(side)) {
      where.side = side as Side;
    } else {
      errors.push(`${context}: unknown side "${attrs.side}"`);
    }
  }
  for (const [key, side] of Object.entries(SIDE_ATTRS)) {
    if (attrs[key] && !where.near) {
      where.near = parseRef(attrs[key]);
      where.side = side;
    }
  }
  if (attrs.between) {
    const [a, b] = parseRefs(attrs.between);
    if (a && b) {
      where.between = [a, b];
    } else {
      errors.push(`${context}: between needs two ids`);
    }
  }
  for (const key of ["in", "before", "after"] as const) {
    if (attrs[key]) {
      where[key] = parseRef(attrs[key]);
    }
  }
  if (attrs.around) {
    where.around = parseRefs(attrs.around);
  }
  for (const key of ["dx", "dy"] as const) {
    if (attrs[key] !== undefined) {
      const value = Number(attrs[key]);
      if (Number.isFinite(value)) {
        where[key] = value;
      } else {
        errors.push(`${context}: ${key} is not a number`);
      }
    }
  }
  return where;
};

const without = (attrs: Record<string, string>, keys: readonly string[]) =>
  Object.fromEntries(
    Object.entries(attrs).filter(([key]) => !keys.includes(key)),
  );

/** Text before or after the `<P>` element is ignored: only the first patch counts. */
/** The placement attributes of a node inside `<Add>`, and the node without them. */
export const splitWhere = (node: PatchNode, errors: string[]) => ({
  where: parseWhere(node.attrs, errors, `<${node.tag}>`),
  attrs: without(node.attrs, WHERE_ATTRS),
});
