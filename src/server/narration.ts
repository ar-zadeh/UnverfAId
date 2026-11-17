/**
 * Narration_Module: the fixed Narrator text of the game (ENG-NARR-01 to ENG-NARR-05, ENG-INTRO-01,
 * ENG-INTRO-02).
 *
 * Sources: build/06-narrator-screening-and-icebreaker.md section 5 (every announcement template) and
 * build/03-game-rules.md sections 4 and 18 (the role notice and the other private notices).
 *
 * Names, counts, eliminations, status results and winners are facts of the server, so this module
 * renders them locally. It calls no model, starts no timer, reads no clock, takes randomness only from
 * the `rng` it is given, and keeps no state. Every function depends only on its arguments, changes
 * none of them, and returns a fresh object.
 *
 * Conventions for callers (the Game, and tests such as the narration property test):
 * - An announcement returns `{ text, kind, logged }`. `kind` is the kind of the `narration` message
 *   that carries the text. `logged` is the "Logged" column of the brief: true when the Game adds
 *   `Narrator: {text}` to the Transcript (ENG-NARR-03). `introText` is the one value that is neither
 *   "yes" nor "no" in the brief: it is logged "as the intro line", a separate Transcript entry, so its
 *   `logged` is false and the generic `Narrator:` line must not repeat it.
 * - A template with several wordings takes `rng` as its last argument and draws exactly one number
 *   from it. The wording is number `floor(rng() * count)` of the brief's list, counted from zero.
 *   A template with one wording takes no `rng` and draws nothing (`introText`, `statusVoteStart`,
 *   `statusReport`, `statusVoteRejected`).
 * - A function with one fact takes it directly (`lightsOnDeath(name, rng)`); a function with
 *   several facts takes one object with named fields.
 * - A notice returns `{ text, level }`, the fields of a `notice` message after `t`.
 * - A list of names is joined by `nameList`: "A, B and C".
 */
import {
  kindOfTeam,
  roleLabel,
  roleWithArticle,
  sideLabel,
  winningKind,
  type InfiltratorSide,
  type NarrationKind,
  type NoticeLevel,
  type Role,
  type Team,
} from '../shared/protocol.js';

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

/** One rendered announcement (ENG-NARR-01). */
export interface Narration {
  text: string;
  /** The kind of the `narration` message that carries the text. */
  kind: NarrationKind;
  /** True when the Game adds `Narrator: {text}` to the Transcript. */
  logged: boolean;
}

/** One rendered private notice: the `text` and `level` of a `notice` message. */
export interface NoticeText {
  text: string;
  level: NoticeLevel;
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

function announcement(text: string, kind: NarrationKind, logged: boolean): Narration {
  return { text, kind, logged };
}

function notice(text: string, level: NoticeLevel): NoticeText {
  return { text, level };
}

/**
 * One wording out of several, with exactly one draw from `rng`. A draw outside [0, 1) is clamped to
 * the first or last wording, and a draw that is not a number picks the first, so a bad `rng` still
 * yields one of the brief's wordings.
 */
function choose(variants: readonly string[], rng: () => number): string {
  const drawn = Math.floor(rng() * variants.length);
  const index = Number.isFinite(drawn) ? Math.min(variants.length - 1, Math.max(0, drawn)) : 0;
  return variants[index];
}

/** `singular` for a count of exactly one, `plural` for every other count (zero included). */
function byCount(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural;
}

function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---------------------------------------------------------------------------
// Name lists (ENG-NARR-02)
// ---------------------------------------------------------------------------

/**
 * Joins names as "A, B and C": one name alone, two names as "A and B", and no names as "". The
 * order of the input is kept and the input is not changed.
 */
export function nameList(names: readonly string[]): string {
  const last = names.at(-1);
  if (last === undefined) return '';
  if (names.length === 1) return last;
  return `${names.slice(0, -1).join(', ')} and ${last}`;
}

// ---------------------------------------------------------------------------
// Announcements (build/06 section 5), in the order of the brief's table
// ---------------------------------------------------------------------------

/** What the intro text needs to know about the table (ENG-INTRO-01). */
export interface IntroInput {
  /** The mode: 'ai' (AI in disguise) or 'humans' (humans in disguise). */
  side: InfiltratorSide;
  /** Seats at the table: `{n}` in the brief. */
  playerCount: number;
  /** Infiltrators dealt, the AI in mode 'ai' and the humans in mode 'humans': `k` in the brief. */
  infiltratorCount: number;
  /** True when a Guardian was dealt. */
  hasGuardian: boolean;
  /** True when an Examiner was dealt. */
  hasExaminer: boolean;
}

/**
 * `introText`: kind `info`, logged false (the Game logs it as the intro line; see the module comment).
 * One wording per mode. The brief gives one Guardian and Examiner clause, for the table that has both,
 * so the clause appears only when both were dealt. "One of them is lying" and "Find the human" are
 * the singular forms for exactly one Infiltrator.
 */
export function introText(input: IntroInput): Narration {
  const { side, playerCount, infiltratorCount, hasGuardian, hasExaminer } = input;
  const single = infiltratorCount === 1;
  const hunters = sideLabel(kindOfTeam('hunter', side));
  const claim = side === 'ai' ? 'human' : 'an AI';
  let liars: string;
  if (side === 'ai') {
    liars = single ? 'One of them is lying: an AI in disguise.' : `${infiltratorCount} of them are lying: AI in disguise.`;
  } else {
    liars = single ? 'One of them is lying: a human in disguise.' : `${infiltratorCount} of them are lying: humans in disguise.`;
  }
  const roles = hasGuardian && hasExaminer ? ` Among ${hunters} there is a Guardian and an Examiner.` : '';
  const target = side === 'humans' && single ? 'the human' : sideLabel(side);
  const text = `Welcome to the table. ${playerCount} players sit down, and every one of them swears they are ${claim}. ${liars}${roles} Find ${target} before they equal or outnumber ${hunters}.`;
  return announcement(text, 'info', false);
}

/**
 * `blackoutFalls`: kind `blackout`, logged. Three wordings. `blackout` is the number of the day the
 * blackout leads into (D-02). Two wordings name the Infiltrators' kind: "machines" in mode 'ai' and
 * "humans" in mode 'humans'.
 */
export function blackoutFalls(input: { blackout: number; side: InfiltratorSide }, rng: () => number): Narration {
  const { blackout, side } = input;
  const word = winningKind('infiltrator', side);
  const text = choose(
    [
      `The lights die. Blackout ${blackout}: the table goes silent, and the ${word} stop pretending.`,
      `The power cuts out. Blackout ${blackout}: the ${word} signal in the dark.`,
      `Every light in the room goes out. Blackout ${blackout} begins.`,
    ],
    rng,
  );
  return announcement(text, 'blackout', true);
}

/** `lightsOnDeath`: kind `death`, logged. Three wordings. `name` is the codename of the erased player. */
export function lightsOnDeath(name: string, rng: () => number): Narration {
  const text = choose(
    [
      `The lights come back. ${name} has been erased. Their role stays hidden.`,
      `The power returns, and ${name} does not. Their role stays hidden.`,
      `The lights come back over an empty chair: ${name} is gone. Their role stays hidden.`,
    ],
    rng,
  );
  return announcement(text, 'death', true);
}

/**
 * `lightsOnNoDeath`: kind `lights_on`, logged. Two wordings for each case: `shielded` true when the
 * Infiltrators' target was the shielded player, false when there was no target.
 */
export function lightsOnNoDeath(input: { shielded: boolean }, rng: () => number): Narration {
  const text = input.shielded
    ? choose(
        [
          'The lights come back. Someone was targeted in the dark, but the Guardian got there first. Nobody was erased.',
          'The lights come back. There was an attempt, and there was a shield. Everyone is still here.',
        ],
        rng,
      )
    : choose(
        [
          'The lights come back. Remarkably, nobody was erased.',
          'The lights come back over a quiet table. Everyone is still here.',
        ],
        rng,
      );
  return announcement(text, 'lights_on', true);
}

/**
 * `statusVoteStart`: kind `vote`, logged. One wording. `required` is the number of hands needed (at
 * least 2 in a running game, so "hands" is always right). `reportsRemaining` is what the table has
 * before this vote.
 */
export function statusVoteStart(input: { required: number; reportsRemaining: number }): Narration {
  const { required, reportsRemaining } = input;
  const reports = byCount(reportsRemaining, 'report', 'reports');
  const text = `Before discussion, raise your hand if you want a status report. ${required} hands are needed. The table has ${reportsRemaining} ${reports} left for the whole game. A failed vote spends none.`;
  return announcement(text, 'vote', true);
}

/**
 * `statusReport`: kind `vote`, not logged (the Transcript gets a structured line instead). One
 * wording. `reportsRemaining` is what is left after this report is spent.
 */
export function statusReport(input: { hunters: number; infiltrators: number; reportsRemaining: number }): Narration {
  const { hunters, infiltrators, reportsRemaining } = input;
  const hunterPart = byCount(hunters, 'Hunter remains', 'Hunters remain');
  const infiltratorPart = byCount(infiltrators, 'Infiltrator remains', 'Infiltrators remain');
  const reportPart = byCount(reportsRemaining, 'report remains', 'reports remain');
  const text = `The status report is approved. ${hunters} ${hunterPart} and ${infiltrators} ${infiltratorPart}. ${reportsRemaining} ${reportPart} for the whole game.`;
  return announcement(text, 'vote', false);
}

/**
 * `statusVoteRejected`: kind `vote`, not logged (the Transcript gets a structured line instead). One
 * wording. It carries no team counts. `hands` is the number of raised hands of living players.
 */
export function statusVoteRejected(input: { hands: number; required: number; reportsRemaining: number }): Narration {
  const { hands, required, reportsRemaining } = input;
  const handPart = byCount(hands, 'hand was', 'hands were');
  const reports = byCount(reportsRemaining, 'report', 'reports');
  const text = `${hands} ${handPart} raised; ${required} were needed. No status report. The table still has ${reportsRemaining} ${reports} left.`;
  return announcement(text, 'vote', false);
}

/** `icebreakerStart`: kind `phase`, logged. Two wordings. `question` is passed through exactly as written. */
export function icebreakerStart(input: { day: number; question: string }, rng: () => number): Narration {
  const { day, question } = input;
  const text = choose(
    [
      `Day ${day}. Before anyone accuses anyone, an ice breaker. ${question} Everyone answers in turn.`,
      `Day ${day} begins with an ice breaker. The Narrator asks the table: ${question} Each of you answers on your turn.`,
    ],
    rng,
  );
  return announcement(text, 'phase', true);
}

/** `icebreakerDone`: kind `phase`, logged. Two wordings. */
export function icebreakerDone(rng: () => number): Narration {
  const text = choose(
    [
      'Everyone has answered. Now talk it over: whose answer did not ring true?',
      'That is every answer. Now the discussion: which of them sounded made up?',
    ],
    rng,
  );
  return announcement(text, 'phase', true);
}

/** `dayDiscussion`: kind `phase`, logged. Two wordings. `day` is the day number. */
export function dayDiscussion(day: number, rng: () => number): Narration {
  const text = choose(
    [
      `Day ${day}. The table gathers to talk. Choose your words carefully.`,
      `Day ${day} begins. Everyone gets a turn to speak.`,
    ],
    rng,
  );
  return announcement(text, 'phase', true);
}

/**
 * `challengeGranted`: kind `info`, not logged (the Transcript gets a structured challenge line
 * instead). Two wordings. `seconds` is the length of the challenger's answer turn.
 */
export function challengeGranted(
  input: { holder: string; challenger: string; seconds: number },
  rng: () => number,
): Narration {
  const { holder, challenger, seconds } = input;
  const text = choose(
    [
      `${holder} gives the floor to ${challenger}. ${challenger} has ${seconds} seconds to answer.`,
      `${challenger} gets the challenge. ${seconds} seconds to answer ${holder}.`,
    ],
    rng,
  );
  return announcement(text, 'info', false);
}

/**
 * `challengeKept`: kind `info`, not logged (the Transcript gets a structured challenge line
 * instead). Two wordings. `challengers` are the players who raised a hand and must wait: the first
 * wording lists them, with "their turn" for one name and "their turns" for more, so the Game calls this
 * template only with at least one name.
 */
export function challengeKept(input: { holder: string; challengers: readonly string[] }, rng: () => number): Narration {
  const { holder, challengers } = input;
  const turns = byCount(challengers.length, 'their turn', 'their turns');
  const text = choose(
    [
      `${holder} keeps the floor. ${nameList(challengers)} will have to wait for ${turns}.`,
      `${holder} refuses the challenge. The table moves on.`,
    ],
    rng,
  );
  return announcement(text, 'info', false);
}

/** `accuseStart`: kind `vote`, logged. Two wordings. */
export function accuseStart(rng: () => number): Narration {
  const text = choose(
    [
      'The talking is over. Mark everyone you suspect; anyone named by more than half of the other remaining players stands trial.',
      'Accusations. Mark every player you do not trust. More than half of the other remaining players must accuse someone to send them to trial.',
    ],
    rng,
  );
  return announcement(text, 'vote', true);
}

/**
 * `trialStart`: kind `vote`, logged. Two wordings. `accused` are the codenames on trial: "stands" and
 * "the accused" for one name, "stand" and "them" for more.
 */
export function trialStart(accused: readonly string[], rng: () => number): Narration {
  const names = nameList(accused);
  const text = choose(
    [
      `${names} ${byCount(accused.length, 'stands', 'stand')} trial. The accused may speak in their own defence.`,
      `The table has named ${names}. Let ${byCount(accused.length, 'the accused', 'them')} answer for it.`,
    ],
    rng,
  );
  return announcement(text, 'vote', true);
}

/** `noTrial`: kind `vote`, logged. Two wordings. */
export function noTrial(rng: () => number): Narration {
  const text = choose(
    [
      'Nobody was accused by a majority. The table cannot agree, and nobody stands trial today.',
      'No suspect gathers a majority. The day ends without a trial.',
    ],
    rng,
  );
  return announcement(text, 'vote', true);
}

/**
 * `voteStart`: kind `vote`, logged. Two wordings. `accused` are the codenames the table votes on:
 * "them" for one name, "them all" for more.
 */
export function voteStart(accused: readonly string[], rng: () => number): Narration {
  const names = nameList(accused);
  const text = choose(
    [
      `The defence is over. Vote among the accused: ${names}.`,
      `Time to decide. Cast your vote for ${names}, or spare ${byCount(accused.length, 'them', 'them all')}.`,
    ],
    rng,
  );
  return announcement(text, 'vote', true);
}

/** `voteEliminated`: kind `vote`, logged. Two wordings. `name` is the codename of the player voted out. */
export function voteEliminated(name: string, rng: () => number): Narration {
  const text = choose(
    [
      `The table has spoken. ${name} is out. Their role stays hidden.`,
      `${name} is voted out and leaves the table. Their role stays hidden.`,
    ],
    rng,
  );
  return announcement(text, 'vote', true);
}

/**
 * `voteNobody`: kind `vote`, logged. Two wordings for each case: `tie` true when the top count was
 * shared, false when no hand was raised.
 */
export function voteNobody(input: { tie: boolean }, rng: () => number): Narration {
  const text = input.tie
    ? choose(
        [
          'The vote is tied. Nobody leaves the table today.',
          'A deadlock. The table cannot agree, and nobody is eliminated.',
        ],
        rng,
      )
    : choose(['Nobody voted. The table shrugs and nobody is eliminated.', 'No votes were cast. Everyone stays.'], rng);
  return announcement(text, 'vote', true);
}

/**
 * `gameOver`: kind `win`, logged. Two wordings for each winner. `winner` is the winning team and
 * `side` the mode. The closing sentence names the winning kind: "The machines win this one." when the
 * AI won and "Humanity wins this one." when the humans won.
 */
export function gameOver(input: { winner: Team; side: InfiltratorSide }, rng: () => number): Narration {
  const { winner, side } = input;
  const who = winningKind(winner, side) === 'machines' ? 'The machines win this one.' : 'Humanity wins this one.';
  if (winner === 'infiltrator') {
    const infiltrators = sideLabel(side);
    const hunters = sideLabel(kindOfTeam('hunter', side));
    const text = choose(
      [
        `${upperFirst(infiltrators)} now equal or outnumber ${hunters}. ${who}`,
        `It is over. The disguises come off and the table belongs to ${infiltrators}. ${who}`,
      ],
      rng,
    );
    return announcement(text, 'win', true);
  }
  const noun = side === 'ai' ? 'AI' : 'human';
  const text = choose(
    [`The last ${noun} in disguise has been found. ${who}`, `Every ${noun} in disguise is out. ${who}`],
    rng,
  );
  return announcement(text, 'win', true);
}

// ---------------------------------------------------------------------------
// Notices (build/03 sections 4 and 18). Each is private to its recipient unless the Game decides otherwise.
// ---------------------------------------------------------------------------

/**
 * What a human is told in the intro (build/03 section 4). The mode decides which fields apply: in mode
 * 'ai' every human is a Hunter, a Guardian or an Examiner; in mode 'humans' every human is an Infiltrator.
 */
export type RoleNoticeInput =
  | {
      side: 'ai';
      codename: string;
      /** The human's own role. */
      role: Exclude<Role, 'infiltrator'>;
      /** AI at the table, who are the Infiltrators in this mode. */
      infiltratorCount: number;
    }
  | {
      side: 'humans';
      codename: string;
      /** Other human Infiltrators at the table. Zero means this human is alone. */
      partnerCount: number;
      /** True when this human is the Mastermind. */
      isMastermind: boolean;
    };

/**
 * `roleNotice`: level `info`. The intro notice of one human, worded by mode and role (ENG-INTRO-02).
 * It names only the recipient's own codename and role. A human Infiltrator learns how many partners it
 * has and never who they are; "They are" is for the case of one partner and "One of them is" for more.
 */
export function roleNotice(input: RoleNoticeInput): NoticeText {
  if (input.side === 'ai') {
    const { codename, role, infiltratorCount } = input;
    const own = `${roleWithArticle(role, 'ai')} ${roleLabel(role, 'ai')}`;
    const machines =
      infiltratorCount === 1
        ? 'One AI at this table is pretending to be human.'
        : `${infiltratorCount} AI at this table are pretending to be human.`;
    return notice(`You are ${codename}, ${own}. Every human is on your side. ${machines}`, 'info');
  }
  const { codename, partnerCount, isMastermind } = input;
  const own = `${roleWithArticle('infiltrator', 'humans')} ${roleLabel('infiltrator', 'humans')}`;
  const opening = `You are ${codename}, ${own}. Pretend to be an AI: every machine at this table is hunting for you.`;
  if (partnerCount < 1) {
    return notice(`${opening} You are the only human here, so the choice in every blackout is yours.`, 'info');
  }
  const partners = partnerCount === 1 ? '1 partner' : `${partnerCount} partners`;
  const mastermind = isMastermind
    ? 'You are the Mastermind: during a blackout only your Erase counts.'
    : `${byCount(partnerCount, 'They are', 'One of them is')} the Mastermind: during a blackout they make the call and you suggest.`;
  return notice(`${opening} You have ${partners} at this table. You will see who during a blackout. ${mastermind}`, 'info');
}

/**
 * `mastermindNotice`: level `info`. Sent to the human Infiltrators when the Mastermind changes at the
 * start of a blackout. The new Mastermind (`recipientIsMastermind`) hears it in the second person; the
 * others are told the codename `name`.
 */
export function mastermindNotice(input: { name: string; recipientIsMastermind: boolean }): NoticeText {
  return input.recipientIsMastermind
    ? notice('You are now the Mastermind: only your Erase counts this blackout.', 'info')
    : notice(`${input.name} is now the Mastermind.`, 'info');
}

/**
 * `examinationNotice`: level `info`. The Examiner's private result. `team` is the examined player's
 * team and `side` the mode; the text names the kind only: "an AI" or "human".
 */
export function examinationNotice(input: { name: string; team: Team; side: InfiltratorSide }): NoticeText {
  const kind = kindOfTeam(input.team, input.side) === 'ai' ? 'an AI' : 'human';
  return notice(`Examination result: ${input.name} is ${kind}.`, 'info');
}

/** `sentNotice`: level `info`. The first explicit send in a turn. */
export function sentNotice(): NoticeText {
  return notice('Sent. The table sees it when your turn ends, and you can still edit it until then.', 'info');
}

/** `updatedNotice`: level `info`. Each later explicit send in the same turn. */
export function updatedNotice(): NoticeText {
  return notice('Updated. The table sees this version when your turn ends.', 'info');
}

/** `struckNotice`: level `warn`. Sent to the speaker when the Narrator struck the message. `reason` is used as given. */
export function struckNotice(reason: string): NoticeText {
  return notice(`The Narrator struck your message. ${reason}`, 'warn');
}

/** `notYourTurnNotice`: level `warn`. An explicit send from a player whose turn has not come yet. */
export function notYourTurnNotice(): NoticeText {
  return notice('Not your turn yet. Keep typing; send when the turn comes to you.', 'warn');
}

/** `tooLateNotice`: level `warn`. An explicit send after the sender's turn has closed. */
export function tooLateNotice(): NoticeText {
  return notice('Too late: your turn is over.', 'warn');
}

/** `speakingTurnOnlyNotice`: level `warn`. An explicit send from an eliminated player or outside any speaking turn. */
export function speakingTurnOnlyNotice(): NoticeText {
  return notice('You can only send during your speaking turn.', 'warn');
}

/** `challengeUsedNotice`: level `warn`. A second challenge request in the same day. */
export function challengeUsedNotice(): NoticeText {
  return notice('You have had your challenge today. Each player gets one a day.', 'warn');
}
