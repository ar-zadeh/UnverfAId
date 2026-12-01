// Lesson cards for the guided practice tutorial (build/12 sections 4 and 20). The copy is trusted HTML
// and must match the recorded voice clips word for word: `spokenText(lessonHtml(step, theme))` is
// compared with `manifest.clips[clipKey(step, theme)].text`, and a card whose words drift stays silent.
// A card that names interface colours has one text per interface look (`byTheme`), each with its own
// clip (`speaker@crimson`). No DOM.

import { UI_THEME_IDS, type UiTheme } from './preferences.js';
import type { TutorialStep } from './tutorialGame.js';

export interface Lesson {
  chapter: string;
  title: string;
  html: string;
  /** What the spotlight frames. With a list, the first one on screen wins. */
  target?: string | string[];
  seat?: number;
  task?: string;
  cta?: string;
  /** The control to beckon toward until the task is done. The first one on screen wins. */
  hotspot?: string[];
  /** Words in the card where the voice mentions that control. The beacon waits for them, so it appears as they are said. */
  cue?: string;
  /** Words in the card where the voice starts talking about the message over the `seat` character. Their speech bubble glows from then on. */
  glow?: string;
  /** What to ask instead once the control the task names is gone (the dealt card can be put away with Got it). */
  altTask?: { gone: string; task: string };
  /**
   * The card's text in each interface look, for a card that names colours the look changes. `html` is then the
   * Lamplight text. Each look has its own recorded clip, `<step>@<look>`.
   */
  byTheme?: Readonly<Record<UiTheme, string>>;
}

/**
 * The speaker card names what marks the current speaker. The name tag over their head takes the look's accent
 * (`.tag.typing`: gold in Lamplight, red in Crimson, green in Phosphor); the ring on the floor is the 3D room's,
 * gold in every look (`RING_COLORS.speaker`).
 */
const speakerHtml = (tag: string): string =>
  `<p>The banner names whose turn it is. Right now it is <b>Ash</b>: ${tag} name tag, gold ring, typing dots.</p><p>When the turn ends, the message appears in a speech bubble. Only the latest one is shown, so <b>remember who said what</b>.</p><p>Continue to see Ash’s answer.</p>`;
const SPEAKER_BY_THEME: Readonly<Record<UiTheme, string>> = Object.freeze({
  lamplight: speakerHtml('gold'),
  crimson: speakerHtml('red'),
  phosphor: speakerHtml('green'),
});

/** A thumb under the message on display: only the shown bubble's strip has them, and never the typing bubble. */
const BUBBLE_THUMB = (kind: 'thumbs_up' | 'thumbs_down'): string =>
  `.bubble:not([hidden]):not(.typing) .bubble-actions:not([hidden]) button[data-react="${kind}"]:not([hidden])`;

export const LESSONS: Record<TutorialStep, Lesson> = {
  briefing: {
    chapter: '01 / The room', title: 'Before we begin',
    html: '<p><b>Welcome to practice.</b> This is a scripted game, and it pauses at almost every step so you can watch and learn.</p><p>A real game never pauses, so stay sharp and listen carefully. The fate of humanity is in your hands!</p>',
    cta: 'Let’s begin',
  },
  environment: {
    // The dealt card first, as in a real game. Dismissed with Got it instead, the beacon moves to the chip's Find me.
    chapter: '01 / The room', title: 'First, find yourself', target: ['#identity:not([hidden]) .role-art', '#role-card'],
    hotspot: ['#identity-find', '#role-card .find-me', '#role-card .role-chip'], cue: 'Show me at the table',
    html: '<p>Every game deals you a <b>role card</b>. You are <b>Cedar</b>, a Hunter. Everyone plays under a codename handed out at random each game.</p><p>Click <b>Show me at the table</b> to see your character. Look for the <b>YOU</b> tag, golden arrow and glowing ring. Only you can see them.</p><p>Your role card then moves to the <b>top left</b>. Hover it any time to read it again.</p>',
    task: 'Click Show me at the table.', cta: 'I found my character',
    altTask: { gone: '#identity-find', task: 'Hover your role card in the top left, then click Find me.' },
  },
  icebreaker: {
    // The card in the middle while this lesson is open; it moves to the action panel when the player goes on.
    chapter: '02 / The ice breaker', title: 'Day 1 opens with an ice breaker', target: ['.icebreaker-stage', '#action .icebreaker-question'],
    html: '<p>The game starts with an <b>ice breaker</b>: one question that everyone answers in turn.</p><p>It tests whoever is in disguise. AI posing as humans have to <b>invent a human answer</b>, and humans posing as AI have to sound like a machine. Today the AI are in disguise, so listen for answers that sound too neat or vague.</p>',
    cta: 'Who answers first?',
  },
  speaker: {
    // Continue reveals Ash's answer and opens the next card; no turn plays under this one (build/12 section 20).
    chapter: '02 / The ice breaker', title: 'Who is talking?', target: '#turn-banner',
    html: SPEAKER_BY_THEME.lamplight, byTheme: SPEAKER_BY_THEME,
    cta: 'See Ash’s answer',
  },
  // The thumbs sit under the message on display ("React at the table"), never on your own; the panel buttons are the
  // fallback for a table that cannot show controls on the characters. Either thumb completes the task.
  reactions: {
    chapter: '03 / React and speak', title: 'React to Ash’s answer', seat: 0, glow: 'Their message',
    hotspot: [BUBBLE_THUMB('thumbs_up'), '#action [data-g="thumbs_up"]'], cue: 'A thumbs up',
    html: '<p><b>Ash has finished.</b> Their message is above their character.</p><p>A <b>thumbs up</b> backs a message and a <b>thumbs down</b> shows doubt. Your latest reaction replaces the previous one, and neither eliminates anyone.</p>',
    task: 'React to Ash’s answer with a thumbs up or down.', cta: 'Continue to my turn',
  },
  compose: {
    chapter: '03 / React and speak', title: 'Your turn to answer', target: '#compose', hotspot: ['#send:not(:disabled)'], cue: 'click Send',
    html: '<p>It is <b>your turn</b>. Type below, then click <b>Send</b> or press <b>Enter</b>.</p><p>You can draft any time, but you can only send on your turn. Until your turn ends, you can still edit your message and press <b>Update</b>.</p><p>Periods are the only punctuation you can use.</p>',
    task: 'Type your answer and send it.', cta: 'Resume · reveal my message',
  },
  message_result: {
    chapter: '03 / React and speak', title: 'That is what the table sees', seat: 2, glow: 'Your message',
    html: '<p>Your message is now in Cedar’s speech bubble. If you stay silent, the table sees <b>“says nothing”</b>.</p><p>Next, everyone chooses whom to accuse.</p>',
    cta: 'Continue to accusations',
  },
  accuse: {
    chapter: '04 / The trial', title: 'Choose who should stand trial', target: '#action', hotspot: ['#action button[data-select-seat="1"]'], cue: 'Click every player',
    html: '<p>Now everyone picks who should stand trial. <b>Click every player you suspect</b>, at the table or with the <b>Accuse</b> buttons. Click again to undo.</p><p>Choices stay private until the ballot ends. A player goes to trial when a <b>majority</b> of the others accuse them. Here that is 3 of the other 5.</p>',
    task: 'Accuse Birch. Try selecting and clearing other players too.', cta: 'Resume · reveal accusations',
  },
  accusation_result: {
    chapter: '04 / The trial', title: 'Read the trial result', target: '#action .phase-evidence',
    html: '<p><b>Public accusations</b> shows who accused whom; lines at the table show it too.</p><p><b>Birch and you, Cedar, each got 3 of 5</b>, so both stand trial. Nobody is out yet.</p><p>If nobody gets enough accusations, there is no trial and the next blackout begins.</p>',
    cta: 'Continue to final defences',
  },
  defence_intro: {
    chapter: '04 / The trial', title: 'A final chance to defend yourself', target: '#action',
    html: '<p>The accused have <b>white rings</b>. Each gets one final defence before the table decides whom to eliminate.</p>',
    cta: 'Read Birch’s defence',
  },
  defence_read: {
    chapter: '04 / The trial', title: 'Read Birch’s defence', seat: 1, glow: 'Birch’s defence',
    html: '<p>Birch’s defence is above their character. It was their last chance to speak before the vote.</p><p>You are on trial too. Next, convince the table to keep you.</p>',
    cta: 'Start my defence',
  },
  defence: {
    chapter: '04 / The trial', title: 'Make your final defence', target: '#compose', hotspot: ['#send:not(:disabled)'], cue: 'send it',
    html: '<p>It is <b>Cedar’s final defence</b>. Type your case below and send it. You can still edit before resuming.</p><p>Explain why you suspected Birch or point to something you noticed. Focus on what players said and did.</p>',
    task: 'Send your defence.', cta: 'Continue to final voting',
  },
  vote: {
    chapter: '05 / The verdict', title: 'One final vote per player', target: '#action .vote-answer',
    html: '<p>The Narrator calls the accused <b>one at a time</b>. Choose <b>Yes, raise my hand</b> to vote Birch out, or <b>No</b>.</p><p>In this trial, everyone has <b>one vote</b> to cast, however many players are accused. You can change it until the hands are revealed.</p>',
    task: 'Choose Yes or No for Birch.', cta: 'Resume · reveal hands',
  },
  hands: {
    chapter: '05 / The verdict', title: 'The hands go up together', target: '#action',
    html: '<p>Look at the raised hands and the tally in the action panel. It names everyone who voted for Birch.</p><p>If you voted Yes, your hand is included. If you chose No, it stays down. Cedar is next.</p>',
    cta: 'Continue to the next candidate',
  },
  vote_self: {
    chapter: '05 / The verdict', title: 'The table votes on you', target: '#action',
    html: '<p>Cedar is being called. You cannot vote for yourself, so there is no voting button for you.</p><p>The others decide. A vote for Birch cannot also be used against Cedar.</p>',
    cta: 'Resume · show the verdict',
  },
  verdict: {
    chapter: '05 / The verdict', title: 'Find the final result', target: '#action .phase-evidence:last-child',
    html: '<p><b>Public final votes</b> shows the verdict and how everyone voted.</p><p>The candidate with the <b>most votes</b> is eliminated; a tie means nobody leaves. Roles stay hidden until game over.</p><p>Then the next blackout begins, and another day after it.</p>',
    cta: 'What happens next?',
  },
  outcomes: {
    chapter: '05 / The verdict', title: 'How a game ends',
    html: '<ul><li><b>Hunters win</b> when every Infiltrator is eliminated.</li><li><b>Infiltrators win</b> when they equal or outnumber the Hunters.</li></ul><p>If you are eliminated, you can keep watching. Game over reveals everyone’s role.</p><p>That is the day. Next, try a blackout role, or jump into a real game.</p>',
    cta: 'Choose a blackout lesson',
  },
  lessons: {
    chapter: 'Basics complete', title: 'What would you like to practise?',
    html: '<p>Choose a role to try its blackout actions. You can do both lessons in either order.</p>',
  },
  guardian: {
    chapter: 'Optional / Guardian', title: 'Protect a player in the dark', target: '#action', hotspot: ['#action button[data-order]', '#action button[data-aim="3"]'], cue: 'Select a character',
    html: '<p>Now you are the <b>Guardian</b>, on the Hunters’ team. Each blackout you protect one player, yourself included.</p><p>Select a character or name, then press <b>Shield</b>. Orange means lined up; green means protected.</p><p>The Infiltrators are after <b>Dune</b>. Protect Dune to see a save.</p>',
    task: 'Select Dune, then press Shield Dune.', cta: 'Resume · finish the blackout',
  },
  guardian_run: {
    chapter: 'Optional / Guardian', title: 'Your shield is in place', target: '#action .selected',
    html: '<p>The Infiltrators are choosing. Your confirmed shield stays on Dune.</p><p>This practice blackout lasts <b>15 seconds</b>, then pauses when the lights come on.</p>',
  },
  guardian_result: {
    chapter: 'Optional / Guardian', title: 'Dune was protected', target: '#narration',
    html: '<p><b>Nobody was erased.</b> The Infiltrators picked Dune, and your shield stopped them.</p><p>A shield lasts one blackout and does not stop a vote. Choose again each blackout, and read the Narrator’s announcement when the lights return.</p>',
    cta: 'Back to blackout lessons',
  },
  infiltrator: {
    chapter: 'Optional / Infiltrator Mastermind', title: 'Choose a blackout target', target: '#action', hotspot: ['#action button[data-order]', '#action .blackout-targets'], cue: 'Select a Hunter',
    html: '<p>Here the <b>humans are in disguise</b>, and you are the Infiltrators’ <b>Mastermind</b>. Ember, marked pink, is your partner.</p><p>Partners can only <b>Suggest</b> a target; there is no talking in the dark. Only your <b>Erase</b> counts.</p><p>Select a Hunter, then press <b>Erase</b>. Orange means lined up; red means confirmed.</p>',
    task: 'Select a Hunter, then press Erase.', cta: 'Resume · finish the blackout',
  },
  infiltrator_run: {
    chapter: 'Optional / Infiltrator Mastermind', title: 'The Mastermind has chosen', target: '#action .selected',
    html: '<p>Your confirmed target is red. The last confirmed Mastermind selection is the one that counts.</p><p>This blackout lasts <b>15 seconds</b>. In a real game, the Guardian can prevent the erase by shielding that player.</p>',
  },
  infiltrator_result: {
    chapter: 'Optional / Infiltrator Mastermind', title: 'The lights reveal the outcome', target: '#narration',
    html: '<p>The selected Hunter has been erased. Their role stays hidden. Your partner’s pink marker is gone: remember who they are.</p><p>By day, keep your disguise and use discussion and voting to protect your team. Infiltrators win when they equal or outnumber the Hunters.</p>',
    cta: 'Back to blackout lessons',
  },
};

/** One line of speech for a card: paragraph and list ends become spaces, tags go, spaces collapse. */
export function spokenText(html: string): string {
  return html
    .replace(/<\/(?:p|li)>/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The card's text in the given interface look. */
export function lessonHtml(step: TutorialStep, theme: UiTheme): string {
  const lesson = LESSONS[step];
  return lesson.byTheme?.[theme] ?? lesson.html;
}

/** The recorded clip for the card in the given look: the step, or `<step>@<look>` for a card with a text per look. */
export function clipKey(step: TutorialStep, theme: UiTheme): string {
  return LESSONS[step].byTheme === undefined ? step : `${step}@${theme}`;
}

/** Every recorded line: one per step, and one per look for a card with a text per look. */
export function voiceLines(): Record<string, string> {
  const lines: Record<string, string> = {};
  for (const step of Object.keys(LESSONS) as TutorialStep[]) {
    const looks: readonly UiTheme[] = LESSONS[step].byTheme === undefined ? ['lamplight'] : UI_THEME_IDS;
    for (const theme of looks) lines[clipKey(step, theme)] = spokenText(lessonHtml(step, theme));
  }
  return lines;
}

/** Lower case, letters and digits only, so a cue matches whatever punctuation the card puts around it. */
const word = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Where `phrase` starts in `text`, counted in space-separated words, or -1. */
export function cueWord(text: string, phrase: string): number {
  const words = text.split(' ').map(word);
  const wanted = phrase.split(' ').map(word);
  if (wanted.length === 0) return -1;
  for (let i = 0; i + wanted.length <= words.length; i += 1) {
    if (wanted.every((w, j) => words[i + j] === w)) return i;
  }
  return -1;
}
