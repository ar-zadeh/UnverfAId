import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseClientMessage, type ParseResult, type RoutedClientMessage } from '../../src/server/validation.js';

// Reserved fields (build/04 section 2): `say.pointAt` and `gesture.targetSeat` are Nullable_Seat values
// that are validated and then discarded. Expected routed forms are built here from the generated base
// message, not from the Validator's output.

const RUN = { seed: 20250315, numRuns: 300 };
const INVALID = 'Invalid message.';

function dropUndefined(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

function routedOrFail(result: ParseResult): RoutedClientMessage {
  if (!result.ok) {
    throw new Error(`Expected the message to be accepted, got refusal: ${result.error.message}`);
  }
  return result.message;
}

const textArb = fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.length <= 40);

// Nullable_Seat or absent, for the reserved field.
const reservedSeatArb = fc.option(
  fc.oneof(fc.integer({ min: 0, max: 15 }), fc.constantFrom(0, 15), fc.constant(null)),
  { nil: undefined },
);

// A valid base message of one of the two kinds that carry a reserved field. `reserved` names the key.
const baseArb = fc.oneof(
  fc.record({ text: textArb, auto: fc.option(fc.boolean(), { nil: undefined }) }).map(({ text, auto }) => ({
    reserved: 'pointAt' as const,
    base: dropUndefined({ t: 'say', text, auto }),
  })),
  fc.constantFrom('thumbs_up', 'thumbs_down').map((kind) => ({
    reserved: 'targetSeat' as const,
    base: { t: 'gesture', kind },
  })),
);

// Values that are not Nullable_Seat: out-of-range integers, negatives, fractions, strings, booleans,
// arrays, objects. Also numeric strings, which the brief refuses (CON-VAL-05).
const notNullableSeatArb = fc.oneof(
  fc.integer({ min: 16, max: 100 }),
  fc.integer({ min: -100, max: -1 }),
  fc.double({ min: -20, max: 40, noNaN: true, noDefaultInfinity: true }).filter((x) => !Number.isInteger(x)),
  fc.string(),
  fc.boolean(),
  fc.array(fc.integer({ min: 0, max: 15 }), { maxLength: 2 }),
  fc.dictionary(fc.string({ maxLength: 4 }), fc.integer({ min: 0, max: 15 }), { maxKeys: 2 }),
  fc.constantFrom('0', '5', '15'),
);

describe('Reserved fields are inert (CON-RES-01, CON-RES-02, CON-RES-05)', () => {
  // Feature: 01-contracts, Property 4: Reserved fields are inert
  it('routes identical messages for any two Nullable_Seat values in a reserved field', () => {
    fc.assert(
      fc.property(baseArb, reservedSeatArb, reservedSeatArb, ({ reserved, base }, a, b) => {
        const withA = dropUndefined({ ...base, [reserved]: a });
        const withB = dropUndefined({ ...base, [reserved]: b });

        const routedA = routedOrFail(parseClientMessage(JSON.stringify(withA)));
        const routedB = routedOrFail(parseClientMessage(JSON.stringify(withB)));

        // Oracle: the routed message is the base message, with no reserved key.
        expect(routedA).toStrictEqual(base);
        expect(routedB).toStrictEqual(base);
        expect(routedA).toStrictEqual(routedB);
        expect(Object.hasOwn(routedA, reserved)).toBe(false);
        expect(Object.hasOwn(routedB, reserved)).toBe(false);
        // Each call returns its own object.
        expect(routedA).not.toBe(routedB);
      }),
      RUN,
    );
  });

  // Feature: 01-contracts, Property 4: Reserved fields are inert (contrast: non-Nullable_Seat is refused)
  it('refuses any reserved value that is not a Nullable_Seat with exactly Invalid message.', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('say', 'gesture'),
        notNullableSeatArb,
        textArb,
        (kind, value, text) => {
          const message =
            kind === 'say'
              ? { t: 'say', text, pointAt: value }
              : { t: 'gesture', kind: 'thumbs_up', targetSeat: value };
          expect(parseClientMessage(JSON.stringify(message))).toStrictEqual({
            ok: false,
            error: { t: 'error', message: INVALID },
          });
        },
      ),
      RUN,
    );
  });
});
