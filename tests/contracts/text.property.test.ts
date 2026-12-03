import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cleanMessage, stripPunctuation } from '../../src/shared/protocol.js';

// Generators and oracles here are independent of the module under test. The oracles follow
// build/03-game-rules.md section 7.3 and CON-TEXT-01 to CON-TEXT-03. Messages are also lowercased (build/19).

const RUNS = { numRuns: 300 };
const THUMBS_UP_FOR_PROPERTY = '\u{1F44D}';

// Tokens that exercise the punctuation rules, controls, whitespace, surrogates, and grapheme clusters.
const TOKENS: readonly string[] = [
  '.', '\u2026', "'", '\u2018', '\u2019', '\u02BC', '\u0060', '\u00B4', '^',
  '!', '?', ',', ':', ';', '"', '(', ')', '-', '\u2014', '_', '/', '\\', '#', '%', '&', '*', '@', '[', ']', '{', '}',
  '+', '<', '=', '>', '|', '~', '$', '\u20AC', '\u00A3', '\u00A5', '\u00D7',
  ' ', '\t', '\n', '\r', '\u000B', '\u000C', '\u0000', '\u0001', '\u0008', '\u001F', '\u007F',
  '\u00A0', '\u2003', '\u2028', '\u3000',
  '\u00E9', '\u00C5', '7', '0', 'a', 'Z',
  '\u{1F44D}', '\u{1F3FD}', '\u{1F3FF}', '\u{1F468}', '\u200D', '\u{1F469}', '\u{1F467}', '\uFE0F',
  '\u{1F1EB}', '\u{1F1F7}', '\u{1F1EF}\u{1F1F5}',
  '\uD800', '\uDBFF', '\uDC00', '\uDFFF',
];

const tokenArb = fc.constantFrom(...TOKENS);
const letterArb = fc.constantFrom(...'abcXYZ0123 .,\'!'.split(''));
const scalarArb = fc.integer({ min: 0, max: 0x10ffff }).map((cp) => String.fromCodePoint(cp));
const unitArb = fc.integer({ min: 0, max: 0xffff }).map((unit) => String.fromCharCode(unit));
const loneSurrogateArb = fc
  .integer({ min: 0xd800, max: 0xdfff })
  .map((unit) => String.fromCharCode(unit));

const textArb = fc
  .array(
    fc.oneof(
      { weight: 6, arbitrary: tokenArb },
      { weight: 2, arbitrary: letterArb },
      { weight: 1, arbitrary: scalarArb },
      { weight: 1, arbitrary: unitArb },
      { weight: 1, arbitrary: loneSurrogateArb },
    ),
    { maxLength: 60 },
  )
  .map((parts) => parts.join(''));

const maxArb = fc.integer({ min: 0, max: 600 });

const APOSTROPHE_LOOK_ALIKES = new Set(["'", '\u2018', '\u2019', '\u02BC', '\u0060', '\u00B4']);

function isPunctuationOrSymbol(ch: string): boolean {
  return /^\p{P}$/u.test(ch) || /^\p{Sm}$/u.test(ch) || /^\p{Sc}$/u.test(ch) || ch === '^';
}

/** Oracle for stripPunctuation, one code point at a time. A lone surrogate is one item and passes through. */
function oracleStrip(input: string): string {
  let mapped = '';
  for (const ch of Array.from(input)) {
    if (ch === '\u2026') {
      mapped += '...';
    } else if (APOSTROPHE_LOOK_ALIKES.has(ch)) {
      // deleted
    } else if (ch !== '.' && isPunctuationOrSymbol(ch)) {
      mapped += ' ';
    } else {
      mapped += ch;
    }
  }
  // Collapse each run of U+0020 with a loop.
  let collapsed = '';
  for (const ch of Array.from(mapped)) {
    if (ch === ' ' && collapsed.endsWith(' ')) continue;
    collapsed += ch;
  }
  return collapsed;
}

function isControl(code: number): boolean {
  return (code >= 0x00 && code <= 0x08) || (code >= 0x0b && code <= 0x1f) || code === 0x7f;
}

function isLoneSurrogateItem(item: string): boolean {
  if (item.length !== 1) return false;
  const code = item.charCodeAt(0);
  return code >= 0xd800 && code <= 0xdfff;
}

/** Normalized input for Property 7: controls and lone surrogates removed, punctuation applied, lowercased, whitespace collapsed. */
function normalizedInput(input: string): string {
  const kept = Array.from(input).filter((item) => {
    if (isLoneSurrogateItem(item)) return false;
    return !(item.length === 1 && isControl(item.charCodeAt(0)));
  });
  return oracleStrip(kept.join('')).toLowerCase().replace(/\s+/gu, ' ').trim();
}

function isSubsequence(small: readonly string[], big: readonly string[]): boolean {
  let matched = 0;
  for (const item of big) {
    if (matched < small.length && item === small[matched]) matched += 1;
  }
  return matched === small.length;
}

describe('CON-TEXT-01 and CON-TEXT-02: stripPunctuation matches an independent oracle', () => {
  // Feature: 01-contracts, Property 6: Punctuation normalization matches an independent per-code-point oracle
  it('Property 6: stripPunctuation(s) equals the per-code-point oracle for any string', () => {
    fc.assert(
      fc.property(textArb, (input) => {
        expect(stripPunctuation(input)).toBe(oracleStrip(input));
      }),
      RUNS,
    );
  });

  it('Property 6 contrast: the oracle output differs when a symbol is kept instead of spaced', () => {
    fc.assert(
      fc.property(fc.constantFrom('!', '+', '$', '^'), (symbol) => {
        const replaced = stripPunctuation(`a${symbol}b`);
        expect(replaced).toBe('a b');
        expect(replaced).not.toBe(`a${symbol}b`);
      }),
      RUNS,
    );
  });
});

describe('CON-TEXT-03 to CON-TEXT-06: cleanMessage invariants', () => {
  // Feature: 01-contracts, Property 7: cleanMessage invariants, idempotence, and code-point cut
  it('Property 7: output is bounded, clean, normalized, a subsequence of the input, and idempotent', () => {
    fc.assert(
      fc.property(textArb, maxArb, (input, max) => {
        const out = cleanMessage(input, max);
        const outPoints = Array.from(out);

        // At most max code points.
        expect(outPoints.length).toBeLessThanOrEqual(max);

        // No control character from the delete set.
        expect(/[\u0000-\u0008\u000B-\u001F\u007F]/.test(out)).toBe(false);

        // No lone surrogate.
        expect(outPoints.some((item) => isLoneSurrogateItem(item))).toBe(false);

        // No leading or trailing whitespace, including after a cut that lands on a space.
        expect(/^\s|\s$/u.test(out)).toBe(false);

        // Lowercase throughout: lowering it again changes nothing.
        expect(out.toLowerCase()).toBe(out);

        // No run of two whitespace characters.
        expect(/\s\s/u.test(out)).toBe(false);

        // Nothing the punctuation rule removes or replaces remains, except the full stop.
        expect(/['\u2018\u2019\u02BC\u0060\u00B4\u005E\u2026]/.test(out)).toBe(false);
        for (const item of outPoints) {
          expect(item === '.' || !isPunctuationOrSymbol(item)).toBe(true);
        }

        // Every code point of the output appears in order in the normalized input.
        expect(isSubsequence(outPoints, Array.from(normalizedInput(input)))).toBe(true);

        // Idempotence (CON-TEXT-04).
        expect(cleanMessage(out, max)).toBe(out);
      }),
      RUNS,
    );
  });

  it('Property 7 contrast: a cut that keeps a code point is a different result from a cut at zero', () => {
    fc.assert(
      fc.property(fc.constantFrom('a', THUMBS_UP_FOR_PROPERTY, 'z'), (letter) => {
        expect(cleanMessage(letter, 0)).toBe('');
        expect(cleanMessage(letter, 1)).toBe(letter);
      }),
      RUNS,
    );
  });
});
