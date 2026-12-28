/**
 * How much longer each next member waits before it sends the scene to a user
 * that joined: long enough to hear that a member before it did.
 */
export const JOIN_ANSWER_STEP = 500;

/**
 * The longest a member waits. The user that joined loads the scene from
 * storage when nobody sent it within `INITIAL_SCENE_UPDATE_TIMEOUT`.
 */
export const JOIN_ANSWER_MAX_WAIT = 2500;

/**
 * How long it's remembered that a user needs no scene, and that a user who
 * was never listed joined. A user that has the scene tells the room just
 * before the room hears that it joined, and a list made before a join can
 * come a moment after the news of it.
 */
const TOLD_FOR = 60_000;

/**
 * Whose turn it is to send the scene to a user that joins a room.
 *
 * A new user takes the first scene it's sent, and every member has the same
 * one. Sent by all of them, each join is answered once per member, and a room
 * that comes back together answers as often as the square of its size. A
 * server doesn't pick a member, so the members take turns, and each works out
 * its own the same way:
 *
 * - The member that is in the room the longest sends the scene at once, and
 *   tells the room it did.
 * - Every next one waits `JOIN_ANSWER_STEP` longer, and sends it only when
 *   nobody told the room meanwhile: the members before it left, have no scene
 *   yet, or run a version that doesn't tell.
 *
 * A user that has the scene already, as one whose connection came back, tells
 * the room itself, and nobody sends it.
 *
 * The members don't have to agree: where two take the same turn, the new
 * user is sent the scene twice, and takes the first.
 */
export class JoinAnswers {
  /** the members the server last listed, once it did since this one joined */
  private members: readonly string[] | null = null;
  /** who joined after this member, when, and whether the server listed them since */
  private joinedLater = new Map<string, { at: number; wasListed: boolean }>();
  /** the timers of this member's turn, by the user that waits for the scene */
  private turns = new Map<string, number>();
  /** when the room was told that a user has the scene, or is sent it */
  private told = new Map<string, number>();

  /** The server listed the members of the room. */
  listed(members: readonly string[]) {
    this.members = members;
    const now = Date.now();
    for (const [member, joined] of this.joinedLater) {
      if (members.includes(member)) {
        joined.wasListed = true;
      } else if (joined.wasListed || now - joined.at > TOLD_FOR) {
        // It left. A list made before it joined can come after the news that
        // it did: one that was never listed is kept for a while.
        this.joinedLater.delete(member);
      }
    }
  }

  /**
   * A user joined. Calls `send` when it's the turn of this member, `self`,
   * to send it the scene: at once, or later when nobody told the room that
   * they did.
   */
  joined(joiner: string, self: string, send: () => void) {
    if (!this.joinedLater.has(joiner)) {
      this.joinedLater.set(joiner, { at: Date.now(), wasListed: false });
    }
    if (this.wasTold(joiner) || this.turns.has(joiner)) {
      return;
    }

    // The members that were in the room before this one: the user that
    // joined now is among those that joined later. Before the server listed
    // the room, this member doesn't know who was there before it: it's the
    // last.
    const before = this.members
      ? this.members.filter(
          (member) => member !== self && !this.joinedLater.has(member),
        ).length
      : Infinity;

    const answer = () => {
      this.turns.delete(joiner);
      this.told.set(joiner, Date.now());
      send();
    };
    if (!before) {
      answer();
      return;
    }
    this.turns.set(
      joiner,
      window.setTimeout(
        answer,
        Math.min(before * JOIN_ANSWER_STEP, JOIN_ANSWER_MAX_WAIT),
      ),
    );
  }

  /**
   * The room was told that `joiner` is sent the scene by a member, or has it
   * already. That can be before this member hears that it joined.
   */
  answered(joiner: string) {
    window.clearTimeout(this.turns.get(joiner));
    this.turns.delete(joiner);
    this.told.set(joiner, Date.now());
  }

  /** This member joins a room: it's the newest one in it. */
  reset() {
    for (const timer of this.turns.values()) {
      window.clearTimeout(timer);
    }
    this.turns.clear();
    this.told.clear();
    this.joinedLater.clear();
    this.members = null;
  }

  private wasTold(joiner: string) {
    const now = Date.now();
    for (const [user, at] of this.told) {
      if (now - at > TOLD_FOR) {
        this.told.delete(user);
      }
    }
    return this.told.has(joiner);
  }
}
