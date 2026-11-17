// @vitest-environment happy-dom
// 04-client-hud: the illustrated role cards, the dealt identity card, the role chip with its sign, and the lobby's
// Main menu button (build/14 sections 2, 4 and 5).
import { describe, expect, it } from 'vitest';
import { identityHtml, roleCardHtml } from '../../src/client/hud-model.js';
import { roleArtHtml, roleCardKey, roleSignHtml } from '../../src/client/roleCards.js';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import type { TableSnapshot } from '../../src/shared/protocol.js';
import { ALICE_ID, aiTable, FIXTURE_CLOCK_MS, humanAt, humansTable, lobbyMessage, mountHud } from '../helpers/hud.js';

const NOW = FIXTURE_CLOCK_MS;

function view(table: TableSnapshot, seat: number) {
  return { pub: projectPublicState(table, NOW), priv: projectPrivateState(table, humanAt(table, seat)) };
}

function spectator(table: TableSnapshot) {
  return { pub: projectPublicState(table, NOW), priv: projectPrivateState(table, '00000000-0000-4000-8000-00000000ffff') };
}

function codenameAt(table: TableSnapshot, seat: number): string {
  const name = table.seats[seat]?.codename;
  if (name === undefined) throw new Error(`no seat ${seat}`);
  return name;
}

describe('roleCards', () => {
  it('roleCardKey maps each role to its card, and the Mastermind Infiltrator to the Mastermind card', () => {
    expect(roleCardKey('hunter', false)).toBe('hunter');
    expect(roleCardKey('guardian', false)).toBe('guardian');
    expect(roleCardKey('examiner', false)).toBe('examiner');
    expect(roleCardKey('infiltrator', false)).toBe('infiltrator');
    expect(roleCardKey('infiltrator', true)).toBe('mastermind');
  });

  it('the card and the sign point at the web files in cards/', () => {
    expect(roleArtHtml('mastermind')).toContain('cards/mastermind.webp');
    expect(roleSignHtml('guardian')).toContain('cards/guardian-sign.webp');
  });

  it('the Examiner card is drawn in HTML with the Hunters eye emblem', () => {
    const html = roleArtHtml('examiner');
    expect(html).not.toContain('role-art-picture');
    expect(html).toContain('cards/hunter-sign.webp');
    expect(html).toContain('Examiner');
  });

  it('prints the codename on the card, escaped', () => {
    const html = roleArtHtml('hunter', 'Nova');
    expect(html).toContain('role-art-you');
    expect(html).toContain('Nova');
    const hostile = roleArtHtml('hunter', '<b>');
    expect(hostile).not.toContain('<b><b>');
    expect(hostile).toContain('&lt;b&gt;');
    const div = document.createElement('div');
    div.innerHTML = hostile;
    expect(div.querySelector('.role-art-you b')?.textContent).toBe('<b>');
    expect(div.querySelector('.role-art')?.getAttribute('aria-label')).toBe(
      'You are <b>. Hunters. Hunters: Find and vote out every Infiltrator to win. Your role: Observe. Question. Vote.',
    );
    expect(roleArtHtml('hunter')).not.toContain('role-art-you');
  });
});

describe('identityHtml', () => {
  it('is the role card with the codename on it and the three buttons, and nothing of the old side panel', () => {
    const table = aiTable('intro');
    const { pub, priv } = view(table, 1);
    const html = identityHtml(pub, priv);
    expect(html).toContain('role-art');
    expect(html).toContain('data-card="guardian"');
    expect(html).toContain(codenameAt(table, 1));
    for (const id of ['identity-find', 'identity-ok', 'identity-menu']) expect(html).toContain(`id="${id}"`);
    expect(html).not.toContain('identity-avatar');
    expect(html).not.toContain('The cards are dealt');
  });

  it('the Mastermind is dealt the Mastermind card', () => {
    const { pub, priv } = view(humansTable('intro'), 0);
    expect(identityHtml(pub, priv)).toContain('data-card="mastermind"');
  });
});

describe('the role chip', () => {
  it('a seated player gets the sign, the role name and their codename, and Show my card outside practice', () => {
    const table = aiTable('day_discussion');
    const { pub, priv } = view(table, 1);
    const html = roleCardHtml(pub, priv);
    expect(html).toContain('role-chip with-sign');
    expect(html).toContain('cards/guardian-sign.webp');
    expect(html).toContain(`You · ${codenameAt(table, 1)}`);
    expect(html).toContain('show-card');
    expect(roleCardHtml(pub, priv, true)).not.toContain('show-card');
  });

  it('a spectator keeps the plain chip with no sign', () => {
    const { pub, priv } = spectator(aiTable('day_discussion'));
    const html = roleCardHtml(pub, priv);
    expect(html).not.toContain('with-sign');
    expect(html).not.toContain('role-sign');
    expect(html).toContain('Spectating');
  });

  it('dismissing the dealt card collapses the role card at once, and Show my card deals it again', () => {
    const h = mountHud();
    const table = aiTable('intro');
    h.receive({ t: 'welcome', playerId: humanAt(table, 1), roomCode: 'QMTR', reconnectToken: 'tok' });
    h.receive(lobbyMessage({ phase: table.phase }));
    h.state(table, humanAt(table, 1));
    expect(h.$('#identity').hidden).toBe(false);
    expect(h.$('#identity .role-art')).toBeTruthy();
    h.click('#identity-ok');
    expect(h.$('#identity').hidden).toBe(true);
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(true);
    h.click('#role-card button.show-card');
    expect(h.$('#identity').hidden).toBe(false);
    expect(h.$('#identity .role-art-you b').textContent).toBe(codenameAt(table, 1));
    h.click('#identity-ok');
    expect(h.$('#identity').hidden).toBe(true);
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(true);
  });
});

describe('lobby', () => {
  it('the Main menu button is a plain button, like Copy code', () => {
    const h = mountHud();
    h.receive({ t: 'welcome', playerId: ALICE_ID, roomCode: 'QMTR', reconnectToken: 'tok' });
    h.receive(lobbyMessage());
    const button = h.$('#main-menu-lobby');
    expect(button.classList.contains('small')).toBe(false);
    expect(button.classList.contains('link')).toBe(false);
  });
});
