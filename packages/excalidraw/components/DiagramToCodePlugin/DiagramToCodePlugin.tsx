import { useLayoutEffect } from "react";

import { useSetPlugins } from "../../headless";

import type { GenerateDiagramToCode } from "../../types";

export const DiagramToCodePlugin = (props: {
  generate: GenerateDiagramToCode;
}) => {
  const setPlugins = useSetPlugins();

  useLayoutEffect(() => {
    setPlugins({
      diagramToCode: { generate: props.generate },
    });
  }, [setPlugins, props.generate]);

  return null;
};
