import { DEFAULT_LASER_COLOR, easeOut } from "@excalidraw/common";

import type { LaserPointerOptions } from "@excalidraw/laser-pointer";

import { AnimatedTrail } from "./animatedTrail";
import { getClientColor } from "./clients";

import type { Trail } from "./animatedTrail";
import type App from "./components/App";
import type { RemotePointerPlaybackPoint } from "./remoteCursors";
import type { SocketId } from "./types";

export class LaserTrails implements Trail {
  public localTrail: AnimatedTrail;
  private collabTrails = new Map<SocketId, AnimatedTrail>();
  private container?: SVGSVGElement;

  constructor(private app: App) {
    this.localTrail = new AnimatedTrail(app, {
      ...this.getTrailOptions(),
      fill: () => DEFAULT_LASER_COLOR,
    });
  }

  private getTrailOptions() {
    return {
      simplify: 0,
      streamline: 0.4,
      sizeMapping: (c) => {
        const DECAY_TIME = 1000;
        const DECAY_LENGTH = 50;

        const t =
          c.decayStartTime != null
            ? Math.max(
                0,
                1 - (performance.now() - c.decayStartTime) / DECAY_TIME,
              )
            : 1;

        const l =
          (DECAY_LENGTH -
            Math.min(DECAY_LENGTH, c.totalLength - c.currentIndex)) /
          DECAY_LENGTH;

        return Math.min(easeOut(l), easeOut(t));
      },
    } as Partial<LaserPointerOptions>;
  }

  startPath(x: number, y: number): void {
    this.localTrail.startPath(x, y);
  }

  addPointToPath(x: number, y: number): void {
    this.localTrail.addPointToPath(x, y);
  }

  endPath(): void {
    this.localTrail.endPath();
  }

  start(container: SVGSVGElement) {
    this.container = container;
    this.localTrail.start(container);
  }

  stop() {
    this.localTrail.stop();
    this.stopCollabTrails();
    this.container = undefined;
  }

  private stopCollabTrails(collaborators?: App["state"]["collaborators"]) {
    for (const [key, trail] of this.collabTrails) {
      const collaborator = collaborators?.get(key);

      if (!collaborator) {
        trail.stop();
        this.collabTrails.delete(key);
      }
    }
  }

  /** Drops the trails of collaborators who left. */
  syncCollaborators(collaborators: App["state"]["collaborators"]) {
    this.stopCollabTrails(collaborators);
  }

  private getOrCreateCollabTrail(socketId: SocketId, container: SVGSVGElement) {
    let trail = this.collabTrails.get(socketId);
    if (!trail) {
      trail = new AnimatedTrail(this.app, {
        ...this.getTrailOptions(),
        fill: () =>
          this.app.remoteCursors.getLaserColor(socketId) ||
          getClientColor(socketId, this.app.state.collaborators.get(socketId)),
      });
      trail.start(container);
      this.collabTrails.set(socketId, trail);
    }
    return trail;
  }

  /**
   * Traces a collaborator's laser through the recorded pointer positions,
   * in step with their cursor playback.
   */
  addCollabPoints(socketId: SocketId, points: RemotePointerPlaybackPoint[]) {
    const container = this.container;
    const collaborator = this.app.state.collaborators.get(socketId);
    // the current user's own laser is `localTrail`, and someone who isn't
    // a collaborator (yet) has no cursor either
    if (!container || !collaborator || collaborator.isCurrentUser) {
      return;
    }

    for (const { x, y, button, tool } of points) {
      const existing = this.collabTrails.get(socketId);
      const hasTrail = !!existing?.hasCurrentTrail;

      if (button === "down" && tool === "laser") {
        const trail = this.getOrCreateCollabTrail(socketId, container);
        if (!hasTrail) {
          trail.startPath(x, y);
        } else if (!trail.hasLastPoint(x, y)) {
          trail.addPointToPath(x, y);
        }
      } else if (existing && hasTrail) {
        // button released (or tool switched): finish the stroke here
        existing.addPointToPath(x, y);
        existing.endPath();
      }
    }
  }
}
