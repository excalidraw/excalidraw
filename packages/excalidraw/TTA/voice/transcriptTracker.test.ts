import { describe, expect, it } from "vitest";

import { readTranscriptFrame } from "./geminiTranscriber";
import { SegmentTranscriptTracker } from "./transcriptTracker";

import type { LiveServerMessage } from "./geminiTranscriber";

/** the frames `gemini-3.5-transcribe-live` sent for one spoken segment
 * (recorded 2026-11-28; `interims` as they came, each the whole segment so
 * far) */
const segment = (
  interims: string[],
  final: string | null,
): LiveServerMessage[] => [
  {
    serverContent: { speechState: "SPEECH" },
    voiceActivity: { type: "ACTIVITY_START" },
  } as LiveServerMessage,
  ...interims.map((text) => ({
    serverContent: { interimInputTranscription: { text } },
  })),
  ...(final === null
    ? []
    : [
        { serverContent: { inputTranscription: { text: final } } },
        { serverContent: { generationComplete: true } },
        {
          serverContent: { speechState: "NON_SPEECH" },
          voiceActivity: { type: "ACTIVITY_END" },
        } as LiveServerMessage,
      ]),
];

const MAKE_IT_RED = segment(
  ["Make", "Make it", "Make it red."],
  "Make it red.",
);

/** feeds frames the way the transcriber does and mirrors what the voice
 * controller would show */
const createHarness = () => {
  const tracker = new SegmentTranscriptTracker();
  const shown = { buffer: "", interim: "" };
  return {
    shown,
    feed(frames: LiveServerMessage[]) {
      for (const frame of frames) {
        for (const event of readTranscriptFrame(tracker, frame)) {
          if (event.type === "replace") {
            shown.buffer = event.text;
            shown.interim = "";
          } else if (event.type === "interim") {
            shown.interim = event.text;
          }
        }
      }
    },
    consume(text: string) {
      Object.assign(shown, tracker.consume(text));
    },
  };
};

describe("SegmentTranscriptTracker", () => {
  it("hears a command said again after it was consumed", () => {
    const h = createHarness();

    h.feed(MAKE_IT_RED);
    expect(h.shown).toEqual({ buffer: "Make it red.", interim: "" });
    h.consume("Make it red.");
    expect(h.shown).toEqual({ buffer: "", interim: "" });

    // word for word the same frames: it is still a new command
    h.feed(MAKE_IT_RED);
    expect(h.shown).toEqual({ buffer: "Make it red.", interim: "" });
    h.consume("Make it red.");

    // ...as is one that only differs in its last word
    h.feed(segment(["Make", "Make it", "Make it bigger."], "Make it bigger."));
    expect(h.shown).toEqual({ buffer: "Make it bigger.", interim: "" });
  });

  it("accumulates what is said across pauses until it is consumed", () => {
    const h = createHarness();

    h.feed(
      segment(
        ["Add a", "Add the database", "Add a database below the API."],
        "Add a database below the API.",
      ),
    );
    h.feed(segment(["And connect", "and connect them with an"], null));
    expect(h.shown).toEqual({
      buffer: "Add a database below the API.",
      interim: "and connect them with an",
    });

    h.feed([
      {
        serverContent: {
          inputTranscription: { text: "and connect them with an arrow." },
        },
      },
      { serverContent: { generationComplete: true } },
    ]);
    expect(h.shown).toEqual({
      buffer: "Add a database below the API. and connect them with an arrow.",
      interim: "",
    });
  });

  it("doesn't bring back words consumed while their segment was still open", () => {
    const h = createHarness();
    const [start, ...interims] = segment(
      ["Add a box", "Add a box called Cash."],
      null,
    );

    h.feed([start, ...interims]);
    // acted on before the final text arrived
    h.consume("Add a box called Cash.");
    expect(h.shown).toEqual({ buffer: "", interim: "" });

    // the user goes on in the same segment, and the final text revises the
    // words already consumed
    h.feed([
      {
        serverContent: {
          interimInputTranscription: {
            text: "Add a box called Cash. And put it next",
          },
        },
      },
    ]);
    expect(h.shown).toEqual({ buffer: "", interim: "And put it next" });
    h.feed([
      {
        serverContent: {
          inputTranscription: {
            text: "Add a box called cash and put it next to the database.",
          },
        },
      },
      { serverContent: { generationComplete: true } },
    ]);
    expect(h.shown).toEqual({
      buffer: "and put it next to the database.",
      interim: "",
    });
  });

  it("consumes only what was acted on, keeping what was said since", () => {
    const h = createHarness();

    h.feed(segment(["wait no"], "Wait, no."));
    h.feed(segment(["make it", "make it vertical"], null));
    // the decision was made on the first segment alone
    h.consume("Wait, no.");
    expect(h.shown).toEqual({ buffer: "", interim: "make it vertical" });
  });
});
