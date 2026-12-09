import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";

import { AI_SIDEBAR_TAB, DEFAULT_SIDEBAR, isDevEnv } from "@excalidraw/common";

import { useApp, useEditorInterface } from "../components/App.context";
import { DefaultSidebar } from "../components/DefaultSidebar";
import { MagicIcon } from "../components/icons";
import { Region } from "../components/regions/Region";
import { Sidebar } from "../components/Sidebar/Sidebar";
import { useTunnels } from "../context/tunnels";
import { useUIAppState } from "../context/ui-appState";
import { useI18n } from "../i18n";

import { TTAController } from "./core/controller";
import { TTAIndexedDBStorage } from "./core/storage";
import { useTTAState } from "./ui/common";
import { TTAPanel } from "./ui/TTAPanel";
import { TTAVoiceController } from "./voice/voiceController";
import { VoiceLogOverlay, VoiceOverlay } from "./voice/VoiceControls";

import "./TTA.scss";

import type { TTAQuota, TTAStorage, TTATransport } from "./core/types";
import type { TTAUIConfig } from "./ui/common";
import type { TTAVoiceConfig } from "./voice/types";
import type { ReactNode } from "react";

/**
 * @experimental `<TTA>` and its props, transport and storage contracts are
 * subject to change in any release.
 */
export type TTAProps = {
  /** how generations reach the AI server (e.g. `createTTATransport`) */
  transport: TTATransport;
  /** where chats are kept; defaults to IndexedDB in this browser */
  storage?: TTAStorage;
  /** images per prompt (default 4) */
  maxImages?: number;
  /** offer a web search toggle in the composer (default false; the server
   * must support it) */
  webSearch?: boolean;
  /** optional voice mode configuration (streaming STT + decision gatekeeper) */
  voice?: TTAVoiceConfig;
  /** replaces the default "max N images" hint (e.g. with an upsell) */
  renderImageLimit?: (maxImages: number) => ReactNode;
  /** host content under the empty state (storage notice, BYOK link…) */
  renderWelcome?: () => ReactNode;
  /** host content shown when the quota is exhausted (e.g. an upsell) */
  renderQuotaExhausted?: (quota: TTAQuota) => ReactNode;
};

const TTAPill = ({ controller }: { controller: TTAController }) => {
  const { t } = useI18n();
  const app = useApp();
  const { openSidebar } = useUIAppState();
  const state = useTTAState(controller);
  const isOpen =
    openSidebar?.name === DEFAULT_SIDEBAR.name &&
    openSidebar.tab === AI_SIDEBAR_TAB;
  return (
    <button
      type="button"
      className={clsx("tta-pill", { "is-active": isOpen })}
      aria-expanded={isOpen}
      onClick={() =>
        app.api.updateScene({
          appState: {
            openSidebar: isOpen
              ? null
              : { name: DEFAULT_SIDEBAR.name, tab: AI_SIDEBAR_TAB },
          },
        })
      }
    >
      <span className="tta-pill__icon">{MagicIcon}</span>
      <span>{t("tta.generate")}</span>
      {state.generation && !isOpen && (
        <span className="tta-pill__dot" aria-hidden />
      )}
    </button>
  );
};

const TTATabTrigger = () => {
  const { t } = useI18n();
  return (
    <Sidebar.TabTrigger tab={AI_SIDEBAR_TAB} title={t("tta.tabTitle")}>
      <span className="tta-tab-trigger">{MagicIcon}</span>
    </Sidebar.TabTrigger>
  );
};

// one element for every render: tunnel-rat re-appends an `In`'s children
// whenever they change, so re-creating it would move the trigger behind the
// host's own triggers each time TTA re-renders (e.g. on resize)
const TAB_TRIGGER = <TTATabTrigger />;

const TTAInner = ({
  transport,
  storage = TTAIndexedDBStorage,
  maxImages = 4,
  webSearch = false,
  voice,
  renderImageLimit,
  renderWelcome,
  renderQuotaExhausted,
}: TTAProps) => {
  const app = useApp();
  const editorInterface = useEditorInterface();
  const { TTAVoiceOverlayTunnel, DefaultSidebarTabsTunnel } = useTunnels();
  const [controller] = useState(
    () => new TTAController(app, transport, storage),
  );
  const [voiceController, setVoiceController] =
    useState<TTAVoiceController | null>(() =>
      voice ? new TTAVoiceController(controller, voice) : null,
    );

  useEffect(() => {
    controller.setTransport(transport);
  }, [controller, transport]);

  // e.g. a host that scopes chats per scene passes a new storage
  useEffect(() => {
    controller.setStorage(storage);
  }, [controller, storage]);

  useEffect(() => {
    controller.setWebSearchAvailable(webSearch);
  }, [controller, webSearch]);

  useEffect(() => {
    if (voice && voiceController) {
      voiceController.setConfig(voice);
    } else if (voice) {
      setVoiceController(new TTAVoiceController(controller, voice));
    } else if (voiceController) {
      voiceController.stop({ silent: true });
      setVoiceController(null);
    }
  }, [controller, voice, voiceController]);

  useEffect(() => {
    return () => {
      voiceController?.stop({ silent: true });
    };
  }, [voiceController]);

  useEffect(() => {
    controller.mount();
    return () => controller.unmount();
  }, [controller]);

  const config = useMemo<TTAUIConfig>(
    () => ({
      maxImages,
      webSearch,
      voiceController,
      renderImageLimit,
      renderWelcome,
      renderQuotaExhausted,
    }),
    [
      maxImages,
      webSearch,
      voiceController,
      renderImageLimit,
      renderWelcome,
      renderQuotaExhausted,
    ],
  );

  // no phone UI yet (the sidebar is a full-screen overlay there)
  if (editorInterface.formFactor === "phone") {
    return null;
  }

  // tunneled content and region items render at the exit, so everything they
  // need is passed as props (React context from here wouldn't reach it)
  return (
    <>
      {app.isDefaultUIEnabled() && (
        // before the help button (order 100)
        <Region area="bottom-right">
          <Region.Item order={90}>
            <TTAPill controller={controller} />
          </Region.Item>
        </Region>
      )}
      <DefaultSidebar.TabTriggers>{TAB_TRIGGER}</DefaultSidebar.TabTriggers>
      <DefaultSidebarTabsTunnel.In>
        <Sidebar.Tab tab={AI_SIDEBAR_TAB} className="tta-tab">
          <TTAPanel controller={controller} config={config} />
        </Sidebar.Tab>
      </DefaultSidebarTabsTunnel.In>
      {voiceController && (
        <TTAVoiceOverlayTunnel.In>
          <>
            <VoiceOverlay voice={voiceController} tta={controller} />
            {isDevEnv() && (
              <VoiceLogOverlay voice={voiceController} tta={controller} />
            )}
          </>
        </TTAVoiceOverlayTunnel.In>
      )}
    </>
  );
};

/**
 * AI chat ("text to anything") as a DefaultSidebar tab plus a footer pill.
 * Mount it as a child of `<Excalidraw>`.
 *
 * @experimental subject to change in any release (API, props, transport and
 * storage contracts, persisted chat shape).
 */
export const TTA = (props: TTAProps) => {
  const app = useApp();
  if (app.props.aiEnabled === false) {
    return null;
  }
  return <TTAInner {...props} />;
};
