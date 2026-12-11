/**
 * What the animation of collaborators' changes is tuned by, for all that is
 * animated: their cursors, and the elements they move, resize, rotate or
 * reshape.
 *
 * A collaborator's updates come in steps, `COLLAB_UPDATE_INTERVAL` apart when
 * all is well. What they change is shown a little in the past, on its way
 * from one step to the next: behind by how far apart the steps come, and by
 * `REMOTE_ANIMATION_MARGIN` more.
 *
 * All durations are in ms.
 */

/**
 * What is animated stays this much longer behind than the updates it follows
 * are apart, so that an update that comes late finds it still on its way.
 * With less, a late one shows as a hitch more often. More is more delay.
 *
 * The same for a cursor and for elements, so that a cursor stays on what it
 * changes.
 */
export const REMOTE_ANIMATION_MARGIN = 12;

/**
 * How much each update counts toward the pace a collaborator's updates are
 * taken to come at. Single intervals vary by a frame either way.
 */
export const REMOTE_PACE_SMOOTHING = 0.25;

/**
 * Updates further apart than this tell nothing of that pace: what is changed
 * paused in between. Also how long what is known of an element's pace is
 * kept after its last update, and with the margin, the longest a glide takes:
 * a collaborator on a slower pace is shown in steps.
 */
export const MAX_PACED_UPDATE_GAP = 100;

/**
 * Scene updates that arrive closer together than this came together, after a
 * stall on the way: they tell nothing of the pace either.
 */
export const MIN_PACED_UPDATE_GAP = 8;

/** The shortest an element takes to glide to how a step has it. */
export const MIN_GLIDE_DURATION = 24;

/**
 * How long an element, and the held cursor that changes it, take to glide to
 * how a step has them, when the steps come `interval` apart.
 */
export const glideDuration = (interval: number) =>
  Math.max(interval + REMOTE_ANIMATION_MARGIN, MIN_GLIDE_DURATION);

/**
 * More elements than this changed by one update are shown as they are: a
 * glide draws them on every frame, which costs more the more there are.
 */
export const MAX_GLIDING_ELEMENTS = 128;

/**
 * As `MAX_GLIDING_ELEMENTS`, for elements that change in more than where
 * they are (resized, rotated, a line with points moved). These cost more: one
 * that only moves is drawn from what is cached for it, these are drawn anew
 * in every frame.
 */
export const MAX_RESHAPING_ELEMENTS = 32;

/**
 * An element of more numbers to it than this (a freehand line of some 500
 * points) is shown as it is when it changes in shape.
 */
export const MAX_RESHAPING_VALUES = 1024;

/**
 * How far from an element that starts gliding, in px on screen, a
 * collaborator's held pointer counts as the one that changes it. For an
 * element that is being drawn: it isn't selected until it is done.
 */
export const HELD_CURSOR_REACH = 48;
