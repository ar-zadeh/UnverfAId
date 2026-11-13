import { describe, expect, expectTypeOf, it } from 'vitest';
import * as servicesModule from '../../src/server/services.js';
import type { BrainFactory, Moderator, Persona } from '../../src/server/agents/contract.js';
import type {
  Clock,
  GameHost,
  GameOptions,
  GameOutcome,
  GameServices,
  PersonaSource,
  QuestionHistory,
  QuestionProvider,
  Timer,
} from '../../src/server/services.js';
import { DEFAULT_CONFIG, type GameConfig, type ServerMessage } from '../../src/shared/protocol.js';
import * as randomModule from '../../src/shared/random.js';
import { scriptedBrainFactory } from '../helpers/scripted-brain.js';
import { createScriptedModerator } from '../helpers/scripted-moderator.js';

// Seam types of src/server/services.ts. Literal expectations are typed from the design
// ("Components and Interfaces: Services") and from requirements ENG-SVC-01 to ENG-SVC-09. They
// are not computed by the module under test.
//
// Vitest erases types, so the expectTypeOf assertions and the @ts-expect-error contrasts are
// checked by `npx tsc -p tsconfig.json --noEmit` (tsconfig.json includes tests/); a contrast that
// compiled would be reported there as an unused @ts-expect-error. The runtime checks cover what
// a run without a type pass can observe: that each refused value differs from its accepted
// counterpart by exactly the intended defect.

/** The two Infiltrator sides (build/03 section 2.1), typed here so the check is independent. */
type Side = 'ai' | 'humans';

/** The two winning teams (build/03 section 2.5). */
type WinningTeam = 'infiltrator' | 'hunter';

/** The keys of T that may be omitted. */
type OptionalKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? K : never }[keyof T];

// Conforming probes. Each constant is annotated with its interface, so tsc checks the accepted
// case. The stubs return constants and hold no behavior; the fake Clock and the recording host
// for the engine suites live in tests/helpers (tasks 2.3 and 4.5). The Seeded_RNG, the
// BrainFactory, and the Moderator are the real 01-contracts implementations.
const PERSONA: Persona = {
  vibe: 'steady',
  style: 'plain',
  typing: {
    lowercase: 0,
    capitalizes: 0,
    shorthand: 0,
    typos: 0,
    dropsWords: 0,
    dropsLastDot: 0,
    stopsEarly: 0,
    silence: 0,
    cutOff: 0,
  },
};

const timer: Timer = { cancel: () => undefined };
const clock: Clock = { now: () => 1_000, after: () => timer };
const host: GameHost = {
  members: () => ['p1', 'p2'],
  isConnected: () => true,
  send: () => undefined,
};
const personas: PersonaSource = {
  create: (count) => Array.from({ length: count }, () => PERSONA),
};
const provider: QuestionProvider = { request: async () => null };
const questionHistory: QuestionHistory = { recent: () => [], record: () => undefined };
const services: GameServices = {
  clock,
  rng: randomModule.mulberry32(7),
  brainFactory: scriptedBrainFactory().factory,
  moderator: createScriptedModerator({ kind: 'allow' }).moderator,
  personas,
  history: questionHistory,
};
const options: GameOptions = {
  roomCode: 'ABCD',
  config: { ...DEFAULT_CONFIG },
  humanIds: ['p1', 'p2', 'p3', 'p4'],
  host,
  services,
};

describe('Timer and Clock', () => {
  it('ENG-SVC-01: Timer has exactly cancel(); Clock has exactly now() and after(ms, fn), which returns a Timer', () => {
    expectTypeOf<keyof Timer>().toEqualTypeOf<'cancel'>();
    expectTypeOf<Timer['cancel']>().toEqualTypeOf<() => void>();
    expectTypeOf<OptionalKeys<Timer>>().toBeNever();

    expectTypeOf<keyof Clock>().toEqualTypeOf<'now' | 'after'>();
    expectTypeOf<Clock['now']>().toEqualTypeOf<() => number>();
    expectTypeOf<Clock['after']>().toEqualTypeOf<(ms: number, fn: () => void) => Timer>();
    expectTypeOf<OptionalKeys<Clock>>().toBeNever();
  });

  it('ENG-SVC-01: a Clock whose after() returns a cancellable Timer is accepted; one whose after() returns nothing is refused', () => {
    expect(typeof clock.after(50, () => undefined).cancel).toBe('function');

    const noTimer = { now: () => 1_000, after: () => undefined };
    // @ts-expect-error ENG-SVC-01: after() must return a Timer, or the Game cannot cancel it.
    const refused: Clock = noTimer;
    expect(refused.after(50, () => undefined)).toBeUndefined();
  });
});

describe('GameHost', () => {
  it('ENG-SVC-05: GameHost has exactly members(), isConnected(memberId), and send(memberId, message)', () => {
    expectTypeOf<keyof GameHost>().toEqualTypeOf<'members' | 'isConnected' | 'send'>();
    expectTypeOf<GameHost['members']>().toEqualTypeOf<() => readonly string[]>();
    expectTypeOf<GameHost['isConnected']>().toEqualTypeOf<(memberId: string) => boolean>();
    expectTypeOf<GameHost['send']>().toEqualTypeOf<
      (memberId: string, message: ServerMessage) => void
    >();
    expectTypeOf<OptionalKeys<GameHost>>().toBeNever();
  });

  it('ENG-SVC-05: a GameHost with all three members is accepted; a GameHost without send is refused', () => {
    expect(Object.keys(host).sort()).toEqual(['isConnected', 'members', 'send']);

    const { send, ...withoutSend } = host;
    // @ts-expect-error ENG-SVC-05: a GameHost must be able to deliver a message to a member.
    const refused: GameHost = withoutSend;
    expect(typeof send).toBe('function');
    expect(Object.keys(refused).sort()).toEqual(['isConnected', 'members']);
  });
});

describe('PersonaSource', () => {
  it('ENG-SET-08: PersonaSource has exactly create(count, rng), which returns Persona[]', () => {
    expectTypeOf<keyof PersonaSource>().toEqualTypeOf<'create'>();
    expectTypeOf<PersonaSource['create']>().toEqualTypeOf<
      (count: number, rng: () => number) => Persona[]
    >();
    expectTypeOf<OptionalKeys<PersonaSource>>().toBeNever();
  });

  it('ENG-SET-08: a source that returns Persona objects is accepted; one that returns names only is refused', () => {
    const made = personas.create(2, randomModule.mulberry32(1));
    expect(made).toHaveLength(2);
    expect(typeof made[0]).toBe('object');

    const namesOnly = { create: () => ['steady'] };
    // @ts-expect-error ENG-SET-08: create() must return Persona objects, not strings.
    const refused: PersonaSource = namesOnly;
    expect(typeof refused.create(1, randomModule.mulberry32(1))[0]).toBe('string');
  });
});

describe('QuestionProvider', () => {
  it('ENG-ICE-02, ENG-INTRO-04: QuestionProvider has request(side, { signal, deadlineAt }) and an optional prefetch(side)', () => {
    expectTypeOf<keyof QuestionProvider>().toEqualTypeOf<'request' | 'prefetch'>();
    expectTypeOf<QuestionProvider['request']>().toEqualTypeOf<
      (
        side: Side,
        opts: { signal: AbortSignal; deadlineAt: number },
      ) => Promise<string | null>
    >();
    expectTypeOf<QuestionProvider['prefetch']>().toEqualTypeOf<
      ((side: Side) => void) | undefined
    >();
    expectTypeOf<OptionalKeys<QuestionProvider>>().toEqualTypeOf<'prefetch'>();
  });

  it('ENG-ICE-02, ENG-INTRO-04: a provider with request() alone is accepted; one with prefetch() alone is refused', async () => {
    const opts = { signal: new AbortController().signal, deadlineAt: 40_000 };
    await expect(provider.request('ai', opts)).resolves.toBeNull();
    expect(provider.prefetch).toBeUndefined();

    const prefetchOnly = { prefetch: () => undefined };
    // @ts-expect-error ENG-ICE-02: request() is required; prefetch() alone cannot supply a question.
    const refused: QuestionProvider = prefetchOnly;
    expect(Object.keys(refused)).toEqual(['prefetch']);
  });
});

describe('QuestionHistory', () => {
  it('ENG-ICE-04: QuestionHistory has exactly recent(side), which returns readonly strings, and record(side, question)', () => {
    expectTypeOf<keyof QuestionHistory>().toEqualTypeOf<'recent' | 'record'>();
    expectTypeOf<QuestionHistory['recent']>().toEqualTypeOf<(side: Side) => readonly string[]>();
    expectTypeOf<QuestionHistory['record']>().toEqualTypeOf<
      (side: Side, question: string) => void
    >();
    expectTypeOf<OptionalKeys<QuestionHistory>>().toBeNever();
  });

  it('ENG-ICE-04: a history that can record is accepted; a read-only history is refused', () => {
    expect(questionHistory.recent('humans')).toEqual([]);

    const { record, ...readOnly } = questionHistory;
    // @ts-expect-error ENG-ICE-04: record() is required so that every served question is kept.
    const refused: QuestionHistory = readOnly;
    expect(typeof record).toBe('function');
    expect(Object.keys(refused)).toEqual(['recent']);
  });
});

describe('GameServices', () => {
  it('ENG-SVC-01, ENG-SVC-03, ENG-SVC-04, ENG-SVC-09, ENG-SET-08, ENG-ICE-02, ENG-ICE-04: GameServices has exactly nine members, typed as the design lists them', () => {
    expectTypeOf<keyof GameServices>().toEqualTypeOf<
      | 'clock'
      | 'rng'
      | 'pauseScale'
      | 'brainFactory'
      | 'moderator'
      | 'personas'
      | 'history'
      | 'questions'
      | 'screeningTimeoutMs'
    >();
    expectTypeOf<GameServices['clock']>().toEqualTypeOf<Clock>();
    expectTypeOf<GameServices['rng']>().toEqualTypeOf<() => number>();
    expectTypeOf<GameServices['pauseScale']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<GameServices['brainFactory']>().toEqualTypeOf<BrainFactory>();
    expectTypeOf<GameServices['moderator']>().toEqualTypeOf<Moderator>();
    expectTypeOf<GameServices['personas']>().toEqualTypeOf<PersonaSource>();
    expectTypeOf<GameServices['history']>().toEqualTypeOf<QuestionHistory>();
    expectTypeOf<GameServices['questions']>().toEqualTypeOf<QuestionProvider | undefined>();
    expectTypeOf<GameServices['screeningTimeoutMs']>().toEqualTypeOf<number | undefined>();
  });

  it('ENG-SVC-03, ENG-SVC-09, ENG-ICE-02: only pauseScale, questions, and screeningTimeoutMs are optional; the Brain factory and the Moderator are required', () => {
    expectTypeOf<OptionalKeys<GameServices>>().toEqualTypeOf<
      'pauseScale' | 'questions' | 'screeningTimeoutMs'
    >();
    expectTypeOf<Extract<OptionalKeys<GameServices>, 'brainFactory' | 'moderator'>>().toBeNever();
  });

  it('ENG-SVC-09: services built from the 01-contracts BrainFactory and Moderator are accepted; a missing Moderator and a factory that returns no Brain are refused', () => {
    const full: GameServices = {
      ...services,
      pauseScale: 0.01,
      questions: provider,
      screeningTimeoutMs: 30_000,
    };
    expect(Object.keys(services)).toHaveLength(6);
    expect(Object.keys(full)).toHaveLength(9);

    const { moderator, ...withoutModerator } = services;
    // @ts-expect-error ENG-SVC-09: a Moderator is required.
    const noModerator: GameServices = withoutModerator;
    expect(typeof moderator.screen).toBe('function');
    expect(Object.keys(noModerator)).not.toContain('moderator');

    const returnsNoBrain = () => ({});
    // @ts-expect-error ENG-SVC-09: a factory must return a Brain (speak, accuse, vote, blackoutSignal, choose).
    const refusedFactory: GameServices['brainFactory'] = returnsNoBrain;
    expect(refusedFactory).toBe(returnsNoBrain);
  });

  it('ENG-SVC-03: a numeric pauseScale is accepted; a string pauseScale is refused', () => {
    const scaled: GameServices = { ...services, pauseScale: 0.01 };
    expect(scaled.pauseScale).toBe(0.01);

    // @ts-expect-error ENG-SVC-03: pauseScale is a number.
    const refused: GameServices = { ...services, pauseScale: '0.01' };
    expect(refused.pauseScale).toBe('0.01');
  });
});

describe('GameOptions', () => {
  it('ENG-SVC-06, ENG-SVC-07: GameOptions has exactly the five members the constructor takes, all required', () => {
    expectTypeOf<keyof GameOptions>().toEqualTypeOf<
      'roomCode' | 'config' | 'humanIds' | 'host' | 'services'
    >();
    expectTypeOf<OptionalKeys<GameOptions>>().toBeNever();

    expectTypeOf<GameOptions['roomCode']>().toEqualTypeOf<string>();
    expectTypeOf<GameOptions['config']>().toEqualTypeOf<GameConfig>();
    expectTypeOf<GameOptions['humanIds']>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<GameOptions['host']>().toEqualTypeOf<GameHost>();
    expectTypeOf<GameOptions['services']>().toEqualTypeOf<GameServices>();
  });

  it('ENG-SVC-06, ENG-SVC-07: options with all five members are accepted; options without a host are refused', () => {
    expect(Object.keys(options).sort()).toEqual([
      'config',
      'host',
      'humanIds',
      'roomCode',
      'services',
    ]);

    const { host: omittedHost, ...withoutHost } = options;
    // @ts-expect-error ENG-SVC-06: a Game cannot run without a host to send to.
    const refused: GameOptions = withoutHost;
    expect(omittedHost).toBe(host);
    expect(Object.keys(refused)).not.toContain('host');
  });
});

describe('GameOutcome', () => {
  it('ENG-SVC-06: GameOutcome is game_over with a winning team, or aborted with no winner', () => {
    expectTypeOf<GameOutcome>().toEqualTypeOf<
      { kind: 'game_over'; winner: WinningTeam } | { kind: 'aborted' }
    >();
    expectTypeOf<GameOutcome['kind']>().toEqualTypeOf<'game_over' | 'aborted'>();
    expectTypeOf<Extract<GameOutcome, { kind: 'game_over' }>['winner']>().toEqualTypeOf<WinningTeam>();
    expectTypeOf<Extract<GameOutcome, { kind: 'aborted' }>>().toEqualTypeOf<{ kind: 'aborted' }>();
  });

  it('ENG-SVC-06: both outcomes are accepted; an unknown kind, a missing winner, a winner on an aborted game, and a winner outside the two teams are refused', () => {
    const won: GameOutcome = { kind: 'game_over', winner: 'hunter' };
    const aborted: GameOutcome = { kind: 'aborted' };
    expect(won).toEqual({ kind: 'game_over', winner: 'hunter' });
    expect(aborted).toEqual({ kind: 'aborted' });

    // @ts-expect-error ENG-SVC-06: 'crashed' is not an outcome kind.
    const unknownKind: GameOutcome = { kind: 'crashed' };
    // @ts-expect-error ENG-SVC-06: a finished game must name its winner.
    const noWinner: GameOutcome = { kind: 'game_over' };
    // @ts-expect-error ENG-SVC-06: an aborted game declares no winner (ENG-LIFE-04).
    const abortedWithWinner: GameOutcome = { kind: 'aborted', winner: 'hunter' };
    // @ts-expect-error ENG-SVC-06: the winner is 'infiltrator' or 'hunter'.
    const badWinner: GameOutcome = { kind: 'game_over', winner: 'draw' };
    expect(unknownKind).toEqual({ kind: 'crashed' });
    expect(noWinner).not.toHaveProperty('winner');
    expect(abortedWithWinner).toHaveProperty('winner', 'hunter');
    expect(badWinner).toHaveProperty('winner', 'draw');
  });
});

describe('the services module', () => {
  it('ENG-SVC-08: services.ts exports only types, so the seam adds no module-level state', () => {
    expect(Object.keys(servicesModule)).toEqual([]);
  });

  it('ENG-SVC-08: a module that exports a runtime value is not empty, so the check above can fail', () => {
    expect(Object.keys(randomModule)).toContain('mulberry32');
  });
});
