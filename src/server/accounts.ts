// Account wiring: reads the account settings and builds the access service (build/09 "Environment
// contract"). Missing or invalid settings return `undefined`, and the server then fails closed:
// there is no anonymous mode, and a mock AI setting never changes that. Values are never echoed.

import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AccountsWiring } from './app.js';
import { AccessService, type SharedLock } from './access.js';
import { ClerkIdentityProvider } from './identity-clerk.js';
import { ResendNotifier } from './notifier-resend.js';
import type { Mode } from './config.js';
import { isLoopbackHostname, OriginPolicy } from './origin.js';
import { TicketStore, type SocketTicketStore } from './socket-tickets.js';

type Env = Readonly<Record<string, string | undefined>>;

/** Optional local file. Environment variables take precedence over it. */
export const ACCESS_CONFIG_FILE = 'game-access.config.json';

/** The sender of the owner email when APPROVAL_EMAIL_FROM is not set (the provider's shared test sender). */
export const DEFAULT_APPROVAL_EMAIL_FROM = 'unverifAId <onboarding@resend.dev>';

const FileSchema = z.strictObject({
  ownerEmail: z.string().optional(),
  appUrl: z.string().optional(),
});

const EmailSchema = z.email();

export interface AccountSettings {
  ownerEmail: string;
  /** APP_PUBLIC_URL as a URL string without a trailing slash, or null in development when unset. */
  appUrl: string | null;
  clerkSecretKey: string;
  clerkJwtKey: string | undefined;
  clerkApiUrl: string | undefined;
  resendApiKey: string | undefined;
  /** APPROVAL_EMAIL_FROM, or the provider's shared sender when it is not set. */
  approvalEmailFrom: string;
}

function blank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

/** Reads and validates `game-access.config.json`. A missing file is empty; an invalid one is refused. */
function readAccessFile(root: string | undefined): { ownerEmail?: string; appUrl?: string } | 'invalid' {
  if (root === undefined) {
    return {};
  }
  let text: string;
  try {
    text = fs.readFileSync(path.join(root, ACCESS_CONFIG_FILE), 'utf8');
  } catch {
    return {};
  }
  try {
    const parsed = FileSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      return 'invalid';
    }
    return {
      ...(parsed.data.ownerEmail === undefined ? {} : { ownerEmail: parsed.data.ownerEmail }),
      ...(parsed.data.appUrl === undefined ? {} : { appUrl: parsed.data.appUrl }),
    };
  } catch {
    return 'invalid';
  }
}

/**
 * A valid http(s) URL without credentials. HTTPS is required in production, except for a URL that
 * names this machine (localhost, 127.0.0.1, [::1]): that is a local run of the built app. Returns
 * null when refused.
 */
function parseAppUrl(value: string, mode: Mode): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }
  if (url.username !== '' || url.password !== '') {
    return null;
  }
  if (mode === 'production' && url.protocol !== 'https:' && !isLoopbackHostname(url.hostname)) {
    return null;
  }
  return url.href.replace(/\/+$/, '');
}

/**
 * Account settings from the environment, with `game-access.config.json` as a fallback for the owner
 * email and the public URL. Returns null when a required setting is missing or invalid.
 */
export function loadAccountSettings(env: Env, mode: Mode, projectRoot?: string): AccountSettings | null {
  const file = readAccessFile(projectRoot);
  if (file === 'invalid') {
    return null;
  }
  const ownerRaw = blank(env.GAME_OWNER_EMAIL) ?? blank(file.ownerEmail);
  const secretKey = blank(env.CLERK_SECRET_KEY);
  if (ownerRaw === undefined || secretKey === undefined) {
    return null;
  }
  const ownerEmail = ownerRaw.toLowerCase();
  if (!EmailSchema.safeParse(ownerEmail).success) {
    return null;
  }

  const appUrlRaw = blank(env.APP_PUBLIC_URL) ?? blank(file.appUrl);
  let appUrl: string | null = null;
  if (appUrlRaw !== undefined) {
    appUrl = parseAppUrl(appUrlRaw, mode);
    if (appUrl === null) {
      return null;
    }
  } else if (mode === 'production') {
    return null;
  }

  const apiUrlRaw = blank(env.CLERK_API_URL);
  let clerkApiUrl: string | undefined;
  if (apiUrlRaw !== undefined) {
    const parsed = parseAppUrl(apiUrlRaw, 'development');
    if (parsed === null) {
      return null;
    }
    clerkApiUrl = parsed;
  }

  return {
    ownerEmail,
    appUrl,
    clerkSecretKey: secretKey,
    clerkJwtKey: blank(env.CLERK_JWT_KEY),
    clerkApiUrl,
    resendApiKey: blank(env.RESEND_API_KEY),
    approvalEmailFrom: blank(env.APPROVAL_EMAIL_FROM) ?? DEFAULT_APPROVAL_EMAIL_FROM,
  };
}

export interface BuildAccountsOptions {
  env: Env;
  mode: Mode;
  projectRoot?: string;
  now?: () => number;
  fetch?: typeof fetch;
  /** Called after a committed denial. */
  onRevoked?: (userId: string) => void;
  /** Relay hosting: tickets shared by every gateway instance. Default: an in-memory store. */
  tickets?: SocketTicketStore;
  /** Relay hosting: per-user serialization shared by every gateway instance. */
  sharedLock?: SharedLock;
}

/** Builds the account wiring, or returns undefined so the server fails closed. */
export function buildAccounts(options: BuildAccountsOptions): AccountsWiring | undefined {
  const settings = loadAccountSettings(options.env, options.mode, options.projectRoot);
  if (settings === null) {
    return undefined;
  }
  const now = options.now ?? (() => Date.now());
  const origins = new OriginPolicy({ publicUrl: settings.appUrl, allowHostOrigin: options.mode === 'development' });
  let provider: ClerkIdentityProvider;
  try {
    provider = new ClerkIdentityProvider({
      secretKey: settings.clerkSecretKey,
      ...(settings.clerkApiUrl === undefined ? {} : { apiUrl: settings.clerkApiUrl }),
      ...(settings.clerkJwtKey === undefined ? {} : { jwtKey: settings.clerkJwtKey }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      now,
      isAuthorizedParty: (origin) => origins.isAuthorizedParty(origin),
    });
  } catch {
    return undefined;
  }
  // The owner email needs only the Resend key and the app URL (for the review link); the sender
  // defaults to the provider's shared one.
  const notifier =
    settings.resendApiKey !== undefined && settings.appUrl !== null
      ? new ResendNotifier({
          apiKey: settings.resendApiKey,
          from: settings.approvalEmailFrom,
          ownerEmail: settings.ownerEmail,
          appUrl: settings.appUrl,
          ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
        })
      : null;

  const tickets = options.tickets ?? new TicketStore({ now });
  const service = new AccessService({
    provider,
    notifier,
    ownerEmail: settings.ownerEmail,
    tickets,
    now,
    ...(options.onRevoked === undefined ? {} : { onRevoked: options.onRevoked }),
    ...(options.sharedLock === undefined ? {} : { sharedLock: options.sharedLock }),
  });
  return { service, tickets, origins };
}
