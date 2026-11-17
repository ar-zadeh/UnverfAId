// Origin policy for account requests and WebSocket upgrades (build/09 "Accounts and owner approval").
// An origin is allowed when it equals the origin of APP_PUBLIC_URL. In development the origin of the
// request's own Host header is allowed too, because the Vite proxy preserves Host and Origin.
// In any mode a request that reached the server on a loopback host (localhost, 127.0.0.1, [::1])
// may carry the same host as its Origin: that is how a built client served by `npm start` on this
// machine talks to its own server over plain http. Every non-loopback host keeps the exact-origin
// rule. Forwarded headers are never consulted: a deployment behind a proxy sets APP_PUBLIC_URL.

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

/** The host names of this machine: `URL.hostname` of http://localhost, http://127.0.0.1, http://[::1]. */
export function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/**
 * Whether a `Host` header value (host and optional port, nothing else) names this machine. Anything
 * that does not survive a round trip through the URL parser, such as a path or credentials, is not.
 */
export function isLoopbackHostHeader(host: string | undefined): boolean {
  if (host === undefined || host === '') {
    return false;
  }
  let url: URL;
  try {
    url = new URL(`http://${host}`);
  } catch {
    return false;
  }
  return url.host === host.toLowerCase() && isLoopbackHostname(url.hostname);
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
  /** True when this server is a local one: development, or an APP_PUBLIC_URL that names this machine. */
  private readonly localDeployment: boolean;

  constructor(options: OriginPolicyOptions) {
    this.publicOrigin = options.publicUrl === null ? null : canonicalOrigin(new URL(options.publicUrl).origin);
    this.allowHostOrigin = options.allowHostOrigin;
    this.localDeployment =
      options.allowHostOrigin ||
      (options.publicUrl !== null && isLoopbackHostname(new URL(options.publicUrl).hostname));
  }

  /**
   * JWT authorized parties use configured origins, plus loopback origins when the server is a local
   * one. A production server with a public APP_PUBLIC_URL accepts only that origin.
   */
  isAuthorizedParty(origin: string): boolean {
    const canonical = canonicalOrigin(origin);
    if (canonical === null) {
      return false;
    }
    if (canonical === this.publicOrigin) {
      return true;
    }
    const url = new URL(canonical);
    return this.localDeployment && url.protocol === 'http:' && isLoopbackHostname(url.hostname);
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
    if (host === undefined || host === '') {
      return false;
    }
    if (this.allowHostOrigin && canonical === `http://${host}`) {
      return true;
    }
    // Same-host origin on a loopback host, any mode: the request reached this machine by a name that
    // only this machine can resolve, so the page that sent it was served from here.
    return isLoopbackHostHeader(host) && new URL(canonical).host === host.toLowerCase();
  }
}
