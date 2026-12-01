// WebSocket admission (build/09 "Connection tickets and WebSocket admission").
// Before an upgrade completes, the server checks the path, the account configuration, the ticket
// from the `Sec-WebSocket-Protocol` header, the exact issuing origin, and live approval, all inside
// one eight-second deadline. A ticket is consumed even when the origin check fails. No check reads
// a URL, a cookie, or a browser-supplied user id.

import type { IncomingMessage } from 'node:http';
import { readTicketSubprotocol, type Principal } from '../shared/access.js';
import type { AccessService } from './access.js';
import type { OriginPolicy } from './origin.js';
import type { SocketTicketStore } from './socket-tickets.js';
import { classifyUpgradePath, type RefusalStatus } from './upgrade.js';

export const HANDSHAKE_DEADLINE_MS = 8_000;

export type UpgradeVerdict =
  | { ok: true; principal: Principal }
  | { ok: false; status: RefusalStatus };

export interface SocketAuthOptions {
  service: AccessService;
  tickets: SocketTicketStore;
  origins: OriginPolicy;
  deadlineMs?: number;
}

/** The offered subprotocols, split across repeated headers and commas. */
function offeredProtocols(req: IncomingMessage): string[] {
  const header = req.headers['sec-websocket-protocol'];
  const values = Array.isArray(header) ? header : header === undefined ? [] : [header];
  return values.flatMap((value) => value.split(',')).map((entry) => entry.trim()).filter((entry) => entry !== '');
}

/** `options` is null when accounts are not configured: `/ws` answers 503, other paths 404. */
export async function authorizeUpgrade(
  req: IncomingMessage,
  options: SocketAuthOptions | null,
): Promise<UpgradeVerdict> {
  if (classifyUpgradePath(req.url ?? '') !== 'ws') {
    return { ok: false, status: 404 };
  }
  if (options === null) {
    return { ok: false, status: 503 };
  }
  const service = options.service;
  const ticket = readTicketSubprotocol(offeredProtocols(req));
  if (ticket === null) {
    return { ok: false, status: 401 };
  }
  const originHeader = req.headers.origin;
  const origin = typeof originHeader === 'string' ? originHeader : '';

  // Consume first: the ticket is spent whether or not the origin turns out to be acceptable.
  const consumed = await options.tickets.consume(ticket, origin);
  if (!consumed.ok) {
    return { ok: false, status: consumed.reason === 'origin' ? 403 : consumed.reason === 'unavailable' ? 503 : 401 };
  }
  if (!options.origins.isAllowed(origin, req.headers.host)) {
    return { ok: false, status: 403 };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'unavailable'>((resolve) => {
    timer = setTimeout(() => {
      resolve('unavailable');
    }, options.deadlineMs ?? HANDSHAKE_DEADLINE_MS);
  });
  try {
    const outcome = await Promise.race([service.recheck(consumed.principal), deadline]);
    switch (outcome) {
      case 'approved':
        return { ok: true, principal: consumed.principal };
      case 'denied':
        return { ok: false, status: 403 };
      case 'invalid':
        return { ok: false, status: 401 };
      case 'unavailable':
        return { ok: false, status: 503 };
    }
  } finally {
    clearTimeout(timer);
  }
}
