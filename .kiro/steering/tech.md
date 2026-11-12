---
inclusion: always
---
# Tech
- Runtime: Node.js 24.x (engines field in package.json).
- Language: TypeScript with ESM across the project.
- Client: Vite for the browser build. Three.js is planned, not yet installed.
- Server: Express with ws for WebSocket transport.
- Validation: Zod schemas at trust boundaries.
- Tests: Vitest with deterministic fixtures. Use the Seeded_RNG (mulberry32 in
  src/shared/random.ts) instead of Math.random for anything that must repeat.
- Dependency boundaries:
  - src/client/ never imports from src/server/.
  - src/shared/ imports neither client nor server code and uses no Node or DOM globals.
  - Server imports use relative paths that end in .js.
- Scripts in package.json:
  - dev: server and client together.
  - dev:server: tsx watch on src/server/index.ts.
  - dev:client: Vite dev server.
  - build: Vite production build.
  - start: run the server in production mode.
  - typecheck: TypeScript checks for the shared, client, and server configs.
  - test: Vitest run.
  - assets:restore: optional, verified copy of the supplied runtime assets.
