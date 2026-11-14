// Page structure (build/07 section 2). index.html holds only `#app`; this module builds the account
// strip, the access gate, the owner review page, and every screen inside `#app`, so the document
// stays a single shell. `#app` starts hidden and inert: nothing in the game can be focused or clicked
// until the account is approved (section 3.1). Constraint attributes come from CONFIG_LIMITS.

import { CONFIG_LIMITS, DEFAULT_CONFIG } from '../shared/protocol.js';
import { baseUrl } from './env.js';

export const SHELL_ROOT_ID = 'app';

/** Screens and overlays built inside the Shell_Root, in document order. */
export const SHELL_ROOT_PARTS = Object.freeze(['landing', 'entry-dialog', 'settings-dialog', 'lobby', 'game', 'tutorial', 'mechanics'] as const);
/** Elements inserted immediately before the Shell_Root, in order (identified by id or class). */
export const SHELL_SIBLINGS = Object.freeze(['account-controls', 'access-gate', 'access-review'] as const);

function numberField(name: keyof typeof CONFIG_LIMITS, label: string, labelId?: string): string {
  const limits = CONFIG_LIMITS[name] as { min: number; max: number };
  const value = DEFAULT_CONFIG[name as keyof typeof DEFAULT_CONFIG];
  return (
    `<label class="field"><span${labelId === undefined ? '' : ` id="${labelId}"`}>${label}</span>` +
    `<input type="number" name="${name}" min="${limits.min}" max="${limits.max}" step="1" value="${String(value)}" inputmode="numeric"></label>`
  );
}

function checkField(name: string, label: string, title?: string): string {
  return `<label class="check"${title === undefined ? '' : ` title="${title}"`}><input type="checkbox" name="${name}" checked> <span>${label}</span></label>`;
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
  'React with a thumbs up or thumbs down to what people say. Each morning, raise your hand to request a status report: a majority must agree, and the table gets only two reports per game. Eliminated roles stay hidden until game over. The Hunters win by voting out every Infiltrator; the Infiltrators win once they equal or outnumber the Hunters. Asking whether someone is human or AI, or setting tests to expose them, is struck by the Narrator.',
];

function option(id: string, number: string, title: string, subtitle: string): string {
  return (
    `<button type="button" id="${id}" class="room-option"><span class="option-number">${number}</span>` +
    `<span class="option-text"><span class="option-title">${title}</span><span class="option-subtitle">${subtitle}</span></span>` +
    '<span class="option-arrow" aria-hidden="true">↗</span></button>'
  );
}

const ACCOUNT_HTML =
  '<div id="account-signed-out" class="account-signed-out">' +
  '<button type="button" id="account-sign-in" class="small" disabled>Sign in</button>' +
  '<button type="button" id="account-sign-up" class="small primary" disabled>Sign up</button></div>' +
  '<a id="account-review" href="/access-review" hidden>Review access requests</a>' +
  '<div id="account-user" hidden></div>' +
  '<button type="button" id="account-sign-out" class="small" hidden>Sign out</button>' +
  '<span id="account-status" role="status">Loading account…</span>' +
  '<button type="button" id="account-retry" class="small" hidden>Retry sign-in</button>';

const GATE_HTML =
  '<div class="card gate-card"><p class="eyebrow">AI Against Humanity</p>' +
  '<h1 id="access-title">Checking your access…</h1>' +
  "<p id=\"access-message\">Sign in and get the game owner's approval to take your seat.</p>" +
  '<div class="row">' +
  '<button type="button" id="access-request" class="primary" hidden>Request access</button>' +
  '<button type="button" id="access-refresh" hidden>Check approval</button>' +
  '<button type="button" id="access-profile" hidden>Verify my email</button></div></div>';

const REVIEW_HTML =
  '<div class="card wide"><a href="/" id="review-back" class="link">← Back to the game</a>' +
  '<p class="eyebrow">Owner controls</p><h1 id="review-title">Access requests</h1>' +
  '<p class="muted">Approve or decline each request. Opening an email link never approves anyone; only these buttons do.</p>' +
  '<p id="review-status" role="status"></p><ul id="review-requests" class="review-list"></ul>' +
  '<div class="row"><button type="button" id="review-more" hidden>Load more</button>' +
  '<button type="button" id="review-refresh">Refresh requests</button></div></div>';

const LANDING_HTML =
  '<div class="room-art" aria-hidden="true"></div><div class="room-dust" aria-hidden="true"></div>' +
  '<header class="room-brand"><p class="room-kicker"><span aria-hidden="true"></span>A social deduction experiment</p>' +
  '<h1 class="room-title">AI AGAINST<br><em>HUMANITY</em><span class="stop">.</span></h1>' +
  '<p class="room-tagline">Everyone has a secret.<br>Some were programmed to keep it.</p></header>' +
  '<nav class="room-options" aria-label="Main menu options"><p class="room-caption">The door is open. For now.</p>' +
  option('menu-new', '01', 'New game', 'Set the table') +
  option('menu-join', '02', 'Join a game', 'Find your people') +
  option('menu-settings', '03', 'Settings', 'Make yourself comfortable') +
  option('landing-help', '04', 'How to play', 'Learn who to trust') +
  '</nav>' +
  '<div class="room-darkness" aria-hidden="true"></div><div class="room-beam" aria-hidden="true"></div>' +
  '<div class="room-vignette" aria-hidden="true"></div><div class="flashlight-cursor" aria-hidden="true"></div>' +
  '<aside class="room-note" aria-hidden="true"><span class="boxed">EST. 00:00</span> NO ONE LEAVES UNCHANGED</aside>' +
  '<footer class="room-footer"><p id="menu-instructions"><span class="pointer-hint">Move your light. Find your way in.</span>' +
  '<span class="touch-hint">Tap an option. Take your seat.</span><small class="key-hint">Tab to explore · Enter to choose</small></p>' +
  '<p class="room-toggles"><button type="button" id="menu-sound" class="text-button" aria-pressed="true">Sound on</button>' +
  '<span aria-hidden="true">/</span><button type="button" id="menu-reveal" class="text-button" aria-pressed="false">Reveal menu</button></p></footer>';

const ENTRY_HTML =
  '<button type="button" id="entry-close" class="dialog-close" aria-label="Close">×</button>' +
  '<p class="eyebrow">Your seat</p><h2 id="entry-title">Take the first seat.</h2>' +
  '<p id="entry-description">Start a table. Invite your friends. Let the suspicion in.</p>' +
  '<label class="field"><span>Your name</span><input id="name" maxlength="20" autocomplete="nickname" placeholder="Only shown in the lobby"></label>' +
  '<button type="button" id="create" class="primary">Create a table <span aria-hidden="true">↗</span></button>' +
  '<div id="join-fields" hidden><label class="field"><span>Table code</span>' +
  '<input id="code" maxlength="4" autocapitalize="characters" spellcheck="false" autocomplete="off" placeholder="CODE"></label>' +
  '<button type="button" id="join" class="primary">Join</button></div>' +
  '<p id="landing-error" class="error" role="alert" hidden></p>' +
  '<p class="footnote">Familiar faces. Hidden allegiances.</p>';

const SETTINGS_HTML =
  '<button type="button" id="settings-close" class="dialog-close" aria-label="Close">×</button>' +
  '<p class="eyebrow">Before the lights go out</p><h2 id="settings-title">Set the atmosphere.</h2>' +
  '<p>Your preferences stay with you on this device.</p>' +
  '<div class="setting-row"><label for="settings-sound"><b>Sound effects and music</b><span>Cracks in the dark, hatches, and a low, looping menu score.</span></label><input type="checkbox" id="settings-sound"></div>' +
  '<div class="setting-row"><label for="settings-volume"><b>Audio volume</b></label>' +
  '<span class="volume"><input type="range" id="settings-volume" min="0" max="100" step="1" value="65"><output id="settings-volume-value" for="settings-volume">65%</output>' +
  '<button type="button" id="settings-test" class="small">Test sound</button></span></div>' +
  '<p id="settings-test-status" class="muted" role="status"></p>' +
  `<p class="setting-credits"><a id="settings-credits" href="${baseUrl()}voice-credits.txt" target="_blank" rel="noopener">Audio credits</a> · ` +
  `<a href="${baseUrl()}models/realistic/LICENSE.txt" target="_blank" rel="noopener">Character model licence</a> · ` +
  `<a href="${baseUrl()}textures/bunker/LICENSE.txt" target="_blank" rel="noopener">Texture sources</a></p>` +
  '<div class="setting-row"><label for="settings-reveal"><b>Keep the menu lit</b><span>Show every option without searching.</span></label><input type="checkbox" id="settings-reveal"></div>' +
  '<div class="setting-row"><label for="settings-motion"><b>Reduce motion</b><span>Still atmosphere and instant eliminations.</span></label><input type="checkbox" id="settings-motion"></div>' +
  '<div class="setting-row"><label for="settings-crt"><b>CRT screen</b><span>Scanlines, chunky pixels and a soft glow. Turn off for a sharper picture.</span></label><input type="checkbox" id="settings-crt"></div>' +
  '<div id="end-game-controls" hidden><button type="button" id="end-game" class="danger">End game…</button>' +
  '<div id="end-game-confirmation" hidden><p id="end-game-question">End this game and return everyone to the lobby? No winner will be declared and hidden roles will stay hidden.</p>' +
  '<div class="row"><button type="button" id="cancel-end-game">Keep playing</button><button type="button" id="confirm-end-game" class="danger">End game and return to lobby</button></div></div></div>' +
  '<div class="row"><button type="button" id="settings-main-menu" hidden>← Main menu</button>' +
  '<button type="button" id="settings-done" class="primary">Back to it <span aria-hidden="true">↗</span></button></div>';

const LOBBY_HTML =
  '<div class="card wide">' +
  '<button type="button" id="main-menu-lobby" class="link">← Main menu</button>' +
  '<p class="eyebrow">Before the first suspicion</p>' +
  '<div class="lobby-head"><h2>Your table</h2><span id="llm-mode" class="pill"></span></div>' +
  '<section class="table-invite" aria-labelledby="invite-title"><h3 id="invite-title">Invite your friends</h3>' +
  '<p class="section-label">Table code</p><p id="lobby-code" class="code"></p>' +
  '<button type="button" id="copy-lobby-code" class="small">Copy code</button>' +
  '<p>Share this four-letter code. Your friends can choose <b>Join a game</b> from the main menu and enter it to take a seat.</p>' +
  '<p id="table-invite-status" aria-live="polite"></p></section>' +
  '<p class="muted">The AI join when the game starts with shuffled seats, names, and looks. Choose who is in disguise and how many human seats to fill; all humans play on the same team.</p>' +
  '<p class="section-label">Human players <span id="human-seat-count"></span></p><ul id="lobby-players" aria-label="Human players"></ul>' +
  '<p class="section-label">House settings</p>' +
  '<form id="config" novalidate>' +
  '<label class="field"><span>Who is in disguise</span><select name="infiltratorSide">' +
  '<option value="ai">The AI: they pretend to be human, you hunt them</option>' +
  '<option value="humans">The humans: you pretend to be AI, they hunt you</option></select></label>' +
  `<label class="field"><span>Human players (including you)</span><select name="humanCount">${humanCountOptions()}</select></label>` +
  numberField('aiCount', 'AI players (in disguise)', 'ai-label') +
  '<label class="field"><span>AI model</span><select id="ai-model-all" title="Puts every AI on one model. Open Mix models to pick one per AI."></select></label>' +
  '<details id="ai-model-mix"><summary>Mix models <span id="ai-model-mix-note"></span></summary>' +
  '<p class="muted">Pick the model behind each AI. The picks are shuffled across the AI seats when the game starts, so the order here gives nothing away.</p>' +
  '<div id="ai-model-list"></div></details>' +
  '<details class="advanced-config"><summary>Advanced settings</summary><div class="advanced-grid">' +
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
  checkField('icebreaker', 'Ice breaker question', 'Day 1 opens with one question from the Narrator that everyone answers in turn') +
  checkField(
    'challenges',
    'Challenges',
    'Right after a discussion message, players can raise a hand to answer it out of turn; the player who spoke gives the floor to one of them or keeps it',
  ) +
  numberField('challengeSeconds', 'Challenge seconds') +
  '</div></details></form>' +
  '<div class="row start-row"><button type="button" id="start" class="primary" disabled>Start game</button><p id="lobby-hint"></p></div>' +
  '<details class="rules"><summary>How to play</summary><button type="button" id="lobby-help" class="link">Open the full tutorial</button>' +
  `<ul>${LOBBY_RULES.map((rule) => `<li>${rule}</li>`).join('')}</ul></details>` +
  '</div>';

const HUD_HTML =
  '<div id="topbar"><span class="hud-mark" role="img" aria-label="AI Against Humanity">◆</span>' +
  '<span id="phase" class="pill"></span><span id="timer" aria-label="Time left"></span><span class="spacer"></span>' +
  '<label class="toggle" title="Auto camera"><input type="checkbox" id="autocam" checked> <span>Auto camera</span></label>' +
  '<label class="toggle" title="See the table through your character\'s eyes (V)"><input type="checkbox" id="first-person"> <span>First person</span></label>' +
  '<button type="button" id="copy-game-code" class="small table-code-button" title="Copy the table code to share"><span>Table code</span> <strong id="room" class="code"></strong></button>' +
  '<button type="button" id="game-settings" class="small round" title="Game settings" aria-label="Game settings">⚙</button>' +
  '<button type="button" id="main-menu-game" class="small" title="Return to main menu" aria-label="Return to main menu">Main menu</button>' +
  '<button type="button" id="help" class="small round" title="How to play" aria-label="How to play">?</button></div>' +
  '<div id="turn-banner" hidden><span id="turn-swatch" class="swatch"></span><span id="turn-text" role="status" aria-live="polite"></span>' +
  '<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span><span id="turn-clock"></span><span id="turn-wait" hidden></span></div>' +
  '<section id="role-card" class="panel" aria-label="Your role"></section>' +
  '<div id="narration" class="banner" role="status" aria-live="polite" hidden></div>' +
  '<section id="action" class="panel" aria-label="What you can do now" aria-live="polite"></section>' +
  '<section id="compose" class="panel" aria-label="Message box" hidden>' +
  '<div id="compose-question" class="icebreaker-question" hidden></div>' +
  '<textarea id="draft" rows="2" aria-label="Your message to the table"></textarea>' +
  '<div class="compose-row"><span id="draft-count" class="muted">0</span><span id="compose-status" class="muted" aria-live="polite"></span>' +
  '<label class="toggle auto-send" title="When your turn ends, whatever is in the box goes to the table, even if you never pressed Enter."><input type="checkbox" id="auto-send"> <span>Send what I typed when time runs out</span></label>' +
  '<button type="button" id="send" class="primary" disabled>Send</button></div></section>' +
  '<div id="toasts" aria-live="polite"></div>' +
  '<div id="identity" class="overlay" hidden></div>' +
  '<div id="coach" hidden></div>' +
  '<div id="gameover" class="overlay" hidden></div>';

const APP_HTML =
  `<section id="landing" class="screen" aria-label="Main menu">${LANDING_HTML}</section>` +
  `<dialog id="entry-dialog" class="room-dialog" aria-labelledby="entry-title">${ENTRY_HTML}</dialog>` +
  `<dialog id="settings-dialog" class="room-dialog" aria-labelledby="settings-title">${SETTINGS_HTML}</dialog>` +
  `<section id="lobby" class="screen" aria-label="Lobby" hidden>${LOBBY_HTML}</section>` +
  '<section id="game" class="screen" aria-label="Game" hidden><div id="scene"></div><div id="turn-vignette" aria-hidden="true"></div>' +
  `<div id="hud">${HUD_HTML}</div><div id="crt-overlay" aria-hidden="true"></div></section>` +
  '<div id="tutorial" class="overlay top" hidden></div>' +
  '<div id="mechanics" class="overlay top" hidden></div>';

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
