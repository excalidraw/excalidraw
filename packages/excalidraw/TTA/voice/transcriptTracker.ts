import type { TTAVoiceTranscriptEvent } from "./types";

const WORD = /\S+/g;

const countWords = (text: string) => text.match(WORD)?.length ?? 0;

/** `text` without its first `count` words */
const dropWords = (text: string, count: number) => {
  if (count <= 0) {
    return text.trim();
  }
  WORD.lastIndex = 0;
  let end = 0;
  for (let i = 0; i < count; i++) {
    if (!WORD.exec(text)) {
      return "";
    }
    end = WORD.lastIndex;
  }
  WORD.lastIndex = 0;
  return text.slice(end).trim();
};

const join = (...parts: string[]) =>
  parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");

/**
 * Turns the Live API's transcription frames into the unconsumed speech the
 * voice controller works with.
 *
 * The server transcribes one segment of speech at a time (recorded frames:
 * `voiceActivity: ACTIVITY_START`, `interimInputTranscription` holding the
 * whole segment so far and free to revise it, one `inputTranscription` with
 * the final text, `generationComplete`). A segment never repeats an earlier
 * one, so what was consumed is tracked by position (segments, then words
 * of the open one), never by comparing text: saying the same thing twice
 * is two segments.
 */
export class SegmentTranscriptTracker {
  /** final text of the closed segments not consumed yet, oldest first */
  private closed: string[] = [];
  /** the segment being transcribed: its whole text so far, and how many of
   * its leading words were consumed already */
  private open: { text: string; consumedWords: number } | null = null;
  private emittedFinal = "";
  private emittedInterim = "";

  private get openText() {
    return this.open ? dropWords(this.open.text, this.open.consumedWords) : "";
  }

  private closeSegment() {
    const text = this.openText;
    if (text) {
      this.closed.push(text);
    }
    this.open = null;
  }

  /** what changed for the controller: the finalized text first (it resets
   * the controller's interim), then the interim */
  private sync(): TTAVoiceTranscriptEvent[] {
    const events: TTAVoiceTranscriptEvent[] = [];
    const final = join(...this.closed);
    const interim = this.openText;
    if (final !== this.emittedFinal) {
      this.emittedFinal = final;
      this.emittedInterim = "";
      events.push({ type: "replace", text: final });
    }
    if (interim !== this.emittedInterim) {
      this.emittedInterim = interim;
      events.push({ type: "interim", text: interim });
    }
    return events;
  }

  /** the server heard speech start: whatever was open is over (its final
   * text never came) */
  onSegmentStart() {
    this.closeSegment();
    return this.sync();
  }

  onInterim(text: string) {
    this.open = {
      text: text.trim(),
      consumedWords: this.open?.consumedWords ?? 0,
    };
    return this.sync();
  }

  /** the segment's final text, which also ends it */
  onFinal(text: string) {
    this.open = {
      text: text.trim(),
      consumedWords: this.open?.consumedWords ?? 0,
    };
    this.closeSegment();
    return this.sync();
  }

  onSegmentEnd() {
    this.closeSegment();
    return this.sync();
  }

  /**
   * Drops the leading words `consumedText` stands for (the controller acted
   * on them, or discarded them) and returns what is left, which is what the
   * controller shows from then on.
   */
  consume(consumedText: string): { buffer: string; interim: string } {
    let words = countWords(consumedText);
    while (words > 0 && this.closed.length) {
      const first = countWords(this.closed[0]);
      if (words >= first) {
        this.closed.shift();
        words -= first;
      } else {
        this.closed[0] = dropWords(this.closed[0], words);
        words = 0;
      }
    }
    if (words > 0 && this.open) {
      // the rest of the segment may still arrive, and its final text repeats
      // these words: they stay consumed
      this.open.consumedWords += Math.min(words, countWords(this.openText));
    }
    this.emittedFinal = join(...this.closed);
    this.emittedInterim = this.openText;
    return { buffer: this.emittedFinal, interim: this.emittedInterim };
  }
}
