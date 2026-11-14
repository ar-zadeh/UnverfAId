// Container readiness probe. Match the production listener without reading any environment files.
import net from 'node:net';

const configured = process.env.BIND_HOST?.trim() || '0.0.0.0';
const bare = configured.startsWith('[') && configured.endsWith(']') ? configured.slice(1, -1) : configured;
const host = bare === '0.0.0.0' ? '127.0.0.1' : bare === '::' ? '::1' : bare;
const authority = net.isIPv6(host) ? `[${host}]` : host;
const port = process.env.PORT?.trim() || '3000';

try {
  const response = await fetch(`http://${authority}:${port}/ready`, { signal: AbortSignal.timeout(4_000) });
  await response.body?.cancel();
  process.exitCode = response.ok ? 0 : 1;
} catch {
  process.exitCode = 1;
}
