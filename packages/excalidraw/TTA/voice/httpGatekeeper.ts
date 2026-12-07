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
 * What the decide route uses of a request (the server cuts its context to the
 * same: `fitTtaVoiceDecideInput`), so nothing it would throw away is sent.
 * The transcript and the audio clip are rejected over their limits.
 */
const DECIDE_LIMITS = {
  buffer: 8_000,
  silenceMs: 120_000,
  prompt: 4_000,
  recentPrompts: { count: 6, length: 2_000 },
  canvasLabels: { count: 40, length: 200 },
  audioWavBase64: 500_000,
  ref: { id: 64, slug: 16 },
} as const;

const ELLIPSIS = "…";

/** the start of `text`, marked as cut when it is */
const head = (text: string, max: number) =>
  text.length > max ? text.slice(0, max - ELLIPSIS.length) + ELLIPSIS : text;

/** the end of `text`, marked as cut when it is */
const tail = (text: string, max: number) =>
  text.length > max
    ? ELLIPSIS + text.slice(text.length - max + ELLIPSIS.length)
    : text;

const fitList = (
  items: string[] | undefined,
  limit: { count: number; length: number },
  keep: "first" | "last",
) =>
  items &&
  (keep === "first"
    ? items.slice(0, limit.count)
    : items.slice(-limit.count)
  ).map((item) => head(item, limit.length));

/**
 * Fits the input to what the route accepts. The context (labels, prompts)
 * only helps the decision, so long text in it is cut short rather than
 * failing every decision while it is on the canvas.
 */
export const fitGatekeeperInput = (
  input: TTAVoiceGatekeeperInput,
): TTAVoiceGatekeeperInput => ({
  ...input,
  // the latest speech is what's being decided about
  buffer: tail(input.buffer, DECIDE_LIMITS.buffer),
  silenceMs: Math.min(input.silenceMs, DECIDE_LIMITS.silenceMs),
  generation:
    input.generation.status === "generating"
      ? {
          ...input.generation,
          prompt: head(input.generation.prompt, DECIDE_LIMITS.prompt),
        }
      : {
          ...input.generation,
          ...(input.generation.lastPrompt
            ? {
                lastPrompt: head(
                  input.generation.lastPrompt,
                  DECIDE_LIMITS.prompt,
                ),
              }
            : {}),
        },
  recentPrompts: fitList(
    input.recentPrompts,
    DECIDE_LIMITS.recentPrompts,
    "last",
  )!,
  canvasLabels: fitList(
    input.canvasLabels,
    DECIDE_LIMITS.canvasLabels,
    "first",
  )!,
  selectedLabels: fitList(
    input.selectedLabels,
    DECIDE_LIMITS.canvasLabels,
    "first",
  ),
  audioWavBase64:
    input.audioWavBase64 &&
    input.audioWavBase64.length <= DECIDE_LIMITS.audioWavBase64
      ? input.audioWavBase64
      : undefined,
  // only names the decision in the log: a long id is cut, never a reason to
  // fail the decision
  ref: input.ref && {
    chatId: input.ref.chatId?.slice(0, DECIDE_LIMITS.ref.id),
    sessionId: input.ref.sessionId?.slice(0, DECIDE_LIMITS.ref.id),
    slug: input.ref.slug?.slice(0, DECIDE_LIMITS.ref.slug),
  },
});

/**
 * Gatekeeper backed by the AI server's `gemini-decision-1` route
 * (`/v1/ai/tta/voice/decide` on OSS, `/api/ai/w/:workspace/tta/voice/decide` on E+).
 */
export const createHttpVoiceGatekeeper = (
  fetcher: HttpGatekeeperFetcher,
): TTAVoiceGatekeeper => ({
  async decide(input, signal): Promise<TTAVoiceDecision> {
    const response = await fetcher({
      payload: fitGatekeeperInput(input),
      signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        text || `Voice gatekeeper failed (HTTP ${response.status})`,
      );
    }
    return (await response.json()) as TTAVoiceDecision;
  },
});
