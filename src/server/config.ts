import net from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parsePort } from '../shared/port.js';
import { CONFIG_LIMITS, type AiModelOption } from '../shared/protocol.js';
import { parseTrustedProxies, type TrustedProxies } from './proxy.js';

export type Mode = 'development' | 'production';

export interface ServerConfig {
  port: number;
}

export interface CliOptions {
  mode: Mode;
  /** Absolute path to the built client directory. */
  clientDir: string;
}

/** A command-line problem. `setting` names the flag or argument at fault. */
export class CliConfigError extends Error {
  readonly setting: string;

  constructor(setting: string, message: string) {
    super(message);
    this.name = 'CliConfigError';
    this.setting = setting;
  }
}

const MODES: readonly Mode[] = ['development', 'production'];
const DEFAULT_MODE: Mode = 'development';
const DEFAULT_CLIENT_DIR = path.join('dist', 'client');

/**
 * Derives the server configuration from the supplied env object only.
 * Never reads process.env, so a test or caller controls every input.
 */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): ServerConfig {
  return { port: parsePort(env.PORT) };
}

/**
 * Parses server CLI flags. Never reads process.env, so NODE_ENV does not
 * change the mode. Throws CliConfigError for unknown or malformed arguments.
 * Error messages name the flag and omit argument values.
 */
export function parseCliArgs(argv: readonly string[], projectRoot: string): CliOptions {
  let values: { mode?: string; 'client-dir'?: string };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        mode: { type: 'string' },
        'client-dir': { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error: unknown) {
    throw toCliConfigError(error);
  }

  const mode = resolveMode(values.mode);
  const clientDir = resolveClientDir(values['client-dir'], projectRoot);
  return { mode, clientDir };
}

// ---------------------------------------------------------------------------
// Hosting (build/09 "Local and single-process production")
// ---------------------------------------------------------------------------

export interface HostingConfig {
  /** The address to bind. Development is always loopback. */
  host: string;
  /** Peers whose forwarded client addresses are believed. Empty by default. */
  trustedProxies: TrustedProxies;
  /** Time allowed for a graceful close before connections are destroyed. */
  shutdownTimeoutMs: number;
}

/** A hosting setting (`BIND_HOST` or `SHUTDOWN_TIMEOUT_MS`) is unusable. */
export class HostingConfigError extends Error {
  readonly setting: string;

  constructor(setting: string, message: string) {
    super(message);
    this.name = 'HostingConfigError';
    this.setting = setting;
  }
}

export const DEVELOPMENT_HOST = '127.0.0.1';
/** All interfaces: the default in production, so a container port mapping and a proxy can reach it. */
export const PRODUCTION_HOST = '0.0.0.0';
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;
const MIN_SHUTDOWN_TIMEOUT_MS = 1_000;
const MAX_SHUTDOWN_TIMEOUT_MS = 120_000;

/**
 * Reads the hosting settings from `env` only. In development the server always binds loopback and
 * ignores `BIND_HOST`. In production `BIND_HOST` (an IP literal) defaults to all interfaces.
 */
export function loadHostingConfig(env: Readonly<Record<string, string | undefined>>, mode: Mode): HostingConfig {
  const hostRaw = env.BIND_HOST?.trim() ?? '';
  let host = DEVELOPMENT_HOST;
  if (mode === 'production') {
    host = PRODUCTION_HOST;
    if (hostRaw !== '') {
      const bare = hostRaw.startsWith('[') && hostRaw.endsWith(']') ? hostRaw.slice(1, -1) : hostRaw;
      if (net.isIP(bare) === 0) {
        throw new HostingConfigError('BIND_HOST', `Invalid BIND_HOST value ${JSON.stringify(hostRaw.slice(0, 64))}: expected an IPv4 or IPv6 address such as 0.0.0.0 or ::.`);
      }
      host = bare;
    }
  }

  const shutdownTimeoutMs = readShutdownTimeout(env);
  return { host, trustedProxies: parseTrustedProxies(env.TRUSTED_PROXIES), shutdownTimeoutMs };
}

/**
 * `SHUTDOWN_TIMEOUT_MS`, default 10,000 ms. The relay worker reads only this hosting setting: it
 * binds no public port and trusts no forwarded header.
 */
export function readShutdownTimeout(env: Readonly<Record<string, string | undefined>>): number {
  const timeoutRaw = env.SHUTDOWN_TIMEOUT_MS?.trim() ?? '';
  if (timeoutRaw === '') {
    return DEFAULT_SHUTDOWN_TIMEOUT_MS;
  }
  const value = Number(timeoutRaw);
  if (!/^[0-9]{1,6}$/.test(timeoutRaw) || value < MIN_SHUTDOWN_TIMEOUT_MS || value > MAX_SHUTDOWN_TIMEOUT_MS) {
    throw new HostingConfigError(
      'SHUTDOWN_TIMEOUT_MS',
      `Invalid SHUTDOWN_TIMEOUT_MS value: expected whole milliseconds from ${MIN_SHUTDOWN_TIMEOUT_MS} to ${MAX_SHUTDOWN_TIMEOUT_MS}.`,
    );
  }
  return value;
}

function resolveMode(raw: string | undefined): Mode {
  if (raw === undefined) {
    return DEFAULT_MODE;
  }
  const match = MODES.find((mode) => mode === raw);
  if (match === undefined) {
    throw new CliConfigError(
      '--mode',
      `Invalid --mode value ${JSON.stringify(raw)}: expected development or production.`,
    );
  }
  return match;
}

function resolveClientDir(raw: string | undefined, projectRoot: string): string {
  if (raw === undefined) {
    return path.resolve(projectRoot, DEFAULT_CLIENT_DIR);
  }
  if (raw === '') {
    throw new CliConfigError('--client-dir', 'Missing value for --client-dir: expected a path.');
  }
  return path.resolve(projectRoot, raw);
}

function toCliConfigError(error: unknown): CliConfigError {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : '';
  const flag = /'(-{1,2}[A-Za-z][\w-]*)/.exec(message)?.[1] ?? 'argv';

  if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    return new CliConfigError(flag, `Unknown command-line option ${flag}.`);
  }
  if (code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
    return new CliConfigError(flag, `Missing value for ${flag}.`);
  }
  if (code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL') {
    return new CliConfigError(
      'argv',
      'Unexpected positional argument: the server accepts only --mode and --client-dir.',
    );
  }
  return new CliConfigError('argv', 'Invalid command-line arguments.');
}

// ---------------------------------------------------------------------------
// LLM providers and models (build/05 section 2.1 and 2.2, build/06 section 7)
// ---------------------------------------------------------------------------

export type ProviderName = 'grok' | 'openrouter' | 'claude' | 'mock';
export type LiveProvider = Exclude<ProviderName, 'mock'>;
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type IcebreakerEffort = 'low' | 'medium' | 'high';

/** How a provider key is sent. Anthropic accepts an API key or an auth token. */
export interface AnthropicCredential {
  kind: 'api-key' | 'bearer';
  value: string;
}

export interface LlmSettings {
  /** `live` when the AI seats use a model provider, else `mock`. */
  llmMode: 'live' | 'mock';
  agents: ProviderName;
  moderator: ProviderName;
  xaiKey: string | undefined;
  openrouterKey: string | undefined;
  anthropic: AnthropicCredential | undefined;
  grokModel: string;
  grokModeratorModel: string;
  xaiBaseUrl: string;
  openrouterModel: string;
  openrouterModeratorModel: string;
  openrouterBaseUrl: string;
  agentModel: string;
  agentEffort: Effort;
  moderatorModel: string;
  moderatorEffort: Effort;
  moderatorTimeoutMs: number;
  /** The OpenRouter question-writing model, or null when generation is off. */
  icebreakerModel: string | null;
  icebreakerEffort: IcebreakerEffort;
  icebreakerTimeoutMs: number;
}

/** The environment selects an unusable provider combination or value. The message has no secrets. */
export class LlmConfigError extends Error {
  constructor(problems: readonly string[]) {
    super(`Invalid LLM configuration: ${problems.join(' ')}`);
    this.name = 'LlmConfigError';
  }
}

export const DEFAULT_GROK_MODEL = 'grok-4.6';
export const DEFAULT_OPENROUTER_MODEL = 'deepseek/deepseek-v4.1-flash-1017';
export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5';
export const DEFAULT_ICEBREAKER_MODEL = 'openai/gpt-6.1-sol';

/** OpenRouter models offered in every lobby, in order. Only these receive a reasoning effort. */
export const OPENROUTER_MODELS: readonly { model: string; label: string }[] = Object.freeze([
  { model: 'deepseek/deepseek-v4.1-flash-1017', label: 'DeepSeek V4.1 Flash' },
  { model: '~z-ai/glm-flash-latest', label: 'GLM Flash (latest)' },
  { model: 'openai/gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { model: 'openai/gpt-6-luna', label: 'GPT-6 Luna' },
  { model: 'anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5' },
]);

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const ICEBREAKER_EFFORTS: readonly IcebreakerEffort[] = ['low', 'medium', 'high'];
const PROVIDER_CHOICES: readonly string[] = ['auto', 'grok', 'openrouter', 'claude', 'mock'];
const ICEBREAKER_OFF: readonly string[] = ['off', 'none', 'builtin'];

type Env = Readonly<Record<string, string | undefined>>;

function blank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** A base URL that carries an API key must be https, or http on a loopback host. */
function readBaseUrl(env: Env, name: string, fallback: string, problems: string[]): string {
  const raw = blank(env[name]) ?? fallback;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname))) {
      return raw.replace(/\/+$/, '');
    }
  } catch {
    // Reported below.
  }
  problems.push(`${name} must be an https URL.`);
  return fallback;
}

function readChoice<T extends string>(
  env: Env,
  name: string,
  allowed: readonly T[],
  fallback: T,
  problems: string[],
): T {
  const raw = blank(env[name])?.toLowerCase();
  if (raw === undefined) {
    return fallback;
  }
  const match = allowed.find((value) => value === raw);
  if (match === undefined) {
    problems.push(`${name} must be one of ${allowed.join(', ')}.`);
    return fallback;
  }
  return match;
}

function readMs(env: Env, name: string, fallback: number, problems: string[]): number {
  const raw = blank(env[name]);
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1_000 || value > 600_000) {
    problems.push(`${name} must be a whole number of milliseconds from 1000 to 600000.`);
    return fallback;
  }
  return value;
}

/**
 * Reads the provider settings from `env` only (never `process.env`). `LLM_MODE=mock` forces the
 * scripted AI and Narrator. An explicit provider without its key throws LlmConfigError.
 */
export function loadLlmSettings(env: Env): LlmSettings {
  const problems: string[] = [];
  const xaiKey = blank(env.XAI_API_KEY);
  const openrouterKey = blank(env.OPENROUTER_API_KEY);
  const anthropicApiKey = blank(env.ANTHROPIC_API_KEY);
  const anthropicToken = blank(env.ANTHROPIC_AUTH_TOKEN);
  const anthropic: AnthropicCredential | undefined =
    anthropicApiKey !== undefined
      ? { kind: 'api-key', value: anthropicApiKey }
      : anthropicToken !== undefined
        ? { kind: 'bearer', value: anthropicToken }
        : undefined;

  // Only mock forces the scripted AI. Any other value (or none) leaves provider selection to the keys.
  const mode = blank(env.LLM_MODE)?.toLowerCase() === 'mock' ? 'mock' : 'live';
  const agentChoice = readChoice(env, 'AGENT_PROVIDER', PROVIDER_CHOICES, 'auto', problems);
  const moderatorChoice = readChoice(env, 'MODERATOR_PROVIDER', PROVIDER_CHOICES, 'auto', problems);

  const hasKey = (provider: LiveProvider): boolean =>
    provider === 'grok' ? xaiKey !== undefined : provider === 'openrouter' ? openrouterKey !== undefined : anthropic !== undefined;
  const autoChoice = (): ProviderName =>
    xaiKey !== undefined ? 'grok' : openrouterKey !== undefined ? 'openrouter' : anthropic !== undefined ? 'claude' : 'mock';
  const KEY_NAMES: Record<LiveProvider, string> = {
    grok: 'XAI_API_KEY',
    openrouter: 'OPENROUTER_API_KEY',
    claude: 'ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN',
  };

  let agents: ProviderName = 'mock';
  let moderator: ProviderName = 'mock';
  if (mode !== 'mock') {
    agents = agentChoice === 'auto' ? autoChoice() : (agentChoice as ProviderName);
    moderator = moderatorChoice === 'auto' ? (agents === 'mock' ? autoChoice() : agents) : (moderatorChoice as ProviderName);
    for (const [role, provider, choice] of [
      ['agents', agents, agentChoice],
      ['narrator', moderator, moderatorChoice],
    ] as const) {
      if (choice !== 'auto' && provider !== 'mock' && !hasKey(provider)) {
        problems.push(`${role}: ${provider} requires ${KEY_NAMES[provider]}.`);
      }
    }
  }

  const grokModel = blank(env.GROK_MODEL) ?? DEFAULT_GROK_MODEL;
  const openrouterModel = blank(env.OPENROUTER_MODEL) ?? DEFAULT_OPENROUTER_MODEL;
  const icebreakerRaw = blank(env.ICEBREAKER_MODEL) ?? DEFAULT_ICEBREAKER_MODEL;
  const settings: LlmSettings = {
    llmMode: agents === 'mock' ? 'mock' : 'live',
    agents,
    moderator,
    xaiKey,
    openrouterKey,
    anthropic,
    grokModel,
    grokModeratorModel: blank(env.GROK_MODERATOR_MODEL) ?? grokModel,
    xaiBaseUrl: readBaseUrl(env, 'XAI_BASE_URL', 'https://api.x.ai/v1', problems),
    openrouterModel,
    openrouterModeratorModel: blank(env.OPENROUTER_MODERATOR_MODEL) ?? openrouterModel,
    openrouterBaseUrl: readBaseUrl(env, 'OPENROUTER_BASE_URL', 'https://openrouter.ai/api/v1', problems),
    agentModel: blank(env.AGENT_MODEL) ?? DEFAULT_CLAUDE_MODEL,
    agentEffort: readChoice(env, 'AGENT_EFFORT', EFFORTS, 'medium', problems),
    moderatorModel: blank(env.MODERATOR_MODEL) ?? DEFAULT_CLAUDE_MODEL,
    moderatorEffort: readChoice(env, 'MODERATOR_EFFORT', EFFORTS, 'low', problems),
    moderatorTimeoutMs: readMs(env, 'MODERATOR_TIMEOUT_MS', 30_000, problems),
    icebreakerModel: ICEBREAKER_OFF.includes(icebreakerRaw.toLowerCase()) ? null : icebreakerRaw,
    icebreakerEffort: readChoice(env, 'ICEBREAKER_EFFORT', ICEBREAKER_EFFORTS, 'high', problems),
    icebreakerTimeoutMs: readMs(env, 'ICEBREAKER_TIMEOUT_MS', 180_000, problems),
  };
  if (problems.length > 0) {
    throw new LlmConfigError(problems);
  }
  return settings;
}

/**
 * The lobby's model list (05 section 2.2): only for keys that are set, and empty when the AI
 * seats are scripted. Ids longer than the config limit are left out.
 */
export function aiModelOptions(settings: LlmSettings): AiModelOption[] {
  if (settings.agents === 'mock') {
    return [];
  }
  const options: AiModelOption[] = [];
  if (settings.xaiKey !== undefined) {
    options.push({ id: `grok:${settings.grokModel}`, label: `${settings.grokModel} (xAI)` });
  }
  if (settings.openrouterKey !== undefined) {
    for (const entry of OPENROUTER_MODELS) {
      options.push({ id: `openrouter:${entry.model}`, label: `${entry.label} (OpenRouter)` });
    }
    if (!OPENROUTER_MODELS.some((entry) => entry.model === settings.openrouterModel)) {
      options.push({
        id: `openrouter:${settings.openrouterModel}`,
        label: `${settings.openrouterModel} (OpenRouter)`,
      });
    }
  }
  if (settings.anthropic !== undefined) {
    options.push({ id: `claude:${settings.agentModel}`, label: `${settings.agentModel} (Anthropic)` });
  }
  return options.filter((option) => option.id.length <= CONFIG_LIMITS.aiModels.maxChars);
}

/** The preselected option: the agent provider's own model, else the first option, else null. */
export function defaultAiModelId(settings: LlmSettings): string | null {
  const options = aiModelOptions(settings);
  const own =
    settings.agents === 'grok'
      ? `grok:${settings.grokModel}`
      : settings.agents === 'openrouter'
        ? `openrouter:${settings.openrouterModel}`
        : settings.agents === 'claude'
          ? `claude:${settings.agentModel}`
          : null;
  if (own !== null && options.some((option) => option.id === own)) {
    return own;
  }
  return options[0]?.id ?? null;
}