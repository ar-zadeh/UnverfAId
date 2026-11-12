import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanChildEnv } from './env.js';

// This file lives in <root>/tests/helpers, so the Project root is two levels up.
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const DEFAULT_TIMEOUT_MS = 10_000;

export interface SpawnOptions {
  /** Extra variables added on top of the clean child environment. */
  env?: Record<string, string>;
  /** Kill the process tree after this many milliseconds. */
  timeoutMs?: number;
  /** Working directory. Defaults to the Project root. */
  cwd?: string;
}

export interface SpawnResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function killTree(pid: number | undefined, child: { kill(signal: NodeJS.Signals): boolean }): void {
  if (process.platform === 'win32' && pid !== undefined) {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  child.kill('SIGKILL');
}

/**
 * Runs `command` with `shell: false` in a clean environment and captures its
 * output. Callers that need `npm` or `npx` pass `process.execPath` and the
 * package's JS entry, because Windows `.cmd` shims cannot run without a shell.
 */
export function spawnCommand(
  command: string,
  args: readonly string[],
  options: SpawnOptions = {},
): Promise<SpawnResult> {
  const { env, timeoutMs = DEFAULT_TIMEOUT_MS, cwd = PROJECT_ROOT } = options;

  return new Promise<SpawnResult>((resolve, reject) => {
    const child = spawn(command, [...args], {
      cwd,
      env: cleanChildEnv(env),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid, child);
    }, timeoutMs);

    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        timedOut,
      });
    });
  });
}

/**
 * Runs the server entry `src/server/index.ts` through `tsx` with the current
 * Node binary. Used by later server tests; the entry file does not exist yet.
 */
export function spawnEntry(
  args: readonly string[],
  options: Omit<SpawnOptions, 'cwd'> = {},
): Promise<SpawnResult> {
  return spawnCommand(
    process.execPath,
    ['--import', 'tsx', 'src/server/index.ts', ...args],
    options,
  );
}
