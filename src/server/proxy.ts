// Trusted ingress (build/09 "Capacity and admission" and "Local and single-process production").
// A forwarded client address is believed only when the TCP peer, and every hop to its right in the
// `X-Forwarded-For` chain, is a configured proxy. With no configured proxy the peer address is the
// client address and the header is ignored, so a browser cannot choose its own accounting bucket.

import net from 'node:net';

/** The `TRUSTED_PROXIES` value is unusable. The message names the entry and no other setting. */
export class ProxyConfigError extends Error {
  readonly setting = 'TRUSTED_PROXIES';

  constructor(message: string) {
    super(message);
    this.name = 'ProxyConfigError';
  }
}

/** The longest forwarded chain examined, counted from the right. */
const MAX_FORWARDED_ENTRIES = 32;

const MAPPED_V4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

/**
 * The canonical text of an IP literal, or null. IPv6 is lower-case and compressed, and an
 * IPv4-mapped IPv6 address becomes the IPv4 address, so one client has one accounting key.
 * Zone ids and brackets are dropped. A port or any other suffix makes the value invalid.
 */
export function normalizeAddress(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  let text = value.trim();
  if (text.startsWith('[') && text.endsWith(']')) {
    text = text.slice(1, -1);
  }
  const zone = text.indexOf('%');
  if (zone !== -1) {
    text = text.slice(0, zone);
  }
  if (net.isIPv4(text)) {
    return text;
  }
  if (!net.isIPv6(text)) {
    return null;
  }
  let canonical: string;
  try {
    canonical = new URL(`http://[${text}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const mapped = MAPPED_V4.exec(canonical);
  if (mapped !== null) {
    const high = Number.parseInt(mapped[1] ?? '', 16);
    const low = Number.parseInt(mapped[2] ?? '', 16);
    return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  }
  return canonical;
}

export interface TrustedProxies {
  /** Number of configured addresses and subnets. */
  readonly count: number;
  /** Whether `address` belongs to a configured proxy. */
  isTrusted(address: string | undefined): boolean;
  /**
   * The client address for a request: the peer unless the peer is trusted, then the nearest
   * untrusted address in the forwarded chain. An unparseable entry stops the walk at the last
   * address already vouched for, so a bad header cannot select another bucket.
   */
  clientAddress(peer: string | undefined, forwardedFor: string | readonly string[] | undefined): string;
}

function toEntries(forwardedFor: string | readonly string[] | undefined): string[] {
  if (forwardedFor === undefined) {
    return [];
  }
  const joined = typeof forwardedFor === 'string' ? forwardedFor : forwardedFor.join(',');
  const entries = joined.split(',');
  return entries.length > MAX_FORWARDED_ENTRIES ? entries.slice(-MAX_FORWARDED_ENTRIES) : entries;
}

function describeEntry(entry: string): string {
  return JSON.stringify(entry.length > 64 ? `${entry.slice(0, 64)}...` : entry);
}

/**
 * Parses a comma-separated list of IP addresses and CIDR subnets. A blank value trusts nobody.
 * Wildcards, host names, and a zero-length prefix are refused: trusting every address would let
 * any browser choose its own client address.
 */
export function parseTrustedProxies(raw: string | undefined): TrustedProxies {
  const list = new net.BlockList();
  let count = 0;
  for (const part of (raw ?? '').split(',')) {
    const entry = part.trim();
    if (entry === '') {
      continue;
    }
    const slash = entry.indexOf('/');
    if (slash === -1) {
      const address = normalizeAddress(entry);
      if (address === null) {
        throw new ProxyConfigError(`Invalid TRUSTED_PROXIES entry ${describeEntry(entry)}: expected an IP address or a CIDR subnet.`);
      }
      list.addAddress(address, net.isIPv4(address) ? 'ipv4' : 'ipv6');
    } else {
      const address = entry.slice(0, slash).trim();
      const prefixText = entry.slice(slash + 1).trim();
      const family = net.isIPv4(address) ? 'ipv4' : net.isIPv6(address) ? 'ipv6' : null;
      const limit = family === 'ipv4' ? 32 : 128;
      if (family === null || !/^[0-9]{1,3}$/.test(prefixText) || Number(prefixText) > limit) {
        throw new ProxyConfigError(`Invalid TRUSTED_PROXIES entry ${describeEntry(entry)}: expected an IP address or a CIDR subnet.`);
      }
      if (Number(prefixText) === 0) {
        throw new ProxyConfigError(`Refused TRUSTED_PROXIES entry ${describeEntry(entry)}: a zero-length prefix would trust every address.`);
      }
      list.addSubnet(address, Number(prefixText), family);
    }
    count += 1;
  }

  const isTrusted = (address: string | undefined): boolean => {
    const normalized = normalizeAddress(address);
    if (count === 0 || normalized === null) {
      return false;
    }
    return list.check(normalized, net.isIPv4(normalized) ? 'ipv4' : 'ipv6');
  };

  return {
    count,
    isTrusted,
    clientAddress(peer, forwardedFor): string {
      const peerAddress = normalizeAddress(peer);
      if (peerAddress === null) {
        return 'unknown';
      }
      if (!isTrusted(peerAddress)) {
        return peerAddress;
      }
      let client = peerAddress;
      const entries = toEntries(forwardedFor);
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const hop = normalizeAddress(entries[index]);
        if (hop === null) {
          return client;
        }
        client = hop;
        if (!isTrusted(hop)) {
          return client;
        }
      }
      return client;
    },
  };
}

/** The default: no proxy is trusted and forwarded headers are ignored. */
export const NO_TRUSTED_PROXIES: TrustedProxies = parseTrustedProxies(undefined);
