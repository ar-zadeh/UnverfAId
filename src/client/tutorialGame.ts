// The guided practice table (build/12 section 3). A deterministic, browser-only six-seat game that
// the tutorial drives one lesson at a time. It speaks the real protocol types, so the HUD and the
// table view render it exactly like a live snapshot, but nothing here ever reaches the server.
// The virtual clock stands still whenever a lesson card is waiting; it advances only through
// `tick()` during the scripted 15-second bot turns and the practice blackout. No DOM.

import {
  DEFAULT_CONFIG,
  cleanMessage,
  type AccusationTally,
  type ClientMessage,
  type GameConfig,
  type Phase,
  type PrivateState,
  type PublicPlayer,
  type PublicState,
} from '../shared/protocol.js';

export const TUTORIAL_BOT_SECONDS = 15;
export const TUTORIAL_YOU = 2;

const BOT_MS = TUTORIAL_BOT_SECONDS * 1000;

export const BASIC_LESSONS = Object.freeze([
  'briefing',
  'environment',
  'icebreaker',
  'speaker',
  'reactions',
  'compose',
  'message_result',
  'accuse',
  'accusation_result',
  'defence_intro',
  'defence_read',
  'defence',
  'vote',
  'hands',
  'vote_self',
  'verdict',
  'outcomes',
  'lessons',
] as const);

export type BasicLesson = (typeof BASIC_LESSONS)[number];
export type TutorialBranch = 'guardian' | 'infiltrator';
export type TutorialStep =
  | BasicLesson
  | 'guardian'
  | 'guardian_run'
  | 'guardian_result'
  | 'infiltrator'
  | 'infiltrator_run'
  | 'infiltrator_result';

export interface TutorialSnapshot {
  t: 'state';
  pub: PublicState;
  priv: PrivateState;
}

const SEATS: readonly { codename: string; color: string; skin: string }[] = [
  { codename: 'Ash', color: '#7f9cb5', skin: '#d2a679' },
  { codename: 'Birch', color: '#d9c58c', skin: '#8d6245' },
  { codename: 'Cedar', color: '#c96a4a', skin: '#be8c65' },
  { codename: 'Dune', color: '#d5a04a', skin: '#edc4a5' },
  { codename: 'Ember', color: '#b56ad0', skin: '#80543b' },
  { codename: 'Fern', color: '#5fb98a', skin: '#c89778' },
];

/** Day 1 of practice opens like a real one: the AI are in disguise, so the question is about human life. */
export const TUTORIAL_ICEBREAKER = 'What small thing reliably ruins your morning?';
/** Ash answers like a person; Birch's answer is the vague one the table goes on to accuse. */
const ASH_ANSWER = 'pouring my cereal and then finding the empty milk carton someone put back in the fridge. every time';
const BIRCH_ANSWER = 'oh the usual things really. bad weather and traffic. mornings are hard for everyone.';
const BIRCH_DEFENCE = 'my mornings really are that boring. cedar accused me without asking a single question.';

const RUN_STEPS: ReadonlySet<TutorialStep> = new Set(['guardian_run', 'infiltrator_run']);
/**
 * The bot turns that play under the card that announced them: Continue starts the turn and the card stays up while it
 * runs; when it ends, the message is revealed and the next card opens.
 */
const BOT_TURNS: Partial<Record<TutorialStep, { seat: number; text: string; then: TutorialStep }>> = {
  speaker: { seat: 0, text: ASH_ANSWER, then: 'reactions' },
  defence_intro: { seat: 1, text: BIRCH_DEFENCE, then: 'defence_read' },
};
const DAY_PHASES: ReadonlySet<Phase> = new Set(['day_discussion', 'day_trial', 'day_accuse', 'day_vote']);

function practiceConfig(): GameConfig {
  return {
    ...DEFAULT_CONFIG,
    humanCount: 4,
    aiCount: 2,
    aiModels: [],
    turnSeconds: TUTORIAL_BOT_SECONDS,
    enableGuardian: true,
    enableExaminer: false,
    challenges: false,
    icebreaker: true,
    startWithDay: true,
    blackoutRoundSeconds: TUTORIAL_BOT_SECONDS,
    blackoutRounds: 1,
  };
}

/** A step as it was when it opened: what Back restores (playtest 2026-11-18). */
interface StepEntry {
  step: TutorialStep;
  now: number;
  running: boolean;
  pub: PublicState;
  priv: PrivateState;
  foundSelf: boolean;
  answeredVote: boolean;
  deadline: number;
}

/** Back goes this many steps at most; a full run of the tutorial is well under it. */
const HISTORY_LIMIT = 100;

export class TutorialGame {
  step: TutorialStep = 'briefing';
  now: number;
  running = false;
  paused = false;
  readonly completed = new Set<TutorialBranch>();
  pub!: PublicState;
  priv!: PrivateState;
  private foundSelf = false;
  private reacted = false;
  private answeredVote = false;
  private deadline = 0;
  private readonly history: StepEntry[] = [];

  constructor(now: number = Date.now()) {
    this.now = now;
    this.resetTable();
    this.remember();
  }

  /** True when there is an earlier step to go back to. */
  get canGoBack(): boolean {
    return this.history.length > 1 || this.inBotTurn;
  }

  /** True while a bot turn plays under the card that started it. */
  private get inBotTurn(): boolean {
    return this.running && BOT_TURNS[this.step] !== undefined;
  }

  /**
   * Back to the previous step, exactly as it was when it opened: its table, its clock, and its task still to do, so an
   * interactive step asks for its action again (step 8 asks for Send). Finished blackout lessons stay finished.
   */
  back(): boolean {
    // During a bot turn, Back stops the turn and shows its card again as it opened: that card is still the last entry.
    if (!this.inBotTurn) {
      if (this.history.length < 2) return false;
      this.history.pop();
    }
    const entry = structuredClone(this.history.at(-1) as StepEntry);
    this.step = entry.step;
    this.now = entry.now;
    this.running = entry.running;
    this.paused = false;
    this.pub = entry.pub;
    this.priv = entry.priv;
    this.foundSelf = entry.foundSelf;
    this.answeredVote = entry.answeredVote;
    this.deadline = entry.deadline;
    this.reacted = false;
    return true;
  }

  private remember(): void {
    this.history.push(
      structuredClone({
        step: this.step,
        now: this.now,
        running: this.running,
        pub: this.pub,
        priv: this.priv,
        foundSelf: this.foundSelf,
        answeredVote: this.answeredVote,
        deadline: this.deadline,
      }),
    );
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  /** True once the player pressed Find me on the first lesson. */
  get found(): boolean {
    return this.foundSelf;
  }

  get canContinue(): boolean {
    // Every wait can be cut short with Continue: a bot's speaking turn, and a blackout once your choice is confirmed.
    if (this.running) return true;
    switch (this.step) {
      case 'environment':
        return this.foundSelf;
      case 'reactions':
        return this.reacted;
      case 'compose':
      case 'defence':
        return this.priv.sentText !== null;
      case 'accuse':
        return this.priv.yourAccusations.includes(1);
      case 'vote':
        return this.answeredVote;
      case 'guardian':
        return this.priv.blackoutTarget === 3;
      case 'infiltrator':
        return this.priv.blackoutTarget !== null;
      case 'lessons':
        return false;
      default:
        return true;
    }
  }

  get secondsRemaining(): number {
    return Math.max(0, Math.ceil((this.deadline - this.now) / 1000));
  }

  /** A deep copy for the renderer, which keeps earlier snapshots to detect eliminations. */
  snapshot(): TutorialSnapshot {
    this.pub.serverNow = this.now;
    return structuredClone({ t: 'state' as const, pub: this.pub, priv: this.priv });
  }

  findSelf(): void {
    if (this.step === 'environment') this.foundSelf = true;
  }

  /** Applies only the action being practised. Anything else returns false and changes nothing. */
  act(message: ClientMessage): boolean {
    const step = this.step;
    const priv = this.priv;
    switch (message.t) {
      case 'say': {
        if (step !== 'compose' && step !== 'defence') return false;
        // The first answer is the Send lesson: an auto-send draft does not count, so Send stays live until pressed.
        if (step === 'compose' && message.auto === true) return false;
        if (typeof message.text !== 'string') return false;
        const text = cleanMessage(message.text, this.pub.config.maxMessageChars);
        if (text === '') return false;
        priv.submitted = true;
        priv.sentText = text;
        return true;
      }
      case 'gesture':
        if (!DAY_PHASES.has(this.pub.phase)) return false;
        if (step === 'reactions') this.reacted = true;
        return true;
      case 'accuse': {
        if (step !== 'accuse' || !this.isTarget(message.targetSeat) || message.targetSeat === TUTORIAL_YOU) return false;
        const seat = message.targetSeat;
        const others = priv.yourAccusations.filter((s) => s !== seat);
        priv.yourAccusations = message.accused ? [...others, seat].sort((a, b) => a - b) : others;
        return true;
      }
      case 'vote':
        if (step !== 'vote' || (message.targetSeat !== null && message.targetSeat !== 1)) return false;
        priv.yourVote = message.targetSeat;
        this.answeredVote = true;
        return true;
      case 'blackout': {
        if (step !== 'guardian' && step !== 'infiltrator') return false;
        const seat = message.targetSeat;
        if (seat === null) {
          priv.blackoutTarget = null;
          return true;
        }
        if (!this.isTarget(seat) || priv.blackoutPartners.includes(seat)) return false;
        if (seat === TUTORIAL_YOU && priv.role !== 'guardian') return false;
        priv.blackoutTarget = seat;
        return true;
      }
      default:
        return false;
    }
  }

  next(): boolean {
    if (!this.canContinue) return false;
    // A running step ends at once: the message is revealed, or the lights come on, and the next card opens.
    if (this.running) return this.tick(this.deadline - this.now);
    const step = this.step;
    if (BOT_TURNS[step] !== undefined) this.startBotTurn();
    else if (step === 'guardian') this.enter('guardian_run');
    else if (step === 'infiltrator') this.enter('infiltrator_run');
    else if (step === 'guardian_result' || step === 'infiltrator_result') {
      this.completed.add(step === 'guardian_result' ? 'guardian' : 'infiltrator');
      this.enter('lessons');
    } else {
      const index = (BASIC_LESSONS as readonly string[]).indexOf(step);
      const following = BASIC_LESSONS[index + 1];
      if (index < 0 || following === undefined) return false;
      this.enter(following);
    }
    return true;
  }

  /**
   * Plays forward with stand-in answers until `target` (build/12 section 13.5), so the table looks
   * exactly as if the player had played there. Stops early when a step cannot continue.
   */
  skipTo(target: TutorialStep): void {
    for (let i = 0; i < 80 && this.step !== target; i += 1) {
      switch (this.step) {
        case 'environment':
          this.findSelf();
          break;
        case 'reactions':
          this.act({ t: 'gesture', kind: 'thumbs_up' });
          break;
        case 'compose':
          this.act({ t: 'say', text: 'my alarm. i snooze it five times and then panic' });
          break;
        case 'defence':
          this.act({ t: 'say', text: 'birch gave the vaguest answer at the table. that is all i said' });
          break;
        case 'accuse':
          this.act({ t: 'accuse', targetSeat: 1, accused: true });
          break;
        case 'vote':
          this.act({ t: 'vote', targetSeat: 1 });
          break;
        default:
          break;
      }
      if (this.running) this.tick(this.deadline - this.now);
      else if (!this.next()) break;
    }
  }

  /** Starts an optional blackout lesson on a fresh table. Only from the lessons card. */
  choose(branch: TutorialBranch): boolean {
    if (this.step !== 'lessons') return false;
    this.resetTable();
    if (branch === 'guardian') {
      this.priv.role = 'guardian';
    } else {
      const config = this.pub.config;
      config.infiltratorSide = 'humans';
      config.humanCount = 2;
      config.aiCount = 4;
      Object.assign(this.priv, {
        role: 'infiltrator',
        isMastermind: true,
        partnerCount: 1,
        blackoutPartners: [4],
        blackoutMastermindSeat: TUTORIAL_YOU,
        blackoutSignals: [{ fromSeat: 4, targetSeat: 3, at: this.now }],
      } satisfies Partial<PrivateState>);
    }
    this.enter(branch);
    return true;
  }

  togglePause(): void {
    if (this.running) this.paused = !this.paused;
  }

  pause(): void {
    if (this.running) this.paused = true;
  }

  /** Advances the virtual clock during a bot turn or the blackout. True when the step changed. */
  tick(elapsedMs: number): boolean {
    if (!this.running || this.paused || !Number.isFinite(elapsedMs) || elapsedMs <= 0) return false;
    this.now = Math.min(this.deadline, this.now + elapsedMs);
    if (this.now < this.deadline) return false;
    this.running = false;
    const turn = BOT_TURNS[this.step];
    if (turn !== undefined) {
      this.reveal(turn.seat, turn.text);
      this.enter(turn.then);
      return true;
    }
    switch (this.step) {
      case 'guardian_run':
        this.enter('guardian_result');
        break;
      case 'infiltrator_run': {
        const target = this.priv.blackoutTarget;
        const player = this.pub.players.find((p) => p.seat === target);
        if (player !== undefined) {
          player.alive = false;
          player.eliminatedBy = 'blackout';
        }
        this.enter('infiltrator_result');
        break;
      }
      default:
        break;
    }
    return true;
  }

  /** Runs the bot turn the current card announced. Back returns to the card as it was before the turn started. */
  private startBotTurn(): void {
    this.now += 1;
    this.running = true;
    this.paused = false;
    this.deadline = this.now + BOT_MS;
    this.pub.turnEndsAt = this.deadline;
  }

  private isTarget(seat: unknown): seat is number {
    return Number.isInteger(seat) && this.pub.players.some((p) => p.seat === seat && p.alive);
  }

  private resetTable(): void {
    const players: PublicPlayer[] = SEATS.map((s, seat) => ({
      seat,
      codename: s.codename,
      look: { color: s.color, skin: s.skin },
      alive: true,
      revealedRole: null,
      eliminatedBy: null,
    }));
    this.pub = {
      roomCode: 'PRACTICE',
      phase: 'intro',
      dayNumber: 1,
      statusReportsRemaining: 0,
      statusVote: null,
      latestStatusReport: null,
      players,
      phaseEndsAt: null,
      currentSpeakerSeat: null,
      turnEndsAt: null,
      upcomingSpeakers: [],
      discussionRound: 1,
      blackoutRound: 0,
      icebreaker: null,
      challenge: null,
      challengesUsed: [],
      lastReveal: null,
      reviewing: false,
      voteCandidateSeat: null,
      hands: [],
      handsUp: false,
      suspects: [],
      accusationsRevealed: false,
      winner: null,
      accusationResult: null,
      voteResult: null,
      config: practiceConfig(),
      serverNow: this.now,
    };
    this.priv = {
      yourSeat: TUTORIAL_YOU,
      role: 'hunter',
      partnerCount: 0,
      blackoutPartners: [],
      examinations: [],
      submitted: false,
      sentText: null,
      yourAccusations: [],
      yourVote: null,
      statusVoteRaised: false,
      blackoutTarget: null,
      isMastermind: false,
      blackoutMastermindSeat: null,
      blackoutSignals: [],
      challengeRaised: false,
      challengeChoice: null,
      canAct: true,
    };
  }

  private speaking(seat: number, phase: Phase): void {
    this.pub.phase = phase;
    this.pub.currentSpeakerSeat = seat;
    this.pub.turnEndsAt = this.now + BOT_MS;
    // Everyone after this speaker, in seat order: the whole table by day, only the accused in a trial.
    const order = phase === 'day_trial' ? this.pub.suspects : this.pub.players.map((p) => p.seat);
    this.pub.upcomingSpeakers = order.filter((s) => s > seat);
    this.priv.submitted = false;
    this.priv.sentText = null;
  }

  private reveal(seat: number, text: string | null): void {
    this.now += 1;
    this.pub.lastReveal = { seat, text, at: this.now, blocked: false, passed: false, pointAt: null };
    this.pub.currentSpeakerSeat = null;
    this.pub.turnEndsAt = null;
  }

  private enter(step: TutorialStep): void {
    const pub = this.pub;
    const priv = this.priv;
    this.step = step;
    this.now += 1;
    this.running = false;
    this.paused = false;
    this.reacted = false;
    priv.canAct = true;
    pub.phaseEndsAt = null;
    switch (step) {
      case 'icebreaker':
        // The question stays up through message_result; Ash's turn waits until the speaker card starts it.
        pub.icebreaker = { question: TUTORIAL_ICEBREAKER };
        pub.discussionRound = 0;
        this.speaking(0, 'day_discussion');
        break;
      case 'speaker':
        this.speaking(0, 'day_discussion');
        break;
      case 'reactions':
        this.speaking(1, 'day_discussion');
        break;
      case 'compose':
        // Birch answers before you, so the reactions to Ash's answer clear.
        this.reveal(1, BIRCH_ANSWER);
        this.speaking(TUTORIAL_YOU, 'day_discussion');
        break;
      case 'message_result':
        // The round goes on with Dune answering.
        this.reveal(TUTORIAL_YOU, priv.sentText);
        this.speaking(3, 'day_discussion');
        break;
      case 'accuse':
        // The rest of the answers and the discussion after them are skipped.
        pub.phase = 'day_accuse';
        pub.lastReveal = null;
        pub.icebreaker = null;
        pub.discussionRound = 1;
        pub.currentSpeakerSeat = null;
        pub.turnEndsAt = null;
        pub.upcomingSpeakers = [];
        break;
      case 'accusation_result': {
        const ballots: number[][] = [[1], [2], [...priv.yourAccusations], [1, 2], [2], []];
        const tallies: AccusationTally[] = pub.players.map((p) => {
          const accusers = ballots.flatMap((targets, voter) => (targets.includes(p.seat) ? [voter] : []));
          return { seat: p.seat, accusers, eligible: 5, onTrial: accusers.length >= 3 };
        });
        const suspects = tallies.filter((t) => t.onTrial).map((t) => t.seat);
        pub.suspects = suspects;
        pub.accusationResult = { tallies, suspects: [...suspects] };
        pub.accusationsRevealed = true;
        break;
      }
      case 'defence_intro':
        this.speaking(1, 'day_trial');
        break;
      case 'defence':
        this.speaking(TUTORIAL_YOU, 'day_trial');
        break;
      case 'vote':
        pub.phase = 'day_vote';
        pub.lastReveal = null;
        pub.voteCandidateSeat = 1;
        this.answeredVote = false;
        break;
      case 'hands': {
        pub.handsUp = true;
        const voters = priv.yourVote === 1 ? [0, TUTORIAL_YOU, 3] : [0, 3];
        pub.hands = [{ seat: 1, voters }];
        break;
      }
      case 'vote_self':
        pub.voteCandidateSeat = TUTORIAL_YOU;
        pub.handsUp = false;
        break;
      case 'verdict': {
        pub.phase = 'day_result';
        pub.voteCandidateSeat = null;
        pub.hands = [...pub.hands, { seat: TUTORIAL_YOU, voters: [1, 4] }];
        const targets = [1, 2, priv.yourVote, 1, 2, null];
        const eliminatedSeat = priv.yourVote === 1 ? 1 : null;
        pub.voteResult = {
          votes: targets.map((targetSeat, voterSeat) => ({ voterSeat, targetSeat })),
          eliminatedSeat,
          tie: eliminatedSeat === null,
        };
        const out = pub.players.find((p) => p.seat === eliminatedSeat);
        if (out !== undefined) {
          out.alive = false;
          out.eliminatedBy = 'vote';
        }
        break;
      }
      case 'guardian':
      case 'infiltrator':
        pub.phase = 'blackout';
        pub.blackoutRound = 1;
        break;
      case 'guardian_result':
      case 'infiltrator_result':
        pub.phase = 'lights_on';
        priv.blackoutPartners = [];
        priv.blackoutMastermindSeat = null;
        priv.blackoutSignals = [];
        break;
      default:
        break;
    }
    if (RUN_STEPS.has(step)) {
      this.running = true;
      this.deadline = this.now + BOT_MS;
      if (pub.phase === 'blackout') {
        pub.phaseEndsAt = this.deadline;
        priv.canAct = false;
      } else {
        pub.turnEndsAt = this.deadline;
      }
    }
    this.remember();
  }
}
