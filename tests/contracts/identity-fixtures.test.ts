import { describe, expect, it } from 'vitest';
import {
  AccessRequestSchema,
  AccountAccessSchema,
  type AccessStatus,
} from '../../src/shared/access.js';
import {
  accessRequestFor,
  accountAccessFor,
  approvedAccount,
  deniedAccount,
  emailFor,
  ownerAccount,
  pendingAccount,
  principalFor,
  sessionIdFor,
  unverifiedAccount,
  userIdFor,
} from '../helpers/identity.js';

const USER_ID_PATTERN = /^user_[A-Za-z0-9_]{1,100}$/;

describe('identity fixtures (CON-ACC-07, CON-MOD-05)', () => {
  it('CON-ACC-07: literal ids and emails come from the label alone', () => {
    expect(userIdFor('alice')).toBe('user_alice');
    expect(sessionIdFor('alice')).toBe('sess_alice');
    expect(emailFor('alice')).toBe('alice@example.test');
    expect(principalFor('alice')).toEqual({ userId: 'user_alice', sessionId: 'sess_alice' });
  });

  it('CON-ACC-07: every per-status builder output passes AccountAccessSchema', () => {
    const builders = [
      approvedAccount,
      pendingAccount,
      deniedAccount,
      unverifiedAccount,
      ownerAccount,
    ];
    for (const build of builders) {
      expect(AccountAccessSchema.safeParse(build('member_1')).success).toBe(true);
    }
  });

  it('CON-ACC-07: every AccessRequest builder output passes AccessRequestSchema', () => {
    for (const status of ['pending', 'approved', 'denied'] as const) {
      expect(AccessRequestSchema.safeParse(accessRequestFor('member_1', status)).success).toBe(true);
    }
  });

  it('CON-ACC-07: a user ID outside the 09 pattern fails AccountAccessSchema, while the built ID passes', () => {
    const valid = approvedAccount('member_1');
    expect(AccountAccessSchema.safeParse(valid).success).toBe(true);

    for (const badId of ['usr_1', 'user_', 'user_a-b']) {
      const result = AccountAccessSchema.safeParse({ ...valid, userId: badId });
      expect(result.success, badId).toBe(false);
    }
  });

  it('CON-ACC-07: a user ID outside the 09 pattern fails AccessRequestSchema, while the built ID passes', () => {
    const valid = accessRequestFor('member_1');
    expect(AccessRequestSchema.safeParse(valid).success).toBe(true);

    for (const badId of ['usr_1', 'user_', 'user_a-b']) {
      const result = AccessRequestSchema.safeParse({ ...valid, userId: badId });
      expect(result.success, badId).toBe(false);
    }
  });

  it('CON-ACC-07: a label with a character outside [A-Za-z0-9_] is refused by the builder', () => {
    expect(() => userIdFor('a-b')).toThrow();
    expect(() => userIdFor('')).toThrow();
    expect(() => principalFor('x'.repeat(101))).toThrow();
  });

  it('CON-ACC-07: a built user ID matches the 09 pattern at the 100-character limit', () => {
    const label = 'a'.repeat(100);
    expect(userIdFor(label)).toMatch(USER_ID_PATTERN);
    expect(AccountAccessSchema.safeParse(approvedAccount(label)).success).toBe(true);
  });

  it('CON-ACC-07: each per-status builder sets the status and isOwner flags it names', () => {
    const expected: Array<[AccessStatus, boolean]> = [
      ['approved', false],
      ['pending', false],
      ['denied', false],
      ['unverified', false],
    ];
    for (const [status, isOwner] of expected) {
      const access = accountAccessFor('member_1', status);
      expect(access.status, status).toBe(status);
      expect(access.isOwner, status).toBe(isOwner);
    }

    expect(approvedAccount('member_1').status).toBe('approved');
    expect(pendingAccount('member_1').status).toBe('pending');
    expect(deniedAccount('member_1').status).toBe('denied');
    expect(unverifiedAccount('member_1').status).toBe('unverified');
  });

  it('CON-ACC-07: the owner builder is approved with isOwner true, and every non-owner builder has isOwner false', () => {
    const owner = ownerAccount('owner_1');
    expect(owner.status).toBe('approved');
    expect(owner.isOwner).toBe(true);

    for (const access of [
      approvedAccount('member_1'),
      pendingAccount('member_1'),
      deniedAccount('member_1'),
      unverifiedAccount('member_1'),
    ]) {
      expect(access.isOwner).toBe(false);
    }
  });

  it('CON-ACC-07: request flags follow build/09 (pending requested; unverified neither requested nor notified; owner neither)', () => {
    const pending = pendingAccount('member_1');
    expect(pending.requested).toBe(true);
    expect(pending.notified).toBe(true);

    const unverified = unverifiedAccount('member_1');
    expect(unverified.requested).toBe(false);
    expect(unverified.notified).toBe(false);

    const owner = ownerAccount('owner_1');
    expect(owner.requested).toBe(false);
    expect(owner.notified).toBe(false);
  });

  it('CON-MOD-05: two builders with different labels give different ids; the same label gives equal output', () => {
    expect(userIdFor('alice')).not.toBe(userIdFor('bob'));
    expect(sessionIdFor('alice')).not.toBe(sessionIdFor('bob'));
    expect(emailFor('alice')).not.toBe(emailFor('bob'));

    expect(approvedAccount('alice')).toEqual(approvedAccount('alice'));
    expect(ownerAccount('alice')).toEqual(ownerAccount('alice'));
    expect(accessRequestFor('alice')).toEqual(accessRequestFor('alice'));
    expect(principalFor('alice')).toEqual(principalFor('alice'));
  });

  it('CON-MOD-05: every email is synthetic and uses the example.test domain', () => {
    for (const access of [approvedAccount('alice'), ownerAccount('owner_1')]) {
      expect(access.email).toMatch(/^[A-Za-z0-9_]+@example\.test$/);
    }
  });
});
