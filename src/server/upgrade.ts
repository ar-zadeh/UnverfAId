/** Result of classifying an upgrade request target. `ws` means exactly `/ws` before any query. */
export type UpgradeClass = 'ws' | 'other';

const WS_PATH = '/ws';
const CRLF = '\r\n';

const REFUSAL_BODY: Readonly<Record<404 | 503, { reason: string; body: string }>> = {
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
export function formatRefusal(status: 404 | 503): Buffer {
  const { reason, body } = REFUSAL_BODY[status];
  const head =
    `HTTP/1.1 ${status} ${reason}${CRLF}` +
    `Connection: close${CRLF}` +
    `Content-Length: ${Buffer.byteLength(body, 'ascii')}${CRLF}` +
    CRLF;
  return Buffer.from(head + body, 'ascii');
}
