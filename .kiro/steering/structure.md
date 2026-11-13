---
inclusion: always
---
# Structure
- src/shared/: contracts and pure logic used by both sides, such as schemas, types,
  and random.ts. No Node or DOM globals.
- src/server/: Express and ws server. Validates input at the trust boundary and
  holds server-only game state.
- src/client/: browser app, HUD, network client, and 3D scene.
- tests/: Vitest suites grouped by area. tests/helpers/ is the only place for fixtures.
- Work directly from build/ and the existing code. No per-feature spec files are used.
- Contract ownership: build/04-protocol-and-state.md owns wire fields and visibility.
  src/shared/ holds the contracts derived from it.
