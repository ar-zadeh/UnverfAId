import { describe, expect, it } from 'vitest';
import { mentions, speakingOrder } from '../../src/server/logic.js';

// Expected values are literals derived from 02-rules-engine requirements ENG-RULE-01 and ENG-RULE-07
// and from build/03-game-rules.md. They are typed by hand, never computed by the module under test.

describe('ENG-RULE-01 speaking order', () => {
  it('rotates left by (day - 1) mod n for three living seats', () => {
    expect(speakingOrder([1, 2, 3], 1)).toEqual([1, 2, 3]);
    expect(speakingOrder([1, 2, 3], 2)).toEqual([2, 3, 1]);
    expect(speakingOrder([1, 2, 3], 3)).toEqual([3, 1, 2]);
  });

  it('wraps around after a full cycle of n days', () => {
    expect(speakingOrder([1, 2, 3], 4)).toEqual([1, 2, 3]);
    expect(speakingOrder([1, 2, 3], 5)).toEqual([2, 3, 1]);
  });

  it('rotates for a larger table and a later day', () => {
    // Seats 0..4, day 7: (7 - 1) mod 5 = 1, so the order starts at seat 1.
    expect(speakingOrder([0, 1, 2, 3, 4], 7)).toEqual([1, 2, 3, 4, 0]);
    // Seats 0..5, day 4: (4 - 1) mod 6 = 3.
    expect(speakingOrder([0, 1, 2, 3, 4, 5], 4)).toEqual([3, 4, 5, 0, 1, 2]);
  });

  it('skips nothing for non-contiguous living seats such as [1, 3, 4, 6]', () => {
    expect(speakingOrder([1, 3, 4, 6], 1)).toEqual([1, 3, 4, 6]);
    expect(speakingOrder([1, 3, 4, 6], 2)).toEqual([3, 4, 6, 1]);
    expect(speakingOrder([1, 3, 4, 6], 3)).toEqual([4, 6, 1, 3]);
    // Day 5 wraps to the start: (5 - 1) mod 4 = 0.
    expect(speakingOrder([1, 3, 4, 6], 5)).toEqual([1, 3, 4, 6]);
  });

  it('sorts unsorted input before rotating', () => {
    expect(speakingOrder([6, 1, 4, 3], 1)).toEqual([1, 3, 4, 6]);
    expect(speakingOrder([6, 1, 4, 3], 2)).toEqual([3, 4, 6, 1]);
  });

  it('returns an empty list when nobody is alive', () => {
    expect(speakingOrder([], 3)).toEqual([]);
  });

  it('returns the single living seat on any day', () => {
    expect(speakingOrder([5], 9)).toEqual([5]);
  });

  it('treats a day below 1 with a non-negative modulo', () => {
    // Day 0: (0 - 1) mod 3 = 2 in the non-negative sense, so the order starts at the third seat.
    expect(speakingOrder([1, 2, 3], 0)).toEqual([3, 1, 2]);
    // Contrast: day 1 starts at the first seat.
    expect(speakingOrder([1, 2, 3], 1)).toEqual([1, 2, 3]);
  });

  it('does not modify a frozen input array', () => {
    const living = Object.freeze([4, 2, 9]);
    expect(speakingOrder(living, 2)).toEqual([4, 9, 2]);
    expect(living).toEqual([4, 2, 9]);
  });
});

describe('ENG-RULE-07 mentions', () => {
  it('matches a codename as a whole word in mixed case', () => {
    expect(mentions('I think Cedar did it', 'Cedar')).toBe(true);
  });

  it('matches the codename in upper case', () => {
    expect(mentions('CEDAR', 'Cedar')).toBe(true);
  });

  it('does not match a longer word that starts with the codename', () => {
    expect(mentions('cedars', 'Cedar')).toBe(false);
  });

  it('does not match Ash inside ashamed', () => {
    expect(mentions('ashamed', 'Ash')).toBe(false);
  });

  it('matches Ash as its own word', () => {
    expect(mentions('Ash did it', 'Ash')).toBe(true);
  });

  it('treats punctuation as a word boundary', () => {
    expect(mentions("Cedar's turn", 'Cedar')).toBe(true);
    expect(mentions('Cedar.', 'Cedar')).toBe(true);
  });

  it('does not match when a letter, digit or underscore touches the codename', () => {
    expect(mentions('Cedar2 spoke', 'Cedar')).toBe(false);
    expect(mentions('_Cedar_ spoke', 'Cedar')).toBe(false);
    expect(mentions('xCedar spoke', 'Cedar')).toBe(false);
  });

  it('uses Unicode letters for boundaries, so a letter-ending codename is not split', () => {
    expect(mentions('Zoë did it', 'Zoë')).toBe(true);
    expect(mentions('Zoëx did it', 'Zoë')).toBe(false);
    expect(mentions('Zoe did it', 'Zoë')).toBe(false);
    expect(mentions('éclair here', 'Éclair')).toBe(true);
  });

  it('matches a codename with a dot literally', () => {
    expect(mentions('it was A.B', 'A.B')).toBe(true);
    expect(mentions('it was AxB', 'A.B')).toBe(false);
  });

  it('matches a codename with parentheses literally', () => {
    expect(mentions('Sun(1) rose', 'Sun(1)')).toBe(true);
    expect(mentions('Sun1 rose', 'Sun(1)')).toBe(false);
  });

  it('never matches an empty codename', () => {
    expect(mentions('anything at all', '')).toBe(false);
    expect(mentions('', '')).toBe(false);
  });
});
