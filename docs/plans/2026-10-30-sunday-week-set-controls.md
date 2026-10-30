# Sunday calendar weeks and simpler set editing

**Goal:** Remove the routine per-set Discard changes button and show Calendar weeks Sunday–Saturday.

**Design:** Existing number inputs and save/unlog checks remain the set-editing controls. Conflict recovery retains its explicit choices. Calendar computes a Sunday-start civil date range and uses it consistently for displayed days, event loading, arrows, Today, and move choices. Month layout, workout dates/identities, and Progress's existing weekly aggregation remain unchanged.

**Baseline:** fetched origin/main matches 6e7d120. Reuse the clean isolated worktree on codex/sunday-week-set-controls. Preserve unrelated primary-checkout documents.

**Ownership:** Coordinator owns WorkoutCard, its affected tests, active-workout-details E2E, design documentation, integration/browser runtime/release. Calendar worker owns date-key helper/tests, Calendar page/tests, and affected calendar E2E assertions. Independent verifier reviews combined behavior and code; no shared runtime changes.

## Implementation and verification

1. Characterize routine set editing without Discard; retain conflict recovery and saving/undo guards. Update regressions that used the removed action to exercise manual correction or retry.
2. Add Calendar-specific Sunday week calculation with Sunday/Saturday, year/month and DST boundary coverage. Keep Progress's Monday helper unchanged. Update page/E2E expectations and verify arrows/Today/current-day selection.
3. Run focused unit tests, typecheck/lint, and both-engine affected browser workflows with disposable data. Inspect 375×812 and 393×852 phone screenshots.
4. Independently review requirements and code, then run required release checks. Commit/push and use the established guarded staging/promotion process within prior authorization. Record actual evidence and limitations.

## Evidence

- Implementation complete: only the routine planned-set Discard changes control was removed; direct correction and the existing save/unlog checks remain. Conflict recovery keeps its explicit choices. No API, schema, scheduling, or Progress aggregation change.
- Set-control regression observed failing before removal; 58/58 editor/superset tests pass. Calendar regression observed failing against Monday behavior; 99/99 focused Calendar/date/Progress tests pass under America/Los_Angeles, covering Sunday/Saturday, month/year, and DST boundaries. Independent review passed 105/105 affected tests with no code/spec blockers.
- Typecheck, strict lint, and production dependency audit passed (0 vulnerabilities). Both-engine affected browser cohort 34/34 passed with zero retries. Captures/evidence: `.playwright/sunday-week-set-controls/` and `.playwright/local-focused-314a2e91-2db3-452a-8498-19e354dc47de/`.
- Independent visual review of six WebKit captures passed: 375/393px normal and enlarged set rows, Sunday–Saturday week header/day order, and Month sanity view. No clipping or control blocker found. Full same-commit CI/staging/promotion remain the release gates. Live baseline remains `6e7d120`. Private release receipts will be stored in `.playwright/sunday-week-set-controls/release/`; no physical-iPhone verification claim.
