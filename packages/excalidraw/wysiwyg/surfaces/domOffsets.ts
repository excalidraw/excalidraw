/**
 * Mapping between the rich surface's DOM and offsets into the text it shows
 * (§12.4). The DOM is one block per layout line:
 *
 *   root > div.rt-line[data-start, data-end, data-hang-end, data-hard]
 *        > span[data-start] > Text           (a run, `.rt-hang` for the
 *                                             whitespace dropped at a wrap)
 *        | br[data-rt-sentinel]              (an empty line)
 *
 * A hard "\n" is not in the DOM: `data-hard="1"` stands for it. Everything
 * here reads the DOM as it is, so it also works on a DOM the browser (an
 * IME, autocorrect, an extension) changed under us: offsets are always into
 * `readDomText(root)`, which equals the model's text while the two are in
 * sync.
 */

export const RICH_LINE_CLASS = "rt-line";
export const RICH_HANG_CLASS = "rt-hang";
export const RICH_SENTINEL_ATTR = "data-rt-sentinel";

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const DOCUMENT_POSITION_PRECEDING = 2;

const isBr = (node: Node) => node.nodeName === "BR";

const collectLeaves = (node: Node, out: Node[]) => {
  if (node.nodeType === TEXT_NODE || isBr(node)) {
    out.push(node);
    return;
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    collectLeaves(child, out);
  }
};

// the line divs the surface rendered, as opposed to ones the browser made
// (by splitting a line, it clones the div, attributes and all)
const renderedLines = new WeakSet<Node>();
// the line each leaf was rendered in, wherever the browser moved it since
// (merging a line into the one before it, it moves the line's nodes)
const leafLines = new WeakMap<Node, HTMLElement>();

/** a line div the surface rendered, with the leaves it was rendered with */
export const markRenderedLine = (line: HTMLElement) => {
  renderedLines.add(line);
  const leaves: Node[] = [];
  collectLeaves(line, leaves);
  for (const leaf of leaves) {
    leafLines.set(leaf, line);
  }
};

export const isRenderedLine = (node: Node | null | undefined) =>
  !!node && renderedLines.has(node);

const BLOCK_TAGS = new Set([
  "DIV",
  "P",
  "LI",
  "UL",
  "OL",
  "PRE",
  "BLOCKQUOTE",
  "SECTION",
  "ARTICLE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
]);

const isElement = (node: Node): node is Element =>
  node.nodeType === ELEMENT_NODE;

/** a leaf that holds text: a Text node, or a `<br>` the browser put in */
type Atom = {
  node: Node;
  /** offset into the text */
  start: number;
  length: number;
};

type Block = {
  /** the root's children that make it up (a block, plus inline stragglers) */
  nodes: Node[];
  start: number;
  end: number;
  atoms: Atom[];
  /** whether a "\n" follows it */
  hard: boolean;
  /** the rendered line its last leaf was rendered in, when known */
  lastLine: HTMLElement | null;
};

const isHardLine = (node: Node) =>
  isElement(node) &&
  (BLOCK_TAGS.has(node.nodeName) || isRenderedLine(node)) &&
  (node as HTMLElement).dataset?.hard === "1";

/**
 * The root's content as blocks of text. Between two blocks there is a "\n"
 * when the first is hard, or when the second is a block the browser made
 * (a line it split). Inline nodes the browser put directly in the root join
 * the block before them. In a block, a `<br>` is a "\n", unless it's our
 * empty-line sentinel or the last thing in the block (a placeholder that
 * keeps an empty block open).
 *
 * A block is hard when the line its last leaf was rendered in is: a line
 * the browser merged into the one before it (Android's backspace, an IME
 * over lines) ends where it ended, so the block takes its break, not the
 * surviving div's. A block with no leaf we rendered goes by its own div.
 */
const readBlocks = (root: Node): { blocks: Block[]; text: string } => {
  const blocks: Block[] = [];
  let text = "";
  let current: Block | null = null;

  const appendLeaves = (block: Block, node: Node) => {
    const leaves: Node[] = [];
    collectLeaves(node, leaves);
    leaves.forEach((leaf, index) => {
      block.lastLine = leafLines.get(leaf) ?? block.lastLine;
      let leafText = "";
      if (leaf.nodeType === TEXT_NODE) {
        leafText = (leaf as Text).data;
      } else if (
        !(leaf as Element).hasAttribute(RICH_SENTINEL_ATTR) &&
        leaves
          .slice(index + 1)
          .some((next) => isBr(next) || (next as Text).data.length > 0)
      ) {
        leafText = "\n";
      }
      block.atoms.push({
        node: leaf,
        start: text.length,
        length: leafText.length,
      });
      text += leafText;
    });
    block.end = text.length;
  };

  const close = (block: Block) => {
    block.hard = isHardLine(block.lastLine ?? block.nodes[0]);
  };

  for (let child = root.firstChild; child; child = child.nextSibling) {
    const ours = isRenderedLine(child);
    const isBlock =
      ours || (isElement(child) && BLOCK_TAGS.has(child.nodeName));
    if (!isBlock && current) {
      current.nodes.push(child);
      appendLeaves(current, child);
      continue;
    }
    if (current) {
      close(current);
      if (current.hard || !ours) {
        text += "\n";
      }
    }
    current = {
      nodes: [child],
      start: text.length,
      end: text.length,
      atoms: [],
      hard: false,
      lastLine: null,
    };
    blocks.push(current);
    appendLeaves(current, child);
  }
  if (current) {
    close(current);
  }
  return { blocks, text };
};

/** the text the root shows, "\n" included */
export const readDomText = (root: HTMLElement): string => readBlocks(root).text;

/** whether the leaf `atom` comes before the point `(node, nodeOffset)` */
const isBeforePoint = (atom: Node, node: Node, nodeOffset: number) => {
  if (!isElement(node)) {
    return !!(node.compareDocumentPosition(atom) & DOCUMENT_POSITION_PRECEDING);
  }
  const ref = node.childNodes[nodeOffset];
  if (ref) {
    return (
      ref !== atom &&
      !ref.contains(atom) &&
      !!(ref.compareDocumentPosition(atom) & DOCUMENT_POSITION_PRECEDING)
    );
  }
  return (
    node.contains(atom) ||
    !!(node.compareDocumentPosition(atom) & DOCUMENT_POSITION_PRECEDING)
  );
};

/**
 * The offset into `readDomText(root)` of the DOM point `(node, nodeOffset)`
 * (a selection's end, a target range's). A point between lines is the start
 * of the next; a point outside the root clamps to its start or end.
 */
export const domToOffset = (
  root: HTMLElement,
  node: Node,
  nodeOffset: number,
): number => {
  const { blocks, text } = readBlocks(root);
  if (node === root) {
    const child = root.childNodes[nodeOffset];
    if (!child) {
      return text.length;
    }
    const block = blocks.find((block) => block.nodes.includes(child));
    if (!block) {
      return text.length;
    }
    if (block.nodes[0] === child) {
      return block.start;
    }
    // an inline straggler: where its text starts
    const atom = block.atoms.find(
      (atom) => atom.node === child || child.contains(atom.node),
    );
    return atom ? atom.start : block.end;
  }
  if (!root.contains(node)) {
    return root.compareDocumentPosition(node) & DOCUMENT_POSITION_PRECEDING
      ? 0
      : text.length;
  }
  let top: Node = node;
  while (top.parentNode && top.parentNode !== root) {
    top = top.parentNode;
  }
  const block = blocks.find((block) => block.nodes.includes(top));
  if (!block) {
    return text.length;
  }
  let offset = block.start;
  for (const atom of block.atoms) {
    if (atom.node === node) {
      return (
        atom.start +
        (node.nodeType === TEXT_NODE
          ? Math.max(0, Math.min(nodeOffset, atom.length))
          : nodeOffset > 0
          ? atom.length
          : 0)
      );
    }
    if (!isBeforePoint(atom.node, node, nodeOffset)) {
      break;
    }
    offset = atom.start + atom.length;
  }
  return offset;
};

/**
 * The DOM point for `offset` into `readDomText(root)`: in the text node it
 * falls in (at a run boundary, the end of the run before it), or at the
 * start of an empty line. At a soft break, where a line ends and the next
 * starts, `"upstream"` is the end of the first and `"downstream"` the start
 * of the next.
 */
export const offsetToDom = (
  root: HTMLElement,
  offset: number,
  affinity: "upstream" | "downstream",
): { node: Node; offset: number } => {
  const { blocks, text } = readBlocks(root);
  if (!blocks.length) {
    return { node: root, offset: 0 };
  }
  const target = Math.max(0, Math.min(offset, text.length));
  const candidates = blocks.filter(
    (block) => block.start <= target && target <= block.end,
  );
  const block =
    (affinity === "upstream" ? candidates[0] : candidates.at(-1)) ??
    // (between blocks: there is a "\n" there, the start of the next)
    blocks.find((block) => block.start >= target) ??
    blocks[blocks.length - 1];

  const atom = block.atoms.find(
    (atom) =>
      atom.node.nodeType === TEXT_NODE &&
      atom.start <= target &&
      target <= atom.start + atom.length,
  );
  if (atom) {
    return { node: atom.node, offset: target - atom.start };
  }
  // an empty line (before its sentinel), or next to a `<br>`
  const next = block.atoms.find((leaf) => leaf.start >= target);
  if (next) {
    const parent = next.node.parentNode!;
    return {
      node: parent,
      offset: Array.prototype.indexOf.call(parent.childNodes, next.node),
    };
  }
  const last = block.nodes[block.nodes.length - 1];
  return { node: last, offset: last.childNodes.length };
};

/**
 * Which line a collapsed caret at the DOM point `(node, nodeOffset)` shows
 * on, when its offset is a soft break's (the end of a line and the start of
 * the next): `"upstream"` at the end of the first, as a click past a
 * wrapped line's end puts it, else `"downstream"`.
 */
export const getDomPointAffinity = (
  root: HTMLElement,
  node: Node,
  nodeOffset: number,
): "upstream" | "downstream" => {
  if (node === root || !root.contains(node)) {
    return "downstream";
  }
  let top: Node = node;
  while (top.parentNode && top.parentNode !== root) {
    top = top.parentNode;
  }
  const { blocks } = readBlocks(root);
  const index = blocks.findIndex((block) => block.nodes.includes(top));
  const block = blocks[index];
  const next = blocks[index + 1];
  return block &&
    next &&
    !block.hard &&
    isRenderedLine(next.nodes[0]) &&
    next.start === block.end &&
    domToOffset(root, node, nodeOffset) === block.end
    ? "upstream"
    : "downstream";
};
