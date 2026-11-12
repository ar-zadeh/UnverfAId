import path from 'node:path';
import { parseArgs } from 'node:util';
import { parsePort } from '../shared/port.js';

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
