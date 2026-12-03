import { fireEvent, queryByTestId } from "@testing-library/react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../../index";
import { API } from "../../tests/helpers/api";
import { Keyboard } from "../../tests/helpers/ui";
import { act, render, unmountComponent } from "../../tests/test-utils";

import { CHIP_RADIUS, chipSpot, isEquipped, restingTool } from "./equipped";

const { h } = window;

const chip = () => queryByTestId(document.body, "radial-palette-equipped");

const laptop = {
  userAgent: { isMobileDevice: false, platform: "other" as const },
};
const phone = {
  userAgent: { isMobileDevice: true, platform: "ios" as const },
};

describe("what a hand rests on", () => {
  it("is the hand on a phone or tablet", () => {
    expect(restingTool(phone)).toBe("hand");
  });

  it("is the pointer on a laptop", () => {
    expect(restingTool(laptop)).toBe("selection");
  });

  it("is the hand in view mode, which has no pointer to rest on", () => {
    expect(restingTool(laptop, true)).toBe("hand");
  });
});

describe("what is equipped", () => {
  it("on a laptop, every tool but the pointer, the hand included", () => {
    const resting = restingTool(laptop);
    expect(isEquipped("rectangle", resting)).toBe(true);
    expect(isEquipped("freedraw", resting)).toBe(true);
    expect(isEquipped("eraser", resting)).toBe(true);
    expect(isEquipped("hand", resting)).toBe(true);
    expect(isEquipped("lasso", resting)).toBe(true);
    expect(isEquipped("selection", resting)).toBe(false);
  });

  it("on a phone, every tool but the hand, the pointer included", () => {
    const resting = restingTool(phone);
    expect(isEquipped("rectangle", resting)).toBe(true);
    expect(isEquipped("selection", resting)).toBe(true);
    expect(isEquipped("lasso", resting)).toBe(true);
    expect(isEquipped("hand", resting)).toBe(false);
  });
});

describe("the equipped chip's spot", () => {
  const screen = { width: 400, height: 800 };

  it("is the palette's outer right edge when there is room", () => {
    const spot = chipSpot({ x: 200, y: 400 }, 22, screen);
    expect(spot.y).toBe(400);
    expect(spot.x).toBeGreaterThan(200 + 22);
  });

  it("steps round the rim when the right edge is off-screen", () => {
    // the puck's resting place, against the screen's right side
    const spot = chipSpot({ x: 400 - 38, y: 600 }, 22, screen);
    expect(spot.x + CHIP_RADIUS).toBeLessThanOrEqual(screen.width);
    expect(spot.y).toBeLessThan(600);
  });

  it("stays clear of a host's slot on the rim", () => {
    const center = { x: 200, y: 400 };
    const free = chipSpot(center, 22, screen);
    // a slot where the chip would have gone
    const spot = chipSpot(center, 22, screen, undefined, [
      { x: free.x, y: free.y, radius: 20 },
    ]);
    expect(Math.hypot(spot.x - free.x, spot.y - free.y)).toBeGreaterThanOrEqual(
      CHIP_RADIUS + 20,
    );
  });

  it("stays clear of the host's bars", () => {
    // the puck against the right side, just under a 64px top bar
    const center = { x: 400 - 38, y: 105 };
    const insets = { top: 64, bottom: 0 };
    const spot = chipSpot(center, 22, screen, insets);
    expect(spot.y - CHIP_RADIUS).toBeGreaterThanOrEqual(insets.top);
    expect(spot.x + CHIP_RADIUS).toBeLessThanOrEqual(screen.width);
    // where the bar is not there, it would have gone above the puck
    expect(chipSpot(center, 22, screen).y).toBeLessThan(center.y);
  });
});

describe("putting the equipped tool down", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Excalidraw radialPalette handleKeyboardGlobally={true} />);
    API.setAppState({ width: 400, height: 800, offsetLeft: 0, offsetTop: 0 });
  });

  afterEach(() => {
    unmountComponent();
  });

  it("shows the equipped tool on the palette's edge", () => {
    expect(chip()).toBeNull();
    act(() => h.app.setActiveTool({ type: "rectangle" }));
    expect(chip()?.dataset.tool).toBe("rectangle");
  });

  it("x puts it down and picks up the pointer on a laptop", () => {
    act(() => h.app.setActiveTool({ type: "rectangle" }));
    Keyboard.keyPress(KEYS.X);
    expect(h.state.activeTool.type).toBe("selection");
    expect(chip()).toBeNull();
  });

  it("x puts the pen down too, so x toggles pen and pointer", () => {
    Keyboard.keyPress(KEYS.X);
    expect(h.state.activeTool.type).toBe("freedraw");
    Keyboard.keyPress(KEYS.X);
    expect(h.state.activeTool.type).toBe("selection");
    Keyboard.keyPress(KEYS.X);
    expect(h.state.activeTool.type).toBe("freedraw");
  });

  it("on a laptop the hand is equipped too, and x puts it down", () => {
    act(() => h.app.setActiveTool({ type: "hand" }));
    expect(chip()?.dataset.tool).toBe("hand");
    Keyboard.keyPress(KEYS.X);
    expect(h.state.activeTool.type).toBe("selection");
  });

  it("x puts the laser down in view mode", () => {
    API.setAppState({ viewModeEnabled: true });
    act(() => h.app.setActiveTool({ type: "laser" }));
    Keyboard.keyPress(KEYS.X);
    expect(h.state.activeTool.type).toBe("hand");
  });

  it("shift+x still picks the autoshape tool", () => {
    act(() => h.app.setActiveTool({ type: "rectangle" }));
    Keyboard.withModifierKeys({ shift: true }, () => {
      Keyboard.keyPress(KEYS.X);
    });
    expect(h.state.activeTool.type).toBe("autoshape");
  });

  it("a tap on the chip puts it down and picks up the pointer on a laptop", () => {
    act(() => h.app.setActiveTool({ type: "ellipse" }));
    fireEvent.click(chip()!);
    expect(h.state.activeTool.type).toBe("selection");
    expect(chip()).toBeNull();
  });

  describe("on a phone", () => {
    beforeEach(() => {
      h.app.editorInterface = {
        ...h.app.editorInterface,
        userAgent: { isMobileDevice: true, platform: "ios" },
      };
    });

    it("the pointer is equipped, so a finger can put it down", () => {
      act(() => h.app.setActiveTool({ type: "selection" }));
      expect(chip()?.dataset.tool).toBe("selection");
      fireEvent.click(chip()!);
      expect(h.state.activeTool.type).toBe("hand");
      expect(chip()).toBeNull();
    });

    it("a tap on a shape's chip puts it down and picks up the hand", () => {
      act(() => h.app.setActiveTool({ type: "rectangle" }));
      fireEvent.click(chip()!);
      expect(h.state.activeTool.type).toBe("hand");
    });

    it("the lasso is equipped too", () => {
      act(() => h.app.setActiveTool({ type: "lasso" }));
      expect(chip()?.dataset.tool).toBe("lasso");
      Keyboard.keyPress(KEYS.X);
      expect(h.state.activeTool.type).toBe("hand");
    });

    it("the hand shows no chip: it is what an empty hand holds", () => {
      act(() => h.app.setActiveTool({ type: "hand" }));
      expect(chip()).toBeNull();
    });
  });
});
