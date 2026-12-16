## 1. CI separation and portable validation

- [ ] 1.1 Add lightweight current-PR label check, remove label-only events from expensive CI and keep current merge enforcement.
- [ ] 1.2 Enforce the fixed check workflow/job/command names and verify trigger separation.
- [ ] 1.3 Handle merged/closed and superseded PRs, preserve technical checks and verify race behavior.

## 2. Intake and historical compatibility

- [ ] 2.1 Correct archive semantics; enforce applied labels rather than archive status.
- [ ] 2.2 Allow historical labels on all closed issues and parents while retaining delivery validation and strict reopened checks.
- [ ] 2.3 Add explicit non-dispatchable native maintenance Task intake and regression tests.

## 3. Adoption and verification

- [ ] 3.1 Update managed instructions, skills, README, migration and ruleset guidance.
- [ ] 3.2 Run strict native OpenSpec validation and full project tests; record actual results.
- [ ] 3.3 Complete independent review and supervised live consumer pilot before release.

## 4. Standard adopting-repository contract

- [ ] 4.1 Enforce fixed check/nightly naming, shared runner expression, project entry points, common merge policy and independent lightweight gates.
- [ ] 4.2 Implement explicit ownership and guarded release upgrade with drift detection.
- [ ] 4.3 Implement and test standard main-health issue reconciliation.
- [ ] 4.4 Verify native pinned issues are excluded from all claims, including pin races.
- [ ] 4.5 Update glossary and migration guide; verify project-specific checks and protections survive adoption.
