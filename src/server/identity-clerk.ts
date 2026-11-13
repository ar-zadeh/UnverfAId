// Clerk identity adapter over the Clerk Backend REST API (build/09 "Accounts and owner approval").
// Session tokens are RS256 JWTs. They are verified with `CLERK_JWT_KEY` when set, or else with the
// instance JWKS fetched by secret key. The user and session are always read live, so a still-valid
// JWT cannot revive a revoked session. `CLERK_API_URL` is the seam that lets tests point this
// adapter at a local fake backend. Only private metadata is read or written for approval.
//
// This adapter was exercised against a local fake of the Clerk Backend API. It has not been run
// against a live Clerk instance; confirm the response shapes below when the instance is first used.

import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import {
  IdentityError,
  type GameAccessRecord,
  type IdentityProvider,
  type ProviderSession,
  type ProviderUser,
  type TokenClaims,
} from './access.js';

export const DEFAULT_CLERK_API_URL = 'https://api.clerk.com';
const JWKS_TTL_MS = 10 * 60_000;
const CLOCK_SKEW_MS = 5_000;

export interface ClerkOptions {
  secretKey: string;
  apiUrl?: string;
  /** PEM public key, or the base64 body of one. Skips the JWKS fetch when present. */
  jwtKey?: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** Application origin policy for an azp claim. Without a policy, a present azp is refused. */
  isAuthorizedParty?: (origin: string) => boolean;
}

const EmailSchema = z.object({
  id: z.string(),
  email_address: z.string(),
  verification: z.object({ status: z.string() }).nullable().optional(),
});

const UserSchema = z.object({
  id: z.string(),
  banned: z.boolean().optional(),
  locked: z.boolean().optional(),
  first_name: z.string().nullable().optional(),
  last_name: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
  primary_email_address_id: z.string().nullable().optional(),
  email_addresses: z.array(EmailSchema).optional(),
  private_metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});

const SessionSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  status: z.string(),
  expire_at: z.number(),
});

const JwksSchema = z.object({ keys: z.array(z.record(z.string(), z.unknown())) });
const CountSchema = z.object({ total_count: z.number() });

function normalizePem(value: string): string {
  const text = value.replace(/\\n/g, '\n').trim();
  if (text.includes('BEGIN')) {
    return text;
  }
  const body = text.replace(/\s+/g, '');
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
}

function decodeJson(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export class ClerkIdentityProvider implements IdentityProvider {
  private readonly secretKey: string;
  private readonly apiUrl: string;
  private readonly fixedKey: KeyObject | null;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly isAuthorizedParty: (origin: string) => boolean;
  private jwks: { keys: Map<string, KeyObject>; fetchedAt: number } | null = null;

  constructor(options: ClerkOptions) {
    this.secretKey = options.secretKey;
    this.apiUrl = (options.apiUrl ?? DEFAULT_CLERK_API_URL).replace(/\/+$/, '');
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.isAuthorizedParty = options.isAuthorizedParty ?? (() => false);
    this.fixedKey = options.jwtKey === undefined || options.jwtKey === '' ? null : this.parseKey(options.jwtKey);
  }

  private parseKey(value: string): KeyObject {
    try {
      return createPublicKey(normalizePem(value));
    } catch (error) {
      throw new IdentityError('unavailable', 'The configured Clerk JWT key is not a valid public key.', { cause: error });
    }
  }

  async verifyToken(token: string, signal: AbortSignal): Promise<TokenClaims> {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new IdentityError('unauthenticated', 'The token is not a JWT.');
    }
    const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
    const header = decodeJson(headerPart);
    const payload = decodeJson(payloadPart);
    if (header === null || payload === null || header.alg !== 'RS256') {
      throw new IdentityError('unauthenticated', 'The token is malformed or uses an unsupported algorithm.');
    }
    const key = await this.keyFor(typeof header.kid === 'string' ? header.kid : undefined, signal);
    let valid = false;
    try {
      valid = verify('RSA-SHA256', Buffer.from(`${headerPart}.${payloadPart}`), key, Buffer.from(signaturePart, 'base64url'));
    } catch {
      valid = false;
    }
    if (!valid) {
      throw new IdentityError('unauthenticated', 'The token signature is not valid.');
    }
    const { sub, sid, exp, nbf, azp } = payload;
    if (typeof sub !== 'string' || typeof sid !== 'string' || typeof exp !== 'number') {
      throw new IdentityError('unauthenticated', 'The token has no subject, session, or expiry.');
    }
    const now = this.now();
    if (exp * 1000 <= now - CLOCK_SKEW_MS) {
      throw new IdentityError('unauthenticated', 'The token has expired.');
    }
    if (typeof nbf === 'number' && nbf * 1000 > now + CLOCK_SKEW_MS) {
      throw new IdentityError('unauthenticated', 'The token is not valid yet.');
    }
    if (azp !== undefined && (typeof azp !== 'string' || !this.isAuthorizedParty(azp))) {
      throw new IdentityError('unauthenticated', 'The token was issued for an unauthorized application origin.');
    }
    return { userId: sub, sessionId: sid, expiresAt: exp * 1000 };
  }

  private async keyFor(kid: string | undefined, signal: AbortSignal): Promise<KeyObject> {
    if (this.fixedKey !== null) {
      return this.fixedKey;
    }
    const stale = this.jwks === null || this.now() - this.jwks.fetchedAt > JWKS_TTL_MS;
    let found = !stale && kid !== undefined ? this.jwks?.keys.get(kid) : undefined;
    if (found === undefined) {
      await this.refreshJwks(signal);
      found = kid === undefined ? this.jwks?.keys.values().next().value : this.jwks?.keys.get(kid);
    }
    if (found === undefined) {
      throw new IdentityError('unauthenticated', 'No signing key matches the token.');
    }
    return found;
  }

  private async refreshJwks(signal: AbortSignal): Promise<void> {
    const body = JwksSchema.safeParse(await this.getJson('/v1/jwks', signal));
    if (!body.success) {
      throw new IdentityError('unavailable', 'The Clerk key set could not be read.');
    }
    const keys = new Map<string, KeyObject>();
    for (const jwk of body.data.keys) {
      try {
        const key = createPublicKey({ key: jwk as never, format: 'jwk' });
        keys.set(typeof jwk.kid === 'string' ? jwk.kid : `key-${keys.size}`, key);
      } catch {
        // Skip a key this runtime cannot read.
      }
    }
    this.jwks = { keys, fetchedAt: this.now() };
  }

  async getUser(userId: string, signal: AbortSignal): Promise<ProviderUser> {
    return this.toUser(await this.getJson(`/v1/users/${encodeURIComponent(userId)}`, signal, 'not_found'));
  }

  async getSession(sessionId: string, signal: AbortSignal): Promise<ProviderSession> {
    const parsed = SessionSchema.safeParse(await this.getJson(`/v1/sessions/${encodeURIComponent(sessionId)}`, signal, 'unauthenticated'));
    if (!parsed.success) {
      throw new IdentityError('unavailable', 'The Clerk session response was not understood.');
    }
    return {
      id: parsed.data.id,
      userId: parsed.data.user_id,
      active: parsed.data.status === 'active',
      expiresAt: parsed.data.expire_at,
    };
  }

  async saveGameAccess(userId: string, record: GameAccessRecord, signal: AbortSignal): Promise<void> {
    await this.request(`/v1/users/${encodeURIComponent(userId)}/metadata`, signal, {
      method: 'PATCH',
      body: JSON.stringify({ private_metadata: { gameAccess: record } }),
    });
  }

  async listUsers(
    offset: number,
    limit: number,
    signal: AbortSignal,
  ): Promise<{ users: ProviderUser[]; totalCount: number | null }> {
    const [list, count] = await Promise.all([
      this.getJson(`/v1/users?limit=${limit}&offset=${offset}&order_by=-created_at`, signal),
      this.getJson('/v1/users/count', signal).then(
        (value) => CountSchema.safeParse(value),
        () => null,
      ),
    ]);
    if (!Array.isArray(list)) {
      throw new IdentityError('unavailable', 'The Clerk user list was not understood.');
    }
    return {
      users: list.map((entry) => this.toUser(entry)),
      totalCount: count?.success === true ? count.data.total_count : null,
    };
  }

  private toUser(value: unknown): ProviderUser {
    const parsed = UserSchema.safeParse(value);
    if (!parsed.success) {
      throw new IdentityError('unavailable', 'The Clerk user response was not understood.');
    }
    const user = parsed.data;
    const primary = user.email_addresses?.find((email) => email.id === user.primary_email_address_id);
    const name = [user.first_name, user.last_name].filter((part): part is string => typeof part === 'string' && part !== '').join(' ');
    return {
      id: user.id,
      name: name !== '' ? name : (user.username ?? 'Unnamed player'),
      banned: user.banned === true,
      locked: user.locked === true,
      primaryEmail:
        primary === undefined
          ? null
          : { address: primary.email_address, verified: primary.verification?.status === 'verified' },
      privateMetadata: user.private_metadata ?? {},
    };
  }

  private async getJson(path: string, signal: AbortSignal, missing: 'not_found' | 'unauthenticated' = 'unauthenticated'): Promise<unknown> {
    const response = await this.request(path, signal, { method: 'GET' }, missing);
    try {
      return (await response.json()) as unknown;
    } catch (error) {
      throw new IdentityError('unavailable', 'The Clerk response was not JSON.', { cause: error });
    }
  }

  private async request(
    path: string,
    signal: AbortSignal,
    init: { method: string; body?: string },
    missing: 'not_found' | 'unauthenticated' = 'unauthenticated',
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchFn(`${this.apiUrl}${path}`, {
        ...init,
        signal,
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      });
    } catch (error) {
      throw new IdentityError('unavailable', 'The Clerk API could not be reached.', { cause: error });
    }
    if (response.ok) {
      return response;
    }
    // A 404 is about the user or session. Our own credentials failing, rate limits, and 5xx are outages.
    if (response.status === 404) {
      throw new IdentityError(missing, 'The Clerk record was not found.');
    }
    throw new IdentityError('unavailable', `The Clerk API answered ${response.status}.`);
  }
}
