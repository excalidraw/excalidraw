import { describe, expect, it } from "vitest";

import {
  handleListEnter,
  parseListLine,
  toggleChecklistLine,
  toggleListOnText,
} from "./textListUtils";

describe("textListUtils", () => {
  describe("parseListLine", () => {
    it("parses markdown and unicode bullet lines", () => {
      expect(parseListLine("- item 1")).toEqual({
        kind: "bullet",
        indent: "",
        marker: "- ",
        content: "item 1",
      });
      expect(parseListLine("  • nested")).toEqual({
        kind: "bullet",
        indent: "  ",
        marker: "• ",
        content: "nested",
      });
    });

    it("parses markdown and unicode checklist lines", () => {
      expect(parseListLine("- [ ] todo")).toEqual({
        kind: "checklist",
        indent: "",
        marker: "- [ ] ",
        checked: false,
        content: "todo",
      });
      expect(parseListLine("- [x] done")).toEqual({
        kind: "checklist",
        indent: "",
        marker: "- [x] ",
        checked: true,
        content: "done",
      });
      expect(parseListLine("☐ unicode todo")).toEqual({
        kind: "checklist",
        indent: "",
        marker: "☐ ",
        checked: false,
        content: "unicode todo",
      });
      expect(parseListLine("☑ unicode done")).toEqual({
        kind: "checklist",
        indent: "",
        marker: "☑ ",
        checked: true,
        content: "unicode done",
      });
    });

    it("returns null for plain text", () => {
      expect(parseListLine("hello world")).toBeNull();
    });
  });

  describe("handleListEnter", () => {
    it("continues a bullet list on Enter", () => {
      const value = "• first";
      const result = handleListEnter(value, value.length, value.length);
      expect(result).toEqual({
        value: "• first\n• ",
        selectionStart: 10,
        selectionEnd: 10,
      });
    });

    it("continues a checked checklist item as unchecked on Enter", () => {
      const value = "- [x] done";
      const result = handleListEnter(value, value.length, value.length);
      expect(result).toEqual({
        value: "- [x] done\n- [ ] ",
        selectionStart: 17,
        selectionEnd: 17,
      });
    });

    it("exits the list when pressing Enter on an empty list item", () => {
      const value = "• first\n• ";
      const result = handleListEnter(value, value.length, value.length);
      expect(result).toEqual({
        value: "• first\n",
        selectionStart: 8,
        selectionEnd: 8,
      });
    });
  });

  describe("toggleListOnText", () => {
    it("adds and removes bullet points", () => {
      const added = toggleListOnText("one\ntwo", "bullet");
      expect(added).toBe("• one\n• two");
      expect(toggleListOnText(added, "bullet")).toBe("one\ntwo");
    });

    it("converts bullets to checklists and removes checklists", () => {
      const checklist = toggleListOnText("• one\n• two", "checklist");
      expect(checklist).toBe("☐ one\n☐ two");
      expect(toggleListOnText(checklist, "checklist")).toBe("one\ntwo");
    });
  });

  describe("toggleChecklistLine", () => {
    it("toggles unicode and markdown checkboxes", () => {
      expect(toggleChecklistLine("☐ task 1\n☑ task 2", 0)).toBe(
        "☑ task 1\n☑ task 2",
      );
      expect(toggleChecklistLine("- [ ] task 1\n- [x] task 2", 1)).toBe(
        "- [ ] task 1\n- [ ] task 2",
      );
    });
  });
});
