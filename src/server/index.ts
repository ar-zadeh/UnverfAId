import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAccounts } from './accounts.js';
import { CLOSE_CODES } from '../shared/access.js';
import { LlmConfigError, loadConfig, loadLlmSettings, parseCliArgs } from './config.js';
import { buildLlmRuntimeOptions } from './llm.js';
import { Runtime } from './runtime.js';
import { applyEnvFile, readEnvFile } from './env.js';
import { assertClientBuild, createServer, ListenError, MissingBuildError, type ServerHandle } from './server.js';
import { PortConfigError } from '../shared/port.js';

// This file lives in <root>/src/server, so the Project root is two levels up.
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Collapses a message to one line so each diagnostic is exactly one stderr line. */
function oneLine(text: string): string {
  return text.replace(/\s*\r?\n\s*/g, ' ');
}

/** Maps a startup failure to its diagnostic. Only a rejected PORT value is echoed. */
function describeStartupError(error: unknown): string {
  if (error instanceof PortConfigError || error instanceof MissingBuildError || error instanceof LlmConfigError) {
    return oneLine(error.message);
  }
  if (error instanceof ListenError && error.code === 'EADDRINUSE') {
    return oneLine(error.message);
  }
  const detail = error instanceof Error ? error.message : 'unknown error';
  return oneLine(`Server failed to start: ${detail}`);
}

function reportStartupError(error: unknown): void {
  process.stderr.write(`${describeStartupError(error)}\n`);
  process.exitCode = 1;
}

/**
 * Registers the only SIGINT and SIGTERM handlers in the server. The first signal
 * starts `close()`. Later signals reuse that promise. Exit code 0 means a normal
 * close, and 1 means the close was forced or failed.
 */
function installSignalHandlers(handle: ServerHandle): void {
  let shutdown: Promise<number> | undefined;

  const stop = (): Promise<number> => {
    shutdown ??= handle.close().then(
      ({ forced }) => (forced ? 1 : 0),
      (error: unknown) => {
        const detail = error instanceof Error ? error.message : 'unknown error';
        process.stderr.write(`${oneLine(`Server failed to stop: ${detail}`)}\n`);
        return 1;
      },
    );
    return shutdown;
  };

  const onSignal = (): void => {
    void stop().then((code) => {
      process.exit(code);
    });
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
}

async function main(): Promise<void> {
  let handle: ServerHandle | undefined;
  try {
    applyEnvFile(process.env, readEnvFile(path.join(PROJECT_ROOT, '.env')));
    const cli = parseCliArgs(process.argv.slice(2), PROJECT_ROOT);
    const config = loadConfig(process.env);
    if (cli.mode === 'production') {
      assertClientBuild(cli.clientDir);
    }
    // Provider settings choose the scripted or the live AI. An explicit provider without its key
    // stops startup here, before the port is bound.
    const llm = loadLlmSettings(process.env);
    // Accounts are required for every game. Missing or invalid account settings leave `accounts`
    // undefined, and the server then refuses sockets and answers 503 on /api/auth. LLM_MODE=mock
    // never bypasses this.
    const accounts = buildAccounts({
      env: process.env,
      mode: cli.mode,
      projectRoot: PROJECT_ROOT,
      onRevoked: (userId) => {
        handle?.runtime?.closeUser(userId, CLOSE_CODES.authRequired, 'Sign-in or approval required');
      },
    });
    handle = createServer({
      mode: cli.mode,
      clientDir: cli.clientDir,
      accounts,
      createRuntime: () =>
        new Runtime(
          buildLlmRuntimeOptions(llm, {
            log: (line) => {
              process.stderr.write(`[llm] ${oneLine(line)}\n`);
            },
          }),
        ),
    });
    const bound = await handle.listen(config.port);
    process.stdout.write(
      `AI Against Humanity server listening on port ${bound.port} (${cli.mode})\n`,
    );
  } catch (error: unknown) {
    reportStartupError(error);
    return;
  }
  installSignalHandlers(handle);
}

void main();
