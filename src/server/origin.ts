// Origin policy for account requests and WebSocket upgrades (build/09 "Accounts and owner approval").
// An origin is allowed when it equals the origin of APP_PUBLIC_URL. In development the origin of the
// request's own Host header is allowed too, because the Vite proxy preserves Host and Origin.
// Forwarded headers are never consulted: a deployment behind a proxy sets APP_PUBLIC_URL.

/**
 * Returns the canonical origin of `value`, or null when it is missing, malformed, not http(s), or
 * not already in canonical form (for example a trailing slash or a path).
 */
export function canonicalOrigin(value: string | undefined): string | null {
  if (value === undefined || value === '' || value === 'null') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }
  if (url.username !== '' || url.password !== '') {
    return null;
  }
  return url.origin === value ? url.origin : null;
}

export interface OriginPolicyOptions {
  /** APP_PUBLIC_URL, or null when none is configured. */
  publicUrl: string | null;
  /** Accept `http://<Host>` as an origin. Development only. */
  allowHostOrigin: boolean;
}

export class OriginPolicy {
  private readonly publicOrigin: string | null;
  private readonly allowHostOrigin: boolean;

  constructor(options: OriginPolicyOptions) {
    this.publicOrigin = options.publicUrl === null ? null : canonicalOrigin(new URL(options.publicUrl).origin);
    this.allowHostOrigin = options.allowHostOrigin;
  }

  /** JWT authorized parties use configured origins, plus loopback origins in development. */
  isAuthorizedParty(origin: string): boolean {
    const canonical = canonicalOrigin(origin);
    if (canonical === null) {
      return false;
    }
    if (canonical === this.publicOrigin) {
      return true;
    }
    const url = new URL(canonical);
    return this.allowHostOrigin && url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  }

  /** Whether `origin` is acceptable for a request that carried `host`. */
  isAllowed(origin: string | undefined, host: string | undefined): boolean {
    const canonical = canonicalOrigin(origin);
    if (canonical === null) {
      return false;
    }
    if (this.publicOrigin !== null && canonical === this.publicOrigin) {
      return true;
    }
    return this.allowHostOrigin && host !== undefined && host !== '' && canonical === `http://${host}`;
  }
}
