// Typing habits applied to model text (build/05 section 11). Models write too well, so every AI
// retypes its message the way its persona would. All randomness comes from the injected rng.

import { stripPunctuation } from '../../shared/protocol.js';
import type { TypingHabits } from './contract.js';

type Rng = () => number;

/** At most this many typos in one message. */
export const MAX_TYPOS = 2;

/** Phrase shortcuts, longer phrases first. Each occurrence is replaced with chance `shorthand`. */
const SHORTHAND: readonly (readonly [RegExp, string])[] = [
  [/\bi do not know\b/giu, 'idk'],
  [/\bi dont know\b/giu, 'idk'],
  [/\bto be honest\b/giu, 'tbh'],
  [/\bright now\b/giu, 'rn'],
  [/\bgoing to\b/giu, 'gonna'],
  [/\bwant to\b/giu, 'wanna'],
  [/\bkind of\b/giu, 'kinda'],
  [/\bbecause\b/giu, 'bc'],
  [/\bthough\b/giu, 'tho'],
  [/\bpeople\b/giu, 'ppl'],
  [/\bprobably\b/giu, 'prob'],
  [/\bsuspicious\b/giu, 'sus'],
  [/\bokay\b/giu, 'ok'],
  [/\bi am\b/giu, 'im'],
  [/\bdo not\b/giu, 'dont'],
  [/\bdid not\b/giu, 'didnt'],
  [/\bis not\b/giu, 'isnt'],
  [/\bcannot\b/giu, 'cant'],
  [/\bit is\b/giu, 'its'],
  [/\bthat is\b/giu, 'thats'],
  [/\byou are\b/giu, 'ur'],
  [/\byoure\b/giu, 'ur'],
  [/\byour\b/giu, 'ur'],
  [/\byou\b/giu, 'u'],
];

/** QWERTY neighbours used for a "wrong key" typo. */
const NEIGHBOURS: Readonly<Record<string, string>> = {
  a: 'sq',
  b: 'vn',
  c: 'xv',
  d: 'sf',
  e: 'wr',
  f: 'dg',
  g: 'fh',
  h: 'gj',
  i: 'uo',
  j: 'hk',
  k: 'jl',
  l: 'k',
  m: 'n',
  n: 'bm',
  o: 'ip',
  p: 'o',
  q: 'w',
  r: 'et',
  s: 'ad',
  t: 'ry',
  u: 'yi',
  v: 'cb',
  w: 'qe',
  x: 'zc',
  y: 'tu',
  z: 'x',
};

const SMALL_ARTICLES = new Set(['the', 'a', 'an']);
const QUESTION_WORDS = new Set(['why', 'who', 'what', 'where', 'how']);
const COPULAS = new Set(['is', 'are']);

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))] as T;
}

/** Keeps the first sentence: up to the first single dot that is followed by a space. */
function firstSentence(text: string): string {
  const match = /(?<!\.)\.(?!\.)(?=\s)/u.exec(text);
  return match === null ? text : text.slice(0, match.index + 1);
}

function applyShorthand(text: string, chance: number, rng: Rng): string {
  let out = text;
  for (const [pattern, replacement] of SHORTHAND) {
    out = out.replace(pattern, (found) => (rng() < chance ? replacement : found));
  }
  return out;
}

function dropSmallWords(text: string, chance: number, rng: Rng): string {
  const words = text.split(' ');
  const kept: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] as string;
    const lower = word.toLowerCase();
    const next = words[index + 1];
    if (SMALL_ARTICLES.has(lower) && next !== undefined && next !== '' && rng() < chance) {
      continue;
    }
    const previous = words[index - 1]?.toLowerCase();
    if (COPULAS.has(lower) && previous !== undefined && QUESTION_WORDS.has(previous) && rng() < chance) {
      continue;
    }
    kept.push(word);
  }
  return kept.join(' ');
}

/** One fumble inside `word` (never the first letter). The word has at least 4 letters. */
function fumble(word: string, rng: Rng): string {
  const letters = Array.from(word);
  const position = 1 + Math.min(letters.length - 2, Math.floor(rng() * (letters.length - 1)));
  const kind = Math.floor(rng() * 4);
  const here = letters[position] as string;
  if (kind === 0 && position + 1 < letters.length) {
    letters[position] = letters[position + 1] as string;
    letters[position + 1] = here;
  } else if (kind === 1) {
    letters.splice(position, 1);
  } else if (kind === 3 && NEIGHBOURS[here.toLowerCase()] !== undefined) {
    letters[position] = pick(Array.from(NEIGHBOURS[here.toLowerCase()] as string), rng);
  } else {
    letters.splice(position, 0, here);
  }
  return letters.join('');
}

function addTypos(text: string, chance: number, names: ReadonlySet<string>, rng: Rng): string {
  let made = 0;
  return text
    .split(' ')
    .map((token) => {
      if (made >= MAX_TYPOS) {
        return token;
      }
      const dots = /\.*$/u.exec(token)?.[0] ?? '';
      const word = token.slice(0, token.length - dots.length);
      if (!/^\p{L}{4,}$/u.test(word) || names.has(word.toLowerCase()) || !(rng() < chance)) {
        return token;
      }
      made += 1;
      return fumble(word, rng) + dots;
    })
    .join(' ');
}

/**
 * Retypes `text` as this AI's person would, in the order of build/05 section 11: punctuation,
 * stopping early, shorthand, dropped words, typos (never in `names`), case, the final dot, and
 * last of all a cut-off mid-message. Returns '' when nothing is left.
 */
export function typeOut(text: string, habits: TypingHabits, names: readonly string[], rng: Rng): string {
  let out = stripPunctuation(text).replace(/\s+/gu, ' ').trim();
  if (out === '') {
    return '';
  }
  if (rng() < habits.stopsEarly) {
    out = firstSentence(out);
  }
  out = applyShorthand(out, habits.shorthand, rng);
  out = dropSmallWords(out, habits.dropsWords, rng);
  out = addTypos(out, habits.typos, new Set(names.map((name) => name.toLowerCase())), rng);
  if (rng() < habits.lowercase) {
    out = out.toLowerCase();
  } else if (rng() < habits.capitalizes) {
    out = out.charAt(0).toUpperCase() + out.slice(1);
  }
  if (/[^.]\.$/u.test(out) && rng() < habits.dropsLastDot) {
    out = out.slice(0, -1);
  }
  const words = out.split(' ');
  if (rng() < habits.cutOff && words.length >= 6) {
    const keep = Math.max(1, Math.floor(out.length * (0.45 + rng() * 0.4)));
    out = out.slice(0, keep).trimEnd();
  }
  return out.trim();
}

/**
 * Fits `text` into at most `max` code points without cutting a word when it can avoid it: ends at
 * the last complete sentence inside the limit when that keeps at least half of `max`, else at the
 * last space inside the limit, else a plain cut. Text that already fits is returned unchanged, and
 * non-empty input never comes back as ''.
 */
export function fitLength(text: string, max: number): string {
  const points = Array.from(text);
  if (points.length <= max) {
    return text;
  }
  const limit = Math.max(1, Math.floor(max));
  const head = points.slice(0, limit + 1).join('');
  const inside = points.slice(0, limit).join('');
  let sentenceEnd = -1;
  for (const match of head.matchAll(/\.(?= )/gu)) {
    const end = Array.from(head.slice(0, match.index + 1)).length;
    if (end <= limit) {
      sentenceEnd = end;
    }
  }
  let out = '';
  if (sentenceEnd >= limit / 2) {
    out = points.slice(0, sentenceEnd).join('').trim();
  }
  if (out === '') {
    const space = head.lastIndexOf(' ');
    if (space > 0) {
      out = head.slice(0, space).trim();
    }
  }
  if (out === '') {
    out = inside.trim();
  }
  return out === '' ? (points.find((point) => point.trim() !== '') ?? points[0] ?? '') : out;
}
