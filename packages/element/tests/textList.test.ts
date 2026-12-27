import {
  BULLET_LIST_MARKER,
  CHECKLIST_CHECKED_MARKER,
  CHECKLIST_UNCHECKED_MARKER,
  convertListPrefix,
  getSelectionListType,
  handleListEnter,
  parseListLine,
  toggleChecklistState,
  toggleListFormatting,
} from "../src/textList";

describe("textList", () => {
  describe("parseListLine", () => {
    it("parses bullet list lines with and without indentation", () => {
      expect(parseListLine(`${BULLET_LIST_MARKER}First item`)).toEqual({
        indent: "",
        marker: "• ",
        type: "bullet",
        checked: null,
        content: "First item",
        contentStart: 2,
      });

      expect(parseListLine("    • Nested item")).toEqual({
        indent: "    ",
        marker: "• ",
        type: "bullet",
        checked: null,
        content: "Nested item",
        contentStart: 6,
      });

      expect(parseListLine("• ")).toEqual({
        indent: "",
        marker: "• ",
        type: "bullet",
        checked: null,
        content: "",
        contentStart: 2,
      });
    });

    it("parses unchecked and checked checklist lines", () => {
      expect(parseListLine(`${CHECKLIST_UNCHECKED_MARKER}Todo`)).toEqual({
        indent: "",
        marker: "[ ] ",
        type: "checklist",
        checked: false,
        content: "Todo",
        contentStart: 4,
      });

      expect(parseListLine(`  ${CHECKLIST_CHECKED_MARKER}Done`)).toEqual({
        indent: "  ",
        marker: "[x] ",
        type: "checklist",
        checked: true,
        content: "Done",
        contentStart: 6,
      });

      expect(parseListLine("    [X] Uppercase done")).toEqual({
        indent: "    ",
        marker: "[X] ",
        type: "checklist",
        checked: true,
        content: "Uppercase done",
        contentStart: 8,
      });
    });

    it("returns null for empty lines, plain lines, and malformed prefixes", () => {
      expect(parseListLine("")).toBeNull();
      expect(parseListLine("   ")).toBeNull();
      expect(parseListLine("plain text")).toBeNull();
      expect(parseListLine("•")).toBeNull();
      expect(parseListLine("•no-space")).toBeNull();
      expect(parseListLine("- item")).toBeNull();
      expect(parseListLine("* item")).toBeNull();
      expect(parseListLine("[] item")).toBeNull();
      expect(parseListLine("[ ]")).toBeNull();
      expect(parseListLine("[ ]no-space")).toBeNull();
      expect(parseListLine("[x]")).toBeNull();
      expect(parseListLine("[x]no-space")).toBeNull();
      expect(parseListLine("[?] unknown")).toBeNull();
      expect(parseListLine("[  ] double-space")).toBeNull();
      expect(parseListLine("[xx] double-x")).toBeNull();
    });
  });

  describe("convertListPrefix", () => {
    it("converts `- ` and `* ` at line start into `• ` and preserves caret", () => {
      expect(convertListPrefix("- ", 2, 2)).toEqual({
        text: "• ",
        selectionStart: 2,
        selectionEnd: 2,
        changed: true,
      });

      expect(convertListPrefix("* item", 2, 2)).toEqual({
        text: "• item",
        selectionStart: 2,
        selectionEnd: 2,
        changed: true,
      });

      expect(convertListPrefix("line 1\n    - nested", 13, 13)).toEqual({
        text: "line 1\n    • nested",
        selectionStart: 13,
        selectionEnd: 13,
        changed: true,
      });
    });

    it("converts `[] ` and bullet-prefixed bracket shortcuts into `[ ] ` or `[x] `", () => {
      expect(convertListPrefix("[] ", 3, 3)).toEqual({
        text: "[ ] ",
        selectionStart: 4,
        selectionEnd: 4,
        changed: true,
      });

      expect(convertListPrefix("    [] task", 7, 7)).toEqual({
        text: "    [ ] task",
        selectionStart: 8,
        selectionEnd: 8,
        changed: true,
      });

      expect(convertListPrefix("• [] task", 5, 5)).toEqual({
        text: "[ ] task",
        selectionStart: 4,
        selectionEnd: 4,
        changed: true,
      });

      expect(convertListPrefix("• [ ] task", 6, 6)).toEqual({
        text: "[ ] task",
        selectionStart: 4,
        selectionEnd: 4,
        changed: true,
      });

      expect(convertListPrefix("- [x] done", 6, 6)).toEqual({
        text: "[x] done",
        selectionStart: 4,
        selectionEnd: 4,
        changed: true,
      });
    });

    it("does not convert mid-line triggers, non-collapsed selections, or already-valid prefixes", () => {
      expect(convertListPrefix("hello - world", 8, 8)).toEqual({
        text: "hello - world",
        selectionStart: 8,
        selectionEnd: 8,
        changed: false,
      });

      expect(convertListPrefix("a * b", 4, 4)).toEqual({
        text: "a * b",
        selectionStart: 4,
        selectionEnd: 4,
        changed: false,
      });

      expect(convertListPrefix("array[] test", 8, 8)).toEqual({
        text: "array[] test",
        selectionStart: 8,
        selectionEnd: 8,
        changed: false,
      });

      expect(convertListPrefix("- ", 0, 2)).toEqual({
        text: "- ",
        selectionStart: 0,
        selectionEnd: 2,
        changed: false,
      });

      expect(convertListPrefix("[ ] ", 4, 4)).toEqual({
        text: "[ ] ",
        selectionStart: 4,
        selectionEnd: 4,
        changed: false,
      });
    });
  });

  describe("handleListEnter", () => {
    it("continues bullet lists on Enter and preserves indentation", () => {
      expect(handleListEnter("• one", 5, 5)).toEqual({
        text: "• one\n• ",
        selectionStart: 8,
        selectionEnd: 8,
        changed: true,
        handled: true,
      });

      expect(handleListEnter("    • child", 11, 11)).toEqual({
        text: "    • child\n    • ",
        selectionStart: 18,
        selectionEnd: 18,
        changed: true,
        handled: true,
      });
    });

    it("continues checked and unchecked checklists as unchecked items", () => {
      expect(handleListEnter("[ ] first", 9, 9)).toEqual({
        text: "[ ] first\n[ ] ",
        selectionStart: 14,
        selectionEnd: 14,
        changed: true,
        handled: true,
      });

      expect(handleListEnter("  [x] done", 10, 10)).toEqual({
        text: "  [x] done\n  [ ] ",
        selectionStart: 17,
        selectionEnd: 17,
        changed: true,
        handled: true,
      });
    });

    it("splits content when caret is in the middle of an item or has selection", () => {
      expect(handleListEnter("• hello world", 7, 7)).toEqual({
        text: "• hello\n•  world",
        selectionStart: 10,
        selectionEnd: 10,
        changed: true,
        handled: true,
      });

      expect(handleListEnter("• hello world", 7, 13)).toEqual({
        text: "• hello\n• ",
        selectionStart: 10,
        selectionEnd: 10,
        changed: true,
        handled: true,
      });
    });

    it("exits list mode cleanly when Enter is pressed on an empty list item", () => {
      expect(handleListEnter("• one\n• ", 8, 8)).toEqual({
        text: "• one\n",
        selectionStart: 6,
        selectionEnd: 6,
        changed: true,
        handled: true,
      });

      expect(handleListEnter("[ ] ", 4, 4)).toEqual({
        text: "",
        selectionStart: 0,
        selectionEnd: 0,
        changed: true,
        handled: true,
      });

      expect(handleListEnter("    [x]   \n• next", 8, 8)).toEqual({
        text: "\n• next",
        selectionStart: 0,
        selectionEnd: 0,
        changed: true,
        handled: true,
      });
    });

    it("inserts a blank line above if caret is before marker without splitting marker", () => {
      expect(handleListEnter("• one", 0, 0)).toEqual({
        text: "\n• one",
        selectionStart: 1,
        selectionEnd: 1,
        changed: true,
        handled: true,
      });
    });

    it("leaves plain lines unhandled", () => {
      expect(handleListEnter("", 0, 0)).toEqual({
        text: "",
        selectionStart: 0,
        selectionEnd: 0,
        changed: false,
        handled: false,
      });

      expect(handleListEnter("plain line", 5, 5)).toEqual({
        text: "plain line",
        selectionStart: 5,
        selectionEnd: 5,
        changed: false,
        handled: false,
      });
    });
  });

  describe("toggleListFormatting", () => {
    it("toggles bullet formatting on and off for single and empty lines", () => {
      const added = toggleListFormatting("", 0, 0, "bullet");
      expect(added).toEqual({
        text: "• ",
        selectionStart: 2,
        selectionEnd: 2,
        changed: true,
      });

      const removed = toggleListFormatting(
        added.text,
        added.selectionStart,
        added.selectionEnd,
        "bullet",
      );
      expect(removed).toEqual({
        text: "",
        selectionStart: 0,
        selectionEnd: 0,
        changed: true,
      });
    });

    it("toggles multiple selected lines, preserving indentation and caret/selection", () => {
      const source = "Alpha\n    Beta\n\nGamma";
      const toBullet = toggleListFormatting(source, 0, source.length, "bullet");
      expect(toBullet).toEqual({
        text: "• Alpha\n    • Beta\n\n• Gamma",
        selectionStart: 0,
        selectionEnd: "• Alpha\n    • Beta\n\n• Gamma".length,
        changed: true,
      });

      const toPlain = toggleListFormatting(
        toBullet.text,
        toBullet.selectionStart,
        toBullet.selectionEnd,
        "bullet",
      );
      expect(toPlain).toEqual({
        text: source,
        selectionStart: 0,
        selectionEnd: source.length,
        changed: true,
      });
    });

    it("handles mixed lines and switching between bullet and checklist", () => {
      // Partial selection spanning first two lines ("o|ne\n[x] tw|o")
      const mixed = "one\n[x] two\n• three";
      const partialRes = toggleListFormatting(mixed, 1, 10, "checklist");
      expect(partialRes).toEqual({
        text: "[ ] one\n[x] two\n• three",
        selectionStart: 5,
        selectionEnd: 14,
        changed: true,
      });

      // Selection spanning all three lines converts both plain and bullet lines
      const allMixedRes = toggleListFormatting(mixed, 1, 14, "checklist");
      expect(allMixedRes).toEqual({
        text: "[ ] one\n[x] two\n[ ] three",
        selectionStart: 5,
        selectionEnd: 20,
        changed: true,
      });

      const toBullets = toggleListFormatting(
        "[ ] one\n[x] two",
        4,
        4,
        "bullet",
      );
      expect(toBullets).toEqual({
        text: "• one\n[x] two",
        selectionStart: 2,
        selectionEnd: 2,
        changed: true,
      });

      const allToBullets = toggleListFormatting(
        "[ ] one\n[x] two",
        0,
        15,
        "bullet",
      );
      expect(allToBullets).toEqual({
        text: "• one\n• two",
        selectionStart: 0,
        selectionEnd: 11,
        changed: true,
      });
    });

    it("avoids toggling trailing untouched line when selection ends right after newline", () => {
      const source = "first\nsecond";
      // Selecting "first\n" (0..6) only affects "first"
      const res = toggleListFormatting(source, 0, 6, "bullet");
      expect(res).toEqual({
        text: "• first\nsecond",
        selectionStart: 0,
        selectionEnd: 8,
        changed: true,
      });
    });

    it("preserves accumulated offset when selection endpoint falls inside a later converted marker", () => {
      // Line 1 inserts "• " (+2), line 2 converts "[ ] " (4..8) to "• " (len 2).
      // Endpoint at 5 has relative offset 1 inside "[ ] ", which maps to 4 + 2 + 1 = 7.
      expect(toggleListFormatting("one\n[ ] two", 0, 5, "bullet")).toEqual({
        text: "• one\n• two",
        selectionStart: 0,
        selectionEnd: 7,
        changed: true,
      });

      // Endpoint at 7 has relative offset 3 > newLength (2), clamped to 4 + 2 + 2 = 8.
      expect(toggleListFormatting("one\n[ ] two", 0, 7, "bullet")).toEqual({
        text: "• one\n• two",
        selectionStart: 0,
        selectionEnd: 8,
        changed: true,
      });
    });

    it("clamps selection boundaries falling inside markers removed during list toggling", () => {
      // selectionStart=2 (inside "[| ] one"), selectionEnd=10 (inside "[ | ] two")
      expect(
        toggleListFormatting("[ ] one\n[ ] two", 2, 10, "checklist"),
      ).toEqual({
        text: "one\ntwo",
        selectionStart: 0,
        selectionEnd: 4,
        changed: true,
      });

      // Preserves leading indent while clamping both boundaries inside removed markers
      expect(toggleListFormatting("  • one\n  • two", 3, 11, "bullet")).toEqual(
        {
          text: "  one\n  two",
          selectionStart: 2,
          selectionEnd: 8,
          changed: true,
        },
      );
    });
  });

  describe("toggleChecklistState", () => {
    it("toggles single and multi-line checklist states cleanly", () => {
      expect(toggleChecklistState("[ ] task", 6, 6)).toEqual({
        text: "[x] task",
        selectionStart: 6,
        selectionEnd: 6,
        changed: true,
      });

      expect(toggleChecklistState("  [x] task", 8, 8)).toEqual({
        text: "  [ ] task",
        selectionStart: 8,
        selectionEnd: 8,
        changed: true,
      });

      // Mixed selection -> checks unchecked lines
      expect(toggleChecklistState("[x] one\n[ ] two\n• three", 0, 23)).toEqual({
        text: "[x] one\n[x] two\n• three",
        selectionStart: 0,
        selectionEnd: 23,
        changed: true,
      });

      // All checked -> unchecks all
      expect(toggleChecklistState("[x] one\n[X] two", 0, 15)).toEqual({
        text: "[ ] one\n[ ] two",
        selectionStart: 0,
        selectionEnd: 15,
        changed: true,
      });
    });

    it("returns unchanged when no checklist lines intersect selection", () => {
      expect(toggleChecklistState("• bullet\nplain", 0, 14)).toEqual({
        text: "• bullet\nplain",
        selectionStart: 0,
        selectionEnd: 14,
        changed: false,
      });
    });
  });

  describe("getSelectionListType", () => {
    it("identifies common active list type across selection", () => {
      expect(getSelectionListType("• one\n• two")).toBe("bullet");
      expect(getSelectionListType("[ ] one\n[x] two")).toBe("checklist");
      expect(getSelectionListType("• one\nplain")).toBeNull();
      expect(getSelectionListType("• one\n[ ] two")).toBeNull();
      expect(getSelectionListType("• one\n\n• two")).toBe("bullet");
      expect(getSelectionListType("plain")).toBeNull();
    });
  });
});
