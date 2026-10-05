// TTA dev mock — demo controls (not part of the design). Not product code.

import clsx from "clsx";
import { useState, useSyncExternalStore } from "react";

import {
  mockSettings,
  subscribeMockSettings,
  updateMockSettings,
} from "./mockTransport";

import "./MockControls.scss";

import type { MockFailMode } from "./mockTransport";

export const isTTAMockEnabled = () =>
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("tta-mock");

const getSnapshot = () =>
  `${mockSettings.failNext}:${mockSettings.speed}:${mockSettings.quota.remaining}`;

export const MockControls = () => {
  useSyncExternalStore(subscribeMockSettings, getSnapshot);
  const [open, setOpen] = useState(false);
  const segment = <T,>(
    value: T,
    options: [T, string][],
    onChange: (value: T) => void,
  ) => (
    <div className="ttam-demo__seg">
      {options.map(([option, label]) => (
        <button
          key={label}
          type="button"
          className={clsx({ "is-on": option === value })}
          onClick={() => onChange(option)}
        >
          {label}
        </button>
      ))}
    </div>
  );
  return (
    <div className={clsx("ttam-demo", { "is-open": open })}>
      <button
        type="button"
        className="ttam-demo__head"
        onClick={() => setOpen(!open)}
      >
        TTA mock · demo controls {open ? "▾" : "▸"}
      </button>
      {open && (
        <div className="ttam-demo__body">
          <div className="ttam-demo__label">Next generation</div>
          {segment<MockFailMode>(
            mockSettings.failNext,
            [
              ["none", "Succeeds"],
              ["invalid", "Fails"],
              ["connection", "Drops"],
            ],
            (failNext) => updateMockSettings({ failNext }),
          )}
          <div className="ttam-demo__label">
            Quota left (applies from the next request)
          </div>
          {segment<number>(
            mockSettings.quota.remaining,
            [
              [17, "17"],
              [3, "3"],
              [0, "0"],
            ],
            (remaining) =>
              updateMockSettings({
                quota: { ...mockSettings.quota, remaining },
              }),
          )}
          <div className="ttam-demo__label">Speed</div>
          {segment<number>(
            mockSettings.speed,
            [
              [0.5, "Slow"],
              [1, "Normal"],
              [3, "Fast"],
            ],
            (speed) => updateMockSettings({ speed }),
          )}
          <div className="ttam-demo__tips">
            Try: a prompt → “make it blue” → “add payment step” → move the
            drawing, then another follow-up → undo.
          </div>
        </div>
      )}
    </div>
  );
};
