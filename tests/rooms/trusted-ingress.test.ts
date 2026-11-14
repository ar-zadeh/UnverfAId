import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { WebSocket } from 'ws';
import { parseTrustedProxies } from '../../src/server/proxy.js';
import { ticketSubprotocols } from '../../src/shared/access.js';
import { approvedUser, fetchTicket, startAccountServer } from '../helpers/account-server.js';
import { useTestServers } from '../helpers/server.js';

useTestServers();

/** Opens an admitted socket that sends `forwarded`, and returns the address the runtime accounts it under. */
async function accountedIp(trusted: string | undefined, forwarded: string | undefined): Promise<string> {
  const account = await startAccountServer({
    server: trusted === undefined ? {} : { trustedProxies: parseTrustedProxies(trusted) },
  });
  const seen: string[] = [];
  const connect = account.runtime.connect.bind(account.runtime);
  vi.spyOn(account.runtime, 'connect').mockImplementation((conn) => {
    seen.push(conn.ip);
    connect(conn);
  });
  const ticket = await fetchTicket(account, approvedUser(account, 'pat'));
  const ws = new WebSocket(`ws://127.0.0.1:${account.port}/ws`, ticketSubprotocols(ticket), {
    headers: { Origin: account.origin, ...(forwarded === undefined ? {} : { 'X-Forwarded-For': forwarded }) },
  });
  onTestFinished(() => {
    ws.terminate();
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => {
      resolve();
    });
    ws.once('error', reject);
  });
  expect(seen).toHaveLength(1);
  return seen[0] ?? '';
}

describe('WebSocket client address accounting', () => {
  it('uses the peer address when no proxy is configured, whatever X-Forwarded-For says', async () => {
    expect(await accountedIp(undefined, '203.0.113.7')).toBe('127.0.0.1');
  });

  it('uses the peer address when the peer is not a configured proxy', async () => {
    expect(await accountedIp('10.0.0.0/8', '203.0.113.7')).toBe('127.0.0.1');
  });

  it('believes the forwarded address from a configured proxy, and not an address the client prepended', async () => {
    expect(await accountedIp('127.0.0.1', '203.0.113.7')).toBe('203.0.113.7');
    expect(await accountedIp('127.0.0.0/8', '6.6.6.6, 203.0.113.7')).toBe('203.0.113.7');
  });

  it('keeps the peer address for a trusted proxy that forwards nothing usable', async () => {
    expect(await accountedIp('127.0.0.1', undefined)).toBe('127.0.0.1');
    expect(await accountedIp('127.0.0.1', 'not-an-ip')).toBe('127.0.0.1');
  });
});
