import { describe, expect, it } from 'vitest';
import { HostingConfigError, loadHostingConfig } from '../../src/server/config.js';
import { NO_TRUSTED_PROXIES, normalizeAddress, parseTrustedProxies, ProxyConfigError } from '../../src/server/proxy.js';

describe('normalizeAddress', () => {
  it('canonicalizes IPv6, unwraps IPv4-mapped addresses, and refuses anything that is not a bare IP', () => {
    expect(normalizeAddress('203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeAddress('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeAddress('::FFFF:cb00:7107')).toBe('203.0.113.7');
    expect(normalizeAddress('2001:0DB8:0:0:0:0:0:1')).toBe('2001:db8::1');
    expect(normalizeAddress('[2001:db8::1]')).toBe('2001:db8::1');
    expect(normalizeAddress('fe80::1%eth0')).toBe('fe80::1');
    for (const bad of ['', 'unknown', '203.0.113.7:4000', '203.0.113.256', '1.2.3', 'example.test', undefined]) {
      expect(normalizeAddress(bad), String(bad)).toBeNull();
    }
  });
});

describe('parseTrustedProxies', () => {
  it('trusts nobody by default and ignores forwarded headers', () => {
    for (const proxies of [NO_TRUSTED_PROXIES, parseTrustedProxies(''), parseTrustedProxies(' , ')]) {
      expect(proxies.count).toBe(0);
      expect(proxies.isTrusted('127.0.0.1')).toBe(false);
      expect(proxies.clientAddress('127.0.0.1', '198.51.100.9')).toBe('127.0.0.1');
    }
  });

  it('matches addresses, subnets, and IPv4-mapped peers', () => {
    const proxies = parseTrustedProxies('10.1.2.3, 172.16.0.0/12, 2001:db8::/32');
    expect(proxies.count).toBe(3);
    expect(proxies.isTrusted('10.1.2.3')).toBe(true);
    expect(proxies.isTrusted('::ffff:10.1.2.3')).toBe(true);
    expect(proxies.isTrusted('172.31.255.255')).toBe(true);
    expect(proxies.isTrusted('172.32.0.1')).toBe(false);
    expect(proxies.isTrusted('2001:db8:ffff::1')).toBe(true);
    expect(proxies.isTrusted('2001:db9::1')).toBe(false);
    expect(proxies.isTrusted('10.1.2.4')).toBe(false);
    expect(proxies.isTrusted(undefined)).toBe(false);
  });

  it.each(['*', 'true', 'proxy.example.test', '10.0.0.0/33', '10.0.0.0/', '10.0.0.0/-1', '::/129', 'nope/8', '0.0.0.0/0', '::/0'])(
    'refuses the entry %s',
    (entry) => {
      expect(() => parseTrustedProxies(`10.0.0.1,${entry}`)).toThrow(ProxyConfigError);
    },
  );

  it('names the refused entry and the setting, and nothing else', () => {
    expect(() => parseTrustedProxies('10.0.0.1, bogus')).toThrow(/TRUSTED_PROXIES entry "bogus"/);
  });
});

describe('clientAddress', () => {
  const proxies = parseTrustedProxies('127.0.0.1, 10.0.0.0/8');

  it('uses the peer when the peer is not a trusted proxy, whatever the header says', () => {
    expect(proxies.clientAddress('198.51.100.4', '203.0.113.7')).toBe('198.51.100.4');
    expect(proxies.clientAddress('::ffff:198.51.100.4', '203.0.113.7')).toBe('198.51.100.4');
  });

  it('uses the nearest untrusted address, so an address the client added on the left is ignored', () => {
    expect(proxies.clientAddress('127.0.0.1', '203.0.113.7')).toBe('203.0.113.7');
    expect(proxies.clientAddress('127.0.0.1', '6.6.6.6, 203.0.113.7')).toBe('203.0.113.7');
    expect(proxies.clientAddress('127.0.0.1', '6.6.6.6, 203.0.113.7, 10.2.3.4')).toBe('203.0.113.7');
    expect(proxies.clientAddress('127.0.0.1', ['6.6.6.6', '203.0.113.7, 10.2.3.4'])).toBe('203.0.113.7');
  });

  it('falls back to the last vouched-for hop for a missing, empty, or malformed chain', () => {
    expect(proxies.clientAddress('127.0.0.1', undefined)).toBe('127.0.0.1');
    expect(proxies.clientAddress('127.0.0.1', '')).toBe('127.0.0.1');
    expect(proxies.clientAddress('127.0.0.1', 'not-an-ip')).toBe('127.0.0.1');
    expect(proxies.clientAddress('127.0.0.1', '203.0.113.7, garbage, 10.0.0.9')).toBe('10.0.0.9');
    expect(proxies.clientAddress('127.0.0.1', '10.0.0.8, 10.0.0.9')).toBe('10.0.0.8');
  });

  it('examines at most the 32 rightmost entries', () => {
    const chain = ['203.0.113.7', ...Array.from({ length: 40 }, () => '10.0.0.9')].join(', ');
    expect(proxies.clientAddress('127.0.0.1', chain)).toBe('10.0.0.9');
  });

  it('reports unknown for a missing peer', () => {
    expect(proxies.clientAddress(undefined, '203.0.113.7')).toBe('unknown');
  });
});

describe('loadHostingConfig', () => {
  it('binds loopback in development and ignores BIND_HOST there', () => {
    expect(loadHostingConfig({}, 'development').host).toBe('127.0.0.1');
    expect(loadHostingConfig({ BIND_HOST: '0.0.0.0' }, 'development').host).toBe('127.0.0.1');
    expect(loadHostingConfig({ BIND_HOST: 'not a host' }, 'development').host).toBe('127.0.0.1');
  });

  it('binds all interfaces in production by default and accepts an IP literal', () => {
    expect(loadHostingConfig({}, 'production').host).toBe('0.0.0.0');
    expect(loadHostingConfig({ BIND_HOST: '' }, 'production').host).toBe('0.0.0.0');
    expect(loadHostingConfig({ BIND_HOST: '127.0.0.1' }, 'production').host).toBe('127.0.0.1');
    expect(loadHostingConfig({ BIND_HOST: '::' }, 'production').host).toBe('::');
    expect(loadHostingConfig({ BIND_HOST: '[::1]' }, 'production').host).toBe('::1');
    expect(() => loadHostingConfig({ BIND_HOST: 'example.test' }, 'production')).toThrow(HostingConfigError);
  });

  it('reads the shutdown timeout with a default and strict bounds', () => {
    expect(loadHostingConfig({}, 'production').shutdownTimeoutMs).toBe(10_000);
    expect(loadHostingConfig({ SHUTDOWN_TIMEOUT_MS: '2500' }, 'production').shutdownTimeoutMs).toBe(2_500);
    for (const bad of ['999', '120001', '1e4', '-5', '10.5', 'soon']) {
      expect(() => loadHostingConfig({ SHUTDOWN_TIMEOUT_MS: bad }, 'production'), bad).toThrow(HostingConfigError);
    }
  });

  it('parses TRUSTED_PROXIES and rejects an invalid list in either mode', () => {
    expect(loadHostingConfig({ TRUSTED_PROXIES: '10.0.0.0/8' }, 'production').trustedProxies.count).toBe(1);
    expect(loadHostingConfig({}, 'production').trustedProxies.count).toBe(0);
    expect(() => loadHostingConfig({ TRUSTED_PROXIES: '*' }, 'development')).toThrow(ProxyConfigError);
  });
});
