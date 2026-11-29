// Pure HUD rules and copy (build/07 sections 6.3, 7.3 to 7.11). Every function reads only the
// public state, this player's private state, and explicit arguments. Nothing here infers hidden
// roles: kinds and roles come from `priv` (own data) or from `revealedRole`/`finalPlayers` (game over).
// Player-chosen text is escaped; the remaining HTML is authored here.

import {
  STATUS_REPORT_LIMIT,
  blackoutRoundCount,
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
import { roleArtHtml, roleCardKey, roleSignHtml, type RoleCardKey } from './roleCards.js';
import type { TableChallenge } from './scene/types.js';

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

/** `practice` is the guided practice table (build/12), whose blackout has a single round. */
export function phaseLabel(pub: PublicState, practice = false): string {
  const day = pub.dayNumber;
  switch (pub.phase) {
    case 'intro':
      return 'Roles';
    case 'blackout': {
      const base = `Blackout ${blackoutNumber(pub)}`;
      const rounds = practice ? 1 : blackoutRoundCount(pub.config);
      return pub.blackoutRound !== 0 ? `${base} · signal ${pub.blackoutRound}/${rounds}` : base;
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
    return { state: 'challenge', text, swatchSeat: challenge.holderSeat, wait: mine ? null : wait() };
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

/**
 * How the action panel draws the controls that table mode moves onto the characters (build/15). With
 * `atTable` off (the default) the panel keeps every control, as before.
 */
export interface ActionOptions {
  /** Table mode: thumbs and challenge controls sit on the characters instead of in the panel. */
  atTable?: boolean;
  /**
   * Table mode only: where the ice breaker question is. `card` while the card in the middle has it (the panel
   * leaves it out), `arriving` while the card flies onto it (rendered but invisible), `docked` once it is in.
   */
  icebreaker?: 'card' | 'arriving' | 'docked';
}

/**
 * Table mode: should the thumbs show under the message (build/15 section 2.4)? Exactly when the panel used to
 * show them in a speaking phase: seated and alive, a trial with a speaker, or a discussion with an ice breaker
 * question, a challenge or a speaker. The caller adds the table-mode check.
 */
export function reactionsAtTable(pub: PublicState, priv: PrivateState): boolean {
  if (!canPlay(pub, priv)) return false;
  if (pub.phase === 'day_trial') return pub.currentSpeakerSeat !== null;
  if (pub.phase !== 'day_discussion') return false;
  if (isIcebreaker(pub)) return (pub.icebreaker?.question ?? null) !== null;
  return pub.challenge !== null || pub.currentSpeakerSeat !== null;
}

export const NO_TABLE_CHALLENGE: TableChallenge = Object.freeze({ offer: null, grant: null });

/**
 * Table mode: the challenge controls on the characters (build/15 section 4.1). The button sits with the
 * speaker while they type (an early hand) or with the holder during the call; never during the grant or
 * the answer, because a challenge can't be challenged. The pop-ups are for the floor holder in the grant.
 * The caller adds the table-mode check.
 */
export function challengeAtTable(pub: PublicState, priv: PrivateState): TableChallenge {
  if (pub.phase !== 'day_discussion') return NO_TABLE_CHALLENGE;
  const challenge = pub.challenge;
  const holder = challenge === null ? pub.currentSpeakerSeat : challenge.stage === 'call' ? challenge.holderSeat : null;
  const offer =
    holder !== null && !pub.reviewing && canChallenge(pub, priv, holder) ? { seat: holder, raised: priv.challengeRaised } : null;
  const grant =
    challenge?.stage === 'grant' && priv.yourSeat !== null && challenge.holderSeat === priv.yourSeat
      ? { seats: [...challenge.hands], chosen: priv.challengeChoice }
      : null;
  return offer === null && grant === null ? NO_TABLE_CHALLENGE : { offer, grant };
}

function raiseButton(pub: PublicState, priv: PrivateState, holderSeat: number): string {
  return priv.challengeRaised
    ? '<div class="btns challenge-raise"><button type="button" class="small chosen" data-challenge="down" data-focus-key="challenge" aria-pressed="true">✋ Hand up: lower it</button></div>'
    : `<div class="btns challenge-raise"><button type="button" class="small" data-challenge="up" data-focus-key="challenge" aria-pressed="false">✋ Raise hand to challenge ${nameHtml(pub, holderSeat)}</button></div>`;
}

function challengeHtml(pub: PublicState, priv: PrivateState, atTable: boolean): string {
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
      const how = atTable
        ? `Press <b>✋ Challenge</b> under ${holder}'s message (or <b>C</b>)`
        : 'Raise your hand';
      return (
        `<p class="hint"><b>Challenge ${holder}?</b> ${how} to answer that message right now, out of turn. The hands go up together when the clock runs out, then ${holder} gives the floor to one of them or keeps it. The one chosen gets ${seconds} seconds. You get one challenge a day.</p>` +
        (atTable ? '' : raiseButton(pub, priv, challenge.holderSeat))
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
          return `<button type="button" class="small${chosen ? ' chosen' : ''}" data-grant="${seat}" data-focus-key="grant-${seat}" aria-pressed="${chosen}">Give the floor to ${nameHtml(pub, seat)}</button>`;
        })
        .join('');
      const keepChosen = choice === 'keep';
      const keep = `<button type="button" class="small${keepChosen ? ' chosen' : ''}" data-grant="keep" data-focus-key="grant-keep" aria-pressed="${keepChosen}">Keep the floor</button>`;
      const status =
        choice === null
          ? 'Nobody chosen yet. If the clock runs out first, you keep the floor.'
          : choice === 'keep'
            ? '<b>You are keeping the floor.</b> The table sees it when the clock runs out.'
            : `<b>You are giving the floor to ${nameHtml(pub, choice)}.</b> They get ${seconds} seconds to answer you.${atTable ? ' Press the button again to keep it instead.' : ''}`;
      if (atTable) {
        // The Give the floor buttons are the pop-ups over the raised hands (build/15 section 4.2).
        const where = hands.length === 1 ? 'over their head' : 'over the head of the one you choose';
        return (
          `<p class="hint">${lead} Press <b>Give the floor</b> ${where}, or let the clock run out to keep it. Everyone sees your choice when the clock runs out.</p>` +
          `<div class="selected" role="status" aria-live="polite">${status}</div>`
        );
      }
      return (
        `<p class="hint">${lead}${hands.length === 1 ? ' Give them the floor' : ' Give the floor to one of them'}, or keep it. Everyone sees your choice when the clock runs out.</p>` +
        `<div class="btns challenge-grant" role="group" aria-label="Who answers you">${buttons}${keep}</div><div class="selected" role="status" aria-live="polite">${status}</div>`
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

/** One labelled section of the role sheet (build/15 section 5). `body` is authored HTML. */
function sheetBlock(label: string, body: string): string {
  return `<section class="rs-block"><h4>${escapeHtml(label)}</h4>${body}</section>`;
}

/** The latest approved report, only on a table that holds them; nothing before the first one. */
function statusReportBlock(pub: PublicState): string {
  const report = pub.latestStatusReport;
  if (!pub.config.statusReports || report === null) return '';
  return sheetBlock(
    'Status report',
    `<p>Day ${report.day} morning: <b>${plural(report.hunters, 'Hunter')}</b>, <b>${plural(report.infiltrators, 'Infiltrator')}</b> left. ${pub.statusReportsRemaining} of ${STATUS_REPORT_LIMIT} reports remaining.</p>`,
  );
}

/** What each role can do, keyed like the illustrated cards (the Mastermind has its own line). */
export const ROLE_ABILITY: Readonly<Record<RoleCardKey, string>> = Object.freeze({
  hunter: 'No blackout power. Remember. Accuse. Vote.',
  guardian: 'Each blackout, protect one player from being erased. You can protect yourself.',
  examiner: 'Each blackout, check one player and learn if they are human or AI.',
  infiltrator: 'In the blackout, suggest a player to erase. The Mastermind makes the final pick.',
  mastermind: 'In the blackout, you pick the player who is erased. Only your pick counts.',
});

function objectiveText(pub: PublicState, role: Role): string {
  if (role === 'infiltrator') {
    return 'Pretend to be an AI so the machines do not vote you out. The humans win once they equal or outnumber the AI.';
  }
  const n = pub.config.aiCount;
  return n === 1
    ? 'Find the AI pretending to be human and vote it out.'
    : `Find the ${n} AI pretending to be human and vote them out.`;
}

function kindText(role: Role, isMastermind: boolean): string {
  if (role === 'infiltrator') return `Human pretending to be AI · ${isMastermind ? 'Mastermind' : 'Infiltrator'}`;
  return `Human · ${roleTitle(role)}`;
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
  return `<details class="public-reveals" open><summary>Revealed roles</summary><ul style="max-height:20vh;overflow:auto">${items}</ul></details>`;
}

const ROLE_CHIP_ICON =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 13.5 3.6v4c0 3.3-2.3 5.7-5.5 6.9C4.8 13.3 2.5 10.9 2.5 7.6v-4Z" /></svg>';

/** The seated player's chip: the emblem from the role card, the role name and the codename (build/14 section 2.4). */
interface RoleChipSign {
  key: RoleCardKey;
  team: Team;
  out: boolean;
  codename: string;
}

/**
 * The small chip the role card shrinks to (build/13 section 6.1), followed by the whole card. Spectators get the
 * plain chip (the shield icon and a label); a seated player's chip carries the role's sign.
 */
function roleChipWrap(label: string, sheet: string, sign?: RoleChipSign): string {
  const chip =
    sign === undefined
      ? `<button class="role-chip" type="button" title="Show your role card">${ROLE_CHIP_ICON}<span>${escapeHtml(label)}</span></button>`
      : `<button class="role-chip with-sign ${sign.team}${sign.out ? ' out' : ''}" type="button" title="Show your role card">` +
        `${roleSignHtml(sign.key)}${ROLE_CHIP_ICON}` +
        `<span class="role-chip-text"><span class="role-chip-name">${escapeHtml(label)}</span><span class="role-chip-you">You · ${escapeHtml(sign.codename)}</span></span>` +
        '</button>';
  return `${chip}<div class="role-details"><div class="role-sheet">${sheet}</div></div>`;
}

/**
 * The role chip and sheet during a replay (build/16 section 7): one Watching block that names nobody's side. The
 * revealed roles show only once the game is over, as they do for anyone.
 */
export function replayRoleHtml(pub: PublicState): string {
  const claim = pub.config.infiltratorSide === 'humans' ? 'an AI' : 'human';
  return roleChipWrap(
    'Replay',
    '<div class="rs-head"><span class="you-name">Replay</span></div>' +
      sheetBlock('Watching', `<p>Every seat claims to be ${claim}. Who is in disguise stays hidden until the final reveal.</p>`) +
      revealedRolesBlock(pub),
  );
}

/** `practice` drops the status-report block: the practice table never holds that vote. */
export function roleCardHtml(pub: PublicState, priv: PrivateState, practice = false): string {
  const reports = practice ? '' : statusReportBlock(pub);
  if (!isSeated(priv) || priv.yourSeat === null || priv.role === null) {
    return roleChipWrap(
      'Spectating',
      '<div class="rs-head"><span class="you-name">Spectating</span></div>' +
        sheetBlock('Objective', '<p>Watch, remember, and jump in next round.</p>') +
        `${reports}${revealedRolesBlock(pub)}`,
    );
  }
  const me = pub.players.find((p) => p.seat === priv.yourSeat);
  const side = pub.config.infiltratorSide;
  const role = priv.role;
  const team = teamOf(role);
  const alive = isAlive(pub, priv.yourSeat);
  // Short on purpose (build/15 section 5): who you are, what you are after, what you can do, and only
  // what applies now. It never names partners or the Mastermind; the blackouts show those.
  const parts: string[] = [];
  parts.push(
    '<div class="rs-head">' +
      '<button type="button" class="collapse small" title="Shrink to your role name" aria-label="Shrink the role card" aria-expanded="true"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      `<span class="you-chip">YOU</span><span class="you-name">${escapeHtml(me?.codename ?? '')}</span>` +
      `<span class="rs-kind ${team}">${escapeHtml(kindText(role, priv.isMastermind))}${alive ? '' : ' · out'}</span>` +
      '</div>',
  );
  if (!alive) parts.push('<p class="rs-out">You are out. You can watch but not act.</p>');
  parts.push(sheetBlock('Objective', `<p>${escapeHtml(objectiveText(pub, role))}</p>`));
  parts.push(sheetBlock('Ability', `<p>${escapeHtml(ROLE_ABILITY[roleCardKey(role, priv.isMastermind)])}</p>`));
  if (role === 'examiner' && priv.examinations.length > 0) {
    const items = priv.examinations
      .map((e) => {
        const kind = kindOfTeam(e.team, side) === 'ai' ? 'AI' : 'human';
        return `<li>${nameHtml(pub, e.seat)}: <b>${kind}</b> <span>blackout ${e.blackout}</span></li>`;
      })
      .join('');
    parts.push(sheetBlock('Findings', `<ul>${items}</ul>`));
  }
  parts.push(reports);
  parts.push(
    '<div class="rs-actions"><button type="button" class="small find-me" title="Swing the camera onto your character">Find me</button>' +
      '<button type="button" class="small show-card" title="Open your illustrated role card">Show my card</button>' +
      '</div>',
  );
  parts.push(revealedRolesBlock(pub));
  const chip = `${priv.isMastermind ? 'Mastermind' : roleTitle(role)}${alive ? '' : ' · out'}`;
  return roleChipWrap(chip, parts.join(''), {
    key: roleCardKey(role, priv.isMastermind),
    team,
    out: !alive,
    codename: me?.codename ?? '',
  });
}

// ---------------------------------------------------------------------------
// Identity card (7.6)
// ---------------------------------------------------------------------------

/** practice (build/12 section 17.4) drops Main menu: the lesson card has its own Exit. */
export function identityHtml(pub: PublicState, priv: PrivateState, practice = false): string {
  const me = pub.players.find((p) => p.seat === priv.yourSeat);
  if (me === undefined || priv.role === null) return '';
  const team = teamOf(priv.role);
  return (
    `<div class="identity-deal ${team}" role="dialog" aria-modal="true" aria-label="Your role card">` +
    roleArtHtml(roleCardKey(priv.role, priv.isMastermind), me.codename) +
    '<div class="identity-actions">' +
    '<button type="button" id="identity-find" class="primary">Show me at the table</button>' +
    '<button type="button" id="identity-ok">Got it</button>' +
    (practice ? '' : '<button type="button" id="identity-menu" class="small">Main menu</button>') +
    '</div></div>'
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
        const cls = aim === seat ? ' aim' : target === seat ? ' chosen' : '';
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
        ? `<div class="btns"><button type="button" class="small" data-n="clear" data-focus-key="clear">${mastermind ? 'Cancel erase' : 'Withdraw suggestion'}</button></div>`
        : '';
    const feed = priv.blackoutSignals
      .filter((s) => s.fromSeat !== mmSeat)
      .map((s) => `<li>${escapeHtml(signalText(pub, priv, s))}</li>`)
      .join('');
    return (
      `<p class="hint">${hint}</p><div class="selected">${status}</div>` +
      `<div class="blackout-targets" role="group" aria-label="Targets">${chips}</div>${order}${undo}` +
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
        const cls = aim === seat ? ' aim' : target === seat ? ' chosen' : '';
        const label = seat === me ? `${nameHtml(pub, seat)} (you)` : nameHtml(pub, seat);
        return `<button type="button" class="small${cls}" data-aim="${seat}" data-focus-key="aim-${seat}" aria-pressed="${aim === seat || target === seat}">${label}</button>`;
      })
      .join('');
    const order =
      aim === null
        ? '<button type="button" class="order-button" disabled data-focus-key="order">Pick a player to shield</button>'
        : `<button type="button" class="order-button immune" data-order data-focus-key="order">${aim === me ? 'Shield yourself' : `Shield ${nameHtml(pub, aim)}`}</button>`;
    const undo = target !== null ? '<div class="btns"><button type="button" class="small" data-n="clear" data-focus-key="clear">Cancel shield</button></div>' : '';
    return (
      '<p class="hint">Pick a player, yourself included, then press <b>Shield</b>.</p>' +
      `<div class="selected">${status}</div><div class="blackout-targets shield" role="group" aria-label="Players">${chips}</div>${order}${undo}`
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
      `<div class="selected" role="status" aria-live="polite">Examining: <b>${target === null ? 'nobody' : nameHtml(pub, target)}</b></div>` +
      `<div class="blackout-targets" role="group" aria-label="Examine targets">${buttons}</div>`
    );
  }
  return '<p class="hint">You wait in the dark. The AI are choosing.</p>';
}

function statusTally(pub: PublicState): string {
  const vote = pub.statusVote;
  if (vote === null) return '';
  return `<p class="hint" role="status" aria-live="polite"><b>${vote.hands.length}/${vote.eligible}</b> hands raised. <b>${vote.required}</b> needed. <b>${pub.statusReportsRemaining}/${STATUS_REPORT_LIMIT}</b> reports remain.</p>`;
}

function statusVoteHtml(pub: PublicState, priv: PrivateState, active: boolean): string {
  const vote = pub.statusVote;
  if (vote === null) return '<p class="hint">Listen to the Narrator.</p>';
  if (vote.resolved) {
    return `<p class="vote-question">${vote.approved === true ? 'The table requested a status report.' : 'The request did not pass. No report was spent.'}</p>${statusTally(pub)}`;
  }
  if (!active) return `<p class="vote-question">The table is voting to request a status report.</p>${statusTally(pub)}`;
  const up = priv.statusVoteRaised;
  return (
    '<p class="vote-question">Request a status report?</p>' +
    `<p class="hint">Raise your hand to hear how many Hunters and Infiltrators remain. The table can receive only ${numberWord(STATUS_REPORT_LIMIT)} reports per game. Your hand is visible to everyone.</p>` +
    '<div class="btns vote-answer" role="group" aria-label="Request a status report">' +
    `<button type="button" class="small${up ? ' chosen' : ''}" data-status-vote="up" data-focus-key="sv-up" aria-pressed="${up}">${up ? '✋ Hand raised' : 'Yes, raise my hand'}</button>` +
    `<button type="button" class="small${up ? '' : ' chosen'}" data-status-vote="down" data-focus-key="sv-down" aria-pressed="${!up}">Keep my hand down</button>` +
    `</div>${statusTally(pub)}`
  );
}

function discussionHtml(pub: PublicState, priv: PrivateState, options: ActionOptions): string {
  const me = priv.yourSeat;
  const speaker = pub.currentSpeakerSeat;
  const atTable = options.atTable === true;
  // In table mode the thumbs sit under the message on the table instead (build/15 section 2.4).
  const thumbs = atTable ? '' : THUMBS;
  if (isIcebreaker(pub)) {
    const question = pub.icebreaker?.question ?? null;
    if (question === null) {
      return '<p class="hint"><b>Ice breaker.</b> The Narrator is choosing a question for the table. Everyone answers it in turn before the discussion starts.</p>';
    }
    const where = atTable ? (options.icebreaker ?? 'docked') : 'docked';
    const q =
      where === 'card'
        ? ''
        : `<div class="icebreaker-question${where === 'arriving' ? ' arriving' : ''}"><span>Ice breaker</span>${escapeHtml(question)}</div>`;
    if (speaker !== null && speaker === me) {
      return `${q}<p class="hint"><b>Your turn.</b> Type your answer in the box below and press <b>Send</b> before the clock runs out.</p>${thumbs}`;
    }
    const who = speaker !== null ? `<b>${nameHtml(pub, speaker)}</b>` : '<b>The next player</b>';
    const tip =
      priv.role === 'infiltrator'
        ? 'Answer it like a real AI would: the machines are listening for an answer that sounds made up.'
        : 'Listen for answers that sound made up: too neat, too generic or oddly vague.';
    return `${q}<p class="hint">Everyone answers this in turn. ${who} is answering now. ${tip}</p>${thumbs}`;
  }
  if (pub.challenge !== null) return `${challengeHtml(pub, priv, atTable)}${thumbs}`;
  if (speaker === null) return '<p class="hint"><b>The discussion is over.</b> Accusations are next.</p>';
  if (speaker === me) return `<p class="hint"><b>Your turn.</b> Send your message below before the clock runs out.</p>${thumbs}`;
  const name = nameHtml(pub, speaker);
  let early = '';
  if (canChallenge(pub, priv, speaker) && !pub.reviewing) {
    early = atTable
      ? `<p class="hint challenge-note">Want to answer ${name} as soon as the message is out? Press <b>✋ Challenge</b> on their typing bubble (or <b>C</b>). Nobody sees it until the hands go up together.</p>`
      : raiseButton(pub, priv, speaker) +
        `<p class="hint challenge-note">Want to answer ${name} as soon as the message is out? Raise your hand now (or press <b>C</b>). Nobody sees it until the hands go up together.</p>`;
  }
  const typing = atTable
    ? `<p class="hint"><b>${name}</b> is typing. React to what was said with the thumbs under the message.</p>`
    : `<p class="hint"><b>${name}</b> is typing. You can give a thumbs up or thumbs down to what was said.</p>`;
  return `${typing}${thumbs}${early}`;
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
    const names = suspects.map((s) => nameHtml(pub, s)).join(', ');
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
  const accusing = mine.length === 0 ? 'nobody' : mine.map((s) => nameHtml(pub, s)).join(', ');
  return (
    `<p class="hint"><b>Accuse.</b> Choose every player you suspect; choose again to clear. Anyone accused by <b>${needed} of the other ${others}</b> stands trial. All accusations are shown afterwards.</p>` +
    `<div class="selected" role="status" aria-live="polite">Accusing: <b>${accusing}</b></div><div class="blackout-targets" role="group" aria-label="Accuse targets">${buttons}</div>`
  );
}

function trialHtml(pub: PublicState, priv: PrivateState, practice: boolean, options: ActionOptions): string {
  const atTable = options.atTable === true;
  const thumbs = atTable ? '' : THUMBS;
  const me = priv.yourSeat;
  const accused = pub.suspects.map((s) => nameHtml(pub, s)).join(', ');
  const speaker = pub.currentSpeakerSeat;
  if (speaker === null && practice && pub.upcomingSpeakers.length > 0) {
    return '<p class="hint"><b>Read the defence.</b> Practice is paused. Continue the tutorial when you are ready for your own defence.</p>';
  }
  if (speaker === null) {
    return `<p class="hint"><b>The trial is over.</b> Next is the final vote, and only <b>${accused}</b> can be voted for.</p>`;
  }
  if (speaker === me) {
    return `<p class="hint"><b>You are on trial.</b> This is your one turn to defend yourself. Type your defence in the box below and press <b>Send</b> before the clock runs out. After the defences, everyone votes among the accused.</p>${thumbs}`;
  }
  let tail: string;
  if (me === null || !pub.suspects.includes(me)) {
    tail = `You cannot speak now. Listen to each defence, then vote among the accused. You can give a thumbs up or thumbs down ${atTable ? 'under their message' : 'below'}.`;
  } else if (pub.upcomingSpeakers.includes(me)) {
    tail = 'You are on trial too. Draft your defence in the box below and press <b>Send</b> when your turn comes.';
  } else {
    tail = 'You have had your turn. Listen to the others, then everyone votes among the accused.';
  }
  return `<p class="hint"><b>Trial.</b> Each accused player gets one turn to defend themselves. <b>${nameHtml(pub, speaker)}</b> is defending now. On trial: <b>${accused}</b>. ${tail}</p>${thumbs}`;
}

function handTally(pub: PublicState): string {
  if (pub.hands.length === 0) return '';
  const items = pub.hands
    .map((h) => {
      const voters = h.voters.length > 0 ? ` (${h.voters.map((v) => nameHtml(pub, v)).join(', ')})` : '';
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
    const question = `<p class="vote-question">Are you voting to eliminate <b>${nameHtml(pub, candidate)}</b>?</p>`;
    if (candidate === me) {
      body = `${question}<p class="hint">The table is voting on you. You cannot vote for yourself.</p>`;
    } else if (priv.yourVote !== null && priv.yourVote !== candidate) {
      body = `${question}<div class="selected vote-status raised" role="status" aria-live="polite">✋ Your hand went up for <b>${nameHtml(pub, priv.yourVote)}</b>. You have one vote, so it stays down now.</div>`;
    } else {
      const up = priv.yourVote === candidate;
      body =
        question +
        `<div class="btns vote-answer" role="group" aria-label="Vote on ${nameHtml(pub, candidate)}">` +
        `<button type="button" class="small${up ? ' chosen' : ''}" data-hand="up" data-focus-key="hand-up" aria-pressed="${up}">${up ? '✋ Hand raised' : 'Yes, raise my hand'}</button>` +
        `<button type="button" class="small${up ? '' : ' chosen'}" data-hand="down" data-focus-key="hand-down" aria-pressed="${!up}">No</button></div>` +
        (up
          ? `<div class="selected vote-status raised" role="status" aria-live="polite">✋ <b>Your hand is up</b> for <b>${nameHtml(pub, candidate)}</b>. The table sees it when the clock runs out, and you can still take it down.</div>`
          : '<div class="selected vote-status" role="status" aria-live="polite">Your hand is down. Most raised hands is out; a tie spares everyone.</div>');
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
        const who = t.accusers.length > 0 ? t.accusers.map((s) => evidenceName(pub, s)).join(', ') : 'nobody';
        return `<li><b>${evidenceName(pub, t.seat)}</b>: ${who} (${t.accusers.length}/${t.eligible}${t.onTrial ? '; on trial' : ''})</li>`;
      })
      .join('');
    parts.push(
      `<details class="phase-evidence"${votes === null ? ' open' : ''}><summary>Public accusations</summary><ul style="max-height:24vh;overflow:auto">${lines}</ul></details>`,
    );
  }
  if (votes !== null) {
    const verdict =
      votes.eliminatedSeat !== null
        ? `${nameHtml(pub, votes.eliminatedSeat)} was voted out.`
        : votes.tie
          ? 'Tie: nobody eliminated.'
          : 'Nobody eliminated.';
    const lines = votes.votes
      .map((v) => `<li><b>${evidenceName(pub, v.voterSeat)}</b>: ${v.targetSeat === null ? 'abstained' : evidenceName(pub, v.targetSeat)}</li>`)
      .join('');
    parts.push(`<details class="phase-evidence" open><summary>Public final votes</summary><p>${verdict}</p><ul style="max-height:24vh;overflow:auto">${lines}</ul></details>`);
  }
  return parts.join('');
}

/**
 * The whole action panel HTML; empty when there is nothing to show. `practice` is the guided practice table;
 * `options` carries table mode (build/15), which practice uses whenever the table view supports it.
 */
export function actionHtml(
  pub: PublicState,
  priv: PrivateState,
  aim: number | null,
  practice = false,
  options: ActionOptions = {},
): string {
  if (pub.phase === 'lobby') return '';
  const seated = isSeated(priv);
  const alive = canPlay(pub, priv);
  let body: string;
  if (!seated) body = '<p class="hint">Spectating.</p>';
  else if (!alive) body = '<p class="hint">You are out of the game. Watch how it ends.</p>';
  else {
    switch (pub.phase) {
      case 'intro':
        // The dealt role card has the screen: no panel box (build/15 section 6).
        body = '';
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
        body = discussionHtml(pub, priv, options);
        break;
      case 'day_accuse':
        body = accuseHtml(pub, priv);
        break;
      case 'day_trial':
        body = trialHtml(pub, priv, practice, options);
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
  // The accusation and vote screens have no thumbs: reactions belong to the messages of discussion and trial.
  if (alive && ['day_discussion', 'day_trial'].includes(pub.phase)) {
    extra.push('<p class="hint">Public gestures appear together after a short interval.</p>');
  }
  extra.push(evidenceHtml(pub));
  return body + extra.join('');
}

// ---------------------------------------------------------------------------
// Game over (7.11)
// ---------------------------------------------------------------------------

/**
 * The end of a replay whose game stopped before either side won (the host ended it, or the table emptied): the
 * same card as game over, so a replay always ends on one, with Watch again and Main menu (playtest 2026-11-18).
 */
export function replayEndHtml(): string {
  return (
    '<div class="card wide gameover-card" role="dialog" aria-modal="true" aria-labelledby="gameover-title"><h2 id="gameover-title">End of the replay.</h2>' +
    '<p class="muted">This game stopped before either side won, so there is no winner and no role reveal.</p>' +
    '<div class="row"><button type="button" id="watch-again" class="primary">Watch again</button><button type="button" id="gameover-main-menu">Main menu</button></div></div>'
  );
}

/** `replay` offers Watch again instead of Play again or the host message (build/16 section 7). */
export function gameOverHtml(pub: PublicState, winner: Team, players: readonly FinalReveal[], isHost: boolean, replay = false): string {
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
        `<tr class="${p.alive ? '' : 'dead'}"><td><span class="swatch" style="background:${escapeHtml(colour)}"></span>${escapeHtml(p.codename)}</td>` +
        `<td>${roleTitle(p.role)}</td><td class="${p.isAI ? 'ai' : 'human'}">${p.isAI ? 'AI' : 'Human'}</td><td>${p.alive ? 'still in' : 'out'}</td></tr>`
      );
    })
    .join('');
  const again = replay
    ? '<button type="button" id="watch-again" class="primary">Watch again</button>'
    : isHost
      ? '<button type="button" id="again" class="primary">Play again</button>'
      : '<span class="muted">Waiting for the host to start another round.</span>';
  return (
    `<div class="card wide gameover-card" role="dialog" aria-modal="true" aria-labelledby="gameover-title"><h2 id="gameover-title">${headline}</h2><p class="muted">${sub}</p>` +
    `<table class="reveal-table"><thead><tr><th scope="col">Player</th><th scope="col">Role</th><th scope="col">Who</th><th scope="col"><span class="visually-hidden">Status</span></th></tr></thead><tbody>${rows}</tbody></table>` +
    `<div class="row">${again}<button type="button" id="gameover-main-menu">Main menu</button></div></div>`
  );
}
