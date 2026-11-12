// Test-only identity builders. These values exist only for tests and reach code under
// test as test-supplied inputs. Nothing under src/ may import this file (CON-MOD-05,
// CON-ACC-07). The module performs no network or file access, reads no clock and no
// environment, and uses no randomness: every value is derived from the caller's label.

import type {
  AccessRequest,
  AccessStatus,
  AccountAccess,
  Principal,
} from '../../src/shared/access.js';

/** Labels are letters, digits, and underscores, so the derived user ID stays in the 09 pattern. */
const LABEL_RE = /^[A-Za-z0-9_]{1,100}$/;

/** Fixed timestamp for every fixture request. A literal keeps the output deterministic. */
const FIXED_REQUESTED_AT = '2025-01-01T00:00:00.000Z';

function checkedLabel(label: string): string {
  if (!LABEL_RE.test(label)) {
    throw new Error('Identity label must match [A-Za-z0-9_]{1,100}.');
  }
  return label;
}

/** Target user ID for a label: `user_<label>`. Matches `^user_[A-Za-z0-9_]{1,100}$`. */
export function userIdFor(label: string): string {
  return `user_${checkedLabel(label)}`;
}

/** Session ID for a label: `sess_<label>`. Always non-empty. */
export function sessionIdFor(label: string): string {
  return `sess_${checkedLabel(label)}`;
}

/** Synthetic email for a label: `<label>@example.test`. */
export function emailFor(label: string): string {
  return `${checkedLabel(label)}@example.test`;
}

/** Socket principal for a label. `Principal` has only `userId` and `sessionId`. */
export function principalFor(label: string): Principal {
  return { userId: userIdFor(label), sessionId: sessionIdFor(label) };
}

/**
 * Builds an `AccountAccess` for one status. Flags follow build/09 "Accounts and owner
 * approval" as written there:
 * - `approved` (non-owner): an approval needs a prior request, so `requested: true`;
 *   the owner was notified of that request, so `notified: true`.
 * - `pending`: `requested: true`, `notified: true` (the request was saved and the owner
 *   notified). A delivery failure would leave `notified: false`; that case is not built here.
 * - `denied`: a denial also needs a prior request, so `requested: true`, `notified: true`.
 * - `unverified`: no verified primary email, so no request is possible: `requested: false`,
 *   `notified: false`.
 * - owner: the owner never requests access and is never notified about themselves, so
 *   `requested: false`, `notified: false`, `status: 'approved'`, `isOwner: true`.
 * The email is synthetic in every case; the schema allows `null`, which these builders do
 * not use.
 */
export function accountAccessFor(label: string, status: AccessStatus): AccountAccess {
  const requested = status !== 'unverified';
  return {
    userId: userIdFor(label),
    sessionId: sessionIdFor(label),
    email: emailFor(label),
    status,
    isOwner: false,
    requested,
    notified: requested,
  };
}

export function approvedAccount(label: string): AccountAccess {
  return accountAccessFor(label, 'approved');
}

export function pendingAccount(label: string): AccountAccess {
  return accountAccessFor(label, 'pending');
}

export function deniedAccount(label: string): AccountAccess {
  return accountAccessFor(label, 'denied');
}

export function unverifiedAccount(label: string): AccountAccess {
  return accountAccessFor(label, 'unverified');
}

/** Owner account: verified primary email, approved, and `isOwner: true`. */
export function ownerAccount(label: string): AccountAccess {
  return {
    userId: userIdFor(label),
    sessionId: sessionIdFor(label),
    email: emailFor(label),
    status: 'approved',
    isOwner: true,
    requested: false,
    notified: false,
  };
}

/** Owner-review entry for a label. `status` is the stored request status (no `unverified`). */
export function accessRequestFor(
  label: string,
  status: AccessRequest['status'] = 'pending',
): AccessRequest {
  return {
    userId: userIdFor(label),
    name: checkedLabel(label),
    email: emailFor(label),
    status,
    requestedAt: FIXED_REQUESTED_AT,
  };
}
