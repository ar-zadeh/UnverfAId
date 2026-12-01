// Guided practice table (build/12 section 3): a deterministic six-seat game in the browser only.
import { describe, expect, it } from 'vitest';
import {
  BASIC_LESSONS,
  TUTORIAL_BOT_SECONDS,
  TUTORIAL_ICEBREAKER,
  TUTORIAL_YOU,
  TutorialGame,
  type TutorialStep,
} from '../../src/client/tutorialGame.js';
import { DEFAULT_CONFIG, cleanMessage, type ClientMessage } from '../../src/shared/protocol.js';

const START = 1_700_000_000_000;
const BOT_MS = TUTORIAL_BOT_SECONDS * 1000;

/** Plays the practice table up to `step`, doing each lesson's task the simplest way. */
function playTo(step: TutorialStep, game = new TutorialGame(START)): TutorialGame {
  let guard = 0;
  while (game.step !== step) {
    guard += 1;
    if (guard > 100) throw new Error(`never reached ${step}; stuck on ${game.step}`);
    if (game.running) {
      game.tick(BOT_MS);
      continue;
    }
    switch (game.step) {
      case 'environment':
        game.findSelf();
        break;
      case 'reactions':
        game.act({ t: 'gesture', kind: 'thumbs_up' });
        break;
      case 'compose':
        game.act({ t: 'say', text: 'i think birch is too agreeable' });
        break;
      case 'defence':
        game.act({ t: 'say', text: 'birch agreed with everyone, that is why' });
        break;
      case 'accuse':
        game.act({ t: 'accuse', targetSeat: 1, accused: true });
        break;
      case 'vote':
        game.act({ t: 'vote', targetSeat: 1 });
        break;
      case 'lessons':
        throw new Error('choose a branch explicitly');
      default:
        break;
    }
    expect(game.next(), `continue from ${game.step}`).toBe(true);
  }
  return game;
}

const ASH_ANSWER = 'pouring my cereal and then finding the empty milk carton someone put back in the fridge. every time';
const BIRCH_DEFENCE = 'my mornings really are that boring. cedar accused me without asking a single question.';

describe('the practice table', () => {
  it('starts on briefing with the minimal config and you as seat 2, a Hunter; DEFAULT_CONFIG is unchanged', () => {
    const before = structuredClone(DEFAULT_CONFIG);
    const game = new TutorialGame(START);
    const { pub, priv } = game.snapshot();
    expect(BASIC_LESSONS[0]).toBe('briefing');
    expect(BASIC_LESSONS).toHaveLength(18);
    expect(BASIC_LESSONS.slice(0, 4)).toEqual(['briefing', 'environment', 'icebreaker', 'speaker']);
    expect(game.step).toBe('briefing');
    expect(pub.roomCode).toBe('PRACTICE');
    expect(pub.phase).toBe('intro');
    expect(pub.players.map((p) => p.codename)).toEqual(['Ash', 'Birch', 'Cedar', 'Dune', 'Ember', 'Fern']);
    expect(pub.players.every((p) => p.alive && p.revealedRole === null && p.eliminatedBy === null)).toBe(true);
    expect(pub.config).toMatchObject({
      enableGuardian: true,
      enableExaminer: false,
      challenges: false,
      icebreaker: true,
      turnSeconds: 15,
      blackoutRoundSeconds: 15,
      blackoutRounds: 1,
      humanCount: 4,
      aiCount: 2,
      statusReports: false,
    });
    expect(pub.statusReportsRemaining).toBe(0);
    expect(pub.statusVote).toBeNull();
    expect(priv).toMatchObject({ yourSeat: TUTORIAL_YOU, role: 'hunter', partnerCount: 0, canAct: true });
    expect(DEFAULT_CONFIG).toEqual(before);
    expect(Object.isFrozen(DEFAULT_CONFIG)).toBe(true);
  });

  it('continuing from the briefing reaches environment', () => {
    const game = new TutorialGame(START);
    expect(game.canContinue).toBe(true);
    game.findSelf();
    expect(game.act({ t: 'gesture', kind: 'thumbs_up' })).toBe(false);
    expect(game.tick(60_000)).toBe(false);
    expect(game.next()).toBe(true);
    expect(game.step).toBe('environment');
    // Find me on the briefing does not count for the next card.
    expect(game.canContinue).toBe(false);
  });

  it('environment needs Find me, and reading time is unlimited', () => {
    const game = playTo('environment');
    const reached = game.now;
    expect(game.canContinue).toBe(false);
    expect(game.next()).toBe(false);
    expect(game.tick(10 * 60_000)).toBe(false);
    expect(game.now).toBe(reached);
    game.findSelf();
    expect(game.canContinue).toBe(true);
    expect(game.next()).toBe(true);
    expect(game.step).toBe('icebreaker');
    expect(game.snapshot().pub.currentSpeakerSeat).toBe(0);
    expect(game.running).toBe(false);
    expect(game.tick(60_000)).toBe(false);
    expect(game.step).toBe('icebreaker');
  });

  it('Day 1 opens with the ice breaker: Ash, Birch, then you answer, and the accusations skip the rest', () => {
    const game = playTo('icebreaker');
    let pub = game.snapshot().pub;
    expect(pub.icebreaker).toEqual({ question: TUTORIAL_ICEBREAKER });
    expect(pub).toMatchObject({ phase: 'day_discussion', discussionRound: 0, currentSpeakerSeat: 0, upcomingSpeakers: [1, 2, 3, 4, 5] });

    playTo('reactions', game);
    pub = game.snapshot().pub;
    expect(pub).toMatchObject({ currentSpeakerSeat: 1, upcomingSpeakers: [2, 3, 4, 5] });
    expect(pub.icebreaker?.question).toBe(TUTORIAL_ICEBREAKER);
    expect(pub.lastReveal).toMatchObject({ seat: 0, text: ASH_ANSWER });

    playTo('compose', game);
    pub = game.snapshot().pub;
    expect(pub).toMatchObject({ currentSpeakerSeat: TUTORIAL_YOU, upcomingSpeakers: [3, 4, 5] });
    expect(pub.lastReveal).toMatchObject({ seat: 1, text: 'oh the usual things really. bad weather and traffic. mornings are hard for everyone.' });

    playTo('message_result', game);
    pub = game.snapshot().pub;
    expect(pub.lastReveal).toMatchObject({ seat: TUTORIAL_YOU, text: 'i think birch is too agreeable' });
    expect(pub).toMatchObject({ currentSpeakerSeat: 3, upcomingSpeakers: [4, 5] });
    expect(pub.icebreaker?.question).toBe(TUTORIAL_ICEBREAKER);

    playTo('accuse', game);
    pub = game.snapshot().pub;
    expect(pub).toMatchObject({ phase: 'day_accuse', icebreaker: null, discussionRound: 1, currentSpeakerSeat: null, turnEndsAt: null, upcomingSpeakers: [] });
  });

  it("the speaker card plays no turn: Continue reveals Ash's answer and opens the next card (playtest 2026-12-01)", () => {
    const game = playTo('speaker');
    expect(game.running).toBe(false);
    expect(game.canContinue).toBe(true);
    expect(game.snapshot().pub).toMatchObject({ currentSpeakerSeat: 0, lastReveal: null });
    // Waiting on the card changes nothing: there is no turn running under it.
    expect(game.tick(60_000)).toBe(false);
    expect(game.step).toBe('speaker');
    expect(game.next()).toBe(true);
    expect(game.step).toBe('reactions');
    expect(BASIC_LESSONS.indexOf('reactions')).toBe(BASIC_LESSONS.indexOf('speaker') + 1);
    expect(game.running).toBe(false);
    const { pub } = game.snapshot();
    expect(pub.lastReveal).toMatchObject({ seat: 0, text: ASH_ANSWER });
    expect(pub.currentSpeakerSeat).toBe(1);
    const frozen = game.now;
    game.tick(60_000);
    expect(game.now).toBe(frozen);
  });

  it("Back from the reactions card shows the speaker card as it opened, before Ash's answer", () => {
    const game = playTo('reactions');
    expect(game.canGoBack).toBe(true);
    expect(game.back()).toBe(true);
    expect(game.step).toBe('speaker');
    expect(game.running).toBe(false);
    expect(game.snapshot().pub).toMatchObject({ currentSpeakerSeat: 0, lastReveal: null });
    expect(game.next()).toBe(true);
    expect(game.step).toBe('reactions');
    expect(game.snapshot().pub.lastReveal).toMatchObject({ seat: 0, text: ASH_ANSWER });
  });

  it('pausing, and hiding the tab, keep the remaining blackout time', () => {
    const game = playTo('lessons');
    game.choose('guardian');
    game.act({ t: 'blackout', targetSeat: 3 });
    game.next();
    expect(game.step).toBe('guardian_run');
    game.tick(5_000);
    game.togglePause();
    expect(game.paused).toBe(true);
    expect(game.tick(60_000)).toBe(false);
    expect(game.secondsRemaining).toBe(10);
    game.togglePause();
    // A hidden tab: the tutorial pauses and its frame loop passes 0 ms.
    game.pause();
    expect(game.tick(0)).toBe(false);
    expect(game.tick(Number.NaN)).toBe(false);
    expect(game.tick(-5)).toBe(false);
    expect(game.secondsRemaining).toBe(10);
    game.togglePause();
    expect(game.tick(10_000)).toBe(true);
    expect(game.step).toBe('guardian_result');
    // Pause does nothing on a waiting card.
    game.pause();
    expect(game.paused).toBe(false);
  });

  it('either thumb completes the reactions card; reactions never become votes', () => {
    const up = playTo('reactions');
    expect(up.canContinue).toBe(false);
    expect(up.act({ t: 'gesture', kind: 'thumbs_up' })).toBe(true);
    expect(up.canContinue).toBe(true);
    const game = playTo('reactions');
    expect(game.act({ t: 'gesture', kind: 'thumbs_down' })).toBe(true);
    expect(game.canContinue).toBe(true);
    game.next();
    expect(game.step).toBe('compose');
    const { priv, pub } = game.snapshot();
    expect(priv.yourVote).toBeNull();
    expect(priv.yourAccusations).toEqual([]);
    expect(pub.hands).toEqual([]);
    expect(pub.voteResult).toBeNull();
  });

  it('your turn stays paused; updates are allowed and only the final text is revealed', () => {
    const game = playTo('compose');
    expect(game.running).toBe(false);
    const { pub } = game.snapshot();
    expect(pub.currentSpeakerSeat).toBe(TUTORIAL_YOU);
    expect(pub.turnEndsAt).toBeGreaterThan(game.now);
    expect(game.act({ t: 'say', text: '   ' })).toBe(false);
    expect(game.canContinue).toBe(false);
    expect(game.act({ t: 'say', text: 'first draft!' })).toBe(true);
    expect(game.snapshot().priv.sentText).toBe('first draft');
    // Birch answered just before your turn, so Birch's answer is the one on show.
    expect(game.snapshot().pub.lastReveal).toMatchObject({ seat: 1, text: 'oh the usual things really. bad weather and traffic. mornings are hard for everyone.' });
    expect(game.act({ t: 'say', text: 'final version, really' })).toBe(true);
    expect(game.snapshot().pub.lastReveal?.seat).toBe(1);
    game.next();
    expect(game.step).toBe('message_result');
    expect(game.snapshot().pub.lastReveal).toMatchObject({ seat: TUTORIAL_YOU, text: 'final version really' });
    expect(game.act({ t: 'say', text: 'too late' })).toBe(false);
  });

  it('the first answer needs Send: an auto-send draft does not count there', () => {
    const game = playTo('compose');
    expect(game.act({ t: 'say', text: 'my alarm', auto: true })).toBe(false);
    expect(game.snapshot().priv.sentText).toBeNull();
    expect(game.canContinue).toBe(false);
    expect(game.next()).toBe(false);
    expect(game.act({ t: 'say', text: 'my alarm' })).toBe(true);
    expect(game.canContinue).toBe(true);
  });

  it('a defence accepts the latest auto-send draft, using the real message limit', () => {
    const game = playTo('defence');
    const long = `${'word '.repeat(80)}end`;
    expect(game.act({ t: 'say', text: long, auto: true })).toBe(true);
    const sent = game.snapshot().priv.sentText;
    expect(sent).toBe(cleanMessage(long, DEFAULT_CONFIG.maxMessageChars));
    expect(Array.from(sent ?? '').length).toBeLessThanOrEqual(DEFAULT_CONFIG.maxMessageChars);
    expect(game.act({ t: 'say', text: 'the newest draft', auto: true })).toBe(true);
    expect(game.snapshot().priv.sentText).toBe('the newest draft');
  });

  it('accusations stay private until resumed and support undo; the threshold is a majority of the others', () => {
    const game = playTo('accuse');
    expect(game.act({ t: 'accuse', targetSeat: TUTORIAL_YOU, accused: true })).toBe(false);
    expect(game.act({ t: 'accuse', targetSeat: 9, accused: true })).toBe(false);
    expect(game.act({ t: 'accuse', targetSeat: 1.5, accused: true })).toBe(false);
    game.act({ t: 'accuse', targetSeat: 4, accused: true });
    game.act({ t: 'accuse', targetSeat: 1, accused: true });
    expect(game.snapshot().priv.yourAccusations).toEqual([1, 4]);
    expect(game.snapshot().pub.accusationsRevealed).toBe(false);
    expect(game.snapshot().pub.accusationResult).toBeNull();
    game.act({ t: 'accuse', targetSeat: 4, accused: false });
    game.act({ t: 'accuse', targetSeat: 1, accused: false });
    expect(game.canContinue).toBe(false);
    game.act({ t: 'accuse', targetSeat: 1, accused: true });
    expect(game.next()).toBe(true);
    const { pub } = game.snapshot();
    expect(pub.accusationsRevealed).toBe(true);
    expect(pub.suspects).toEqual([1, 2]);
    const tally = (seat: number) => pub.accusationResult?.tallies.find((t) => t.seat === seat);
    expect(tally(1)).toEqual({ seat: 1, accusers: [0, 2, 3], eligible: 5, onTrial: true });
    expect(tally(2)).toEqual({ seat: 2, accusers: [1, 3, 4], eligible: 5, onTrial: true });
    expect(tally(4)?.onTrial).toBe(false);
    // 3 of the other 5 living players is the smallest majority.
    expect(Math.floor((6 - 1) / 2) + 1).toBe(3);
  });

  it("the defence card plays no turn: Continue reveals Birch's defence, and then your own defence is required", () => {
    const game = playTo('defence_intro');
    expect(game.running).toBe(false);
    expect(game.snapshot().pub).toMatchObject({ phase: 'day_trial', currentSpeakerSeat: 1, upcomingSpeakers: [TUTORIAL_YOU] });
    expect(game.canContinue).toBe(true);
    expect(game.tick(60_000)).toBe(false);
    expect(game.next()).toBe(true);
    expect(game.step).toBe('defence_read');
    expect(BASIC_LESSONS.indexOf('defence_read')).toBe(BASIC_LESSONS.indexOf('defence_intro') + 1);
    expect(game.running).toBe(false);
    expect(game.snapshot().pub.lastReveal).toMatchObject({ seat: 1, text: BIRCH_DEFENCE });
    game.next();
    expect(game.step).toBe('defence');
    expect(game.canContinue).toBe(false);
    expect(game.snapshot().pub.currentSpeakerSeat).toBe(TUTORIAL_YOU);
    game.act({ t: 'say', text: 'i only asked a question' });
    expect(game.canContinue).toBe(true);
  });

  it('a pending hand can be lowered before it is revealed', () => {
    const lowered = playTo('vote');
    expect(lowered.act({ t: 'vote', targetSeat: 2 })).toBe(false);
    lowered.act({ t: 'vote', targetSeat: 1 });
    expect(lowered.snapshot().pub.handsUp).toBe(false);
    lowered.act({ t: 'vote', targetSeat: null });
    expect(lowered.canContinue).toBe(true);
    lowered.next();
    expect(lowered.snapshot().pub.hands).toEqual([{ seat: 1, voters: [0, 3] }]);
    lowered.next();
    lowered.next();
    const tie = lowered.snapshot().pub;
    expect(tie.voteResult).toMatchObject({ eliminatedSeat: null, tie: true });
    expect(tie.players.every((p) => p.alive)).toBe(true);

    const raised = playTo('verdict');
    const { pub } = raised.snapshot();
    expect(pub.hands).toEqual([
      { seat: 1, voters: [0, 2, 3] },
      { seat: 2, voters: [1, 4] },
    ]);
    expect(pub.voteResult?.votes.map((v) => v.targetSeat)).toEqual([1, 2, 1, 1, 2, null]);
    expect(pub.voteResult).toMatchObject({ eliminatedSeat: 1, tie: false });
    expect(pub.players[1]).toMatchObject({ alive: false, eliminatedBy: 'vote', revealedRole: null });
  });

  it('teaches every basic stage before the optional roles are offered', () => {
    const game = new TutorialGame(START);
    const seen: TutorialStep[] = [game.step];
    for (const step of BASIC_LESSONS.slice(1)) {
      playTo(step, game);
      seen.push(game.step);
    }
    expect(seen).toEqual([...BASIC_LESSONS]);
    expect(game.completed.size).toBe(0);
    expect(game.canContinue).toBe(false);
    expect(game.next()).toBe(false);
    expect(new TutorialGame(START).choose('guardian')).toBe(false);
  });

  it('the Guardian can confirm, cancel and change the shield before a successful save', () => {
    const game = playTo('lessons');
    expect(game.choose('guardian')).toBe(true);
    const fresh = game.snapshot();
    expect(fresh.pub).toMatchObject({ phase: 'blackout', blackoutRound: 1 });
    expect(fresh.pub.players.every((p) => p.alive)).toBe(true);
    expect(fresh.priv.role).toBe('guardian');
    expect(game.act({ t: 'blackout', targetSeat: TUTORIAL_YOU })).toBe(true);
    expect(game.canContinue).toBe(false);
    game.act({ t: 'blackout', targetSeat: null });
    expect(game.snapshot().priv.blackoutTarget).toBeNull();
    game.act({ t: 'blackout', targetSeat: 0 });
    game.act({ t: 'blackout', targetSeat: 3 });
    expect(game.canContinue).toBe(true);
    game.next();
    expect(game.step).toBe('guardian_run');
    // Continue could end the blackout now (section 18); here it plays out its 15 seconds.
    expect(game.canContinue).toBe(true);
    expect(game.snapshot().priv.canAct).toBe(false);
    expect(game.snapshot().pub.phaseEndsAt).toBe(game.now + BOT_MS);
    expect(game.act({ t: 'blackout', targetSeat: 0 })).toBe(false);
    game.tick(BOT_MS);
    expect(game.step).toBe('guardian_result');
    const { pub } = game.snapshot();
    expect(pub.phase).toBe('lights_on');
    expect(pub.players.every((p) => p.alive)).toBe(true);
    game.next();
    expect(game.step).toBe('lessons');
    expect([...game.completed]).toEqual(['guardian']);
  });

  it('the Infiltrator erases only a confirmed Hunter, and partners are hidden when the lights return', () => {
    const game = playTo('lessons');
    game.choose('infiltrator');
    const start = game.snapshot();
    expect(start.pub.config.infiltratorSide).toBe('humans');
    expect(start.priv).toMatchObject({ role: 'infiltrator', isMastermind: true, partnerCount: 1, blackoutPartners: [4], blackoutMastermindSeat: TUTORIAL_YOU });
    expect(start.priv.blackoutSignals).toEqual([{ fromSeat: 4, targetSeat: 3, at: expect.any(Number) }]);
    expect(game.act({ t: 'blackout', targetSeat: TUTORIAL_YOU })).toBe(false);
    expect(game.act({ t: 'blackout', targetSeat: 4 })).toBe(false);
    expect(game.canContinue).toBe(false);
    game.act({ t: 'blackout', targetSeat: 3 });
    game.act({ t: 'blackout', targetSeat: 5 });
    game.next();
    game.tick(BOT_MS);
    expect(game.step).toBe('infiltrator_result');
    const { pub, priv } = game.snapshot();
    expect(pub.players.filter((p) => !p.alive)).toEqual([expect.objectContaining({ seat: 5, eliminatedBy: 'blackout', revealedRole: null })]);
    expect(priv.blackoutPartners).toEqual([]);
    expect(priv.blackoutMastermindSeat).toBeNull();
    expect(priv.blackoutSignals).toEqual([]);
  });

  it('never accepts unrelated live-room actions', () => {
    const game = playTo('compose');
    const before = JSON.stringify(game.snapshot());
    const unrelated: ClientMessage[] = [
      { t: 'vote', targetSeat: 1 },
      { t: 'accuse', targetSeat: 1, accused: true },
      { t: 'blackout', targetSeat: 1 },
      { t: 'status_vote', raised: true },
      { t: 'challenge', raised: true },
      { t: 'grant', seat: 1 },
      { t: 'again' },
      { t: 'end_game' },
      { t: 'start' },
      { t: 'ping' },
      { t: 'create', name: 'x' },
    ];
    for (const message of unrelated) expect(game.act(message), message.t).toBe(false);
    expect(JSON.stringify(game.snapshot())).toBe(before);
    const intro = new TutorialGame(START);
    expect(intro.act({ t: 'gesture', kind: 'thumbs_up' })).toBe(false);
    expect(intro.act({ t: 'say', text: 'hello' })).toBe(false);
  });

  it('only the two practice blackouts ever run', () => {
    const game = new TutorialGame(START);
    for (const step of BASIC_LESSONS.slice(1)) {
      playTo(step, game);
      expect(game.running, step).toBe(false);
    }
  });

  it("Continue ends the Mastermind's blackout at once and erases the confirmed target", () => {
    const game = playTo('lessons');
    game.choose('infiltrator');
    game.act({ t: 'blackout', targetSeat: 0 });
    expect(game.next()).toBe(true);
    expect(game.step).toBe('infiltrator_run');
    expect(game.running).toBe(true);
    expect(game.canContinue).toBe(true);
    expect(game.next()).toBe(true);
    expect(game.step).toBe('infiltrator_result');
    expect(game.running).toBe(false);
    const { pub } = game.snapshot();
    expect(pub.phase).toBe('lights_on');
    expect(pub.players[0]).toMatchObject({ alive: false, eliminatedBy: 'blackout' });
    expect(pub.players.filter((p) => !p.alive)).toHaveLength(1);
  });

  it("Continue ends the Guardian's blackout at once, and nobody is erased", () => {
    const game = playTo('lessons');
    game.choose('guardian');
    game.act({ t: 'blackout', targetSeat: 3 });
    expect(game.next()).toBe(true);
    expect(game.step).toBe('guardian_run');
    expect(game.canContinue).toBe(true);
    expect(game.next()).toBe(true);
    expect(game.step).toBe('guardian_result');
    expect(game.snapshot().pub.players.every((p) => p.alive)).toBe(true);
  });

  it('skipTo("icebreaker") has the question up and Ash about to answer, with nothing running', () => {
    const game = new TutorialGame(START);
    game.skipTo('icebreaker');
    expect(game.step).toBe('icebreaker');
    expect(game.found).toBe(true);
    expect(game.running).toBe(false);
    expect(game.snapshot().pub).toMatchObject({ icebreaker: { question: TUTORIAL_ICEBREAKER }, currentSpeakerSeat: 0 });
  });

  it('skipTo uses the ice breaker stand-in answers', () => {
    const game = new TutorialGame(START);
    game.skipTo('message_result');
    expect(game.snapshot().pub.lastReveal).toMatchObject({ seat: TUTORIAL_YOU, text: 'my alarm. i snooze it five times and then panic' });
    // Your defence goes straight on to the vote, which has nothing on display; the stand-in is what was sent.
    game.skipTo('vote');
    expect(game.snapshot().priv.sentText).toBe('birch gave the vaguest answer at the table. that is all i said');
  });

  it('skipTo("accuse") lands in day_accuse with no accusations of yours', () => {
    const game = new TutorialGame(START);
    game.skipTo('accuse');
    expect(game.step).toBe('accuse');
    const { pub, priv } = game.snapshot();
    expect(pub.phase).toBe('day_accuse');
    expect(priv.yourAccusations).toEqual([]);
    expect(game.running).toBe(false);
  });

  it('skipTo("vote") has suspects [1, 2], your vote null, and nothing running', () => {
    const game = new TutorialGame(START);
    game.skipTo('vote');
    expect(game.step).toBe('vote');
    const { pub, priv } = game.snapshot();
    expect(pub.phase).toBe('day_vote');
    expect(pub.suspects).toEqual([1, 2]);
    expect(priv.yourVote).toBeNull();
    expect(game.running).toBe(false);
    expect(pub.lastReveal).toBeNull();
  });

  it('skipTo("lessons") then choose("guardian") works', () => {
    const game = new TutorialGame(START);
    game.skipTo('lessons');
    expect(game.step).toBe('lessons');
    expect(game.snapshot().pub.players[1]).toMatchObject({ alive: false, eliminatedBy: 'vote' });
    expect(game.choose('guardian')).toBe(true);
    expect(game.step).toBe('guardian');
    expect(game.snapshot().priv.role).toBe('guardian');
  });

  it('earlier snapshots stay unchanged', () => {
    const game = playTo('accuse');
    const first = game.snapshot();
    const copy = structuredClone(first);
    game.act({ t: 'accuse', targetSeat: 1, accused: true });
    game.next();
    game.next();
    expect(first).toEqual(copy);
    first.pub.players[0]!.alive = false;
    expect(game.snapshot().pub.players[0]?.alive).toBe(true);
  });
});
