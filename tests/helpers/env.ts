import { randomBytes } from 'node:crypto';

/** Every name in the Env_Template (`.env.example`), in template order. */
export const ENV_TEMPLATE_NAMES = [
  'PORT',
  'BIND_HOST',
  'TRUSTED_PROXIES',
  'SHUTDOWN_TIMEOUT_MS',
  'VITE_CLERK_PUBLISHABLE_KEY',
  'CLERK_SECRET_KEY',
  'GAME_OWNER_EMAIL',
  'APP_PUBLIC_URL',
  'CLERK_JWT_KEY',
  'CLERK_API_URL',
  'OPENROUTER_API_KEY',
  'XAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'RESEND_API_KEY',
  'APPROVAL_EMAIL_FROM',
  'LLM_MODE',
  'ANTHROPIC_AUTH_TOKEN',
  'AGENT_PROVIDER',
  'MODERATOR_PROVIDER',
  'GROK_MODEL',
  'GROK_MODERATOR_MODEL',
  'XAI_BASE_URL',
  'OPENROUTER_MODEL',
  'OPENROUTER_MODERATOR_MODEL',
  'OPENROUTER_BASE_URL',
  'AGENT_MODEL',
  'AGENT_EFFORT',
  'MODERATOR_MODEL',
  'MODERATOR_EFFORT',
  'MODERATOR_TIMEOUT_MS',
  'ICEBREAKER_MODEL',
  'ICEBREAKER_EFFORT',
  'ICEBREAKER_TIMEOUT_MS',
  'REDIS_URL',
] as const;

/** Credentials and private account settings used by the sentinel leak checks. */
export const SECRET_VARIABLE_NAMES = [
  'CLERK_SECRET_KEY',
  'GAME_OWNER_EMAIL',
  'APP_PUBLIC_URL',
  'OPENROUTER_API_KEY',
  'XAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'RESEND_API_KEY',
  'REDIS_URL',
] as const;

const LABEL_PATTERN = /^[A-Za-z0-9_]+$/;
const MIN_SENTINEL_LENGTH = 16;

/**
 * Returns `sentinel_<label>_<token>`, where `<token>` is `length` random
 * base64url characters from `node:crypto`. The result is at least 16 characters.
 */
export function makeSentinel(label: string, length = 24): string {
  if (!LABEL_PATTERN.test(label)) {
    throw new RangeError('sentinel label must match [A-Za-z0-9_]+');
  }
  if (!Number.isInteger(length) || length < MIN_SENTINEL_LENGTH) {
    throw new RangeError(`sentinel length must be an integer of at least ${MIN_SENTINEL_LENGTH}`);
  }
  const bytes = randomBytes(Math.ceil((length * 3) / 4));
  const token = bytes.toString('base64url').slice(0, length);
  return `sentinel_${label}_${token}`;
}

const IS_WINDOWS = process.platform === 'win32';

function normalizeName(name: string): string {
  return IS_WINDOWS ? name.toUpperCase() : name;
}

const BLOCKED_NAMES = new Set(ENV_TEMPLATE_NAMES.map(normalizeName));

function isBlocked(key: string): boolean {
  const name = normalizeName(key);
  return (
    name.startsWith('VITEST') ||
    name.startsWith('VITE_') ||
    name === 'NODE_OPTIONS' ||
    BLOCKED_NAMES.has(name)
  );
}

/**
 * Copy of `process.env` without `VITEST*`, `VITE_*`, `NODE_OPTIONS`, and every
 * Env_Template name (case-insensitive on Windows), plus `extra`. Values in
 * `extra` are added after filtering, so they reach the child unchanged.
 */
export function cleanChildEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || isBlocked(key)) {
      continue;
    }
    env[key] = value;
  }
  return { ...env, ...extra };
}
