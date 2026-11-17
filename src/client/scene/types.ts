// The table view the HUD drives (build/07 sections 6.2 to 6.8, 7.9; build/08). The 3D scene in
// 06-scene-and-audio implements this interface; until then `TableView` (table2d.ts) is the DOM
// fallback, and it stays the fallback when WebGL or models fail. Every gameplay input also exists in
// the action panel, so the view is never the only input path (build/11 browser gate).

import type { InfiltratorSide, Phase, PublicPlayer } from '../../shared/protocol.js';
import type { Elimination } from '../eliminations.js';

export type RingKind = 'ally' | 'protect' | 'examine' | 'vote' | 'accuse' | 'suspect' | 'speaker';
export type BubbleKind = 'say' | 'pass' | 'blocked';
export type BadgeStyle = 'default' | 'thumbs-up' | 'thumbs-down';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface AccusationLine {
  from: number;
  to: number;
}

/**
 * The challenge controls on the characters in table mode (build/15 section 4). `offer` is your ✋ Challenge
 * button, on the typing bubble or under the message of `seat`; `grant` is a Give the floor pop-up over each
 * raised hand, for the player who holds the floor.
 */
export interface TableChallenge {
  offer: { seat: number; raised: boolean } | null;
  grant: { seats: readonly number[]; chosen: number | 'keep' | null } | null;
}

export interface SceneView {
  /** Builds characters once per deal and marks the dead. `eliminations` start live effects only. */
  setPlayers(players: readonly PublicPlayer[], yourSeat: number | null, eliminations: readonly Elimination[], side: InfiltratorSide): void;
  setPhase(phase: Phase, side: InfiltratorSide, litSeat: number | null): void;
  /** Seats that respond to a click; null for none. */
  setSelectable(seats: readonly number[] | null): void;
  clearRings(): void;
  setRing(seat: number, kind: RingKind): void;
  /** The one speech bubble at the table; replaces the previous one. `html` is already escaped. */
  showBubble(seat: number, html: string, kind: BubbleKind): void;
  clearBubbles(): void;
  setTyping(seat: number | null): void;
  /** Spotlight; `talkMs` > 0 also runs the talking animation. */
  setSpeaker(seat: number | null, talkMs?: number): void;
  showReaction(seat: number, emoji: string, style: BadgeStyle, at: number): void;
  /** Removes reactions made before `before` (server ms), or all when omitted. */
  clearReactions(before?: number): void;
  showBadge(seat: number, text: string, ms: number, style?: BadgeStyle): void;
  setHands(seats: readonly number[]): void;
  /** Final vote: red spotlight on `target`, a plain light on each voter; null puts them out (build/08 section 14). */
  setVoteLights(target: number | null, voters: Iterable<number>): void;
  setAccusationLines(lines: readonly AccusationLine[]): void;
  /** Final role tags at game over only. */
  setRoleTags(tags: ReadonlyMap<number, string>): void;
  focusSelf(ms: number): boolean;
  setAutoCamera(on: boolean): void;
  setFirstPerson(on: boolean): void;
  readonly firstPerson: boolean;
  runReels(ms: number): void;
  /** 'male' or 'female' for the hatch voice (08). The fallback alternates by seat. */
  voiceForSeat(seat: number): 'male' | 'female';
  /** On-screen box of a character, for the guide's spotlight. */
  screenRectOf(seat: number): Rect | null;
  /** Stops transient effects before a reconnect snapshot, keeping the seating in place. */
  cancelEffects(): void;
  /**
   * Table mode (build/15): true when the view draws thumbs and challenge controls on the characters. The 3D
   * scene does; the flat fallback does not, so the action panel keeps them there.
   */
  readonly supportsTableActions: boolean;
  /** Thumbs under the message on display (never under your own). */
  setBubbleReactions(on: boolean): void;
  /** The ✋ Challenge button and the Give the floor pop-ups. */
  setTableChallenge(state: TableChallenge): void;
  /** Removes every character (a reset). */
  clear(): void;
  /** Permanent teardown: releases listeners, labels, and every rendering resource. */
  dispose(): void;
}
