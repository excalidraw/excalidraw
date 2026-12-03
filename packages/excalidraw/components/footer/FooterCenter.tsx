import clsx from "clsx";

import { useEditorState } from "../../headless";
import { Region } from "../../ui/regions/Region";

import "./FooterCenter.scss";

/**
 * Host content for the footer band, between the bottom-left and
 * bottom-right regions: a `bottom-center` region item that takes the
 * region's leftover width (other `bottom-center` items keep theirs).
 */
const FooterCenter = ({ children }: { children?: React.ReactNode }) => {
  const appState = useEditorState();
  return (
    <Region area="bottom-center">
      <Region.Item collapse="shrink">
        <div
          className={clsx("footer-center zen-mode-transition", {
            "transition-bottom": appState.zenModeEnabled,
          })}
        >
          {children}
        </div>
      </Region.Item>
    </Region>
  );
};

export default FooterCenter;
FooterCenter.displayName = "FooterCenter";
