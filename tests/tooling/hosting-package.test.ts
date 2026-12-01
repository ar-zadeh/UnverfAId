// 07-hosting: static checks on the deployment package. They read files only and need no Docker.
// The image itself was built and smoke-tested separately (see DEPLOYMENT.md "Verify the image").
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');

interface PackageJson {
  engines: { node: string };
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
}
const pkg = JSON.parse(read('package.json')) as PackageJson;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sourceFiles(relative));
    } else if (entry.name.endsWith('.ts')) {
      out.push(relative);
    }
  }
  return out;
}

/** Package names imported by the server and shared code, which the runtime image must install. */
function importedPackages(): Set<string> {
  const packages = new Set<string>();
  const patterns = [
    /^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/gm,
    /^\s*import\s*['"]([^'"]+)['"]/gm,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  const packageName = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*(\/.*)?$/;
  for (const file of [...sourceFiles('src/server'), ...sourceFiles('src/shared')]) {
    const text = read(file);
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const specifier = match[1] ?? '';
        if (specifier.startsWith('.') || specifier.startsWith('node:') || builtinModules.includes(specifier) || !packageName.test(specifier)) {
          continue;
        }
        const parts = specifier.split('/');
        packages.add(specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier));
      }
    }
  }
  return packages;
}

describe('runtime dependencies', () => {
  it('lists every package the server and shared code import under dependencies', () => {
    const imported = importedPackages();
    expect([...imported].length).toBeGreaterThan(0);
    for (const name of imported) {
      expect(pkg.dependencies[name], `${name} must be a runtime dependency`).toBeDefined();
    }
  });

  it('runs the server through tsx, so tsx is a runtime dependency and not a development one', () => {
    expect(pkg.scripts.start).toContain('--import tsx');
    expect(pkg.scripts.start).toContain('--mode=production');
    expect(pkg.dependencies.tsx).toBeDefined();
    expect(pkg.devDependencies.tsx).toBeUndefined();
  });

  it('keeps build-only packages out of the runtime install', () => {
    for (const name of ['vite', 'vitest', 'typescript', 'concurrently', 'happy-dom', 'three', 'fast-check', 'light-my-request']) {
      expect(pkg.dependencies[name], name).toBeUndefined();
    }
  });

  it('targets Node 24', () => {
    expect(pkg.engines.node).toMatch(/24/);
    expect(read('Dockerfile')).toMatch(/^ARG NODE_IMAGE=node:24-/m);
  });
});

describe('Dockerfile', () => {
  const dockerfile = read('Dockerfile');
  const runtime = dockerfile.slice(dockerfile.indexOf('AS runtime'));

  it('installs dependencies inside the image from the lockfile, production only for the runtime', () => {
    expect(dockerfile).toMatch(/npm ci --omit=dev/);
    expect(dockerfile).toMatch(/COPY package\.json package-lock\.json/);
    expect(dockerfile).not.toMatch(/COPY\s+(--\S+\s+)*node_modules/);
    expect(dockerfile).not.toMatch(/COPY\s+(--\S+\s+)*\.\s/);
  });

  it('copies only server code, shared code, configuration, and the built client into the runtime stage', () => {
    const copies = [...runtime.matchAll(/^COPY\s+(.*)$/gm)].map((match) => match[1]?.trim());
    expect(copies).toEqual([
      '--from=deps /app/node_modules ./node_modules',
      'package.json tsconfig.json tsconfig.server.json ./',
      'src/server ./src/server',
      'src/shared ./src/shared',
      'scripts/healthcheck.mjs ./scripts/healthcheck.mjs',
      '--from=build /app/dist/client ./dist/client',
    ]);
  });

  it('runs as a non-root user in production mode with the signal handled by node itself', () => {
    expect(runtime).toMatch(/^USER node$/m);
    expect(runtime).toMatch(/NODE_ENV=production/);
    expect(runtime).toMatch(/^CMD \["node", "--import", "tsx", "src\/server\/index\.ts", "--mode=production"\]$/m);
    expect(runtime).toMatch(/^STOPSIGNAL SIGTERM$/m);
    expect(runtime).toMatch(/HEALTHCHECK[\s\S]*CMD \["node", "scripts\/healthcheck\.mjs"\]/);
  });

  it('puts no secret value in the image', () => {
    expect(dockerfile).not.toMatch(/CLERK_SECRET_KEY|RESEND_API_KEY|ANTHROPIC|XAI_API_KEY|OPENROUTER_API_KEY/);
  });
});

describe('.dockerignore', () => {
  const lines = read('.dockerignore')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));

  it('denies everything first and re-allows only the build inputs', () => {
    expect(lines[0]).toBe('*');
    const allowed = lines.filter((line) => line.startsWith('!')).sort();
    expect(allowed).toEqual(
      [
        '!build/assets/SHA256SUMS.txt',
        '!build/assets/runtime',
        '!package-lock.json',
        '!package.json',
        '!scripts/restore-assets.mjs',
        '!scripts/healthcheck.mjs',
        '!src',
        '!tsconfig.client.json',
        '!tsconfig.json',
        '!tsconfig.server.json',
        '!vite.config.ts',
      ].sort(),
    );
  });

  it('keeps secrets, caches, tests, agent files, authoring files, and local media copies out', () => {
    const text = lines.join('\n');
    for (const forbidden of ['!.env', '!tests', '!.kiro', '!.git', '!node_modules', '!dist', '!.tmp', '!recordings', '!trailer', '!game-access', '!build/assets/pipeline', '!build/assets/reference']) {
      expect(text, forbidden).not.toContain(forbidden);
    }
    for (const excluded of ['src/client/public/models', 'src/client/public/textures', 'src/client/public/voice-credits.txt', 'src/client/assets', '**/*.blend', '**/.env', '**/.env.*', '**/game-access.config.json', '**/.cache', '**/tests', '**/*.test.ts']) {
      expect(lines, excluded).toContain(excluded);
    }
  });
});

describe('deployment instructions', () => {
  const guide = read('DEPLOYMENT.md');
  const template = read('.env.example');

  it('documents every hosting setting that .env.example offers', () => {
    for (const name of ['PORT', 'BIND_HOST', 'TRUSTED_PROXIES', 'SHUTDOWN_TIMEOUT_MS', 'APP_PUBLIC_URL', 'CLERK_SECRET_KEY', 'GAME_OWNER_EMAIL', 'VITE_CLERK_PUBLISHABLE_KEY']) {
      expect(template, name).toContain(`${name}=`);
      expect(guide, name).toContain(name);
    }
  });

  it('states the single-replica and in-memory limits of the single process, and the Redis relay option', () => {
    expect(guide).toMatch(/one replica/i);
    expect(guide).toMatch(/in memory/i);
    expect(guide).toMatch(/restart ends/i);
    expect(guide).toMatch(/Redis/);
  });

  it('covers build, run, reverse proxy upgrades, and the health endpoints', () => {
    for (const phrase of ['docker build', 'docker run', 'proxy_set_header Upgrade', '/health', '/ready', '1012']) {
      expect(guide, phrase).toContain(phrase);
    }
  });
});
