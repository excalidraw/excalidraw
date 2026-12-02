import type {
  TTAVoiceDecision,
  TTAVoiceGatekeeper,
  TTAVoiceGatekeeperInput,
} from "./types";

export type HttpGatekeeperFetcher = (request: {
  payload: TTAVoiceGatekeeperInput;
  signal: AbortSignal;
}) => Promise<Response>;

/**
 * Gatekeeper backed by the AI server's `gemini-decision-1` route
 * (`/v1/ai/tta/voice/decide` on OSS, `/api/ai/w/:workspace/tta/voice/decide` on E+).
 */
export const createHttpVoiceGatekeeper = (
  fetcher: HttpGatekeeperFetcher,
): TTAVoiceGatekeeper => ({
  async decide(input, signal): Promise<TTAVoiceDecision> {
    const response = await fetcher({ payload: input, signal });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        text || `Voice gatekeeper failed (HTTP ${response.status})`,
      );
    }
    return (await response.json()) as TTAVoiceDecision;
  },
});
