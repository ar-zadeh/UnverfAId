// The supplied cast and the seat-to-avatar assignment (build/08 sections 6.1 and 6.2). The
// assignment reads only the seat number and codename of the public player list, so an avatar can
// never reveal kind, team, or hidden role. Every client in a room derives the same cast.

import { codenameGender } from '../../shared/protocol.js';
export type Voice = 'male' | 'female';

export interface AvatarSpec {
  /** Stable identifier: the path below `models/realistic/`. */
  id: string;
  folder: 'male-characters' | 'female-characters';
  file: string;
  /** Authored height in metres (also stored in the GLB's scene extras). */
  height: number;
  /** Explicit voice metadata used for the plea and scream (also stored in the GLB extras). */
  voice: Voice;
}

function male(file: string, height: number): AvatarSpec {
  return { id: `male-characters/${file}`, folder: 'male-characters', file, height, voice: 'male' };
}
function female(file: string, height: number): AvatarSpec {
  return { id: `female-characters/${file}`, folder: 'female-characters', file, height, voice: 'female' };
}

/** The eight male files, then the eight female files, in the documented order. */
export const AVATARS: readonly AvatarSpec[] = [
  male('Business_Male_01.glb', 1.84),
  male('Male_Adult_03.glb', 1.76),
  male('Male_Adult_04.glb', 1.91),
  male('Male_Adult_05.glb', 1.78),
  male('Male_Adult_10.glb', 1.82),
  male('Male_Adult_12.glb', 1.88),
  male('Male_Adult_13.glb', 1.73),
  male('Male_Adult_17.glb', 1.86),
  female('Business_Female_01.glb', 1.76),
  female('Business_Female_02.glb', 1.65),
  female('Female_Adult_03.glb', 1.72),
  female('Female_Adult_04.glb', 1.79),
  female('Female_Adult_06.glb', 1.69),
  female('Female_Adult_08.glb', 1.74),
  female('Female_Adult_14.glb', 1.67),
  female('Female_Party_02.glb', 1.81),
];

/** Bumped when the GLBs are re-exported, so caches never serve an old file. */
export const AVATAR_VERSION = 2;

export const DEFAULT_AVATAR_HEIGHT = 1.85;
export const MIN_AVATAR_HEIGHT = 1.6;
export const MAX_AVATAR_HEIGHT = 1.98;

export function avatarUrl(spec: AvatarSpec, base: string): string {
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}models/realistic/${spec.folder}/${spec.file}?v=${AVATAR_VERSION}`;
}

/** Repeatable shuffle: every client in a room sees the same avatars. FNV-1a seed, xorshift32 Fisher-Yates. */
export function getCharacterModelOrder(seed: string): AvatarSpec[] {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    state = Math.imul(state ^ seed.charCodeAt(index), 16777619) >>> 0;
  }
  if (state === 0) state = 1;
  const models = [...AVATARS];
  for (let index = models.length - 1; index > 0; index -= 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const other = Math.floor(((state >>> 0) / 4294967296) * (index + 1));
    const held = models[index] as AvatarSpec;
    models[index] = models[other] as AvatarSpec;
    models[other] = held;
  }
  return models;
}

export interface SeatIdentity {
  seat: number;
  codename: string;
}

/** The seed that identifies one deal: `<seat>:<codename>` per seat, in seat order, joined with `|`. */
export function dealSeed(players: readonly SeatIdentity[]): string {
  return [...players]
    .sort((a, b) => a.seat - b.seat)
    .map((p) => `${p.seat}:${p.codename}`)
    .join('|');
}

/**
 * Seat to avatar. The shuffled cast is dealt to the players in codename order; a table has at most 16
 * seats, so no avatar repeats. Codename ties break by seat so the result stays deterministic.
 */
export function assignAvatars(players: readonly SeatIdentity[]): Map<number, AvatarSpec> {
  const order = getCharacterModelOrder(dealSeed(players));
  const byName = [...players].sort((a, b) => a.codename.localeCompare(b.codename) || a.seat - b.seat);
  const assigned = new Map<number, AvatarSpec>();
  // A name from the gendered lists gets an avatar of that gender (playtest 2026-11-18). Names outside them (the
  // practice table, games saved before the lists) are dealt the rest of the cast in order, as before.
  if (byName.some((player) => codenameGender(player.codename) !== null)) {
    const used = new Set<AvatarSpec>();
    const take = (fits: (spec: AvatarSpec) => boolean): AvatarSpec | undefined => {
      const spec = order.find((candidate) => !used.has(candidate) && fits(candidate));
      if (spec !== undefined) used.add(spec);
      return spec;
    };
    const unmatched: SeatIdentity[] = [];
    for (const player of byName) {
      const gender = codenameGender(player.codename);
      const spec = gender === null ? undefined : take((candidate) => candidate.voice === gender);
      if (spec === undefined) unmatched.push(player);
      else assigned.set(player.seat, spec);
    }
    unmatched.forEach((player, index) => {
      assigned.set(player.seat, take(() => true) ?? (order[index % order.length] as AvatarSpec));
    });
    return assigned;
  }
  byName.forEach((player, index) => {
    assigned.set(player.seat, order[index % order.length] as AvatarSpec);
  });
  return assigned;
}
