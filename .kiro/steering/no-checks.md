---
inclusion: always
---
# Do not run checks: the user checks every change by hand

This rule overrides every other instruction about verification: in build/ documents
("Done means ... the whole suite and the browser suite pass", "Run ...", "Record browser
checks ..."), in .kiro/specs task lists, and in agent prompts.

Never run, start or schedule any of these:
- tests of any kind: `npm test`, `npm run test*`, `npx vitest`, the browser suite
  (`AAH_E2E=1`, tests/e2e, large-table or any 16-seat run), property or soak runs;
- type checks and builds: `npm run typecheck`, `npx tsc`, `npm run build`, `npx vite build`;
- the game itself: `npm run dev`, `npm start`, `npx vite`, `npx tsx src/server/...`, any
  server, browser, Playwright/Chromium session, or script that plays or simulates a game;
- asset checks: `npm run assets:restore`, `sha256sum -c`, healthcheck scripts.

What to do instead:
- Write the code. Where the change makes an existing test wrong, edit that test so it matches
  the new behaviour, and add the tests the spec asks for, but do not run them.
- Read code and use search to make sure an edit fits (imports, names, call sites).
- End with a short report: files changed, tests edited or added, and "Not run, by request:
  the user checks by hand." Never claim that a check passed.
- `npm ci` / `npm install` are allowed when a dependency is missing; they are not checks.
