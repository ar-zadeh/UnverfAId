// @vitest-environment happy-dom
// 04-client-hud: pure HUD rules over real projections (build/07 sections 6.3, 7.3 to 7.10).
import { describe, expect, it, vi } from 'vitest';
import {
  actionHtml,
  canChallenge,
  composeStatus,
  evidenceHtml,
  phaseLabel,
  roleCardHtml,
  seatsSelectable,
  signalText,
  turnBanner,
  vignetteOn,
  waitText,
} from '../../src/client/hud-model.js';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import { STATUS_REPORT_LIMIT, type TableSnapshot } from '../../src/shared/protocol.js';
import { aiTable, FIXTURE_CLOCK_MS, humanAt, humansTable, turnFor } from '../helpers/hud.js';

const NOW = FIXTURE_CLOCK_MS;

function view(table: TableSnapshot, seat: number) {
  return { pub: projectPublicState(table, NOW), priv: projectPrivateState(table, humanAt(table, seat)) };
}

function spectator(table: TableSnapshot) {
  return { pub: projectPublicState(table, NOW), priv: projectPrivateState(table, '00000000-0000-4000-8000-00000000ffff') };
}

function text(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.textContent ?? '';
}

function buttons(html: string): HTMLButtonElement[] {
  const div = document.createElement('div');
  div.innerHTML = html;
  return [...div.querySelectorAll('button')];
}

describe('phase labels', () => {
  it('names each phase, numbers blackouts by the day they lead into, and shows signal rounds', () => {
    expect(phaseLabel(view(aiTable('intro'), 1).pub)).toBe('Roles');
    // Day-first: the blackout after day 1 is Blackout 2 (D-02). AI Infiltrators run 4 rounds.
    expect(phaseLabel(view(aiTable('blackout', { dayNumber: 1, blackoutRound: 2 }), 1).pub)).toBe('Blackout 2 · signal 2/4');
    expect(phaseLabel(view(aiTable('blackout', { dayNumber: 0, blackoutRound: 0 }), 1).pub)).toBe('Blackout 1');
    expect(phaseLabel(view(humansTable('blackout', { dayNumber: 1, blackoutRound: 1 }), 0).pub)).toBe('Blackout 2 · signal 1/2');
    expect(phaseLabel(view(aiTable('day_discussion', { icebreaker: { question: null } }), 1).pub)).toBe('Day 1 · ice breaker');
    expect(phaseLabel(view(aiTable('day_discussion', { discussionRound: 2 }), 1).pub)).toBe('Day 1 · discussion 2');
    expect(phaseLabel(view(aiTable('day_status_vote'), 1).pub)).toBe('Day 1 · status report vote');
    expect(phaseLabel(view(aiTable('day_result'), 1).pub)).toBe('Day 1 · verdict');
  });
});

describe('turn banner, wait count, and the red border', () => {
  const others = (speaker: number) => ({ turn: turnFor(speaker), upcomingSpeakers: [2, 3, 4].filter((s) => s !== speaker) });

  it('distinguishes your turn, someone else typing, the ice breaker, the defence, and no speaker', () => {
    const mine = view(aiTable('day_discussion', { ...others(1), discussionRound: 1 }), 1);
    expect(turnBanner(mine.pub, mine.priv)).toMatchObject({ state: 'mine', text: 'Your turn: type your message' });
    expect(vignetteOn(mine.pub, mine.priv)).toBe(true);

    const watcher = view(aiTable('day_discussion', { ...others(1), discussionRound: 1 }), 3);
    const banner = turnBanner(watcher.pub, watcher.priv);
    expect(banner.state).toBe('other');
    expect(banner.text).toMatch(/ is typing$/);
    // Seat 3 is second in the upcoming list while someone types: one person, plus the typist.
    expect(banner.wait).toBe('2 people until your turn');
    expect(vignetteOn(watcher.pub, watcher.priv)).toBe(false);

    const ice = view(aiTable('day_discussion', { ...others(2), icebreaker: { question: 'What did you eat' } }), 2);
    expect(turnBanner(ice.pub, ice.priv).text).toBe('Your turn: answer the question');

    const trial = view(aiTable('day_trial', { turn: turnFor(3), suspects: [3, 4], upcomingSpeakers: [4] }), 4);
    expect(turnBanner(trial.pub, trial.priv).text).toMatch(/is typing their defence$/);
    expect(turnBanner(trial.pub, trial.priv).wait).toBe('You are next');

    const empty = view(aiTable('day_discussion'), 1);
    expect(turnBanner(empty.pub, empty.priv).state).toBe('hidden');
  });

  it('an early submission locks only your own banner; other players see identical public timing', () => {
    const draft = aiTable('day_discussion', { ...others(1), discussionRound: 1, turn: turnFor(1, 30_000, 'i was home') });
    const blank = aiTable('day_discussion', { ...others(1), discussionRound: 1, turn: turnFor(1, 30_000, null) });
    const mine = view(draft, 1);
    expect(mine.priv.submitted).toBe(true);
    expect(turnBanner(mine.pub, mine.priv)).toMatchObject({ state: 'locked', text: 'Sent: you can still edit it' });
    expect(vignetteOn(mine.pub, mine.priv)).toBe(false);
    // The watcher's state, banner, and border are the same whether or not the speaker sent early.
    const a = view(draft, 3);
    const b = view(blank, 3);
    expect(a.pub).toEqual(b.pub);
    expect(a.priv).toEqual(b.priv);
    expect(turnBanner(a.pub, a.priv)).toEqual(turnBanner(b.pub, b.priv));
  });

  it('reviewing and challenge windows change the banner and turn the border off', () => {
    const reviewing = view(aiTable('day_discussion', { ...others(1), reviewing: true, turn: { ...turnFor(1), open: false } }), 1);
    expect(turnBanner(reviewing.pub, reviewing.priv)).toMatchObject({ state: 'locked', text: 'The Narrator is reading your message' });
    expect(vignetteOn(reviewing.pub, reviewing.priv)).toBe(false);
    const call = aiTable('day_discussion', {
      discussionRound: 1,
      upcomingSpeakers: [3, 4],
      challenge: { stage: 'call', holderSeat: 1, raisedSeats: [], challengerSeat: null, endsAt: NOW + 6_000, holderChoice: null },
    });
    expect(turnBanner(view(call, 1).pub, view(call, 1).priv).text).toBe('Hands are going up to challenge you');
    expect(turnBanner(view(call, 4).pub, view(call, 4).priv).text).toMatch(/^Challenge .+\? Raise your hand$/);
    // Seat 3 speaks next and cannot challenge.
    expect(turnBanner(view(call, 3).pub, view(call, 3).priv).text).toMatch(/^Hands are going up to challenge /);
  });

  it('wait text counts people, with "You are next" for zero or one while someone types', () => {
    expect(waitText(0, false)).toBe('You are next');
    expect(waitText(1, true)).toBe('You are next');
    expect(waitText(1, false)).toBe('1 person until your turn');
    expect(waitText(3, true)).toBe('3 people until your turn');
  });
});

describe('compose status', () => {
  it('covers sent, edited, auto-send, time up, and trial waiting', () => {
    const open = view(aiTable('day_discussion', { turn: turnFor(1, 30_000, 'hello there'), upcomingSpeakers: [2] }), 1);
    expect(composeStatus(open.pub, open.priv, { open: true, seconds: 12, typed: 'hello there', autoSend: false })).toBe(
      'Sent, 12s left. You can still edit it and send again.',
    );
    expect(composeStatus(open.pub, open.priv, { open: true, seconds: 12, typed: 'hello', autoSend: false })).toBe(
      'Edited, 12s left. Press Enter to update it, or the sent version goes out.',
    );
    const fresh = view(aiTable('day_discussion', { turn: turnFor(1), upcomingSpeakers: [2] }), 1);
    expect(composeStatus(fresh.pub, fresh.priv, { open: true, seconds: 9, typed: '', autoSend: true })).toBe('Your turn: 9s to type.');
    expect(composeStatus(fresh.pub, fresh.priv, { open: false, seconds: 0, typed: '', autoSend: false })).toBe('Time is up.');
    const notAccused = view(aiTable('day_trial', { turn: turnFor(3), suspects: [3], upcomingSpeakers: [] }), 1);
    expect(composeStatus(notAccused.pub, notAccused.priv, { open: false, seconds: 0, typed: '', autoSend: false })).toBe(
      'Only the accused speak during the trial.',
    );
    const done = view(aiTable('day_trial', { turn: turnFor(3), suspects: [3, 4], upcomingSpeakers: [] }), 4);
    expect(composeStatus(done.pub, done.priv, { open: false, seconds: 0, typed: '', autoSend: false })).toBe(
      'You have had your turn to defend yourself.',
    );
  });
});

describe('challenges', () => {
  const discussion = (patch: Partial<TableSnapshot>) =>
    aiTable('day_discussion', { discussionRound: 1, turn: turnFor(1), upcomingSpeakers: [3, 4], ...patch });

  it('mirrors the server rule: not the holder, not used today, not next, not the ice breaker, round 1 or later', () => {
    const v = (table: TableSnapshot, seat: number) => {
      const { pub, priv } = view(table, seat);
      return canChallenge(pub, priv, 1);
    };
    expect(v(discussion({}), 4)).toBe(true);
    expect(v(discussion({}), 1)).toBe(false);
    expect(v(discussion({}), 3)).toBe(false);
    expect(v(discussion({ challengesUsed: [4] }), 4)).toBe(false);
    expect(v(discussion({ icebreaker: { question: 'q' } }), 4)).toBe(false);
    expect(v(discussion({ discussionRound: 0 }), 4)).toBe(false);
    expect(v(discussion({ config: { ...discussion({}).config, challenges: false } }), 4)).toBe(false);
  });

  it('shows the early raise-hand control only to eligible players, and the grant choices only to the holder', () => {
    const early = discussion({});
    expect(buttons(actionHtml(view(early, 4).pub, view(early, 4).priv, null)).some((b) => b.dataset.challenge === 'up')).toBe(true);
    expect(buttons(actionHtml(view(early, 3).pub, view(early, 3).priv, null)).some((b) => b.dataset.challenge !== undefined)).toBe(false);
    const grant = discussion({
      turn: null,
      challenge: { stage: 'grant', holderSeat: 1, raisedSeats: [3, 4], challengerSeat: null, endsAt: NOW + 6_000, holderChoice: 'keep' },
    });
    const holder = buttons(actionHtml(view(grant, 1).pub, view(grant, 1).priv, null));
    expect(holder.filter((b) => b.dataset.grant !== undefined).map((b) => b.dataset.grant)).toEqual(['3', '4', 'keep']);
    expect(holder.find((b) => b.dataset.grant === 'keep')?.getAttribute('aria-pressed')).toBe('true');
    expect(buttons(actionHtml(view(grant, 3).pub, view(grant, 3).priv, null)).some((b) => b.dataset.grant !== undefined)).toBe(false);
    expect(text(actionHtml(view(grant, 3).pub, view(grant, 3).priv, null))).toContain('raised your hands to answer');
  });
});

describe('who can act', () => {
  it('table targets follow role and phase, matching the panel buttons', () => {
    const night = aiTable('blackout', { dayNumber: 1 });
    expect(seatsSelectable(view(night, 1).pub, view(night, 1).priv)).toEqual([0, 1, 2, 3, 4]); // Guardian, self included
    expect(seatsSelectable(view(night, 2).pub, view(night, 2).priv)).toEqual([0, 1, 3, 4]); // Examiner
    expect(seatsSelectable(view(night, 3).pub, view(night, 3).priv)).toBeNull(); // plain Hunter
    const examinerButtons = buttons(actionHtml(view(night, 2).pub, view(night, 2).priv, null)).filter((b) => b.dataset.selectSeat !== undefined);
    expect(examinerButtons.map((b) => Number(b.dataset.selectSeat))).toEqual([0, 1, 3, 4]);
    const guardianChips = buttons(actionHtml(view(night, 1).pub, view(night, 1).priv, null)).filter((b) => b.dataset.aim !== undefined);
    expect(guardianChips.map((b) => Number(b.dataset.aim))).toEqual([0, 1, 2, 3, 4]);

    const accuse = aiTable('day_accuse');
    expect(seatsSelectable(view(accuse, 3).pub, view(accuse, 3).priv)).toEqual([0, 1, 2, 4]);
    const accuseButtons = buttons(actionHtml(view(accuse, 3).pub, view(accuse, 3).priv, null)).filter((b) => b.dataset.selectSeat !== undefined);
    expect(accuseButtons.map((b) => Number(b.dataset.selectSeat))).toEqual([0, 1, 2, 4]);
    expect(seatsSelectable(view(aiTable('day_accuse', { accusationsRevealed: true }), 3).pub, view(accuse, 3).priv)).toBeNull();
  });

  it('spectators and eliminated players observe but get no controls', () => {
    const out = aiTable('day_accuse', {}, { eliminated: [{ seat: 3, by: 'blackout' }] });
    const o = view(out, 3);
    expect(seatsSelectable(o.pub, o.priv)).toBeNull();
    expect(text(actionHtml(o.pub, o.priv, null))).toContain('You are out of the game. Watch how it ends.');
    expect(buttons(actionHtml(o.pub, o.priv, null))).toHaveLength(0);
    expect(text(roleCardHtml(o.pub, o.priv))).toContain('You are out. You can watch but not act.');
    const s = spectator(aiTable('blackout', { dayNumber: 1 }));
    expect(seatsSelectable(s.pub, s.priv)).toBeNull();
    expect(text(actionHtml(s.pub, s.priv, null))).toBe('Spectating.');
    expect(text(roleCardHtml(s.pub, s.priv))).toContain('Spectating');
  });

  it('an eliminated player and a spectator still see the morning status vote tally, read only', () => {
    const vote = aiTable('day_status_vote', {
      statusVote: { raisedSeats: [1], eligible: 4, required: 3, open: true, resolved: false, approved: null },
    }, { eliminated: [{ seat: 4, by: 'blackout' }] });
    const out = view(vote, 4);
    expect(text(actionHtml(out.pub, out.priv, null))).toContain('The table is voting to request a status report.');
    expect(text(actionHtml(out.pub, out.priv, null))).toContain('1/4 hands raised. 3 needed.');
    expect(buttons(actionHtml(out.pub, out.priv, null))).toHaveLength(0);
    const alive = view(vote, 1);
    const live = buttons(actionHtml(alive.pub, alive.priv, null));
    expect(live.find((b) => b.dataset.statusVote === 'up')?.textContent).toBe('✋ Hand raised');
    expect(live.find((b) => b.dataset.statusVote === 'up')?.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('private information stays private', () => {
  it('blackout partners, the Mastermind, and partner signals reach only Infiltrators', () => {
    const night = humansTable('blackout', {
      dayNumber: 1,
      blackoutPicks: [{ fromSeat: 1, targetSeat: 4, at: NOW + 5 }],
    });
    const partner = view(night, 1);
    expect(partner.priv.blackoutPartners).toEqual([0]);
    const html = actionHtml(partner.pub, partner.priv, null);
    expect(text(html)).toContain('is the Mastermind and makes the call');
    // Partners are not offered as targets.
    expect(buttons(html).filter((b) => b.dataset.aim !== undefined).map((b) => Number(b.dataset.aim))).toEqual([2, 3, 4, 5]);
    const mastermind = view(night, 0);
    expect(text(actionHtml(mastermind.pub, mastermind.priv, null))).toContain('You are the Mastermind.');
    expect(text(actionHtml(mastermind.pub, mastermind.priv, null))).toMatch(/has suggested .+ to erase/);
    expect(signalText(mastermind.pub, mastermind.priv, { fromSeat: 0, targetSeat: null, at: NOW })).toMatch(/has cancelled the erase$/);
  });

  it('a Hunter role card and panel name no other seat’s role before game over; final roles show only at game over', () => {
    const day = aiTable('day_discussion', { turn: turnFor(1), upcomingSpeakers: [2], dayNumber: 2 });
    const hunter = view(day, 3);
    const card = text(roleCardHtml(hunter.pub, hunter.priv));
    expect(card).not.toContain('Revealed roles');
    expect(card).not.toMatch(/Mastermind|Guardian|Examiner|Infiltrator:/);
    const over = view(aiTable('game_over', { winner: 'hunter' }), 3);
    expect(text(roleCardHtml(over.pub, over.priv))).toContain('Revealed roles');
  });

  it('examination results list on the Examiner card only, with the kind derived from team and mode', () => {
    const day = aiTable('day_discussion', { examinations: [{ examinerSeat: 2, seat: 0, team: 'infiltrator', blackout: 1 }] });
    expect(text(roleCardHtml(view(day, 2).pub, view(day, 2).priv))).toMatch(/: AI \(Blackout 1\)/);
    expect(text(roleCardHtml(view(day, 3).pub, view(day, 3).priv))).not.toContain('Blackout 1');
  });
});

describe('status reports and evidence', () => {
  it('the report block reads the shared limit and keeps the dated report, never a live count', () => {
    const day = aiTable('day_discussion', { latestStatusReport: { day: 2, hunters: 3, infiltrators: 1 }, statusReportsRemaining: 1, dayNumber: 3 });
    const { pub, priv } = view(day, 3);
    const card = text(roleCardHtml(pub, priv));
    expect(card).toContain(`Status reports remaining: 1/${STATUS_REPORT_LIMIT}`);
    expect(card).toContain('Day 2 morning report: 3 Hunters and 1 Infiltrator remained.');
  });

  it('a changed report allowance changes the denominator (Q-10)', async () => {
    vi.resetModules();
    vi.doMock('../../src/shared/protocol.js', async (original) => ({ ...(await original<object>()), STATUS_REPORT_LIMIT: 3 }));
    const model = await import('../../src/client/hud-model.js');
    const { pub, priv } = view(aiTable('day_discussion', { statusReportsRemaining: 3 }), 3);
    expect(text(model.roleCardHtml(pub, priv))).toContain('Status reports remaining: 3/3');
    vi.doUnmock('../../src/shared/protocol.js');
    vi.resetModules();
  });

  it('evidence shows below-threshold marks and abstentions for the current day only, and hides at night', () => {
    const result = aiTable('day_result', {
      accusationResult: {
        tallies: [
          { seat: 0, accusers: [1, 2, 3], eligible: 5, onTrial: true },
          { seat: 4, accusers: [0], eligible: 5, onTrial: false },
        ],
        suspects: [0],
      },
      suspects: [0],
      vote: {
        candidateSeat: 0,
        hands: [{ seat: 0, voters: [1, 2] }],
        handsUp: false,
        ballots: [],
        result: { votes: [{ voterSeat: 1, targetSeat: 0 }, { voterSeat: 3, targetSeat: null }], eliminatedSeat: null, tie: true },
      },
    });
    const evidence = text(evidenceHtml(projectPublicState(result, NOW)));
    expect(evidence).toContain('(1/5)');
    expect(evidence).toContain('(3/5; on trial)');
    expect(evidence).toContain('abstained');
    expect(evidence).toContain('Tie: nobody eliminated.');
    expect(evidenceHtml(projectPublicState(aiTable('blackout', { accusationResult: result.accusationResult }), NOW))).toBe('');
  });
});
