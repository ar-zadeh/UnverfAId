// Chooses the table view. The 3D scene is the normal view; when WebGL (or any part of the scene's own
// start-up) is unavailable the flat DOM table takes its place, so the game stays playable: every pick
// also exists in the action panel (build/11 browser gate, Q-16).

import type { ClientGestureKind } from '../../shared/protocol.js';
import { baseUrl } from '../env.js';
import type { Preferences } from '../preferences.js';
import type { Timers } from '../platform.js';
import { GameScene, type GameSceneDeps } from './scene.js';
import { TableView } from './table2d.js';
import type { SceneView } from './types.js';

export interface CreateSceneOptions {
  onPick(seat: number): void;
  /** Table mode (build/15): the buttons on the characters. The flat table has none. */
  onReact?(kind: ClientGestureKind): void;
  onChallenge?(raised: boolean): void;
  onGrant?(seat: number | null): void;
  timers: Timers;
  firstPerson: boolean;
  preferences(): Readonly<Pick<Preferences, 'crt' | 'reducedMotion'>>;
  /** The GPU context was lost for good after start-up; the App swaps in the flat table. */
  onFailure?(): void;
}

export function createFlatScene(host: HTMLElement, options: CreateSceneOptions): SceneView {
  host.replaceChildren();
  return new TableView(host, options);
}

export function createGameScene(host: HTMLElement, options: CreateSceneOptions, deps: GameSceneDeps = {}): SceneView {
  try {
    return new GameScene(
      host,
      {
        onPick: options.onPick,
        onReact: options.onReact,
        onChallenge: options.onChallenge,
        onGrant: options.onGrant,
        firstPerson: options.firstPerson,
        preferences: () => options.preferences(),
        onFailure: options.onFailure,
        baseUrl: baseUrl(),
      },
      deps,
    );
  } catch (error) {
    console.warn('The 3D table could not start; using the flat table.', error);
    return createFlatScene(host, options);
  }
}
