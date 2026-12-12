import { GRID_STYLE, GRID_SIZE_STEP } from "@excalidraw/common";

import type { Scene } from "@excalidraw/element";

import {
  GRID_STYLE_ICONS,
  GRID_STYLE_LABELS,
} from "../../actions/actionChangeGridStyle";
import { t } from "../../i18n";
import { getNormalizedGridSize, getNormalizedGridStep } from "../../scene";

import StatsDragInput from "./DragInput";
import { getStepSizedValue } from "./utils";

import type { AppState } from "../../types";

interface CanvasGridProps {
  scene: Scene;
  appState: AppState;
  setAppState: React.Component<any, AppState>["setState"];
}

const GRID_STEP_STEP_SIZE = 5;

const CanvasGridNumber = ({
  property,
  scene,
  appState,
  setAppState,
}: CanvasGridProps & { property: "gridSize" | "gridStep" }) => {
  const isSize = property === "gridSize";
  const stepSize = isSize ? GRID_SIZE_STEP : GRID_STEP_STEP_SIZE;
  const normalize = isSize ? getNormalizedGridSize : getNormalizedGridStep;

  return (
    <div className="exc-stats__grid-number">
      <StatsDragInput
        label={isSize ? t("stats.gridSize") : t("stats.gridStep")}
        sensitivity={8}
        elements={[]}
        dragInputCallback={({
          nextValue,
          instantChange,
          shouldChangeByStepSize,
          setInputValue,
        }) => {
          setAppState((state) => {
            const current = state[property];
            let next;

            if (nextValue) {
              next = nextValue;
            } else if (instantChange) {
              next = shouldChangeByStepSize
                ? getStepSizedValue(
                    current + stepSize * Math.sign(instantChange),
                    stepSize,
                  )
                : current + instantChange;
            }

            if (!next) {
              setInputValue(current);
              return null;
            }

            next = normalize(next);
            setInputValue(next);
            return { [property]: next } as Pick<AppState, typeof property>;
          });
        }}
        scene={scene}
        value={appState[property]}
        property={property}
        appState={appState}
      />
    </div>
  );
};

/** the grid's current style, as a button that goes on to the next one */
const CanvasGridStyle = ({
  appState,
  setAppState,
}: Pick<CanvasGridProps, "appState" | "setAppState">) => {
  const styles = Object.values(GRID_STYLE);
  const current = appState.gridStyle;
  const next = styles[(styles.indexOf(current) + 1) % styles.length];
  const label = t(GRID_STYLE_LABELS[current]);

  return (
    <button
      type="button"
      aria-label={`${t("stats.gridStyle")}: ${label}`}
      title={`${label} → ${t(GRID_STYLE_LABELS[next])}`}
      className="exc-stats__grid-style"
      data-testid="stats-grid-style"
      data-grid-style={current}
      onClick={() => setAppState({ gridStyle: next })}
    >
      {GRID_STYLE_ICONS[current]}
    </button>
  );
};

export { CanvasGridNumber, CanvasGridStyle };
