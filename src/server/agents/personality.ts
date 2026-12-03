// Per-game personalities (build/05 section 7). A fresh profile for every AI in every game, with
// temperaments drawn without replacement so profiles in one game are distinct. Trait lists are
// verbatim from the brief. All randomness comes from the injected rng.

import type { PersonaSource } from '../services.js';
import type { Persona, TypingHabits } from './contract.js';

type Rng = () => number;

export const TEMPERAMENTS: readonly string[] = Object.freeze([
  'outwardly relaxed but attentive to small changes',
  'warm toward people while slow to trust a claim',
  'restless and curious about unresolved details',
  'reserved until something feels personally important',
  'easily amused, with a serious competitive streak',
  'patient with uncertainty and impatient with repetition',
  'socially bold but willing to admit confusion',
  'sensitive to being dismissed, without holding every grudge',
  'even-tempered and quietly invested in being understood',
  'excitable when an idea connects, then reflective',
  'guarded at first and more open after finding common ground',
  'practical and more interested in decisions than appearances',
  'playful around agreement and serious around conflict',
  'self-conscious about making mistakes but still willing to risk one',
  'independent-minded without disagreeing for its own sake',
  'sympathetic to nervous players but alert to convenient excuses',
  'comfortable with awkward pauses and reluctant to fill every silence',
  'energetic in small exchanges and easily tired of long arguments',
  'quick to notice social tension and slow to label its cause',
  'optimistic about cooperation, with occasional flashes of doubt',
]);

export const SOCIAL_APPROACHES: readonly string[] = Object.freeze([
  'mostly go along with whoever talks the most',
  'pick one person early and stay on them',
  'change your mind a lot',
  'wait to see what others say first',
  'trust people who seem friendly',
  'get stuck on one small thing someone said',
  'go with a gut feeling and not explain it',
  'lose track of what people said',
  'ask others what they think',
  'suspect whoever is quiet',
  'suspect whoever talks too much',
  'follow the last person who sounded sure',
]);

export const PRESSURE_RESPONSES: readonly string[] = Object.freeze([
  'deny it and say nothing else',
  'get a bit annoyed',
  'ask why everyone is on you',
  'blame the first name that comes to mind',
  'go quiet',
  'say the same thing again',
  'get confused about what you are accused of',
  'laugh it off',
  'say you have nothing to hide',
  'ask people to look at someone else',
]);

export const HUMORS: readonly string[] = Object.freeze([
  'dry one liners',
  'roasts people for fun',
  'sarcastic about everything',
  'jokes when nervous',
  'teases whoever is talking',
  'dramatic and over the top',
  'deadpan',
  'dumb jokes now and then',
]);

export const CADENCES: readonly string[] = Object.freeze([
  'one or two plain sentences',
  'gets to the point, then gives the reason',
  'a quick reaction, then the actual point',
  'short sentences separated by dots, each one saying something',
  'a bit wordier than most when making a case',
  'blunt and specific',
  'thinks out loud a little before landing on a name',
  'says what they think and why, then stops',
]);

export const WRITING_HABITS: readonly string[] = Object.freeze([
  'plain casual english with almost no slang',
  'the odd lol, never more than one in a message',
  'uses short forms like bc, u, idk and rn now and then',
  'leaves out a small word like the or is now and then',
  'runs thoughts together with and, but or bc instead of starting new sentences',
  'starts with ok or so sometimes',
  'uses names a lot when making a point',
  'ends on a question to someone sometimes',
  'brings up what happened on earlier days',
  'a little sarcastic in how they put things',
]);

/** Typical lines. X and Y stand for anyone's names. */
export const TYPICAL_LINES: readonly string[] = Object.freeze([
  'X voted Y the second Y went after them. thats just payback',
  'X keeps saying watch the quiet ones but X barely said anything day one',
  'why did X jump in to defend Y so fast. nobody even accused Y',
  'X ur whole thing on me is that i was quiet. like half of us were quiet',
  'i was on X but X actually named someone so now idk. maybe Y',
  'X and Y keep agreeing with each other and its kinda weird',
  'X switched their vote at the last second. why',
  'not buying it. X only goes after people who are already going down',
  'ok X has been right twice now so im listening',
  'wait X said Y yesterday and then voted the other way',
  'X still hasnt said why they voted like that',
  'bold of X to come at me after doing nothing all day',
  'idk about Y but X is the one id put on trial',
  'X went real quiet after Y got erased. weird',
  'if X really thinks its Y why not just accuse Y',
  'everyone going after Y feels too easy. who started it. X did',
  'i just have a bad feeling about X. cant explain it',
  'X that answer was so random lol. not saying ur a bot but',
]);

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))] as T;
}

/** A shuffled copy (Fisher-Yates). */
function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng() * (index + 1));
    [copy[index], copy[other]] = [copy[other] as T, copy[index] as T];
  }
  return copy;
}

function score(rng: Rng): number {
  return Math.floor(rng() * 101);
}

function typingHabits(rng: Rng): TypingHabits {
  return {
    shorthand: 0.05 + rng() * 0.35,
    typos: 0.004 + rng() * 0.028,
    dropsWords: rng() * 0.12,
    dropsLastDot: 0.8 + rng() * 0.2,
    stopsEarly: rng() * 0.15,
    silence: 0.03 + rng() * 0.12,
    cutOff: 0.02,
  };
}

function persona(temperament: string, rng: Rng): Persona {
  const vibe =
    `${temperament}; tend to ${pick(SOCIAL_APPROACHES, rng)}; under pressure, ${pick(PRESSURE_RESPONSES, rng)}. ` +
    `For this individual, confidence is ${score(rng)}/100 (cautious to assertive), ` +
    `social warmth is ${score(rng)}/100 (reserved to open), ` +
    `and trust comes ${score(rng)}/100 easily (slowly to readily). ` +
    "These are tendencies, not obligations; the evidence and your team's goal still guide decisions";
  const lines = shuffled(TYPICAL_LINES, rng)
    .slice(0, 4)
    .map((line) => `"${line}"`)
    .join(', ');
  const style =
    `${pick(CADENCES, rng)}; ${pick(WRITING_HABITS, rng)}. Humor: ${pick(HUMORS, rng)}. ` +
    `Talkativeness is ${score(rng)}/100 within the message limit (minimal to conversational), ` +
    `and emotional expressiveness is ${score(rng)}/100 (restrained to open). ` +
    `The kind of thing this player types, with X and Y as anyone's names: ${lines}. ` +
    'Match this voice and this level of substance, in your own words. ' +
    'Express the combination naturally, without mentioning scores, your profile, or adopting a catchphrase';
  return { vibe, style, typing: typingHabits(rng) };
}

/**
 * `count` fresh personas. Temperaments come from a shuffled deck without replacement; a game
 * with more AI than temperaments deals a second deck.
 */
export function generatePersonalities(count: number, rng: Rng): Persona[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`Invalid persona count: ${count}`);
  }
  const result: Persona[] = [];
  let deck: string[] = [];
  for (let index = 0; index < count; index += 1) {
    if (deck.length === 0) {
      deck = shuffled(TEMPERAMENTS, rng);
    }
    result.push(persona(deck.pop() as string, rng));
  }
  return result;
}

/** The production PersonaSource. */
export const personaSource: PersonaSource = {
  create: (count, rng) => generatePersonalities(count, rng),
};
