// Challenges (02-rules-engine task 8.7). Covers ENG-CHAL-01 to ENG-CHAL-12, ENG-RULE-07 (an AI raises a
// hand only when the message names it), ENG-AI-04 (the Brain challenge and grant contexts), ENG-TRANS-01
// (the challenge Transcript lines), and ENG-PRIV-03 (early hands and the holder's choice stay private).
// The call-start safeguard (ENG-LIFE-07, ENG-AI-06) is at the end of the file.
//
// Offline: the fake clock and recording host from the game driver, scripted Brains and scripted moderators.
// No Math.random and no Date.now.
//
// Timeline at pauseScale 1 with icebreaker off, `turnSeconds` 10 and `challengeSeconds` 10, and status reports on (they are
// off by default). Day 1 never holds the status vote (build/03 section 5), so the first discussion turn opens when the
// 10 s intro ends, at DISCUSSION_AT = 10,000 ms.
// A message sent 1 s into a turn is revealed at the turn's end, and that reveal starts the challenge call. The
// call is CHALLENGE_CALL_SECONDS (6 s), the grant is CHALLENGE_GRANT_SECONDS (6 s), and a challenge answer lasts
// `challengeSeconds`. Day 1 orders speakers by ascending seat, so the first holder is the lowest living seat, the
// next speaker is the second, and so on.

import { afterEach, describe, expect, it } from 'vitest';
import type { Game } from '../../src/server/game.js';
import { speakingOrder } from '../../src/server/logic.js';
import type { Moderator } from '../../src/server/agents/contract.js';
import { createScriptedModerator } from '../helpers/scripted-moderator.js';
import {
  scriptedBrainFactory,
  type ScriptedBehaviors,
  type ScriptedBrainFactory,
  type ScriptedBrainHandle,
} from '../helpers/scripted-brain.js';
import { DEFAULT_START_MS, createGame, type GameDriver } from '../helpers/game-driver.js';
import { settle } from '../helpers/fake-clock.js';
import type { GameConfig, PrivateState, PublicState, ServerMessage } from '../../src/shared/protocol.js';
import { codenameOf, humanSeatsOf, killSeats, narrationsOf, noticesOf, seatAt } from '../helpers/engine-fixtures.js';

/** One regular discussion turn (turnSeconds 10). */
const TURN_MS = 10_000;
/** The first discussion turn opens at this offset from the start. */
const DISCUSSION_AT = 10_000;
/** CHALLENGE_CALL_SECONDS and CHALLENGE_GRANT_SECONDS, in milliseconds. */
const CALL_MS = 6_000;
const GRANT_MS = 6_000;
/** The budget of an AI challenge answer: the 6 s call minus min(300 ms, 10 %), which is 300 ms. */
const CALL_BUDGET_MS = 5_700;
/** The challenge answer length, which is `challengeSeconds` (10). */
const ANSWER_MS = 10_000;
/** The warn notice of a second challenge request (ENG-CHAL-11). */
const CHALLENGE_USED = 'You have had your challenge today. Each player gets one a day.';

type StateMessage = Extract<ServerMessage, { t: 'state' }>;

const drivers: GameDriver[] = [];

afterEach(() => {
  for (const driver of drivers.splice(0)) {
    driver.game.abort();
    // Every frame the Game sent must pass the wire schema (ENG-LIFE-08, ENG-TRANS-01).
    driver.host.assertNoSchemaErrors();
  }
});

// ---------------------------------------------------------------------------
// Fixtures local to this file
// ---------------------------------------------------------------------------

/** Marks seats dead through the private table before the game starts, as the other engine tests do. */
/** AI behaviors that stay quiet by default: no speech and no status hand. A test adds what it needs. */
function quietAi(extra: ScriptedBehaviors = {}): ScriptedBrainFactory {
  return scriptedBrainFactory({
    behaviors: { speak: () => ({ text: null }), statusVote: () => false, ...extra },
  });
}

interface Setup {
  seed: number;
  ais?: number;
  config?: Partial<GameConfig>;
  ai?: ScriptedBrainFactory;
  moderator?: Moderator;
  /** The seats to kill before the game starts, given the driver. */
  kill?: (driver: GameDriver) => number[];
}

/** One driver with four humans, two AI by default, and 10 s turns. The Game is not started. */
function build(options: Setup): GameDriver {
  const ai = options.ai ?? quietAi();
  const driver = createGame({
    mode: 'ai',
    humans: 4,
    ais: options.ais ?? 2,
    seed: options.seed,
    brain: ai.factory,
    ...(options.moderator === undefined ? {} : { moderator: options.moderator }),
    config: {
      statusReports: true,
      icebreaker: false,
      turnSeconds: 10,
      discussionRounds: 1,
      challengeSeconds: 10,
      ...options.config,
    },
  });
  drivers.push(driver);
  killSeats(driver.game, options.kill?.(driver) ?? []);
  return driver;
}

/** The scripted Brain of an AI seat, from the factory's records. */
function brainFor(ai: ScriptedBrainFactory, seat: number): ScriptedBrainHandle {
  const index = ai.received.findIndex((entry) => entry.identity.seat === seat);
  const handle = ai.brains[index];
  if (handle === undefined) {
    throw new Error(`no Brain for seat ${seat}`);
  }
  return handle;
}

/** Starts the game and advances to the first discussion turn. Returns the speakers in order, holder first. */
async function openDiscussion(driver: GameDriver): Promise<number[]> {
  driver.run();
  await driver.advanceToPhase('day_discussion');
  expect(driver.clock.now()).toBe(DEFAULT_START_MS + DISCUSSION_AT);
  const snapshot = driver.game.snapshot();
  const holder = snapshot.turn?.speakerSeat;
  if (holder === undefined) {
    throw new Error('the first discussion turn did not open');
  }
  return [holder, ...snapshot.upcomingSpeakers];
}

/** Advances the clock to `offsetMs` after the start of the game. */
async function at(driver: GameDriver, offsetMs: number): Promise<void> {
  await driver.clock.advanceTo(DEFAULT_START_MS + offsetMs);
}

function say(driver: GameDriver, seat: number, text: string): void {
  driver.sendAs(seat, { t: 'say', text });
}

function raise(driver: GameDriver, seat: number, raised = true): void {
  driver.sendAs(seat, { t: 'challenge', raised });
}

function grant(driver: GameDriver, seat: number, to: number | null): void {
  driver.sendAs(seat, { t: 'grant', seat: to });
}

/** The public state the first member last received. Every member gets the same public part. */
function publicNow(driver: GameDriver): PublicState {
  const [first] = driver.host.members();
  if (first === undefined) {
    throw new Error('the room has no members');
  }
  const last = driver.host.messagesTo(first, 'state').at(-1);
  if (last === undefined) {
    throw new Error('no state was sent');
  }
  return last.pub;
}

/** The private state a seat last received. */
function privateOf(driver: GameDriver, seat: number): PrivateState {
  const memberId = driver.humanBySeat.get(seat);
  if (memberId === null || memberId === undefined) {
    throw new Error(`seat ${seat} is an AI seat`);
  }
  const last = driver.host.messagesTo(memberId, 'state').at(-1);
  if (last === undefined) {
    throw new Error(`seat ${seat} has no state`);
  }
  return last.priv;
}

/** The number of state messages each member has received so far. */
function stateCounts(driver: GameDriver): Map<string, number> {
  const counts = new Map<string, number>();
  for (const memberId of driver.host.members()) {
    counts.set(memberId, driver.host.messagesTo(memberId, 'state').length);
  }
  return counts;
}

/** The members whose state count rose between two readings, sorted. */
function changedRecipients(before: Map<string, number>, after: Map<string, number>): string[] {
  return [...after]
    .filter(([memberId, count]) => count > (before.get(memberId) ?? 0))
    .map(([memberId]) => memberId)
    .sort();
}

/** The Transcript text as the given seat sees it. */
function transcriptFor(driver: GameDriver, seat: number): string {
  return driver.game['log'].renderFor(seat);
}

/** The reveals a member received, in order. `challengeTo` is present only on a challenge answer. */
function revealsTo(driver: GameDriver, memberId: string): { seat: number; challengeTo?: number }[] {
  return driver.host.messagesTo(memberId, 'reveal').map((message) => {
    const entry: { seat: number; challengeTo?: number } = { seat: message.reveal.seat };
    if (message.reveal.challengeTo !== undefined) {
      entry.challengeTo = message.reveal.challengeTo;
    }
    return entry;
  });
}

/** True when any state shows a challenge choice (ENG-PRIV-03). Used on the messages of everyone but the holder. */
function choiceShown(states: readonly StateMessage[]): boolean {
  return states.some((state) => state.priv.challengeChoice !== null);
}

/** True when any state shows raised hands before the grant publishes them. */
function handsShownDuringCall(states: readonly StateMessage[]): boolean {
  return states.some(
    (state) => state.pub.challenge !== null && state.pub.challenge.stage === 'call' && state.pub.challenge.hands.length > 0,
  );
}

// ---------------------------------------------------------------------------
// ENG-CHAL-01: when a challenge runs
// ---------------------------------------------------------------------------

describe('ENG-CHAL-01: a challenge follows a revealed discussion message only', () => {
  it('ENG-CHAL-01: a revealed message with an eligible player opens the call at the reveal', async () => {
    const driver = build({ seed: 41, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const holder = seatAt(order, 0);
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);

    expect(driver.game.snapshot().lastReveal?.text).toBe('hello there');
    expect(driver.game.snapshot().challenge).toMatchObject({ stage: 'call', holderSeat: holder });
    expect(publicNow(driver).phaseEndsAt).toBe(DEFAULT_START_MS + 20_000 + CALL_MS);
  });

  it('ENG-CHAL-01: a silent message opens no call, and the next turn opens at the reveal', async () => {
    const driver = build({ seed: 41, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    await at(driver, 20_000);

    expect(driver.game.snapshot().lastReveal?.passed).toBe(true);
    expect(driver.game.snapshot().challenge).toBeNull();
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(seatAt(order, 1));
  });

  it('ENG-CHAL-01: a message the Narrator strikes opens no call', async () => {
    const moderator = createScriptedModerator({ kind: 'block', reason: 'Too loud' }).moderator;
    const driver = build({ seed: 41, kill: (d) => [...d.aiSeats], moderator });
    const order = await openDiscussion(driver);
    say(driver, seatAt(order, 0), 'Hello there');
    await at(driver, 20_000);

    expect(driver.game.snapshot().lastReveal?.blocked).toBe(true);
    expect(driver.game.snapshot().challenge).toBeNull();
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(seatAt(order, 1));
  });

  it('ENG-CHAL-01: with challenges off, a revealed message opens no call', async () => {
    const driver = build({ seed: 41, kill: (d) => [...d.aiSeats], config: { challenges: false } });
    const order = await openDiscussion(driver);
    say(driver, seatAt(order, 0), 'Hello there');
    await at(driver, 20_000);

    expect(driver.game.snapshot().lastReveal?.text).toBe('hello there');
    expect(driver.game.snapshot().challenge).toBeNull();
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(seatAt(order, 1));
  });

  it('ENG-CHAL-01: when no player is eligible, a revealed message opens no call', async () => {
    // Only the holder and the next speaker stay alive. The next speaker is never eligible, so nobody is.
    const driver = build({ seed: 41, kill: (d) => [...d.aiSeats, ...humanSeatsOf(d.game).slice(2)] });
    const order = await openDiscussion(driver);
    say(driver, seatAt(order, 0), 'Hello there');
    await at(driver, 20_000);

    expect(driver.game.snapshot().challenge).toBeNull();
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(seatAt(order, 1));
  });
});

// ---------------------------------------------------------------------------
// ENG-CHAL-02: eligibility
// ---------------------------------------------------------------------------

describe('ENG-CHAL-02: eligibility excludes the holder, the next speaker, and the dead', () => {
  it('ENG-CHAL-02: in the call only the other living players who are not next can hold hands', async () => {
    const driver = build({ seed: 42, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third, fourth] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);

    raise(driver, holder);
    raise(driver, next);
    raise(driver, third);
    raise(driver, fourth);
    await at(driver, 25_000);
    expect(driver.game.snapshot().challenge?.raisedSeats).toEqual([third, fourth]);
    await at(driver, 26_000);
    expect(publicNow(driver).challenge?.hands).toEqual([third, fourth]);
  });

  it('ENG-CHAL-02: a dead player is not eligible, while a living player in the same call is', async () => {
    const driver = build({ seed: 42, kill: (d) => [...d.aiSeats, ...humanSeatsOf(d.game).slice(3)] });
    const order = await openDiscussion(driver);
    const [holder, , third] = [0, 1, 2].map((i) => seatAt(order, i));
    const dead = humanSeatsOf(driver.game)[3];
    if (dead === undefined) throw new Error('the fourth human seat is needed');
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);

    raise(driver, dead);
    raise(driver, third);
    await at(driver, 25_000);
    expect(driver.game.snapshot().challenge?.raisedSeats).toEqual([third]);
  });

  it("ENG-CHAL-02: on the day's last turn nobody is the next speaker, so every other living player may raise", async () => {
    const driver = build({ seed: 43, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [first, second, third, last] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    // The first three turns pass in silence, so the last turn is the one under test.
    await at(driver, DISCUSSION_AT + 3 * TURN_MS + 1_000);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(last);
    say(driver, last, 'Last word');
    await at(driver, DISCUSSION_AT + 4 * TURN_MS);

    expect(driver.game.snapshot().challenge?.stage).toBe('call');
    raise(driver, last);
    raise(driver, second);
    raise(driver, first);
    raise(driver, third);
    await at(driver, DISCUSSION_AT + 4 * TURN_MS + 1_000);
    // The holder's own hand is ignored. The seat that was next on the first turn is eligible here.
    expect(driver.game.snapshot().challenge?.raisedSeats).toEqual([first, second, third]);
  });
});

// ---------------------------------------------------------------------------
// ENG-CHAL-03: early hands
// ---------------------------------------------------------------------------

describe('ENG-CHAL-03: early hands are private and carried into the call', () => {
  it('ENG-CHAL-03: an early hand reaches only its owner, and the other members receive no state change', async () => {
    const driver = build({ seed: 44, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third, fourth] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 12_000);

    const before = stateCounts(driver);
    raise(driver, fourth);
    const after = stateCounts(driver);
    expect(changedRecipients(before, after)).toEqual([driver.humanBySeat.get(fourth) ?? '']);
    expect(privateOf(driver, fourth).challengeRaised).toBe(true);
    expect(privateOf(driver, third).challengeRaised).toBe(false);
    expect(privateOf(driver, next).challengeRaised).toBe(false);
    expect(publicNow(driver).challenge).toBeNull();

    // Control: a change that reached every member is what the recipient check above would report.
    const broadcast = new Map([...before].map(([memberId, count]) => [memberId, count + 1] as const));
    expect(changedRecipients(before, broadcast)).toEqual([...before.keys()].sort());
  });

  it('ENG-CHAL-03: an early hand is carried into the call, and a hand lowered before the call is not', async () => {
    const driver = build({ seed: 44, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, , third, fourth] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 12_000);
    raise(driver, fourth);
    raise(driver, third);
    raise(driver, third, false);
    await at(driver, 20_000);

    expect(driver.game.snapshot().challenge?.raisedSeats).toEqual([fourth]);
    expect(driver.game.snapshot().earlyChallengeHands).toEqual([]);
    expect(privateOf(driver, fourth).challengeRaised).toBe(true);
    expect(privateOf(driver, third).challengeRaised).toBe(false);
    expect(publicNow(driver).challenge?.hands).toEqual([]);
  });

  it('ENG-CHAL-03: the early hands are cleared when the next turn opens', async () => {
    const driver = build({ seed: 44, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, , fourth] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 12_000);
    raise(driver, fourth);
    // The hand is carried into the call. The holder keeps the floor, so the next turn opens at the grant end.
    await at(driver, 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);
    expect(driver.game.snapshot().earlyChallengeHands).toEqual([]);
    expect(privateOf(driver, fourth).challengeRaised).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// ENG-CHAL-04: the call, and a silent end
// ---------------------------------------------------------------------------

describe('ENG-CHAL-04: the call lasts six seconds and ends silently with no hand', () => {
  it('ENG-CHAL-04: a call with no hand ends silently at its end, with no narration or Transcript line', async () => {
    const driver = build({ seed: 45, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const holder = seatAt(order, 0);
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    expect(driver.game.snapshot().challenge).toMatchObject({ stage: 'call', endsAt: DEFAULT_START_MS + 26_000 });

    await at(driver, 25_999);
    expect(driver.game.snapshot().challenge?.stage).toBe('call');
    await at(driver, 26_000);

    expect(driver.game.snapshot().challenge).toBeNull();
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(seatAt(order, 1));
    expect(transcriptFor(driver, holder)).not.toContain('to challenge');
    expect(transcriptFor(driver, holder)).not.toContain('kept the floor');
  });

  it('ENG-CHAL-04 contrast: a call with a hand up opens the grant at the same end instead', async () => {
    const driver = build({ seed: 45, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    say(driver, seatAt(order, 0), 'Hello there');
    await at(driver, 20_000);
    raise(driver, seatAt(order, 2));
    await at(driver, 26_000);

    expect(driver.game.snapshot().challenge).toMatchObject({ stage: 'grant', holderSeat: seatAt(order, 0) });
    expect(driver.game.snapshot().turn).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ENG-RULE-07 and ENG-AI-04: AI hands and the Brain challenge context
// ---------------------------------------------------------------------------

/** The speaking order of the day when every seat is alive. A human opens, as the AI are in disguise (build/19). */
function fullOrder(driver: GameDriver): number[] {
  return speakingOrder(
    driver.game.snapshot().seats.map((seat) => seat.seat),
    1,
    (seat) => !driver.aiSeats.includes(seat),
  );
}

/**
 * Finds a turn for an AI challenge. The holder is a human at position k with a human next speaker (`twoHumans`
 * adds a human speaker after that too). The AI is neither the holder nor the next speaker (and, with `twoHumans`,
 * not the speaker after the next either). Every seat is alive. Earlier turns pass in silence, so the holder's turn
 * opens at DISCUSSION_AT + k × TURN_MS.
 */
function aiTurns(driver: GameDriver, twoHumans: boolean): { k: number; holder: number; next: number; ai: number } {
  const order = fullOrder(driver);
  const humans = new Set(humanSeatsOf(driver.game));
  for (let k = 0; k + 1 < order.length; k += 1) {
    const holder = seatAt(order, k);
    const next = seatAt(order, k + 1);
    const after = order[k + 2] ?? -1;
    if (!humans.has(holder) || (twoHumans && !humans.has(next))) {
      continue;
    }
    const ai = driver.aiSeats.find(
      (seat) => seat !== holder && seat !== next && (!twoHumans || seat !== after),
    );
    if (ai !== undefined) {
      return { k, holder, next, ai };
    }
  }
  throw new Error('no human holder has an eligible AI in this table');
}

describe('ENG-RULE-07 and ENG-AI-04: an AI raises a hand only when the message names it', () => {
  it('ENG-RULE-07: a message that names an eligible AI calls it once with the call budget and raises its hand', async () => {
    const ai = quietAi();
    const driver = build({ seed: 51, ai });
    const { k, holder, ai: eligibleAi } = aiTurns(driver, false);
    driver.run();
    await driver.advanceToPhase('day_discussion');
    await at(driver, DISCUSSION_AT + k * TURN_MS + 1_000);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(holder);
    const text = `I think ${codenameOf(driver.game, eligibleAi)} did it`;
    say(driver, holder, text);
    await at(driver, DISCUSSION_AT + (k + 1) * TURN_MS);
    await settle();

    const calls = brainFor(ai, eligibleAi).calls.filter((call) => call.method === 'challenge');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.budgetMs).toBe(CALL_BUDGET_MS);
    expect(calls[0]?.ctx).toMatchObject({
      speaker: codenameOf(driver.game, holder),
      message: text.toLowerCase(),
      seconds: 6,
    });
    expect(driver.game.snapshot().challenge?.raisedSeats).toEqual([eligibleAi]);
  });

  it('ENG-RULE-07 contrast: a message that names nobody starts no AI challenge call and raises no AI hand', async () => {
    const ai = quietAi();
    const driver = build({ seed: 51, ai });
    const { k, holder, ai: eligibleAi } = aiTurns(driver, false);
    driver.run();
    await driver.advanceToPhase('day_discussion');
    await at(driver, DISCUSSION_AT + k * TURN_MS + 1_000);
    say(driver, holder, 'Nothing to see here');
    await at(driver, DISCUSSION_AT + (k + 1) * TURN_MS + 1_000);
    await settle();

    expect(brainFor(ai, eligibleAi).calls.filter((call) => call.method === 'challenge')).toHaveLength(0);
    expect(driver.game.snapshot().challenge?.raisedSeats).toEqual([]);
  });
});
// ---------------------------------------------------------------------------
// ENG-CHAL-05 and ENG-CHAL-12: the grant, publication, and the private choice
// ---------------------------------------------------------------------------

describe('ENG-CHAL-05: the grant publishes every raised hand together, in ascending seat order', () => {
  it('ENG-CHAL-05: the hands are published in one grant state, sorted, and not during the call', async () => {
    const driver = build({ seed: 46, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, , third, fourth] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    const holderId = driver.humanBySeat.get(holder) ?? '';
    say(driver, holder, 'Hello there');
    await at(driver, 12_000);
    raise(driver, fourth);
    await at(driver, 21_000);
    raise(driver, third);
    await at(driver, 25_000);
    expect(handsShownDuringCall(driver.host.messagesTo(holderId, 'state'))).toBe(false);

    await at(driver, 26_000);
    const grantStates = driver.host.messagesTo(holderId, 'state').filter((state) => state.pub.challenge?.stage === 'grant');
    expect(grantStates).toHaveLength(1);
    expect(grantStates[0]?.pub.challenge?.hands).toEqual([third, fourth]);
  });

  it('ENG-CHAL-05 control: a call state that shows a hand before the grant is what the check above flags', async () => {
    const driver = build({ seed: 46, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    say(driver, seatAt(order, 0), 'Hello there');
    await at(driver, 20_000);
    const real = publicNow(driver);
    if (real.challenge === null) throw new Error('the call should be open');
    const leaked: StateMessage = {
      t: 'state',
      pub: { ...real, challenge: { ...real.challenge, hands: [seatAt(order, 2)] } },
      priv: privateOf(driver, seatAt(order, 0)),
    };
    expect(handsShownDuringCall([leaked])).toBe(true);
  });
});

describe('ENG-CHAL-05 and ENG-CHAL-12: the holder choice stays private until the grant closes', () => {
  it('ENG-CHAL-05: the holder sees its own choice, nobody else does, and the grant runs its full length', async () => {
    const driver = build({ seed: 47, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third, fourth] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    raise(driver, third);
    await at(driver, 26_000);
    expect(publicNow(driver).phaseEndsAt).toBe(DEFAULT_START_MS + 26_000 + GRANT_MS);

    grant(driver, holder, third);
    await at(driver, 28_000);
    expect(privateOf(driver, holder).challengeChoice).toBe(third);
    for (const seat of [next, third, fourth]) {
      expect(privateOf(driver, seat).challengeChoice).toBeNull();
    }
    for (const seat of [next, third, fourth]) {
      const memberId = driver.humanBySeat.get(seat) ?? '';
      expect(choiceShown(driver.host.messagesTo(memberId, 'state'))).toBe(false);
    }
    // Still open: the answer has not started, and the choice has not been published.
    await at(driver, 31_999);
    expect(driver.game.snapshot().turn).toBeNull();
    expect(driver.game.snapshot().challenge?.stage).toBe('grant');

    // The window closes at the grant end. Only then does the answer turn open for the picked hand.
    await at(driver, 32_000);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(third);
    expect(driver.game.snapshot().challenge?.stage).toBe('speaking');
  });

  it('ENG-PRIV-03 control: a state that shows the holder choice to another member is what the check above flags', async () => {
    const driver = build({ seed: 47, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const holder = seatAt(order, 0);
    const other = seatAt(order, 1);
    const leaked: StateMessage = {
      t: 'state',
      pub: publicNow(driver),
      priv: { ...privateOf(driver, other), challengeChoice: seatAt(order, 2) },
    };
    expect(choiceShown([leaked])).toBe(true);
    expect(holder).not.toBe(other);
  });
});

// ---------------------------------------------------------------------------
// ENG-CHAL-06, 07: resolution and the keep path
// ---------------------------------------------------------------------------

describe('ENG-CHAL-06 and ENG-CHAL-07: a human holder keeps the floor by default', () => {
  it('ENG-CHAL-07: a human who never chooses keeps the floor, with the announcement and Transcript line', async () => {
    const driver = build({ seed: 48, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third, fourth] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 12_000);
    raise(driver, fourth);
    raise(driver, third);
    await at(driver, 32_000);

    const holderName = codenameOf(driver.game, holder);
    const thirdName = codenameOf(driver.game, third);
    const fourthName = codenameOf(driver.game, fourth);
    const nextId = driver.humanBySeat.get(next) ?? '';
    const keep = narrationsOf(driver.host, nextId).filter((line) => /keeps the floor|refuses the challenge/.test(line.text));
    expect(keep).toHaveLength(1);
    expect(keep[0]?.kind).toBe('info');
    expect(keep[0]?.text).toMatch(
      new RegExp(
        `^${holderName} (keeps the floor\\. ${thirdName} and ${fourthName} will have to wait for their turns\\.|refuses the challenge\\. The table moves on\\.)$`,
      ),
    );
    expect(transcriptFor(driver, next)).toContain(
      `  ${thirdName} and ${fourthName} raised their hands to challenge ${holderName}. ${holderName} kept the floor.`,
    );
    // The announcement is not logged, so the Transcript has no `Narrator:` line for it.
    expect(transcriptFor(driver, next)).not.toContain(`Narrator: ${keep[0]?.text ?? ''}`);
    expect(driver.game.snapshot().challengesUsed).toEqual([]);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);
  });

  it('ENG-CHAL-06 contrast: a grant that names a seat which did not raise a hand is ignored, so the holder keeps', async () => {
    const driver = build({ seed: 48, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    raise(driver, third);
    await at(driver, 26_000);
    grant(driver, holder, next);
    await at(driver, 28_000);
    expect(privateOf(driver, holder).challengeChoice).toBeNull();
    await at(driver, 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);
    expect(driver.game.snapshot().challengesUsed).toEqual([]);
  });

  it('ENG-CHAL-07 contrast: a grant of a raised hand spends the challenger allowance, and keeping does not', async () => {
    const driver = build({ seed: 48, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, , third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    raise(driver, third);
    await at(driver, 26_000);
    grant(driver, holder, third);
    await at(driver, 32_000);

    expect(driver.game.snapshot().challengesUsed).toEqual([third]);
  });

  it('ENG-CHAL-06: a valid choice followed by an invalid grant keeps the valid choice, and the challenger gets the floor', async () => {
    const driver = build({ seed: 48, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    raise(driver, third);
    await at(driver, 26_000);
    grant(driver, holder, third);
    await at(driver, 28_000);
    // `next` did not raise a hand, so this grant is invalid. It is ignored and does not replace the choice.
    grant(driver, holder, next);
    await at(driver, 30_000);
    expect(privateOf(driver, holder).challengeChoice).toBe(third);
    await at(driver, 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(third);
    expect(driver.game.snapshot().challengesUsed).toEqual([third]);
  });

  it('ENG-CHAL-06: a valid choice followed by an explicit null keeps the floor, and announces challengeKept', async () => {
    const driver = build({ seed: 48, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    raise(driver, third);
    await at(driver, 26_000);
    grant(driver, holder, third);
    await at(driver, 27_000);
    expect(privateOf(driver, holder).challengeChoice).toBe(third);
    // An explicit null is a valid choice, so it replaces the earlier valid choice. The wire shows it as 'keep'.
    grant(driver, holder, null);
    await at(driver, 28_000);
    expect(privateOf(driver, holder).challengeChoice).toBe('keep');
    await at(driver, 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);
    expect(driver.game.snapshot().challengesUsed).toEqual([]);
    const kept = narrationsOf(driver.host, driver.humanBySeat.get(next) ?? '').filter((line) =>
      /keeps the floor|refuses the challenge/.test(line.text),
    );
    expect(kept).toHaveLength(1);
    expect(kept[0]?.kind).toBe('info');
    expect(transcriptFor(driver, next)).toContain(
      `  ${codenameOf(driver.game, third)} raised a hand to challenge ${codenameOf(driver.game, holder)}. ${codenameOf(driver.game, holder)} kept the floor.`,
    );
  });

  it('ENG-CHAL-06 contrast: the same valid choice without the null grants the floor to the raised hand', async () => {
    const driver = build({ seed: 48, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, , third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    raise(driver, third);
    await at(driver, 26_000);
    grant(driver, holder, third);
    await at(driver, 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(third);
    expect(driver.game.snapshot().challengesUsed).toEqual([third]);
  });

  it('ENG-CHAL-06: a valid choice whose seat dies before the grant closes keeps the floor, with no answer turn for it', async () => {
    const driver = build({ seed: 48, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    raise(driver, third);
    await at(driver, 26_000);
    grant(driver, holder, third);
    await at(driver, 28_000);
    // The chosen challenger dies during the grant window, so the accepted choice is no longer a living hand.
    killSeats(driver.game, [third]);
    await at(driver, 32_000);

    expect(driver.game.snapshot().challenge).toBeNull();
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);
    expect(driver.game.snapshot().challengesUsed).toEqual([]);
    const holderId = driver.humanBySeat.get(holder) ?? '';
    expect(revealsTo(driver, holderId).some((reveal) => reveal.challengeTo !== undefined)).toBe(false);
    const kept = narrationsOf(driver.host, driver.humanBySeat.get(next) ?? '').filter((line) =>
      /keeps the floor|refuses the challenge/.test(line.text),
    );
    expect(kept).toHaveLength(1);
  });

  it('ENG-CHAL-06 contrast: the same valid choice with the chosen challenger still alive grants the floor to it', async () => {
    const driver = build({ seed: 48, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, next, third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 20_000);
    raise(driver, third);
    await at(driver, 26_000);
    grant(driver, holder, third);
    await at(driver, 28_000);
    await at(driver, 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(third);
    expect(driver.game.snapshot().challenge).toMatchObject({ stage: 'speaking', challengerSeat: third });
    expect(driver.game.snapshot().challengesUsed).toEqual([third]);
  });
});

// ---------------------------------------------------------------------------
// ENG-CHAL-08, 09: the grant, the answer turn, and the order
// ---------------------------------------------------------------------------

/**
 * A day in which the first holder grants the fourth seat, which raised a hand early. The clock stops at the grant's
 * end, where the answer turn has just opened.
 */
async function grantedDay(seed: number): Promise<{ driver: GameDriver; order: number[] }> {
  const driver = build({ seed, kill: (d) => [...d.aiSeats] });
  const order = await openDiscussion(driver);
  const [holder, , , fourth] = [0, 1, 2, 3].map((i) => seatAt(order, i));
  say(driver, holder, 'Hello there');
  await at(driver, 12_000);
  raise(driver, fourth);
  await at(driver, 27_000);
  grant(driver, holder, fourth);
  await at(driver, 32_000);
  return { driver, order };
}

describe('ENG-CHAL-08 and ENG-CHAL-09: a granted challenger answers, and the order continues from the holder', () => {
  it('ENG-CHAL-08: the grant is announced, the challenger is marked, and one answer turn opens', async () => {
    const { driver, order } = await grantedDay(49);
    const holder = seatAt(order, 0);
    const challenger = seatAt(order, 3);
    const holderName = codenameOf(driver.game, holder);
    const challengerName = codenameOf(driver.game, challenger);

    const granted = narrationsOf(driver.host, driver.humanBySeat.get(seatAt(order, 1)) ?? '').filter((line) =>
      /gives the floor|gets the challenge/.test(line.text),
    );
    expect(granted).toHaveLength(1);
    expect(granted[0]?.kind).toBe('info');
    expect(granted[0]?.text).toMatch(
      new RegExp(
        `^(${holderName} gives the floor to ${challengerName}\\. ${challengerName} has 10 seconds to answer\\.|${challengerName} gets the challenge\\. 10 seconds to answer ${holderName}\\.)$`,
      ),
    );
    expect(transcriptFor(driver, holder)).toContain(
      `  ${challengerName} raised a hand to challenge ${holderName}. ${holderName} gave the floor to ${challengerName}.`,
    );
    expect(driver.game.snapshot().challengesUsed).toEqual([challenger]);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(challenger);
    expect(driver.game.snapshot().turn?.endsAt).toBe(DEFAULT_START_MS + 32_000 + ANSWER_MS);
  });

  it('ENG-CHAL-08: the answer is revealed with challengeTo set to the holder, and logged as a challenge answer', async () => {
    const { driver, order } = await grantedDay(49);
    const holder = seatAt(order, 0);
    const challenger = seatAt(order, 3);
    say(driver, challenger, 'Answer');
    await at(driver, 42_000);

    const answer = revealsTo(driver, driver.humanBySeat.get(holder) ?? '').find((reveal) => reveal.seat === challenger);
    expect(answer).toEqual({ seat: challenger, challengeTo: holder });
    expect(transcriptFor(driver, holder)).toContain(
      `${codenameOf(driver.game, challenger)} (challenge, answering ${codenameOf(driver.game, holder)}): "answer"`,
    );
  });

  it('ENG-CHAL-09: the order continues from the holder, and the challenger keeps its regular turn', async () => {
    const { driver, order } = await grantedDay(49);
    const [holder, next, third, challenger] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    // During the answer, the upcoming speakers start from the holder's place in the order.
    expect(driver.game.snapshot().upcomingSpeakers).toEqual([next, third, challenger]);
    await at(driver, 72_000);

    const revealSeats = revealsTo(driver, driver.humanBySeat.get(holder) ?? '').map((reveal) => reveal.seat);
    expect(revealSeats).toEqual([holder, challenger, next, third, challenger]);
  });
});

// ---------------------------------------------------------------------------
// ENG-CHAL-11: a second challenge in one day
// ---------------------------------------------------------------------------

describe('ENG-CHAL-11: a player given the floor today gets the warn notice and raises no hand', () => {
  it('ENG-CHAL-11: the floored player gets the notice, while another living player hand still counts', async () => {
    const { driver, order } = await grantedDay(49);
    const [holder, next, , floored] = [0, 1, 2, 3].map((i) => seatAt(order, i));
    // The next speaker holds the second challenge. The first holder is eligible there, and the floored seat is not.
    await at(driver, 42_000);
    say(driver, next, 'Second challenge');
    await at(driver, 52_000);
    expect(driver.game.snapshot().challenge).toMatchObject({ stage: 'call', holderSeat: next });

    raise(driver, floored);
    raise(driver, holder);
    await at(driver, 53_000);

    expect(noticesOf(driver.host, driver.humanBySeat.get(floored) ?? '')).toContainEqual({ text: CHALLENGE_USED, level: 'warn' });
    expect(driver.game.snapshot().challenge?.raisedSeats).toEqual([holder]);
    expect(noticesOf(driver.host, driver.humanBySeat.get(holder) ?? '')).not.toContainEqual({ text: CHALLENGE_USED, level: 'warn' });
  });
});

// ---------------------------------------------------------------------------
// ENG-CHAL-06 (AI holder) and ENG-CHAL-12: the AI grant and its fallback
// ---------------------------------------------------------------------------

/** Every subset of `items` with `size` members, in lexicographic order of their positions. */
function subsets(items: readonly number[], size: number): number[][] {
  if (size === 0) {
    return [[]];
  }
  const [first, ...rest] = items;
  if (first === undefined) {
    return [];
  }
  return [...subsets(rest, size - 1).map((subset) => [first, ...subset]), ...subsets(rest, size)];
}

/**
 * A live table with one AI holder, and `humansAlive` humans after it (2 by default). A human always opens the day when
 * the AI are in disguise (build/19), so one more living human opens and passes in silence, and the holder's turn
 * opens `shift` ms later than the first turn. The seat after the holder is the next speaker, and it is never
 * eligible. `named` is the seat after that and `other` the one after, which is -1 when only two humans follow. The
 * other AI and the remaining humans are killed. Seeds from `seed` upwards are tried until such a table exists.
 */
function aiHolderTable(
  seed: number,
  ai: ScriptedBrainFactory,
  humansAlive = 2,
): { driver: GameDriver; holder: number; next: number; named: number; other: number; shift: number } {
  for (let tried = seed; tried < seed + 50; tried += 1) {
    const probe = build({ seed: tried, ai });
    const humans = humanSeatsOf(probe.game);
    for (const holder of probe.aiSeats) {
      for (const pick of subsets(humans, humansAlive + 1)) {
        const order = speakingOrder([...pick, holder], 1, (seat) => seat !== holder);
        if (order[1] === holder) {
          const kill = [
            ...probe.aiSeats.filter((seat) => seat !== holder),
            ...humans.filter((seat) => !pick.includes(seat)),
          ];
          const driver = build({ seed: tried, ai, kill: () => kill });
          return { driver, holder, next: order[2] ?? -1, named: order[3] ?? -1, other: order[4] ?? -1, shift: TURN_MS };
        }
      }
    }
  }
  throw new Error(`no live table with an AI holder from seed ${seed}`);
}

describe('ENG-CHAL-06: an AI holder gives the floor to the first named hand, else keeps it', () => {
  it('ENG-CHAL-06: an unusable AI grant answer gives the floor to the raised hand that the message named', async () => {
    let says = 'Nothing yet';
    const ai = quietAi({ speak: () => ({ text: says }), grant: () => ({ to: 'Nobody here' }) });
    const { driver, holder, next, named, shift } = aiHolderTable(52, ai);
    says = `Hello ${codenameOf(driver.game, named)}`;
    driver.run();
    await driver.advanceToPhase('day_discussion');
    // A human opens and passes; the AI holder's turn opens one turn later.
    await at(driver, shift + DISCUSSION_AT + 1_000);
    raise(driver, next);
    raise(driver, named);
    await at(driver, shift + 20_000);
    expect(driver.game.snapshot().lastReveal?.text).toBe(says.toLowerCase());
    await at(driver, shift + 26_000);
    await settle();
    await at(driver, shift + 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(named);
    expect(transcriptFor(driver, named)).toContain(
      `${codenameOf(driver.game, named)} raised a hand to challenge ${codenameOf(driver.game, holder)}. ${codenameOf(driver.game, holder)} gave the floor to ${codenameOf(driver.game, named)}.`,
    );
    expect(brainFor(ai, holder).calls.filter((call) => call.method === 'grant')[0]?.ctx).toMatchObject({
      message: says.toLowerCase(),
      hands: [codenameOf(driver.game, named)],
    });
  });

  it('ENG-CHAL-06 contrast: an AI whose message names no raised hand keeps the floor, and the Transcript says so', async () => {
    let says = 'Nothing yet';
    const ai = quietAi({ speak: () => ({ text: says }), grant: () => ({ to: 'Nobody here' }) });
    const { driver, holder, next, named, shift } = aiHolderTable(52, ai);
    says = 'Nothing to name';
    driver.run();
    await driver.advanceToPhase('day_discussion');
    // A human opens and passes; the AI holder's turn opens one turn later.
    await at(driver, shift + DISCUSSION_AT + 1_000);
    raise(driver, named);
    await at(driver, shift + 20_000);
    await at(driver, shift + 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);
    expect(transcriptFor(driver, next)).toContain(
      `  ${codenameOf(driver.game, named)} raised a hand to challenge ${codenameOf(driver.game, holder)}. ${codenameOf(driver.game, holder)} kept the floor.`,
    );
  });

  it('ENG-CHAL-12: an AI holder that answers at once still waits out the whole grant window', async () => {
    let says = 'Nothing yet';
    const ai = quietAi({ speak: () => ({ text: says }), grant: () => ({ to: null }) });
    const { driver, holder, next, named, shift } = aiHolderTable(52, ai);
    says = `Hello ${codenameOf(driver.game, named)}`;
    driver.run();
    await driver.advanceToPhase('day_discussion');
    // A human opens and passes; the AI holder's turn opens one turn later.
    await at(driver, shift + DISCUSSION_AT + 1_000);
    raise(driver, named);
    await at(driver, shift + 20_000);
    await at(driver, shift + 26_000);
    await settle();
    // The AI has answered by now, but the window still runs to its end.
    await at(driver, shift + 31_999);
    expect(driver.game.snapshot().challenge?.stage).toBe('grant');
    expect(driver.game.snapshot().turn).toBeNull();
    await at(driver, shift + 32_000);

    expect(brainFor(ai, holder).calls.filter((call) => call.method === 'grant')).toHaveLength(1);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);
  });

  it('ENG-AI-06: with no Audience and a message that names no raised hand, the AI holder keeps the floor at the deadline', async () => {
    let says = 'Nothing yet';
    const ai = quietAi({ speak: () => ({ text: says }), grant: () => ({ to: null }) });
    const { driver, holder, next, named, shift } = aiHolderTable(52, ai);
    says = 'Hmm, not sure';
    driver.run();
    await driver.advanceToPhase('day_discussion');
    // A human opens and passes; the AI holder's turn opens one turn later.
    await at(driver, shift + DISCUSSION_AT + 1_000);
    raise(driver, named);
    await at(driver, shift + 20_000);
    for (const memberId of driver.host.members()) {
      driver.host.setConnected(memberId, false);
    }
    await at(driver, shift + 26_000);
    await settle();
    expect(brainFor(ai, holder).calls.filter((call) => call.method === 'grant')).toHaveLength(0);
    await at(driver, shift + 31_999);
    expect(driver.game.snapshot().challenge?.stage).toBe('grant');
    expect(driver.game.snapshot().turn).toBeNull();
    // No usable answer and no named hand: the floor stays with the holder, and the table moves on.
    await at(driver, shift + 32_000);

    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);
    expect(driver.game.snapshot().challengesUsed).toEqual([]);
    expect(transcriptFor(driver, next)).toContain(
      `  ${codenameOf(driver.game, named)} raised a hand to challenge ${codenameOf(driver.game, holder)}. ${codenameOf(driver.game, holder)} kept the floor.`,
    );
  });

  it('ENG-CHAL-06 contrast: with an Audience, a usable AI grant answer beats the named-hand fallback', async () => {
    let says = 'Nothing yet';
    let answer = '';
    const ai = quietAi({ speak: () => ({ text: says }), grant: () => ({ to: answer }) });
    const { driver, holder, named, other, shift } = aiHolderTable(52, ai, 3);
    says = `Hello ${codenameOf(driver.game, named)}`;
    answer = codenameOf(driver.game, other);
    driver.run();
    await driver.advanceToPhase('day_discussion');
    // A human opens and passes; the AI holder's turn opens one turn later.
    await at(driver, shift + DISCUSSION_AT + 1_000);
    raise(driver, named);
    raise(driver, other);
    await at(driver, shift + 20_000);
    expect(driver.game.snapshot().lastReveal?.text).toBe(says.toLowerCase());
    await at(driver, shift + 26_000);
    await settle();
    await at(driver, shift + 32_000);

    const grantCalls = brainFor(ai, holder).calls.filter((call) => call.method === 'grant');
    expect(grantCalls).toHaveLength(1);
    const handSeats = [named, other].sort((a, b) => a - b);
    expect(grantCalls[0]?.ctx).toMatchObject({
      message: says.toLowerCase(),
      hands: handSeats.map((seat) => codenameOf(driver.game, seat)),
    });
    // The named hand would have won on the fallback. The usable answer names the other hand instead.
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(other);
    expect(driver.game.snapshot().challengesUsed).toEqual([other]);
  });
});

// ---------------------------------------------------------------------------
// ENG-CHAL-10: challenges off
// ---------------------------------------------------------------------------

describe('ENG-CHAL-10: with challenges off there is no call, no challenge message, and no challenge context', () => {
  it('ENG-CHAL-10: challenge and grant messages are ignored, and no state ever shows a challenge', async () => {
    const driver = build({ seed: 53, kill: (d) => [...d.aiSeats], config: { challenges: false } });
    const order = await openDiscussion(driver);
    const [holder, , third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 12_000);
    raise(driver, third);
    expect(privateOf(driver, third).challengeRaised).toBe(false);
    await at(driver, 20_000);
    grant(driver, holder, third);
    await at(driver, 28_000);

    const states = driver.host.messagesTo(driver.humanBySeat.get(holder) ?? '', 'state');
    expect(states.every((state) => state.pub.challenge === null)).toBe(true);
    expect(driver.game.snapshot().challenge).toBeNull();
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(seatAt(order, 1));
  });

  it('ENG-CHAL-10 contrast: the same early raise with challenges on is private to its owner', async () => {
    const driver = build({ seed: 53, kill: (d) => [...d.aiSeats] });
    const order = await openDiscussion(driver);
    const [holder, , third] = [0, 1, 2].map((i) => seatAt(order, i));
    say(driver, holder, 'Hello there');
    await at(driver, 12_000);
    raise(driver, third);
    expect(privateOf(driver, third).challengeRaised).toBe(true);
  });

  it('ENG-CHAL-10: no speak context carries a challenge when challenges are off, while the same game with them on does open a call', async () => {
    const speaking: ScriptedBehaviors = { speak: () => ({ text: 'Hello from the table' }) };

    const off = quietAi(speaking);
    const offDriver = build({ seed: 54, ai: off, config: { challenges: false } });
    offDriver.run();
    await offDriver.advanceToPhase('day_accuse');
    for (const handle of off.brains) {
      for (const call of handle.calls.filter((entry) => entry.method === 'speak')) {
        expect(call.ctx).not.toHaveProperty('challenge');
      }
      expect(handle.calls.filter((entry) => entry.method === 'challenge')).toHaveLength(0);
    }

    const on = quietAi(speaking);
    const onDriver = build({ seed: 54, ai: on });
    onDriver.run();
    await onDriver.advanceToPhase('day_accuse');
    const [first] = onDriver.host.members();
    const seenCall = onDriver.host.messagesTo(first ?? '', 'state').some((state) => state.pub.challenge !== null);
    expect(seenCall).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Call-start safeguard: no Audience starts no call (ENG-LIFE-07, ENG-AI-06)
// ---------------------------------------------------------------------------

describe('ENG-LIFE-07 and ENG-AI-06: with no Audience no challenge call starts, and calls resume at the next window', () => {
  it('ENG-AI-06: with no Audience an AI holder starts no grant call, and the grant window still runs its full length', async () => {
    let says = 'Nothing yet';
    const ai = quietAi({ speak: () => ({ text: says }), grant: () => ({ to: null }) });
    const { driver, holder, named, shift } = aiHolderTable(52, ai);
    says = `Hello ${codenameOf(driver.game, named)}`;
    driver.run();
    await driver.advanceToPhase('day_discussion');
    // A human opens and passes; the AI holder's turn opens one turn later.
    await at(driver, shift + DISCUSSION_AT + 1_000);
    raise(driver, named);
    await at(driver, shift + 21_000);
    for (const memberId of driver.host.members()) {
      driver.host.setConnected(memberId, false);
    }
    // The grant opens at 50 s with nobody connected: its AI call does not start, and the window keeps its clock.
    await at(driver, shift + 26_000);
    await settle();
    expect(brainFor(ai, holder).calls.filter((call) => call.method === 'grant')).toHaveLength(0);
    await at(driver, shift + 31_999);
    expect(driver.game.snapshot().challenge?.stage).toBe('grant');
    expect(driver.game.snapshot().turn).toBeNull();
    // At the window end, with no usable answer, ENG-CHAL-06 gives the floor to the hand the AI's message named.
    await at(driver, shift + 32_000);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(named);
  });

  it('ENG-AI-06: with no Audience the AI hand call does not start, the window still runs its clock, and the next window calls again', async () => {
    const ai = quietAi();
    const driver = build({ seed: 55, ai });
    const { k, holder, next, ai: eligibleAi } = aiTurns(driver, true);
    const holderTurn = DISCUSSION_AT + k * TURN_MS;
    const named = codenameOf(driver.game, eligibleAi);
    driver.run();
    await driver.advanceToPhase('day_discussion');

    // The holder's message is queued while an Audience exists, so the reveal shows the text.
    await at(driver, holderTurn + 1_000);
    say(driver, holder, `Hello ${named}`);
    // The Audience leaves after the queue, so the reveal happens with nobody connected.
    await at(driver, holderTurn + 3_000);
    for (const memberId of driver.host.members()) {
      driver.host.setConnected(memberId, false);
    }
    await at(driver, holderTurn + 10_000);

    expect(driver.game.snapshot().lastReveal?.text).toBe(`hello ${named.toLowerCase()}`);
    expect(driver.game.snapshot().challenge).toMatchObject({ stage: 'call', endsAt: DEFAULT_START_MS + holderTurn + 16_000 });
    expect(brainFor(ai, eligibleAi).calls.filter((call) => call.method === 'challenge')).toHaveLength(0);

    // The window runs its own clock and then the next speaker's turn opens.
    await at(driver, holderTurn + 16_000);
    expect(driver.game.snapshot().challenge).toBeNull();
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(next);

    // The Audience returns, and the next speaker names the same AI. Its window calls the AI again.
    await at(driver, holderTurn + 17_000);
    for (const memberId of driver.host.members()) {
      driver.host.setConnected(memberId, true);
    }
    say(driver, next, `Hello ${named}`);
    await at(driver, holderTurn + 26_000);
    await settle();

    expect(brainFor(ai, eligibleAi).calls.filter((call) => call.method === 'challenge')).toHaveLength(1);
    expect(driver.game.snapshot().challenge?.raisedSeats).toEqual([eligibleAi]);
  });
});