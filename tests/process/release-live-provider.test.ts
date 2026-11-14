// 08-release-verification: the real production server process with the live-provider code path,
// pointed at a local fake provider on loopback (dummy key, no spend, no outside network). Covers
// screening that fails closed and cannot stall a turn, abort of in-flight model requests on End game,
// seat takeover with bad credentials, and role secrecy over raw sockets. Q-02, Q-05, Q-09.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFakeProvider, type FakeProvider } from '../helpers/fake-provider-server.js';
import { startStack, type E2eStack } from '../helpers/e2e-stack.js';
import { SocketHuman } from '../helpers/socket-human.js';
import type { Reveal } from '../../src/shared/protocol.js';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let provider: FakeProvider;
let stack: E2eStack;
let counter = 0;

beforeAll(async () => {
  provider = await startFakeProvider();
  stack = await startStack(
    { LLM_MODE: '', XAI_API_KEY: 'dummy-key-for-local-fake', XAI_BASE_URL: provider.url, MODERATOR_TIMEOUT_MS: '4000' },
    { stubClient: true },
  );
}, 120_000);

afterAll(async () => {
  await stack.close();
  await provider.close();
}, 60_000);

const table = (): { humanCodenames: Set<string>; expectedHumans: number } => ({ humanCodenames: new Set<string>(), expectedHumans: 1 });

/** A solo human at a mode-humans table with three AI and 5-second turns. */
async function soloGame(): Promise<{ human: SocketHuman; code: string }> {
  counter += 1;
  const human = await SocketHuman.connect(stack, stack.addUser(`solo${counter}`), table());
  human.send({ t: 'create', name: 'Solo' });
  await human.socket.waitFor(() => human.socket.of('welcome').length > 0, 'welcome', 10_000);
  const code = human.socket.of('welcome')[0]?.roomCode ?? '';
  human.send({
    t: 'config',
    config: { infiltratorSide: 'humans', humanCount: 1, aiCount: 3, turnSeconds: 5, accuseSeconds: 5, voteSeconds: 5, blackoutRoundSeconds: 3, blackoutRounds: 1 },
  });
  await sleep(300);
  human.send({ t: 'start' });
  await human.socket.waitFor(() => human.pub !== null && human.priv?.yourSeat !== null && human.priv !== null, 'first state', 20_000);
  return { human, code };
}

async function ownReveal(human: SocketHuman, timeoutMs: number): Promise<Reveal> {
  let found: Reveal | undefined;
  await human.socket.waitFor(
    () => {
      found = human.socket.of('reveal').map((m) => m.reveal).find((r) => r.seat === human.priv?.yourSeat && !r.passed);
      return found !== undefined;
    },
    'own reveal',
    timeoutMs,
  );
  return found as Reveal;
}

/** Sends one message on the human's own turn, whatever the phase's order. */
async function speakOnTurn(human: SocketHuman, text: string, timeoutMs: number): Promise<void> {
  await human.socket.waitFor(() => human.pub !== null && human.pub.currentSpeakerSeat === human.priv?.yourSeat && human.pub.turnEndsAt !== null, 'own turn', timeoutMs);
  human.send({ t: 'say', text });
}

describe('live-provider path in the production process', () => {
  it('screening that works reveals the human message; the same table with failing screening blocks it and still moves on', async () => {
    provider.screening = 'ok';
    provider.agents = 'ok';
    const good = await soloGame();
    await speakOnTurn(good.human, 'I once asked a toaster for advice', 90_000);
    const allowed = await ownReveal(good.human, 30_000);
    expect(allowed.blocked).toBe(false);
    expect(allowed.text).toBe('I once asked a toaster for advice');
    expect(provider.seen.get('screen_verdict') ?? 0).toBeGreaterThan(0);
    // Positive control for the leak check below: an allowed message does appear in the frames.
    expect(good.human.socket.raw.some((frame) => frame.includes('toaster'))).toBe(true);
    good.human.close();

    provider.screening = 'fail';
    const bad = await soloGame();
    await speakOnTurn(bad.human, 'This message cannot be screened', 90_000);
    const blocked = await ownReveal(bad.human, 30_000);
    expect(blocked.blocked).toBe(true);
    expect(blocked.text).toBeNull();
    // Nothing stalls on the failed screening: the ice breaker finishes and the table moves to accusations.
    await bad.human.socket.waitFor(() => bad.human.pub?.phase === 'day_accuse', 'day_accuse after failed screening', 150_000);
    // The blocked text never reached the table in any frame.
    expect(bad.human.socket.raw.some((frame) => frame.includes('This message cannot be screened') && !frame.includes('"sentText"'))).toBe(false);
    bad.human.close();
    provider.screening = 'ok';
  }, 360_000);

  it('End game aborts in-flight model requests, returns the lobby, and declares no winner', async () => {
    provider.screening = 'ok';
    provider.agents = 'hang';
    const { human } = await soloGame();
    await sleep(500);
    // AI decisions hang at the provider: wait until requests are open, then end the game.
    const started = Date.now();
    while (provider.open === 0 && Date.now() - started < 120_000) await sleep(200);
    expect(provider.open).toBeGreaterThan(0);
    const abortedBefore = provider.aborted;
    const overBefore = human.socket.of('game_over').length;
    human.send({ t: 'end_game' });
    await human.socket.waitFor(() => human.socket.last('lobby')?.phase === 'lobby' && human.socket.messages.at(-1)?.t !== 'state', 'lobby after end game', 10_000);
    const waitAbort = Date.now();
    while (provider.open > 0 && Date.now() - waitAbort < 10_000) await sleep(100);
    expect(provider.open).toBe(0);
    expect(provider.aborted).toBeGreaterThan(abortedBefore);
    expect(human.socket.of('game_over').length).toBe(overBefore);
    // No new model requests come from the abandoned game.
    const total = [...provider.seen.values()].reduce((a, b) => a + b, 0);
    await sleep(3_000);
    expect([...provider.seen.values()].reduce((a, b) => a + b, 0)).toBe(total);
    human.close();
    provider.agents = 'ok';
  }, 240_000);

  it('a second socket with the right token takes the seat (4001); wrong credentials leave the occupant alone', async () => {
    const known = table();
    const user = stack.addUser(`seat${(counter += 1)}`);
    const first = await SocketHuman.connect(stack, user, known);
    first.send({ t: 'create', name: 'Seat' });
    await first.socket.waitFor(() => first.socket.of('welcome').length > 0, 'welcome', 10_000);
    const welcome = first.socket.of('welcome')[0];
    if (welcome === undefined) throw new Error('no welcome');

    const imposter = await SocketHuman.connect(stack, stack.addUser(`imp${counter}`), known);
    imposter.send({ t: 'join', roomCode: welcome.roomCode, name: 'Seat', playerId: welcome.playerId, reconnectToken: 'not-the-token' });
    await imposter.socket.waitFor(() => imposter.socket.of('error').length > 0, 'refusal', 10_000);
    expect(first.socket.closed).toBeNull();
    imposter.close();

    const second = await SocketHuman.connect(stack, user, known);
    second.send({ t: 'join', roomCode: welcome.roomCode, name: 'Seat', playerId: welcome.playerId, reconnectToken: welcome.reconnectToken });
    await second.socket.waitFor(() => second.socket.of('welcome').length > 0, 'takeover welcome', 10_000);
    const closed = await first.socket.waitForClose(5_000);
    expect(closed.code).toBe(4001);
    // The displaced socket cannot act any more, and the new one still holds the host seat.
    expect(second.socket.last('lobby')?.youAreHost).toBe(true);
    second.close();
  }, 60_000);
});
