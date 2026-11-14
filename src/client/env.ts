/// <reference types="vite/client" />
// Build-time environment the client reads. A tiny module, so every file shares one fallback and tests
// outside Vite still resolve it.

/** The public base path, always ending in a slash. */
export function baseUrl(): string {
  const base = typeof import.meta.env?.BASE_URL === 'string' ? import.meta.env.BASE_URL : '/';
  return base.endsWith('/') ? base : `${base}/`;
}
