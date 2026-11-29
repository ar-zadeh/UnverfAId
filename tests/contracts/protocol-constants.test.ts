import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AI_SUGGESTION_ROUNDS,
  CHALLENGE_CALL_SECONDS,
  CHALLENGE_GRANT_SECONDS,
  CLIENT_GESTURE_KINDS,
  CODENAMES,
  FEMALE_CODENAMES,
  MALE_CODENAMES,
  codenameGender,
  GESTURE_KINDS,
  INFILTRATOR_SIDES,
  INVALID_MESSAGE,
  JOIN_ROOM_FIRST,
  MALFORMED_MESSAGE,
  MARKER_COLORS,
  MARKER_NAMES,
  MAX_PLAYERS,
  MAX_SEAT,
  MIN_PLAYERS,
  NARRATION_KINDS,
  NOTICE_LEVELS,
  PHASES,
  ROLES,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_PATTERN,
  SESSION_REPLACED_CLOSE_CODE,
  SKIN_TONES,
  STATUS_REPORT_LIMIT,
  TEAMS,
  type ClientGestureKind,
  type GestureKind,
  type InfiltratorSide,
  type NarrationKind,
  type NoticeLevel,
  type Phase,
  type Role,
  type Team,
} from '../../src/shared/protocol.js';

// Expected values are typed here from build/03-game-rules.md section 2.5 and
// build/04-protocol-and-state.md sections 2 and 7. They are not imported from the module.

const EXPECTED_PHASES = [
  'lobby',
  'intro',
  'blackout',
  'lights_on',
  'day_status_vote',
  'day_discussion',
  'day_accuse',
  'day_trial',
  'day_vote',
  'day_result',
  'game_over',
];
const EXPECTED_ROLES = ['infiltrator', 'hunter', 'guardian', 'examiner'];
const EXPECTED_TEAMS = ['infiltrator', 'hunter'];
const EXPECTED_SIDES = ['ai', 'humans'];
const EXPECTED_NARRATION_KINDS = ['info', 'death', 'vote', 'lights_on', 'blackout', 'win', 'phase'];
const EXPECTED_NOTICE_LEVELS = ['info', 'warn', 'error'];
const EXPECTED_GESTURE_KINDS = ['point', 'thumbs_up', 'thumbs_down'];
const EXPECTED_CLIENT_GESTURE_KINDS = ['thumbs_up', 'thumbs_down'];

const EXPECTED_MALE_CODENAMES = [
  'Adam',
  'Arthur',
  'Caleb',
  'Daniel',
  'David',
  'Diego',
  'Elias',
  'Ethan',
  'Felix',
  'Gabriel',
  'Henry',
  'Hugo',
  'Isaac',
  'Jacob',
  'Jonah',
  'Julian',
  'Leo',
  'Lucas',
  'Marco',
  'Mateo',
  'Nathan',
  'Noah',
  'Oliver',
  'Omar',
  'Oscar',
  'Owen',
  'Peter',
  'Samuel',
  'Simon',
  'Theo',
  'Thomas',
  'Victor',
];
const EXPECTED_FEMALE_CODENAMES = [
  'Alice',
  'Amelia',
  'Anna',
  'Beatrice',
  'Carmen',
  'Chloe',
  'Clara',
  'Elena',
  'Eliza',
  'Emma',
  'Eva',
  'Fiona',
  'Hannah',
  'Helen',
  'Julia',
  'Laura',
  'Leah',
  'Lena',
  'Lucy',
  'Maria',
  'Maya',
  'Mia',
  'Naomi',
  'Nina',
  'Nora',
  'Olivia',
  'Rachel',
  'Rosa',
  'Sara',
  'Sofia',
  'Stella',
  'Zoe',
];
const EXPECTED_CODENAMES = [...EXPECTED_MALE_CODENAMES, ...EXPECTED_FEMALE_CODENAMES];
const EXPECTED_MARKER_COLORS = [
  '#e63946',
  '#f4a261',
  '#e9c46a',
  '#2a9d8f',
  '#457b9d',
  '#8338ec',
  '#ff006e',
  '#3a86ff',
  '#06d6a0',
  '#ffbe0b',
  '#fb5607',
  '#8ac926',
  '#1982c4',
  '#6a4c93',
  '#ff595e',
  '#b5838d',
];
const EXPECTED_MARKER_NAMES = [
  'red',
  'orange',
  'sand',
  'teal',
  'steel blue',
  'violet',
  'magenta',
  'blue',
  'mint',
  'yellow',
  'tangerine',
  'lime',
  'cobalt',
  'plum',
  'coral',
  'dusty pink',
];
const EXPECTED_SKIN_TONES = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#a86b3c'];

const frozenArrays: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['PHASES', PHASES],
  ['ROLES', ROLES],
  ['TEAMS', TEAMS],
  ['INFILTRATOR_SIDES', INFILTRATOR_SIDES],
  ['NARRATION_KINDS', NARRATION_KINDS],
  ['NOTICE_LEVELS', NOTICE_LEVELS],
  ['GESTURE_KINDS', GESTURE_KINDS],
  ['CLIENT_GESTURE_KINDS', CLIENT_GESTURE_KINDS],
  ['CODENAMES', CODENAMES],
  ['MARKER_COLORS', MARKER_COLORS],
  ['MARKER_NAMES', MARKER_NAMES],
  ['SKIN_TONES', SKIN_TONES],
];

describe('CON-TYPE-02: enumerations', () => {
  it('CON-TYPE-02: PHASES has the 11 phases in brief order', () => {
    expect(PHASES).toEqual(EXPECTED_PHASES);
    expect(PHASES).toHaveLength(11);
  });

  it('CON-TYPE-02: ROLES is infiltrator, hunter, guardian, examiner in order', () => {
    expect(ROLES).toEqual(EXPECTED_ROLES);
  });

  it('CON-TYPE-02: TEAMS is infiltrator, hunter in order', () => {
    expect(TEAMS).toEqual(EXPECTED_TEAMS);
  });

  it('CON-TYPE-02: INFILTRATOR_SIDES is ai, humans in order', () => {
    expect(INFILTRATOR_SIDES).toEqual(EXPECTED_SIDES);
  });

  it('CON-TYPE-02: NARRATION_KINDS has the seven kinds in order', () => {
    expect(NARRATION_KINDS).toEqual(EXPECTED_NARRATION_KINDS);
  });

  it('CON-TYPE-02: NOTICE_LEVELS is info, warn, error in order', () => {
    expect(NOTICE_LEVELS).toEqual(EXPECTED_NOTICE_LEVELS);
  });

  it('CON-TYPE-02: a value outside the enum is not in PHASES, and a listed value is', () => {
    expect(PHASES).toContain('day_vote');
    expect(PHASES as readonly string[]).not.toContain('night');
  });

  it('CON-TYPE-02: the derived types are exactly the listed literal unions', () => {
    expectTypeOf<Phase>().toEqualTypeOf<
      | 'lobby'
      | 'intro'
      | 'blackout'
      | 'lights_on'
      | 'day_status_vote'
      | 'day_discussion'
      | 'day_accuse'
      | 'day_trial'
      | 'day_vote'
      | 'day_result'
      | 'game_over'
    >();
    expectTypeOf<Role>().toEqualTypeOf<'infiltrator' | 'hunter' | 'guardian' | 'examiner'>();
    expectTypeOf<Team>().toEqualTypeOf<'infiltrator' | 'hunter'>();
    expectTypeOf<InfiltratorSide>().toEqualTypeOf<'ai' | 'humans'>();
    expectTypeOf<NarrationKind>().toEqualTypeOf<
      'info' | 'death' | 'vote' | 'lights_on' | 'blackout' | 'win' | 'phase'
    >();
    expectTypeOf<NoticeLevel>().toEqualTypeOf<'info' | 'warn' | 'error'>();
    expectTypeOf<GestureKind>().toEqualTypeOf<'point' | 'thumbs_up' | 'thumbs_down'>();
    expectTypeOf<ClientGestureKind>().toEqualTypeOf<'thumbs_up' | 'thumbs_down'>();
  });
});

describe('CON-TYPE-07: gesture kinds', () => {
  it('CON-TYPE-07: GESTURE_KINDS is point, thumbs_up, thumbs_down in order', () => {
    expect(GESTURE_KINDS).toEqual(EXPECTED_GESTURE_KINDS);
  });

  it('CON-TYPE-07: CLIENT_GESTURE_KINDS is thumbs_up, thumbs_down only (no point)', () => {
    expect(CLIENT_GESTURE_KINDS).toEqual(EXPECTED_CLIENT_GESTURE_KINDS);
    expect(CLIENT_GESTURE_KINDS as readonly string[]).not.toContain('point');
  });

  it('CON-TYPE-07: GESTURE_KINDS includes point while CLIENT_GESTURE_KINDS does not', () => {
    expect(GESTURE_KINDS).toContain('point');
    expect(CLIENT_GESTURE_KINDS as readonly string[]).not.toContain('point');
  });
});

describe('CON-TYPE-04: protocol constants', () => {
  it('CON-TYPE-04: MIN_PLAYERS is 4 and MAX_PLAYERS is 16', () => {
    expect(MIN_PLAYERS).toBe(4);
    expect(MAX_PLAYERS).toBe(16);
  });

  it('CON-TYPE-04: MAX_SEAT is 15, one below the 16-player table, and not 16', () => {
    expect(MAX_SEAT).toBe(15);
    expect(MAX_SEAT).not.toBe(MAX_PLAYERS);
  });

  it('CON-TYPE-04: AI_SUGGESTION_ROUNDS is 3 and STATUS_REPORT_LIMIT is 2', () => {
    expect(AI_SUGGESTION_ROUNDS).toBe(3);
    expect(STATUS_REPORT_LIMIT).toBe(2);
  });

  it('CON-TYPE-04: challenge windows are 6 s each', () => {
    expect(CHALLENGE_CALL_SECONDS).toBe(6);
    expect(CHALLENGE_GRANT_SECONDS).toBe(6);
  });

  it('CON-TYPE-04: SESSION_REPLACED_CLOSE_CODE is 4001 and not the normal close code 1000', () => {
    expect(SESSION_REPLACED_CLOSE_CODE).toBe(4001);
    expect(SESSION_REPLACED_CLOSE_CODE).not.toBe(1000);
  });
});

describe('CON-TYPE-05: codenames, markers and skin tones', () => {
  it('CON-TYPE-05: CODENAMES is the 32 male then the 32 female names, in order (playtest 2026-11-18)', () => {
    expect(MALE_CODENAMES).toEqual(EXPECTED_MALE_CODENAMES);
    expect(FEMALE_CODENAMES).toEqual(EXPECTED_FEMALE_CODENAMES);
    expect(CODENAMES).toEqual(EXPECTED_CODENAMES);
    expect(CODENAMES).toHaveLength(64);
  });

  it('CON-TYPE-05: codenameGender reads the lists; other names have none', () => {
    for (const name of MALE_CODENAMES) expect(codenameGender(name)).toBe('male');
    for (const name of FEMALE_CODENAMES) expect(codenameGender(name)).toBe('female');
    expect(codenameGender('Birch')).toBeNull();
    expect(codenameGender('alice')).toBeNull();
  });

  it('CON-TYPE-05: codenames are unique', () => {
    expect(new Set(CODENAMES).size).toBe(64);
  });

  it('CON-TYPE-05: MARKER_COLORS has 16 entries in brief order', () => {
    expect(MARKER_COLORS).toEqual(EXPECTED_MARKER_COLORS);
    expect(MARKER_COLORS).toHaveLength(16);
  });

  it('CON-TYPE-05: every marker colour is a six-digit hex colour and all are unique', () => {
    for (const color of MARKER_COLORS) {
      expect(color).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(new Set(MARKER_COLORS).size).toBe(16);
  });

  it('CON-TYPE-05: a three-digit hex colour fails the same colour check (contrast)', () => {
    expect('#e63').not.toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('CON-TYPE-05: MARKER_NAMES has 16 entries in brief order', () => {
    expect(MARKER_NAMES).toEqual(EXPECTED_MARKER_NAMES);
    expect(MARKER_NAMES).toHaveLength(16);
  });

  it('CON-TYPE-05: MARKER_COLORS and MARKER_NAMES have the same length', () => {
    expect(MARKER_COLORS.length).toBe(MARKER_NAMES.length);
  });

  it('CON-TYPE-05: SKIN_TONES has 6 entries in brief order, each a hex colour', () => {
    expect(SKIN_TONES).toEqual(EXPECTED_SKIN_TONES);
    expect(SKIN_TONES).toHaveLength(6);
    for (const tone of SKIN_TONES) {
      expect(tone).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe('CON-TYPE-06: room codes and refusal strings', () => {
  it('CON-TYPE-06: ROOM_CODE_PATTERN accepts four upper-case letters', () => {
    expect(ROOM_CODE_PATTERN.test('ABCD')).toBe(true);
    expect(ROOM_CODE_PATTERN.test('WXYZ')).toBe(true);
  });

  it('CON-TYPE-06: ROOM_CODE_PATTERN rejects lower case, short, long and digit-bearing codes', () => {
    expect(ROOM_CODE_PATTERN.test('abcd')).toBe(false);
    expect(ROOM_CODE_PATTERN.test('ABC')).toBe(false);
    expect(ROOM_CODE_PATTERN.test('ABCDE')).toBe(false);
    expect(ROOM_CODE_PATTERN.test('AB1D')).toBe(false);
  });

  it('CON-TYPE-06: ROOM_CODE_PATTERN rejects surrounding whitespace and a trailing newline', () => {
    expect(ROOM_CODE_PATTERN.test(' ABCD')).toBe(false);
    expect(ROOM_CODE_PATTERN.test('ABCD\n')).toBe(false);
  });

  it('CON-TYPE-06: ROOM_CODE_ALPHABET is the 24-letter alphabet without I and O', () => {
    expect(ROOM_CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ');
    expect(ROOM_CODE_ALPHABET).toHaveLength(24);
    expect(ROOM_CODE_ALPHABET).not.toContain('I');
    expect(ROOM_CODE_ALPHABET).not.toContain('O');
  });

  it('CON-TYPE-06: every alphabet character forms a code the pattern accepts', () => {
    for (const letter of ROOM_CODE_ALPHABET) {
      expect(ROOM_CODE_PATTERN.test(letter.repeat(4))).toBe(true);
    }
  });

  it('CON-TYPE-06: a lower-case alphabet letter fails the pattern (contrast)', () => {
    expect(ROOM_CODE_PATTERN.test('a'.repeat(4))).toBe(false);
  });

  it('CON-TYPE-06: refusal strings are exact', () => {
    expect(INVALID_MESSAGE).toBe('Invalid message.');
    expect(MALFORMED_MESSAGE).toBe('Malformed message');
    expect(JOIN_ROOM_FIRST).toBe('Join a room first.');
  });

  it('CON-TYPE-06: refusal strings are distinct from each other (contrast)', () => {
    expect(new Set([INVALID_MESSAGE, MALFORMED_MESSAGE, JOIN_ROOM_FIRST]).size).toBe(3);
    expect(MALFORMED_MESSAGE).not.toBe('Malformed message.');
  });
});

describe('CON-MOD-01 and CON-MOD-03: frozen module arrays', () => {
  it.each(frozenArrays)('CON-MOD-01: %s is frozen at runtime', (_name, list) => {
    expect(Object.isFrozen(list)).toBe(true);
  });

  it('CON-MOD-03: a plain unfrozen array accepts push (contrast for the frozen check)', () => {
    const plain = ['a'];
    plain.push('b');
    expect(plain).toEqual(['a', 'b']);
    expect(Object.isFrozen(plain)).toBe(false);
  });

  it.each(frozenArrays)(
    'CON-MOD-03: pushing to %s throws TypeError and leaves it unchanged',
    (_name, list) => {
      const before = [...list];
      expect(() => (list as unknown as string[]).push('intruder')).toThrow(TypeError);
      expect([...list]).toEqual(before);
    },
  );

  it.each(frozenArrays)(
    'CON-MOD-03: assigning an element of %s throws TypeError and leaves it unchanged',
    (_name, list) => {
      const before = [...list];
      expect(() => {
        (list as unknown as string[])[0] = 'intruder';
      }).toThrow(TypeError);
      expect([...list]).toEqual(before);
    },
  );

  it('CON-MOD-03: later reads return the literal lists after failed writes', () => {
    expect(PHASES[0]).toBe('lobby');
    expect(ROLES[0]).toBe('infiltrator');
    expect(CODENAMES[0]).toBe('Adam');
    expect(MARKER_COLORS[0]).toBe('#e63946');
    expect(SKIN_TONES[5]).toBe('#a86b3c');
  });
});
