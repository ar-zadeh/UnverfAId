// Reserved-field tests (D-09, build/04 section 2): `say.pointAt` and `gesture.targetSeat` are
// validated as Nullable_Seats, then removed before routing. Wrong-typed values are refused.
// Expected routed messages are literals.

import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  parseClientMessage,
  type ParseResult,
  type RoutedClientMessage,
} from '../../src/server/validation.js';

function invalidResult(): ParseResult {
  return { ok: false, error: { t: 'error', message: 'Invalid message.' } };
}

function acceptedMessage(result: ParseResult): RoutedClientMessage {
  if (!result.ok) {
    throw new Error(`expected an accepted message, got ${result.error.message}`);
  }
  return result.message;
}

describe('CON-RES-01 say.pointAt is accepted and removed', () => {
  it.each([0, 3, 15, null])('CON-RES-01 say with pointAt %s routes only t and text', (pointAt) => {
    const routed = parseClientMessage(JSON.stringify({ t: 'say', text: 'hi', pointAt }));
    expect(routed).toStrictEqual({ ok: true, message: { t: 'say', text: 'hi' } });
    expect(Object.keys(acceptedMessage(routed))).toStrictEqual(['t', 'text']);
  });

  it('CON-RES-01 say with pointAt absent routes only t and text', () => {
    const routed = parseClientMessage('{"t":"say","text":"hi"}');
    expect(Object.keys(acceptedMessage(routed))).toStrictEqual(['t', 'text']);
  });

  it('CON-RES-01 keeps auto while dropping pointAt', () => {
    const routed = parseClientMessage('{"t":"say","text":"hi","auto":true,"pointAt":4}');
    expect(routed).toStrictEqual({ ok: true, message: { t: 'say', text: 'hi', auto: true } });
    expect(Object.keys(acceptedMessage(routed))).toStrictEqual(['t', 'text', 'auto']);
  });

  it.each([
    ['16 (above the top seat)', '16'],
    ['-1 (negative)', '-1'],
    ['1.5 (fractional)', '1.5'],
    ['"3" (numeric string)', '"3"'],
    ['true (boolean)', 'true'],
    ['{} (object)', '{}'],
    ['[] (array)', '[]'],
  ])('CON-RES-03 say with pointAt %s is refused with Invalid message.', (_label, value) => {
    expect(parseClientMessage(`{"t":"say","text":"hi","pointAt":${value}}`)).toStrictEqual(invalidResult());
  });
});

describe('CON-RES-02 gesture.targetSeat is accepted and removed', () => {
  it.each([0, 15, null])('CON-RES-02 gesture with targetSeat %s routes only t and kind', (targetSeat) => {
    const routed = parseClientMessage(
      JSON.stringify({ t: 'gesture', kind: 'thumbs_up', targetSeat }),
    );
    expect(routed).toStrictEqual({ ok: true, message: { t: 'gesture', kind: 'thumbs_up' } });
    expect(Object.keys(acceptedMessage(routed))).toStrictEqual(['t', 'kind']);
  });

  it('CON-RES-02 gesture thumbs_down with targetSeat 7 routes only t and kind', () => {
    expect(
      parseClientMessage('{"t":"gesture","kind":"thumbs_down","targetSeat":7}'),
    ).toStrictEqual({ ok: true, message: { t: 'gesture', kind: 'thumbs_down' } });
  });

  it.each([
    ['16', '16'],
    ['-1', '-1'],
    ['2.5', '2.5'],
    ['"x"', '"x"'],
    ['false', 'false'],
  ])('CON-RES-03 gesture with targetSeat %s is refused with Invalid message.', (_label, value) => {
    expect(
      parseClientMessage(`{"t":"gesture","kind":"thumbs_up","targetSeat":${value}}`),
    ).toStrictEqual(invalidResult());
  });

  it('CON-RES-03 gesture kind point is still refused even with a valid targetSeat', () => {
    expect(
      parseClientMessage('{"t":"gesture","kind":"point","targetSeat":3}'),
    ).toStrictEqual(invalidResult());
  });
});

describe('CON-RES-03 reserved fields exist only on their own message', () => {
  it('CON-RES-03 pointAt on vote is an unknown key and is refused', () => {
    expect(parseClientMessage('{"t":"vote","targetSeat":3,"pointAt":3}')).toStrictEqual(invalidResult());
  });

  it('CON-RES-03 targetSeat on say is an unknown key and is refused', () => {
    expect(parseClientMessage('{"t":"say","text":"hi","targetSeat":3}')).toStrictEqual(invalidResult());
  });

  it('CON-RES-03 contrast: the same vote without pointAt is accepted', () => {
    expect(parseClientMessage('{"t":"vote","targetSeat":3}')).toStrictEqual({
      ok: true,
      message: { t: 'vote', targetSeat: 3 },
    });
  });
});

describe('CON-RES-05 a reserved field does not change the routed message', () => {
  it.each([0, 15, null])(
    'CON-RES-05 say with pointAt %s routes deep-equal to say without it, as a different object',
    (pointAt) => {
      const withField = parseClientMessage(JSON.stringify({ t: 'say', text: 'hi', pointAt }));
      const without = parseClientMessage('{"t":"say","text":"hi"}');
      expect(withField).toStrictEqual(without);
      expect(withField).toStrictEqual({ ok: true, message: { t: 'say', text: 'hi' } });
      expect(acceptedMessage(withField)).not.toBe(acceptedMessage(without));
    },
  );

  it.each([0, 15, null])(
    'CON-RES-05 gesture with targetSeat %s routes deep-equal to gesture without it',
    (targetSeat) => {
      const withField = parseClientMessage(
        JSON.stringify({ t: 'gesture', kind: 'thumbs_down', targetSeat }),
      );
      const without = parseClientMessage('{"t":"gesture","kind":"thumbs_down"}');
      expect(withField).toStrictEqual(without);
      expect(withField).toStrictEqual({ ok: true, message: { t: 'gesture', kind: 'thumbs_down' } });
    },
  );
});

describe('CON-RES-01 and CON-RES-02 type-level removal of reserved keys', () => {
  it('CON-RES-01 RoutedClientMessage say member has no pointAt key', () => {
    type RoutedSay = Extract<RoutedClientMessage, { t: 'say' }>;
    expectTypeOf<RoutedSay>().not.toHaveProperty('pointAt');
  });

  it('CON-RES-02 RoutedClientMessage gesture member has no targetSeat key', () => {
    type RoutedGesture = Extract<RoutedClientMessage, { t: 'gesture' }>;
    expectTypeOf<RoutedGesture>().not.toHaveProperty('targetSeat');
  });
});
