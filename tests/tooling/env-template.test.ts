import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// FND-ENV-01, FND-ENV-02, FND-ENV-03, FND-ENV-07: checks the Env_Template against the
// requirement. The checker is pure so contrasting in-memory templates run through the
// same code path as the real file.

const TEMPLATE_PATH = fileURLToPath(new URL('../../.env.example', import.meta.url));

type Classification = 'secret' | 'not secret';

interface ExpectedVariable {
  readonly name: string;
  readonly classification: Classification;
  readonly optional: boolean;
  readonly value: string;
}

// Foundation account settings, followed by the optional room and AI provider settings.
// Only VITE_CLERK_PUBLISHABLE_KEY is public to the browser; provider keys stay empty.
const EXPECTED: readonly ExpectedVariable[] = [
  { name: 'PORT', classification: 'not secret', optional: false, value: '3000' },
  { name: 'BIND_HOST', classification: 'not secret', optional: true, value: '' },
  { name: 'TRUSTED_PROXIES', classification: 'not secret', optional: true, value: '' },
  { name: 'SHUTDOWN_TIMEOUT_MS', classification: 'not secret', optional: true, value: '' },
  { name: 'VITE_CLERK_PUBLISHABLE_KEY', classification: 'not secret', optional: false, value: '' },
  { name: 'CLERK_SECRET_KEY', classification: 'secret', optional: false, value: '' },
  { name: 'GAME_OWNER_EMAIL', classification: 'secret', optional: false, value: '' },
  { name: 'APP_PUBLIC_URL', classification: 'secret', optional: false, value: '' },
  { name: 'CLERK_JWT_KEY', classification: 'not secret', optional: true, value: '' },
  { name: 'CLERK_API_URL', classification: 'not secret', optional: true, value: '' },
  { name: 'OPENROUTER_API_KEY', classification: 'secret', optional: true, value: '' },
  { name: 'XAI_API_KEY', classification: 'secret', optional: true, value: '' },
  { name: 'ANTHROPIC_API_KEY', classification: 'secret', optional: true, value: '' },
  { name: 'RESEND_API_KEY', classification: 'secret', optional: true, value: '' },
  { name: 'APPROVAL_EMAIL_FROM', classification: 'not secret', optional: true, value: '' },
  { name: 'LLM_MODE', classification: 'not secret', optional: true, value: '' },
  { name: 'ANTHROPIC_AUTH_TOKEN', classification: 'secret', optional: true, value: '' },
  { name: 'AGENT_PROVIDER', classification: 'not secret', optional: true, value: 'auto' },
  { name: 'MODERATOR_PROVIDER', classification: 'not secret', optional: true, value: 'auto' },
  { name: 'GROK_MODEL', classification: 'not secret', optional: true, value: 'grok-4.6' },
  { name: 'GROK_MODERATOR_MODEL', classification: 'not secret', optional: true, value: '' },
  { name: 'XAI_BASE_URL', classification: 'not secret', optional: true, value: 'https://api.x.ai/v1' },
  { name: 'OPENROUTER_MODEL', classification: 'not secret', optional: true, value: '' },
  { name: 'OPENROUTER_MODERATOR_MODEL', classification: 'not secret', optional: true, value: '' },
  { name: 'OPENROUTER_BASE_URL', classification: 'not secret', optional: true, value: 'https://openrouter.ai/api/v1' },
  { name: 'AGENT_MODEL', classification: 'not secret', optional: true, value: 'claude-opus-5' },
  { name: 'AGENT_EFFORT', classification: 'not secret', optional: true, value: 'medium' },
  { name: 'MODERATOR_MODEL', classification: 'not secret', optional: true, value: 'claude-opus-5' },
  { name: 'MODERATOR_EFFORT', classification: 'not secret', optional: true, value: 'low' },
  { name: 'MODERATOR_TIMEOUT_MS', classification: 'not secret', optional: true, value: '30000' },
  { name: 'ICEBREAKER_MODEL', classification: 'not secret', optional: true, value: 'openai/gpt-6.1-sol' },
  { name: 'ICEBREAKER_EFFORT', classification: 'not secret', optional: true, value: 'high' },
  { name: 'ICEBREAKER_TIMEOUT_MS', classification: 'not secret', optional: true, value: '180000' },
  { name: 'REDIS_URL', classification: 'secret', optional: true, value: '' },
];

const EXPECTED_NAMES = EXPECTED.map((variable) => variable.name);
const KNOWN_NAMES = new Set(EXPECTED_NAMES);

function checkHeader(header: string, problems: string[]): void {
  if (!/game-access\.config\.json/.test(header)) {
    problems.push('header comment does not mention game-access.config.json');
  }
  if (!/\bownerEmail\b/.test(header)) {
    problems.push('header comment does not mention ownerEmail');
  }
  if (!/\bappUrl\b/.test(header)) {
    problems.push('header comment does not mention appUrl');
  }
  // Matches on one line: "environment" and a precedence word must share a line.
  if (!/\benvironment\b[^\n]*\b(wins?|precedence|overrides?|is used)\b/i.test(header)) {
    problems.push('header comment does not state that environment variables take precedence');
  }
}

function checkComment(
  name: string,
  comment: string,
  expected: ExpectedVariable,
  problems: string[],
): void {
  const saysNotSecret = /\bnot secret\b/i.test(comment);
  const saysSecret = /\bsecret\b/i.test(comment.replace(/\bnot secret\b/gi, ''));
  if (saysNotSecret && saysSecret) {
    problems.push(`${name} comment says both "secret" and "not secret"`);
  } else if (!saysNotSecret && !saysSecret) {
    problems.push(`${name} comment does not say secret or not secret`);
  } else {
    const stated: Classification = saysNotSecret ? 'not secret' : 'secret';
    if (stated !== expected.classification) {
      problems.push(`${name} comment says "${stated}", expected "${expected.classification}"`);
    }
  }
  if (expected.optional && !/\boptional\b/i.test(comment)) {
    problems.push(`${name} comment does not say optional`);
  }
}

/** Returns one message per problem. An empty array means the template passes. */
function checkTemplate(text: string): string[] {
  const problems: string[] = [];
  if (text.includes('\r')) {
    problems.push('template contains CR characters; expected LF line endings');
  }

  const lines = text.split('\n');

  // Header: the comment lines at the top of the file, before the first blank line.
  const header: string[] = [];
  for (const line of lines) {
    if (!line.startsWith('#')) {
      break;
    }
    header.push(line);
  }
  checkHeader(header.join('\n'), problems);

  const occurrences = new Map<string, number>();
  const order: string[] = [];
  const viteNames: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line === '') {
      continue;
    }

    if (line.startsWith('#')) {
      const commented = /^#\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
      if (commented) {
        problems.push(`${commented[1]} is commented out; it needs an uncommented NAME=value line`);
      }
      continue;
    }

    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) {
      problems.push(`line ${index + 1} is neither a comment nor NAME=value: ${JSON.stringify(line)}`);
      continue;
    }
    const name = match[1] ?? '';
    const raw = match[2] ?? '';

    order.push(name);
    occurrences.set(name, (occurrences.get(name) ?? 0) + 1);
    if (name.startsWith('VITE_')) {
      viteNames.push(name);
    }

    const expected = EXPECTED.find((variable) => variable.name === name);
    if (!expected) {
      problems.push(`unexpected variable ${name} on line ${index + 1}`);
      continue;
    }

    if (raw !== expected.value) {
      problems.push(
        expected.value === ''
          ? `${name} has a value after "=": ${JSON.stringify(raw)}; it must be empty`
          : `${name} must be ${expected.value}, found ${JSON.stringify(raw)}`,
      );
    }

    const above = index > 0 ? lines[index - 1] : undefined;
    if (above === undefined || !above.startsWith('#')) {
      problems.push(`${name} has no comment line directly above it`);
    } else {
      checkComment(name, above, expected, problems);
    }
  }

  for (const expected of EXPECTED) {
    const count = occurrences.get(expected.name) ?? 0;
    if (count === 0) {
      problems.push(`${expected.name} is missing as an uncommented NAME=value line`);
    } else if (count > 1) {
      problems.push(`${expected.name} appears ${count} times; it must appear once`);
    }
  }

  const knownInOrder = order.filter((name) => KNOWN_NAMES.has(name));
  if (knownInOrder.join(' ') !== EXPECTED_NAMES.join(' ')) {
    problems.push(
      `variables are out of order; expected ${EXPECTED_NAMES.join(', ')}, found ${knownInOrder.join(', ')}`,
    );
  }

  if (viteNames.length !== 1) {
    problems.push(
      `expected exactly one VITE_ name, found ${viteNames.length}: ${viteNames.join(', ')}`,
    );
  }

  return problems;
}

function replaceOnce(text: string, from: string, to: string): string {
  const first = text.indexOf(from);
  if (first === -1 || text.indexOf(from, first + 1) !== -1) {
    throw new Error(`mutation target must occur exactly once: ${JSON.stringify(from)}`);
  }
  return text.slice(0, first) + to + text.slice(first + from.length);
}

const REAL_TEXT = readFileSync(TEMPLATE_PATH, 'utf8');

interface Contrast {
  readonly label: string;
  readonly mutate: (text: string) => string;
  readonly problem: string;
}

const CONTRASTS: readonly Contrast[] = [
  {
    label: 'filled secret CLERK_SECRET_KEY=sk_test_x',
    mutate: (text) => replaceOnce(text, 'CLERK_SECRET_KEY=\n', 'CLERK_SECRET_KEY=sk_test_x\n'),
    problem: 'CLERK_SECRET_KEY has a value after "="',
  },
  {
    label: 'trailing space after GAME_OWNER_EMAIL=',
    mutate: (text) => replaceOnce(text, 'GAME_OWNER_EMAIL=\n', 'GAME_OWNER_EMAIL= \n'),
    problem: 'GAME_OWNER_EMAIL has a value after "="',
  },
  {
    label: 'quoted empty APP_PUBLIC_URL=""',
    mutate: (text) => replaceOnce(text, 'APP_PUBLIC_URL=\n', 'APP_PUBLIC_URL=""\n'),
    problem: 'APP_PUBLIC_URL has a value after "="',
  },
  {
    label: 'duplicated XAI_API_KEY',
    mutate: (text) => replaceOnce(text, 'XAI_API_KEY=\n', 'XAI_API_KEY=\nXAI_API_KEY=\n'),
    problem: 'XAI_API_KEY appears 2 times',
  },
  {
    label: 'missing ANTHROPIC_API_KEY line',
    mutate: (text) => replaceOnce(text, 'ANTHROPIC_API_KEY=\n', ''),
    problem: 'ANTHROPIC_API_KEY is missing as an uncommented NAME=value line',
  },
  {
    label: 'RESEND_API_KEY commented out',
    mutate: (text) => replaceOnce(text, 'RESEND_API_KEY=\n', '# RESEND_API_KEY=\n'),
    problem: 'RESEND_API_KEY is commented out',
  },
  {
    label: 'comment removed above GAME_OWNER_EMAIL',
    mutate: (text) =>
      replaceOnce(
        text,
        '# Email address of the game owner, read by the server only (secret).\nGAME_OWNER_EMAIL=',
        'GAME_OWNER_EMAIL=',
      ),
    problem: 'GAME_OWNER_EMAIL has no comment line directly above it',
  },
  {
    label: 'blank line between APP_PUBLIC_URL comment and variable',
    mutate: (text) =>
      replaceOnce(
        text,
        'read by the server only (secret).\nAPP_PUBLIC_URL=',
        'read by the server only (secret).\n\nAPP_PUBLIC_URL=',
      ),
    problem: 'APP_PUBLIC_URL has no comment line directly above it',
  },
  {
    label: 'OPENROUTER_API_KEY comment without optional',
    mutate: (text) =>
      replaceOnce(
        text,
        '# OpenRouter API key for LLM calls (secret, optional).',
        '# OpenRouter API key for LLM calls (secret).',
      ),
    problem: 'OPENROUTER_API_KEY comment does not say optional',
  },
  {
    label: 'comment above CLERK_SECRET_KEY says not secret',
    mutate: (text) =>
      replaceOnce(
        text,
        '# Clerk secret key for server-side authentication (secret).',
        '# Clerk key for server-side authentication (not secret).',
      ),
    problem: 'CLERK_SECRET_KEY comment says "not secret", expected "secret"',
  },
  {
    label: 'comment above CLERK_SECRET_KEY has no classification',
    mutate: (text) =>
      replaceOnce(
        text,
        '# Clerk secret key for server-side authentication (secret).',
        '# Clerk key for server-side authentication.',
      ),
    problem: 'CLERK_SECRET_KEY comment does not say secret or not secret',
  },
  {
    label: 'second VITE_ name',
    mutate: (text) =>
      replaceOnce(
        text,
        'RESEND_API_KEY=\n',
        'RESEND_API_KEY=\n# Extra public value (not secret).\nVITE_EXTRA=\n',
      ),
    problem: 'expected exactly one VITE_ name, found 2',
  },
  {
    label: 'PORT=8080',
    mutate: (text) => replaceOnce(text, 'PORT=3000\n', 'PORT=8080\n'),
    problem: 'PORT must be 3000, found "8080"',
  },
  {
    label: 'header without appUrl',
    mutate: (text) =>
      replaceOnce(text, 'and appUrl (for APP_PUBLIC_URL).', 'and base URL (for APP_PUBLIC_URL).'),
    problem: 'header comment does not mention appUrl',
  },
  {
    label: 'header without environment precedence',
    mutate: (text) =>
      replaceOnce(text, 'the environment variable value is used.', 'the value is used.'),
    problem: 'header comment does not state that environment variables take precedence',
  },
  {
    label: 'variables swapped out of design order',
    mutate: (text) =>
      replaceOnce(
        text,
        '# Clerk secret key for server-side authentication (secret).\nCLERK_SECRET_KEY=\n' +
          '# Email address of the game owner, read by the server only (secret).\nGAME_OWNER_EMAIL=\n',
        '# Email address of the game owner, read by the server only (secret).\nGAME_OWNER_EMAIL=\n' +
          '# Clerk secret key for server-side authentication (secret).\nCLERK_SECRET_KEY=\n',
      ),
    problem: 'variables are out of order',
  },
  {
    label: 'CRLF line endings',
    mutate: (text) => text.replace(/\n/g, '\r\n'),
    problem: 'template contains CR characters',
  },
];

describe('.env.example template (FND-ENV-01, FND-ENV-02, FND-ENV-03, FND-ENV-07)', () => {
  it('FND-ENV-01, FND-ENV-02, FND-ENV-03, FND-ENV-07: the real .env.example has no problems', () => {
    expect(checkTemplate(REAL_TEXT)).toEqual([]);
  });

  it('FND-ENV-02: an in-memory template with a filled secret fails the same checker', () => {
    const template = replaceOnce(REAL_TEXT, 'CLERK_SECRET_KEY=\n', 'CLERK_SECRET_KEY=sk_test_x\n');
    const problems = checkTemplate(template);
    expect(problems).not.toEqual([]);
    expect(problems.join('\n')).toContain('CLERK_SECRET_KEY has a value after "="');
  });

  it.each(CONTRASTS)('contrasting template fails: $label', ({ mutate, problem }) => {
    const problems = checkTemplate(mutate(REAL_TEXT));
    expect(problems).not.toEqual([]);
    expect(problems.join('\n')).toContain(problem);
  });
});
