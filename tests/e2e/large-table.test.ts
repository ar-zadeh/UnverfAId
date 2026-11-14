// 08-release-verification, browser gate at the largest table: 16 seats, browser players beside
// scripted socket humans, against the real server process. Opt-in:
//   $env:AAH_E2E='1'; npx vitest run tests/e2e/large-table.test.ts
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditAll, playAll, screenshot, sleep } from '../helpers/e2e-play.js';
import { E2E_ENABLED, FAST_RULES, Session, table } from '../helpers/e2e-session.js';
import { SocketHuman } from '../helpers/socket-human.js';

describe.skipIf(!E2E_ENABLED)('16-seat tables against the real server', () => {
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

  it('mode ai: fifteen humans (three browsers, twelve scripted) and one AI play a complete game', async () => {
    const known = table(15);
    const host = await session.player('Hana', known, { react: true });
    const code = await host.bot.createTable();
    await host.bot.configure({ side: 'ai', humans: 15, ai: 1, numbers: FAST_RULES, checks: { challenges: false } });
    await sleep(800);
    const bee = await session.player('Bee', known, { viewport: { width: 1024, height: 680 }, statusUp: true });
    const cy = await session.player('Cy', known, { viewport: { width: 1024, height: 680 } });
    await bee.bot.joinTable(code);
    await cy.bot.joinTable(code);
    const sockets: SocketHuman[] = [];
    for (let i = 1; i <= 12; i += 1) {
      const human = await SocketHuman.connect(session.stack, session.stack.addUser(`sock${i}`), known);
      await human.join(code);
      sockets.push(human);
    }
    await host.bot.start();
    await host.bot.waitScreen('game');
    await host.page.waitFor('document.getElementById("phase").textContent.length > 0', { label: 'phase shown' });
    // Sixteen characters on one table: the scene keeps running and the HUD stays reachable.
    await sleep(3_000);
    await screenshot(host.page, 'table16-mode-ai');
    expect(await host.page.eval<number>('document.querySelectorAll("#scene canvas").length')).toBeGreaterThan(0);

    const bots = [host.bot, bee.bot, cy.bot];
    await playAll(() => bots, 1_000_000);
    for (const bot of bots) expect(bot.gameOver ?? '').toMatch(/win/i);

    const frames = host.page.serverMessages();
    const sizes = frames.filter((f) => f.t === 'state').map((f) => (f.pub as { players: unknown[] }).players.length);
    expect(Math.max(...sizes)).toBe(16);
    expect(Math.min(...sizes)).toBe(16);
    const over = frames.find((f) => f.t === 'game_over') as { players: { role: string }[] } | undefined;
    expect(over?.players).toHaveLength(16);

    const audit = auditAll([host, bee, cy]);
    expect(audit.gameOvers).toBe(3);
    for (const human of sockets) human.close();
    for (const player of [host, bee, cy]) expect(player.page.pageErrors).toEqual([]);
  }, 1_300_000);

  it('mode humans: sixteen seats (one browser, three scripted humans, twelve AI) through Day 1 and a blackout, then End game', async () => {
    const known = table(4);
    const host = await session.player('Hana', known);
    const code = await host.bot.createTable();
    const sockets: SocketHuman[] = [];
    for (let i = 1; i <= 3; i += 1) {
      const human = await SocketHuman.connect(session.stack, session.stack.addUser(`hum${i}`), known);
      await human.join(code);
      sockets.push(human);
    }
    await host.bot.configure({ side: 'humans', humans: 4, ai: 12, numbers: FAST_RULES, checks: { challenges: false } });
    await sleep(800);
    await host.bot.start();
    await host.bot.waitScreen('game');

    const started = Date.now();
    let blackoutSeen = false;
    while (Date.now() - started < 900_000) {
      await host.bot.act().catch(() => null);
      const snap = await host.bot.snap();
      if (snap.phase.startsWith('Blackout')) blackoutSeen = true;
      if (blackoutSeen && snap.phase === 'Lights on') break;
      if (snap.gameover) break;
      await sleep(150);
    }
    expect(blackoutSeen, `phases: ${[...host.bot.phases].join(' | ')}`).toBe(true);
    await screenshot(host.page, 'table16-mode-humans');
    expect(host.bot.log.some((line) => /blackout order/.test(line)), host.bot.log.join(' / ')).toBe(true);

    while ((await host.bot.snap()).identity) await host.bot.act();
    await host.page.click('#game-settings');
    await host.page.waitFor('document.querySelector("#settings-dialog[open]")', { label: 'settings' });
    await host.page.click('#end-game');
    await host.page.click('#confirm-end-game');
    await host.bot.waitScreen('lobby');
    const audit = auditAll([host]);
    expect(audit.gameOvers).toBe(0);
    expect(audit.states).toBeGreaterThan(50);
    for (const human of sockets) human.close();
    expect(host.page.pageErrors).toEqual([]);
  }, 1_200_000);
});
