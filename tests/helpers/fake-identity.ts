// Test-only identity provider and owner notifier. They stand in for Clerk and the email service in
// tests of the account service, the HTTP router, and socket admission. Nothing under src/ imports
// this file. Tokens are opaque strings that the fake maps to claims, so a test controls every
// verification outcome (valid, expired, revoked, outage) without a network or a signing key.

import {
  IdentityError,
  type GameAccessRecord,
  type IdentityProvider,
  type OwnerNotifier,
  type OwnerRequestNotice,
  type ProviderSession,
  type ProviderUser,
  type TokenClaims,
} from '../../src/server/access.js';
import { emailFor, sessionIdFor, userIdFor } from './identity.js';

export interface FakeUserOptions {
  verified?: boolean;
  email?: string | null;
  banned?: boolean;
  locked?: boolean;
  name?: string;
  /** Other private metadata keys, to prove they survive a save. */
  extraMetadata?: Record<string, unknown>;
  gameAccess?: GameAccessRecord;
}

export class FakeIdentity implements IdentityProvider {
  readonly users = new Map<string, ProviderUser>();
  readonly sessions = new Map<string, ProviderSession>();
  readonly tokens = new Map<string, TokenClaims>();
  /** Every `saveGameAccess` call, in order. */
  readonly saves: { userId: string; record: GameAccessRecord }[] = [];
  /** Set to make every provider call fail as an outage. */
  outage = false;
  /** Set to make calls wait this long, to test the deadline. */
  delayMs = 0;
  userReads = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Adds a user and an active session. Returns a bearer token for it. */
  addUser(label: string, options: FakeUserOptions = {}): string {
    const userId = userIdFor(label);
    const email = options.email === undefined ? emailFor(label) : options.email;
    this.users.set(userId, {
      id: userId,
      name: options.name ?? `Player ${label}`,
      banned: options.banned ?? false,
      locked: options.locked ?? false,
      primaryEmail: email === null ? null : { address: email, verified: options.verified ?? true },
      privateMetadata: {
        ...(options.extraMetadata ?? {}),
        ...(options.gameAccess === undefined ? {} : { gameAccess: options.gameAccess }),
      },
    });
    this.sessions.set(sessionIdFor(label), {
      id: sessionIdFor(label),
      userId,
      active: true,
      expiresAt: this.now() + 3_600_000,
    });
    return this.issueToken(label);
  }

  issueToken(label: string, expiresInMs = 600_000): string {
    const token = `tok_${label}_${this.tokens.size}`;
    this.tokens.set(token, {
      userId: userIdFor(label),
      sessionId: sessionIdFor(label),
      expiresAt: this.now() + expiresInMs,
    });
    return token;
  }

  user(label: string): ProviderUser {
    const user = this.users.get(userIdFor(label));
    if (user === undefined) {
      throw new Error(`no fake user ${label}`);
    }
    return user;
  }

  setStatus(label: string, status: GameAccessRecord['status'], extra: Partial<GameAccessRecord> = {}): void {
    const user = this.user(label);
    this.users.set(user.id, {
      ...user,
      privateMetadata: {
        ...user.privateMetadata,
        gameAccess: {
          status,
          requestId: 'req_fixture',
          requestedAt: '2025-01-01T00:00:00.000Z',
          ...extra,
        },
      },
    });
  }

  revokeSession(label: string): void {
    const session = this.sessions.get(sessionIdFor(label));
    if (session !== undefined) {
      this.sessions.set(session.id, { ...session, active: false });
    }
  }

  private async gate(signal: AbortSignal): Promise<void> {
    if (this.outage) {
      throw new IdentityError('unavailable', 'fake outage');
    }
    if (this.delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, this.delayMs);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new IdentityError('unavailable', 'aborted'));
        });
      });
    }
  }

  async verifyToken(token: string, signal: AbortSignal): Promise<TokenClaims> {
    await this.gate(signal);
    const claims = this.tokens.get(token);
    if (claims === undefined || claims.expiresAt <= this.now()) {
      throw new IdentityError('unauthenticated', 'bad token');
    }
    return claims;
  }

  async getUser(userId: string, signal: AbortSignal): Promise<ProviderUser> {
    await this.gate(signal);
    this.userReads += 1;
    const user = this.users.get(userId);
    if (user === undefined) {
      throw new IdentityError('not_found', 'no user');
    }
    return structuredClone(user);
  }

  async getSession(sessionId: string, signal: AbortSignal): Promise<ProviderSession> {
    await this.gate(signal);
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      throw new IdentityError('unauthenticated', 'no session');
    }
    return { ...session };
  }

  async saveGameAccess(userId: string, record: GameAccessRecord, signal: AbortSignal): Promise<void> {
    await this.gate(signal);
    const user = this.users.get(userId);
    if (user === undefined) {
      throw new IdentityError('not_found', 'no user');
    }
    this.saves.push({ userId, record: structuredClone(record) });
    // Like the provider: only the gameAccess key is replaced; other private keys stay.
    this.users.set(userId, { ...user, privateMetadata: { ...user.privateMetadata, gameAccess: structuredClone(record) } });
  }

  async listUsers(
    offset: number,
    limit: number,
    signal: AbortSignal,
  ): Promise<{ users: ProviderUser[]; totalCount: number | null }> {
    await this.gate(signal);
    const all = [...this.users.values()];
    return { users: structuredClone(all.slice(offset, offset + limit)), totalCount: all.length };
  }
}

export class FakeNotifier implements OwnerNotifier {
  readonly sent: OwnerRequestNotice[] = [];
  /** Number of upcoming calls that fail before one succeeds. */
  failNext = 0;
  calls = 0;

  async notify(notice: OwnerRequestNotice): Promise<void> {
    this.calls += 1;
    await Promise.resolve();
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error('fake delivery failure');
    }
    // Like an idempotent provider, a repeated key sends nothing new.
    if (!this.sent.some((entry) => entry.idempotencyKey === notice.idempotencyKey)) {
      this.sent.push(notice);
    }
  }
}
