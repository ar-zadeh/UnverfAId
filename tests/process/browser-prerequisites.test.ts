import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tools = vi.hoisted(() => ({ browser: null as string | null, openssl: false }));
vi.mock('../helpers/browser.js', () => ({ Browser: class {}, findBrowser: () => tools.browser }));
vi.mock('../helpers/e2e-stack.js', () => ({ haveOpenssl: () => tools.openssl, startStack: vi.fn() }));

beforeEach(() => { vi.resetModules(); tools.browser = null; tools.openssl = false; });
afterEach(() => vi.unstubAllEnvs());

describe('explicit browser release gate prerequisites', () => {
  it('leaves the default suite opt-out', async () => {
    vi.stubEnv('AAH_E2E', '');
    expect((await import('../helpers/e2e-session.js')).E2E_ENABLED).toBe(false);
  });
  it('fails an explicitly requested gate when no browser is installed', async () => {
    vi.stubEnv('AAH_E2E', '1');
    tools.openssl = true;
    await expect(import('../helpers/e2e-session.js')).rejects.toThrow(/Chrome|Edge|AAH_CHROME/);
  });
  it('fails an explicitly requested gate when openssl is absent', async () => {
    vi.stubEnv('AAH_E2E', '1');
    tools.browser = 'test-browser';
    await expect(import('../helpers/e2e-session.js')).rejects.toThrow(/openssl/i);
  });
  it('enables the requested gate when both tools are present', async () => {
    vi.stubEnv('AAH_E2E', '1');
    tools.browser = 'test-browser';
    tools.openssl = true;
    expect((await import('../helpers/e2e-session.js')).E2E_ENABLED).toBe(true);
  });
});
