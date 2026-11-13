// Pure HUD rules and copy (build/07 sections 6.3, 7.3 to 7.11). Every function reads only the
// public state, this player's private state, and explicit arguments. Nothing here infers hidden
// roles: kinds and roles come from `priv` (own data) or from `revealedRole`/`finalPlayers` (game over).
// Player-chosen text is escaped; the remaining HTML is authored here.

import {
  STATUS_REPORT_LIMIT,
  blackoutRoundCount,
  describeLook,
  kindOfTeam,
  roleLabel,
  roleTitle,
  teamOf,
  winningKind,
  type BlackoutSignal,
  type FinalReveal,
  type PrivateState,
  type PublicState,
  type Role,
  type Team,
} from '../shared/protocol.js';
import { escapeHtml, joinNames, numberWord, plural } from './dom.js';

export const ROLE_BLURB: Readonly<Record<Role, string>> = Object.freeze({
  infiltrator:
    'Erase one AI each blackout and pass as a machine by day. During a blackout you cannot talk: the Mastermind presses Erase and everyone else presses Suggest.',
  hunter: 'No powers, just your memory and your read of the table. Work out which seats are AI and vote them out.',
  guardian: 'Each blackout, pick one player and press Shield to protect them from the AI. You may pick yourself.',
  examiner: 'Each blackout, choose one player and learn whether they are human or AI.',
});

// ---------------------------------------------------------------------------
// Basic facts
// ---------------------------------------------------------------------------

export function codename(pub: PublicState, seat: number | null | undefined): string {
  if (seat === null || seat === undefined) return 'Unknown player';
  return pub.players.find((p) => p.seat === seat)?.codename ?? 'Unknown player';
}

/** Escaped codename. */
export function nameHtml(pub: PublicState, seat: number | null | undefined): string {
  return escapeHtml(codename(pub, seat));
}

export function isSeated(priv: PrivateState): boolean {
  return priv.yourSeat !== null && priv.role !== null;
}

export function isAlive(pub: PublicState, seat: number | null): boolean {
  return seat !== null && pub.players.some((p) => p.seat === seat && p.alive);
}

/** Seated and alive. */
export function canPlay(pub: PublicState, priv: PrivateState): boolean {
  return isSeated(priv) && isAlive(pub, priv.yourSeat);
}

export function livingSeats(pub: PublicState): number[] {
  return pub.players.filter((p) => p.alive).map((p) => p.seat);
}

export function isIcebreaker(pub: PublicState): boolean {
  return pub.phase === 'day_discussion' && pub.icebreaker !== null;
}

export function isSpeakingPhase(pub: PublicState): boolean {
  return pub.phase === 'day_discussion' || pub.phase === 'day_trial';
}

/** Blackouts are numbered by the day they lead into (D-02). */
export function blackoutNumber(pub: PublicState): number {
  return pub.dayNumber + 1;
}

export function colourOf(pub: PublicState, seat: number | null): string | null {
  if (seat === null) return null;
  return pub.players.find((p) => p.seat === seat)?.look.color ?? null;
}

// ---------------------------------------------------------------------------
// Top bar (7.3)
// ---------------------------------------------------------------------------

export function phaseLabel(pub: PublicState): string {
  const day = pub.dayNumber;
  switch (pub.phase) {
    case 'intro':
      return 'Roles';
    case 'blackout': {
      const base = `Blackout ${blackoutNumber(pub)}`;
      return pub.blackoutRound !== 0 ? `${base} · signal ${pub.blackoutRound}/${blackoutRoundCount(pub.config)}` : base;
    }
    case 'lights_on':
      return 'Lights on';
    case 'day_status_vote':
      return `Day ${day} · status report vote`;
    case 'day_discussion':
      if (isIcebreaker(pub)) return `Day ${day} · ice breaker`;
      return pub.discussionRound !== 0 ? `Day ${day} · discussion ${pub.discussionRound}` : `Day ${day} · discussion`;
    case 'day_accuse':
      return `Day ${day} · accusations`;
    case 'day_trial':
      return `Day ${day} · trial`;
    case 'day_vote':
      return `Day ${day} · final vote`;
    case 'day_result':
      return `Day ${day} · verdict`;
    case 'game_over':
      return 'Game over';
    default:
      return 'Lobby';
  }
}

// ---------------------------------------------------------------------------
// Turns (7.4, 7.8)
// ---------------------------------------------------------------------------

/** The seat that holds the floor: the speaker, or the challenge holder during a call or grant. */
export function floorSeat(pub: PublicState): number | null {
  if (pub.currentSpeakerSeat !== null) return pub.currentSpeakerSeat;
  if (pub.challenge !== null && pub.challenge.stage !== 'speaking') return pub.challenge.holderSeat;
  return null;
}

export function isChallengeWindow(pub: PublicState): boolean {
  return pub.challenge !== null && (pub.challenge.stage === 'call' || pub.challenge.stage === 'grant');
}

export function isMySpeakingTurn(pub: PublicState, priv: PrivateState): boolean {
  return isSpeakingPhase(pub) && priv.yourSeat !== null && pub.currentSpeakerSeat === priv.yourSeat;
}

/** Seated, a speaking phase, not reviewing, your turn, and `turnEndsAt` still in the future. */
export function myTurnOpen(pub: PublicState, priv: PrivateState, serverNow: number): boolean {
  return (
    isSeated(priv) &&
    isMySpeakingTurn(pub, priv) &&
    !pub.reviewing &&
    pub.turnEndsAt !== null &&
    pub.turnEndsAt > serverNow
  );
}

/** People until your turn: your index in `upcomingSpeakers`, plus one while someone is typing. Null when you are not listed. */
export function peopleUntilTurn(pub: PublicState, priv: PrivateState): number | null {
  if (priv.yourSeat === null) return null;
  const index = pub.upcomingSpeakers.indexOf(priv.yourSeat);
  if (index < 0) return null;
  return index + (pub.currentSpeakerSeat !== null && pub.currentSpeakerSeat !== priv.yourSeat ? 1 : 0);
}

export function waitText(people: number, someoneTyping: boolean): string {
  if (people === 0 || (people === 1 && someoneTyping)) return 'You are next';
  return `${people} ${people === 1 ? 'person' : 'people'} until your turn`;
}

export type BannerState = 'hidden' | 'other' | 'mine' | 'locked' | 'challenge';

export interface TurnBanner {
  state: BannerState;
  text: string;
  swatchSeat: number | null;
  wait: string | null;
}

export function turnBanner(pub: PublicState, priv: PrivateState): TurnBanner {
  const me = priv.yourSeat;
  const challenge = pub.challenge;
  const wait = (): string | null => {
    if (pub.currentSpeakerSeat === me && me !== null) return null;
    const people = peopleUntilTurn(pub, priv);
    return people === null ? null : waitText(people, pub.currentSpeakerSeat !== null);
  };
  if (challenge !== null && (challenge.stage === 'call' || challenge.stage === 'grant')) {
    const holder = codename(pub, challenge.holderSeat);
    const mine = me !== null && challenge.holderSeat === me;
    let text: string;
    if (challenge.stage === 'call') {
      text = mine
        ? 'Hands are going up to challenge you'
        : canChallenge(pub, priv, challenge.holderSeat)
          ? `Challenge ${holder}? Raise your hand`
          : `Hands are going up to challenge ${holder}`;
    } else {
      text = mine ? 'Choose who answers you' : `${holder} is choosing who answers`;
    }
    return { state: 'challenge', text, swatchSeat: challenge.holderSeat, wait: wait() };
  }
  const speaker = pub.currentSpeakerSeat;
  if (speaker === null || !isSpeakingPhase(pub)) {
    return { state: 'hidden', text: '', swatchSeat: null, wait: null };
  }
  const name = codename(pub, speaker);
  const mine = me !== null && speaker === me;
  const answering = challenge !== null && challenge.stage === 'speaking' && challenge.challengerSeat === speaker;
  const holder = challenge !== null ? codename(pub, challenge.holderSeat) : '';
  if (pub.reviewing) {
    return mine
      ? { state: 'locked', text: 'The Narrator is reading your message', swatchSeat: speaker, wait: null }
      : { state: 'other', text: `The Narrator is reading ${name}'s message`, swatchSeat: speaker, wait: wait() };
  }
  if (mine) {
    if (priv.submitted) return { state: 'locked', text: 'Sent: you can still edit it', swatchSeat: speaker, wait: null };
    const text = answering
      ? `Your challenge: answer ${holder}`
      : isIcebreaker(pub)
        ? 'Your turn: answer the question'
        : pub.phase === 'day_trial'
          ? 'Your turn: defend yourself'
          : 'Your turn: type your message';
    return { state: 'mine', text, swatchSeat: speaker, wait: null };
  }
  const text = answering
    ? `${name} is challenging ${holder}`
    : isIcebreaker(pub)
      ? `${name} is answering the ice breaker`
      : pub.phase === 'day_trial'
        ? `${name} is typing their defence`
        : `${name} is typing`;
  return { state: 'other', text, swatchSeat: speaker, wait: wait() };
}

/** The red screen border: your turn, nothing sent, not reviewing, and no challenge call or grant. */
export function vignetteOn(pub: PublicState, priv: PrivateState): boolean {
  return isMySpeakingTurn(pub, priv) && !priv.submitted && !pub.reviewing && !isChallengeWindow(pub);
}

export interface ComposeStatusInput {
  open: boolean;
  seconds: number;
  typed: string;
  autoSend: boolean;
}

export function composeStatus(pub: PublicState, priv: PrivateState, input: ComposeStatusInput): string {
  const me = priv.yourSeat;
  const mySpeaking = isMySpeakingTurn(pub, priv);
  const challenger = pub.challenge?.stage === 'speaking' && pub.challenge.challengerSeat === me;
  const label = challenger ? 'Your challenge' : 'Your turn';
  const s = input.seconds;
  if (mySpeaking && pub.reviewing) return 'Time is up. The Narrator is reading your message.';
  if (mySpeaking && !input.open) return 'Time is up.';
  if (input.open) {
    if (priv.submitted) {
      if (priv.sentText !== null && input.typed === priv.sentText) {
        return `Sent, ${s}s left. You can still edit it and send again.`;
      }
      return input.autoSend
        ? `Edited, ${s}s left. Your latest text goes out when time runs out.`
        : `Edited, ${s}s left. Press Enter to update it, or the sent version goes out.`;
    }
    if (input.autoSend) {
      return input.typed !== ''
        ? `${label}: ${s}s. What you typed goes out when time runs out.`
        : `${label}: ${s}s to type.`;
    }
    return `${label}: ${s}s to send.`;
  }
  if (isIcebreaker(pub) && pub.icebreaker?.question === null) {
    return 'The Narrator is choosing the ice breaker question. Everyone answers it in turn.';
  }
  const people = peopleUntilTurn(pub, priv);
  const someoneTyping = pub.currentSpeakerSeat !== null;
  if (pub.phase === 'day_discussion') {
    return people === null
      ? 'No more turns for you in this discussion.'
      : `${waitText(people, someoneTyping)}. Keep typing; send when it comes.`;
  }
  if (pub.phase === 'day_trial') {
    if (me === null || !pub.suspects.includes(me)) return 'Only the accused speak during the trial.';
    return people === null
      ? 'You have had your turn to defend yourself.'
      : `${waitText(people, someoneTyping)}. Draft your defence; send on your turn.`;
  }
  return 'You can draft now and send on your next turn.';
}

// ---------------------------------------------------------------------------
// Challenges (7.10.5)
// ---------------------------------------------------------------------------

/** Mirrors the server: may this player challenge `holderSeat` now? */
export function canChallenge(pub: PublicState, priv: PrivateState, holderSeat: number | null): boolean {
  const me = priv.yourSeat;
  return (
    pub.config.challenges &&
    pub.phase === 'day_discussion' &&
    !isIcebreaker(pub) &&
    pub.discussionRound >= 1 &&
    canPlay(pub, priv) &&
    me !== null &&
    holderSeat !== null &&
    holderSeat !== me &&
    !pub.challengesUsed.includes(me) &&
    pub.upcomingSpeakers[0] !== me
  );
}

function raiseButton(pub: PublicState, priv: PrivateState, holderSeat: number): string {
  return priv.challengeRaised
    ? '<button type="button" class="challenge-raise chosen" data-challenge="down" data-focus-key="challenge" aria-pressed="true">✋ Hand up: lower it</button>'
    : `<button type="button" class="challenge-raise" data-challenge="up" data-focus-key="challenge" aria-pressed="false">✋ Raise hand to challenge ${nameHtml(pub, holderSeat)}</button>`;
}

function challengeHtml(pub: PublicState, priv: PrivateState): string {
  const challenge = pub.challenge;
  if (challenge === null) return '';
  const me = priv.yourSeat;
  const holder = nameHtml(pub, challenge.holderSeat);
  const seconds = pub.config.challengeSeconds;
  if (challenge.stage === 'call') {
    if (challenge.holderSeat === me) {
      return '<p class="hint"><b>Challenge call.</b> Anyone who wants to answer your message right now can raise a hand. The hands go up together when the clock runs out, then you give the floor to one of them, or keep it.</p>';
    }
    if (canChallenge(pub, priv, challenge.holderSeat)) {
      return (
        `<p class="hint"><b>Challenge ${holder}?</b> Raise your hand to answer that message right now, out of turn. The hands go up together when the clock runs out, then ${holder} gives the floor to one of them or keeps it. The one chosen gets ${seconds} seconds. You get one challenge a day.</p>` +
        raiseButton(pub, priv, challenge.holderSeat)
      );
    }
    let reason = '';
    if (me !== null && canPlay(pub, priv)) {
      if (pub.challengesUsed.includes(me)) reason = 'You have had your challenge today.';
      else if (pub.upcomingSpeakers[0] === me) reason = 'You speak next, so your turn is coming anyway.';
    }
    return `<p class="hint"><b>Challenge call.</b> Players can raise a hand to answer ${holder}'s message out of turn. ${reason}</p>`;
  }
  if (challenge.stage === 'grant') {
    const hands = challenge.hands;
    const names = hands.map((seat) => `${nameHtml(pub, seat)}`);
    if (challenge.holderSeat === me) {
      const lead =
        hands.length === 1 ? `<b>${names[0] ?? ''} wants to answer you.</b>` : `<b>${joinNames(names)} want to answer you.</b>`;
      const choice = priv.challengeChoice;
      const buttons = hands
        .map((seat) => {
          const chosen = choice === seat;
          return `<button type="button" class="challenge-grant${chosen ? ' chosen' : ''}" data-grant="${seat}" data-focus-key="grant-${seat}" aria-pressed="${chosen}">Give the floor to ${nameHtml(pub, seat)}</button>`;
        })
        .join('');
      const keepChosen = choice === 'keep';
      const keep = `<button type="button" class="challenge-grant keep${keepChosen ? ' chosen' : ''}" data-grant="keep" data-focus-key="grant-keep" aria-pressed="${keepChosen}">Keep the floor</button>`;
      const status =
        choice === null
          ? 'Nobody chosen yet. If the clock runs out first, you keep the floor.'
          : choice === 'keep'
            ? '<b>You are keeping the floor.</b> The table sees it when the clock runs out.'
            : `<b>You are giving the floor to ${nameHtml(pub, choice)}.</b> They get ${seconds} seconds to answer you.`;
      return (
        `<p class="hint">${lead}${hands.length === 1 ? ' Give them the floor' : ' Give the floor to one of them'}, or keep it. Everyone sees your choice when the clock runs out.</p>` +
        `<div class="btns grant-list">${buttons}${keep}</div><p class="selected">${status}</p>`
      );
    }
    if (me !== null && hands.includes(me)) {
      const others = hands.filter((seat) => seat !== me).map((seat) => nameHtml(pub, seat));
      return others.length === 0
        ? `<p class="hint"><b>You</b> raised your hand to answer ${holder}. ${holder} decides who gets the floor.</p>`
        : `<p class="hint"><b>You</b> and <b>${joinNames(others)}</b> raised your hands to answer ${holder}. ${holder} decides who gets the floor.</p>`;
    }
    if (hands.length === 0) return `<p class="hint">Nobody raised a hand to answer ${holder}.</p>`;
    return hands.length === 1
      ? `<p class="hint"><b>${names[0] ?? ''}</b> raised a hand to answer ${holder}. ${holder} decides who gets the floor.</p>`
      : `<p class="hint"><b>${joinNames(names)}</b> raised their hands to answer ${holder}. ${holder} decides who gets the floor.</p>`;
  }
  if (challenge.challengerSeat === me) {
    return `<p class="hint"><b>Your challenge.</b> ${holder} gave you the floor. Answer their message in the box below and press <b>Send</b> before the clock runs out. Your own turn still comes later.</p>`;
  }
  return `<p class="hint"><b>${nameHtml(pub, challenge.challengerSeat)}</b> is answering ${holder} out of turn. Then the order carries on.</p>`;
}

// ---------------------------------------------------------------------------
// Table targets (6.3)
// ---------------------------------------------------------------------------

/** Seats whose characters respond to a click, or null for none. */
export function seatsSelectable(pub: PublicState, priv: PrivateState): number[] | null {
  if (!canPlay(pub, priv) || priv.yourSeat === null) return null;
  const me = priv.yourSeat;
  const living = livingSeats(pub);
  if (pub.phase === 'blackout') {
    switch (priv.role) {
      case 'infiltrator':
        return living.filter((seat) => seat !== me && !priv.blackoutPartners.includes(seat));
      case 'guardian':
        return living;
      case 'examiner':
        return living.filter((seat) => seat !== me);
      default:
        return null;
    }
  }
  if (pub.phase === 'day_accuse' && !pub.accusationsRevealed) {
    return living.filter((seat) => seat !== me);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Blackout signals (7.10.2)
// ---------------------------------------------------------------------------

export function signalText(pub: PublicState, priv: PrivateState, signal: BlackoutSignal): string {
  const who = codename(pub, signal.fromSeat);
  const fromMastermind = signal.fromSeat === priv.blackoutMastermindSeat;
  if (signal.targetSeat === null) {
    return fromMastermind ? `${who} has cancelled the erase` : `${who} has withdrawn the suggestion`;
  }
  const target = codename(pub, signal.targetSeat);
  return fromMastermind ? `${who} has selected ${target} to erase` : `${who} has suggested ${target} to erase`;
}

function latestSignal(priv: PrivateState, seat: number): BlackoutSignal | undefined {
  return priv.blackoutSignals.filter((s) => s.fromSeat === seat).sort((a, b) => a.at - b.at).at(-1);
}

// ---------------------------------------------------------------------------
// Role card (7.5)
// ---------------------------------------------------------------------------

export function kindWords(team: Team, side: PublicState['config']['infiltratorSide']): 'humans' | 'machines' {
  return kindOfTeam(team, side) === 'ai' ? 'machines' : 'humans';
}

function statusReportBlock(pub: PublicState): string {
  const report = pub.latestStatusReport;
  const head = `<p class="status-report"><b>Status reports remaining: ${pub.statusReportsRemaining}/${STATUS_REPORT_LIMIT}</b></p>`;
  const body =
    report !== null
      ? `<p class="status-report-last">Day ${report.day} morning report: <b>${plural(report.hunters, 'Hunter')}</b> and <b>${plural(report.infiltrators, 'Infiltrator')}</b> remained.</p>`
      : '<p class="muted">Raise a hand in the morning vote to request a report. A majority must agree.</p>';
  return `<div class="status-block">${head}${body}</div>`;
}

function revealedRolesBlock(pub: PublicState): string {
  const revealed = pub.players.filter((p) => p.revealedRole !== null);
  if (revealed.length === 0) return '';
  const side = pub.config.infiltratorSide;
  const items = revealed
    .map(
      (p) =>
        `<li>${escapeHtml(p.codename)}: <b>${escapeHtml(roleLabel(p.revealedRole as Role, side))}</b> · ${p.alive ? 'survived' : 'eliminated'}</li>`,
    )
    .join('');
  return `<details class="public-reveals" open><summary>Revealed roles</summary><ul>${items}</ul></details>`;
}

export function teamSentence(pub: PublicState, priv: PrivateState): string {
  if (priv.role === 'infiltrator') {
    return 'Every human at this table is in disguise as an AI. Every machine is hunting them.';
  }
  const n = pub.config.aiCount;
  return n === 1
    ? 'Every human is on your team. This table started with one AI pretending to be human.'
    : `Every human is on your team. This table started with ${n} AI pretending to be human.`;
}

export function roleCardHtml(pub: PublicState, priv: PrivateState): string {
  if (!isSeated(priv) || priv.yourSeat === null || priv.role === null) {
    return `<h3>Spectating</h3><p>Watch, remember, and jump in next round.</p>${statusReportBlock(pub)}${revealedRolesBlock(pub)}`;
  }
  const me = pub.players.find((p) => p.seat === priv.yourSeat);
  const side = pub.config.infiltratorSide;
  const role = priv.role;
  const team = teamOf(role);
  const parts: string[] = [];
  parts.push(
    `<h3><button type="button" class="collapse small" title="Collapse" aria-label="Collapse role card" aria-expanded="true">▾</button><span class="you-chip">YOU</span><span class="codename">${escapeHtml(me?.codename ?? '')}</span></h3>`,
  );
  if (me !== undefined) {
    parts.push(
      `<p class="look"><span class="swatch round" style="--c:${escapeHtml(me.look.color)}"></span>${escapeHtml(describeLook(me.look))} <button type="button" class="find-me small" title="Swing the camera onto your character">Find me</button></p>`,
    );
  }
  const label = priv.isMastermind ? 'Human Mastermind' : roleLabel(role, side);
  parts.push(
    `<p class="role ${team}">${escapeHtml(label)} · ${team === 'infiltrator' ? 'in disguise' : 'the Hunters'}</p>`,
  );
  parts.push(`<p>${teamSentence(pub, priv)}</p>`);
  parts.push(`<p class="muted">${ROLE_BLURB[role]}</p>`);
  if (role === 'infiltrator') {
    if (priv.blackoutPartners.length > 0) {
      const names = priv.blackoutPartners.map((seat) => nameHtml(pub, seat)).join(', ');
      parts.push(`<p>${priv.blackoutPartners.length === 1 ? 'Your partner' : 'Your partners'}: <b>${names}</b></p>`);
    } else if (priv.partnerCount > 0) {
      parts.push(
        `<p>You have <b>${plural(priv.partnerCount, 'partner')}</b> left at this table. You can only see who during a blackout.</p>`,
      );
    } else {
      parts.push('<p>You are the only human here.</p>');
    }
    const mm = priv.blackoutMastermindSeat;
    if (mm !== null && mm !== priv.yourSeat) parts.push(`<p>Mastermind: <b>${nameHtml(pub, mm)}</b></p>`);
  }
  if (role === 'examiner' && priv.examinations.length > 0) {
    const items = priv.examinations
      .map((e) => {
        const kind = kindOfTeam(e.team, side) === 'ai' ? 'AI' : 'human';
        return `<li>${nameHtml(pub, e.seat)}: <b>${kind}</b> (Blackout ${e.blackout})</li>`;
      })
      .join('');
    parts.push(`<ul class="examinations">${items}</ul>`);
  }
  if (!isAlive(pub, priv.yourSeat)) parts.push('<p class="out"><b>You are out.</b> You can watch but not act.</p>');
  parts.push(statusReportBlock(pub));
  parts.push(revealedRolesBlock(pub));
  return parts.join('');
}

// ---------------------------------------------------------------------------
// Identity card (7.6)
// ---------------------------------------------------------------------------

export function identityHtml(pub: PublicState, priv: PrivateState): string {
  const me = pub.players.find((p) => p.seat === priv.yourSeat);
  if (me === undefined || priv.role === null) return '';
  const side = pub.config.infiltratorSide;
  const team = teamOf(priv.role);
  const own = kindWords(team, side);
  const other = own === 'humans' ? 'machines' : 'humans';
  const alone = team === 'infiltrator' && priv.partnerCount === 0;
  const teamLine = alone
    ? 'Every other seat at this table is a machine, and all of them are hunting you.'
    : `All the <b>${own}</b> at this table are your team. The <b>${other}</b> are the other side. Work out which seats they are in.`;
  let partnerLine = '';
  if (team === 'infiltrator') {
    if (priv.partnerCount > 0) {
      const lead = `You have <b>${plural(priv.partnerCount, 'partner')}</b> at this table. You will see who during a blackout. `;
      const mm = priv.isMastermind
        ? 'You are the <b>Mastermind</b>: during a blackout only your Erase counts, and they suggest.'
        : priv.partnerCount === 1
          ? 'They are the <b>Mastermind</b>: during a blackout they make the call and you suggest.'
          : 'One of them is the <b>Mastermind</b>: during a blackout they make the call and you suggest.';
      partnerLine = `<p>${lead}${mm}</p>`;
    } else {
      partnerLine = '<p>You are the only human here, so the choice in every blackout is yours. Nobody else knows.</p>';
    }
  }
  return (
    `<div class="card identity-card ${team}" role="dialog" aria-modal="true" aria-labelledby="identity-title">` +
    '<p class="identity-kicker">The cards are dealt</p>' +
    `<h2 id="identity-title">You are <span class="identity-name">${escapeHtml(me.codename)}</span></h2>` +
    '<div class="identity-look">' +
    `<span class="identity-avatar" style="--c:${escapeHtml(me.look.color)};--s:${escapeHtml(me.look.skin)}" aria-hidden="true"><span class="identity-head"></span><span class="identity-body"></span></span>` +
    `<div><p>Look for <b>${escapeHtml(describeLook(me.look))}</b>. A golden arrow bobs over your head, a ring glows under your feet, and your name tag says <b>YOU</b>.</p>` +
    '<p class="muted">Other players see only your codename and look, never that marker.</p></div></div>' +
    `<div class="identity-role ${team}"><span class="identity-role-name">${escapeHtml(priv.isMastermind ? 'Human Mastermind' : roleLabel(priv.role, side))}</span><span class="identity-team">${team === 'infiltrator' ? 'in disguise' : 'the Hunters'}</span></div>` +
    `<p>${ROLE_BLURB[priv.role]}</p><p>${teamLine}</p>${partnerLine}` +
    '<div class="row"><button type="button" id="identity-find" class="primary">Show me at the table</button>' +
    '<button type="button" id="identity-ok">Got it</button>' +
    '<button type="button" id="identity-menu" class="small">Main menu</button>' +
    '<span class="muted">Your role card stays in the top left.</span></div></div>'
  );
}

// ---------------------------------------------------------------------------
// Action panel (7.10)
// ---------------------------------------------------------------------------

const THUMBS =
  '<div class="btns"><button type="button" data-g="thumbs_up" data-focus-key="g-up" class="small" aria-label="Thumbs up">👍 Thumbs up</button>' +
  '<button type="button" data-g="thumbs_down" data-focus-key="g-down" class="small" aria-label="Thumbs down">👎 Thumbs down</button></div>';

function blackoutHtml(pub: PublicState, priv: PrivateState, aim: number | null): string {
  const me = priv.yourSeat;
  const living = livingSeats(pub);
  const target = priv.blackoutTarget;
  if (priv.role === 'infiltrator') {
    const mastermind = priv.isMastermind;
    const mmSeat = priv.blackoutMastermindSeat;
    const mmName = mmSeat !== null ? nameHtml(pub, mmSeat) : 'The Mastermind';
    const partners = priv.blackoutPartners;
    const hint = mastermind
      ? `<b>You are the Mastermind.</b> Only your Erase counts. Pick a target, then press <b>Erase</b>.${partners.length === 0 ? '' : partners.length === 1 ? ' Your partner can only suggest.' : ' Your partners can only suggest.'}`
      : `<b>${mmName}</b> is the Mastermind and makes the call. Pick a target, then press <b>Suggest</b>.`;
    let status: string;
    if (mastermind) {
      status =
        target === null
          ? 'Nobody is selected. <b>Nobody is erased this blackout</b> unless you press Erase.'
          : `You have selected <b>${nameHtml(pub, target)}</b> to erase. They are erased when the lights come back unless they are shielded.`;
    } else {
      const signal = mmSeat !== null ? latestSignal(priv, mmSeat) : undefined;
      status =
        signal === undefined || signal.targetSeat === null
          ? `${mmName} has not selected anyone to erase yet.`
          : `${mmName} has selected <b>${nameHtml(pub, signal.targetSeat)}</b> to erase.`;
    }
    const chips = living
      .filter((seat) => seat !== me && !partners.includes(seat))
      .map((seat) => {
        const cls = target === seat ? ' chosen' : aim === seat ? ' aim' : '';
        return `<button type="button" class="small${cls}" data-aim="${seat}" data-focus-key="aim-${seat}" aria-pressed="${aim === seat || target === seat}">${nameHtml(pub, seat)}</button>`;
      })
      .join('');
    const verb = mastermind ? 'erase' : 'suggest';
    const order =
      aim === null
        ? `<button type="button" class="order-button" disabled data-focus-key="order">Pick a target to ${verb}</button>`
        : `<button type="button" class="order-button ${verb}" data-order data-focus-key="order">${mastermind ? 'Erase' : 'Suggest'} ${nameHtml(pub, aim)}</button>`;
    const undo =
      target !== null
        ? `<button type="button" class="small" data-n="clear" data-focus-key="clear">${mastermind ? 'Cancel erase' : 'Withdraw suggestion'}</button>`
        : '';
    const feed = partners
      .filter((seat) => seat !== mmSeat)
      .map((seat) => latestSignal(priv, seat))
      .filter((s): s is BlackoutSignal => s !== undefined)
      .map((s) => `<li>${escapeHtml(signalText(pub, priv, s))}</li>`)
      .join('');
    return (
      `<p class="hint">${hint}</p><p class="selected">${status}</p>` +
      `<div class="btns blackout-targets" role="group" aria-label="Targets">${chips}</div>${order}${undo}` +
      (feed !== '' ? `<ul class="blackout-feed" aria-label="Partner signals">${feed}</ul>` : '')
    );
  }
  if (priv.role === 'guardian') {
    const status =
      target === null
        ? '<b>Nobody is shielded this blackout.</b> Press Shield to protect someone.'
        : target === me
          ? 'You have shielded <b>yourself</b> this blackout. If the AI choose you, nobody is erased.'
          : `You have shielded <b>${nameHtml(pub, target)}</b> this blackout. If the AI choose them, nobody is erased.`;
    const chips = living
      .map((seat) => {
        const cls = target === seat ? ' chosen' : aim === seat ? ' aim' : '';
        const label = seat === me ? `${nameHtml(pub, seat)} (you)` : nameHtml(pub, seat);
        return `<button type="button" class="small${cls}" data-aim="${seat}" data-focus-key="aim-${seat}" aria-pressed="${aim === seat || target === seat}">${label}</button>`;
      })
      .join('');
    const order =
      aim === null
        ? '<button type="button" class="order-button" disabled data-focus-key="order">Pick a player to shield</button>'
        : `<button type="button" class="order-button immune" data-order data-focus-key="order">${aim === me ? 'Shield yourself' : `Shield ${nameHtml(pub, aim)}`}</button>`;
    const undo = target !== null ? '<button type="button" class="small" data-n="clear" data-focus-key="clear">Cancel shield</button>' : '';
    return (
      '<p class="hint">Pick a player, yourself included, then press <b>Shield</b>.</p>' +
      `<p class="selected">${status}</p><div class="btns blackout-targets shield" role="group" aria-label="Players">${chips}</div>${order}${undo}`
    );
  }
  if (priv.role === 'examiner') {
    const buttons = living
      .filter((seat) => seat !== me)
      .map((seat) => {
        const chosen = target === seat;
        return `<button type="button" class="small${chosen ? ' chosen' : ''}" data-select-seat="${seat}" data-focus-key="exam-${seat}" aria-pressed="${chosen}">Examine ${nameHtml(pub, seat)}</button>`;
      })
      .join('');
    return (
      '<p class="hint">Choose a player to examine this blackout. Choose them again to cancel.</p>' +
      `<p class="selected">Examining: <b>${target === null ? 'nobody' : nameHtml(pub, target)}</b></p>` +
      `<div class="btns blackout-targets" role="group" aria-label="Players">${buttons}</div>`
    );
  }
  return '<p class="hint">You wait in the dark. The AI are choosing.</p>';
}

function statusTally(pub: PublicState): string {
  const vote = pub.statusVote;
  if (vote === null) return '';
  return `<p class="tally"><b>${vote.hands.length}/${vote.eligible}</b> hands raised. <b>${vote.required}</b> needed. <b>${pub.statusReportsRemaining}/${STATUS_REPORT_LIMIT}</b> reports remain.</p>`;
}

function statusVoteHtml(pub: PublicState, priv: PrivateState, active: boolean): string {
  const vote = pub.statusVote;
  if (vote === null) return '<p class="hint">Listen to the Narrator.</p>';
  if (vote.resolved) {
    return `<p class="hint">${vote.approved === true ? 'The table requested a status report.' : 'The request did not pass. No report was spent.'}</p>${statusTally(pub)}`;
  }
  if (!active) return `<p class="hint">The table is voting to request a status report.</p>${statusTally(pub)}`;
  const up = priv.statusVoteRaised;
  return (
    '<p class="question">Request a status report?</p>' +
    `<p class="hint">Raise your hand to hear how many Hunters and Infiltrators remain. The table can receive only ${numberWord(STATUS_REPORT_LIMIT)} reports per game. Your hand is visible to everyone.</p>` +
    '<div class="vote-answer">' +
    `<button type="button" class="yes${up ? ' chosen' : ''}" data-status-vote="up" data-focus-key="sv-up" aria-pressed="${up}">${up ? '✋ Hand raised' : 'Yes, raise my hand'}</button>` +
    `<button type="button" class="no${up ? '' : ' chosen'}" data-status-vote="down" data-focus-key="sv-down" aria-pressed="${!up}">Keep my hand down</button>` +
    `</div>${statusTally(pub)}`
  );
}

function discussionHtml(pub: PublicState, priv: PrivateState): string {
  const me = priv.yourSeat;
  const speaker = pub.currentSpeakerSeat;
  if (isIcebreaker(pub)) {
    const question = pub.icebreaker?.question ?? null;
    if (question === null) {
      return '<p class="hint"><b>Ice breaker.</b> The Narrator is choosing a question for the table. Everyone answers it in turn before the discussion starts.</p>';
    }
    const q = `<div class="icebreaker-question"><span>Ice breaker</span>${escapeHtml(question)}</div>`;
    if (speaker !== null && speaker === me) {
      return `${q}<p class="hint"><b>Your turn.</b> Type your answer in the box below and press <b>Send</b> before the clock runs out.</p>${THUMBS}`;
    }
    const who = speaker !== null ? `<b>${nameHtml(pub, speaker)}</b>` : '<b>The next player</b>';
    const tip =
      priv.role === 'infiltrator'
        ? 'Answer it like a real AI would: the machines are listening for an answer that sounds made up.'
        : 'Listen for answers that sound made up: too neat, too generic or oddly vague.';
    return `${q}<p class="hint">Everyone answers this in turn. ${who} is answering now. ${tip}</p>${THUMBS}`;
  }
  if (pub.challenge !== null) return `${challengeHtml(pub, priv)}${THUMBS}`;
  if (speaker === null) return '<p class="hint"><b>The discussion is over.</b> Accusations are next.</p>';
  if (speaker === me) return `<p class="hint"><b>Your turn.</b> Send your message below before the clock runs out.</p>${THUMBS}`;
  const name = nameHtml(pub, speaker);
  let early = '';
  if (canChallenge(pub, priv, speaker) && !pub.reviewing) {
    early =
      raiseButton(pub, priv, speaker) +
      `<p class="muted">Want to answer ${name} as soon as the message is out? Raise your hand now (or press <b>C</b>). Nobody sees it until the hands go up together.</p>`;
  }
  return `<p class="hint"><b>${name}</b> is typing. You can give a thumbs up or thumbs down to what was said.</p>${early}${THUMBS}`;
}

export function accusationsNeeded(pub: PublicState): { needed: number; others: number } {
  const living = livingSeats(pub).length;
  return { needed: Math.floor((living - 1) / 2) + 1, others: living - 1 };
}

function accuseHtml(pub: PublicState, priv: PrivateState): string {
  if (pub.accusationsRevealed) {
    const suspects = pub.suspects;
    if (suspects.length === 0) {
      return '<p class="hint"><b>The accusations are in.</b> Nobody was accused by a majority, so there is no trial and nobody leaves today.</p>';
    }
    const names = joinNames(suspects.map((s) => nameHtml(pub, s)));
    return `<p class="hint"><b>The accusations are in.</b> On trial: <b>${names}</b>. ${suspects.length === 1 ? 'They get' : 'Each of them gets'} one turn to defend themselves, then the table votes.</p>`;
  }
  const me = priv.yourSeat;
  const { needed, others } = accusationsNeeded(pub);
  const mine = priv.yourAccusations;
  const buttons = livingSeats(pub)
    .filter((seat) => seat !== me)
    .map((seat) => {
      const chosen = mine.includes(seat);
      return `<button type="button" class="small${chosen ? ' chosen' : ''}" data-select-seat="${seat}" data-focus-key="acc-${seat}" aria-pressed="${chosen}">Accuse ${nameHtml(pub, seat)}</button>`;
    })
    .join('');
  const accusing = mine.length === 0 ? 'nobody' : joinNames(mine.map((s) => nameHtml(pub, s)));
  return (
    `<p class="hint"><b>Accuse.</b> Choose every player you suspect; choose again to clear. Anyone accused by <b>${needed} of the other ${others}</b> stands trial. All accusations are shown afterwards.</p>` +
    `<p class="selected">Accusing: <b>${accusing}</b></p><div class="btns accuse-targets" role="group" aria-label="Accuse">${buttons}</div>`
  );
}

function trialHtml(pub: PublicState, priv: PrivateState): string {
  const me = priv.yourSeat;
  const accused = joinNames(pub.suspects.map((s) => nameHtml(pub, s)));
  const speaker = pub.currentSpeakerSeat;
  if (speaker === null) {
    return `<p class="hint"><b>The trial is over.</b> Next is the final vote, and only <b>${accused}</b> can be voted for.</p>`;
  }
  if (speaker === me) {
    return `<p class="hint"><b>You are on trial.</b> This is your one turn to defend yourself. Type your defence in the box below and press <b>Send</b> before the clock runs out. After the defences, everyone votes among the accused.</p>${THUMBS}`;
  }
  let tail: string;
  if (me === null || !pub.suspects.includes(me)) {
    tail = 'You cannot speak now. Listen to each defence, then vote among the accused. You can give a thumbs up or thumbs down below.';
  } else if (pub.upcomingSpeakers.includes(me)) {
    tail = 'You are on trial too. Draft your defence in the box below and press <b>Send</b> when your turn comes.';
  } else {
    tail = 'You have had your turn. Listen to the others, then everyone votes among the accused.';
  }
  return `<p class="hint"><b>Trial.</b> Each accused player gets one turn to defend themselves. <b>${nameHtml(pub, speaker)}</b> is defending now. On trial: <b>${accused}</b>. ${tail}</p>${THUMBS}`;
}

function handTally(pub: PublicState): string {
  if (pub.hands.length === 0) return '';
  const items = pub.hands
    .map((h) => {
      const voters = h.voters.length > 0 ? ` (${joinNames(h.voters.map((v) => nameHtml(pub, v)))})` : '';
      return `<li><b>${nameHtml(pub, h.seat)}</b>: ${plural(h.voters.length, 'hand')}${voters}</li>`;
    })
    .join('');
  return `<ul class="hand-tally" aria-label="Hands shown">${items}</ul>`;
}

function voteHtml(pub: PublicState, priv: PrivateState, active: boolean): string {
  const me = priv.yourSeat;
  const candidate = pub.voteCandidateSeat;
  let body: string;
  if (candidate === null) {
    body = '<p class="hint"><b>Final vote.</b> The Narrator calls each accused player in turn. Raise your hand for the one you want out.</p>';
  } else if (pub.handsUp) {
    const latest = pub.hands.at(-1);
    const count = latest?.seat === candidate ? latest.voters.length : 0;
    const mine = me !== null && latest?.seat === candidate && latest.voters.includes(me);
    body = `<p class="hint"><b>Hands up for ${nameHtml(pub, candidate)}:</b> ${plural(count, 'vote')}.${mine ? ' Yours is one of them.' : ''}</p>`;
  } else if (!active) {
    body = `<p class="question">The table is voting on <b>${nameHtml(pub, candidate)}</b>.</p>`;
  } else {
    const question = `<p class="question">Are you voting to eliminate <b>${nameHtml(pub, candidate)}</b>?</p>`;
    if (candidate === me) {
      body = `${question}<p class="hint">The table is voting on you. You cannot vote for yourself.</p>`;
    } else if (priv.yourVote !== null && priv.yourVote !== candidate) {
      body = `${question}<div class="vote-status raised">✋ Your hand went up for <b>${nameHtml(pub, priv.yourVote)}</b>. You have one vote, so it stays down now.</div>`;
    } else {
      const up = priv.yourVote === candidate;
      body =
        question +
        '<div class="vote-answer">' +
        `<button type="button" class="yes${up ? ' chosen' : ''}" data-hand="up" data-focus-key="hand-up" aria-pressed="${up}">${up ? '✋ Hand raised' : 'Yes, raise my hand'}</button>` +
        `<button type="button" class="no${up ? '' : ' chosen'}" data-hand="down" data-focus-key="hand-down" aria-pressed="${!up}">No</button></div>` +
        (up
          ? `<div class="vote-status raised">✋ <b>Your hand is up</b> for <b>${nameHtml(pub, candidate)}</b>. The table sees it when the clock runs out, and you can still take it down.</div>`
          : '<div class="vote-status">Your hand is down. Most raised hands is out; a tie spares everyone.</div>');
    }
  }
  return body + handTally(pub);
}

function evidenceName(pub: PublicState, seat: number | null): string {
  const player = pub.players.find((p) => p.seat === seat);
  if (player === undefined) return 'Unknown player';
  return `${escapeHtml(player.codename)}${player.alive ? '' : ' (eliminated)'}`;
}

/** Current-day public accusations and final votes (7.10.10). */
export function evidenceHtml(pub: PublicState): string {
  if (!['day_accuse', 'day_trial', 'day_vote', 'day_result', 'game_over'].includes(pub.phase)) return '';
  const parts: string[] = [];
  const accusations = pub.accusationResult;
  const votes = pub.voteResult;
  if (accusations !== null) {
    const lines = accusations.tallies
      .map((t) => {
        const who = t.accusers.length > 0 ? joinNames(t.accusers.map((s) => evidenceName(pub, s))) : 'nobody';
        return `<li><b>${evidenceName(pub, t.seat)}</b>: ${who} (${t.accusers.length}/${t.eligible}${t.onTrial ? '; on trial' : ''})</li>`;
      })
      .join('');
    parts.push(
      `<details class="phase-evidence"${votes === null ? ' open' : ''}><summary>Public accusations</summary><ul>${lines}</ul></details>`,
    );
  }
  if (votes !== null) {
    const verdict =
      votes.eliminatedSeat !== null
        ? `${evidenceName(pub, votes.eliminatedSeat)} was voted out.`
        : votes.tie
          ? 'Tie: nobody eliminated.'
          : 'Nobody eliminated.';
    const lines = votes.votes
      .map((v) => `<li><b>${evidenceName(pub, v.voterSeat)}</b>: ${v.targetSeat === null ? 'abstained' : evidenceName(pub, v.targetSeat)}</li>`)
      .join('');
    parts.push(`<details class="phase-evidence" open><summary>Public final votes</summary><p>${verdict}</p><ul>${lines}</ul></details>`);
  }
  return parts.join('');
}

/** The whole action panel HTML; empty when there is nothing to show. */
export function actionHtml(pub: PublicState, priv: PrivateState, aim: number | null): string {
  if (pub.phase === 'lobby') return '';
  const seated = isSeated(priv);
  const alive = canPlay(pub, priv);
  let body: string;
  if (!seated) body = '<p class="hint">Spectating.</p>';
  else if (!alive && pub.phase !== 'game_over') body = '<p class="hint">You are out of the game. Watch how it ends.</p>';
  else {
    switch (pub.phase) {
      case 'intro':
        body = '<p class="hint">Read your role card. Look at the faces around the table: there is no chat log, so remember who says what.</p>';
        break;
      case 'blackout':
        body = blackoutHtml(pub, priv, aim);
        break;
      case 'lights_on':
        body = '<p class="hint">The lights are back. Listen to the Narrator.</p>';
        break;
      case 'day_status_vote':
        body = statusVoteHtml(pub, priv, true);
        break;
      case 'day_discussion':
        body = discussionHtml(pub, priv);
        break;
      case 'day_accuse':
        body = accuseHtml(pub, priv);
        break;
      case 'day_trial':
        body = trialHtml(pub, priv);
        break;
      case 'day_vote':
        body = voteHtml(pub, priv, true);
        break;
      case 'day_result':
        body = `<p class="hint">${pub.suspects.length > 0 ? 'The votes are in.' : 'No trial today. The next blackout is coming.'}</p>`;
        break;
      case 'game_over':
        body = '<p class="hint">Game over.</p>';
        break;
      default:
        body = '';
    }
  }
  const extra: string[] = [];
  if (pub.phase === 'day_status_vote' && !alive) extra.push(statusVoteHtml(pub, priv, false));
  if (!alive && pub.phase === 'day_vote' && pub.voteCandidateSeat !== null) extra.push(voteHtml(pub, priv, false));
  if (alive && (pub.phase === 'day_accuse' || pub.phase === 'day_vote')) {
    const label = pub.phase === 'day_accuse' ? 'Public reactions (your accusations stay secret)' : 'Public reactions';
    extra.push(`<div class="public-reactions"><p class="muted">${label}</p>${THUMBS}</div>`);
  }
  if (alive && ['day_discussion', 'day_trial', 'day_accuse', 'day_vote'].includes(pub.phase)) {
    extra.push('<p class="muted gestures-note">Public gestures appear together after a short interval.</p>');
  }
  extra.push(evidenceHtml(pub));
  return body + extra.join('');
}

// ---------------------------------------------------------------------------
// Game over (7.11)
// ---------------------------------------------------------------------------

export function gameOverHtml(pub: PublicState, winner: Team, players: readonly FinalReveal[], isHost: boolean): string {
  const side = pub.config.infiltratorSide;
  const headline = winningKind(winner, side) === 'machines' ? 'The machines win.' : 'The humans win.';
  const sub =
    winner === 'infiltrator'
      ? side === 'ai'
        ? 'The AI now equal or outnumber the humans.'
        : 'The humans now equal or outnumber the AI.'
      : side === 'ai'
        ? 'Every AI in disguise was found and voted out. The humans survive.'
        : 'Every human in disguise was found and voted out. The AI survive.';
  const rows = players
    .map((p) => {
      const colour = colourOf(pub, p.seat) ?? '#888888';
      return (
        `<tr class="${p.alive ? '' : 'out'}"><td><span class="swatch" style="--c:${escapeHtml(colour)}"></span>${escapeHtml(p.codename)}</td>` +
        `<td>${roleTitle(p.role)}</td><td class="${p.isAI ? 'kind-ai' : 'kind-human'}">${p.isAI ? 'AI' : 'Human'}</td><td>${p.alive ? 'still in' : 'out'}</td></tr>`
      );
    })
    .join('');
  const again = isHost
    ? '<button type="button" id="again" class="primary">Play again</button>'
    : '<span class="muted">Waiting for the host to start another round.</span>';
  return (
    `<div class="card wide gameover-card" role="dialog" aria-modal="true" aria-labelledby="gameover-title"><h2 id="gameover-title">${headline}</h2><p>${sub}</p>` +
    `<table class="reveal-table"><thead><tr><th scope="col">Player</th><th scope="col">Role</th><th scope="col">Who</th><th scope="col"><span class="visually-hidden">Status</span></th></tr></thead><tbody>${rows}</tbody></table>` +
    `<div class="row">${again}<button type="button" id="gameover-main-menu">Main menu</button></div></div>`
  );
}
