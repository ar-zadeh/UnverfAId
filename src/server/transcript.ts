// Transcript: the game log the AI read, rendered per seat. Server-only.
// Source: build/05-ai-players-and-prompts.md section 6 (line formats), the "Transcript" part of the
// 02-rules-engine design, and ENG-TRANS-01 to ENG-TRANS-06.
//
// Each event is stored as a typed, frozen entry. The `add*` method that writes it fixes its
// visibility, and nothing changes it afterwards:
//   'all'           every seat
//   'infiltrators'  every seat whose role is `infiltrator`, living or eliminated
//   'seat:<n>'      seat n only, living or eliminated
// `renderFor(seat)` keeps the entries that seat may read, formats them exactly as the brief says, and
// joins the lines with "\n". The Transcript copies the roster (seat, codename, role) when it is
// built and never reads the caller's seat objects again, so a later change to them cannot reveal an
// earlier line.
//
// Disclosure: no line names a seat's role or kind, with two authorized exceptions. The Infiltrator-only
// lines (blackout picks and the final target) go to Infiltrator seats only, and the Examiner's
// examination line ("an AI" or "human") goes to that Examiner only. Death lines end with "Their role
// remains hidden." The Game renders a string for each AI decision and never hands a Brain an entry.
//
// Imports: types from src/shared/protocol.ts only. This module reads no clock, no Math.random and no
// environment variable, and keeps no module-level mutable state.

import type {
  AccusationResult,
  ClientGestureKind,
  SnapshotSeat,
  StatusReport,
  VoteResult,
} from '../shared/protocol.js';

/** Who may read an entry. `seat:<n>` is exactly seat n. */
export type TranscriptVisibility = 'all' | 'infiltrators' | `seat:${number}`;

/** A seat as the Transcript knows it. The constructor copies these three fields and no others. */
export type TranscriptSeat = Pick<SnapshotSeat, 'seat' | 'codename' | 'role'>;

/** The two phase headers of the log: `--- Day {n} ---` and `--- Blackout {n} ---`. */
export type TranscriptPhase = 'day' | 'blackout';

/** How a seat left the table. */
export type DeathCause = NonNullable<SnapshotSeat['eliminatedBy']>;

/** Why nobody was erased at lights on: the target was shielded, or no target was chosen. */
export type NoDeathReason = 'shielded' | 'no_target';

/** What a turn was for. It decides the suffix after the speaker's name. */
export type SayOccasion =
  | { readonly kind: 'discussion' }
  | { readonly kind: 'icebreaker' }
  | { readonly kind: 'defence' }
  | { readonly kind: 'challenge'; readonly holderSeat: number };

interface SayBase {
  seat: number;
  /** Defaults to a plain discussion turn. */
  occasion?: SayOccasion;
}

/**
 * One turn as the table saw it at the reveal: the final text, a message the Narrator struck, or a turn
 * in which nothing was sent. A struck or silent turn carries no text, so none can be logged for it.
 */
export type SayInput =
  | (SayBase & { outcome: 'said'; text: string })
  | (SayBase & { outcome: 'struck' })
  | (SayBase & { outcome: 'silent' });

/** A challenge that reached the grant window. */
export interface ChallengeInput {
  /** The seat that sent the challenged message. */
  holderSeat: number;
  /** Seats that raised a hand. The log lists them in ascending seat order, whatever order is given. */
  handSeats: readonly number[];
  /** The seat given the floor, or null when the holder kept it. */
  grantedTo: number | null;
}

/** One Infiltrator pick during a blackout. */
export interface BlackoutPickInput {
  seat: number;
  targetSeat: number;
  /** True for the Mastermind's order ("selected"), false for a partner's suggestion ("suggested"). */
  mastermind: boolean;
}

/** The outcome of a morning status vote. It carries hand counts and who raised a hand, never team counts. */
export interface StatusVoteInput {
  day: number;
  /** Seats of the living players whose hands were up when the window closed. */
  raisedSeats: readonly number[];
  eligible: number;
  required: number;
  approved: boolean;
  /** Reports left after this vote (one fewer than before when it was approved). */
  reportsRemaining: number;
}

/** An Examiner's result. */
export interface ExaminationInput {
  /** The Examiner. Only this seat reads the line, even after it is eliminated. */
  examinerSeat: number;
  /** The blackout number (`dayNumber + 1`), as in the phase header. */
  blackout: number;
  targetSeat: number;
  /** The examined seat's kind: true for an AI, false for a human. */
  isAI: boolean;
}

/** An entry as stored: a kind, a visibility fixed at write time, and the facts of the event. */
type EntryOf<
  Kind extends string,
  Visibility extends TranscriptVisibility,
  Fields extends object,
> = Readonly<{ kind: Kind; visibility: Visibility } & Fields>;

type SayFields = { seat: number; occasion: SayOccasion };

/** One accused player's tally in an `accusations` entry. Only players with at least one accuser appear. */
export interface AccusedTally {
  readonly seat: number;
  readonly accusers: readonly number[];
  readonly eligible: number;
  readonly onTrial: boolean;
}

/** One ballot in a `vote` entry. A null target is an abstention. */
export interface Ballot {
  readonly voterSeat: number;
  readonly targetSeat: number | null;
}

/**
 * The typed records of the log, one kind per event of build/05 section 6 (the Examiner's result is a
 * `private` entry). Every entry is deeply frozen.
 */
export type TranscriptEntry =
  | EntryOf<'intro', 'all', { text: string }>
  | EntryOf<'phase', 'all', { phase: TranscriptPhase; number: number }>
  | EntryOf<'narration', 'all', { text: string }>
  | EntryOf<'say', 'all', SayFields & { outcome: 'said'; text: string }>
  | EntryOf<'say', 'all', SayFields & { outcome: 'struck' | 'silent' }>
  | EntryOf<
      'challenge',
      'all',
      { holderSeat: number; handSeats: readonly number[]; grantedTo: number | null }
    >
  | EntryOf<'thumbs', 'all', { seat: number; gesture: ClientGestureKind }>
  | EntryOf<'pick', 'infiltrators', BlackoutPickInput>
  | EntryOf<
      'accusations',
      'all',
      { tallies: readonly AccusedTally[]; suspects: readonly number[] }
    >
  | EntryOf<'trial', 'all', { seats: readonly number[] }>
  | EntryOf<
      'vote',
      'all',
      { ballots: readonly Ballot[]; eliminatedSeat: number | null; tie: boolean }
    >
  | EntryOf<'statusVote', 'all', StatusVoteInput>
  | EntryOf<'statusReport', 'all', StatusReport>
  | EntryOf<'death', 'all', { seat: number; cause: DeathCause }>
  | EntryOf<'noDeath', 'all', { reason: NoDeathReason }>
  | EntryOf<'blackoutResult', 'infiltrators', { targetSeat: number | null }>
  | EntryOf<'private', `seat:${number}`, { seat: number; text: string }>;

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

/** Joins names as "A, B and C": one name alone, two as "A and B". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) {
    return names.join('');
  }
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function assertNever(entry: never): never {
  throw new Error(`unhandled transcript entry: ${JSON.stringify(entry)}`);
}

/**
 * The game log of one game. Built once from the dealt seats, written to with the `add*` methods in the
 * order events happen, and read with `renderFor(seat)` for each AI decision.
 *
 * The `add*` methods throw a `RangeError` for a seat the Transcript was not built with, so a wrong seat
 * number fails in the test that caused it instead of printing a wrong line.
 */
export class Transcript {
  readonly #seats: Map<number, TranscriptSeat>;
  readonly #entries: TranscriptEntry[] = [];
  #alliesIntroduced = false;

  constructor(seats: readonly TranscriptSeat[]) {
    this.#seats = new Map();
    for (const { seat, codename, role } of seats) {
      if (!Number.isInteger(seat) || seat < 0) {
        throw new RangeError(`seat must be a non-negative integer, got ${String(seat)}`);
      }
      if (this.#seats.has(seat)) {
        throw new RangeError(`duplicate seat ${String(seat)}`);
      }
      this.#seats.set(seat, Object.freeze({ seat, codename, role }));
    }
  }

  // -------------------------------------------------------------------------
  // Writing
  // -------------------------------------------------------------------------

  /** intro: the Narrator's welcome text, as written. Visible to every seat. */
  addIntro(text: string): void {
    this.#push({ kind: 'intro', visibility: 'all', text });
  }

  /**
   * phase: a blank line, then `--- Day {n} ---` or `--- Blackout {n} ---`. Visible to every seat.
   * The first `blackout` header introduces the Infiltrators to each other: from then on `alliesFor`
   * lists each Infiltrator's partners (ENG-TRANS-04). A day header never does.
   */
  addPhase(phase: TranscriptPhase, number: number): void {
    if (!Number.isInteger(number) || number < 1) {
      throw new RangeError(`a phase number must be a positive integer, got ${String(number)}`);
    }
    this.#push({ kind: 'phase', visibility: 'all', phase, number });
    if (phase === 'blackout') {
      this.#alliesIntroduced = true;
    }
  }

  /** narration: `Narrator: {text}`. Visible to every seat. The Game logs only announcements marked logged. */
  addNarration(text: string): void {
    this.#push({ kind: 'narration', visibility: 'all', text });
  }

  /**
   * say: `{name}: "{text}"`, `{name}: [message struck by the Narrator for breaking the rules]` or
   * `{name}: (said nothing)`. The viewer's own name reads `{name} (you)`. An ice breaker answer, a
   * defence and a challenge answer add ` (answering the ice breaker)`, ` (defending)` and
   * ` (challenge, answering {holder})` after the name. Visible to every seat.
   */
  addSay(input: SayInput): void {
    this.#assertSeat(input.seat);
    const occasion = this.#copyOccasion(input.occasion);
    if (input.outcome === 'said') {
      this.#push({
        kind: 'say',
        visibility: 'all',
        seat: input.seat,
        occasion,
        outcome: 'said',
        text: input.text,
      });
    } else {
      // Struck and silent turns store no text, whatever the caller passed.
      this.#push({
        kind: 'say',
        visibility: 'all',
        seat: input.seat,
        occasion,
        outcome: input.outcome,
      });
    }
  }

  /**
   * challenge: `  {A}, {B} and {C} raised their hands to challenge {holder}. {holder} kept the floor.`
   * or `... {holder} gave the floor to {name}.` ("raised a hand" for one hand). Visible to every seat.
   */
  addChallenge(input: ChallengeInput): void {
    this.#assertSeat(input.holderSeat);
    const handSeats = this.#seatSet(input.handSeats);
    if (handSeats.length === 0) {
      throw new RangeError('a challenge needs at least one raised hand');
    }
    if (input.grantedTo !== null) {
      this.#assertSeat(input.grantedTo);
    }
    this.#push({
      kind: 'challenge',
      visibility: 'all',
      holderSeat: input.holderSeat,
      handSeats,
      grantedTo: input.grantedTo,
    });
  }

  /** thumbs: `  {name} gave thumbs up.` or `  {name} gave thumbs down.`. Visible to every seat. */
  addThumbs(seat: number, gesture: ClientGestureKind): void {
    this.#assertSeat(seat);
    this.#push({ kind: 'thumbs', visibility: 'all', seat, gesture });
  }

  /**
   * blackout pick: `  {name} selected {target} to erase.` for the Mastermind's order, or
   * `  {name} suggested {target} to erase.`. Visible to Infiltrator seats only.
   */
  addBlackoutPick(input: BlackoutPickInput): void {
    this.#assertSeat(input.seat);
    this.#assertSeat(input.targetSeat);
    this.#push({
      kind: 'pick',
      visibility: 'infiltrators',
      seat: input.seat,
      targetSeat: input.targetSeat,
      mastermind: input.mastermind,
    });
  }

  /**
   * accusations: `Accusations: Ash 3/5 ON TRIAL; Birch 1/5`, then `  {name} was accused by {A}, {B}.` for
   * each accused player, then `On trial: {names}.` or `Nobody was accused by a majority; no trial today.`.
   * Players nobody accused are left out. With no accused at all the brief defines no summary, so only the
   * last line is written. Accusers and players are listed in ascending seat order. Visible to every seat.
   */
  addAccusations(result: AccusationResult): void {
    const tallies = result.tallies
      .map((tally) => ({
        seat: tally.seat,
        accusers: this.#seatSet(tally.accusers),
        eligible: tally.eligible,
        onTrial: tally.onTrial,
      }))
      .filter((tally) => tally.accusers.length > 0)
      .sort((a, b) => a.seat - b.seat);
    for (const tally of tallies) {
      this.#assertSeat(tally.seat);
    }
    this.#push({
      kind: 'accusations',
      visibility: 'all',
      tallies,
      suspects: this.#seatSet(result.suspects),
    });
  }

  /** trial: `Trial: {names} {defends/defend} themselves.`. Visible to every seat. */
  addTrial(accusedSeats: readonly number[]): void {
    const seats = this.#seatSet(accusedSeats);
    if (seats.length === 0) {
      throw new RangeError('a trial needs at least one accused seat');
    }
    this.#push({ kind: 'trial', visibility: 'all', seats });
  }

  /**
   * vote: `Final vote: Ash->Cedar, Birch->abstain, ....` then `{name} was voted out.`,
   * `The vote was tied; nobody was eliminated.` or `Nobody received votes; nobody was eliminated.`.
   * Ballots are listed in ascending voter order; a record with no ballots writes only the outcome line.
   * Visible to every seat.
   */
  addVote(result: VoteResult): void {
    const ballots = result.votes
      .map((vote) => ({ voterSeat: vote.voterSeat, targetSeat: vote.targetSeat }))
      .sort((a, b) => a.voterSeat - b.voterSeat);
    for (const ballot of ballots) {
      this.#assertSeat(ballot.voterSeat);
      if (ballot.targetSeat !== null) {
        this.#assertSeat(ballot.targetSeat);
      }
    }
    if (result.eliminatedSeat !== null) {
      this.#assertSeat(result.eliminatedSeat);
    }
    this.#push({
      kind: 'vote',
      visibility: 'all',
      ballots,
      eliminatedSeat: result.eliminatedSeat,
      tie: result.tie,
    });
  }

  /**
   * status vote: `Day {d} status report vote: {h}/{eligible} raised hands ({required} required). Approved.`
   * or `... Rejected; no report spent.`, then `{r} {report remains/reports remain}.`, then, when any hand
   * was up, `  Raised hands: {names}.`. It carries no team counts, so a rejected vote cannot leak them;
   * an approved report adds them with `addStatusReport`. Visible to every seat.
   */
  addStatusVote(input: StatusVoteInput): void {
    this.#push({
      kind: 'statusVote',
      visibility: 'all',
      day: input.day,
      raisedSeats: this.#seatSet(input.raisedSeats),
      eligible: input.eligible,
      required: input.required,
      approved: input.approved,
      reportsRemaining: input.reportsRemaining,
    });
  }

  /**
   * status report: `Day {d} morning status report: {h} {Hunter/Hunters} and {i} {Infiltrator/Infiltrators}
   * remain. Individual roles stay hidden.`. Only an approved vote writes one. Visible to every seat.
   */
  addStatusReport(report: StatusReport): void {
    this.#push({
      kind: 'statusReport',
      visibility: 'all',
      day: report.day,
      hunters: report.hunters,
      infiltrators: report.infiltrators,
    });
  }

  /**
   * death: `Lights on: {name} was erased. Their role remains hidden.` after a blackout, or
   * `{name} was voted out. Their role remains hidden.` after a vote. Visible to every seat.
   */
  addDeath(seat: number, cause: DeathCause): void {
    this.#assertSeat(seat);
    this.#push({ kind: 'death', visibility: 'all', seat, cause });
  }

  /**
   * no death: `Lights on: someone was targeted but survived.` when the shield held, or
   * `Lights on: nobody was erased.` when no target was chosen. Visible to every seat.
   */
  addNoDeath(reason: NoDeathReason): void {
    this.#push({ kind: 'noDeath', visibility: 'all', reason });
  }

  /**
   * blackout result: `Infiltrators: final target was {name}.` or `Infiltrators: no target was chosen.`.
   * Visible to Infiltrator seats only.
   */
  addBlackoutResult(targetSeat: number | null): void {
    if (targetSeat !== null) {
      this.#assertSeat(targetSeat);
    }
    this.#push({ kind: 'blackoutResult', visibility: 'infiltrators', targetSeat });
  }

  /** private: `[Private] {text}`. Visible to `seat` only, even after that seat is eliminated. */
  addPrivate(seat: number, text: string): void {
    this.#assertSeat(seat);
    this.#push({ kind: 'private', visibility: `seat:${seat}`, seat, text });
  }

  /**
   * The Examiner's result, a private line: `[Private] Blackout {n} examination: {name} is {an AI / human}.`.
   * This is the one line that names another seat's kind, and only `examinerSeat` can read it.
   */
  addExamination(input: ExaminationInput): void {
    const target = this.#codename(input.targetSeat);
    this.addPrivate(
      input.examinerSeat,
      `Blackout ${input.blackout} examination: ${target} is ${input.isAI ? 'an AI' : 'human'}.`,
    );
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  /**
   * The log as `seat` may read it: the entries visible to that seat, formatted as the brief says, one
   * line per "\n". An empty log, or one with nothing visible to the seat, gives "". The result is a plain
   * string; the Game passes it to a Brain as `transcript`.
   * Throws a RangeError for a seat the Transcript was not built with.
   */
  renderFor(seat: number): string {
    const viewer = this.#seatOf(seat);
    const lines: string[] = [];
    for (const entry of this.#entries) {
      if (this.#mayRead(entry.visibility, viewer)) {
        lines.push(...this.#linesOf(entry, viewer.seat));
      }
    }
    return lines.join('\n');
  }

  /**
   * The codenames of `seat`'s fellow Infiltrators, in ascending seat order, as listed in a Brain
   * context's `allies` (ENG-TRANS-04). Empty for a seat that is not an Infiltrator, and for every seat
   * until the first blackout header has been added. Eliminated partners stay listed: the seat was
   * introduced to them at the first blackout.
   */
  alliesFor(seat: number): string[] {
    const viewer = this.#seatOf(seat);
    if (!this.#alliesIntroduced || viewer.role !== 'infiltrator') {
      return [];
    }
    return [...this.#seats.values()]
      .filter((other) => other.role === 'infiltrator' && other.seat !== viewer.seat)
      .sort((a, b) => a.seat - b.seat)
      .map((other) => other.codename);
  }

  /** The typed entries in the order they were written. Entries are frozen, so this exposes no way to change the log. */
  entries(): readonly TranscriptEntry[] {
    return [...this.#entries];
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  #push(entry: TranscriptEntry): void {
    this.#entries.push(deepFreeze(entry));
  }

  #seatOf(seat: number): TranscriptSeat {
    const found = this.#seats.get(seat);
    if (found === undefined) {
      throw new RangeError(`unknown seat ${String(seat)}`);
    }
    return found;
  }

  #assertSeat(seat: number): void {
    this.#seatOf(seat);
  }

  #codename(seat: number): string {
    return this.#seatOf(seat).codename;
  }

  /** The distinct seats in ascending order, so the log never shows the order requests arrived in. */
  #seatSet(seats: readonly number[]): readonly number[] {
    for (const seat of seats) {
      this.#assertSeat(seat);
    }
    return [...new Set(seats)].sort((a, b) => a - b);
  }

  #copyOccasion(occasion: SayOccasion | undefined): SayOccasion {
    if (occasion === undefined || occasion.kind === 'discussion') {
      return { kind: 'discussion' };
    }
    if (occasion.kind === 'challenge') {
      this.#assertSeat(occasion.holderSeat);
      return { kind: 'challenge', holderSeat: occasion.holderSeat };
    }
    return { kind: occasion.kind };
  }

  #mayRead(visibility: TranscriptVisibility, viewer: TranscriptSeat): boolean {
    if (visibility === 'all') {
      return true;
    }
    if (visibility === 'infiltrators') {
      return viewer.role === 'infiltrator';
    }
    return visibility === `seat:${viewer.seat}`;
  }

  #occasionSuffix(occasion: SayOccasion): string {
    switch (occasion.kind) {
      case 'discussion':
        return '';
      case 'icebreaker':
        return ' (answering the ice breaker)';
      case 'defence':
        return ' (defending)';
      case 'challenge':
        return ` (challenge, answering ${this.#codename(occasion.holderSeat)})`;
    }
  }

  #linesOf(entry: TranscriptEntry, viewerSeat: number): string[] {
    const name = (seat: number): string => this.#codename(seat);
    switch (entry.kind) {
      case 'intro':
        return [entry.text];
      case 'phase':
        return ['', `--- ${entry.phase === 'day' ? 'Day' : 'Blackout'} ${entry.number} ---`];
      case 'narration':
        return [`Narrator: ${entry.text}`];
      case 'say': {
        const you = entry.seat === viewerSeat ? ' (you)' : '';
        const speaker = `${name(entry.seat)}${you}${this.#occasionSuffix(entry.occasion)}`;
        if (entry.outcome === 'said') {
          return [`${speaker}: "${entry.text}"`];
        }
        if (entry.outcome === 'struck') {
          return [`${speaker}: [message struck by the Narrator for breaking the rules]`];
        }
        return [`${speaker}: (said nothing)`];
      }
      case 'challenge': {
        const holder = name(entry.holderSeat);
        const challengers = joinNames(entry.handSeats.map(name));
        const raised =
          entry.handSeats.length === 1
            ? `${challengers} raised a hand to challenge ${holder}.`
            : `${challengers} raised their hands to challenge ${holder}.`;
        const outcome =
          entry.grantedTo === null
            ? `${holder} kept the floor.`
            : `${holder} gave the floor to ${name(entry.grantedTo)}.`;
        return [`  ${raised} ${outcome}`];
      }
      case 'thumbs':
        return [`  ${name(entry.seat)} gave ${entry.gesture === 'thumbs_up' ? 'thumbs up' : 'thumbs down'}.`];
      case 'pick':
        return [
          `  ${name(entry.seat)} ${entry.mastermind ? 'selected' : 'suggested'} ${name(entry.targetSeat)} to erase.`,
        ];
      case 'accusations': {
        const lines: string[] = [];
        if (entry.tallies.length > 0) {
          const summary = entry.tallies.map(
            (tally) =>
              `${name(tally.seat)} ${tally.accusers.length}/${tally.eligible}${tally.onTrial ? ' ON TRIAL' : ''}`,
          );
          lines.push(`Accusations: ${summary.join('; ')}`);
          for (const tally of entry.tallies) {
            lines.push(`  ${name(tally.seat)} was accused by ${tally.accusers.map(name).join(', ')}.`);
          }
        }
        lines.push(
          entry.suspects.length > 0
            ? `On trial: ${joinNames(entry.suspects.map(name))}.`
            : 'Nobody was accused by a majority; no trial today.',
        );
        return lines;
      }
      case 'trial':
        return [
          `Trial: ${joinNames(entry.seats.map(name))} ${plural(entry.seats.length, 'defends', 'defend')} themselves.`,
        ];
      case 'vote': {
        const lines: string[] = [];
        if (entry.ballots.length > 0) {
          const ballots = entry.ballots.map(
            (ballot) =>
              `${name(ballot.voterSeat)}->${ballot.targetSeat === null ? 'abstain' : name(ballot.targetSeat)}`,
          );
          lines.push(`Final vote: ${ballots.join(', ')}.`);
        }
        if (entry.eliminatedSeat !== null) {
          lines.push(`${name(entry.eliminatedSeat)} was voted out.`);
        } else if (entry.tie) {
          lines.push('The vote was tied; nobody was eliminated.');
        } else {
          lines.push('Nobody received votes; nobody was eliminated.');
        }
        return lines;
      }
      case 'statusVote': {
        const verdict = entry.approved ? 'Approved.' : 'Rejected; no report spent.';
        const lines = [
          `Day ${entry.day} status report vote: ${entry.raisedSeats.length}/${entry.eligible} raised hands (${entry.required} required). ${verdict}`,
          `${entry.reportsRemaining} ${plural(entry.reportsRemaining, 'report remains', 'reports remain')}.`,
        ];
        if (entry.raisedSeats.length > 0) {
          lines.push(`  Raised hands: ${joinNames(entry.raisedSeats.map(name))}.`);
        }
        return lines;
      }
      case 'statusReport':
        return [
          `Day ${entry.day} morning status report: ${entry.hunters} ${plural(entry.hunters, 'Hunter', 'Hunters')} and ${entry.infiltrators} ${plural(entry.infiltrators, 'Infiltrator', 'Infiltrators')} remain. Individual roles stay hidden.`,
        ];
      case 'death':
        return [
          entry.cause === 'blackout'
            ? `Lights on: ${name(entry.seat)} was erased. Their role remains hidden.`
            : `${name(entry.seat)} was voted out. Their role remains hidden.`,
        ];
      case 'noDeath':
        return [
          entry.reason === 'shielded'
            ? 'Lights on: someone was targeted but survived.'
            : 'Lights on: nobody was erased.',
        ];
      case 'blackoutResult':
        return [
          entry.targetSeat === null
            ? 'Infiltrators: no target was chosen.'
            : `Infiltrators: final target was ${name(entry.targetSeat)}.`,
        ];
      case 'private':
        return [`[Private] ${entry.text}`];
      default:
        return assertNever(entry);
    }
  }
}
