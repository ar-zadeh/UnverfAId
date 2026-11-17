// Module boundaries and ambient-global isolation (02-rules-engine task 12.9). Covers ENG-MOD-01 to 06 and ENG-TEST-09.
// The import graph is read with the TypeScript compiler API (parsed import declarations, resolved with the project's
// NodeNext rules), not by searching text. A complete game runs with the ambient time and randomness globals disabled.
// Offline. No Math.random and no Date.now are used by this file for the game itself.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { createMockBrainFactory } from '../../src/server/agents/mock-brain.js';
import { MockModerator } from '../../src/server/agents/mock-moderator.js';
import { mulberry32 } from '../../src/shared/random.js';
import { QUIET_CONFIG, quietBrainFactory } from '../helpers/engine-fixtures.js';
import { createGame, playToEnd } from '../helpers/game-driver.js';

/** The project root, the directory the test runner starts in. */
const ROOT = path.resolve(process.cwd());

/** The engine modules: the files a Game uses directly (ENG-MOD-01). */
const ENGINE = [
  'src/server/game.ts',
  'src/server/logic.ts',
  'src/server/timing.ts',
  'src/server/services.ts',
  'src/server/transcript.ts',
  'src/server/narration.ts',
  'src/server/questions.ts',
  'src/server/agents/mock-brain.ts',
  'src/server/agents/mock-moderator.ts',
];

/** Paths that an engine module must never reach: server wiring, the client, the tests, and the named integration areas. */
const FORBIDDEN_FROM_ENGINE = [
  /src[\\/]client[\\/]/,
  /(^|[\\/])tests[\\/]/,
  /src[\\/]server[\\/](app|server|index|upgrade|env|config)\.ts$/,
  /(rooms|sockets?|accounts?|providers?|prompts?|capacity|narrator-provider)/i,
];

/**
 * Every project file in the import closure of `entries`, as project-relative paths. The TypeScript command line lists the
 * files of its program, and the program holds each entry and every file it imports, resolved with the NodeNext rules. The
 * compiler's diagnostics are ignored here, because only the file list matters. Files under node_modules are dropped.
 */
function closureOf(entries: readonly string[]): string[] {
  const result = spawnSync(
    'npx',
    [
      'tsc',
      '--ignoreConfig',
      '--noEmit',
      '--listFiles',
      '--skipLibCheck',
      '--module',
      'nodenext',
      '--moduleResolution',
      'nodenext',
      '--target',
      'es2024',
      ...entries,
    ],
    { cwd: ROOT, encoding: 'utf8', shell: true },
  );
  const listed = (result.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
  return [...new Set(listed.filter((line) => !line.includes('node_modules')).map((line) => path.relative(ROOT, path.resolve(line))))];
}
/** Every `.ts` file under a directory, recursively, as project-relative paths. */
function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.ts')) {
        out.push(path.relative(ROOT, full));
      }
    }
  };
  walk(path.resolve(ROOT, dir));
  return out;
}

describe('ENG-MOD-01 and ENG-MOD-02: the engine imports only what it may', () => {
  it('no engine module reaches the client, the tests, the server wiring, or a named integration area', () => {
    const reached = closureOf(ENGINE);
    const findings = reached.filter((file) => FORBIDDEN_FROM_ENGINE.some((pattern) => pattern.test(file)));
    expect(findings).toEqual([]);
    // The closure does contain the shared contracts, so the check reads real edges.
    expect(reached.some((file) => file.startsWith(path.join('src', 'shared')))).toBe(true);
  });

  it('contrast: a module that does import the server wiring is flagged by the same check', () => {
    const reached = closureOf(['src/server/server.ts']);
    const findings = reached.filter((file) => FORBIDDEN_FROM_ENGINE.some((pattern) => pattern.test(file)));
    expect(findings.some((file) => file.endsWith(path.join('src', 'server', 'server.ts')))).toBe(true);
  });
});

describe('ENG-MOD-03: the client never reaches the server, and the shared code stays free of both sides', () => {
  it('no client module resolves into src/server', () => {
    const clientEntries = sourcesUnder('src/client');
    const reached = closureOf(clientEntries);
    expect(reached.filter((file) => file.startsWith(path.join('src', 'server')))).toEqual([]);
  });

  it('nothing under src resolves into tests/helpers', () => {
    const sources = [...sourcesUnder('src/server'), ...sourcesUnder('src/shared'), ...sourcesUnder('src/client')];
    const reached = closureOf(sources);
    expect(reached.filter((file) => file.startsWith(path.join('tests', 'helpers')))).toEqual([]);
  });
});

describe('ENG-MOD-04 and ENG-MOD-05: the Game grants nothing from the environment or from a stray identity', () => {
  it('an unknown member, a spoofed id, and an environment flag change no state', async () => {
    const before = process.env.ENGINE_HOST_FLAG;
    process.env.ENGINE_HOST_FLAG = '1';
    try {
      const driver = createGame({
        mode: 'ai',
        humans: 3,
        ais: 1,
        seed: 109,
        brain: quietBrainFactory(),
        config: { ...QUIET_CONFIG, startWithDay: true, statusReports: true },
      });
      void driver.run();
      await driver.advanceToPhase('day_status_vote');
      const snapshot = JSON.stringify(driver.game.snapshot());
      driver.game.handle('admin', { t: 'status_vote', raised: true });
      driver.game.handle('h0 ', { t: 'status_vote', raised: true });
      driver.game.handle('HOST', { t: 'blackout', targetSeat: 0 });
      expect(JSON.stringify(driver.game.snapshot())).toBe(snapshot);
      // Contrast: the public id the table gave to h0 is recognised, so the same kind of message does change state.
      driver.game.handle('h0', { t: 'status_vote', raised: true });
      expect(JSON.stringify(driver.game.snapshot())).not.toBe(snapshot);
    } finally {
      if (before === undefined) {
        delete process.env.ENGINE_HOST_FLAG;
      } else {
        process.env.ENGINE_HOST_FLAG = before;
      }
    }
  });
});

describe('ENG-TEST-09 and ENG-MOD-06: a game runs with the ambient time and randomness globals disabled', () => {
  it('a complete game runs with Date.now, Math.random, setTimeout, and setInterval replaced by throwing stubs', async () => {
    const saved = {
      now: Date.now,
      random: Math.random,
      timeout: globalThis.setTimeout,
      interval: globalThis.setInterval,
    };
    const forbid = (name: string) => (): never => {
      throw new Error(`${name} is not allowed in the 02 engine`);
    };
    let outcome: unknown;
    Date.now = forbid('Date.now') as () => number;
    Math.random = forbid('Math.random') as () => number;
    globalThis.setTimeout = forbid('setTimeout') as unknown as typeof setTimeout;
    globalThis.setInterval = forbid('setInterval') as unknown as typeof setInterval;
    try {
      const driver = createGame({
        mode: 'ai',
        humans: 3,
        ais: 1,
        seed: 113,
        brain: createMockBrainFactory(mulberry32(113 + 101), { challenges: true }),
        moderator: new MockModerator(),
        config: { ...QUIET_CONFIG, startWithDay: true },
      });
      outcome = await playToEnd(driver, 113, 20_000);
      // Contrast, inside the same stubbed window: each forbidden global does throw when called.
      expect(() => Math.random()).toThrow('Math.random is not allowed');
      expect(() => Date.now()).toThrow('Date.now is not allowed');
    } finally {
      Date.now = saved.now;
      Math.random = saved.random;
      globalThis.setTimeout = saved.timeout;
      globalThis.setInterval = saved.interval;
    }
    expect(outcome).toMatchObject({ kind: 'game_over' });
    expect(typeof Math.random()).toBe('number');
  });
});
