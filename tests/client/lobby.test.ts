// @vitest-environment happy-dom
// 04-client-hud: lobby rendering and settings edits (build/07 section 5).
import { describe, expect, it } from 'vitest';
import { CONFIG_DEBOUNCE_MS } from '../../src/client/lobby.js';
import { ALICE_ID, lobbyMessage, mountHud } from '../helpers/hud.js';

const MODELS = [
  { id: 'openrouter:a', label: 'Model A (OpenRouter)' },
  { id: 'grok:b', label: 'Model B (xAI)' },
];

function host() {
  const h = mountHud();
  h.receive({ t: 'welcome', playerId: ALICE_ID, roomCode: 'QMTR', reconnectToken: 'tok' });
  h.receive(lobbyMessage());
  return h;
}

function field(h: ReturnType<typeof mountHud>, name: string): HTMLInputElement | HTMLSelectElement {
  return (h.$('#config') as HTMLFormElement).elements.namedItem(name) as HTMLInputElement;
}

function edit(h: ReturnType<typeof mountHud>, name: string, value: string, type: 'input' | 'change' = 'change'): void {
  const element = field(h, name);
  element.value = value;
  element.dispatchEvent(new Event(type, { bubbles: true }));
}

describe('lobby', () => {
  it('keeps a pending edit after blur while another lobby update arrives', async () => {
    const h = host();
    edit(h, 'turnSeconds', '45', 'input');
    (field(h, 'voteSeconds') as HTMLInputElement).focus();
    h.receive(lobbyMessage({ config: { ...lobbyMessage().config, turnSeconds: 30 } }));
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.last('config')?.config.turnSeconds).toBe(45);
  });

  it('cancels pending settings after losing host status, disconnecting, or starting a game', async () => {
    for (const transition of ['host', 'connection', 'game'] as const) {
      const h = host();
      edit(h, 'turnSeconds', '45', 'input');
      if (transition === 'host') h.receive(lobbyMessage({ youAreHost: false }));
      else if (transition === 'connection') h.net.setStatus('retrying');
      else h.receive(lobbyMessage({ phase: 'intro' }));
      await h.advance(CONFIG_DEBOUNCE_MS);
      expect(h.net.of('config'), transition).toHaveLength(0);
    }
  });
  it('lists the humans, marks you and the host, and explains readiness', () => {
    const h = host();
    expect(h.app.currentScreen()).toBe('lobby');
    const items = [...h.$('#lobby-players').querySelectorAll('li')];
    expect(items[0]?.textContent).toContain('Alice (you)');
    expect(items[0]?.classList.contains('host')).toBe(true);
    expect(h.$('#human-seat-count').textContent).toBe('3/3 seats filled');
    expect(h.$('#lobby-hint').textContent).toBe('3/3 humans (hunting); 1 AI (in disguise) will join. Ready to start.');
    expect((h.$('#start') as HTMLButtonElement).disabled).toBe(false);
    expect(h.$('#llm-mode').textContent).toBe('Mock agents (no API key)');
  });

  it('an invalid table disables Start and says why; a guest sees disabled settings and waits for the host', () => {
    const h = host();
    h.receive(lobbyMessage({ config: { ...lobbyMessage().config, aiCount: 3 } }));
    expect(h.$('#lobby-hint').textContent).toContain('Humans must outnumber the AI');
    expect((h.$('#start') as HTMLButtonElement).disabled).toBe(true);
    h.receive(lobbyMessage({ youAreHost: false, config: { ...lobbyMessage().config, humanCount: 4 } }));
    expect(h.$('#lobby-hint').textContent).toContain('Waiting for 1 more human player. Share the code to fill the seats.');
    expect(h.$('#lobby-hint').textContent).toMatch(/Waiting for the host\.$/);
    expect(field(h, 'turnSeconds').disabled).toBe(true);
    expect((h.$('#start') as HTMLButtonElement).disabled).toBe(true);
  });

  it(`sends edits after ${CONFIG_DEBOUNCE_MS} ms, and Start flushes a pending edit first`, async () => {
    const h = host();
    edit(h, 'turnSeconds', '45', 'input');
    await h.advance(CONFIG_DEBOUNCE_MS - 1);
    expect(h.net.of('config')).toHaveLength(0);
    await h.advance(1);
    expect(h.net.last('config')?.config.turnSeconds).toBe(45);
    edit(h, 'voteSeconds', '20', 'input');
    h.click('#start');
    expect(h.net.sent.slice(-2).map((m) => m.t)).toEqual(['config', 'start']);
    expect(h.net.last('config')?.config.voteSeconds).toBe(20);
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.of('config')).toHaveLength(2);
  });

  it('keeps the focused field while another lobby update arrives', () => {
    const h = host();
    const turn = field(h, 'turnSeconds') as HTMLInputElement;
    turn.focus();
    turn.value = '7';
    h.receive(lobbyMessage({ config: { ...lobbyMessage().config, turnSeconds: 30, voteSeconds: 44 } }));
    expect(turn.value).toBe('7');
    expect((field(h, 'voteSeconds') as HTMLInputElement).value).toBe('44');
  });

  it('changing side or human count re-suggests the AI count and limits the human options', () => {
    const h = host();
    edit(h, 'infiltratorSide', 'humans');
    expect((field(h, 'aiCount') as HTMLInputElement).value).toBe('9');
    expect(h.$('#ai-label').textContent).toBe('AI players (hunting)');
    const options = [...(field(h, 'humanCount') as HTMLSelectElement).options];
    expect(options.filter((o) => !o.disabled).map((o) => o.value)).toEqual(['3', '4', '5', '6', '7']);
    expect(field(h, 'blackoutRounds').disabled).toBe(false);
    edit(h, 'infiltratorSide', 'ai');
    expect(field(h, 'blackoutRounds').disabled).toBe(true);
    expect(h.$('#blackout-rounds-label').textContent).toBe('Blackout rounds (3 + Mastermind)');
  });

  it('the Game mode select names both modes, and a mode change resets to that mode\'s smallest table (build/18 section 6.3)', async () => {
    const h = mountHud();
    h.receive({ t: 'welcome', playerId: ALICE_ID, roomCode: 'QMTR', reconnectToken: 'tok' });
    const alone = lobbyMessage().players.slice(0, 1);
    h.receive(lobbyMessage({ players: alone, config: { ...lobbyMessage().config, humanCount: 5, aiCount: 1 } }));
    const side = field(h, 'infiltratorSide') as HTMLSelectElement;
    expect(side.closest('label')?.querySelector('span')?.textContent).toBe('Game mode');
    expect([...side.options].map((o) => o.textContent)).toEqual([
      'AI in Disguise: they pretend to be human, you hunt them',
      'Humans in Disguise: you pretend to be AI, they hunt you',
    ]);
    expect(h.$('#lobby').textContent).toContain('Choose the game mode and how many human seats to fill;');
    edit(h, 'infiltratorSide', 'humans');
    expect(field(h, 'humanCount').value).toBe('1');
    expect(field(h, 'aiCount').value).toBe('3');
    edit(h, 'infiltratorSide', 'ai');
    expect(field(h, 'humanCount').value).toBe('3');
    expect(field(h, 'aiCount').value).toBe('1');
    // A human-count change keeps the picked value.
    edit(h, 'humanCount', '6');
    expect(field(h, 'humanCount').value).toBe('6');
    expect(field(h, 'aiCount').value).toBe('2');
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.of('config')).toHaveLength(1);
    expect(h.net.last('config')?.config).toMatchObject({ infiltratorSide: 'ai', humanCount: 6, aiCount: 2 });
  });

  it('model picks survive an intermediate AI count, and a mix is described', async () => {
    const h = mountHud();
    h.receive(lobbyMessage({ models: MODELS, config: { ...lobbyMessage().config, aiCount: 3, humanCount: 3, aiModels: ['grok:b', 'openrouter:a', 'grok:b'] } }));
    expect(h.$('#ai-model-mix-note').textContent).toBe('(2 × Model B, 1 × Model A)');
    expect((h.$('#ai-model-mix') as HTMLDetailsElement).open).toBe(true);
    edit(h, 'aiCount', '1', 'input');
    edit(h, 'aiCount', '3', 'input');
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.last('config')?.config.aiModels).toEqual(['grok:b', 'openrouter:a', 'grok:b']);
    const all = h.$('#ai-model-all') as HTMLSelectElement;
    all.value = 'openrouter:a';
    all.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.$('#ai-model-mix-note').textContent).toBe('(every AI on Model A)');
  });

  it('Mixed in the AI model menu opens a picker per AI, and the picks go to the server (playtest 2026-11-18)', async () => {
    const h = mountHud();
    h.receive(lobbyMessage({ models: MODELS, config: { ...lobbyMessage().config, aiCount: 3, humanCount: 3, aiModels: ['grok:b', 'grok:b', 'grok:b'] } }));
    const all = h.$('#ai-model-all') as HTMLSelectElement;
    const mix = h.$('#ai-model-mix') as HTMLDetailsElement;
    expect(all.value).toBe('grok:b');
    expect([...all.options].map((o) => o.textContent)).toContain('Mixed: pick a model for each AI');
    mix.open = false;
    all.value = 'mixed';
    all.dispatchEvent(new Event('change', { bubbles: true }));
    expect(mix.open).toBe(true);
    // Mixed stays chosen while the picks still match, and nothing is sent until a pick changes.
    expect(all.value).toBe('mixed');
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.of('config')).toHaveLength(0);
    const second = h.$('#ai-model-list select[data-ai-index="1"]') as HTMLSelectElement;
    second.value = 'openrouter:a';
    second.dispatchEvent(new Event('change', { bubbles: true }));
    expect(all.value).toBe('mixed');
    expect(h.$('#ai-model-mix-note').textContent).toBe('(2 × Model B, 1 × Model A)');
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.last('config')?.config.aiModels).toEqual(['grok:b', 'openrouter:a', 'grok:b']);
    // One model for every AI still works from the same menu.
    all.value = 'grok:b';
    all.dispatchEvent(new Event('change', { bubbles: true }));
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.last('config')?.config.aiModels).toEqual(['grok:b', 'grok:b', 'grok:b']);
    expect(all.value).toBe('grok:b');
  });

  it('shows a Status reports checkbox that is off by default, and sends the host\'s choice after the debounce', async () => {
    const h = host();
    const box = field(h, 'statusReports') as HTMLInputElement;
    expect(box.type).toBe('checkbox');
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    expect(box.closest('label')?.textContent).toContain('Status reports');
    // The three other optional rules keep their on-by-default boxes.
    expect((field(h, 'icebreaker') as HTMLInputElement).checked).toBe(true);
    expect((field(h, 'challenges') as HTMLInputElement).checked).toBe(true);

    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.net.of('config')).toHaveLength(0);
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.last('config')?.config.statusReports).toBe(true);

    // The server's echo keeps it on, and switching it back off is sent as an explicit false.
    h.receive(lobbyMessage({ config: { ...lobbyMessage().config, statusReports: true } }));
    expect((field(h, 'statusReports') as HTMLInputElement).checked).toBe(true);
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.last('config')?.config.statusReports).toBe(false);
  });

  it('a guest sees the host\'s Status reports choice but cannot change it', () => {
    const h = host();
    h.receive(lobbyMessage({ youAreHost: false, config: { ...lobbyMessage().config, statusReports: true } }));
    const box = field(h, 'statusReports') as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
  });

  it('a normal status replaces an error and removes its alert role', () => {
    const h = host();
    h.receive({ t: 'error', message: 'Only the host can start the game.' });
    expect(h.$('#lobby-hint').getAttribute('role')).toBe('alert');
    h.receive(lobbyMessage({ config: { ...lobbyMessage().config, turnSeconds: 31 } }));
    expect(h.$('#lobby-hint').textContent).toContain('Ready to start.');
    expect(h.$('#lobby-hint').hasAttribute('role')).toBe(false);
  });
});
