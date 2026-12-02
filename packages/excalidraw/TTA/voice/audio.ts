const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 1600; // 100ms at 16kHz
const RING_BUFFER_SECONDS = 5;
const RING_BUFFER_SAMPLES = TARGET_SAMPLE_RATE * RING_BUFFER_SECONDS;

/** speech starts this many times above the room's noise floor… */
const VAD_START_OVER_FLOOR = 2.5;
/** …but never below / above these levels, however quiet / loud the room */
const VAD_MIN_START_RMS = 0.008;
const VAD_MAX_START_RMS = 0.08;
/** speech ends below this share of the start level */
const VAD_STOP_RATIO = 0.65;
const VAD_HANGOVER_MS = 400;
/** how far back the noise floor looks: long enough for speech to have paused
 * for a breath, so talking doesn't pass for noise */
const VAD_NOISE_WINDOW_CHUNKS = 50;
/** chunks to hear before the measured floor is trusted */
const VAD_WARMUP_CHUNKS = 10;
/**
 * The floor is the window's quietest chunk but this many: a dropout or two
 * (a glitch reading near zero) must not make every noise count as speech for
 * the length of the window. Kept small: continuous speech may pause for no
 * more than a few chunks in it.
 */
const VAD_FLOOR_SKIP_QUIETEST = 2;
/** Keep 2 chunks (~200ms) of pre-roll so the first syllable isn't clipped before VAD trips */
const VAD_PREROLL_CHUNKS = 2;

const WORKLET_PROCESSOR_CODE = `
class TtaPcm16Processor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetRate = (options.processorOptions && options.processorOptions.targetRate) || 16000;
    this.chunkSize = (options.processorOptions && options.processorOptions.chunkSize) || 1600;
    this.ratio = sampleRate / this.targetRate;
    this.position = 0;
    this.sum = 0;
    this.count = 0;
    this.buffer = new Int16Array(this.chunkSize);
    this.written = 0;
  }

  // each output sample is the mean of the input samples it spans: a cheap
  // low-pass, so what's above the new Nyquist doesn't fold into the speech band
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input || !input.length) {
      return true;
    }
    for (let i = 0; i < input.length; i++) {
      this.sum += input[i];
      this.count++;
      this.position++;
      if (this.position >= this.ratio) {
        this.position -= this.ratio;
        const clamped = Math.max(-1, Math.min(1, this.sum / this.count));
        this.sum = 0;
        this.count = 0;
        this.buffer[this.written++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        if (this.written >= this.chunkSize) {
          const out = this.buffer;
          this.port.postMessage(out.buffer, [out.buffer]);
          this.buffer = new Int16Array(this.chunkSize);
          this.written = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("tta-pcm16-processor", TtaPcm16Processor);
`;

export type AudioCaptureCallbacks = {
  /** Emitted while local VAD considers speech active (including hangover tail) */
  onAudioChunk: (pcm16: Int16Array) => void;
  onVadChange: (speaking: boolean) => void;
  onLevel: (level: number) => void;
  /** the microphone went away (unplugged, permission revoked) */
  onEnded?: () => void;
};

/** no microphone this browser could capture from */
export class MicUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MicUnavailableError";
  }
}

/**
 * Energy-based voice activity detection that follows the room: the quietest
 * chunks of the last few seconds stand for the noise floor (speech pauses,
 * steady noise doesn't), and speech is whatever rises clearly above it. A
 * quiet speaker in a quiet room is heard, and a fan or music stops counting
 * as speech once it has gone on for the length of the window.
 */
export const createVoiceActivityDetector = () => {
  const recent: number[] = [];
  let speaking = false;
  let lastVoiceAt = -Infinity;

  return {
    get lastVoiceAt() {
      return lastVoiceAt;
    },
    /** (the measured floor stays: muting doesn't change the room) */
    reset() {
      speaking = false;
    },
    /** takes the next chunk's RMS and tells whether speech is active */
    push(rms: number, now: number): boolean {
      recent.push(rms);
      if (recent.length > VAD_NOISE_WINDOW_CHUNKS) {
        recent.shift();
      }
      const floor =
        recent.length < VAD_WARMUP_CHUNKS
          ? 0
          : [...recent].sort((a, b) => a - b)[VAD_FLOOR_SKIP_QUIETEST];
      const start = Math.min(
        VAD_MAX_START_RMS,
        Math.max(VAD_MIN_START_RMS, floor * VAD_START_OVER_FLOOR),
      );
      if (rms >= start) {
        lastVoiceAt = now;
        speaking = true;
      } else if (speaking && rms < start * VAD_STOP_RATIO) {
        if (now - lastVoiceAt >= VAD_HANGOVER_MS) {
          speaking = false;
        }
      } else if (speaking) {
        lastVoiceAt = now;
      }
      return speaking;
    },
  };
};

export interface AudioCaptureHandle {
  setMuted(muted: boolean): void;
  /** Returns up to the last ~5s of captured 16kHz mono PCM as a base64 WAV */
  getRecentWavBase64(): string | undefined;
  stop(): void;
}

const computeRms = (pcm: Int16Array) => {
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) {
    const norm = pcm[i] / 0x8000;
    sum += norm * norm;
  }
  return Math.sqrt(sum / Math.max(1, pcm.length));
};

export const int16ToBase64 = (pcm: Int16Array): string => {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
};

const encodeWavBase64 = (samples: Int16Array, sampleRate: number): string => {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);
  const pcmBytes = new Uint8Array(buffer, 44);
  pcmBytes.set(
    new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength),
  );
  let binary = "";
  const all = new Uint8Array(buffer);
  const step = 0x8000;
  for (let i = 0; i < all.length; i += step) {
    binary += String.fromCharCode(...all.subarray(i, i + step));
  }
  return btoa(binary);
};

/**
 * Captures mono 16kHz Int16 PCM from the user's microphone, applies lightweight
 * local VAD with hangover so silence isn't streamed unnecessarily, and keeps
 * a 5s ring buffer for optional audio-aware gatekeeper calls.
 */
export async function startAudioCapture(
  ownerWindow: Window,
  callbacks: AudioCaptureCallbacks,
): Promise<AudioCaptureHandle> {
  const mediaDevices = ownerWindow.navigator?.mediaDevices;
  if (!mediaDevices?.getUserMedia) {
    throw new MicUnavailableError(
      "Microphone capture is not supported in this browser",
    );
  }

  const stream = await mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const win = ownerWindow as Window &
    typeof globalThis & {
      webkitAudioContext?: typeof AudioContext;
    };
  const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((track) => track.stop());
    throw new MicUnavailableError(
      "Web Audio API is not supported in this browser",
    );
  }

  const ctx = new AudioCtx();
  if (ctx.state === "suspended") {
    await ctx.resume();
  }

  const source = ctx.createMediaStreamSource(stream);
  // keep the graph alive without playing mic audio back to speakers
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;
  silentGain.connect(ctx.destination);

  let muted = false;
  let speaking = false;
  let stopped = false;
  const vad = createVoiceActivityDetector();
  const preRoll: Int16Array[] = [];

  // rolling PCM ring buffer
  const ring = new Int16Array(RING_BUFFER_SAMPLES);
  let ringPos = 0;
  let ringFilled = 0;

  const pushRing = (pcm: Int16Array) => {
    for (let i = 0; i < pcm.length; i++) {
      ring[ringPos] = pcm[i];
      ringPos = (ringPos + 1) % RING_BUFFER_SAMPLES;
    }
    ringFilled = Math.min(RING_BUFFER_SAMPLES, ringFilled + pcm.length);
  };

  const handleChunk = (pcm: Int16Array) => {
    if (stopped || muted) {
      vad.reset();
      if (speaking) {
        speaking = false;
        callbacks.onVadChange(false);
      }
      preRoll.length = 0;
      callbacks.onLevel(0);
      return;
    }

    const rms = computeRms(pcm);
    // compress RMS into an intuitive 0..1 visual meter
    const level = Math.min(1, rms * 14);
    callbacks.onLevel(level);

    const now = Date.now();
    const wasSpeaking = speaking;
    speaking = vad.push(rms, now);
    const justStarted = speaking && !wasSpeaking;
    if (speaking !== wasSpeaking) {
      callbacks.onVadChange(speaking);
    }

    pushRing(pcm);

    // stream while speaking or within hangover tail so trailing syllables aren't clipped
    if (speaking || now - vad.lastVoiceAt < VAD_HANGOVER_MS + 250) {
      if (justStarted && preRoll.length) {
        for (const prior of preRoll) {
          callbacks.onAudioChunk(prior);
        }
        preRoll.length = 0;
      }
      callbacks.onAudioChunk(pcm);
    } else {
      preRoll.push(pcm);
      if (preRoll.length > VAD_PREROLL_CHUNKS) {
        preRoll.shift();
      }
    }
  };

  let workletNode: AudioWorkletNode | null = null;
  let processorNode: ScriptProcessorNode | null = null;
  let workletUrl: string | null = null;

  if (ctx.audioWorklet && typeof win.URL?.createObjectURL === "function") {
    try {
      const blob = new Blob([WORKLET_PROCESSOR_CODE], {
        type: "application/javascript",
      });
      workletUrl = win.URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(workletUrl);
      workletNode = new AudioWorkletNode(ctx, "tta-pcm16-processor", {
        processorOptions: {
          targetRate: TARGET_SAMPLE_RATE,
          chunkSize: CHUNK_SAMPLES,
        },
      });
      workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        handleChunk(new Int16Array(event.data));
      };
      source.connect(workletNode);
      workletNode.connect(silentGain);
    } catch {
      if (workletUrl) {
        win.URL.revokeObjectURL(workletUrl);
        workletUrl = null;
      }
      workletNode = null;
    }
  }

  if (!workletNode) {
    // Fallback for environments where AudioWorklet is blocked by CSP or unsupported
    // (same mean-of-the-span downsampling as the worklet)
    const ratio = ctx.sampleRate / TARGET_SAMPLE_RATE;
    let acc: number[] = [];
    let position = 0;
    let sum = 0;
    let count = 0;
    const node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      for (let i = 0; i < input.length; i++) {
        sum += input[i];
        count++;
        position++;
        if (position >= ratio) {
          position -= ratio;
          const clamped = Math.max(-1, Math.min(1, sum / count));
          sum = 0;
          count = 0;
          acc.push(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
          if (acc.length >= CHUNK_SAMPLES) {
            handleChunk(new Int16Array(acc));
            acc = [];
          }
        }
      }
    };
    source.connect(node);
    node.connect(silentGain);
    processorNode = node;
  }

  const onTrackEnded = () => {
    if (!stopped) {
      callbacks.onEnded?.();
    }
  };
  stream
    .getTracks()
    .forEach((track) => track.addEventListener("ended", onTrackEnded));

  return {
    setMuted(nextMuted) {
      muted = nextMuted;
      if (muted && speaking) {
        speaking = false;
        callbacks.onVadChange(false);
        callbacks.onLevel(0);
      }
    },
    getRecentWavBase64() {
      if (ringFilled < TARGET_SAMPLE_RATE / 4) {
        return undefined;
      }
      const out = new Int16Array(ringFilled);
      const start =
        (ringPos - ringFilled + RING_BUFFER_SAMPLES) % RING_BUFFER_SAMPLES;
      const firstLen = Math.min(ringFilled, RING_BUFFER_SAMPLES - start);
      out.set(ring.subarray(start, start + firstLen), 0);
      if (firstLen < ringFilled) {
        out.set(ring.subarray(0, ringFilled - firstLen), firstLen);
      }
      return encodeWavBase64(out, TARGET_SAMPLE_RATE);
    },
    stop() {
      if (stopped) {
        return;
      }
      stopped = true;
      try {
        workletNode?.disconnect();
        processorNode?.disconnect();
        source.disconnect();
        silentGain.disconnect();
      } catch {
        // ignore disconnect errors during teardown
      }
      if (workletUrl) {
        win.URL.revokeObjectURL(workletUrl);
      }
      stream.getTracks().forEach((track) => {
        track.removeEventListener("ended", onTrackEnded);
        track.stop();
      });
      void ctx.close().catch(() => {});
    },
  };
}
