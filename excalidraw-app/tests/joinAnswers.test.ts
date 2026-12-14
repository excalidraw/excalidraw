import { vi } from "vitest";

import {
  JOIN_ANSWER_MAX_WAIT,
  JOIN_ANSWER_STEP,
  JoinAnswers,
} from "../collab/joinAnswers";

describe("whose turn it is to send the scene to a user that joined", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** a member with the id `self`, and what it sent */
  const member = (self: string) => {
    const answers = new JoinAnswers();
    const sent: string[] = [];
    return {
      answers,
      sent,
      listed: (...members: string[]) => answers.listed(members),
      joined: (joiner: string) =>
        answers.joined(joiner, self, () => sent.push(joiner)),
    };
  };

  it("is at once for the member that is alone", () => {
    const me = member("me");
    me.listed("me");

    me.joined("joiner");

    expect(me.sent).toEqual(["joiner"]);
  });

  it("is at once for the member that is in the room the longest", () => {
    const me = member("me");
    me.listed("me");
    me.joined("second");
    me.listed("me", "second");
    me.joined("third");
    me.listed("me", "second", "third");
    me.sent.length = 0;

    me.joined("joiner");

    expect(me.sent).toEqual(["joiner"]);
  });

  it("comes a step later for each member that was there before", () => {
    const me = member("me");
    me.listed("first", "second", "me");

    me.joined("joiner");
    vi.advanceTimersByTime(2 * JOIN_ANSWER_STEP - 1);
    expect(me.sent).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(me.sent).toEqual(["joiner"]);
  });

  it("is passed when someone tells the room they sent it", () => {
    const me = member("me");
    me.listed("first", "me");

    me.joined("joiner");
    vi.advanceTimersByTime(JOIN_ANSWER_STEP - 1);
    me.answers.answered("joiner");
    vi.advanceTimersByTime(10 * JOIN_ANSWER_MAX_WAIT);

    expect(me.sent).toEqual([]);
  });

  it("is passed for a user that told the room it has the scene, before it joined", () => {
    const me = member("me");
    me.listed("me");

    me.answers.answered("back again");
    me.joined("back again");
    vi.advanceTimersByTime(10 * JOIN_ANSWER_MAX_WAIT);

    expect(me.sent).toEqual([]);
  });

  it("doesn't wait for the ones that joined after this member", () => {
    const me = member("me");
    me.listed("first", "me");
    me.joined("later");
    vi.advanceTimersByTime(JOIN_ANSWER_STEP);
    me.listed("first", "me", "later");
    // the only one that was there before
    me.listed("me", "later");
    me.sent.length = 0;

    me.joined("joiner");

    expect(me.sent).toEqual(["joiner"]);
  });

  it("doesn't wait for the user that joined, when the server lists it first", () => {
    const me = member("me");
    me.listed("me", "joiner");

    me.joined("joiner");

    expect(me.sent).toEqual(["joiner"]);
  });

  it("doesn't wait for a member that left", () => {
    const me = member("me");
    me.listed("first", "second", "me");
    me.listed("second", "me");

    me.joined("joiner");
    vi.advanceTimersByTime(JOIN_ANSWER_STEP);

    expect(me.sent).toEqual(["joiner"]);
  });

  it("still knows who joined later when a list made before that comes after", () => {
    const me = member("me");
    me.listed("me");
    me.joined("later");
    me.sent.length = 0;
    // made before it joined, and delivered after
    me.listed("me");
    me.listed("me", "later");

    me.joined("joiner");

    // still known to have joined later
    expect(me.sent).toEqual(["joiner"]);
  });

  it("forgets a member that joined later once it left", () => {
    const me = member("me");
    me.listed("me");
    me.joined("later");
    me.listed("me", "later");
    me.listed("me");
    me.sent.length = 0;

    // someone else with that id would be one that was there before
    me.listed("later", "me");
    me.joined("joiner");

    expect(me.sent).toEqual([]);
    vi.advanceTimersByTime(JOIN_ANSWER_STEP);
    expect(me.sent).toEqual(["joiner"]);
  });

  it("forgets after a minute a member that joined later and was never listed", () => {
    const me = member("me");
    me.listed("me");
    me.joined("gone at once");
    // not yet: a list made before it joined can come after
    me.listed("me");
    vi.advanceTimersByTime(61_000);
    me.listed("me");
    me.sent.length = 0;

    // someone else with that id would be one that was there before
    me.listed("gone at once", "me");
    me.joined("joiner");

    expect(me.sent).toEqual([]);
    vi.advanceTimersByTime(JOIN_ANSWER_STEP);
    expect(me.sent).toEqual(["joiner"]);
  });

  it("is the last before the server listed the room", () => {
    const me = member("me");

    me.joined("joiner");
    vi.advanceTimersByTime(JOIN_ANSWER_MAX_WAIT - 1);
    expect(me.sent).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(me.sent).toEqual(["joiner"]);
  });

  it("doesn't count who joined before the server listed the room", () => {
    const me = member("me");
    me.joined("later");
    vi.advanceTimersByTime(JOIN_ANSWER_MAX_WAIT);
    me.listed("first", "me", "later");
    me.sent.length = 0;

    me.joined("joiner");
    vi.advanceTimersByTime(JOIN_ANSWER_STEP);

    // behind "first" only
    expect(me.sent).toEqual(["joiner"]);
  });

  it("comes after the longest wait at the latest", () => {
    const me = member("me");
    me.listed(
      ...Array.from({ length: 40 }, (_, index) => `member ${index}`),
      "me",
    );

    me.joined("joiner");
    vi.advanceTimersByTime(JOIN_ANSWER_MAX_WAIT - 1);
    expect(me.sent).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(me.sent).toEqual(["joiner"]);
  });

  it("comes once for a join that is told twice", () => {
    const me = member("me");
    me.listed("first", "me");

    me.joined("joiner");
    me.joined("joiner");
    vi.advanceTimersByTime(JOIN_ANSWER_STEP);
    me.joined("joiner");
    vi.advanceTimersByTime(JOIN_ANSWER_MAX_WAIT);

    expect(me.sent).toEqual(["joiner"]);
  });

  it("comes for each user that joined", () => {
    const me = member("me");
    me.listed("first", "me");

    me.joined("one");
    me.joined("two");
    me.answers.answered("one");
    vi.advanceTimersByTime(JOIN_ANSWER_STEP);

    expect(me.sent).toEqual(["two"]);
  });

  it("no longer comes once this member joins a room itself", () => {
    const me = member("me");
    me.listed("first", "me");
    me.joined("joiner");

    me.answers.reset();
    vi.advanceTimersByTime(JOIN_ANSWER_MAX_WAIT);
    expect(me.sent).toEqual([]);
  });

  it("is last again once this member joins a room itself, until the server lists that room", () => {
    const me = member("me");
    me.listed("me");

    me.answers.reset();
    me.joined("joiner");

    vi.advanceTimersByTime(JOIN_ANSWER_MAX_WAIT - 1);
    expect(me.sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(me.sent).toEqual(["joiner"]);
  });

  it("comes after the members that joined later, once this member joins the room again", () => {
    const me = member("me");
    me.listed("me");
    me.joined("second");
    me.listed("me", "second");
    me.sent.length = 0;

    me.answers.reset();
    me.listed("second", "me");
    me.joined("joiner");

    expect(me.sent).toEqual([]);
    vi.advanceTimersByTime(JOIN_ANSWER_STEP);
    expect(me.sent).toEqual(["joiner"]);
  });

  it("forgets what the room it left was told", () => {
    const me = member("me");
    me.listed("me");
    me.answers.answered("joiner");

    me.answers.reset();
    me.listed("me");
    me.joined("joiner");

    expect(me.sent).toEqual(["joiner"]);
  });

  it("forgets after a minute that a user needed no scene", () => {
    const me = member("me");
    me.listed("me");
    me.answers.answered("joiner");

    vi.advanceTimersByTime(59_000);
    me.joined("joiner");
    expect(me.sent).toEqual([]);

    vi.advanceTimersByTime(61_000);
    me.joined("joiner");
    expect(me.sent).toEqual(["joiner"]);
  });
});
