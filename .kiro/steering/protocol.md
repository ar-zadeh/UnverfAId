---
inclusion: fileMatch
fileMatchPattern: ["src/shared/**/*.ts", "src/server/validation.ts", "src/client/net.ts"]
---
# Protocol changes
Read the relevant sections of build/04-protocol-and-state.md.
Update schema, sender, receiver, and contract tests together.
Unknown keys fail validation.
Documented reserved fields remain inert.
Test public and private projections across roles, modes, phases, and reconnects.
