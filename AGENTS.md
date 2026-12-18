# Aibo

Product SSOT is docs/AIBO-HANDOVER-SPEC.md. Read it before making changes. The supplied HTML is visual reference only. Read docs/interfaces.md for the agreed package boundaries and interoperability details.

- Workers must never modify packages/protocol, apps/core/db, apps/core/src/contract.ts, the handover, or the contract lock. Ask the coordinator for any required change.
- Own only the paths named in your dispatch. Do not edit the root lockfile or shared package metadata. Commit your changes on your own branch. No pushes, merging, history rewriting, other workers, or configuration changes by workers.
- Write clean-room MIT code. Do not fetch, read or copy Plane, Buzz, Slack or AFFiNE server/application source. Only the approved MIT BlockSuite engine packages and MIT Orca fork boundary may be reused for those product surfaces. Keep all Cubism SDK, runtime scripts, motion data and model files in an external character mount. No logs of codes, credentials or request bodies. No public network exposure.
- Only the five tab kinds in the shared protocol. No dedicated diff tab, persistent bottom execution strip, canvas checkboxes or mobile pin-card button.
- Run npm ci, npm run verify and relevant package tests. Use isolated profiles, temporary directories and databases. Keep visible desktop focus with the user. Do not run tests against live user projects or deploy, send, delete or spend on the user's behalf.
- Section 9 acceptance evidence is required. Report exactly what ran, what was simulated, and any unmet hardware, integration or external dependencies. No integration before acceptance.
