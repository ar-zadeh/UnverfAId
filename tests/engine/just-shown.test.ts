// The speak context names the message that appeared just as the turn began (build/20 section 1): `justShown` is the
// table's latest reveal when it showed a message from another seat at most JUST_SHOWN_MS before the turn opened.
// Offline, fake clock, seeded rng. No Math.random and no Date.now.
import { afterEach, describe, expect, it } from 'vitest';
import type { Moderator, SpeakContext } from '../../src/server/agents/contract.js';
import { JUST_SHOWN_MS } from '../../src/server/game.js';
import type { InfiltratorSide } from '../../src/shared/protocol.js';
import { codenameOf, createDriverRegistry, stepUntil } from '../helpers/engine-fixtures.js';
import { createGame, type GameDriver } from '../helpers/game-driver.js';
import { scriptedBrainFactory, type ScriptedBehaviors, type ScriptedBrainFactory } from '../helpers/scripted-brain.js';

const drivers = createDriverRegistry();

afterEach(() => {
  drivers.abortAll();
});

/** Every message that contains this word is struck. */
const STRIKE = 'strikeme';

const strikingModerator: Moderator = {
  screen: async (input) =>
    input.message.includes(STRIKE) ? { allowed: false, reason: 'That breaks the rules of the table.' } : { allowed: true },
};

interface Rig {
  driver: GameDriver;
  ai: ScriptedBrainFactory;
}

function rig(mode: InfiltratorSide, behaviors: ScriptedBehaviors, seed = 2_001): Rig {
  const ai = scriptedBrainFactory({ behaviors: { speak: () => ({ text: null }), accuse: () => [], vote: () => null, statusVote: () => false, ...behaviors } });
  const driver = createGame({
    mode,
    humans: mode === 'ai' ? 4 : 2,
    ais: mode === 'ai' ? 2 : 3,
    seed,
    brain: ai.factory,
    moderator: strikingModerator,
    // Challenges off: a challenge call between two turns would put 6 s between a reveal and the next turn.
    config: { icebreaker: false, challenges: false, statusReports: false, discussionRounds: 1, startWithDay: true },
  });
  drivers.track(driver);
  return { driver, ai };
}

/** Every speak call of the AI seat `seat`, in order. */
function speakCalls(r: Rig, seat: number): SpeakContext[] {
  const index = r.ai.received.findIndex((entry) => entry.identity.seat === seat);
  return (r.ai.brains[index]?.calls ?? []).filter((call) => call.method === 'speak').map((call) => call.ctx as SpeakContext);
}

/** The Day 1 speaking order, opener first, once the first discussion turn is open. */
async function dayOneOrder(r: Rig): Promise<number[]> {
  void r.driver.run();
  await r.driver.advanceToPhase('day_discussion');
  const snap = r.driver.game.snapshot();
  const opener = snap.turn?.speakerSeat;
  if (opener === undefined) {
    throw new Error('the first discussion turn did not open');
  }
  return [opener, ...snap.upcomingSpeakers];
}

/**
 * Steps the game until `done`, and has each human speaker send `line(seat)` once on its open turn (null sends nothing).
 */
async function play(r: Rig, done: () => boolean, line: (seat: number) => string | null): Promise<void> {
  const sent = new Set<string>();
  await stepUntil(r.driver, done, () => {
    const turn = r.driver.game.snapshot().turn;
    if (turn === null || !turn.open || r.driver.aiSeats.includes(turn.speakerSeat)) {
      return;
    }
    const key = `${turn.speakerSeat}@${turn.endsAt}`;
    const text = line(turn.speakerSeat);
    if (text !== null && !sent.has(key)) {
      sent.add(key);
      r.driver.sendAs(turn.speakerSeat, { t: 'say', text });
    }
  });
}

/** The first AI in the Day 1 order and the human right before it (a human always opens when the AI are in disguise). */
function humanBeforeAi(r: Rig, order: readonly number[]): { human: number; ai: number } {
  const at = order.findIndex((seat) => r.driver.aiSeats.includes(seat));
  const human = order[at - 1];
  const ai = order[at];
  if (at < 1 || human === undefined || ai === undefined) {
    throw new Error('no human speaks right before an AI');
  }
  return { human, ai };
}

describe('justShown in the speak context (build/20 section 1)', () => {
  it('JUST_SHOWN_MS is 2,000 ms', () => {
    expect(JUST_SHOWN_MS).toBe(2_000);
  });

  it('a discussion turn right after a shown message gets justShown with that seat and its text; namesYou is true when it names the AI', async () => {
    const r = rig('ai', {});
    const order = await dayOneOrder(r);
    const { human, ai } = humanBeforeAi(r, order);
    const aiName = codenameOf(r.driver.game, ai);
    await play(r, () => speakCalls(r, ai).length > 0, (seat) => (seat === human ? `Wait, ${aiName} is SO quiet` : null));

    expect(speakCalls(r, ai)[0]?.justShown).toEqual({
      name: codenameOf(r.driver.game, human),
      text: `wait ${aiName.toLowerCase()} is so quiet`,
      namesYou: true,
    });
  });

  it('namesYou is false when the shown message names someone else', async () => {
    const r = rig('ai', {});
    const order = await dayOneOrder(r);
    const { human, ai } = humanBeforeAi(r, order);
    const other = order.find((seat) => seat !== human && seat !== ai) ?? -1;
    const otherName = codenameOf(r.driver.game, other);
    await play(r, () => speakCalls(r, ai).length > 0, (seat) => (seat === human ? `${otherName} has been way too quiet` : null));

    expect(speakCalls(r, ai)[0]?.justShown).toEqual({
      name: codenameOf(r.driver.game, human),
      text: `${otherName.toLowerCase()} has been way too quiet`,
      namesYou: false,
    });
  });

  it('after a silent turn there is no justShown', async () => {
    const r = rig('ai', {});
    const order = await dayOneOrder(r);
    const { ai } = humanBeforeAi(r, order);
    await play(r, () => speakCalls(r, ai).length > 0, () => null);

    const [first] = speakCalls(r, ai);
    expect(first).toBeDefined();
    expect(first).not.toHaveProperty('justShown');
  });

  it('after a struck turn there is no justShown', async () => {
    const r = rig('ai', {});
    const order = await dayOneOrder(r);
    const { human, ai } = humanBeforeAi(r, order);
    await play(r, () => speakCalls(r, ai).length > 0, (seat) => (seat === human ? `${STRIKE} this line` : null));

    const reveal = r.driver.host.messagesTo('h0', 'reveal').find((message) => message.reveal.seat === human)?.reveal;
    expect(reveal?.blocked).toBe(true);
    const [first] = speakCalls(r, ai);
    expect(first).toBeDefined();
    expect(first).not.toHaveProperty('justShown');
  });

  it('the first turn of Day 1 and of Day 2 gets none, and a turn right after a shown message on Day 2 does', async () => {
    // Humans in disguise, so an AI opens every day; every seat says something on every turn.
    // Every speak call of every AI, in the order the game made them.
    const log: SpeakContext[] = [];
    const r = rig('humans', {
      speak: (ctx) => {
        log.push(ctx);
        return { text: ctx.defending === true ? 'not me' : `ai line on day ${ctx.day}` };
      },
    });
    void r.driver.run();
    const dayTwo = (): SpeakContext[] => log.filter((ctx) => ctx.day === 2);
    await play(r, () => dayTwo().length >= 2, () => 'human line');

    expect(r.driver.game.snapshot().dayNumber).toBe(2);
    const dayOneFirst = log.find((ctx) => ctx.day === 1);
    expect(dayOneFirst).toBeDefined();
    expect(dayOneFirst).not.toHaveProperty('justShown');
    const [first, second] = dayTwo();
    expect(first).toBeDefined();
    expect(first).not.toHaveProperty('justShown');
    // Contrast: the next AI turn on Day 2 follows a shown message (an AI or a human line), so it has one.
    expect(second?.justShown).toBeDefined();
    expect(second?.justShown?.text).toMatch(/^(ai line on day 2|human line)$/);
  });

  it('the first defence after the accusations gets none, and the next defence gets the first one', async () => {
    const aiNames: string[] = [];
    const r = rig('ai', {
      // Each AI accuses the other, so with every human both AI go on trial.
      accuse: (ctx) => ctx.candidates.filter((name) => aiNames.includes(name)),
      speak: (ctx) => ({ text: ctx.defending === true ? 'i did nothing' : null }),
    });
    aiNames.push(...r.driver.aiSeats.map((seat) => codenameOf(r.driver.game, seat)));
    void r.driver.run();
    await r.driver.advanceToPhase('day_accuse');
    const humans = r.driver.game
      .snapshot()
      .seats.filter((seat) => seat.humanId !== null)
      .map((seat) => seat.seat);
    for (const accuser of humans) {
      for (const target of r.driver.aiSeats) {
        r.driver.sendAs(accuser, { t: 'accuse', targetSeat: target, accused: true });
      }
    }
    await r.driver.advanceToPhase('day_trial');
    const defences = (): { seat: number; ctx: SpeakContext }[] =>
      r.driver.aiSeats.flatMap((seat) => speakCalls(r, seat).filter((ctx) => ctx.defending === true).map((ctx) => ({ seat, ctx })));
    await play(r, () => defences().length >= 2, () => null);

    // The second defence opens only after the first one is revealed, so the first defence reveal names its seat.
    const firstDefender =
      r.driver.host
        .messagesTo('h0', 'reveal')
        .map((message) => message.reveal)
        .find((reveal) => r.driver.aiSeats.includes(reveal.seat) && reveal.text === 'i did nothing')?.seat ?? -1;
    expect(r.driver.aiSeats).toContain(firstDefender);
    const first = defences().find((entry) => entry.seat === firstDefender)?.ctx;
    const second = defences().find((entry) => entry.seat !== firstDefender)?.ctx;
    expect(first).toBeDefined();
    expect(first).not.toHaveProperty('justShown');
    expect(second?.justShown).toEqual({ name: codenameOf(r.driver.game, firstDefender), text: 'i did nothing', namesYou: false });
  });
});
