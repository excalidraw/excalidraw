import type { EditorInterface } from "@excalidraw/common";

import type { AppState } from "../../types";
import type { HostInsets } from "./hostChrome";

type ToolType = AppState["activeTool"]["type"];

/** the tool an empty hand holds: what putting a tool down leaves */
export type RestingTool = Extract<ToolType, "hand" | "selection">;

/**
 * The tool a hand rests on here: the hand (grab) on a phone or tablet, where
 * a finger that lands on the board should pan it rather than move what it
 * lands on, and the pointer on a laptop or desktop. View mode has only the
 * hand to rest on.
 */
export const restingTool = (
  editorInterface: Pick<EditorInterface, "userAgent">,
  viewMode = false,
): RestingTool =>
  viewMode || editorInterface.userAgent.isMobileDevice ? "hand" : "selection";

/** whether `tool` is equipped: picked up, so it shows on the palette's edge
 * and `x` puts it down again (#305). Every tool is, pointer, lasso and hand
 * included, but the one this device rests on. */
export const isEquipped = (tool: ToolType, resting: RestingTool) =>
  tool !== resting;

/** the chip's radius: a 44px thumb target */
export const CHIP_RADIUS = 22;
/** the space between the palette's rim and the chip */
const CHIP_GAP = 4;
/** where the chip may sit on the rim, in screen degrees (0 is right, -90 is
 * up), in order of preference: the right edge first, then round over the top
 * to the left, then the bottom */
const CHIP_ANGLES = [0, -30, -60, -90, -120, -150, 180, 30, 60, 90];

/** something already round the palette's rim, such as a host's slot: a
 * center and how far from it the chip must keep */
export type RimTaken = { x: number; y: number; radius: number };

/**
 * Where the equipped chip's center goes, beside a palette centered at
 * `center` with radius `rim`, in an editor of `bounds` whose top and bottom
 * bands the host's controls take (`insets`, as `measureHostInsets` finds
 * them): on the outer right edge when it fits, else at the first spot round
 * the rim that does. A chip under a host's bar could never be pressed, and
 * one over a host's slot (`taken`) would swallow the slot's taps, so it
 * keeps clear of both, unless no spot round the rim does.
 */
export const chipSpot = (
  center: { x: number; y: number },
  rim: number,
  bounds: { width: number; height: number },
  insets: HostInsets = { top: 0, bottom: 0 },
  taken: readonly RimTaken[] = [],
) => {
  const reach = rim + CHIP_GAP + CHIP_RADIUS;
  const spots = CHIP_ANGLES.map((degrees) => {
    const radians = (degrees * Math.PI) / 180;
    return {
      x: center.x + reach * Math.cos(radians),
      y: center.y + reach * Math.sin(radians),
    };
  });
  const fits = ({ x, y }: { x: number; y: number }) =>
    x - CHIP_RADIUS >= 0 &&
    y - CHIP_RADIUS >= insets.top &&
    x + CHIP_RADIUS <= bounds.width &&
    y + CHIP_RADIUS <= bounds.height - insets.bottom;
  const clear = (spot: { x: number; y: number }) =>
    taken.every(
      (other) =>
        Math.hypot(spot.x - other.x, spot.y - other.y) >=
        CHIP_RADIUS + other.radius,
    );
  return (
    spots.find((spot) => fits(spot) && clear(spot)) ??
    spots.find(fits) ??
    spots[0]
  );
};
