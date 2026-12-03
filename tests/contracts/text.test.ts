import { describe, expect, it } from 'vitest';
import { cleanMessage, normaliseTyping, stripPunctuation } from '../../src/shared/protocol.js';

// Literal examples. Expected values come from build/03-game-rules.md section 7.3,
// build/10-test-suite.md "Protocol, text, and secrecy", and the requirements. Unicode is
// written as escapes so the file cannot be corrupted by the terminal encoding.
const THUMBS_UP = '\u{1F44D}';
const SKIN_TONE_MEDIUM_DARK = '\u{1F3FD}';

describe('CON-TEXT-01: stripPunctuation turns the ellipsis into dots', () => {
  it('replaces U+2026 with three full stops', () => {
    expect(stripPunctuation('wait\u2026')).toBe('wait...');
  });

  it('contrast: an exclamation mark is not a dot, so it becomes a space', () => {
    expect(stripPunctuation('wait!')).toBe('wait ');
  });
});

describe('CON-TEXT-01: stripPunctuation deletes apostrophes and their look-alikes', () => {
  it("turns don't into dont", () => {
    expect(stripPunctuation("don't")).toBe('dont');
  });

  it('deletes every look-alike: U+0027, U+2018, U+2019, U+02BC, U+0060, U+00B4', () => {
    for (const mark of ["'", '\u2018', '\u2019', '\u02BC', '\u0060', '\u00B4']) {
      expect(stripPunctuation(`don${mark}t`)).toBe('dont');
    }
  });

  it('contrast: a double quotation mark is not an apostrophe, so it becomes a space', () => {
    expect(stripPunctuation('don"t')).toBe('don t');
  });
});

describe('CON-TEXT-01: stripPunctuation turns other punctuation, symbols and the caret into spaces', () => {
  it('turns commas, exclamation marks and question marks into spaces', () => {
    expect(stripPunctuation('a,b!c?')).toBe('a b c ');
  });

  it('turns maths symbols, currency signs and the caret into spaces, and collapses the runs', () => {
    expect(stripPunctuation('5+3<8=$1\u20AC2^4')).toBe('5 3 8 1 2 4');
  });

  it('collapses runs of U+0020 spaces to one space', () => {
    expect(stripPunctuation('a  ,  b')).toBe('a b');
  });

  it('contrast: a letter and a digit are not symbols and are unchanged', () => {
    expect(stripPunctuation('a1b2')).toBe('a1b2');
  });
});

describe('CON-TEXT-02: stripPunctuation keeps dots, digits, accents, emoji, and line breaks', () => {
  it('keeps full stops, including runs of them', () => {
    expect(stripPunctuation('a.b...c')).toBe('a.b...c');
  });

  it('keeps digits and accented letters', () => {
    expect(stripPunctuation('caf\u00E9 2024')).toBe('caf\u00E9 2024');
  });

  it('contrast: the same accented word with an exclamation mark loses only the mark', () => {
    expect(stripPunctuation('caf\u00E9!')).toBe('caf\u00E9 ');
  });

  it('keeps emoji and removes the exclamation mark next to it', () => {
    expect(stripPunctuation(`nice!${THUMBS_UP}`)).toBe(`nice ${THUMBS_UP}`);
  });

  it('keeps line breaks and tabs', () => {
    expect(stripPunctuation('line one\nline two')).toBe('line one\nline two');
    expect(stripPunctuation('a\tb')).toBe('a\tb');
  });

  it('contrast: a comma before a line break becomes a space and the line break is kept', () => {
    expect(stripPunctuation('a,\nb')).toBe('a \nb');
  });

  it('does not trim leading or trailing spaces, but collapses each run to one', () => {
    expect(stripPunctuation(' hi ')).toBe(' hi ');
    expect(stripPunctuation('  hi  ')).toBe(' hi ');
  });

  it('passes a lone surrogate through unchanged', () => {
    expect(stripPunctuation('a\uD800b')).toBe('a\uD800b');
  });

  it('contrast: a currency sign before a digit is replaced, so the leading space is kept', () => {
    expect(stripPunctuation('\u20AC5.00')).toBe(' 5.00');
  });
});

describe('CON-TEXT-03: cleanMessage cuts to max code points and trims', () => {
  it("cleanMessage('hello world', 6) is 'hello'", () => {
    expect(cleanMessage('hello world', 6)).toBe('hello');
  });

  it("contrast: with max 11 the whole text is kept", () => {
    expect(cleanMessage('hello world', 11)).toBe('hello world');
  });

  it('a cut that lands on a space leaves no trailing space', () => {
    expect(cleanMessage('a b', 2)).toBe('a');
    expect(cleanMessage('a b', 3)).toBe('a b');
  });

  it('deletes a lone surrogate between letters', () => {
    expect(cleanMessage('a\uD800b', 10)).toBe('ab');
  });

  it('contrast: stripPunctuation keeps the same lone surrogate', () => {
    expect(stripPunctuation('a\uD800b')).not.toBe('ab');
    expect(stripPunctuation('a\uD800b')).toBe('a\uD800b');
  });

  it('deletes control characters, including form feed, carriage return and DEL', () => {
    expect(cleanMessage('a\u0001b\u007Fc', 10)).toBe('abc');
    expect(cleanMessage('a\u000Cb\rc', 10)).toBe('abc');
  });

  it('contrast: a tab and a line break are whitespace and become one space', () => {
    expect(cleanMessage('a\tb', 10)).toBe('a b');
    expect(cleanMessage('a\nb', 10)).toBe('a b');
  });

  it('collapses Unicode spaces such as NBSP and EM SPACE to one ordinary space', () => {
    expect(cleanMessage('a \u00A0 \u2003 b', 10)).toBe('a b');
  });

  it('applies the punctuation rules before cutting', () => {
    expect(cleanMessage("don't stop\u2026", 40)).toBe('dont stop...');
  });

  it('matches the build/03 section 7.3 examples', () => {
    expect(cleanMessage("Don't... go!", 40)).toBe('dont... go');
    expect(cleanMessage(`Nice ${THUMBS_UP}!`, 40)).toBe(`nice ${THUMBS_UP}`);
    expect(cleanMessage('Room 42, table 7.', 40)).toBe('room 42 table 7.');
    expect(cleanMessage('one\n\ntwo', 40)).toBe('one two');
    expect(cleanMessage('caf\u00E9', 40)).toBe('caf\u00E9');
  });

  it('contrast: surrounding spaces are trimmed here but kept by stripPunctuation', () => {
    expect(cleanMessage('  hi  ', 40)).toBe('hi');
    expect(stripPunctuation('  hi  ')).toBe(' hi ');
  });
});

describe('CON-TEXT-04: cleanMessage is idempotent with literal values', () => {
  it('a second pass changes nothing after a cut that ends on a space', () => {
    const once = cleanMessage('ab  cd', 3);
    expect(once).toBe('ab');
    expect(cleanMessage(once, 3)).toBe('ab');
  });

  it('a second pass changes nothing after punctuation and a cut', () => {
    const once = cleanMessage("it's   fine\u2026 ", 5);
    expect(once).toBe('its f');
    expect(cleanMessage(once, 5)).toBe('its f');
  });

  it('contrast: a different max gives a different result, and each result is stable', () => {
    expect(cleanMessage('ab  cd', 5)).toBe('ab cd');
    expect(cleanMessage('ab cd', 5)).toBe('ab cd');
  });
});

describe('CON-TEXT-05: cleanMessage refuses a max that is not a non-negative integer', () => {
  it('throws RangeError for -1, 1.5, NaN, and Infinity', () => {
    expect(() => cleanMessage('hello', -1)).toThrow(RangeError);
    expect(() => cleanMessage('hello', 1.5)).toThrow(RangeError);
    expect(() => cleanMessage('hello', Number.NaN)).toThrow(RangeError);
    expect(() => cleanMessage('hello', Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('throws RangeError for a string max', () => {
    expect(() => cleanMessage('hello', '3' as unknown as number)).toThrow(RangeError);
  });

  it("contrast: max 0 is allowed and returns ''", () => {
    expect(cleanMessage('hello', 0)).toBe('');
  });

  it('contrast: max 1 is allowed and returns the first code point', () => {
    expect(cleanMessage('hello', 1)).toBe('h');
  });
});

describe('CON-TEXT-06: the cut counts code points and never splits a surrogate pair', () => {
  it('cutting a skin-toned thumbs up at one code point keeps only the thumbs up', () => {
    expect(cleanMessage(`${THUMBS_UP}${SKIN_TONE_MEDIUM_DARK}`, 1)).toBe(THUMBS_UP);
  });

  it('contrast: a cut at two code points keeps both', () => {
    expect(cleanMessage(`${THUMBS_UP}${SKIN_TONE_MEDIUM_DARK}`, 2)).toBe(
      `${THUMBS_UP}${SKIN_TONE_MEDIUM_DARK}`,
    );
  });

  it('counts an emoji as one code point when cutting plain text after it', () => {
    expect(cleanMessage(`${THUMBS_UP}ab`, 2)).toBe(`${THUMBS_UP}a`);
  });
});

describe('CON-TEXT-03 and CON-TEXT-04: lone surrogates are deleted before control characters', () => {
  it('a control character between two surrogate halves does not join them into a pair', () => {
    expect(cleanMessage('\uD800\u0001\uDC00', 10)).toBe('');
  });

  it('contrast: a valid pair with no control between its halves is kept', () => {
    expect(cleanMessage('\uD83D\uDC4D', 10)).toBe('\uD83D\uDC4D');
  });

  it('a reversed pair is two lone surrogates, and both are deleted', () => {
    expect(cleanMessage('a\uDC00\uD800b', 10)).toBe('ab');
  });

  it('contrast: a valid emoji between letters is kept with no spaces added', () => {
    expect(cleanMessage('a\uD83D\uDC4Db', 10)).toBe('a\uD83D\uDC4Db');
  });
});

describe('CON-TEXT-03 and CON-TEXT-04: a deleted control character leaves no space', () => {
  it('a control character between letters is deleted without leaving a space', () => {
    expect(cleanMessage('a\u0001b', 10)).toBe('ab');
  });

  it('contrast: a tab between letters becomes one space', () => {
    expect(cleanMessage('a\tb', 10)).toBe('a b');
  });
});

describe('build/19: every message is shown in lowercase', () => {
  it("cleanMessage('Hello THERE, Ash!', 240) is 'hello there ash'", () => {
    expect(cleanMessage('Hello THERE, Ash!', 240)).toBe('hello there ash');
  });

  it('normaliseTyping strips punctuation and lowers capitals, keeping dots and digits', () => {
    expect(normaliseTyping('Room 42, Table 7. OK?')).toBe('room 42 table 7. ok ');
    expect(normaliseTyping('WAIT... 3 votes.')).toBe('wait... 3 votes.');
    expect(normaliseTyping("Don't")).toBe('dont');
  });

  it('normaliseTyping keeps leading and trailing spaces, like stripPunctuation', () => {
    expect(normaliseTyping(' Hi ')).toBe(' hi ');
  });

  it('lowercases before the cut, so the cut counts the lowered text', () => {
    expect(cleanMessage('ABCDEF', 3)).toBe('abc');
  });
});