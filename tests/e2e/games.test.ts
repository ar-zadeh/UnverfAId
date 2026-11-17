// 08-release-verification, browser gate: complete games played through the page's real controls
// against the real production server process (mock AI, fake Clerk, local TLS proxy). Opt-in:
//   $env:AAH_E2E='1'; npx vitest run tests/e2e/games.test.ts
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditAll, playAll, sleep } from '../helpers/e2e-play.js';
import { E2E_ENABLED, FAST_RULES, Session, table } from '../helpers/e2e-session.js';
import type { PlayerBot } from '../helpers/player-bot.js';

describe.skipIf(!E2E_ENABLED)('browser games against the real server', () => {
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

  it('mode humans, one human against three AI: a complete game, roles hidden until game over', async () => {
    const known = table(1);
    const pat = await session.player('Pat', known, { react: true });
    const code = await pat.bot.createTable();
    await pat.bot.configure({ side: 'humans', humans: 1, ai: 3, numbers: FAST_RULES });
    await sleep(600);
    await pat.bot.start();
    const text = await pat.bot.playUntilOver(420_000);
    expect(text).toMatch(/win/i);
    expect(code).toMatch(/^[A-Z]{4}$/);
    expect([...pat.bot.phases]).toEqual(expect.arrayContaining(['Roles', 'Day 1 · ice breaker', 'Day 1 · accusations', 'Game over']));
    // Status reports are off by default, so this table was never asked for one.
    expect([...pat.bot.phases].some((phase) => /status report/.test(phase))).toBe(false);
    const audit = auditAll(session.players);
    expect(audit.states).toBeGreaterThan(20);
    expect(audit.gameOvers).toBe(1);
    expect(pat.page.pageErrors).toEqual([]);
    expect(pat.page.consoleErrors.filter((line) => !/favicon/.test(line))).toEqual([]);
  }, 600_000);

  it('mode ai, three humans against one AI: takeover, reconnect, host disconnect, end game, Play again', async () => {
    const known = table(3);
    let host = await session.player('Hana', known, { statusUp: true, react: true });
    const code = await host.bot.createTable();
    const bee = await session.player('Bee', known, { statusUp: true, challenge: true });
    await bee.bot.joinTable(code);
    let cy = await session.player('Cy', known, { statusUp: true });
    await cy.bot.joinTable(code);

    // A second tab of the same account takes the seat; the first tab stops and says why.
    const bee2 = await session.player('Bee', known, { statusUp: true, challenge: true, identity: bee.identity, context: bee.context, noOpen: true });
    await bee2.bot.open(`${session.stack.publicUrl}/`);
    await bee2.bot.waitScreen('lobby');
    await bee.bot.waitScreen('landing');
    const takeover = await bee.page.eval<string>('document.getElementById("landing-error").textContent');
    expect(takeover).toMatch(/open in another tab/);
    await bee.page.close();
    const beeSeat = bee2;

    await host.bot.configure({ side: 'ai', humans: 3, ai: 1, numbers: FAST_RULES, checks: { statusReports: true } });
    await sleep(600);
    await host.bot.start();

    const active = (): PlayerBot[] => [host.bot, beeSeat.bot, cy.bot];
    const done = new Set<string>();
    const phaseOf = async (bot: PlayerBot): Promise<string> => (await bot.snap()).phase;
    let hostAway = 0;
    let iceStart = 0;
    const background: Promise<void>[] = [];
    await playAll(active, 540_000, async () => {
      const phase = await phaseOf(beeSeat.bot);
      if (phase === 'Day 1 · ice breaker' && iceStart === 0) iceStart = Date.now();
      const into = iceStart === 0 ? -1 : Date.now() - iceStart;
      if (into >= 2_000 && !done.has('reload')) {
        // Reconnect: a reload mid-game returns Cy to the same seat with the same private view.
        done.add('reload');
        const before = (await cy.bot.snap()).codename;
        // An empty read would make the same-seat check below pass without proving anything.
        expect(before, 'Cy reads a codename from the role card').not.toBe('');
        await cy.page.reload();
        await cy.bot.page.waitFor('document.querySelector("#game:not([hidden])")', { label: 'Cy back in game', timeoutMs: 30_000 });
        expect((await cy.bot.snap()).codename).toBe(before);
      }
      if (into >= 14_000 && !done.has('drop')) {
        // A network outage for every client at once: all reconnect to their seats.
        done.add('drop');
        expect(session.stack.dropConnections()).toBeGreaterThan(2);
      }
      if (into >= 22_000 && !done.has('away')) {
        // The host closes the tab, then comes back on a new page.
        done.add('away');
        hostAway = Date.now();
        background.push(
          (async () => {
        await host.page.close();
        await sleep(6_000);
        const back = await session.player('Hana', known, { statusUp: true, react: true, identity: host.identity, context: host.context, noOpen: true });
        await back.bot.open(`${session.stack.publicUrl}/`);
        await back.bot.page.waitFor('document.querySelector("#game:not([hidden])")', { label: 'host back in game', timeoutMs: 30_000 });
        host = back;
          })(),
        );
      }
    });
    await Promise.all(background);
    expect([...done].sort(), `triggers; Bee phases: ${[...beeSeat.bot.phases].join(' | ')}`).toEqual(['away', 'drop', 'reload']);
    expect(hostAway).toBeGreaterThan(0);
    console.log(`phases ${[...beeSeat.bot.phases].join(' | ')}\n${[host, beeSeat, cy].map((p) => p.bot.name + ': ' + p.bot.log.join(' / ')).join('\n')}`);

    const finals = active().map((bot) => bot.gameOver ?? '');
    for (const text of finals) expect(text).toMatch(/win/i);
    // The host kept host rights across the disconnect: Play again is theirs, the others only wait.
    expect(await host.page.eval<boolean>('!!document.getElementById("again")')).toBe(true);
    expect(await cy.page.eval<boolean>('!!document.getElementById("again")')).toBe(false);

    // Play again returns every seat to the lobby with the table settings.
    await host.page.click('#again');
    await Promise.all([host.bot.waitScreen('lobby'), beeSeat.bot.waitScreen('lobby'), cy.bot.waitScreen('lobby')]);
    await host.page.waitFor('!document.getElementById("start").disabled', { label: 'start after Play again', timeoutMs: 20_000 });
    expect(await host.page.eval<string>('document.querySelector("input[name=turnSeconds]").value')).toBe('5');
    for (const bot of active()) bot.gameOver = null;
    await host.page.click('#start');
    await Promise.all(active().map((bot) => bot.waitScreen('game')));

    // Second game: the host ends it once the identity card is dismissed.
    for (let i = 0; i < 40 && (await host.bot.snap()).identity === false; i += 1) await sleep(250);
    while ((await host.bot.snap()).identity) await host.bot.act();
    // The host ends the game. Everybody lands in the lobby, nobody wins, no role is shown.
    await host.page.waitFor('document.getElementById("phase").textContent.length > 0', { label: 'second game phase' });
    await host.page.click('#game-settings');
    await host.page.waitFor('document.querySelector("#settings-dialog[open]")', { label: 'settings open' });
    await host.page.click('#end-game');
    await host.page.waitFor('!document.getElementById("end-game-confirmation").hidden', { label: 'confirm shown' });
    await host.page.click('#confirm-end-game');
    await Promise.all(active().map((bot) => bot.waitScreen('lobby')));
    for (const player of [host, beeSeat, cy]) {
      const messages = player.page.serverMessages();
      const lastLobby = messages.map((m) => m.t).lastIndexOf('lobby');
      const lastOver = messages.map((m) => m.t).lastIndexOf('game_over');
      expect(lastLobby).toBeGreaterThan(lastOver);
    }

    const audit = auditAll(session.players);
    expect(audit.gameOvers).toBe(3);
    expect(audit.states).toBeGreaterThan(100);
    // This table turned status reports on in the lobby, but Day 1 never holds the vote: the first one is the Day 2 morning.
    // Bee's seat was at the table from the start, so Bee saw every morning this game had.
    const beePhases = [...beeSeat.bot.phases];
    expect(beePhases.some((phase) => /^Day 1\b.*status report/.test(phase)), `Bee phases: ${beePhases.join(' | ')}`).toBe(false);
    if (beePhases.some((phase) => /^Day [2-9]/.test(phase))) {
      expect(beePhases.some((phase) => /status report/.test(phase)), `Bee phases: ${beePhases.join(' | ')}`).toBe(true);
    }
    for (const player of [host, beeSeat, cy]) expect(player.page.pageErrors).toEqual([]);
  }, 1_200_000);
});
