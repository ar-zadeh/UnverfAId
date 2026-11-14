// Test-only play loop and secrecy audit shared by the browser release suites.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'vitest';
import type { Page } from './browser.js';
import type { OpenedPlayer } from './e2e-session.js';
import type { PlayerBot } from './player-bot.js';
import type { SocketHuman } from './socket-human.js';
import { auditFrames, tokensIn } from './secrecy.js';

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Every bot acts in parallel each tick until all have seen the game-over card. */
export async function playAll(bots: () => PlayerBot[], timeoutMs: number, onTick?: () => Promise<void>): Promise<void> {
  const started = Date.now();
  for (;;) {
    const current = bots();
    await Promise.all(
      current.map(async (bot) => {
        try {
          await bot.act();
        } catch (error) {
          bot.log.push(`act error: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
        }
      }),
    );
    if (onTick !== undefined) await onTick();
    if (bots().every((bot) => bot.gameOver !== null)) return;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`game did not finish in ${timeoutMs} ms; logs: ${bots().map((b) => `${b.name}: ${b.log.slice(-3).join(' / ')}`).join(' || ')}`);
    }
    await sleep(150);
  }
}

export function auditAll(players: OpenedPlayer[], sockets: readonly SocketHuman[] = []): { states: number; gameOvers: number } {
  const sources = [
    ...players.map((player) => ({ owner: player.identity.userId, name: player.bot.name, frames: player.page.serverMessages() })),
    ...sockets.map((human) => ({ owner: human.identity.userId, name: human.name, frames: human.socket.raw.map((raw) => JSON.parse(raw) as Record<string, unknown>) })),
  ];
  const tokens = sources.map((source) => tokensIn(source.frames));
  let states = 0;
  let gameOvers = 0;
  sources.forEach((source) => {
    // Tabs of the same account may legitimately receive the same reclaim token.
    const foreign = tokens.filter((_, other) => sources[other]?.owner !== source.owner).flat();
    const audit = auditFrames(source.frames, foreign);
    expect(audit.violations, `${source.name} secrecy`).toEqual([]);
    states += audit.states;
    gameOvers += audit.gameOvers;
  });
  return { states, gameOvers };
}


/** Saves a screenshot under the OS temp folder and returns its path. */
export async function screenshot(page: Page, name: string): Promise<string> {
  const file = path.join(os.tmpdir(), 'aah-release-shots', `${name}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot(file);
  return file;
}
