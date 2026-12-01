// Account access: session verification, owner approval, access requests, and live rechecks
// (build/09 "Accounts and owner approval"). This module holds the policy. The identity provider
// (Clerk) and the owner email sender sit behind the two interfaces below, so tests run against
// local fakes and a production start never gets an anonymous mode.
//
// Trust sequence: verify the session token, fetch the live user and session in parallel under an
// eight-second deadline, derive the status from the user's private metadata only, then check
// approval again at ticket issue, at ticket use, and on a 30-second cadence.

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  TARGET_USER_ID_PATTERN,
  type AccessDecision,
  type AccessRequest,
  type AccessStatus,
  type AccountAccess,
  type Principal,
  type RequestsPage,
} from '../shared/access.js';
import { TicketStoreFullError, TicketStoreUnavailableError, type SocketTicketStore } from './socket-tickets.js';

/** Total time allowed for provider calls in one verification (build/09). */
export const PROVIDER_DEADLINE_MS = 8_000;
/** Provider page size for the owner review list (build/09). */
export const REVIEW_PAGE_SIZE = 100;

// ---------------------------------------------------------------------------
// Seams
// ---------------------------------------------------------------------------

export interface ProviderEmail {
  address: string;
  verified: boolean;
}

export interface ProviderUser {
  id: string;
  name: string;
  banned: boolean;
  locked: boolean;
  primaryEmail: ProviderEmail | null;
  /** Private metadata only. Public and user-editable metadata never reach this layer. */
  privateMetadata: Readonly<Record<string, unknown>>;
}

export interface ProviderSession {
  id: string;
  userId: string;
  active: boolean;
  /** Expiry in epoch milliseconds. */
  expiresAt: number;
}

export interface TokenClaims {
  userId: string;
  sessionId: string;
  /** Token expiry in epoch milliseconds. */
  expiresAt: number;
}

/** The provider record under `gameAccess` in private metadata. */
export interface GameAccessRecord {
  status: 'pending' | 'approved' | 'denied';
  requestId?: string;
  requestedAt?: string;
  notifiedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export type IdentityFailureKind = 'unauthenticated' | 'unavailable' | 'not_found';

/** A provider failure. Its message is never shown to a client. */
export class IdentityError extends Error {
  readonly kind: IdentityFailureKind;

  constructor(kind: IdentityFailureKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'IdentityError';
    this.kind = kind;
  }
}

export interface IdentityProvider {
  /** Verifies a session token's signature and times. Rejects with IdentityError. */
  verifyToken(token: string, signal: AbortSignal): Promise<TokenClaims>;
  getUser(userId: string, signal: AbortSignal): Promise<ProviderUser>;
  getSession(sessionId: string, signal: AbortSignal): Promise<ProviderSession>;
  /** Replaces the whole `gameAccess` private-metadata record, leaving other metadata keys alone. */
  saveGameAccess(userId: string, record: GameAccessRecord, signal: AbortSignal): Promise<void>;
  listUsers(
    offset: number,
    limit: number,
    signal: AbortSignal,
  ): Promise<{ users: ProviderUser[]; totalCount: number | null }>;
}

export interface OwnerRequestNotice {
  /** Stable across retries of one request. */
  idempotencyKey: string;
  userId: string;
  name: string;
  email: string;
  requestedAt: string;
}

export interface OwnerNotifier {
  /** Resolves only after the provider accepted the message. */
  notify(notice: OwnerRequestNotice, signal: AbortSignal): Promise<void>;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type AccessErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'origin_not_allowed'
  | 'bad_request'
  | 'payload_too_large'
  | 'not_found'
  | 'accounts_unavailable';

const STATUS_BY_CODE: Readonly<Record<AccessErrorCode, number>> = {
  unauthenticated: 401,
  forbidden: 403,
  origin_not_allowed: 403,
  bad_request: 400,
  payload_too_large: 413,
  not_found: 404,
  accounts_unavailable: 503,
};

/** A refusal that maps to one HTTP status and a message that is safe to show. */
export class AccessError extends Error {
  readonly code: AccessErrorCode;
  readonly status: number;

  constructor(code: AccessErrorCode, message: string) {
    super(message);
    this.name = 'AccessError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
  }
}

const UNAVAILABLE_MESSAGE = 'Account verification is temporarily unavailable. Try again shortly.';
const SESSION_MESSAGE = 'Sign in again to continue.';

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface AccessServiceOptions {
  provider: IdentityProvider;
  /** Null when no email sender is configured: requests persist without a notification. */
  notifier: OwnerNotifier | null;
  /** Verified primary email of the owner. Trimmed and lowercased by the service. */
  ownerEmail: string;
  tickets: SocketTicketStore;
  now: () => number;
  deadlineMs?: number;
  /** Called after a committed denial, so the runtime can close that account's sockets. */
  onRevoked?: (userId: string) => void;
  /**
   * Runs a task while holding a lock shared by every gateway instance (relay hosting). The in-process
   * per-user chain still applies first. Absent in the single-process deployment.
   */
  sharedLock?: SharedLock;
}

/** Runs `task` while holding the lock named `key`. Rejects when the lock cannot be taken in time. */
export type SharedLock = <T>(key: string, task: () => Promise<T>) => Promise<T>;

/** A verified, live account. */
export interface Account {
  readonly principal: Principal;
  readonly user: ProviderUser;
  readonly access: AccountAccess;
}

export type Recheck = 'approved' | 'denied' | 'invalid' | 'unavailable';

const GameAccessSchema = z.object({
  status: z.enum(['pending', 'approved', 'denied']),
  requestId: z.string().optional(),
  requestedAt: z.string().optional(),
  notifiedAt: z.string().optional(),
  reviewedAt: z.string().optional(),
  reviewedBy: z.string().optional(),
});

/** Reads the saved record. A malformed value counts as absent. */
export function readGameAccess(user: ProviderUser): GameAccessRecord | null {
  const parsed = GameAccessSchema.safeParse(user.privateMetadata.gameAccess);
  return parsed.success ? { ...parsed.data } : null;
}

export class AccessService {
  private readonly provider: IdentityProvider;
  private readonly notifier: OwnerNotifier | null;
  private readonly ownerEmail: string;
  private readonly tickets: SocketTicketStore;
  private readonly now: () => number;
  private readonly deadlineMs: number;
  private readonly onRevoked: ((userId: string) => void) | undefined;
  private readonly sharedLock: SharedLock | undefined;
  /** Per-user serialization in this process. Relay hosting adds `sharedLock` across instances. */
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(options: AccessServiceOptions) {
    this.provider = options.provider;
    this.notifier = options.notifier;
    this.ownerEmail = options.ownerEmail.trim().toLowerCase();
    this.tickets = options.tickets;
    this.now = options.now;
    this.deadlineMs = options.deadlineMs ?? PROVIDER_DEADLINE_MS;
    this.onRevoked = options.onRevoked;
    this.sharedLock = options.sharedLock;
  }

  /** Verifies a bearer token and loads the live account. Throws AccessError. */
  async authenticate(token: string | undefined): Promise<Account> {
    if (token === undefined || token === '') {
      throw new AccessError('unauthenticated', SESSION_MESSAGE);
    }
    try {
      return await this.withDeadline(async (signal) => {
        const claims = await this.provider.verifyToken(token, signal);
        const [user, session] = await Promise.all([
          this.provider.getUser(claims.userId, signal),
          this.provider.getSession(claims.sessionId, signal),
        ]);
        if (!this.sessionIsLive(claims.userId, claims.sessionId, user, session) || claims.expiresAt <= this.now()) {
          throw new AccessError('unauthenticated', SESSION_MESSAGE);
        }
        return {
          principal: { userId: user.id, sessionId: session.id },
          user,
          access: this.deriveAccess(user, session.id),
        };
      });
    } catch (error) {
      throw this.toAccessError(error);
    }
  }

  /** `POST /request-access`. Serialized per user. */
  requestAccess(account: Account): Promise<AccountAccess> {
    return this.serialize(account.principal.userId, async () => {
      try {
        return await this.withDeadline(async (signal) => {
          const user = await this.provider.getUser(account.principal.userId, signal);
          const access = this.deriveAccess(user, account.principal.sessionId);
          if (access.status === 'approved') {
            return access;
          }
          if (access.status !== 'pending') {
            throw new AccessError('forbidden', 'This account cannot request access right now.');
          }
          let record = readGameAccess(user);
          if (record?.requestedAt === undefined) {
            // The identifier is derived from the user, so every instance uses the same
            // idempotency key for the first request of this account.
            record = {
              status: 'pending',
              requestId: requestIdFor(user.id),
              requestedAt: new Date(this.now()).toISOString(),
            };
            await this.provider.saveGameAccess(user.id, record, signal);
          }
          if (record.notifiedAt === undefined && this.notifier !== null && user.primaryEmail !== null) {
            const requestId = record.requestId ?? requestIdFor(user.id);
            try {
              await this.notifier.notify(
                {
                  idempotencyKey: `${user.id}:${createHash('sha256').update(requestId).digest('hex').slice(0, 32)}`,
                  userId: user.id,
                  name: user.name,
                  email: user.primaryEmail.address,
                  requestedAt: record.requestedAt ?? new Date(this.now()).toISOString(),
                },
                signal,
              );
              record = { ...record, notifiedAt: new Date(this.now()).toISOString() };
              await this.provider.saveGameAccess(user.id, record, signal);
            } catch {
              // The request stays pending and retryable. Delivery never decides access.
            }
          }
          return this.deriveAccess({ ...user, privateMetadata: { ...user.privateMetadata, gameAccess: record } }, account.principal.sessionId);
        });
      } catch (error) {
        throw this.toAccessError(error);
      }
    });
  }

  /** Issues a connection ticket for an approved account and the exact request origin. */
  async issueTicket(account: Account, origin: string): Promise<string> {
    if (account.access.status !== 'approved') {
      throw new AccessError('forbidden', 'This account is not approved to play.');
    }
    try {
      return await this.tickets.issue(account.principal, origin);
    } catch (error) {
      if (error instanceof TicketStoreFullError) {
        throw new AccessError('accounts_unavailable', 'Too many connections are starting. Try again shortly.');
      }
      if (error instanceof TicketStoreUnavailableError) {
        throw new AccessError('accounts_unavailable', 'The game connection service is temporarily unavailable. Try again shortly.');
      }
      throw error;
    }
  }

  /** `GET /requests`. Owner only. The offset advances by the provider page, not by the filtered count. */
  async listRequests(account: Account, offset: number): Promise<RequestsPage> {
    this.requireOwner(account);
    try {
      return await this.withDeadline(async (signal) => {
        const page = await this.provider.listUsers(offset, REVIEW_PAGE_SIZE, signal);
        const requests: AccessRequest[] = [];
        for (const user of page.users) {
          const record = readGameAccess(user);
          const requestedAt = record?.requestedAt;
          if (record === null || requestedAt === undefined || user.primaryEmail === null) {
            continue;
          }
          requests.push({
            userId: user.id,
            name: user.name,
            email: user.primaryEmail.address,
            status: record.status,
            requestedAt,
          });
        }
        const next = offset + page.users.length;
        const hasMore =
          page.users.length > 0 &&
          (page.totalCount === null ? page.users.length >= REVIEW_PAGE_SIZE : next < page.totalCount);
        return { requests, nextOffset: hasMore ? next : null };
      });
    } catch (error) {
      throw this.toAccessError(error);
    }
  }

  /** `POST /requests/:userId`. Owner only, serialized per target. */
  async decide(account: Account, targetUserId: string, decision: AccessDecision): Promise<void> {
    this.requireOwner(account);
    if (!TARGET_USER_ID_PATTERN.test(targetUserId)) {
      throw new AccessError('bad_request', 'The account identifier is not valid.');
    }
    if (targetUserId === account.principal.userId) {
      throw new AccessError('forbidden', 'The owner cannot decide their own request.');
    }
    return this.serialize(targetUserId, async () => {
      try {
        await this.withDeadline(async (signal) => {
          const user = await this.provider.getUser(targetUserId, signal);
          const record = readGameAccess(user);
          if (record?.requestedAt === undefined) {
            throw new AccessError('not_found', 'That account has not requested access.');
          }
          if (decision === 'approved' && (user.primaryEmail === null || !user.primaryEmail.verified)) {
            throw new AccessError('forbidden', 'An unverified account cannot be approved.');
          }
          await this.provider.saveGameAccess(
            targetUserId,
            {
              ...record,
              status: decision,
              reviewedAt: new Date(this.now()).toISOString(),
              reviewedBy: account.principal.userId,
            },
            signal,
          );
        });
      } catch (error) {
        throw this.toAccessError(error);
      }
      if (decision === 'denied') {
        this.onRevoked?.(targetUserId);
      }
    });
  }

  /**
   * Checks again that a principal's session is live and its account approved. A provider outage
   * is `unavailable`, never `denied`, so a temporary failure is not reported as a refusal.
   */
  async recheck(principal: Principal): Promise<Recheck> {
    try {
      return await this.withDeadline(async (signal) => {
        const [user, session] = await Promise.all([
          this.provider.getUser(principal.userId, signal),
          this.provider.getSession(principal.sessionId, signal),
        ]);
        if (!this.sessionIsLive(principal.userId, principal.sessionId, user, session)) {
          return 'invalid' as const;
        }
        return this.deriveAccess(user, session.id).status === 'approved' ? ('approved' as const) : ('denied' as const);
      });
    } catch (error) {
      if (error instanceof IdentityError && (error.kind === 'unauthenticated' || error.kind === 'not_found')) {
        return 'invalid';
      }
      return 'unavailable';
    }
  }

  // -------------------------------------------------------------------------

  private requireOwner(account: Account): void {
    if (!account.access.isOwner) {
      throw new AccessError('forbidden', 'Only the game owner can review access requests.');
    }
  }

  private sessionIsLive(userId: string, sessionId: string, user: ProviderUser, session: ProviderSession): boolean {
    return (
      user.id === userId &&
      session.id === sessionId &&
      session.userId === userId &&
      session.active &&
      session.expiresAt > this.now() &&
      !user.banned &&
      !user.locked
    );
  }

  /** The rules in 09, in order. Banned and locked users never reach this point. */
  private deriveAccess(user: ProviderUser, sessionId: string): AccountAccess {
    const email = user.primaryEmail;
    const record = readGameAccess(user);
    const requested = record?.requestedAt !== undefined;
    const notified = record?.notifiedAt !== undefined;
    const base = { userId: user.id, sessionId, email: email?.address ?? null };

    if (email === null || !email.verified) {
      return { ...base, status: 'unverified', isOwner: false, requested: false, notified: false };
    }
    if (email.address.trim().toLowerCase() === this.ownerEmail) {
      return { ...base, status: 'approved', isOwner: true, requested, notified };
    }
    const status: AccessStatus = record?.status ?? 'pending';
    return { ...base, status, isOwner: false, requested, notified };
  }

  private serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
    const lock = this.sharedLock;
    // A shared lock that cannot be taken is a temporary outage, never a refusal.
    const locked = lock === undefined
      ? task
      : (): Promise<T> => lock(`access:${key}`, task).catch((error: unknown) => {
          throw this.toAccessError(error);
        });
    const previous = this.chains.get(key) ?? Promise.resolve();
    const run = previous.then(locked, locked);
    const tail = run.catch(() => undefined);
    this.chains.set(key, tail);
    void tail.then(() => {
      if (this.chains.get(key) === tail) {
        this.chains.delete(key);
      }
    });
    return run;
  }

  private async withDeadline<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new IdentityError('unavailable', 'The identity provider did not answer in time.'));
      }, this.deadlineMs);
    });
    try {
      return await Promise.race([work(controller.signal), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  private toAccessError(error: unknown): AccessError {
    if (error instanceof AccessError) {
      return error;
    }
    if (error instanceof IdentityError) {
      if (error.kind === 'unauthenticated') {
        return new AccessError('unauthenticated', SESSION_MESSAGE);
      }
      if (error.kind === 'not_found') {
        return new AccessError('not_found', 'That account was not found.');
      }
    }
    return new AccessError('accounts_unavailable', UNAVAILABLE_MESSAGE);
  }
}

/** A stable request identifier for the first access request of one account. */
export function requestIdFor(userId: string): string {
  return createHash('sha256').update(`aah:access-request:${userId}`).digest('hex').slice(0, 32);
}
