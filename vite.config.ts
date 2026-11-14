import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type ProxyOptions, type UserConfig } from 'vite';
import { applyEnvFile, readEnvFile } from './src/server/env.js';
import { parsePort } from './src/shared/port.js';

const PROJECT_ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const CLIENT_ROOT = path.resolve(PROJECT_ROOT, 'src', 'client');
const CLIENT_OUT_DIR = path.resolve(PROJECT_ROOT, 'dist', 'client');

/** The fixed dev server port. Vite never moves to another port (FND-DEV-06, FND-SCRIPT-13). */
const DEV_SERVER_PORT = 5173;

/**
 * Regular-expression proxy keys so that only `/api`, `/api/...`, `/api?...`
 * and `/ws` prefixes match. `/apix`, `/wsx`, and `/health` stay with Vite (FND-DEV-01..03).
 */
export const API_PROXY_PATTERN = '^/api(?:[/?]|$)';
export const WS_PROXY_PATTERN = '^/ws(?:[/?]|$)';

type EnvRecord = Record<string, string | undefined>;

/**
 * Resolves the Port_Setting for the dev server. Uses the same precedence as the
 * server: a value in processEnv wins over fileEnv. Does not mutate either input
 * and does not read process.env. Throws PortConfigError for a rejected value.
 */
export function resolveDevPort(
  processEnv: EnvRecord,
  fileEnv: Record<string, string> | undefined,
): number {
  return parsePort(applyEnvFile({ ...processEnv }, fileEnv).PORT);
}

/**
 * Builds the Vite configuration from supplied environment values. PORT is read
 * only for `serve`, so `build` never depends on it (FND-ENV-06).
 */
export function createViteConfig(
  command: 'serve' | 'build',
  processEnv: EnvRecord,
  fileEnv: Record<string, string> | undefined,
): UserConfig {
  const shared: UserConfig = {
    root: CLIENT_ROOT,
    envDir: PROJECT_ROOT,
    envPrefix: 'VITE_',
    // The supplied models, textures, and credits are served from src/client/public (restored by
    // `npm run assets:restore`, which `dev` and `build` run first when build/assets is present). A missing
    // folder is not an error: the scene falls back to procedural figures and flat surfaces.
    publicDir: path.resolve(CLIENT_ROOT, 'public'),
    build: {
      outDir: CLIENT_OUT_DIR,
      emptyOutDir: true,
      sourcemap: false,
      // Three.js is most of the one client chunk; the 3D table is the game, so splitting would only delay it.
      chunkSizeWarningLimit: 1500,
    },
  };

  if (command === 'build') {
    return shared;
  }

  const target = `http://localhost:${resolveDevPort(processEnv, fileEnv)}`;
  const apiProxy: ProxyOptions = { target, changeOrigin: false };
  const wsProxy: ProxyOptions = { target, changeOrigin: false, ws: true };

  return {
    ...shared,
    server: {
      port: DEV_SERVER_PORT,
      strictPort: true,
      host: 'localhost',
      proxy: {
        [API_PROXY_PATTERN]: apiProxy,
        [WS_PROXY_PATTERN]: wsProxy,
      },
    },
  };
}

export default defineConfig(({ command }) =>
  createViteConfig(
    command,
    process.env,
    command === 'serve' ? readEnvFile(path.join(PROJECT_ROOT, '.env')) : undefined,
  ),
);
