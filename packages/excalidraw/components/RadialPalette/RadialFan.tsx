import clsx from "clsx";
import React, { useSyncExternalStore } from "react";

import { useApp } from "../App";
import { EraserIcon } from "../icons";

import { placeIcon, TOOL_ICONS } from "./RadialPalette";

import {
  fanBands,
  fanCell,
  fanCellPath,
  fanOpenGroup,
  fanPoint,
} from "./cornerFan";
import { RADIAL_TOOLS } from "./radialPaletteController";

import type { Icon } from "./RadialPalette";

import type { Fan, FanTarget } from "./cornerFan";
import type {
  ClientPoint,
  RadialTool,
  TraceGroup,
  TraceSession,
} from "./radialPaletteController";

/** says what the trace is over, for the host's tests */
const describe = (session: TraceSession) => {
  const { target, groups } = session;
  if (target.kind === "dock") {
    return "dock";
  }
  const group = groups[target.group];
  return target.kind === "group"
    ? `group:${group?.id}`
    : `item:${group?.id}/${group?.items[target.item]?.id}`;
};

/** the middle of a cell, where its content goes */
const middle = (
  fan: Fan,
  band: Readonly<{ from: number; to: number }>,
  cell: Readonly<{ from: number; to: number }>,
  offset: ClientPoint,
) => {
  const point = fanPoint(fan, {
    r: (band.from + band.to) / 2,
    angle: (cell.from + cell.to) / 2,
  });
  return { x: point.x - offset.x, y: point.y - offset.y };
};

const isTool = (id: string): id is RadialTool =>
  (RADIAL_TOOLS as readonly string[]).includes(id);

/** what an item shows: its tool's icon, its color, the host's glyph, or its
 * label */
const content = (
  group: TraceGroup,
  item: TraceGroup["items"][number],
  x: number,
  y: number,
) => {
  if (group.id === "tools" && isTool(item.id)) {
    return placeIcon(TOOL_ICONS[item.id], x, y);
  }
  if (group.id === "colors") {
    return (
      <circle
        cx={x}
        cy={y}
        r={11}
        fill={item.id}
        className="RadialFan__swatch"
      />
    );
  }
  if (item.id === "eraser") {
    return placeIcon(EraserIcon, x, y);
  }
  if (React.isValidElement(item.icon)) {
    return placeIcon(item.icon as Icon, x, y);
  }
  return (
    <text x={x} y={y} className="RadialFan__label">
      {item.label}
    </text>
  );
};

const isOver = (target: FanTarget, group: number, item?: number) =>
  target.kind !== "dock" &&
  target.group === group &&
  (item === undefined
    ? target.kind === "group"
    : target.kind === "item" && target.item === item);

/**
 * The corner fan a host's dock holds open while a press traces it (see
 * `cornerFan.ts`): the groups in a band round the dock, the items of the
 * group under the trace in the band past it, and the trace itself.
 */
export const RadialFan = () => {
  const app = useApp();
  const controller = app.radialPalette;
  const session = useSyncExternalStore(
    controller.subscribe,
    () => controller.traceSession,
  );
  if (!session) {
    return null;
  }
  const { fan, groups, target, point } = session;
  const offset = { x: app.state.offsetLeft, y: app.state.offsetTop };
  const bands = fanBands(fan);
  const open = fanOpenGroup(target);
  const shown = open === null ? null : groups[open];
  return (
    <div
      className="RadialFan"
      data-testid="radial-fan"
      data-corner={fan.corner}
      data-target={describe(session)}
      aria-hidden="true"
    >
      <svg className="RadialFan__svg">
        {groups.map((group, index) => {
          const cell = fanCell(index, groups.length);
          const at = middle(fan, bands.group, cell, offset);
          return (
            <g
              key={group.id}
              className={clsx("RadialFan__cell", "RadialFan__group", {
                "RadialFan__cell--over": isOver(target, index),
                "RadialFan__cell--open": open === index,
              })}
              data-group={group.id}
            >
              <path d={fanCellPath(fan, bands.group, cell, offset)} />
              <text x={at.x} y={at.y} className="RadialFan__label">
                {group.label}
              </text>
            </g>
          );
        })}
        {shown && open !== null && (
          <g className="RadialFan__items" key={shown.id} data-items={shown.id}>
            {shown.items.map((item, index) => {
              const cell = fanCell(index, shown.items.length);
              const at = middle(fan, bands.item, cell, offset);
              return (
                <g
                  key={`${item.id}-${index}`}
                  className={clsx("RadialFan__cell", "RadialFan__item", {
                    "RadialFan__cell--over": isOver(target, open, index),
                  })}
                  data-item={item.id}
                >
                  <title>{item.label}</title>
                  <path d={fanCellPath(fan, bands.item, cell, offset)} />
                  {content(shown, item, at.x, at.y)}
                </g>
              );
            })}
          </g>
        )}
        {point && (
          <line
            className="RadialFan__trace"
            x1={fan.origin.x - offset.x}
            y1={fan.origin.y - offset.y}
            x2={point.x - offset.x}
            y2={point.y - offset.y}
          />
        )}
      </svg>
    </div>
  );
};
