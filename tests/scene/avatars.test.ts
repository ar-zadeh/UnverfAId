// 06-scene-and-audio: the cast, the deal, and the supplied GLB files themselves.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AVATARS, assignAvatars, avatarUrl, dealSeed, getCharacterModelOrder } from '../../src/client/scene/avatars.js';
import { assignSeats } from '../../src/server/logic.js';
import { DEFAULT_CONFIG, codenameGender } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODELS = path.join(ROOT, 'build', 'assets', 'runtime', 'public', 'models', 'realistic');

function table(count: number, seed: number): { seat: number; codename: string }[] {
  const names = ['Ash', 'Birch', 'Cedar', 'Dune', 'Ember', 'Flint', 'Gale', 'Hazel', 'Iris', 'Juniper', 'Kestrel', 'Lark', 'Moss', 'Nova', 'Onyx', 'Pearl'];
  const random = mulberry32(seed);
  const shuffled = [...names].sort(() => random() - 0.5);
  return Array.from({ length: count }, (_, seat) => ({ seat, codename: shuffled[seat] as string }));
}

/** Reads the JSON chunk of a binary glTF. */
function readGlb(file: string): { json: Record<string, unknown>; binaryLength: number } {
  const bytes = readFileSync(file);
  expect(bytes.readUInt32LE(0)).toBe(0x46546c67);
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as Record<string, unknown>;
  return { json, binaryLength: bytes.length - 20 - jsonLength };
}

describe('avatar assignment', () => {
  it('lists sixteen distinct avatars: eight male then eight female, with explicit voices', () => {
    expect(AVATARS).toHaveLength(16);
    expect(new Set(AVATARS.map((a) => a.id)).size).toBe(16);
    expect(AVATARS.slice(0, 8).every((a) => a.voice === 'male' && a.folder === 'male-characters')).toBe(true);
    expect(AVATARS.slice(8).every((a) => a.voice === 'female' && a.folder === 'female-characters')).toBe(true);
    expect(avatarUrl(AVATARS[0]!, '/')).toBe('/models/realistic/male-characters/Business_Male_01.glb?v=2');
    expect(avatarUrl(AVATARS[15]!, '/base')).toBe('/base/models/realistic/female-characters/Female_Party_02.glb?v=2');
  });

  it('is repeatable and gives every seat a different avatar at every table size from 4 to 16', () => {
    for (let count = 4; count <= 16; count += 1) {
      const players = table(count, 100 + count);
      const first = assignAvatars(players);
      const second = assignAvatars([...players].reverse());
      expect([...first.entries()].sort()).toEqual([...second.entries()].sort());
      expect(new Set([...first.values()].map((a) => a.id)).size).toBe(count);
    }
  });

  it('depends only on seat and codename, so a hidden role can never change a look', () => {
    const players = table(9, 7);
    const plain = assignAvatars(players);
    const withRoles = assignAvatars(players.map((p, i) => ({ ...p, role: i % 2 === 0 ? 'infiltrator' : 'hunter', alive: false, look: { color: '#123456', skin: '#654321' } })));
    expect([...withRoles.entries()]).toEqual([...plain.entries()]);
    // A different deal reshuffles the cast (contrast), so the check above would notice a dependency.
    const other = assignAvatars(table(9, 8));
    expect([...other.values()].map((a) => a.id)).not.toEqual([...plain.values()].map((a) => a.id));
  });

  it('gives a name from the gendered lists an avatar of that gender, at every table size (playtest 2026-11-18)', () => {
    for (let count = 4; count <= 16; count += 1) {
      const seats = assignSeats(
        Array.from({ length: count - 1 }, (_, i) => `h${i}`),
        { ...DEFAULT_CONFIG, infiltratorSide: 'ai', humanCount: count - 1, aiCount: 1, aiModels: [] },
        mulberry32(300 + count),
      );
      const avatars = assignAvatars(seats);
      expect(new Set([...avatars.values()].map((a) => a.id)).size).toBe(count);
      for (const seat of seats) expect(avatars.get(seat.seat)?.voice).toBe(codenameGender(seat.codename));
    }
  });

  it('a name outside the lists still gets a distinct avatar, beside matched names', () => {
    const players = [
      { seat: 0, codename: 'Adam' },
      { seat: 1, codename: 'Alice' },
      { seat: 2, codename: 'Birch' },
    ];
    const avatars = assignAvatars(players);
    expect(avatars.get(0)?.voice).toBe('male');
    expect(avatars.get(1)?.voice).toBe('female');
    expect(new Set([...avatars.values()].map((a) => a.id)).size).toBe(3);
  });

  it('shuffles with a documented seed over the sorted seat list', () => {
    expect(dealSeed([{ seat: 1, codename: 'B' }, { seat: 0, codename: 'A' }])).toBe('0:A|1:B');
    const order = getCharacterModelOrder('0:A|1:B');
    expect(order.map((a) => a.id).sort()).toEqual(AVATARS.map((a) => a.id).sort());
    expect(getCharacterModelOrder('0:A|1:B').map((a) => a.id)).toEqual(order.map((a) => a.id));
  });
});

describe('the supplied avatar files', () => {
  const REQUIRED_NODES = ['Head', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'jaw'];

  it.each(AVATARS.map((a) => [a.id, a] as const))('%s matches its manifest entry and the rig contract', (_id, spec) => {
    const { json } = readGlb(path.join(MODELS, spec.folder, spec.file));
    const scenes = json.scenes as { extras?: { characterHeight?: number; voice?: string } }[];
    const extras = scenes[0]?.extras;
    expect(extras?.characterHeight).toBeCloseTo(spec.height, 2);
    expect(extras?.voice).toBe(spec.voice);
    const names = (json.nodes as { name?: string }[]).map((n) => n.name ?? '');
    for (const required of REQUIRED_NODES) expect(names, required).toContain(required);
    expect(names.some((n) => /eyes/i.test(n))).toBe(true);
    // Self-contained: textures embedded, no unrelated animation tracks.
    expect(json.animations).toBeUndefined();
    expect((json.images as { uri?: string }[] | undefined)?.every((image) => image.uri === undefined)).toBe(true);
    expect(((json.skins as unknown[]) ?? []).length).toBeGreaterThan(0);
  });
});
