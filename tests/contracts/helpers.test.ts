import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  blackoutRoundCount,
  colorName,
  describeLook,
  fitAiModels,
  kindOfTeam,
  roleLabel,
  roleTitle,
  roleWithArticle,
  sideLabel,
  suggestedAiCount,
  teamOf,
  validateTable,
  winningKind,
  type InfiltratorSide,
  type Look,
  type Role,
  type Team,
} from '../../src/shared/protocol.js';

// Expected values are literals typed here from build/03-game-rules.md sections 2.2, 2.3 and 2.5
// and from the design. They are not computed by the module under test.

const MESSAGE_NO_AI = 'Add at least one AI player.';
const MESSAGE_NO_HUMAN = 'At least one human has to be at the table.';
const MESSAGE_TOO_FEW = 'Need at least 4 players (humans + AI).';
const MESSAGE_TOO_MANY = 'At most 16 players fit at the table.';
const MESSAGE_AI_SIDE_HUNTERS = 'Humans must outnumber the AI, or the machines win before anyone types a word.';
const MESSAGE_HUMAN_SIDE_HUNTERS = 'The AI must outnumber the humans, or the humans win before anyone types a word.';
const MESSAGE_AI_SIDE_BLACKOUT =
  'Start with a day or add a human: the opening blackout could hand the machines the win before anyone speaks.';
const MESSAGE_HUMAN_SIDE_BLACKOUT =
  'Start with a day or add an AI: the opening blackout could hand the humans the win before anyone speaks.';

describe('CON-HELP-01: validateTable returns the literal message of each check', () => {
  it('check 1: no AI gives "Add at least one AI player."', () => {
    expect(validateTable(2, 0, 'ai', true)).toBe(MESSAGE_NO_AI);
    // Contrast: one AI and three humans can start.
    expect(validateTable(3, 1, 'ai', true)).toBeNull();
  });

  it('check 2: no human gives "At least one human has to be at the table."', () => {
    expect(validateTable(0, 4, 'ai', true)).toBe(MESSAGE_NO_HUMAN);
    // Contrast: one human and four AI in mode humans can start.
    expect(validateTable(1, 4, 'humans', true)).toBeNull();
  });

  it('check 3: fewer than 4 seats gives "Need at least 4 players (humans + AI)."', () => {
    expect(validateTable(2, 1, 'ai', true)).toBe(MESSAGE_TOO_FEW);
    // Contrast: exactly 4 seats is allowed.
    expect(validateTable(3, 1, 'ai', true)).toBeNull();
  });

  it('check 4: more than 16 seats gives "At most 16 players fit at the table."', () => {
    expect(validateTable(10, 7, 'ai', true)).toBe(MESSAGE_TOO_MANY);
    // Contrast: exactly 16 seats is allowed.
    expect(validateTable(9, 7, 'ai', true)).toBeNull();
  });

  it('check 5: Hunters not above Infiltrators in mode ai gives the machines message', () => {
    expect(validateTable(2, 2, 'ai', true)).toBe(MESSAGE_AI_SIDE_HUNTERS);
    // Contrast: one more human than AI can start.
    expect(validateTable(3, 2, 'ai', true)).toBeNull();
  });

  it('check 6: Hunters not above Infiltrators in mode humans gives the humans message', () => {
    expect(validateTable(2, 2, 'humans', true)).toBe(MESSAGE_HUMAN_SIDE_HUNTERS);
    // Contrast: one more AI than humans can start.
    expect(validateTable(2, 3, 'humans', true)).toBeNull();
  });

  it('check 7: blackout-first with a one-seat lead in mode ai gives the machines blackout message', () => {
    expect(validateTable(3, 2, 'ai', false)).toBe(MESSAGE_AI_SIDE_BLACKOUT);
    // Contrast: the same table starting with a day can start.
    expect(validateTable(3, 2, 'ai', true)).toBeNull();
  });

  it('check 8: blackout-first with a one-seat lead in mode humans gives the humans blackout message', () => {
    expect(validateTable(2, 3, 'humans', false)).toBe(MESSAGE_HUMAN_SIDE_BLACKOUT);
    // Contrast: the same table starting with a day can start.
    expect(validateTable(2, 3, 'humans', true)).toBeNull();
  });

  it('CON-HELP-01: a table that passes every check returns null', () => {
    expect(validateTable(3, 1, 'ai', false)).toBeNull();
    expect(validateTable(1, 3, 'humans', false)).toBeNull();
  });

  it('CON-HELP-01: checks run in table order, so the first failing check wins', () => {
    // No AI and no humans: check 1 wins over check 2.
    expect(validateTable(0, 0, 'ai', true)).toBe(MESSAGE_NO_AI);
    // No humans with a 4-seat table: check 2 wins over check 5.
    expect(validateTable(0, 4, 'ai', true)).toBe(MESSAGE_NO_HUMAN);
    // Too few seats in blackout-first: check 3 wins over check 7.
    expect(validateTable(2, 1, 'ai', false)).toBe(MESSAGE_TOO_FEW);
  });

  it('CON-HELP-01: the mode decides which kind is the Hunter', () => {
    // Four humans and one AI: hunters are humans in mode ai.
    expect(validateTable(4, 1, 'ai', true)).toBeNull();
    // The same counts in mode humans make the AI the hunters, and one AI cannot outnumber four humans.
    expect(validateTable(4, 1, 'humans', true)).toBe(MESSAGE_HUMAN_SIDE_HUNTERS);
  });
});

describe('CON-HELP-02: suggestedAiCount', () => {
  it('mode ai uses floor(humans / 3), at least 1', () => {
    expect(suggestedAiCount(1, 'ai')).toBe(1);
    expect(suggestedAiCount(4, 'ai')).toBe(1);
    expect(suggestedAiCount(6, 'ai')).toBe(2);
    expect(suggestedAiCount(12, 'ai')).toBe(4);
    // Contrast: 15 humans leave room for only one AI.
    expect(suggestedAiCount(15, 'ai')).toBe(1);
  });

  it('mode humans uses humans x 3, clamped to min(12, 16 - humans)', () => {
    expect(suggestedAiCount(1, 'humans')).toBe(3);
    expect(suggestedAiCount(3, 'humans')).toBe(9);
    expect(suggestedAiCount(4, 'humans')).toBe(12);
    expect(suggestedAiCount(5, 'humans')).toBe(11);
    expect(suggestedAiCount(8, 'humans')).toBe(8);
    // Contrast: the same human count gives a different suggestion in the other mode.
    expect(suggestedAiCount(6, 'ai')).not.toBe(suggestedAiCount(6, 'humans'));
  });
});

describe('CON-HELP-03: fitAiModels', () => {
  it('repeats the last pick when picks run out', () => {
    expect(fitAiModels(['a'], 3, null)).toEqual(['a', 'a', 'a']);
    expect(fitAiModels(['a', 'b', 'c'], 2, 'm')).toEqual(['a', 'b']);
  });

  it('repeats the fallback when picks are empty', () => {
    expect(fitAiModels([], 2, 'm')).toEqual(['m', 'm']);
    // Contrast: a null or empty fallback gives no entries.
    expect(fitAiModels([], 2, null)).toEqual([]);
    expect(fitAiModels([], 2, '')).toEqual([]);
  });

  it('returns [] for a negative count', () => {
    expect(fitAiModels(['a'], -1, 'm')).toEqual([]);
  });

  it('returns a new array and leaves picks unchanged', () => {
    const picks = ['a', 'b'];
    const out = fitAiModels(picks, 3, null);
    expect(out).not.toBe(picks);
    expect(picks).toEqual(['a', 'b']);
  });

  it('accepts a frozen picks array without throwing', () => {
    const frozen = Object.freeze(['a', 'b']);
    expect(fitAiModels(frozen, 3, null)).toEqual(['a', 'b', 'b']);
  });
});

describe('CON-HELP-04: blackoutRoundCount', () => {
  it('mode ai always runs AI_SUGGESTION_ROUNDS + 1 = 4 rounds', () => {
    expect(blackoutRoundCount({ infiltratorSide: 'ai', blackoutRounds: 1 })).toBe(4);
    expect(blackoutRoundCount({ infiltratorSide: 'ai', blackoutRounds: 4 })).toBe(4);
  });

  it('mode humans runs the configured blackoutRounds', () => {
    expect(blackoutRoundCount({ infiltratorSide: 'humans', blackoutRounds: 1 })).toBe(1);
    // Contrast: the configured value is used in mode humans, not the AI count.
    expect(blackoutRoundCount({ infiltratorSide: 'humans', blackoutRounds: 4 })).toBe(4);
  });
});

describe('CON-HELP-05: teams and winning kind', () => {
  it('teamOf: infiltrator is on the infiltrator team, the other three are hunters', () => {
    expect(teamOf('infiltrator')).toBe('infiltrator');
    expect(teamOf('hunter')).toBe('hunter');
    expect(teamOf('guardian')).toBe('hunter');
    expect(teamOf('examiner')).toBe('hunter');
  });

  it('kindOfTeam: infiltrator team has the mode kind, hunter team the other kind', () => {
    expect(kindOfTeam('infiltrator', 'ai')).toBe('ai');
    expect(kindOfTeam('hunter', 'ai')).toBe('humans');
    expect(kindOfTeam('infiltrator', 'humans')).toBe('humans');
    expect(kindOfTeam('hunter', 'humans')).toBe('ai');
  });

  it('winningKind: the AI team wins as machines, the human team as humans', () => {
    expect(winningKind('infiltrator', 'ai')).toBe('machines');
    expect(winningKind('hunter', 'ai')).toBe('humans');
    expect(winningKind('infiltrator', 'humans')).toBe('humans');
    expect(winningKind('hunter', 'humans')).toBe('machines');
  });
});

describe('CON-HELP-06: wording', () => {
  it('sideLabel gives "the AI" or "the humans"', () => {
    expect(sideLabel('ai')).toBe('the AI');
    expect(sideLabel('humans')).toBe('the humans');
  });

  it('roleTitle gives the four role titles', () => {
    expect(roleTitle('infiltrator')).toBe('Infiltrator');
    expect(roleTitle('hunter')).toBe('Hunter');
    expect(roleTitle('guardian')).toBe('Guardian');
    expect(roleTitle('examiner')).toBe('Examiner');
  });

  const LABELS: ReadonlyArray<readonly [Role, InfiltratorSide, string, 'a' | 'an']> = [
    ['hunter', 'ai', 'Human', 'a'],
    ['guardian', 'ai', 'Human Guardian', 'a'],
    ['examiner', 'ai', 'Human Examiner', 'a'],
    ['infiltrator', 'ai', 'AI Infiltrator', 'an'],
    ['hunter', 'humans', 'AI', 'an'],
    ['guardian', 'humans', 'AI Guardian', 'an'],
    ['examiner', 'humans', 'AI Examiner', 'an'],
    ['infiltrator', 'humans', 'Human Infiltrator', 'a'],
  ];

  for (const [role, side, label, article] of LABELS) {
    it(`roleLabel(${role}, ${side}) is "${label}" and the article is "${article}"`, () => {
      expect(roleLabel(role, side)).toBe(label);
      expect(roleWithArticle(role, side)).toBe(article);
    });
  }

  it('contrast: the same role reads differently in the other mode', () => {
    expect(roleLabel('hunter', 'ai')).not.toBe(roleLabel('hunter', 'humans'));
    expect(roleWithArticle('infiltrator', 'ai')).not.toBe(roleWithArticle('infiltrator', 'humans'));
  });
});

// Literal marker colours and their words (build/04 section 2.5 and MARKER_NAMES).
const MARKERS: ReadonlyArray<readonly [string, string]> = [
  ['#e63946', 'red'],
  ['#f4a261', 'orange'],
  ['#e9c46a', 'sand'],
  ['#2a9d8f', 'teal'],
  ['#457b9d', 'steel blue'],
  ['#8338ec', 'violet'],
  ['#ff006e', 'magenta'],
  ['#3a86ff', 'blue'],
  ['#06d6a0', 'mint'],
  ['#ffbe0b', 'yellow'],
  ['#fb5607', 'tangerine'],
  ['#8ac926', 'lime'],
  ['#1982c4', 'cobalt'],
  ['#6a4c93', 'plum'],
  ['#ff595e', 'coral'],
  ['#b5838d', 'dusty pink'],
];

describe('CON-HELP-07: describeLook uses the marker word for all 16 marker colours', () => {
  for (const [hex, word] of MARKERS) {
    it(`${hex} reads as "${word}"`, () => {
      expect(describeLook({ color: hex, skin: '#f1c27d' })).toBe(
        `the player with ${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word} name marker`,
      );
    });
  }

  it('matches marker colours case-insensitively', () => {
    expect(describeLook({ color: '#E63946', skin: '#f1c27d' })).toBe(
      'the player with a red name marker',
    );
    // Contrast: a non-marker colour with the same hue family uses colorName, not the marker word.
    expect(describeLook({ color: '#0040ff', skin: '#f1c27d' })).toBe(
      'the player with a blue name marker',
    );
    expect(describeLook({ color: '#457b9d', skin: '#f1c27d' })).toBe(
      'the player with a steel blue name marker',
    );
  });

  it('falls back to colorName for an unknown colour, and gray for an invalid one', () => {
    expect(describeLook({ color: '#00ff80', skin: '#f1c27d' })).toBe(
      'the player with a teal name marker',
    );
    expect(describeLook({ color: 'not-a-colour', skin: '#f1c27d' })).toBe(
      'the player with a gray name marker',
    );
  });
});

describe('CON-HELP-07: colorName for each hue bucket', () => {
  // Each literal is full saturation at 50% lightness, so only the hue decides the word.
  const BUCKETS: ReadonlyArray<readonly [string, string, string]> = [
    ['#ff0000', 'red', 'hue 0'],
    ['#ff8000', 'orange', 'hue 30.1, orange starts at 30'],
    ['#ffff00', 'yellow', 'hue 60'],
    ['#66ff00', 'lime', 'hue 96'],
    ['#00ff00', 'green', 'hue 120'],
    ['#00ff80', 'teal', 'hue 150.1'],
    ['#00ffff', 'cyan', 'hue 180'],
    ['#0040ff', 'blue', 'hue 224.9'],
    ['#4000ff', 'indigo', 'hue 255.1'],
    ['#8000ff', 'violet', 'hue 270.1'],
    ['#ff00ff', 'magenta', 'hue 300'],
    ['#ff0040', 'pink', 'hue 344.9'],
  ];

  for (const [hex, word, note] of BUCKETS) {
    it(`${hex} is ${word} (${note})`, () => {
      expect(colorName(hex)).toBe(word);
    });
  }

  it('contrast: just below and just above the orange boundary at 30 degrees', () => {
    // #ff7f00 has hue 29.9, which is red. #ff8000 has hue 30.1, which is orange.
    expect(colorName('#ff7f00')).toBe('red');
    expect(colorName('#ff8000')).toBe('orange');
  });

  it('accepts 3-digit and upper-case forms', () => {
    expect(colorName('#f00')).toBe('red');
    expect(colorName('#FF0000')).toBe('red');
    expect(colorName('#F00')).toBe('red');
  });
});

describe('CON-HELP-07: colorName for black, white, and gray', () => {
  it('black below lightness 0.12', () => {
    expect(colorName('#000')).toBe('black');
    expect(colorName('#000000')).toBe('black');
  });

  it('white above lightness 0.9', () => {
    expect(colorName('#fff')).toBe('white');
    expect(colorName('#FFFFFF')).toBe('white');
  });

  it('gray for zero saturation and for low saturation', () => {
    expect(colorName('#808080')).toBe('gray');
    // Low saturation: #7f8080 has saturation about 0.004, far below 0.15.
    expect(colorName('#7f8080')).toBe('gray');
    // Contrast: the same lightness with a strong hue is not gray. #8080ff has hue 240, which is indigo.
    expect(colorName('#8080ff')).toBe('indigo');
  });
});

describe('CON-HELP-07: colorName for invalid input never throws', () => {
  const INVALID: readonly unknown[] = [
    '',
    'red',
    '#12',
    '#gggggg',
    '#12345',
    '#1234567',
    '#ff00',
    null,
    undefined,
    42,
  ];

  for (const value of INVALID) {
    it(`${JSON.stringify(value) ?? String(value)} returns gray`, () => {
      expect(() => colorName(value as unknown as string)).not.toThrow();
      expect(colorName(value as unknown as string)).toBe('gray');
    });
  }

  it('contrast: a valid hex string returns a hue word, not gray', () => {
    expect(colorName('#ff0000')).not.toBe('gray');
  });
});

describe('CON-HELP-08: helpers are pure', () => {
  it('calling a helper twice with the same arguments gives equal results', () => {
    expect(validateTable(2, 2, 'ai', true)).toBe(validateTable(2, 2, 'ai', true));
    expect(suggestedAiCount(7, 'humans')).toBe(suggestedAiCount(7, 'humans'));
    expect(fitAiModels(['a'], 2, 'm')).toEqual(fitAiModels(['a'], 2, 'm'));
    expect(describeLook({ color: '#e63946', skin: '#f1c27d' })).toBe(
      describeLook({ color: '#e63946', skin: '#f1c27d' }),
    );
    expect(colorName('#00ffff')).toBe(colorName('#00ffff'));
  });

  it('accepts frozen argument objects', () => {
    const look: Look = Object.freeze({ color: '#3a86ff', skin: '#c68642' });
    expect(describeLook(look)).toBe('the player with a blue name marker');
    const config = Object.freeze({ infiltratorSide: 'humans' as const, blackoutRounds: 3 });
    expect(blackoutRoundCount(config)).toBe(3);
    const team: Team = 'hunter';
    expect(winningKind(team, 'humans')).toBe('machines');
  });

  describe('no clock and no Math.random', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('runs every helper while Math.random and Date.now throw', () => {
      vi.spyOn(Math, 'random').mockImplementation(() => {
        throw new Error('Math.random must not be called');
      });
      vi.spyOn(Date, 'now').mockImplementation(() => {
        throw new Error('Date.now must not be called');
      });
      expect(validateTable(3, 1, 'ai', true)).toBeNull();
      expect(suggestedAiCount(6, 'ai')).toBe(2);
      expect(fitAiModels([], 2, 'm')).toEqual(['m', 'm']);
      expect(blackoutRoundCount({ infiltratorSide: 'ai', blackoutRounds: 2 })).toBe(4);
      expect(roleLabel('guardian', 'ai')).toBe('Human Guardian');
      expect(describeLook({ color: '#e63946', skin: '#f1c27d' })).toBe(
        'the player with a red name marker',
      );
      expect(colorName('#00ff00')).toBe('green');
    });
  });
});
