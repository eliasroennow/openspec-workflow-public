# Tasks

## 1. Check-proof rule for gate code, manifest and every Mergify file

- [x] 1.1 In `.mergify.yml`, rename "Workflow and Mergify changes need risk:high" to "Gate code, workflow and Mergify changes need Elias" and extend its `if` as in design Decision 1: the workflow regex, `files ~= ^(\.mergify(\.ya?ml)?$|\.mergify/|\.github/mergify\.ya?ml$)`, `files = workflow-ownership.json` and one `files = <path>` for each of the 16 gate code files from design Decision 2. Keep the success conditions exactly `label = risk:high` and `approved-reviews-by = eliasroennow`, and update the comment above the rule. Verify that the existing `assertOwnerOnlyForHigh` test passes after updating its regex expectation.
- [x] 1.2 In `ci/ruleset-template.test.mjs`, add a test that computes the gate code set (relative static imports, `export ... from` and literal `import('./x.mjs')` reached from `ci/risk-floor.mjs` and `ci/lifecycle.mjs`), fails on a non-literal `import(` in a gate module, and requires the rule's `files = ci/...` set to equal it. Verify that the test fails when one gate path is removed from the rule or an extra `ci/` path is added.
- [x] 1.3 In `ci/ruleset-template.test.mjs`, add a structural test with a small `if` evaluator (`base = main`, `files = x`, `files ~= re`, `or`): for every gate code file, `workflow-ownership.json` and every name in `mergifyPaths` of `ci/merge-gate.mjs`, a PR to `main` that changes only that file hits a protection whose success conditions require `approved-reviews-by = eliasroennow` and contain no `check-*` condition, so a fake `verified-merge-gate` success cannot merge it. Show that `ci/fallback-policy.json`, `README.md` and `ci/merge-gate.test.mjs` hit no such protection. Verify that mutations of the live file fail: `.mergify.yml` dropped from the regex, one gate file removed, and a `check-success` alternative added to the rule.

## 2. An exact upgrade must move forward on upstream main's first-parent line

- [x] 2.1 In `ci/merge-gate.mjs` `verifyExactUpgrade`, require `compare/<base release commit>...<release commit>` to report `ahead`, and replace the `compare/<commit>...main` check with the bounded first-parent walk over `commits?sha=main&per_page=100&page=N` (at most 10 pages) from design Decision 3. Any read error or missing result refuses the exemption. Verify with `node --test ci/merge-gate.test.mjs`.
- [x] 2.2 In `ci/merge-gate.test.mjs`, extend the fake upstream with the base-to-release compare and a paginated commit list with parents. Add cases that are not exempt: an older main commit re-tagged as a higher version (`behind`), the installed commit re-tagged (`identical`), a diverged commit, a side commit of a merged PR (compare `ahead`, reachable only through a second parent), a release commit beyond 10 pages, and an unreadable commit list. Keep the exact upgrade success, including a release commit found on page 2. Verify with `node --test ci/merge-gate.test.mjs`, and that the re-tag and side-commit cases fail against the old check.
- [x] 2.3 Update the `mergeGateOutput` "ways forward" text to say an exact upgrade must change no workflow file, no Mergify configuration and no gate code. Verify with the existing output test, updated to the new wording.

## 3. Docs

- [x] 3.1 Update the managed AGENTS.md block (merge-safety paragraph), `README.md` (merge-gate bullets), `.github/ONBOARDING.md` and `.github/rulesets/README.md`: gate code, `workflow-ownership.json` and every Mergify configuration file always need `risk:high` and Elias's approval, no check can satisfy that rule, and an exact upgrade must move forward on upstream main's first-parent line. Keep managed headings unchanged. Verify with `./dev test` (managed headings, ownership lock) and a grep that no text still says only "alternate Mergify configuration" needs the owner.
- [x] 3.2 Add a CHANGELOG entry (#95): the two closed bypasses, the 16 gate code files, that most upgrades will need `risk:high` and Elias's approval until #96, and the list of changed workflow-owned files. Verify that the entry names every changed workflow-owned file in the diff.

## 4. Integration

- [x] 4.1 Run `./dev check` and `openspec validate --all --strict --no-interactive`, and verify that both pass.

## Workflow follow-up

- Archive with `openspec archive issue-95 --yes` in the implementation PR (`risk:high`; Elias approves once).
- No release, rollout or live change in this change. Releases stay held until the implementation PR merges.
