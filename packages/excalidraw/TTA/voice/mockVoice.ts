import type {
  TTAVoiceConfig,
  TTAVoiceDecision,
  TTAVoiceGatekeeper,
  TTAVoiceTranscriber,
} from "./types";

const END_SESSION_RE =
  /^((and\s+)?(let'?s\s+(finish|stop)|we'?re\s+done|i'?m\s+done|that'?s\s+all)|stop\s+listening|(end|exit|close|quit|turn\s+off)\s+(the\s+)?(voice(\s+(mode|session))?|mic(rophone)?))[\s.!]*$/i;
const STOP_RE =
  /^(wait[,\s]+)?(stop|cancel|abort|never\s*mind|hold\s+on)[\s.!]*$/i;
const UNDO_RE = /^(undo|revert|go\s+back|undo\s+that)[\s.!]*$/i;
const INTERRUPT_RE =
  /\b(wait\s+no|actually\s+no|scratch\s+that|no\s+wait|instead|not\s+a\s+|rather\s+than)\b/i;
const CHATTER_RE =
  /^(uh+|um+|hmm+|okay|ok|nice|cool|interesting|let\s+me\s+think|let'?s\s+see|looks\s+good|alright)[\s.,!?]*$/i;
const TRAILING_INCOMPLETE_RE =
  /\b(and|or|with|to|from|that|like|so|then|uh|um|maybe|plus|also)\s*\.{0,3}$/i;

/**
 * Local heuristic gatekeeper for `?tta-mock` and offline UI/unit testing.
 */
export const createMockVoiceGatekeeper = (): TTAVoiceGatekeeper => ({
  async decide(input, signal): Promise<TTAVoiceDecision> {
    const startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 120);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        },
        { once: true },
      );
    });

    const text = input.buffer.trim();
    const isGenerating = input.generation.status === "generating";
    const latencyMs = Date.now() - startedAt;

    if (!text || CHATTER_RE.test(text)) {
      return {
        action: "ignore",
        confidence: 0.9,
        latencyMs,
        model: "voice-mock",
      };
    }
    if (END_SESSION_RE.test(text)) {
      return {
        action: "end_session",
        confidence: 0.95,
        latencyMs,
        model: "voice-mock",
      };
    }
    if (UNDO_RE.test(text)) {
      return {
        action: "undo",
        confidence: 0.95,
        latencyMs,
        model: "voice-mock",
      };
    }
    if (isGenerating) {
      if (STOP_RE.test(text)) {
        return {
          action: "stop",
          confidence: 0.95,
          latencyMs,
          model: "voice-mock",
        };
      }
      if (INTERRUPT_RE.test(text)) {
        return {
          action: "interrupt_and_replace",
          confidence: 0.92,
          latencyMs,
          model: "voice-mock",
        };
      }
      // Additive follow-up: queue behind the active generation for bulk-processing
      return {
        action: "wait",
        confidence: 0.85,
        latencyMs,
        model: "voice-mock",
      };
    }

    if (
      (TRAILING_INCOMPLETE_RE.test(text) || text.split(/\s+/).length < 2) &&
      input.silenceMs < 2000
    ) {
      return {
        action: "wait",
        confidence: 0.8,
        latencyMs,
        model: "voice-mock",
      };
    }

    return {
      action: "dispatch",
      confidence: 0.9,
      readiness: 0.95,
      latencyMs,
      model: "voice-mock",
    };
  },
});

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

/**
 * Zero-key transcriber for `?tta-mock`: uses the browser's Web Speech API when
 * available, and still stays open cleanly for `injectSpeech()` simulation when
 * no mic/SpeechRecognition is present.
 */
export const createBrowserMockTranscriber = (): TTAVoiceTranscriber => ({
  needsAudioStream: false,
  async connect({ onEvent }, signal, ownerWindow) {
    const Ctor =
      (
        ownerWindow as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionLike;
          webkitSpeechRecognition?: new () => SpeechRecognitionLike;
        }
      ).SpeechRecognition ??
      (
        ownerWindow as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionLike;
        }
      ).webkitSpeechRecognition;

    let closed = false;
    let recognition: SpeechRecognitionLike | null = null;

    if (Ctor) {
      try {
        recognition = new Ctor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = ownerWindow.navigator?.language || "en-US";
        recognition.onresult = (event: any) => {
          let interim = "";
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            const transcript = result[0]?.transcript ?? "";
            if (result.isFinal) {
              onEvent({ type: "final", text: transcript });
            } else {
              interim += transcript;
            }
          }
          if (interim) {
            onEvent({ type: "interim", text: interim });
          }
        };
        recognition.onerror = (event: any) => {
          // "no-speech" is normal during quiet pauses
          if (event.error === "no-speech" || event.error === "aborted") {
            return;
          }
          onEvent({
            type: "error",
            message: `Speech recognition error: ${event.error}`,
          });
        };
        recognition.onend = () => {
          if (!closed && !signal.aborted) {
            try {
              recognition?.start();
            } catch {
              // ignore restart race
            }
          }
        };
        recognition.start();
      } catch {
        recognition = null;
      }
    }

    onEvent({ type: "ready" });

    return {
      sendAudio() {
        // not used
      },
      close() {
        closed = true;
        try {
          recognition?.stop();
        } catch {
          // ignore
        }
      },
    };
  },
});

export const createMockVoiceConfig = (): TTAVoiceConfig => ({
  transcriber: createBrowserMockTranscriber(),
  gatekeeper: createMockVoiceGatekeeper(),
});
