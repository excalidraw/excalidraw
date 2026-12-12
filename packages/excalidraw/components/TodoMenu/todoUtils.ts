import { isTextElement } from "@excalidraw/element";

import type {
  NonDeletedExcalidrawElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

export type TodoItem = {
  element: ExcalidrawTextElement;
  label: string;
  checked: boolean;
};

type ParsedTodoText = Pick<TodoItem, "label" | "checked">;

const TODO_TEXT_REGEX = /^\[([ xX])\](?:[ \t]+|$)([\s\S]*)$/;
const TODO_MARKER_REGEX = /^\[[ xX]\](?=[ \t]|$)/;

/**
 * A whole text element represents one task when its original text starts with
 * a Markdown-style checkbox. Using originalText avoids treating visual line
 * wrapping as part of the task title.
 */
export const parseTodoText = (text: string): ParsedTodoText | null => {
  const match = text.match(TODO_TEXT_REGEX);
  if (!match) {
    return null;
  }

  return {
    label: match[2].trim(),
    checked: match[1].toLowerCase() === "x",
  };
};

export const toggleTodoText = (text: string, checked: boolean): string =>
  text.replace(TODO_MARKER_REGEX, checked ? "[x]" : "[ ]");

export const getTodoItems = (
  elements: readonly NonDeletedExcalidrawElement[],
): TodoItem[] => {
  const items: TodoItem[] = [];

  for (const element of elements) {
    if (!isTextElement(element)) {
      continue;
    }

    const todo = parseTodoText(element.originalText);
    if (todo) {
      items.push({ element, ...todo });
    }
  }

  return items;
};
