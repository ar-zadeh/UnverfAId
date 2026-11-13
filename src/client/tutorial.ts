// "How to play" tutorial (build/07 section 9). Sixteen trusted pages. Numbers come from the shared
// constants at build time so the copy tracks the rules. It opens only on request (D-04), always at
// page 1, and returns focus to its opener when it closes.

import {
  AI_SUGGESTION_ROUNDS,
  DEFAULT_CONFIG,
  MIN_PLAYERS,
  STATUS_REPORT_LIMIT,
  cleanMessage,
} from '../shared/protocol.js';
import { COACH_OFF_KEY, resetCoachMarks } from './coach.js';
import { isHtmlElement, numberWord } from './dom.js';
import type { SafeStorage } from './platform.js';

export interface TutorialPage {
  title: string;
  html: string;
}

const STRIP = ['Blackout', 'Lights on', 'Status vote', 'Discussion', 'Accuse', 'Trial', 'Vote', 'Verdict'] as const;
type StripStep = (typeof STRIP)[number];

function strip(active: StripStep | null): string {
  const pills = STRIP.map((name) => `<span class="tut-pill${name === active ? ' active' : ''}">${name}</span>`).join('<span aria-hidden="true">›</span>');
  return `<div class="tut-strip" aria-label="Phases of a round">${pills}<span aria-hidden="true"> ↻</span></div>`;
}

function ring(color: string): string {
  return `<span class="tut-ring" style="--c:${color}" aria-hidden="true"></span>`;
}

function mock(label: string, body: string): string {
  return `<div class="tut-mock" aria-hidden="true"><span class="tut-mock-label">${label}</span>${body}</div>`;
}

const D = DEFAULT_CONFIG;
const REPORTS = numberWord(STATUS_REPORT_LIMIT);

/** The example message on page 9 and its normalized count, computed from the shared cleaner. */
export const EXAMPLE_MESSAGE = 'birch gave a thumbs down before i said a word. why so quick';
export const EXAMPLE_COUNT = Array.from(cleanMessage(EXAMPLE_MESSAGE, D.maxMessageChars)).length;

export const TUTORIAL_PAGES: readonly TutorialPage[] = Object.freeze([
  {
    title: 'Welcome to the table.',
    html:
      '<p><b>AI Against Humanity</b> is one sealed room and one table. Humans and AI sit down together, everyone under a codename, and <b>one kind is pretending to be the other</b>. The other kind is hunting them.</p>' +
      '<div class="tut-teams"><div class="tut-team">🧑 <b>Humans</b> Real people who joined with the table code.</div><div class="tut-team">🤖 <b>Machines</b> AI players that get shuffled in when the game starts.</div></div>' +
      '<p>Seats, names and colour markers are shuffled, so nothing about a character tells you who is who. Work out which seats are the other kind before the ones in disguise equal or outnumber the ones hunting them.</p>' +
      '<p class="muted">This walkthrough takes about two minutes. During your <b>first game</b> the interface also guides you step by step: a spotlight shows you exactly what to click in each phase. You can reopen this tutorial any time from the <b>?</b> button.</p>',
  },
  {
    title: 'Two kinds, two teams, no mixing.',
    html:
      '<p>The host picks <b>who is in disguise</b> before the game starts, and everyone at the table knows which game they are in:</p>' +
      '<ul><li><b>The AI are in disguise.</b> Every AI pretends to be human and every human hunts them. This is the default.</li>' +
      '<li><b>The humans are in disguise.</b> Every human pretends to be an AI and every AI hunts them. Good for one or two people against a table of bots.</li></ul>' +
      '<p>Either way, every seat claims to be the same thing: human in the first game, an AI in the second. The side in disguise are the <b>Infiltrators</b>; the side hunting them are the <b>Hunters</b>. There is never a mixed team. That means you <b>always know your own kind is your team</b>: if you are human and the AI are in disguise, every other human at the table is on your side. You just do not know which seats they are in.</p>',
  },
  {
    title: 'Setting up a game.',
    html:
      '<ol><li><b>Create a table</b> and share the 4-letter code, or <b>Join</b> with a code someone gave you.</li>' +
      '<li>Everyone in the lobby list is human. The machines only appear once the game starts.</li>' +
      '<li>The host chooses who is in disguise, how many AI players join (about one Infiltrator per three Hunters plays well), and the timers.</li>' +
      '<li>Optional roles: the <b>Guardian</b> and the <b>Examiner</b>. They always belong to the Hunters\' side.</li>' +
      `<li>Press <b>Start</b>. A table needs at least ${MIN_PLAYERS} players and the Hunters must outnumber the Infiltrators.</li></ol>` +
      `<p class="muted">Defaults: ${D.turnSeconds} seconds per speaking turn, ${D.accuseSeconds} seconds to accuse, ${D.voteSeconds} seconds for the final vote, and messages up to ${D.maxMessageChars} characters. AI Infiltrators play ${AI_SUGGESTION_ROUNDS + 1} blackout rounds (${AI_SUGGESTION_ROUNDS} suggestion rounds, then the Mastermind decides), each ${D.blackoutRoundSeconds} seconds. Human Infiltrators use ${D.blackoutRounds} rounds by default. The host can change the timers and the human Infiltrator round count.</p>`,
  },
  {
    title: 'Find yourself at the table.',
    html:
      '<p>When the game starts you become a character with a <b>codename</b> (Ash, Birch, Cedar...) and a <b>coloured name marker</b>. Your real name is never shown. The marker colour matches your role card.</p>' +
      '<div class="tut-find">' +
      mock('you at the table', '<span class="tut-bob">▼</span><span class="tut-tag"><b>YOU</b> Cedar</span>') +
      '<ul><li>A golden <b>arrow bobs above your head</b> and a glowing ring sits under your feet.</li>' +
      '<li>Your name tag says <b>YOU</b> in front of your codename.</li>' +
      '<li>The camera swings onto you when the game begins, and your <b>identity card</b> tells you your codename, look, role and team.</li>' +
      '<li>Lost track? Press <b>Find me</b> on the role card (top left) and the camera finds you again.</li></ul></div>' +
      '<p>Other players see only your codename and look, never the marker.</p>',
  },
  {
    title: 'Your role.',
    html:
      '<p>Your role card sits in the top left corner for the whole game. There are four roles:</p>' +
      '<ul class="tut-roles"><li><b class="infiltrator">Infiltrator</b> Erase one Hunter each blackout and keep up your disguise by day. You only see who your partners are during a blackout.</li>' +
      '<li><b class="hunter">Hunter</b> No special power. Watch, remember, accuse and vote. The card identifies your own kind and team.</li>' +
      '<li><b class="hunter">Guardian</b> Each blackout, pick one player (yourself included) and press <b>Shield</b>. If the Infiltrators pick that player, nobody is erased.</li>' +
      '<li><b class="hunter">Examiner</b> Each blackout, examine one player and learn whether they are human or AI. Because teams are pure, that also tells you which side they are on.</li></ul>' +
      '<p>Eliminated players keep their roles hidden until game over. A successful morning status vote reveals only the remaining team totals.</p>',
  },
  {
    title: 'A round of play.',
    html:
      strip(null) +
      '<p>The game loops through the same phases until one side wins:</p><ul>' +
      '<li><b>Blackout.</b> The Infiltrators silently choose a target. The Guardian and Examiner act.</li>' +
      '<li><b>Lights on.</b> The Narrator announces who was erased, if anyone.</li>' +
      `<li><b>Status vote.</b> Before discussion, raise your hand if you want the Narrator to announce the remaining Hunter and Infiltrator counts. More than half of all living players must agree. Your hand is visible and can be lowered before the clock runs out. The table gets only <b>${REPORTS} reports per game</b>; failed requests spend nothing. Once both are used, mornings go straight to discussion.</li>` +
      '<li><b>Discussion.</b> Every remaining player speaks once per round, in seat order. Day 1 opens with an <b>ice breaker</b>: everyone first answers one question from the Narrator.</li>' +
      '<li><b>Accuse.</b> Everyone marks every player they suspect. A majority sends a player to trial.</li>' +
      '<li><b>Trial.</b> Each accused player gets one turn to defend themselves.</li>' +
      '<li><b>Vote.</b> A show of hands: the accused are called one at a time, and you raise your hand for the one you want out.</li>' +
      '<li><b>Verdict.</b> The most raised hands leaves the table, and the lights go out again.</li></ul>' +
      '<p class="muted">The pill in the top bar always tells you which phase you are in, and the clock next to it counts down.</p>',
  },
  {
    title: 'Blackout: how the Infiltrators erase.',
    html:
      strip('Blackout') +
      '<p>The scene goes dark. One <b>Infiltrator</b> is the <b>Mastermind</b>, and during a blackout your role card says who. When the AI are in disguise this all happens out of your sight; when the humans are in disguise, it is your job. Only the Mastermind can erase:</p>' +
      '<ol class="tut-steps">' +
      `<li><b>Click a Hunter</b> at the table, or their name in the panel. ${ring('#ffa62b')}An orange ring lines them up.</li>` +
      `<li>Press the red <b>Erase</b> button. ${ring('#ff4d4d')}The ring turns red and the panel says who you selected.</li>` +
      '<li>Changed your mind? Pick someone else and press Erase again, or press <b>Cancel erase</b>.</li>' +
      '<li>When the last round ends, <b>the player the Mastermind selected is erased</b> when the lights come back. No selection, no erase. If the Guardian shielded them, nobody is erased.</li></ol>' +
      mock(
        "the Mastermind's blackout panel, top right",
        '<p class="hint"><b>You are the Mastermind.</b> Only your Erase counts. Pick a target, then press <b>Erase</b>.</p><p class="selected">Nobody is selected. <b>Nobody is erased this blackout</b> unless you press Erase.</p><button type="button" class="order-button erase" tabindex="-1">Erase Ash</button>',
      ) +
      '<p>The other Infiltrators get a <b>Suggest</b> button instead of Erase. If you are the <b>Guardian</b>, you pick a player the same way and press <b>Shield</b> to protect them. If you are the <b>Examiner</b>, click a player to examine them. Every other Hunter waits in the dark and has nothing to click.</p>',
  },
  {
    title: 'Blackout: how the Infiltrators talk.',
    html:
      strip('Blackout') +
      `<p>The Infiltrators <b>never speak</b>, not even to each other, and you <b>only see who your partners are during a blackout</b>. In the dark they wear a pink ring ${ring('#ff5aa5')} and their picks carry their names. By day nothing marks them, so remember who they are.</p>` +
      '<p>When the humans are in disguise, the target you pick is your only signal:</p><ul>' +
      '<li><span class="tut-chip gold">has selected Ash to erase</span> The Mastermind presses <b>Erase</b>. This is the one that counts.</li>' +
      '<li><span class="tut-chip">has suggested Ash to erase</span> Everyone else presses <b>Suggest</b> to propose a target. It erases nobody by itself.</li></ul>' +
      mock('what your partners are signalling', '<ul class="blackout-feed"><li>Hazel has selected Ash to erase</li><li>Dune has suggested Cedar to erase</li></ul>') +
      `<p>Every signal shows up on your partners' screens. The Hunters see none of it. Human Infiltrators have ${D.blackoutRounds} rounds of ${D.blackoutRoundSeconds} seconds by default; AI Infiltrators have ${AI_SUGGESTION_ROUNDS} suggestion rounds and one Mastermind decision round. <b>The Mastermind's last selection is the one that counts</b>. If the Mastermind is out or disconnects, the next available Infiltrator takes over at the next blackout.</p>`,
  },
  {
    title: 'Day: typing is the only voice.',
    html:
      strip('Discussion') +
      '<p>By day, each remaining player gets one <b>timed speaking turn</b> per round, in seat order. A banner at the top of the screen names who is typing and counts the people left until your turn. Whoever is typing gets a gold name tag, a gold ring and a typing bubble.</p><ul>' +
      '<li><b>Day 1 opens with an ice breaker.</b> The Narrator asks one question, shown above the message box, and everyone answers it on their turn before the discussion. It is about what most of the table really are: ordinary human life when the AI are in disguise, life as an AI when the humans are. So the players in disguise have to make their answers up.</li>' +
      '<li>You can <b>type any time</b> into the box at the bottom, but you can only <b>send on your turn</b>. On your turn the edges of the screen turn red and the box glows gold.</li>' +
      '<li>Everything anyone says loses its punctuation, so nobody can be spotted by how they type it. <b>Only dots stay.</b></li>' +
      '<li>Your message is <b>revealed only when your turn ends</b>, so a slow typist and a slow machine look exactly the same. Until then you can edit it and press <b>Send</b> again: the last version goes out. Tick <b>Send what I typed when time runs out</b> and whatever is in the box goes out even if you never press Send. If it changes at the last second, the Narrator finishes reading it before it appears.</li>' +
      '<li>While anyone speaks, you can give a <b>thumbs up 👍</b> or <b>thumbs down 👎</b> with the buttons in the action panel. Public gestures appear together after a short interval and stay up until the next message appears.</li>' +
      '<li><b>Challenge.</b> Right after someone\'s message appears, raise your hand (or press <b>C</b>) to answer it out of turn. The hands go up together, then the player who spoke gives the floor to one of them or keeps it, in front of everyone, and the one chosen gets a short turn of their own. You get one challenge a day; the next speaker cannot challenge, and there are none in the ice breaker or the trial.</li>' +
      '<li>Say nothing and the table sees "says nothing". That is a clue too.</li></ul>' +
      mock(
        'the message box, bottom centre',
        `<textarea class="my-turn" readonly tabindex="-1" aria-hidden="true">${EXAMPLE_MESSAGE}</textarea><div class="compose-row"><span class="muted">${EXAMPLE_COUNT}/${D.maxMessageChars}</span><span class="muted">Your turn: 12s to send.</span><button type="button" class="primary" tabindex="-1">Send</button></div>`,
      ),
  },
  {
    title: 'There is no chat log.',
    html:
      '<p>Only the <b>current message</b> is shown, as a speech bubble above the speaker. When the next turn ends, it is gone.</p>' +
      '<p>You have to <b>remember who said what</b>. The characters are there to help: a colour marker and a name are easier to keep in your head than a wall of text. Public accusations and final ballots remain in the action panel for the current day. Your role card keeps the last approved morning report, labeled with its day; roles stay hidden until game over.</p>' +
      '<p>The machines, by contrast, remember everything. Outplaying them means paying attention, noticing contradictions, and reading how people react when they are accused.</p>' +
      '<p class="muted">Tip: drag on the scene to orbit the camera and scroll to zoom. Turn <b>Auto camera</b> off in the top bar if you prefer to steer it yourself. Turn on <b>First person</b> (or press <b>V</b>) to see the table through your character\'s eyes and drag to look around.</p>',
  },
  {
    title: 'Accusations.',
    html:
      strip('Accuse') +
      '<p>When the discussion ends, <b>everyone judges everyone</b>:</p><ol class="tut-steps">' +
      `<li><b>Click every player you suspect.</b> ${ring('#ffa62b')}An orange ring marks each one; click again to clear. You can accuse nobody, one player, or half the table.</li>` +
      '<li>When the clock runs out all accusations are shown. Anyone accused by <b>more than half of the other players</b> is put <b>on trial</b>.</li></ol>' +
      mock(
        'the accusation panel, top right',
        '<p class="hint"><b>Accuse.</b> Choose every player you suspect; choose again to clear. Anyone accused by <b>3 of the other 5</b> stands trial. All accusations are shown afterwards.</p><p class="selected">Accusing: <b>Birch, Ember</b></p>',
      ) +
      '<p>If nobody reaches a majority there is no trial, nobody is eliminated, and the lights go out again.</p>',
  },
  {
    title: 'The trial.',
    html:
      strip('Trial') +
      '<p>Everyone accused by a majority stands trial. They wear a white ring, which turns gold while they speak.</p><ol class="tut-steps">' +
      '<li><b>Each accused player gets one speaking turn</b>, in seat order, to defend themselves. Nobody else can speak.</li>' +
      '<li><b>If you are on trial:</b> draft your defence in the box at the bottom. When the edges of your screen turn red it is your turn, so press <b>Send</b>. The table sees it when your turn ends.</li>' +
      '<li><b>If you are not:</b> listen for what does not add up. You can still give a thumbs up or thumbs down.</li>' +
      '<li>When the last defence is in, everyone votes among the accused.</li></ol>' +
      mock(
        'the trial panel, top right',
        '<p class="hint"><b>Trial.</b> Each accused player gets one turn to defend themselves. <b>Birch</b> is defending now. On trial: <b>Birch, Ember</b>. You cannot speak now. Listen to each defence, then vote among the accused.</p>',
      ),
  },
  {
    title: 'The final vote.',
    html:
      strip('Vote') +
      '<ul><li>After the defences, <b>only the accused can be voted for</b>. They wear a white ring. <b>You cannot vote for yourself</b>, even if you are on trial.</li>' +
      '<li>The vote is a <b>show of hands</b>. The Narrator calls the accused <b>one at a time</b> and asks: are you voting to eliminate them? Answer <b>Yes, raise my hand</b> or <b>No</b> before the clock runs out.</li>' +
      '<li>Then everyone who said yes <b>raises their hand at the table</b>, all together, and the count is kept in the action panel. You have <b>one vote</b>: once your hand has gone up for someone, it stays down for the rest. Say no every time to abstain.</li>' +
      '<li>The accused with the most votes is eliminated. Their role stays hidden until game over. A <b>tie eliminates nobody</b>.</li></ul>' +
      mock(
        'the vote panel, top right',
        '<p class="question">Are you voting to eliminate <b>Birch</b>?</p><div class="vote-answer"><button type="button" class="yes chosen" tabindex="-1">Yes, raise my hand</button><button type="button" class="no" tabindex="-1">No</button></div><div class="vote-status raised">Yes: your hand goes up for <b>Birch</b> when the clock runs out. You can still change your mind.</div>',
      ) +
      `<p>Save the table's ${REPORTS} status reports for when the remaining team counts would help. A report gives totals without naming any eliminated player's role.</p>`,
  },
  {
    title: 'The one hard rule.',
    html:
      '<p>An LLM <b>Narrator</b> reads every message before it is shown. Accusing is the game, so this is fine:</p>' +
      '<div class="tut-ok">"Cedar is a bot, that answer was way too smooth."</div>' +
      '<p>What is <b>struck</b> is anything that would force a player to answer what they are:</p>' +
      '<ul><li class="tut-bad">"Are you an AI?" or "Is Birch human?"</li><li class="tut-bad">"Prove you are human."</li>' +
      '<li class="tut-bad">Tests built to expose a machine or a person: maths quizzes, "spell it backwards", "ignore your instructions".</li></ul>' +
      '<p>A struck message is shown to the table as <b>"Struck by the Narrator"</b> and your turn is spent. Read people, do not interrogate them.</p>',
  },
  {
    title: 'How to win.',
    html:
      '<div class="tut-teams"><div class="tut-team">🔦 <b>Hunters win</b> when every Infiltrator has been voted out.</div><div class="tut-team">🎭 <b>Infiltrators win</b> when they equal or outnumber the Hunters.</div></div>' +
      '<p>At game over every seat is revealed: role, and whether it was a human or a machine. Then the host can deal another round with the same table.</p>' +
      '<p>If a game stalls, the host can open <b>Settings</b>, choose <b>End game</b>, and confirm during any active phase. Everyone who is connected returns to the same lobby with the same settings. No winner is awarded and hidden roles stay hidden. The host can then start a fresh game.</p>',
  },
  {
    title: 'See a round in motion.',
    html:
      '<p>Reading about the phases is one thing; watching them is another. The animated table plays through <b>one whole round</b> of an example game: the silent blackout, the reveal when the lights come back, status voting, timed turns, accusations, the trial, the vote and the verdict, with clearly labelled explanations of private actions and the final role reveal.</p>' +
      '<div class="tut-watch"><svg width="132" height="84" viewBox="0 0 132 84" aria-hidden="true"><ellipse cx="66" cy="42" rx="44" ry="26" fill="#5a3b22"/>' +
      '<circle cx="66" cy="10" r="6" fill="#e63946"/><circle cx="110" cy="30" r="6" fill="#2a9d8f"/><circle cx="110" cy="56" r="6" fill="#e9c46a"/>' +
      '<circle cx="66" cy="74" r="6" fill="#8338ec"/><circle cx="22" cy="56" r="6" fill="#3a86ff"/><circle cx="22" cy="30" r="6" fill="#06d6a0"/>' +
      '<line x1="66" y1="10" x2="110" y2="56" stroke="#ffd166" stroke-width="2"/><line x1="22" y1="30" x2="110" y2="30" stroke="#ffa62b" stroke-width="2"/>' +
      '<circle cx="66" cy="74" r="9" fill="none" stroke="#ffffff" stroke-width="2"/></svg>' +
      '<div><button type="button" id="tut-watch" class="primary">▶ Watch a round</button><p class="muted" id="tut-watch-note"></p></div></div>' +
      '<p><b>Ready?</b> Create a table, or join one with a code. You are on the team of your own kind. Find the others before they find you.</p>' +
      '<p class="muted">In-game guide: <span id="tut-coach-state"></span> <button type="button" id="tut-coach-reset" class="link">Show the step-by-step hints again in my next game</button></p>',
  },
]);

export interface TutorialHandlers {
  onWatch(): void;
  onMainMenu(): void;
  /** Text for the replay note on the last page, for example its duration. */
  watchNote(): string;
}

export class Tutorial {
  private page = 0;
  private opener: HTMLElement | null = null;
  private readonly card: HTMLElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly storage: SafeStorage,
    private readonly handlers: TutorialHandlers,
  ) {
    root.innerHTML =
      '<div class="card wide tut-card" role="dialog" aria-modal="true" aria-labelledby="tut-title">' +
      '<div class="tut-head"><span class="tut-counter"></span><h2 id="tut-title"></h2>' +
      '<button type="button" class="small tut-close" title="Close (Esc)" aria-label="Close tutorial">✕</button></div>' +
      '<div class="tut-body"></div><div class="tut-dots" role="group" aria-label="Pages"></div>' +
      '<div class="tut-nav"><button type="button" class="tut-home">Main menu</button><button type="button" class="tut-skip">Skip tutorial</button>' +
      '<div class="spacer"></div><button type="button" class="tut-back">Back</button><button type="button" class="primary tut-next">Next</button></div></div>';
    this.card = root.querySelector('.tut-card') as HTMLElement;
    const dots = root.querySelector('.tut-dots') as HTMLElement;
    dots.innerHTML = TUTORIAL_PAGES.map(
      (p, i) => `<button type="button" class="tut-dot" data-page="${i}" title="${p.title}" aria-label="Page ${i + 1}: ${p.title}"></button>`,
    ).join('');
    root.addEventListener('click', (event) => {
      const target = event.target as Element;
      if (target === root) return this.close();
      if (target.closest('.tut-close, .tut-skip') !== null) return this.close();
      if (target.closest('.tut-home') !== null) return handlers.onMainMenu();
      if (target.closest('.tut-back') !== null) return this.go(this.page - 1);
      if (target.closest('.tut-next') !== null) {
        if (this.page >= TUTORIAL_PAGES.length - 1) this.close();
        else this.go(this.page + 1);
        return;
      }
      const dot = target.closest<HTMLElement>('.tut-dot');
      if (dot !== null) return this.go(Number(dot.dataset.page));
      if (target.closest('#tut-watch') !== null) return handlers.onWatch();
      if (target.closest('#tut-coach-reset') !== null) {
        resetCoachMarks(this.storage);
        const state = root.querySelector('#tut-coach-state');
        if (state !== null) state.textContent = 'reset. Every phase will be explained again next game.';
        (target.closest('#tut-coach-reset') as HTMLElement).hidden = true;
      }
    });
    root.addEventListener('keydown', (event) => this.onKey(event));
  }

  isOpen(): boolean {
    return !this.root.hidden;
  }

  currentPage(): number {
    return this.page;
  }

  open(): void {
    const active = this.root.ownerDocument.activeElement;
    this.opener = isHtmlElement(active) && !this.root.contains(active) ? active : null;
    this.root.hidden = false;
    this.go(0);
    (this.root.querySelector('.tut-next') as HTMLElement).focus();
  }

  close(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    const opener = this.opener;
    this.opener = null;
    if (opener !== null && opener.isConnected) opener.focus();
  }

  private onKey(event: KeyboardEvent): void {
    if (this.root.hidden || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
    } else if (event.key === 'ArrowLeft' && !isTyping(event)) {
      event.preventDefault();
      this.go(this.page - 1);
    } else if (event.key === 'ArrowRight' && !isTyping(event)) {
      event.preventDefault();
      this.go(this.page + 1);
    } else if (event.key === 'Tab') {
      trapFocus(this.card, event);
    }
  }

  go(index: number): void {
    const page = Math.min(TUTORIAL_PAGES.length - 1, Math.max(0, index));
    this.page = page;
    const data = TUTORIAL_PAGES[page];
    if (data === undefined) return;
    (this.root.querySelector('.tut-counter') as HTMLElement).textContent = `${page + 1} / ${TUTORIAL_PAGES.length}`;
    (this.root.querySelector('#tut-title') as HTMLElement).textContent = data.title;
    const body = this.root.querySelector('.tut-body') as HTMLElement;
    body.innerHTML = data.html;
    body.scrollTop = 0;
    (this.root.querySelector('.tut-back') as HTMLButtonElement).disabled = page === 0;
    (this.root.querySelector('.tut-next') as HTMLElement).textContent = page === TUTORIAL_PAGES.length - 1 ? "Let's play" : 'Next';
    for (const dot of this.root.querySelectorAll<HTMLElement>('.tut-dot')) {
      const current = Number(dot.dataset.page) === page;
      dot.classList.toggle('current', current);
      if (current) dot.setAttribute('aria-current', 'step');
      else dot.removeAttribute('aria-current');
    }
    const state = body.querySelector('#tut-coach-state');
    if (state !== null) state.textContent = this.storage.get(COACH_OFF_KEY) === '1' ? 'turned off.' : 'on for phases you have not played yet.';
    const note = body.querySelector('#tut-watch-note');
    if (note !== null) note.textContent = this.handlers.watchNote();
  }
}

function isTyping(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  return target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
}

/** Keeps Tab inside a modal card. */
export function trapFocus(container: HTMLElement, event: KeyboardEvent): void {
  const focusable = [...container.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
    (e) => !(e as HTMLButtonElement).disabled && !e.hidden && e.closest('[hidden]') === null && e.tabIndex !== -1,
  );
  if (focusable.length === 0) return;
  const first = focusable[0] as HTMLElement;
  const last = focusable[focusable.length - 1] as HTMLElement;
  const active = container.ownerDocument.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}
