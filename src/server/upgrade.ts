/** Result of classifying an upgrade request target. `ws` means exactly `/ws` before any query. */
export type UpgradeClass = 'ws' | 'other';

/** Statuses a refused upgrade can carry (build/09: 401 ticket or session, 403 approval, 404 path, 503 outage). */
export type RefusalStatus = 401 | 403 | 404 | 503;

const WS_PATH = '/ws';
const CRLF = '\r\n';

const REFUSAL_BODY: Readonly<Record<RefusalStatus, { reason: string; body: string }>> = {
  401: { reason: 'Unauthorized', body: 'Unauthorized' },
  403: { reason: 'Forbidden', body: 'Forbidden' },
  404: { reason: 'Not Found', body: 'Not Found' },
  503: { reason: 'Service Unavailable', body: 'Service Unavailable' },
};

/**
 * Classifies an HTTP request target (the raw string after the method, such as `/ws?x=1`).
 * The path is everything before the first `?`. Only a path equal to `/ws` is `ws`;
 * the query string is ignored. Fragments, trailing slashes, case changes, and other
 * prefixes are `other`.
 */
export function classifyUpgradePath(requestTarget: string): UpgradeClass {
  const queryStart = requestTarget.indexOf('?');
  const path = queryStart === -1 ? requestTarget : requestTarget.slice(0, queryStart);
  return path === WS_PATH ? 'ws' : 'other';
}

/**
 * Builds the raw HTTP/1.1 refusal written to an upgrade socket before it is destroyed.
 * Headers are exactly `Connection: close` and `Content-Length`, each line ends with CRLF,
 * and the body is ASCII.
 */
export function formatRefusal(status: RefusalStatus): Buffer {
  const { reason, body } = REFUSAL_BODY[status];
  const head =
    `HTTP/1.1 ${status} ${reason}${CRLF}` +
    `Connection: close${CRLF}` +
    `Content-Length: ${Buffer.byteLength(body, 'ascii')}${CRLF}` +
    CRLF;
  return Buffer.from(head + body, 'ascii');
}
