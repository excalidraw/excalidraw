export type ListKind = "bullet" | "checklist";

export interface ParsedListLine {
  kind: ListKind;
  indent: string;
  marker: string;
  checked?: boolean;
  content: string;
}

const RE_CHECKLIST_BRACKET = /^(\s*)(?:[-*]\s+)?\[([ xX])\]\s(.*)$/;
const RE_CHECKLIST_UNICODE = /^(\s*)([☐☑✓✔])\s(.*)$/;
const RE_BULLET = /^(\s*)([-*•◦▪])\s(.*)$/;

export const BULLET_PREFIX = "• ";
export const CHECKLIST_UNCHECKED_PREFIX = "☐ ";
export const CHECKLIST_CHECKED_PREFIX = "☑ ";

/**
 * Parses a single line of text to determine if it starts with a checklist or bullet marker.
 */
export const parseListLine = (line: string): ParsedListLine | null => {
  let match = line.match(RE_CHECKLIST_BRACKET);
  if (match) {
    const [, indent, checkChar, content] = match;
    const checked = checkChar.toLowerCase() === "x";
    return {
      kind: "checklist",
      indent,
      marker: line.slice(indent.length, line.length - content.length),
      checked,
      content,
    };
  }

  match = line.match(RE_CHECKLIST_UNICODE);
  if (match) {
    const [, indent, symbol, content] = match;
    const checked = symbol !== "☐";
    return {
      kind: "checklist",
      indent,
      marker: `${symbol} `,
      checked,
      content,
    };
  }

  match = line.match(RE_BULLET);
  if (match) {
    const [, indent, symbol, content] = match;
    return {
      kind: "bullet",
      indent,
      marker: `${symbol} `,
      content,
    };
  }

  return null;
};

/**
 * Returns the next-line prefix to insert when pressing Enter on a list line.
 * Checklist items always continue as unchecked.
 */
export const getNextListPrefix = (parsed: ParsedListLine): string => {
  if (parsed.kind === "checklist") {
    if (parsed.marker.includes("[")) {
      return `${parsed.indent}${parsed.marker.replace(/\[[xX]\]/, "[ ]")}`;
    }
    return `${parsed.indent}${CHECKLIST_UNCHECKED_PREFIX}`;
  }
  return `${parsed.indent}${parsed.marker}`;
};

/**
 * Computes the updated text and cursor position when Enter is pressed inside a list.
 * Returns null if the current line is not a list item.
 */
export const handleListEnter = (
  value: string,
  selectionStart: number,
  selectionEnd: number,
): { value: string; selectionStart: number; selectionEnd: number } | null => {
  if (selectionStart !== selectionEnd) {
    return null;
  }

  const lineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const lineEndIdx = value.indexOf("\n", selectionStart);
  const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;

  const currentLine = value.slice(lineStart, lineEnd);
  const parsed = parseListLine(currentLine);
  if (!parsed) {
    return null;
  }

  // Only handle Enter if cursor is at or after the list marker
  const markerEnd = lineStart + parsed.indent.length + parsed.marker.length;
  if (selectionStart < markerEnd) {
    return null;
  }

  // If the list item has no content, exit the list by clearing the marker
  if (parsed.content.trim() === "") {
    const newValue =
      value.slice(0, lineStart) + parsed.indent + value.slice(lineEnd);
    const newCursor = lineStart + parsed.indent.length;
    return {
      value: newValue,
      selectionStart: newCursor,
      selectionEnd: newCursor,
    };
  }

  // Otherwise, insert newline + next list prefix
  const nextPrefix = getNextListPrefix(parsed);
  const newValue =
    value.slice(0, selectionStart) +
    "\n" +
    nextPrefix +
    value.slice(selectionEnd);
  const newCursor = selectionStart + 1 + nextPrefix.length;

  return {
    value: newValue,
    selectionStart: newCursor,
    selectionEnd: newCursor,
  };
};

/**
 * Toggles a specific list kind ("bullet" or "checklist") on all lines of the given text.
 * If all non-empty lines already have that list kind, removes the markers.
 * Otherwise, converts/adds that list kind to all non-empty lines (or all lines if single empty line).
 */
export const toggleListOnText = (text: string, kind: ListKind): string => {
  const lines = text.split("\n");
  const targetLines = lines.some((l) => l.trim() !== "")
    ? lines.map((l) => l.trim() !== "")
    : lines.map(() => true);

  const allAlreadyKind = lines.every((line, idx) => {
    if (!targetLines[idx]) {
      return true;
    }
    const parsed = parseListLine(line);
    return parsed?.kind === kind;
  });

  const prefix =
    kind === "checklist" ? CHECKLIST_UNCHECKED_PREFIX : BULLET_PREFIX;

  return lines
    .map((line, idx) => {
      if (!targetLines[idx]) {
        return line;
      }
      const parsed = parseListLine(line);
      if (allAlreadyKind) {
        return parsed ? `${parsed.indent}${parsed.content}` : line;
      }
      if (parsed) {
        if (parsed.kind === kind) {
          return line;
        }
        return `${parsed.indent}${prefix}${parsed.content}`;
      }
      const leadingSpacesMatch = line.match(/^(\s*)/);
      const indent = leadingSpacesMatch ? leadingSpacesMatch[1] : "";
      const rest = line.slice(indent.length);
      return `${indent}${prefix}${rest}`;
    })
    .join("\n");
};

/**
 * Returns the list kind if all non-empty lines of the text share that list kind,
 * or null otherwise.
 */
export const getTextListKind = (text: string): ListKind | null => {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) {
    return null;
  }
  const firstKind = parseListLine(lines[0])?.kind ?? null;
  if (!firstKind) {
    return null;
  }
  return lines.every((l) => parseListLine(l)?.kind === firstKind)
    ? firstKind
    : null;
};

/**
 * Toggles the checked state of a checklist line at the given 0-based line index.
 */
export const toggleChecklistLine = (text: string, lineIndex: number): string => {
  const lines = text.split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) {
    return text;
  }
  const line = lines[lineIndex];
  const parsed = parseListLine(line);
  if (!parsed || parsed.kind !== "checklist") {
    return text;
  }

  if (parsed.marker.includes("[")) {
    const toggledMarker = parsed.checked
      ? parsed.marker.replace(/\[[xX]\]/, "[ ]")
      : parsed.marker.replace(/\[ \]/, "[x]");
    lines[lineIndex] = `${parsed.indent}${toggledMarker}${parsed.content}`;
  } else {
    const toggledPrefix = parsed.checked
      ? CHECKLIST_UNCHECKED_PREFIX
      : CHECKLIST_CHECKED_PREFIX;
    lines[lineIndex] = `${parsed.indent}${toggledPrefix}${parsed.content}`;
  }

  return lines.join("\n");
};
