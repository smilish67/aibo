# Aibo

대화가 요약된 뒤와 새 기능을 시작할 때 AGENTS.md와 [docs/direction.md](docs/direction.md)를 다시 읽는다. 실제 사용 장면 하나와 완료 기준을 먼저 기록한다. 사용자가 정할 사항만 선택지와 추천안으로 묻고, 나머지는 직접 해결한다. 어려운 점은 다른 방식으로 구현하기 전에 알린다.

아이보는 세션을 유지하며 말하고 화면과 도구를 다룬다. 사용자 문장으로 실행을 결정하는 정규식과 낱말 규칙은 만들지 않는다. 읽은 자료는 근거로만 쓰고 접근 권한, 공유 대상, 실제 저장 결과를 확인한다. 새로운 부탁도 실제 모델과 앱으로 독립 검수하고 미확인 범위를 표시한다. 화면 변경은 docs/UX-RULES.md를 우선하고 [.agents/skills/apple-design/SKILL.md](.agents/skills/apple-design/SKILL.md)로 검수한다.

Read docs/AIBO-HANDOVER-SPEC.md and docs/interfaces.md before making changes. The supplied HTML is visual reference only. For the UX branch the maintainer explicitly superseded the MIT-only and clean-room sourcing requirements on 2026-12-18. See docs/ux/upstream.md for the new scope. Keep the original handover intact as the v1 record.

Read docs/UX-RULES.md before any product change. The user's prohibitions in it take precedence over conflicting examples in the handover. The coordinator freezes tests/e2e/ux-rules.spec.ts with the user's four assertions. Do not edit, weaken or skip the UX gate. Before any worker integration, independently audit the five checks in section 6 against the proposed tree and require all five to pass. Never run the old deployment or GPU workers as part of UX checks.

Use docs/ux/experience.md to plan the interaction around the user's actual task. Check where the user starts, where they return, what was saved, and what happens on failure. Distinguish design proposals from verified behavior.

- Workers must never modify packages/protocol, apps/core/db, apps/core/src/contract.ts, the handover, or the contract lock. Ask the coordinator for any required change.
- Own only the paths named in your dispatch. Do not edit the root lockfile or shared package metadata. Commit your changes on your own branch. No pushes, merging, history rewriting, other workers, or configuration changes by workers.
- Read the pinned upstream UI sources for your feature. Prefer working upstream components with their actual interactions and native Aibo data. Record file locations, revisions, changes and attribution for every reused part. Preserve license and copyright notices. Use only the vetted sources in docs/ux/upstream.md. Never import proprietary bundles, private product assets or unreviewed remote executable code. No separate app logins, hosted dependencies or iframe replicas.
- Keep all Cubism SDK, runtime scripts, motion data and model files in an external character mount. No logs of codes, credentials or request bodies. No public network exposure.
- Only the five tab kinds in the shared protocol. No dedicated diff tab, persistent bottom execution strip, canvas checkboxes or mobile pin-card button.
- Run npm ci, npm run verify and relevant package tests. Use isolated profiles, temporary directories and databases. Keep visible desktop focus with the user. Do not run tests against live user projects or deploy, send, delete or spend on the user's behalf.
- Section 9 acceptance evidence is required. Also show keyboard and pointer journeys in the running app, the smallest supported viewport and the single-item state. Report differences from the source product and what was simulated. No integration before acceptance. Section 9 alone does not establish UX parity.
