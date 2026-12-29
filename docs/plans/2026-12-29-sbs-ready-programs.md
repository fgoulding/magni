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

## Decisions and verification

- The follow-up request changes each session to a main lift, a single accessory and an accessory pair. The shared preview shows four lifts and only expands the chosen day. Three sets per accessory, editable rep range, with up to eight accessories per day. A new name or switch between bodyweight and loaded work starts with a new identity. Pairing alone retains history.
- The 21-week main-lift wave tables matched the supplied workbook. The seven-week deload omits the final rep-out per the supplied instructions. Explicit training maxes and earned decimals survive continuation. Do not seed ambiguous 100 lb legacy placeholders. Use training dates in the account time zone and start another block only on confirmation.
- Final local verification passed 1,374 tests across 144 files, with 87.98% statements, 82.38% branches, 94.6% functions and 91.22% lines. TypeScript and strict lint passed. Independent verification ran 63 complete sessions and checked an in-workout max edit, accessory carry, three deloads and the return to block one. Review found and prompted fixes for stale-device saves, duplicate schedules from separate tabs, revised progression identities, renamed accessories, independent custom copies and warmups. No database migration.
- Inspected 375 and 393 px WebKit phone captures including enlarged text, setup, splits, pair editor, live weight previews, saved versus adjusted work, plus a 1,280 px desktop review. Browser setup makes no draft writes. One Chromium check missed a click after resizing a single page. Isolated viewport cases preserve the assertions and 12 repeated Chromium and WebKit cases passed without retries. Local private evidence under .playwright/e2e-Sh110u/.
- The required production dependency audit initially failed. Updated Next.js within 16.4 and refreshed affected cross-spawn and semver lock entries. Production audit and build passed. Recheck strict lint, coverage and complete release suite on the committed candidate. Staging and live status are recorded separately in private release receipts. No physical-device verification claimed.
