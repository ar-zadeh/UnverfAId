import { describe, expect, it } from 'vitest';
import { assignSeats, type SeatAssignment } from '../../src/server/logic.js';
import {
  CODENAMES,
  DEFAULT_CONFIG,
  MARKER_COLORS,
  codenameGender,
  SKIN_TONES,
  validateTable,
  type GameConfig,
  type Role,
} from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';

// Expected values are literals written from 02-rules-engine requirements ENG-SET-01 to ENG-SET-05 and
// ENG-MOD-01, from build/03-game-rules.md section 2.2, and from the task brief. They are typed here,
// not computed by the module under test. Rejection messages are literals from protocol.ts
// (validateTable); each test also checks them against validateTable for the same input.

/** A config from the defaults, with the given settings replaced. Never shares the aiModels array. */
function table(overrides: Partial<GameConfig>): GameConfig {
  return { ...DEFAULT_CONFIG, aiModels: [], ...overrides };
}

/** Human ids h1 to hN. */
function ids(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `h${i + 1}`);
}

/** Counts of each role in a seating. */
function roleCounts(seats: readonly SeatAssignment[]): Record<Role, number> {
  const counts: Record<Role, number> = { infiltrator: 0, hunter: 0, guardian: 0, examiner: 0 };
  for (const seat of seats) {
    counts[seat.role] += 1;
  }
  return counts;
}

/** The error thrown by `fn`, or undefined when it does not throw. */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

/**
 * Asserts that the table is rejected with `message`, that `validateTable` gives the same message for
 * the same input, and that the error is a RangeError carrying that message.
 */
function expectRejected(humanIds: readonly string[], config: GameConfig, message: string): void {
  expect(
    validateTable(humanIds.length, config.aiCount, config.infiltratorSide, config.startWithDay),
  ).toBe(message);
  const error = thrownBy(() => assignSeats(humanIds, config, mulberry32(1)));
  expect(error).toBeInstanceOf(RangeError);
  expect((error as RangeError).message).toBe(message);
}

describe('ENG-SET-02: Guardian and Examiner thresholds in mode ai', () => {
  it('ENG-SET-02: 3 Hunters with the Guardian on deal one Guardian and two plain Hunters', () => {
    const seats = assignSeats(
      ids(3),
      table({ infiltratorSide: 'ai', enableGuardian: true, enableExaminer: false, aiCount: 1 }),
      mulberry32(11),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 1, hunter: 2, guardian: 1, examiner: 0 });
  });

  it('ENG-SET-02: 3 Hunters with the Guardian off deal no Guardian (contrast to the test above)', () => {
    const seats = assignSeats(
      ids(3),
      table({ infiltratorSide: 'ai', enableGuardian: false, enableExaminer: false, aiCount: 1 }),
      mulberry32(11),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 1, hunter: 3, guardian: 0, examiner: 0 });
  });

  it('ENG-SET-02: a 2-Hunter table is refused, so no Guardian can be dealt at 2 Hunters', () => {
    // Two Hunters must outnumber the Infiltrators, and at least 4 players must sit. Two humans
    // and one AI is 3 players, which validateTable refuses.
    expectRejected(
      ids(2),
      table({ infiltratorSide: 'ai', enableGuardian: true, aiCount: 1 }),
      'Need at least 4 players (humans + AI).',
    );
  });

  it('ENG-SET-02: 2 Hunters against 2 Infiltrators is refused, not dealt a Guardian (contrast: 3 Hunters are dealt one)', () => {
    expectRejected(
      ids(2),
      table({ infiltratorSide: 'ai', enableGuardian: true, aiCount: 2 }),
      'Humans must outnumber the AI, or the machines win before anyone types a word.',
    );
  });

  it('ENG-SET-02: 3 Hunters with the Examiner on deal no Examiner', () => {
    const seats = assignSeats(
      ids(3),
      table({ infiltratorSide: 'ai', enableGuardian: true, enableExaminer: true, aiCount: 1 }),
      mulberry32(12),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 1, hunter: 2, guardian: 1, examiner: 0 });
  });

  it('ENG-SET-02: 4 Hunters with the Examiner on deal one Examiner, one Guardian and two plain Hunters', () => {
    const seats = assignSeats(
      ids(4),
      table({ infiltratorSide: 'ai', enableGuardian: true, enableExaminer: true, aiCount: 1 }),
      mulberry32(12),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 1, hunter: 2, guardian: 1, examiner: 1 });
  });

  it('ENG-SET-02: 4 Hunters with the Examiner off deal no Examiner (contrast to the test above)', () => {
    const seats = assignSeats(
      ids(4),
      table({ infiltratorSide: 'ai', enableGuardian: true, enableExaminer: false, aiCount: 1 }),
      mulberry32(12),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 1, hunter: 3, guardian: 1, examiner: 0 });
  });

  it('ENG-SET-02: with both toggles off, every Hunter is a plain hunter at 8 Hunters', () => {
    const seats = assignSeats(
      ids(8),
      table({ infiltratorSide: 'ai', enableGuardian: false, enableExaminer: false, aiCount: 5 }),
      mulberry32(13),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 5, hunter: 8, guardian: 0, examiner: 0 });
  });

  it('ENG-SET-02: both toggles on at 8 Hunters deal one Guardian and one Examiner', () => {
    const seats = assignSeats(
      ids(8),
      table({ infiltratorSide: 'ai', enableGuardian: true, enableExaminer: true, aiCount: 5 }),
      mulberry32(13),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 5, hunter: 6, guardian: 1, examiner: 1 });
  });
});

describe('ENG-SET-02 and ENG-SET-03: mode humans, where the AI are the Hunters', () => {
  it('ENG-SET-02: 3 AI Hunters with the Guardian on deal one Guardian; the single human is the Infiltrator', () => {
    const seats = assignSeats(
      ids(1),
      table({ infiltratorSide: 'humans', aiCount: 3, enableGuardian: true, enableExaminer: true }),
      mulberry32(21),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 1, hunter: 2, guardian: 1, examiner: 0 });
  });

  it('ENG-SET-02: 3 AI Hunters with the Guardian off deal no Guardian (contrast to the test above)', () => {
    const seats = assignSeats(
      ids(1),
      table({ infiltratorSide: 'humans', aiCount: 3, enableGuardian: false, enableExaminer: true }),
      mulberry32(21),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 1, hunter: 3, guardian: 0, examiner: 0 });
  });

  it('ENG-SET-02: 5 AI Hunters with both toggles on deal one Guardian, one Examiner, three plain Hunters', () => {
    const seats = assignSeats(
      ids(2),
      table({ infiltratorSide: 'humans', aiCount: 5, enableGuardian: true, enableExaminer: true }),
      mulberry32(22),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 2, hunter: 3, guardian: 1, examiner: 1 });
  });

  it('ENG-SET-02: 5 AI Hunters with the Examiner off deal no Examiner (contrast to the test above)', () => {
    const seats = assignSeats(
      ids(2),
      table({ infiltratorSide: 'humans', aiCount: 5, enableGuardian: true, enableExaminer: false }),
      mulberry32(22),
    );
    expect(roleCounts(seats)).toEqual({ infiltrator: 2, hunter: 4, guardian: 1, examiner: 0 });
  });

  it('ENG-SET-03: in mode humans every human seat is an Infiltrator and every AI seat is Hunter-side', () => {
    const seats = assignSeats(
      ids(3),
      table({ infiltratorSide: 'humans', aiCount: 4, enableGuardian: true, enableExaminer: true }),
      mulberry32(23),
    );
    const humanSeats = seats.filter((seat) => !seat.isAI);
    const aiSeats = seats.filter((seat) => seat.isAI);
    expect(humanSeats).toHaveLength(3);
    expect(aiSeats).toHaveLength(4);
    expect(humanSeats.every((seat) => seat.role === 'infiltrator')).toBe(true);
    expect(aiSeats.every((seat) => seat.role !== 'infiltrator')).toBe(true);
  });
});

describe('ENG-SET-03: mode ai, where the humans are the Hunters', () => {
  it('ENG-SET-03: every AI seat is an Infiltrator and no human seat is', () => {
    const seats = assignSeats(
      ids(8),
      table({ infiltratorSide: 'ai', aiCount: 5, enableGuardian: true, enableExaminer: true }),
      mulberry32(31),
    );
    const humanSeats = seats.filter((seat) => !seat.isAI);
    const aiSeats = seats.filter((seat) => seat.isAI);
    expect(humanSeats).toHaveLength(8);
    expect(aiSeats).toHaveLength(5);
    expect(aiSeats.every((seat) => seat.role === 'infiltrator')).toBe(true);
    expect(humanSeats.every((seat) => seat.role !== 'infiltrator')).toBe(true);
    expect(aiSeats.every((seat) => seat.humanId === null)).toBe(true);
  });

  it('ENG-SET-03: the contrast to the test above: in mode humans the AI seats are not Infiltrators', () => {
    const seats = assignSeats(
      ids(1),
      table({ infiltratorSide: 'humans', aiCount: 3, enableGuardian: true, enableExaminer: true }),
      mulberry32(31),
    );
    expect(seats.filter((seat) => seat.isAI).every((seat) => seat.role !== 'infiltrator')).toBe(
      true,
    );
    expect(seats.filter((seat) => !seat.isAI).every((seat) => seat.role === 'infiltrator')).toBe(
      true,
    );
  });
});

describe('ENG-SET-01: invalid tables are refused with the validateTable message', () => {
  it('ENG-SET-01: zero AI is refused with the validateTable message', () => {
    expectRejected(ids(3), table({ infiltratorSide: 'ai', aiCount: 0 }), 'Add at least one AI player.');
  });

  it('ENG-SET-01: zero humans is refused with the validateTable message (contrast: one human is accepted)', () => {
    expectRejected(
      [],
      table({ infiltratorSide: 'ai', aiCount: 2 }),
      'At least one human has to be at the table.',
    );
    expect(() => assignSeats(ids(1), table({ infiltratorSide: 'humans', aiCount: 3 }), mulberry32(1))).not.toThrow();
  });

  it('ENG-SET-01: 17 players are refused with the validateTable message (contrast: 16 are accepted)', () => {
    expectRejected(
      ids(10),
      table({ infiltratorSide: 'ai', aiCount: 7 }),
      'At most 16 players fit at the table.',
    );
    const seats = assignSeats(ids(10), table({ infiltratorSide: 'ai', aiCount: 6 }), mulberry32(1));
    expect(seats).toHaveLength(16);
  });

  it('ENG-SET-01: a tie in mode ai is refused with the outnumber message (contrast: one more human is accepted)', () => {
    expectRejected(
      ids(3),
      table({ infiltratorSide: 'ai', aiCount: 3 }),
      'Humans must outnumber the AI, or the machines win before anyone types a word.',
    );
    expect(
      assignSeats(ids(4), table({ infiltratorSide: 'ai', aiCount: 3 }), mulberry32(1)),
    ).toHaveLength(7);
  });

  it('ENG-SET-01: a tie in mode humans is refused with the outnumber message (contrast: one more AI is accepted)', () => {
    expectRejected(
      ids(3),
      table({ infiltratorSide: 'humans', aiCount: 3 }),
      'The AI must outnumber the humans, or the humans win before anyone types a word.',
    );
    expect(
      assignSeats(ids(3), table({ infiltratorSide: 'humans', aiCount: 4 }), mulberry32(1)),
    ).toHaveLength(7);
  });

  it('ENG-SET-01: the opening blackout that could decide the game is refused when the game starts in the dark (contrast: starting with a day is accepted)', () => {
    expectRejected(
      ids(3),
      table({ infiltratorSide: 'ai', aiCount: 2, startWithDay: false }),
      'Start with a day or add a human: the opening blackout could hand the machines the win before anyone speaks.',
    );
    const seats = assignSeats(
      ids(3),
      table({ infiltratorSide: 'ai', aiCount: 2, startWithDay: true }),
      mulberry32(1),
    );
    expect(seats).toHaveLength(5);
  });

  it('ENG-SET-01: the opening blackout refusal in mode humans carries the humans message', () => {
    expectRejected(
      ids(2),
      table({ infiltratorSide: 'humans', aiCount: 3, startWithDay: false }),
      'Start with a day or add an AI: the opening blackout could hand the humans the win before anyone speaks.',
    );
  });

  it('ENG-SET-01: fewer than 4 players is refused with the validateTable message (contrast: 4 players are accepted)', () => {
    expectRejected(
      ids(2),
      table({ infiltratorSide: 'ai', aiCount: 1 }),
      'Need at least 4 players (humans + AI).',
    );
    expect(
      assignSeats(ids(3), table({ infiltratorSide: 'ai', aiCount: 1 }), mulberry32(1)),
    ).toHaveLength(4);
  });

  it('ENG-SET-01: a repeated human id is refused as a RangeError (contrast: distinct ids are accepted)', () => {
    const error = thrownBy(() =>
      assignSeats(['h1', 'h1', 'h2'], table({ infiltratorSide: 'ai', aiCount: 1 }), mulberry32(1)),
    );
    expect(error).toBeInstanceOf(RangeError);
    expect((error as RangeError).message).toBe('Each human id must appear once.');
    expect(
      assignSeats(['h1', 'h2', 'h3'], table({ infiltratorSide: 'ai', aiCount: 1 }), mulberry32(1)),
    ).toHaveLength(4);
  });
});

describe('ENG-SET-04: one entry per player with unique seats', () => {
  const cases: { label: string; humans: number; config: GameConfig }[] = [
    {
      label: 'mode ai with 4 players',
      humans: 3,
      config: table({ infiltratorSide: 'ai', aiCount: 1 }),
    },
    {
      label: 'mode ai with 14 players and both toggles',
      humans: 8,
      config: table({ infiltratorSide: 'ai', aiCount: 6, enableGuardian: true, enableExaminer: true }),
    },
    {
      label: 'mode humans with 5 players',
      humans: 2,
      config: table({ infiltratorSide: 'humans', aiCount: 3 }),
    },
    {
      label: 'mode humans with 16 players',
      humans: 7,
      config: table({ infiltratorSide: 'humans', aiCount: 9 }),
    },
  ];

  for (const { label, humans, config } of cases) {
    it(`ENG-SET-04: ${label} gives seats 0 to N-1 and each human id exactly once`, () => {
      const humanIds = ids(humans);
      const seats = assignSeats(humanIds, config, mulberry32(41));
      const total = humans + config.aiCount;
      expect(seats.map((seat) => seat.seat)).toEqual(Array.from({ length: total }, (_, i) => i));
      const seatedHumans = seats.map((seat) => seat.humanId).filter((id): id is string => id !== null);
      expect([...seatedHumans].sort()).toEqual([...humanIds].sort());
      expect(seats.filter((seat) => seat.isAI)).toHaveLength(config.aiCount);
    });
  }

  it('ENG-SET-04: an AI seat has humanId null and isAI true; a human seat has its id and isAI false (contrast)', () => {
    const seats = assignSeats(ids(3), table({ infiltratorSide: 'ai', aiCount: 1 }), mulberry32(42));
    for (const seat of seats) {
      if (seat.isAI) {
        expect(seat.humanId).toBeNull();
      } else {
        expect(seat.humanId).not.toBeNull();
      }
    }
    expect(seats.filter((seat) => seat.isAI)).toHaveLength(1);
  });

  it('ENG-SET-04: totals of humans, AI, Infiltrators and special roles are the same literals for seeds 1 to 25', () => {
    const config = table({ infiltratorSide: 'ai', aiCount: 5, enableGuardian: true, enableExaminer: true });
    for (let seed = 1; seed <= 25; seed += 1) {
      const seats = assignSeats(ids(8), config, mulberry32(seed));
      expect(seats.filter((seat) => !seat.isAI)).toHaveLength(8);
      expect(seats.filter((seat) => seat.isAI)).toHaveLength(5);
      expect(roleCounts(seats)).toEqual({ infiltrator: 5, hunter: 6, guardian: 1, examiner: 1 });
    }
  });

  it('ENG-SET-04: the totals hold in mode humans for seeds 1 to 25 (contrast: the same table is not mode ai)', () => {
    const config = table({ infiltratorSide: 'humans', aiCount: 5, enableGuardian: true, enableExaminer: true });
    for (let seed = 1; seed <= 25; seed += 1) {
      const seats = assignSeats(ids(2), config, mulberry32(seed));
      expect(seats.filter((seat) => !seat.isAI)).toHaveLength(2);
      expect(seats.filter((seat) => seat.isAI)).toHaveLength(5);
      expect(roleCounts(seats)).toEqual({ infiltrator: 2, hunter: 3, guardian: 1, examiner: 1 });
    }
  });
});

describe('ENG-SET-05: codenames, colours and skin tones', () => {
  const config = table({ infiltratorSide: 'ai', aiCount: 6, enableGuardian: true, enableExaminer: true });

  it('ENG-SET-05: codenames are unique and come from CODENAMES', () => {
    const seats = assignSeats(ids(8), config, mulberry32(51));
    const names = seats.map((seat) => seat.codename);
    expect(new Set(names).size).toBe(14);
    for (const name of names) {
      expect(CODENAMES).toContain(name);
    }
  });

  it('ENG-SET-05: names follow gender, eight of each at most, and vary from game to game (playtest 2026-11-18)', () => {
    const full = table({ infiltratorSide: 'ai', humanCount: 15, aiCount: 1 });
    const seen = new Set<string>();
    for (let seed = 1; seed <= 40; seed += 1) {
      const seats = assignSeats(ids(15), full, mulberry32(seed));
      const names = seats.map((seat) => seat.codename);
      expect(new Set(names).size).toBe(16);
      const genders = names.map((name) => codenameGender(name));
      expect(genders.filter((g) => g === 'male')).toHaveLength(8);
      expect(genders.filter((g) => g === 'female')).toHaveLength(8);
      for (const name of names) seen.add(name);
    }
    // Forty full tables draw from all 64 names, so no single name keeps coming back.
    expect(seen.size).toBe(64);
    const small = assignSeats(ids(4), table({ infiltratorSide: 'ai', humanCount: 4, aiCount: 2 }), mulberry32(3));
    for (const seat of small) expect(codenameGender(seat.codename)).not.toBeNull();
  });

  it('ENG-SET-05: colours are unique and come from MARKER_COLORS (contrast: a second seed gives other colours)', () => {
    const first = assignSeats(ids(8), config, mulberry32(51));
    const colors = first.map((seat) => seat.look.color);
    expect(new Set(colors).size).toBe(14);
    for (const color of colors) {
      expect(MARKER_COLORS).toContain(color);
    }
    const second = assignSeats(ids(8), config, mulberry32(52));
    expect(second.map((seat) => seat.look.color)).not.toEqual(colors);
  });

  it('ENG-SET-05: every skin tone comes from SKIN_TONES, drawn per seat', () => {
    const seats = assignSeats(ids(8), config, mulberry32(53));
    for (const seat of seats) {
      expect(SKIN_TONES).toContain(seat.look.skin);
    }
  });

  it('ENG-SET-05: the seat-0 codename and colour change under another seed (contrast)', () => {
    const first = assignSeats(ids(8), config, mulberry32(54));
    const other = assignSeats(ids(8), config, mulberry32(55));
    const pairs = (seats: readonly SeatAssignment[]) =>
      seats.map((seat) => `${seat.codename}/${seat.look.color}`);
    expect(pairs(other)).not.toEqual(pairs(first));
  });
});

describe('ENG-MOD-01: inputs are not modified and seeded runs repeat', () => {
  const config = table({ infiltratorSide: 'ai', aiCount: 2, enableGuardian: true, enableExaminer: true });

  it('ENG-MOD-01: humanIds, config, CODENAMES, MARKER_COLORS and SKIN_TONES are unchanged after a call', () => {
    const humanIds = ids(4);
    const humanIdsBefore = [...humanIds];
    const configBefore = structuredClone(config);
    const codenamesBefore = [...CODENAMES];
    const colorsBefore = [...MARKER_COLORS];
    const skinsBefore = [...SKIN_TONES];

    assignSeats(humanIds, config, mulberry32(61));

    expect(humanIds).toEqual(humanIdsBefore);
    expect(config).toEqual(configBefore);
    expect([...CODENAMES]).toEqual(codenamesBefore);
    expect([...MARKER_COLORS]).toEqual(colorsBefore);
    expect([...SKIN_TONES]).toEqual(skinsBefore);
  });

  it('ENG-MOD-01: the same seed gives a deep-equal seating', () => {
    const first = assignSeats(ids(4), config, mulberry32(71));
    const second = assignSeats(ids(4), config, mulberry32(71));
    expect(second).toEqual(first);
  });

  it('ENG-MOD-01: a different seed gives a different seating (contrast to the test above)', () => {
    const first = assignSeats(ids(4), config, mulberry32(71));
    const other = assignSeats(ids(4), config, mulberry32(72));
    expect(other).not.toEqual(first);
  });

  it('ENG-MOD-01: the same seed repeats in mode humans, and a different seed changes it', () => {
    const humansMode = table({ infiltratorSide: 'humans', aiCount: 4, enableGuardian: true, enableExaminer: true });
    const first = assignSeats(ids(2), humansMode, mulberry32(73));
    expect(assignSeats(ids(2), humansMode, mulberry32(73))).toEqual(first);
    expect(assignSeats(ids(2), humansMode, mulberry32(74))).not.toEqual(first);
  });
});
