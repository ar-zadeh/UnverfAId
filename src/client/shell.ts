// Page structure (build/07 section 2). index.html holds only `#app`; this module builds the account
// strip, the access gate, the owner review page, and every screen inside `#app`, so the document
// stays a single shell. The ids, class names and element structure are the reference game's, so its
// stylesheets (base.css, theme.css, menu.css) apply unchanged; the few F-only elements and ARIA
// attributes are marked where they occur. `#app` starts hidden and inert: nothing in the game can be
// focused or clicked until the account is approved (section 3.1). Constraint attributes come from
// CONFIG_LIMITS.

import { CONFIG_LIMITS, DEFAULT_CONFIG, STATUS_REPORT_LIMIT } from '../shared/protocol.js';
import { numberWord } from './dom.js';
import { baseUrl } from './env.js';

export const SHELL_ROOT_ID = 'app';

/** Screens and overlays built inside the Shell_Root, in document order. */
export const SHELL_ROOT_PARTS = Object.freeze([
  'landing',
  'mode-dialog',
  'entry-dialog',
  'name-dialog',
  'settings-dialog',
  'saved-dialog',
  'lobby',
  'game',
  'tutorial',
] as const);

/** The player-facing names of the two game modes (build/18 section 1). */
export const MODE_NAMES = Object.freeze({ ai: 'AI in Disguise', humans: 'Humans in Disguise' } as const);
/** Elements inserted immediately before the Shell_Root, in order (identified by id or class). */
export const SHELL_SIBLINGS = Object.freeze(['account-controls', 'access-gate', 'access-review'] as const);

/** The product name, written exactly like this wherever a player reads it. */
export const GAME_NAME = 'unverifAId';

// The page is built in script, so Vite bundles and rewrites these URLs itself.
/** The stamp logo on the main menu (634x207, transparent background). */
const LOGO_URL = new URL('./assets/logo.png', import.meta.url).href;
/** The square icon in the top bar; the favicon is the same file. */
const MARK_URL = new URL('./assets/logo-icon.png', import.meta.url).href;

function numberField(name: keyof typeof CONFIG_LIMITS, label: string, labelId?: string): string {
  const limits = CONFIG_LIMITS[name] as { min: number; max: number };
  const value = DEFAULT_CONFIG[name as keyof typeof DEFAULT_CONFIG];
  return (
    `<label><span${labelId === undefined ? '' : ` id="${labelId}"`}>${label}</span>` +
    `<input type="number" name="${name}" min="${limits.min}" max="${limits.max}" step="1" value="${String(value)}" inputmode="numeric"></label>`
  );
}

function checkField(name: string, label: string, title?: string): string {
  return `<label class="check"${title === undefined ? '' : ` title="${title}"`}><input type="checkbox" name="${name}"><span>${label}</span></label>`;
}

function humanCountOptions(): string {
  const options: string[] = [];
  for (let n = CONFIG_LIMITS.humanCount.min; n <= CONFIG_LIMITS.humanCount.max; n += 1) {
    options.push(`<option value="${n}"${n === DEFAULT_CONFIG.humanCount ? ' selected' : ''}>${n} ${n === 1 ? 'human' : 'humans'}</option>`);
  }
  return options.join('');
}

const LOBBY_RULES = [
  'Two kinds of player, two teams, no overlap. Either every AI pretends to be human and the humans hunt them, or every human pretends to be an AI and the AI hunt them. The kind in disguise are the Infiltrators and the other kind are the Hunters. You always know your own kind is your team; the game is working out which seats are the other kind.',
  'The Infiltrators cannot talk during a blackout, and that is the only time they see who their partners are. The Mastermind presses Erase and the others press Suggest. The Guardian shields someone; the Examiner learns whether someone is human or AI.',
  'Day 1 opens with an ice breaker: the Narrator asks one question and everyone answers it in turn. The question is about what most of the table really are, ordinary human life or life as an AI, so the players in disguise have to make their answers up.',
  'By day everyone speaks once per round in seat order. You can type at any time, but you can only send on your turn, and what you send is shown to the table only when your turn ends. Punctuation is removed from every message; only dots stay.',
  "Challenges: right after someone's message appears, you can raise your hand to answer it out of turn. The hands go up together, then the player who spoke gives the floor to one of them or keeps it, and the one chosen gets a short turn of their own. You get one challenge a day, and the next speaker cannot challenge since their turn is coming anyway. There are no challenges in the ice breaker or the trial.",
  'There is no chat history. Remember who said what; the characters are there to help you.',
  'After the discussion everyone marks every player they suspect. Anyone marked by more than half of the others stands trial, defends themselves in one turn, and then the table votes among the accused. You cannot vote for yourself. Most votes is out; a tie spares everyone.',
  `React with a thumbs up or thumbs down to what people say. Eliminated roles stay hidden until game over. If the host turns on status reports, every morning from Day 2 you can raise your hand to request one: a majority must agree, and the table gets only ${numberWord(STATUS_REPORT_LIMIT)} reports per game. The Hunters win by voting out every Infiltrator; the Infiltrators win once they equal or outnumber the Hunters. Asking whether someone is human or AI, or setting tests to expose them, is struck by the Narrator.`,
];

function option(id: string, number: string, title: string, subtitle: string): string {
  return (
    `<button type="button" id="${id}" class="room-option"><span class="option-number" aria-hidden="true">${number}</span>` +
    `<span><strong>${title}</strong><small>${subtitle}</small></span>` +
    '<span class="option-arrow" aria-hidden="true">↗</span></button>'
  );
}

// F-only: #account-sign-out (a fallback when the identity provider has no user menu).
const ACCOUNT_HTML =
  '<div id="account-signed-out" class="account-actions">' +
  '<button type="button" id="account-sign-in" class="small" disabled>Sign in</button>' +
  '<button type="button" id="account-sign-up" class="small primary" disabled>Sign up</button></div>' +
  '<a id="account-review" class="small" href="/access-review" hidden>Review access requests</a>' +
  '<div id="account-user" hidden></div>' +
  '<button type="button" id="account-sign-out" class="small" hidden>Sign out</button>' +
  '<span id="account-status" role="status">Loading account…</span>' +
  '<button type="button" id="account-retry" class="small" hidden>Retry sign-in</button>';

const GATE_HTML =
  `<div class="access-card"><p class="eyebrow brand-name">${GAME_NAME}</p>` +
  '<h1 id="access-title">Checking your access…</h1>' +
  "<p id=\"access-message\" role=\"status\">Sign in and get the game owner's approval to take your seat.</p>" +
  '<div class="row">' +
  '<button type="button" id="access-request" class="primary" hidden>Request access</button>' +
  '<button type="button" id="access-refresh" hidden>Check approval</button>' +
  '<button type="button" id="access-profile" hidden>Verify my email</button></div></div>';

const REVIEW_HTML =
  '<div class="card wide"><a href="/" id="review-back">← Back to the game</a>' +
  '<p class="eyebrow">Owner controls</p><h1 id="review-title">Access requests</h1>' +
  '<p>Review verified accounts before they can enter a game. You can decline an approved account to revoke its access.</p>' +
  '<p id="review-status" role="status"></p><ul id="review-requests" class="review-list"></ul>' +
  '<button type="button" id="review-more" hidden>Load more</button>' +
  '<button type="button" id="review-refresh" class="small">Refresh requests</button></div>';

const LANDING_HTML =
  '<div class="room-art" aria-hidden="true"></div><div class="room-dust" aria-hidden="true"></div>' +
  '<header class="room-brand"><p class="room-kicker"><span></span> A social deduction experiment</p>' +
  `<h1 class="room-title"><img class="room-logo" src="${LOGO_URL}" width="634" height="207" alt="${GAME_NAME}"></h1>` +
  '<p class="room-tagline">Everyone has a secret.<br>Some were programmed to keep it.</p></header>' +
  '<nav class="room-options" aria-label="Game options" aria-describedby="menu-instructions">' +
  '<p class="room-options-caption" aria-hidden="true">The door is open. For now.</p>' +
  option('menu-new', '01', 'New game', 'Set the table') +
  option('menu-join', '02', 'Join a game', 'Find your people') +
  option('menu-settings', '03', 'Settings', 'Make yourself comfortable') +
  option('landing-help', '04', 'How to play', 'Learn who to trust') +
  option('menu-saved', '05', 'Saved games', 'Watch it all again') +
  '</nav>' +
  '<div class="room-darkness" aria-hidden="true"></div><div class="room-beam" aria-hidden="true"></div>' +
  '<div class="room-vignette" aria-hidden="true"></div><div class="flashlight-cursor" aria-hidden="true"><span></span></div>' +
  '<aside class="room-note" aria-hidden="true"><span>EST. 00:00</span><span>NO ONE LEAVES UNCHANGED</span></aside>' +
  '<footer class="room-footer"><div class="flashlight-hint"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="m7 22 7-7 5 5-7 7Zm7-7 1-5 7-3 3 3-3 7-3 3M23 3l1-2m5 8 2-1m-4-3 2-2"/></svg>' +
  '<p id="menu-instructions"><span class="pointer-instruction">Move your light. Find your way in.</span>' +
  '<span class="touch-instruction">Tap an option. Take your seat.</span><small>Tab to explore · Enter to choose</small></p></div>' +
  '<div class="room-utilities"><button type="button" id="menu-sound" aria-pressed="true">Sound on</button>' +
  '<span aria-hidden="true">/</span><button type="button" id="menu-reveal" aria-pressed="false">Reveal menu</button></div></footer>';

// New game: one tall picture card per mode (build/18 section 3). Clicking a card is the choice.
function modeCard(mode: keyof typeof MODE_NAMES, image: string, kicker: string, line: string, cta: string): string {
  return (
    `<button class="mode-card" type="button" data-mode="${mode}">` +
    `<img src="${baseUrl()}modes/${image}" alt="" width="480" height="720">` +
    `<span class="mode-card-text"><span class="mode-card-kicker">${kicker}</span><strong>${MODE_NAMES[mode]}</strong>` +
    `<span class="mode-card-line">${line}</span>` +
    `<span class="mode-card-cta">${cta} <span aria-hidden="true">↗</span></span></span></button>`
  );
}

const MODE_HTML =
  '<button type="button" id="mode-close" class="dialog-close" aria-label="Back to main menu">×</button>' +
  '<header class="mode-head"><p class="eyebrow">New game</p><h2 id="mode-title">Who wears the mask?</h2>' +
  '<p id="mode-description" class="muted">Every seat claims to be the same thing. Choose who is lying.</p></header>' +
  '<div class="mode-cards">' +
  modeCard(
    'ai',
    'ai-in-disguise.webp',
    'The machines hide',
    `The AI pretend to be human. You and the other humans hunt them down. <b>Needs at least ${CONFIG_LIMITS.humanCount.bySide.ai.min} human players.</b>`,
    'Hunt the AI',
  ) +
  modeCard('humans', 'humans-in-disguise.webp', 'You hide', 'You pretend to be an AI. The real AI hunt for the humans among them.', 'Wear the mask') +
  '</div>';

// Join only (build/18 section 5.4): the name is asked once, in the name dialog below.
const ENTRY_HTML =
  '<button type="button" id="entry-close" class="dialog-close" aria-label="Back to main menu">×</button>' +
  '<p class="eyebrow">Your seat is waiting</p><h2 id="entry-title">Someone is expecting you.</h2>' +
  '<p id="entry-description" class="muted">Enter the four-letter code shared by your host.</p>' +
  '<div id="join-fields"><label class="field-label" for="code">Table code</label>' +
  '<div class="join"><input id="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="CODE">' +
  '<button type="button" id="join" class="primary">Join</button></div></div>' +
  '<p id="landing-error" class="error" role="alert" hidden></p>' +
  '<p class="dialog-footnote">Familiar faces. Hidden allegiances.</p>';

// The lobby name, asked on the first visit (build/18 section 5.2). No close button: Escape dismisses it.
const NAME_HTML =
  '<p class="eyebrow">Welcome in</p><h2 id="name-title">What should we call you?</h2>' +
  '<p id="name-description" class="muted">Your friends see this name in the lobby while the table fills up. Once the game starts, everyone gets a codename instead.</p>' +
  '<label class="field"><span>Lobby name</span><input id="name-input" maxlength="20" autocomplete="nickname" placeholder="Your name"></label>' +
  '<button type="button" id="name-save" class="primary">That\'s me <span aria-hidden="true">↗</span></button>' +
  '<p class="dialog-footnote">You can change it any time in Settings.</p>';

// F-only: #settings-test-status (the sound test's result line, empty and invisible until it has text) and the
// licence and texture links that share the footnote line with the reference's "Voice credits".
const SETTINGS_HTML =
  '<button type="button" id="settings-close" class="dialog-close" aria-label="Close settings">×</button>' +
  '<p class="eyebrow">Before the lights go out</p><h2 id="settings-title">Set the atmosphere.</h2>' +
  '<p class="muted">Your preferences stay with you on this device.</p>' +
  '<label class="setting-row setting-name"><span><strong>Lobby name</strong><small>What your friends see in the lobby. Applies to the next table you create or join.</small></span><input id="settings-name" maxlength="20" autocomplete="nickname" placeholder="Player"></label>' +
  '<label class="setting-row"><span><strong>Sound effects and music</strong><small>Cracks in the dark, hatches, and a low, looping score.</small></span><input id="settings-sound" type="checkbox" checked></label>' +
  '<div class="setting-volume"><label for="settings-volume">Audio volume <output id="settings-volume-value" for="settings-volume">65%</output></label>' +
  '<input id="settings-volume" type="range" min="0" max="100" step="1" value="65"><button type="button" id="settings-test" class="link small">Test sound</button></div>' +
  '<p id="settings-test-status" class="muted" role="status"></p>' +
  '<label class="setting-row"><span><strong>Keep the menu lit</strong><small>Show every option without searching.</small></span><input id="settings-reveal" type="checkbox"></label>' +
  '<label class="setting-row"><span><strong>Reduce motion</strong><small>Still atmosphere and instant eliminations.</small></span><input id="settings-motion" type="checkbox"></label>' +
  '<label class="setting-row"><span><strong>CRT screen</strong><small>Scanlines, chunky pixels and a soft glow. Turn off for a sharper picture.</small></span><input id="settings-crt" type="checkbox" checked></label>' +
  '<label class="setting-row"><span><strong>React at the table</strong><small>Thumbs up and down sit under each message. The ice breaker question opens in the middle, then moves to the top right.</small></span><input id="settings-at-table" type="checkbox"></label>' +
  '<div class="setting-row setting-theme"><span><strong>Interface style</strong><small>The look of the panels, buttons and speech bubbles. <button id="settings-theme-compare" class="link small" type="button">Compare them side by side</button></small></span><select id="settings-theme" aria-label="Interface style"><option value="lamplight">Lamplight</option><option value="crimson">Crimson</option><option value="phosphor">Phosphor</option></select></div>' +
  '<div id="end-game-controls" hidden><button type="button" id="end-game" class="small">End game…</button>' +
  '<div id="end-game-confirmation" role="group" aria-labelledby="end-game-question" hidden><p id="end-game-question">End this game and return everyone to the lobby? No winner will be declared and hidden roles will stay hidden.</p>' +
  '<div class="row"><button type="button" id="cancel-end-game" class="small">Keep playing</button><button type="button" id="confirm-end-game" class="small">End game and return to lobby</button></div></div></div>' +
  '<div class="row settings-actions"><button type="button" id="settings-main-menu" class="small link" hidden>← Main menu</button><span class="spacer"></span>' +
  '<button type="button" id="settings-done" class="primary">Back to it <span aria-hidden="true">↗</span></button></div>' +
  `<p class="dialog-footnote"><a id="settings-credits" href="${baseUrl()}voice-credits.txt" target="_blank" rel="noopener">Voice credits</a> · ` +
  `<a href="${baseUrl()}models/realistic/LICENSE.txt" target="_blank" rel="noopener">Character model licence</a> · ` +
  `<a href="${baseUrl()}textures/bunker/LICENSE.txt" target="_blank" rel="noopener">Texture sources</a></p>`;

// Saved games (build/16 section 6). The list, the empty note and the error line are filled by replayUi.ts.
const SAVED_HTML =
  '<button type="button" id="saved-close" class="dialog-close" aria-label="Close saved games">×</button>' +
  '<p class="eyebrow">The tape kept rolling</p><h2 id="saved-title">Saved games.</h2>' +
  "<p id=\"saved-description\" class=\"muted\">Every game you play is saved on this device. A replay shows the table as anyone watching saw it: nobody's role and nobody's side until the final reveal.</p>" +
  '<ul id="saved-list" class="saved-list" aria-label="Saved games"></ul>' +
  '<p id="saved-empty" class="muted saved-empty" hidden>No saved games yet. Play one and it appears here.</p>' +
  '<label class="saved-open"><input type="file" id="saved-file" class="visually-hidden" accept=".json,application/json">' +
  '<span>Open a downloaded game…</span></label>' +
  '<p id="saved-error" class="error" role="alert" hidden></p>';

// The replay controls (build/16 section 9), outside #hud so the game-over card never makes them inert.
const REPLAY_BAR_HTML =
  '<div id="replay-bar" class="panel" role="group" aria-label="Replay controls" hidden>' +
  '<button type="button" id="replay-play" class="primary" aria-label="Play" title="Play (space)">▶</button>' +
  '<span id="replay-time" class="replay-time">0:00 / 0:00</span>' +
  '<input type="range" id="replay-seek" min="0" max="1000" step="1" value="0" aria-label="Position in the game">' +
  '<select id="replay-speed" aria-label="Replay speed">' +
  ['0.5', '1', '1.5', '2', '4'].map((s) => `<option value="${s}"${s === '1' ? ' selected' : ''}>${s}×</option>`).join('') +
  '</select>' +
  '<span class="replay-hint muted">H: hide controls</span>' +
  '<button type="button" id="replay-exit" class="small">Exit replay</button></div>';

const LOBBY_HTML =
  '<div class="card wide">' +
  '<button type="button" id="main-menu-lobby">← Main menu</button>' +
  '<p class="eyebrow">Before the first suspicion</p>' +
  '<div class="lobby-head"><h2>Your table</h2><span id="llm-mode" class="pill"></span></div>' +
  '<section class="table-invite" aria-labelledby="table-invite-title"><h3 id="table-invite-title">Invite your friends</h3>' +
  '<div class="row"><div class="table-invite-key"><span>Table code</span><strong id="lobby-code" class="code"></strong></div>' +
  '<button type="button" id="copy-lobby-code">Copy code</button></div>' +
  '<p>Share this four-letter code. Your friends can choose <b>Join a game</b> from the main menu and enter it to take a seat.</p>' +
  '<p id="table-invite-status" class="muted" role="status" aria-live="polite"></p></section>' +
  '<p class="muted">The AI join when the game starts with shuffled seats, names, and looks. Choose the game mode and how many human seats to fill; all humans play on the same team.</p>' +
  '<h3 class="section-label player-count-label">Human players <span id="human-seat-count" class="muted" aria-live="polite"></span></h3>' +
  '<ul id="lobby-players" class="players" aria-label="Human players"></ul>' +
  '<h3 class="section-label">House settings</h3>' +
  '<form id="config" class="config">' +
  '<label><span>Game mode</span><select name="infiltratorSide">' +
  `<option value="ai">${MODE_NAMES.ai}: they pretend to be human, you hunt them</option>` +
  `<option value="humans">${MODE_NAMES.humans}: you pretend to be AI, they hunt you</option></select></label>` +
  `<label><span>Human players (including you)</span><select name="humanCount">${humanCountOptions()}</select></label>` +
  numberField('aiCount', 'AI players (in disguise)', 'ai-label') +
  '<label title="Puts every AI on one model, or choose Mixed to pick one per AI."><span>AI model</span><select id="ai-model-all"></select></label>' +
  '<details id="ai-model-mix" class="ai-model-mix"><summary>Mix models <span id="ai-model-mix-note" class="muted"></span></summary>' +
  '<p class="muted">Pick the model behind each AI. The picks are shuffled across the AI seats when the game starts, so the order here gives nothing away.</p>' +
  '<div id="ai-model-list" class="ai-model-list"></div></details>' +
  '<details class="advanced-config"><summary>Advanced settings</summary><div class="advanced-config-grid">' +
  numberField('turnSeconds', 'Seconds per turn') +
  numberField('discussionRounds', 'Discussion rounds') +
  numberField('accuseSeconds', 'Accusation seconds') +
  numberField('voteSeconds', 'Final vote seconds') +
  numberField('blackoutRoundSeconds', 'Blackout round seconds') +
  numberField('blackoutRounds', 'Blackout rounds', 'blackout-rounds-label') +
  numberField('maxMessageChars', 'Max characters') +
  checkField('enableGuardian', 'Guardian') +
  checkField('enableExaminer', 'Examiner') +
  checkField('startWithDay', 'Start with a day') +
  checkField(
    'statusReports',
    'Status reports',
    `From Day 2, each morning the table can vote by show of hands to hear how many Hunters and Infiltrators remain; a majority must agree, and the table gets only ${numberWord(STATUS_REPORT_LIMIT)} reports per game`,
  ) +
  checkField('icebreaker', 'Ice breaker question', 'Day 1 opens with one question from the Narrator that everyone answers in turn') +
  checkField(
    'challenges',
    'Challenges',
    'Right after a discussion message, players can raise a hand to answer it out of turn; the player who spoke gives the floor to one of them or keeps it',
  ) +
  numberField('challengeSeconds', 'Challenge seconds') +
  '</div></details></form>' +
  '<div class="row"><button type="button" id="start" class="primary" disabled>Start game</button><span id="lobby-hint" class="muted"></span></div>' +
  '<details class="rules"><summary>How to play <button type="button" id="lobby-help" class="small link">Open the full tutorial</button></summary>' +
  `<ul>${LOBBY_RULES.map((rule) => `<li>${rule}</li>`).join('')}</ul></details>` +
  '</div>';

// F-only ARIA kept on the HUD: live regions on #action, #narration, #compose-status and #toasts, labelled
// panels, and the help button's name.
const HUD_HTML =
  `<div id="topbar"><img class="hud-mark" src="${MARK_URL}" width="28" height="28" alt="${GAME_NAME}">` +
  '<div id="phase" class="pill"></div><div id="timer" aria-label="Time left"></div><div class="spacer"></div>' +
  '<label class="toggle"><input type="checkbox" id="autocam" checked aria-label="Auto camera"><span>Auto camera</span></label>' +
  '<label class="toggle" title="See the table through your character\'s eyes (V)"><input type="checkbox" id="first-person" aria-label="First person"><span>First person</span></label>' +
  '<button type="button" id="copy-game-code" class="small table-code-button" title="Copy the table code to share"><span>Table code</span><strong id="room" class="code"></strong></button>' +
  '<button type="button" id="game-settings" class="small round" title="Game settings" aria-label="Game settings">' +
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="M10.3 2h3.4l.5 2.7a7.7 7.7 0 0 1 1.9 1.1l2.6-.9 1.7 2.9-2.1 1.8a7.8 7.8 0 0 1 0 2.2l2.1 1.8-1.7 2.9-2.6-.9a7.7 7.7 0 0 1-1.9 1.1l-.5 2.7h-3.4l-.5-2.7a7.7 7.7 0 0 1-1.9-1.1l-2.6.9-1.7-2.9 2.1-1.8a7.8 7.8 0 0 1 0-2.2L3.6 7.8l1.7-2.9 2.6.9a7.7 7.7 0 0 1 1.9-1.1ZM12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Z"/></svg></button>' +
  '<button type="button" id="main-menu-game" class="small" title="Return to main menu" aria-label="Return to main menu">Main menu</button>' +
  '<button type="button" id="help" class="small round" title="How to play" aria-label="How to play">?</button></div>' +
  '<div id="turn-banner" hidden><span id="turn-swatch" class="swatch"></span><span id="turn-text" role="status" aria-live="polite"></span>' +
  '<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span><span id="turn-clock" aria-hidden="true"></span><span id="turn-wait" hidden></span></div>' +
  '<section id="role-card" class="panel" aria-label="Your role"></section>' +
  '<div id="narration" class="banner" role="status" aria-live="polite" hidden></div>' +
  '<section id="action" class="panel" aria-label="What you can do now" aria-live="polite"></section>' +
  '<section id="compose" class="panel" aria-label="Message box" hidden>' +
  '<p id="compose-question" class="icebreaker-question" hidden></p>' +
  '<textarea id="draft" rows="2" aria-label="Your message to the table" placeholder="Type any time. You can only send on your turn, and the table sees it when your turn ends."></textarea>' +
  '<div class="compose-row"><span id="draft-count" class="muted">0</span><span id="compose-status" class="muted" aria-live="polite"></span>' +
  '<label class="toggle auto-send" title="When your turn ends, whatever is in the box goes to the table, even if you never pressed Enter."><input type="checkbox" id="auto-send"><span>Send what I typed when time runs out</span></label>' +
  '<button type="button" id="send" class="primary" disabled>Send</button></div></section>' +
  '<div id="toasts" aria-live="polite"></div>' +
  '<div id="identity" class="overlay" hidden></div>' +
  '<div id="coach" hidden></div>' +
  '<div id="gameover" class="overlay" hidden></div>';

const APP_HTML =
  `<section id="landing" class="screen" aria-label="Main menu">${LANDING_HTML}</section>` +
  `<dialog id="mode-dialog" class="room-dialog mode-dialog" aria-labelledby="mode-title" aria-describedby="mode-description">${MODE_HTML}</dialog>` +
  `<dialog id="entry-dialog" class="room-dialog" aria-labelledby="entry-title" aria-describedby="entry-description">${ENTRY_HTML}</dialog>` +
  `<dialog id="name-dialog" class="room-dialog" aria-labelledby="name-title" aria-describedby="name-description">${NAME_HTML}</dialog>` +
  `<dialog id="settings-dialog" class="room-dialog" aria-labelledby="settings-title">${SETTINGS_HTML}</dialog>` +
  `<dialog id="saved-dialog" class="room-dialog saved-dialog" aria-labelledby="saved-title" aria-describedby="saved-description">${SAVED_HTML}</dialog>` +
  `<section id="lobby" class="screen" aria-label="Lobby" hidden>${LOBBY_HTML}</section>` +
  '<section id="game" class="screen" aria-label="Game" hidden><div id="scene"></div><div id="turn-vignette" aria-hidden="true"></div>' +
  `<div id="hud">${HUD_HTML}</div>${REPLAY_BAR_HTML}<div id="crt-overlay" aria-hidden="true"></div></section>` +
  '<div id="tutorial" hidden></div>';

/**
 * Builds the page inside and around the Shell_Root. Checks for the root before touching the
 * document, so a missing root adds no elements. Returns the root, which starts hidden and inert.
 */
export function mountShell(doc: Document): HTMLElement {
  const root = doc.getElementById(SHELL_ROOT_ID);
  if (root === null) {
    throw new Error(`Shell root element #${SHELL_ROOT_ID} not found`);
  }
  const account = doc.createElement('nav');
  account.className = 'account-controls';
  account.setAttribute('aria-label', 'Account');
  account.innerHTML = ACCOUNT_HTML;
  const gate = doc.createElement('section');
  gate.id = 'access-gate';
  gate.className = 'access-gate';
  gate.setAttribute('aria-labelledby', 'access-title');
  gate.innerHTML = GATE_HTML;
  const review = doc.createElement('section');
  review.id = 'access-review';
  review.className = 'access-review';
  review.hidden = true;
  review.setAttribute('aria-labelledby', 'review-title');
  review.innerHTML = REVIEW_HTML;
  root.before(account, gate, review);
  root.hidden = true;
  root.inert = true;
  root.setAttribute('inert', '');
  root.innerHTML = APP_HTML;
  return root;
}
