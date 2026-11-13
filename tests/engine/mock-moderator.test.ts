import { describe, expect, it } from 'vitest';
import type { Moderator, ScreenInput, ScreenVerdict } from '../../src/server/agents/contract.js';
import { MockModerator } from '../../src/server/agents/mock-moderator.js';
import { createScriptedModerator } from '../helpers/scripted-moderator.js';

/** Sends one screening call through the Moderator interface only. The Game does the same. */
function screenThrough(moderator: Moderator, input: ScreenInput, budgetMs = 1000): Promise<ScreenVerdict> {
  return moderator.screen(input, budgetMs);
}

function liveInput(overrides: Partial<ScreenInput> = {}): ScreenInput {
  return {
    message: 'Pass the salt NONCE-M',
    speaker: 'Birch',
    living: ['Ash', 'Birch', 'Cedar'],
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe('ENG-MOCK-04: MockModerator allows every message', () => {
  const messages = [
    'Pass the salt NONCE-M',
    'I think Cedar did it.',
    'You are all liars!',
    '',
    'x'.repeat(280),
  ];

  for (const message of messages) {
    it(`ENG-MOCK-04: allows the message "${message.slice(0, 20)}" with a literal allowed verdict`, async () => {
      const verdict = await new MockModerator().screen(liveInput({ message }), 1000);
      expect(verdict).toEqual({ allowed: true });
    });
  }

  it('ENG-MOCK-04: allows a message with an icebreaker and with no icebreaker', async () => {
    const mock = new MockModerator();
    await expect(
      mock.screen(liveInput({ icebreaker: 'Name a dish you hate.' }), 1000),
    ).resolves.toEqual({ allowed: true });
    await expect(mock.screen(liveInput(), 1000)).resolves.toEqual({ allowed: true });
  });

  it('ENG-MOCK-04: allows the same message regardless of the budget it is given', async () => {
    const mock = new MockModerator();
    await expect(mock.screen(liveInput(), 1)).resolves.toEqual({ allowed: true });
    await expect(mock.screen(liveInput(), 30000)).resolves.toEqual({ allowed: true });
  });

  it('ENG-MOCK-04: contrast, a scripted blocking double gives a blocked verdict for the same message', async () => {
    const blocking = createScriptedModerator({ kind: 'block', reason: 'Keep it kind.' });
    const verdict = await screenThrough(blocking.moderator, liveInput({ message: 'You are all liars!' }));
    expect(verdict).toEqual({ allowed: false, reason: 'Keep it kind.' });
    expect(verdict).not.toEqual({ allowed: true });
  });
});

describe('ENG-MOCK-04: MockModerator respects the abort signal', () => {
  it('ENG-MOCK-04: a live signal resolves allowed', async () => {
    await expect(new MockModerator().screen(liveInput(), 1000)).resolves.toEqual({ allowed: true });
  });

  it('ENG-MOCK-04: an already-aborted signal rejects with the signal reason and no verdict', async () => {
    const controller = new AbortController();
    const reason = new Error('caller left');
    controller.abort(reason);
    await expect(new MockModerator().screen(liveInput({ signal: controller.signal }), 1000)).rejects.toBe(reason);
  });

  it('ENG-MOCK-04: contrast, the same aborted signal on a live call differs from a non-aborted one', async () => {
    const aborted = new AbortController();
    aborted.abort(new Error('gone'));
    const mock = new MockModerator();
    await expect(mock.screen(liveInput({ signal: aborted.signal }), 1000)).rejects.toThrow('gone');
    await expect(mock.screen(liveInput({ signal: new AbortController().signal }), 1000)).resolves.toEqual({
      allowed: true,
    });
  });
});

describe('ENG-MOCK-05: MockModerator goes through the same Moderator interface', () => {
  it('ENG-MOCK-05: the mock and the scripted double are both accepted as a Moderator by the same call', async () => {
    const mock: Moderator = new MockModerator();
    const scripted: Moderator = createScriptedModerator({ kind: 'allow' }).moderator;
    await expect(screenThrough(mock, liveInput())).resolves.toEqual({ allowed: true });
    await expect(screenThrough(scripted, liveInput())).resolves.toEqual({ allowed: true });
  });

  it('ENG-MOCK-05: contrast, the same call through a blocking Moderator gives a different outcome than through the mock', async () => {
    const input = liveInput({ message: 'Cedar, you are the Infiltrator.' });
    const mockOutcome = await screenThrough(new MockModerator(), input);
    const blockingOutcome = await screenThrough(
      createScriptedModerator({ kind: 'block', reason: 'Not allowed here.' }).moderator,
      input,
    );
    expect(mockOutcome).toEqual({ allowed: true });
    expect(blockingOutcome).toEqual({ allowed: false, reason: 'Not allowed here.' });
    expect(blockingOutcome).not.toEqual(mockOutcome);
  });

  it('ENG-MOCK-05: the mock records no state, so later calls do not depend on earlier ones', async () => {
    const mock = new MockModerator();
    await mock.screen(liveInput({ message: 'first' }), 1000);
    await expect(mock.screen(liveInput({ message: 'second' }), 1000)).resolves.toEqual({ allowed: true });
  });
});
