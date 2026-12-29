# Ready programs and SBS Short Implementation Plan

**Goal:** Start a three-day SBS adaptation without entering the editor, calculate upcoming loads, and carry earned or adjusted maxes to the next block.

**Architecture:** Use seven explicit weeks per activation in the existing versioned editor document, transaction and occurrence model. Named progression rules operate on owned per-run lift state. No new storage schema. Read only the account's matching state, and use explicit scope on live changes.

**Tech stack:** Next.js, React, TypeScript, SQLite, Vitest and Playwright.

## Work and verification

1. Backend progression owner tests percentage bands, missing results, rounding, working-load carry, replay and deload, then implements the rule in program-editor/progression.ts, prescription.ts, document.ts, execution.ts and corresponding metadata and history handling. Run focused Vitest tests and review shared-state behavior.
2. Live controls owner tests two scopes, ownership, stale edits and save boundaries, then implements the workout adjustment service, route, controls and tests. Leave legacy programs compatible. Run focused Vitest checks.
3. Frontend owner tests Programs, library and preview flow, implements compact routes and setup, and preserves draft recovery, editor access and inactive user data. Run focused component tests.
4. Coordinator tests and implements plan generation, owned continuation and setup data, integrates the shared contracts and updates editor rule descriptions, docs and realistic browser workflows. Review day counts, missing max validation, units and starting dates, block transition, screen sizes and saved activity.
5. Independent verification reviews behavior and code, including scrolling and focus. Coordinator runs typecheck, strict lint, coverage, build and browser checks, and records evidence. Keep source materials and disposable data private.

Working branch codex/sbs-ready-programs at fetched main ea41f42. Preserve unrelated documents in primary checkout. Only coordinator owns Git, disposable browser server and integration.
