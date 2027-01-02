import { toggleBoardIcon } from "../data/boardIcons";

describe("toggleBoardIcon", () => {
  it("adds, replaces and removes the icon", () => {
    expect(toggleBoardIcon("Bảng", "🚀")).toBe("🚀 Bảng");
    expect(toggleBoardIcon("🚀 Bảng", "⭐")).toBe("⭐ Bảng");
    expect(toggleBoardIcon("⭐ Bảng", "⭐")).toBe("Bảng");
    expect(toggleBoardIcon("⭐\uFE0F Bảng", "⭐")).toBe("Bảng");
  });
});
