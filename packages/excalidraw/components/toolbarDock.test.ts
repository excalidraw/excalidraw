import { fitAlongEdge, getNearestToolbarDock } from "./toolbarDock";

describe("getNearestToolbarDock", () => {
  // 1440×900: zones are 135px deep at the top/bottom, 200px (capped) at the
  // left/right
  const rect = { left: 0, top: 0, width: 1440, height: 900 };
  const dock = (x: number, y: number, current: any = null) =>
    getNearestToolbarDock({ x, y }, rect, current);

  it("docks to the edge whose zone the point is in", () => {
    expect(dock(720, 100)).toBe("top");
    expect(dock(720, 800)).toBe("bottom");
    expect(dock(150, 450)).toBe("left");
    expect(dock(1300, 450)).toBe("right");
  });

  it("sizes zones at 15% of the editor, between 80px and 200px", () => {
    expect(dock(720, 135)).toBe("top");
    expect(dock(720, 136)).toBe(null);
    expect(dock(200, 450)).toBe("left");
    expect(dock(201, 450)).toBe(null);

    const small = { left: 0, top: 0, width: 400, height: 300 };
    expect(getNearestToolbarDock({ x: 200, y: 80 }, small)).toBe("top");
    expect(getNearestToolbarDock({ x: 200, y: 81 }, small)).toBe(null);
  });

  it("slides back from the middle of the editor", () => {
    expect(dock(720, 450)).toBe(null);
  });

  it("picks the nearer edge in corners", () => {
    expect(dock(30, 100)).toBe("left");
    expect(dock(100, 30)).toBe("top");
    expect(dock(1410, 870)).toBe("bottom");
  });

  it("holds the highlighted edge for 16px more", () => {
    // past the top zone's border
    expect(dock(720, 150)).toBe(null);
    expect(dock(720, 150, "top")).toBe("top");
    expect(dock(720, 152, "top")).toBe(null);
    // against a nearer edge in a corner
    expect(dock(90, 100)).toBe("left");
    expect(dock(90, 100, "top")).toBe("top");
    expect(dock(80, 100, "top")).toBe("left");
  });

  it("counts from the editor's position on the page", () => {
    const offset = { left: 100, top: 50, width: 1440, height: 900 };
    expect(getNearestToolbarDock({ x: 820, y: 150 }, offset)).toBe("top");
    expect(getNearestToolbarDock({ x: 820, y: 200 }, offset)).toBe(null);
  });

  it("docks when dragged past the editor's edge", () => {
    expect(dock(720, -20)).toBe("top");
    expect(dock(1500, 450)).toBe("right");
  });
});

describe("fitAlongEdge", () => {
  it("centers the toolbar when it fits", () => {
    expect(fitAlongEdge({ start: 100, end: 1340 }, 720, 562)).toEqual({
      start: 439,
      length: 562,
    });
  });

  it("moves aside to stay within the free space", () => {
    expect(fitAlongEdge({ start: 600, end: 1340 }, 720, 562)).toEqual({
      start: 600,
      length: 562,
    });
  });

  it("is cut to the free space when that's shorter", () => {
    expect(fitAlongEdge({ start: 200, end: 600 }, 720, 562)).toEqual({
      start: 200,
      length: 400,
    });
  });
});
