import { vi } from "vitest";

import { getNameInitial, renderRemoteCursors } from "../clients";

import type { InteractiveCanvasRenderConfig } from "../scene/types";
import type { InteractiveCanvasAppState, SocketId } from "../types";

describe("getClientInitials", () => {
  it("returns substring if one name provided", () => {
    expect(getNameInitial("Alan")).toBe("A");
  });

  it("returns initials", () => {
    expect(getNameInitial("John Doe")).toBe("J");
  });

  it("returns correct initials if many names provided", () => {
    expect(getNameInitial("John Alan Doe")).toBe("J");
  });

  it("returns single initial if 1 letter provided", () => {
    expect(getNameInitial("z")).toBe("Z");
  });

  it("trims trailing whitespace", () => {
    expect(getNameInitial("  q    ")).toBe("Q");
  });

  it('returns "?" if falsey value provided', () => {
    expect(getNameInitial("")).toBe("?");
    expect(getNameInitial(undefined)).toBe("?");
    expect(getNameInitial(null)).toBe("?");
  });

  it('returns "?" when value is blank', () => {
    expect(getNameInitial(" ")).toBe("?");
  });

  it("works with multibyte strings", () => {
    expect(getNameInitial("😀")).toBe("😀");
    // but doesn't work with emoji ZWJ sequences
    expect(getNameInitial("👨‍👩‍👦")).toBe("👨");
  });
});

describe("renderRemoteCursors", () => {
  it("draws the username left-aligned so it stays inside its box in RTL", () => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d")!;
    // in an RTL document the canvas inherits `direction: rtl`, which makes the
    // default `textAlign: "start"` draw text to the left of its x coordinate
    // (the canvas mock doesn't lay out text; this only documents the scenario)
    context.direction = "rtl";

    const fillTextAligns: CanvasTextAlign[] = [];
    vi.spyOn(context, "fillText").mockImplementation(() => {
      fillTextAligns.push(context.textAlign);
    });

    const socketId = "socket-1" as SocketId;

    renderRemoteCursors({
      context,
      renderConfig: {
        remotePointerViewportCoords: new Map([[socketId, { x: 100, y: 100 }]]),
        remotePointerUsernames: new Map([[socketId, "Brikaa"]]),
        remotePointerUserStates: new Map(),
        remotePointerButton: new Map(),
      } as unknown as InteractiveCanvasRenderConfig,
      appState: {
        offsetLeft: 0,
        offsetTop: 0,
        collaborators: new Map(),
      } as unknown as InteractiveCanvasAppState,
      normalizedWidth: 1000,
      normalizedHeight: 1000,
    });

    expect(fillTextAligns).toEqual(["left"]);
  });
});
