import { createGeminiLiveTranscriber } from "./geminiTranscriber";
import { createHttpVoiceGatekeeper } from "./httpGatekeeper";

import type { GeminiVoiceTokenPayload } from "./geminiTranscriber";
import type { HttpGatekeeperFetcher } from "./httpGatekeeper";
import type {
  TTAVoiceConfig,
  TTAVoiceSessionUsage,
  TTAVoiceThresholds,
  TTAVoiceTimings,
} from "./types";

export { createGeminiLiveTranscriber } from "./geminiTranscriber";
export { createHttpVoiceGatekeeper } from "./httpGatekeeper";
export {
  createBrowserMockTranscriber,
  createMockVoiceConfig,
  createMockVoiceGatekeeper,
} from "./mockVoice";
export { TTAVoiceController, buildInterruptedPrompt } from "./voiceController";
export {
  VoiceOverlay,
  VoiceStagingBar,
  VoiceToggleButton,
  WaveformIcon,
  useTTAVoiceState,
} from "./VoiceControls";
export type { GeminiVoiceTokenPayload } from "./geminiTranscriber";
export type { HttpGatekeeperFetcher } from "./httpGatekeeper";
export type {
  TTAVoiceAction,
  TTAVoiceConfig,
  TTAVoiceDecision,
  TTAVoiceError,
  TTAVoiceErrorCode,
  TTAVoiceGatekeeper,
  TTAVoiceGatekeeperInput,
  TTAVoiceState,
  TTAVoiceStatus,
  TTAVoiceThresholds,
  TTAVoiceTimings,
  TTAVoiceTranscriber,
  TTAVoiceTranscriberSession,
  TTAVoiceTranscriptEvent,
} from "./types";

/**
 * Convenience factory wiring Gemini Live streaming STT (`gemini-3.5-transcribe-live`)
 * via backend-minted ephemeral tokens + Gemini Decisions gatekeeper (`gemini-decision-1`).
 */
export const createTTAVoiceConfig = (opts: {
  fetchToken: (signal: AbortSignal) => Promise<GeminiVoiceTokenPayload>;
  reportUsage?: (usage: TTAVoiceSessionUsage) => Promise<void>;
  decide: HttpGatekeeperFetcher;
  timings?: Partial<TTAVoiceTimings>;
  thresholds?: Partial<TTAVoiceThresholds>;
  includeAudioInGatekeeper?: boolean;
}): TTAVoiceConfig => ({
  transcriber: createGeminiLiveTranscriber({
    fetchToken: opts.fetchToken,
    reportUsage: opts.reportUsage,
  }),
  gatekeeper: createHttpVoiceGatekeeper(opts.decide),
  timings: opts.timings,
  thresholds: opts.thresholds,
  includeAudioInGatekeeper: opts.includeAudioInGatekeeper,
});
