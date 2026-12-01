// Vercel relay hosting: static checks on vercel.json, the Function entry, the worker image, and the
// upload allow-list. They read files only; nothing is deployed or built.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RELAY_LIMITS, RELAY_PREFIX, relayKeys } from '../../src/server/relay-protocol.js';
import { CLIENT_ROUTES } from '../../src/server/app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');

interface VercelJson {
  framework: string;
  buildCommand: string;
  outputDirectory: string;
  regions: string[];
  functions: Record<string, { maxDuration: number }>;
  rewrites: { source: string; destination: string }[];
  daemons: Record<string, Record<string, unknown>>;
}

const vercel = JSON.parse(read('vercel.json')) as VercelJson;

describe('vercel.json', () => {
  it('builds the client with npm run build into dist/client and runs one gateway Function for 300 seconds', () => {
    expect(vercel.framework).toBe('vite');
    expect(vercel.buildCommand).toBe('npm run build');
    expect(vercel.outputDirectory).toBe('dist/client');
    expect(vercel.functions).toEqual({ 'api/server.ts': { maxDuration: 300 } });
  });

  it('routes the account endpoints, health, readiness, and the socket to the Function, and the client routes to index.html', () => {
    const routes = Object.fromEntries(vercel.rewrites.map((rewrite) => [rewrite.source, rewrite.destination]));
    expect(routes['/api/auth/:path*']).toBe('/api/server');
    expect(routes['/health']).toBe('/api/server');
    expect(routes['/ready']).toBe('/api/server');
    expect(routes['/ws']).toBe('/api/server');
    for (const route of CLIENT_ROUTES.filter((entry) => entry !== '/')) {
      expect(routes[route], route).toBe('/index.html');
    }
  });

  it('refreshes relayed sockets well before the Function limit', () => {
    const maxMs = (vercel.functions['api/server.ts']?.maxDuration ?? 0) * 1000;
    expect(RELAY_LIMITS.refreshMs).toBeLessThanOrEqual(maxMs - 20_000);
  });

  it('keeps every relay key under aah:v2:, apart from the older aah:v1: deployment in the same Redis', () => {
    expect(RELAY_PREFIX).toBe('aah:v2:');
    const keys = relayKeys();
    for (const key of [keys.commands, keys.worker, keys.gateway('gw'), keys.ticket('t'), keys.lock('access:user_x')]) {
      expect(key.startsWith('aah:v2:'), key).toBe(true);
      expect(key.startsWith('aah:v1:'), key).toBe(false);
    }
    expect(keys.worker).toBe('aah:v2:worker');
    expect(keys.commands).toBe('aah:v2:commands');
  });

  it('runs exactly one worker daemon from Dockerfile.worker with the verified field names, probed on 8081', () => {
    const names = Object.keys(vercel.daemons);
    expect(names).toEqual(['game-worker']);
    const daemon = vercel.daemons['game-worker'] ?? {};
    expect(Object.keys(daemon).sort()).toEqual(
      ['entrypoint', 'instances', 'livenessProbe', 'resources', 'root', 'terminationGracePeriodSeconds'].sort(),
    );
    expect(daemon.entrypoint).toBe('Dockerfile.worker');
    const instances = daemon.instances as Record<string, number>;
    expect(Object.values(instances)).toEqual([1]);
    expect(Object.keys(instances)).toEqual(vercel.regions);
    expect(daemon.livenessProbe).toMatchObject({ httpGet: { port: 8081, path: '/health' } });
    expect(read('src/server/worker.ts')).toMatch(/WORKER_HEALTH_PORT = 8081;/);
  });
});

describe('Function entry', () => {
  it('api/server.ts re-exports the gateway server with an explicit .js extension', () => {
    expect(read('api/server.ts')).toMatch(/^export \{ default \} from '\.\.\/src\/server\/vercel\.js';$/m);
    expect(read('src/server/vercel.ts')).toMatch(/export default server;/);
  });

  it('every relative import in the Function, server, and shared code ends with .js', () => {
    const files = ['api/server.ts', ...listTs('src/server'), ...listTs('src/shared')];
    const relative = /\bfrom\s+'(\.{1,2}\/[^']+)'/g;
    for (const file of files) {
      for (const match of read(file).matchAll(relative)) {
        expect(match[1], `${file}: ${match[1]}`).toMatch(/\.js$/);
      }
    }
  });
});

describe('Dockerfile.worker', () => {
  const dockerfile = read('Dockerfile.worker');

  it('uses Node 24, installs production dependencies from the lockfile, and runs the worker as the node user', () => {
    expect(dockerfile).toMatch(/^ARG NODE_IMAGE=node:24-[a-z-]*slim$/m);
    expect(dockerfile).toMatch(/npm ci --omit=dev/);
    expect(dockerfile).toMatch(/^USER node$/m);
    expect(dockerfile).toMatch(/^CMD \["node", "--import", "tsx", "src\/server\/worker\.ts"\]$/m);
    expect(dockerfile).toMatch(/^EXPOSE 8081$/m);
  });

  it('copies only the package files, TypeScript settings, and the server and shared code', () => {
    const copies = [...dockerfile.matchAll(/^COPY\s+(.*)$/gm)].map((match) => match[1]?.trim());
    expect(copies).toEqual(['package.json package-lock.json ./', 'tsconfig.json tsconfig.server.json ./', 'src/server ./src/server', 'src/shared ./src/shared']);
    expect(dockerfile).not.toMatch(/CLERK_SECRET_KEY|RESEND_API_KEY|ANTHROPIC|XAI_API_KEY|OPENROUTER_API_KEY|REDIS_URL=/);
  });

  it('the worker reads no data file at run time', () => {
    for (const file of listTs('src/server')) {
      if (['accounts.ts', 'env.ts', 'app.ts', 'server.ts'].includes(path.basename(file))) {
        continue;
      }
      expect(read(file), file).not.toMatch(/readFileSync|readFile\(/);
    }
  });
});

describe('.vercelignore', () => {
  const lines = read('.vercelignore')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));

  it('denies everything first and re-allows only the build, Function, and worker inputs', () => {
    expect(lines[0]).toBe('/*');
    const allowed = lines.filter((line) => line.startsWith('!')).sort();
    expect(allowed).toEqual(
      [
        '!/.dockerignore',
        '!/Dockerfile.worker',
        '!/api',
        '!/build',
        '!/build/assets',
        '!/build/assets/SHA256SUMS.txt',
        '!/build/assets/runtime',
        '!/package-lock.json',
        '!/package.json',
        '!/scripts',
        '!/scripts/restore-assets.mjs',
        '!/src',
        '!/tsconfig.client.json',
        '!/tsconfig.json',
        '!/tsconfig.server.json',
        '!/vercel.json',
        '!/vite.config.ts',
      ].sort(),
    );
  });

  it('keeps secrets, tests, agent files, local media copies, and authoring art out', () => {
    for (const excluded of [
      '/build/*',
      '/build/assets/*',
      '/scripts/*',
      '/src/client/assets',
      '/src/client/public/models',
      '/src/client/public/textures',
      '/src/client/public/cards',
      '/src/client/public/modes',
      '/src/client/public/voice-credits.txt',
      '**/.env',
      '**/.env.*',
      '**/game-access.config.json',
      '**/node_modules',
      '**/.git',
      '**/.vercel',
      '**/.kiro',
      '**/.tmp',
      '**/tests',
      '**/*.test.ts',
      '**/*.blend',
    ]) {
      expect(lines, excluded).toContain(excluded);
    }
  });

  it('the restore step lists every client asset the client source references', () => {
    // The Vercel build has only build/assets/runtime: a referenced file missing there would 404.
    const sums = read('build/assets/SHA256SUMS.txt');
    for (const file of ['practice-room.jpg', 'theme-preview-room.jpg', 'menu-room.png', 'logo.png', 'logo-icon.png']) {
      expect(sums, file).toContain(`runtime/client-assets/${file}`);
      expect(fs.existsSync(path.join(ROOT, 'build', 'assets', 'runtime', 'client-assets', file)), file).toBe(true);
    }
  });
});

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTs(relative));
    } else if (entry.name.endsWith('.ts')) {
      out.push(relative);
    }
  }
  return out;
}
