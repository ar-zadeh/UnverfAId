import net from 'node:net';
import { performance } from 'node:perf_hooks';

export interface RawUpgradeOptions {
  port: number;
  /** Request target, for example `/ws` or `/ws?x=1`. */
  target: string;
  method?: string;
  /** Extra header lines. Each value is sent verbatim. */
  headers?: Readonly<Record<string, string>>;
}

/** A raw TCP client that sends one HTTP/1.1 upgrade request and records what comes back. */
export interface RawUpgradeClient {
  readonly socket: net.Socket;
  /** Every byte received so far. */
  bytes(): Buffer;
  /** `performance.now()` when the first response byte arrived. */
  firstByteAt(): number | undefined;
  /** `performance.now()` when the server's FIN arrived. */
  endedAt(): number | undefined;
  /** `performance.now()` when the socket fully closed. */
  closedAt(): number | undefined;
  /** Socket errors seen so far. */
  errors(): readonly Error[];
  /** Resolves with the FIN time, or rejects after `timeoutMs`. */
  waitForEnd(timeoutMs: number): Promise<number>;
  /** Resolves with the close time, or rejects after `timeoutMs`. */
  waitForClose(timeoutMs: number): Promise<number>;
  pause(): void;
  resume(): void;
  destroy(): void;
  resetAndDestroy(): void;
}

/**
 * Connects to 127.0.0.1, writes the upgrade request, and returns once the
 * request is written. The client never ends its own side unless the caller
 * does, so the caller controls whether the client closes.
 */
export async function openRawUpgrade(options: RawUpgradeOptions): Promise<RawUpgradeClient> {
  const socket = net.connect({ host: '127.0.0.1', port: options.port });
  const chunks: Buffer[] = [];
  const errors: Error[] = [];
  let firstByte: number | undefined;
  let endedAt: number | undefined;
  let closedAt: number | undefined;

  const ended = deferred<number>();
  const closed = deferred<number>();

  socket.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
    firstByte ??= performance.now();
  });
  socket.on('end', () => {
    endedAt ??= performance.now();
    ended.resolve(endedAt);
  });
  socket.on('close', () => {
    closedAt ??= performance.now();
    closed.resolve(closedAt);
  });
  socket.on('error', (error: Error) => {
    errors.push(error);
  });

  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });

  const method = options.method ?? 'GET';
  const extra = Object.entries(options.headers ?? {})
    .map(([name, value]) => `${name}: ${value}\r\n`)
    .join('');
  socket.write(
    `${method} ${options.target} HTTP/1.1\r\n` +
      `Host: 127.0.0.1:${options.port}\r\n` +
      'Connection: Upgrade\r\n' +
      'Upgrade: websocket\r\n' +
      'Sec-WebSocket-Version: 13\r\n' +
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
      extra +
      '\r\n',
  );

  return {
    socket,
    bytes: () => Buffer.concat(chunks),
    firstByteAt: () => firstByte,
    endedAt: () => endedAt,
    closedAt: () => closedAt,
    errors: () => [...errors],
    waitForEnd: (timeoutMs) => within(ended.promise, timeoutMs, 'server end of stream'),
    waitForClose: (timeoutMs) => within(closed.promise, timeoutMs, 'socket close'),
    pause: () => {
      socket.pause();
    },
    resume: () => {
      socket.resume();
    },
    destroy: () => {
      socket.destroy();
    },
    resetAndDestroy: () => {
      socket.resetAndDestroy();
    },
  };
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function within<T>(promise: Promise<T>, timeoutMs: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${what} not observed within ${timeoutMs} ms`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}
