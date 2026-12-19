import { useEffect, useRef } from "react";

import "./SVGLayer.scss";

import type { Trail } from "../animatedTrail";

type SVGLayerProps = {
  /** what draws into the layer: it's handed the layer on mount */
  trails: Pick<Trail, "start" | "stop">[];
};

export const SVGLayer = ({ trails }: SVGLayerProps) => {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (svgRef.current) {
      for (const trail of trails) {
        trail.start(svgRef.current);
      }
    }

    return () => {
      for (const trail of trails) {
        trail.stop();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, trails);

  return (
    <div className="exc-svg-layer">
      <svg ref={svgRef} />
    </div>
  );
};
