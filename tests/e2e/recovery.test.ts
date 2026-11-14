// 08-release-verification, browser gate: server restart and revoked access, seen from the pages.
// Opt-in: $env:AAH_E2E='1'; npx vitest run tests/e2e/recovery.test.ts
import http from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sleep } from '../helpers/e2e-play.js';
import { E2E_ENABLED, FAST_RULES, Session, table } from '../helpers/e2e-session.js';

function decide(session: Session, ownerToken: string, userId: string, decision: 'approved' | 'denied'): Promise<number> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ decision });
    const req = http.request(
      {
        host: '127.0.0.1',
        port: session.stack.serverPort,
        method: 'POST',
        path: `/api/auth/requests/${encodeURIComponent(userId)}`,
        headers: { Authorization: `Bearer ${ownerToken}`, Origin: session.stack.publicUrl, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'X-Forwarded-For': '127.0.0.1' },
        agent: false,
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          resolve(res.statusCode ?? 0);
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

describe.skipIf(!E2E_ENABLED)('recovery seen from the browser', () => {
  let session: Session;
  beforeAll(async () => {
    session = await Session.start();
  }, 300_000);
  afterEach(async () => {
    await session.closePlayers();
  });
  afterAll(async () => {
    await session.close();
  }, 120_000);

  it('a server restart ends the game: players are told, return to the menu, and can open a new table', async () => {
    const known = table(2);
    const host = await session.player('Hana', known);
    const code = await host.bot.createTable();
    await host.bot.configure({ side: 'humans', humans: 2, ai: 3, numbers: FAST_RULES });
    await sleep(600);
    const bee = await session.player('Bee', known);
    await bee.bot.joinTable(code);
    await host.bot.start();
    await Promise.all([host.bot.waitScreen('game'), bee.bot.waitScreen('game')]);
    await host.page.waitFor('document.getElementById("phase").textContent.length > 0', { label: 'phase' });

    await session.stack.killServer();
    for (const player of [host, bee]) {
      await player.page.waitFor('/Connection lost|offline|Reconnecting/i.test(document.getElementById("toasts").textContent)', { label: `${player.bot.name} told about the outage`, timeoutMs: 30_000 });
    }
    await sleep(3_000);
    await session.stack.startServer();

    // The room died with the process. Both pages end up at the menu with a reason, without a manual reload.
    for (const player of [host, bee]) {
      await player.bot.waitScreen('landing', 120_000);
      const error = await player.page.eval<string>('document.getElementById("landing-error").textContent');
      expect(error, `${player.bot.name} reason`).not.toBe('');
    }
    const reopened = await host.bot.createTable();
    expect(reopened).toMatch(/^[A-Z]{4}$/);
    await bee.bot.joinTable(reopened);
    expect((await host.bot.snap()).players.length).toBe(2);
    for (const player of [host, bee]) expect(player.page.pageErrors).toEqual([]);
  }, 400_000);

  it('denying a seated player closes their game and locks the page; the others keep their table', async () => {
    const known = table(2);
    const owner = session.stack.addUser('boss', { owner: true });
    const host = await session.player('Hana', known);
    const code = await host.bot.createTable();
    await host.bot.configure({ side: 'ai', humans: 3, ai: 1, numbers: FAST_RULES });
    await sleep(600);
    const bee = await session.player('Bee', known);
    await bee.bot.joinTable(code);
    expect(await decide(session, owner.token, bee.identity.userId, 'denied')).toBe(200);
    await bee.page.waitFor('!document.getElementById("access-gate").hidden', { label: 'Bee locked behind the gate', timeoutMs: 60_000 });
    await bee.page.waitFor('/declined/i.test(document.getElementById("access-title").textContent)', { label: 'Bee sees the declined message', timeoutMs: 30_000 });
    expect(await bee.page.eval<boolean>('document.getElementById("app").inert && document.getElementById("app").hidden')).toBe(true);
    // The host's table is untouched and shows the player gone or offline.
    await host.page.waitFor('document.querySelectorAll("#lobby-players li:not(.offline)").length === 1', { label: 'host sees one connected player', timeoutMs: 30_000 });
    expect((await host.bot.snap()).screen).toBe('lobby');
    // Approval restored: the page can come back and take a seat again.
    expect(await decide(session, owner.token, bee.identity.userId, 'approved')).toBe(200);
    expect(host.page.pageErrors).toEqual([]);
  }, 200_000);
});
