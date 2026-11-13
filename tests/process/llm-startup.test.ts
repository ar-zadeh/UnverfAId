import { describe, expect, it } from 'vitest';
import { spawnCommand } from '../helpers/process.js';
import { useProjectFixtures } from '../helpers/project-fixture.js';

const ENTRY_ARGS = ['--import', 'tsx', 'src/server/index.ts'] as const;
const newFixture = useProjectFixtures();

describe('LLM configuration at startup (05 section 2.1)', () => {
  it('an explicit provider without its key stops startup with one line and no listening socket', async () => {
    const fixture = newFixture();
    const result = await spawnCommand(process.execPath, [...ENTRY_ARGS], {
      cwd: fixture.root,
      env: { PORT: '39871', AGENT_PROVIDER: 'grok', OPENROUTER_API_KEY: 'sentinel_llm_startup_key_12345' },
      timeoutMs: 15_000,
    });
    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim().split(/\r?\n/)).toEqual(['Invalid LLM configuration: agents: grok requires XAI_API_KEY.']);
    expect(result.stderr).not.toContain('sentinel_llm_startup_key_12345');
  });
});
