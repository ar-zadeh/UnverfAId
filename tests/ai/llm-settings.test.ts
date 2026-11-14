import { describe, expect, it } from 'vitest';
import {
  LlmConfigError,
  aiModelOptions,
  defaultAiModelId,
  loadLlmSettings,
} from '../../src/server/config.js';
import { buildLlmRuntimeOptions } from '../../src/server/llm.js';

const XAI = { XAI_API_KEY: 'sentinel-xai-key' };
const OR = { OPENROUTER_API_KEY: 'sentinel-or-key' };
const CLAUDE = { ANTHROPIC_API_KEY: 'sentinel-claude-key' };

describe('provider selection (05 section 2.1)', () => {
  it('uses the scripted AI and Narrator with no keys', () => {
    const settings = loadLlmSettings({});
    expect(settings.agents).toBe('mock');
    expect(settings.moderator).toBe('mock');
    expect(settings.llmMode).toBe('mock');
    expect(aiModelOptions(settings)).toEqual([]);
  });

  it('auto picks grok, then openrouter, then claude', () => {
    expect(loadLlmSettings({ ...XAI, ...OR, ...CLAUDE }).agents).toBe('grok');
    expect(loadLlmSettings({ ...OR, ...CLAUDE }).agents).toBe('openrouter');
    expect(loadLlmSettings({ ...CLAUDE }).agents).toBe('claude');
    expect(loadLlmSettings({ ANTHROPIC_AUTH_TOKEN: 'token' }).anthropic).toEqual({ kind: 'bearer', value: 'token' });
  });

  it('LLM_MODE=mock forces both to mock even with keys', () => {
    const settings = loadLlmSettings({ ...XAI, ...OR, LLM_MODE: 'mock' });
    expect([settings.agents, settings.moderator, settings.llmMode]).toEqual(['mock', 'mock', 'mock']);
    expect(aiModelOptions(settings)).toEqual([]);
  });

  it('the Narrator follows the agents, or the auto choice when the agents are scripted', () => {
    expect(loadLlmSettings({ ...XAI, ...OR }).moderator).toBe('grok');
    expect(loadLlmSettings({ ...XAI, ...OR, MODERATOR_PROVIDER: 'openrouter' }).moderator).toBe('openrouter');
    const mixed = loadLlmSettings({ ...OR, AGENT_PROVIDER: 'mock' });
    expect(mixed.agents).toBe('mock');
    expect(mixed.moderator).toBe('openrouter');
    expect(mixed.llmMode).toBe('mock');
  });

  it('stops startup for an explicit provider without its key, naming no secret', () => {
    expect(() => loadLlmSettings({ AGENT_PROVIDER: 'grok', ...OR })).toThrow(
      'Invalid LLM configuration: agents: grok requires XAI_API_KEY.',
    );
    expect(() => loadLlmSettings({ ...XAI, MODERATOR_PROVIDER: 'claude' })).toThrow(
      'narrator: claude requires ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN.',
    );
    try {
      loadLlmSettings({ AGENT_PROVIDER: 'openrouter', XAI_API_KEY: 'sentinel-leak-check' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(LlmConfigError);
      expect((error as Error).message).not.toContain('sentinel-leak-check');
    }
  });

  it('only LLM_MODE=mock forces the scripted AI; any other value leaves selection to the keys', () => {
    expect(loadLlmSettings({ ...XAI, LLM_MODE: 'live' }).agents).toBe('grok');
    expect(loadLlmSettings({ ...XAI, LLM_MODE: 'sentinel_value' }).agents).toBe('grok');
    expect(loadLlmSettings({ ...XAI, LLM_MODE: ' MOCK ' }).agents).toBe('mock');
  });

  it('LLM_MODE=mock ignores a provider that would lack its key', () => {
    expect(loadLlmSettings({ LLM_MODE: 'mock', AGENT_PROVIDER: 'grok' }).agents).toBe('mock');
  });

  it('rejects unknown choices, bad timeouts and insecure base URLs', () => {
    expect(() => loadLlmSettings({ AGENT_PROVIDER: 'gpt' })).toThrow(LlmConfigError);
    expect(() => loadLlmSettings({ MODERATOR_TIMEOUT_MS: '12' })).toThrow(LlmConfigError);
    expect(() => loadLlmSettings({ ...XAI, XAI_BASE_URL: 'http://api.example.com/v1' })).toThrow('XAI_BASE_URL');
    expect(loadLlmSettings({ ...XAI, XAI_BASE_URL: 'http://127.0.0.1:9999/v1/' }).xaiBaseUrl).toBe('http://127.0.0.1:9999/v1');
  });

  it('applies the documented defaults', () => {
    const settings = loadLlmSettings({ ...XAI });
    expect(settings).toMatchObject({
      grokModel: 'grok-4.6',
      grokModeratorModel: 'grok-4.6',
      xaiBaseUrl: 'https://api.x.ai/v1',
      openrouterBaseUrl: 'https://openrouter.ai/api/v1',
      agentModel: 'claude-opus-5',
      agentEffort: 'medium',
      moderatorModel: 'claude-opus-5',
      moderatorEffort: 'low',
      moderatorTimeoutMs: 30_000,
      icebreakerModel: 'openai/gpt-6.1-sol',
      icebreakerEffort: 'high',
      icebreakerTimeoutMs: 180_000,
    });
    for (const off of ['off', 'none', 'builtin', 'OFF']) {
      expect(loadLlmSettings({ ICEBREAKER_MODEL: off }).icebreakerModel).toBeNull();
    }
  });
});

describe('the lobby model list (05 section 2.2)', () => {
  it('lists only models whose keys are set, in the documented order', () => {
    const ids = aiModelOptions(loadLlmSettings({ ...XAI, ...OR, ...CLAUDE })).map((option) => option.id);
    expect(ids).toEqual([
      'grok:grok-4.6',
      'openrouter:deepseek/deepseek-v4.1-flash-1017',
      'openrouter:~z-ai/glm-flash-latest',
      'openrouter:openai/gpt-6.1-terra',
      'openrouter:openai/gpt-6-luna',
      'openrouter:anthropic/claude-haiku-5.5',
      'claude:claude-opus-5',
    ]);
    expect(aiModelOptions(loadLlmSettings({ ...XAI }))).toEqual([{ id: 'grok:grok-4.6', label: 'grok-4.6 (xAI)' }]);
    expect(aiModelOptions(loadLlmSettings({ ...CLAUDE }))).toEqual([
      { id: 'claude:claude-opus-5', label: 'claude-opus-5 (Anthropic)' },
    ]);
  });

  it('adds a custom OpenRouter model once, and defaults to the agent provider own model', () => {
    const settings = loadLlmSettings({ ...OR, ...XAI, AGENT_PROVIDER: 'openrouter', OPENROUTER_MODEL: 'acme/custom-1' });
    const options = aiModelOptions(settings);
    expect(options.at(-1)).toEqual({ id: 'openrouter:acme/custom-1', label: 'acme/custom-1 (OpenRouter)' });
    expect(options.filter((option) => option.id === 'openrouter:acme/custom-1')).toHaveLength(1);
    expect(defaultAiModelId(settings)).toBe('openrouter:acme/custom-1');
    expect(defaultAiModelId(loadLlmSettings({ ...XAI, ...OR }))).toBe('grok:grok-4.6');
    expect(defaultAiModelId(loadLlmSettings({}))).toBeNull();
  });

  it('the runtime options list the preselected model first and keep the rest in order', () => {
    const live = buildLlmRuntimeOptions(loadLlmSettings({ ...XAI, ...OR, AGENT_PROVIDER: 'openrouter' }));
    expect(live.llmMode).toBe('live');
    expect(live.models?.[0]?.id).toBe('openrouter:deepseek/deepseek-v4.1-flash-1017');
    expect(live.models?.map((model) => model.id)).toContain('grok:grok-4.6');
    expect(live.models).toHaveLength(6);
  });
});

describe('runtime selection between mock and live', () => {
  it('mock settings supply the scripted factory and fresh personas without a live provider', () => {
    const options = buildLlmRuntimeOptions(loadLlmSettings({ ...XAI, LLM_MODE: 'mock' }));
    expect(options.llmMode).toBe('mock');
    expect(options.models).toEqual([]);
    expect(options.services?.brainFactory).toBeTypeOf('function');
    expect(options.services?.personas).toBeDefined();
    expect(options.services?.moderator).toBeUndefined();
    expect(options.services?.questions).toBeUndefined();
  });

  it('live settings supply the Brain factory, personas and Narrator, and the pool only with OpenRouter', () => {
    const grokOnly = buildLlmRuntimeOptions(loadLlmSettings({ ...XAI }));
    expect(grokOnly.services?.brainFactory).toBeTypeOf('function');
    expect(grokOnly.services?.moderator).toBeDefined();
    expect(grokOnly.services?.personas).toBeDefined();
    expect(grokOnly.services?.screeningTimeoutMs).toBe(30_000);
    expect(grokOnly.services?.questions).toBeUndefined();

    const withPool = buildLlmRuntimeOptions(loadLlmSettings({ ...XAI, ...OR }));
    expect(withPool.services?.questions?.prefetch).toBeTypeOf('function');
    expect(withPool.services?.dispose).toBeTypeOf('function');
    withPool.services?.dispose?.();

    const off = buildLlmRuntimeOptions(loadLlmSettings({ ...XAI, ...OR, ICEBREAKER_MODEL: 'builtin' }));
    expect(off.services?.questions).toBeUndefined();
  });

  it('scripted agents with a live Narrator keep the scripted Brain and lobby', () => {
    const options = buildLlmRuntimeOptions(loadLlmSettings({ ...OR, AGENT_PROVIDER: 'mock' }));
    expect(options.llmMode).toBe('mock');
    expect(options.services?.brainFactory).toBeTypeOf('function');
    expect(options.services?.moderator).toBeDefined();
  });
});
