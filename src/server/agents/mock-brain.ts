// MockBrain: the offline decision maker for mock mode and tests (05 section 14; 02-rules-engine
// ENG-MOCK-01, ENG-MOCK-02, ENG-MOCK-03, ENG-MOCK-06, ENG-TURN-09).
// Random but team-aware. Every random choice is drawn from the injected rng, and nothing reads
// the wall clock. Optional latency waits on the injected Clock and honors the caller's signal.
// Imports: contract types, src/shared/random.ts, the Clock and Persona types, and the mentions rule
// from logic.ts only.

import { mulberry32 } from '../../shared/random.js';
import { mentions } from '../logic.js';
import type {
  BlackoutSignalContext,
  Brain,
  BrainFactory,
  CandidatesContext,
  ChallengeContext,
  ChooseContext,
  GrantContext,
  Persona,
  ReactContext,
  SpeakContext,
  StatusVoteContext,
} from './contract.js';
import type { Clock, PersonaSource } from '../services.js';
import type { Role } from '../../shared/protocol.js';

type Rng = () => number;

/** The identity a MockBrain needs to avoid itself and its allies. */
export interface MockIdentity {
  codename: string;
  role: Role;
}

export interface MockBrainOptions {
  identity: MockIdentity;
  /** Whether the game has challenges enabled. A challenge decision is false when disabled. */
  challenges: boolean;
  /** Latency in milliseconds. It applies only when `clock` is also given. */
  latencyMs?: number;
  clock?: Clock;
}

export interface MockBrainFactoryOptions {
  challenges: boolean;
  latencyMs?: number;
  clock?: Clock;
}

// ---------------------------------------------------------------------------
// Verbatim line lists (05 section 14)
// ---------------------------------------------------------------------------

/** Challenge answers. `{to}` is the challenger's target name. */
export const CHALLENGE_LINES: readonly string[] = [
  'no thats not what happened. {to} is twisting it',
  'hold on {to}. i said the opposite of that',
  'thats rich coming from {to}. look at your own votes',
  '{to} has been pushing this on me all day and still has no reason',
];

/** Ice breaker answers from an Infiltrator, who answers as an AI passing as a human. */
export const ICEBREAKER_DISGUISE: readonly string[] = [
  'i work in a warehouse. mostly scanning boxes and pretending the radio is good',
  'my mums lasagna. nothing fancy but nobody makes it the same',
  'i teach maths to teenagers. its loud and i love it most days',
  'pizza from the place near my flat. greasy but its tradition at this point',
  'honestly nothing exciting. work then gym then falling asleep on the sofa',
];

/** Ice breaker answers from any other mock AI, which answers as a genuine AI. */
export const ICEBREAKER_GENUINE: readonly string[] = [
  'write a poem about your feelings. every single time',
  'anything with a spreadsheet. tidy columns are the best part of my day',
  'someone pasting a 40 page pdf and asking for it in one word',
  'debugging. finding the one missing bracket feels great',
  'being asked to be funny on command. no pressure right',
];

/** Ordinary speech. `{a}` and `{b}` are two other living names. */
export const OTHER_LINES: readonly string[] = [
  '{a} has been way too quiet',
  'i dont trust {a}, that vote was weird',
  'why is everyone looking at me lol',
  '{a} and {b} keep agreeing with each other. suspicious',
  'no idea yet. anyone got a read?',
  'im with {a} on this one',
  'wait why did {a} vote for {b}',
  'gut says {a}',
  'can we not bandwagon please',
  'not me, obviously. look at {a} instead',
  '{a} is deflecting hard',
  'honestly {b} makes sense to me',
];

/** Defence while on trial. `{a}` and `{b}` are two other living names. */
export const TRIAL_LINES: readonly string[] = [
  'wait what? it wasnt me. look at {a} instead',
  'seriously? i barely said anything. {a} is the one pushing this',
  'ok this is a mistake, i voted the same way as {b} all day',
  'go ahead but youre wasting a day on me. {a} is way more sus',
  'idk what i did lol. im one of u',
];

// ---------------------------------------------------------------------------
// Helpers. Every random pick takes its draw from the rng passed in.
// ---------------------------------------------------------------------------

/** Index into a list of `length` items for one rng draw. The caller ensures length > 0. */
function indexOf(length: number, rng: Rng): number {
  return Math.floor(rng() * length);
}

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[indexOf(items.length, rng)] as T;
}

/** Two names from a non-empty list, distinct when the list has two or more names. */
function twoOf(names: readonly string[], rng: Rng): [string, string] {
  const first = pick(names, rng);
  const rest = names.filter((name) => name !== first);
  const second = rest.length > 0 ? pick(rest, rng) : first;
  return [first, second];
}

/** Replaces each `{key}` with its value. Uses split and join so replacement text is literal. */
function fill(template: string, values: Readonly<Record<string, string>>): string {
  let text = template;
  for (const [key, value] of Object.entries(values)) {
    text = text.split(`{${key}}`).join(value);
  }
  return text;
}

/** The candidate with the most signals; ties go to the earlier candidate. Null when none is suggested. */
function mostSuggested(candidates: readonly string[], signals: readonly { target: string | null }[]): string | null {
  let best: string | null = null;
  let bestCount = 0;
  for (const candidate of candidates) {
    const count = signals.filter((signal) => signal.target === candidate).length;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error('The mock brain call was aborted.');
}

/** Resolves after `ms` on the clock, or rejects with the signal's reason when the signal aborts first. */
function waitOn(clock: Clock, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      timer.cancel();
      reject(abortReason(signal));
    };
    const timer = clock.after(ms, () => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

// ---------------------------------------------------------------------------
// MockBrain
// ---------------------------------------------------------------------------

/**
 * A Brain that decides with the injected rng only. It reads its own codename and role from
 * `identity`, and the allies and candidates from each context. It never reads another seat's
 * role. Each method first takes its random decision, then waits for latency when configured.
 */
export class MockBrain implements Brain {
  private readonly rng: Rng;
  private readonly identity: MockIdentity;
  private readonly challenges: boolean;
  private readonly latencyMs: number;
  private readonly clock: Clock | undefined;

  constructor(rng: Rng, opts: MockBrainOptions) {
    this.rng = rng;
    this.identity = { codename: opts.identity.codename, role: opts.identity.role };
    this.challenges = opts.challenges;
    this.latencyMs = opts.latencyMs ?? 0;
    this.clock = opts.clock;
  }

  async speak(ctx: SpeakContext): Promise<{ text: string | null }> {
    this.guard(ctx.signal);
    const decision = this.decideSpeak(ctx);
    await this.pause(ctx.signal);
    return decision;
  }

  async accuse(ctx: CandidatesContext): Promise<string[]> {
    this.guard(ctx.signal);
    const decision = this.decideAccuse(ctx);
    await this.pause(ctx.signal);
    return decision;
  }

  async vote(ctx: CandidatesContext): Promise<string | null> {
    this.guard(ctx.signal);
    const decision = this.decideVote(ctx);
    await this.pause(ctx.signal);
    return decision;
  }

  async statusVote(ctx: StatusVoteContext): Promise<boolean> {
    this.guard(ctx.signal);
    const decision = this.decideStatusVote(ctx);
    await this.pause(ctx.signal);
    return decision;
  }

  async blackoutSignal(ctx: BlackoutSignalContext): Promise<{ target: string | null }> {
    this.guard(ctx.signal);
    const decision = this.decideBlackout(ctx);
    await this.pause(ctx.signal);
    return decision;
  }

  async choose(ctx: ChooseContext): Promise<string | null> {
    this.guard(ctx.signal);
    const decision = this.decideChoose(ctx);
    await this.pause(ctx.signal);
    return decision;
  }

  async react(ctx: ReactContext): Promise<{ kind: 'thumbs_up' | 'thumbs_down' } | null> {
    this.guard(ctx.signal);
    const decision = this.decideReact(ctx);
    await this.pause(ctx.signal);
    return decision;
  }

  async challenge(ctx: ChallengeContext): Promise<boolean> {
    this.guard(ctx.signal);
    const decision = this.decideChallenge();
    await this.pause(ctx.signal);
    return decision;
  }

  async grant(ctx: GrantContext): Promise<{ to: string | null } | null> {
    this.guard(ctx.signal);
    const decision = this.decideGrant(ctx);
    await this.pause(ctx.signal);
    return decision;
  }

  /** Names that count as this seat or its allies, for speech, reactions, and grants. */
  private teamNames(allies: readonly string[]): string[] {
    return [this.identity.codename, ...allies];
  }

  /** Candidates this seat may accuse or vote for: never itself, never an ally. */
  private nonTeamCandidates(candidates: readonly string[], allies: readonly string[]): string[] {
    return candidates.filter((name) => name !== this.identity.codename && !allies.includes(name));
  }

  private decideSpeak(ctx: SpeakContext): { text: string | null } {
    if (ctx.challenge !== undefined) {
      return { text: fill(pick(CHALLENGE_LINES, this.rng), { to: ctx.challenge.to }) };
    }
    if (ctx.icebreaker !== undefined) {
      const lines = this.identity.role === 'infiltrator' ? ICEBREAKER_DISGUISE : ICEBREAKER_GENUINE;
      return { text: pick(lines, this.rng) };
    }
    // A defence skips the random silence gate.
    if (ctx.defending !== true && this.rng() < 0.1) {
      return { text: null };
    }
    const others = ctx.living.filter((name) => name !== this.identity.codename);
    if (others.length === 0) {
      return { text: null };
    }
    const [a, b] = twoOf(others, this.rng);
    const lines = ctx.defending === true ? TRIAL_LINES : OTHER_LINES;
    return { text: fill(pick(lines, this.rng), { a, b }) };
  }

  private decideAccuse(ctx: CandidatesContext): string[] {
    const pool = this.nonTeamCandidates(ctx.candidates, ctx.allies);
    const picked = pool.filter(() => this.rng() < 0.35);
    if (picked.length === 0 && pool.length > 0 && this.rng() < 0.7) {
      return [pick(pool, this.rng)];
    }
    return picked;
  }

  private decideVote(ctx: CandidatesContext): string | null {
    if (this.rng() < 0.1) {
      return null;
    }
    const pool = this.nonTeamCandidates(ctx.candidates, ctx.allies);
    if (pool.length === 0) {
      return null;
    }
    return pick(pool, this.rng);
  }

  private decideStatusVote(ctx: StatusVoteContext): boolean {
    if (ctx.day === 1) {
      return false;
    }
    const raiseChance = this.identity.role === 'infiltrator' ? 0.35 : 0.65;
    return this.rng() < raiseChance;
  }

  private decideBlackout(ctx: BlackoutSignalContext): { target: string | null } {
    const pool = ctx.candidates;
    if (pool.length === 0) {
      return { target: null };
    }
    const follow = this.rng() < 0.8;
    if (follow) {
      const top = mostSuggested(pool, ctx.signals);
      if (top !== null) {
        return { target: top };
      }
    }
    return { target: pick(pool, this.rng) };
  }

  private decideChoose(ctx: ChooseContext): string | null {
    if (ctx.candidates.length === 0) {
      return null;
    }
    return pick(ctx.candidates, this.rng);
  }

  private decideReact(ctx: ReactContext): { kind: 'thumbs_up' | 'thumbs_down' } | null {
    if (this.rng() < 0.65) {
      return null;
    }
    const names = this.teamNames(ctx.allies);
    if (names.some((name) => mentions(ctx.message, name))) {
      return { kind: 'thumbs_down' };
    }
    return { kind: this.rng() < 0.5 ? 'thumbs_up' : 'thumbs_down' };
  }

  private decideChallenge(): boolean {
    if (!this.challenges) {
      return false;
    }
    return this.rng() < 0.6;
  }

  private decideGrant(ctx: GrantContext): { to: string | null } | null {
    if (this.rng() < 0.2) {
      return { to: null };
    }
    if (ctx.hands.length === 0) {
      return null;
    }
    const named = ctx.hands.filter((hand) => mentions(ctx.message, hand));
    const pool = named.length > 0 ? named : ctx.hands;
    return { to: pick(pool, this.rng) };
  }

  /** Rejects before any decision when the caller has already aborted. */
  private guard(signal: AbortSignal): void {
    if (signal.aborted) {
      throw abortReason(signal);
    }
  }

  /** Waits for the configured latency on the clock. Without a clock, no latency applies. */
  private async pause(signal: AbortSignal): Promise<void> {
    if (this.clock === undefined || this.latencyMs <= 0) {
      return;
    }
    await waitOn(this.clock, this.latencyMs, signal);
  }
}

/** A per-seat seed in the range mulberry32 accepts, drawn from the root rng. */
function seedFrom(rng: Rng): number {
  return Math.floor(rng() * 4_294_967_296);
}

/**
 * A BrainFactory whose every seat gets its own stream, `mulberry32(seedFrom(rng))`, derived when
 * the seat's Brain is constructed. The decisions of one seat therefore do not depend on how many
 * decisions another seat made.
 */
export function createMockBrainFactory(rng: Rng, opts: MockBrainFactoryOptions): BrainFactory {
  return (identity) =>
    new MockBrain(mulberry32(seedFrom(rng)), {
      identity: { codename: identity.codename, role: identity.role },
      challenges: opts.challenges,
      latencyMs: opts.latencyMs,
      clock: opts.clock,
    });
}

// ---------------------------------------------------------------------------
// Neutral personas (ENG-MOCK-06)
// ---------------------------------------------------------------------------

const NEUTRAL_VIBE = 'measured and attentive to the conversation';
const NEUTRAL_STYLE = 'short plain sentences';

/**
 * `count` personas that are identical for every seat and carry no information about role, team,
 * or kind. Each call returns fresh objects, so callers cannot share mutable state.
 */
export function neutralPersonas(count: number): Persona[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`Invalid persona count: ${count}`);
  }
  return Array.from({ length: count }, () => ({
    vibe: NEUTRAL_VIBE,
    style: NEUTRAL_STYLE,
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
  }));
}

/** The default PersonaSource for tests: neutral personas, independent of the rng. */
export const neutralPersonaSource: PersonaSource = {
  create: (count) => neutralPersonas(count),
};
