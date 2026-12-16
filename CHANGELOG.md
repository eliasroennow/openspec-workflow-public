# Release notes

## Unreleased — gate code and Mergify config always need Elias; an upgrade must move forward (#95)

- **A faked check no longer lets gate code through (breaking, `.mergify.yml`).** `check-success = @github-actions/verified-merge-gate` only proves the context came from GitHub Actions, and a workflow on any other branch can publish it for another PR's head. The native rule that no check can satisfy, now "Gate code, workflow and Mergify changes need Elias", needs `risk:high` and Elias's approval for any change under `.github/workflows/`, to any Mergify configuration file (now including `.mergify.yml` and `.mergify.yaml`), to `workflow-ownership.json` or to gate code, also in an exact upgrade. GitHub lists at most 3000 changed files, so a PR with 1000 or more changed files (`#files`, GitHub's own count) falls under the same rule and cannot hide a gate file behind padding.
- **Gate code** is every module the trusted `ci/risk-floor.mjs`, `ci/lifecycle.mjs` and `ci/pr-label-check.mjs` load (17 files): `ci/git-snapshot.mjs`, `ci/issue-handoff.mjs`, `ci/issue-intake.mjs`, `ci/issue-metadata.mjs`, `ci/label-policy.mjs`, `ci/lifecycle.mjs`, `ci/merge-gate.mjs`, `ci/onboarding.mjs`, `ci/pr-label-check.mjs`, `ci/required-checks.mjs`, `ci/risk-floor.mjs`, `ci/risk-labels.mjs`, `ci/standard-conformance.mjs`, `ci/standard-exceptions.mjs`, `ci/standard-vocabulary.mjs`, `ci/upgrade.mjs`, `ci/workflow-standard.mjs`. `ci/ruleset-template.test.mjs` computes this import closure and fails when the Mergify list differs.
- **An exact upgrade must move forward.** The exemption now requires the release commit to be strictly ahead of the adopter's installed release commit (compare `ahead`) and on upstream main's first-parent line (walked through at most 1,000 commits of main). An older or identical commit re-tagged as a higher version, a diverged commit and an unreviewed side commit of a merged PR are no longer exempt.
- **Most upgrades now need Elias.** Nearly every release changes a gate module, so most `./dev upgrade` PRs need `risk:high` and Elias's approval until a dedicated App can pin the check source (#96). Upgrades that change only docs, skills, templates or tests still merge at `risk:normal`. The upgrade to this release changes `.mergify.yml`, so it is `risk:high`.
- **Changed workflow-owned files:** `.mergify.yml`, `ci/merge-gate.mjs`, `ci/merge-gate.test.mjs`, `ci/ruleset-template.test.mjs`, `.github/ONBOARDING.md`, `.github/rulesets/README.md`, plus the managed AGENTS.md block.

## Unreleased — only risk:high needs Elias; everything else merges by itself (#91)

- **Policy (breaking, `.mergify.yml`).** Elias's approval is required for exactly one reason: the PR carries `risk:high`. Mergify now auto-queues every canonical branch (`plan/`, `implement/`, `task/`) without an approval condition, and a `task/issue-N` PR at `risk:low` or `risk:normal` merges by itself once every check and protection passes. The folder-wide rule "Changes to the merge gate need Elias" is gone; project files under `ci/`, `ops/`, `contracts/`, `scripts/` (including `scripts/project-check`), `.agents/` and `.claude/` are ordinary again.
- **New trusted context `verified-merge-gate`.** The existing `risk-floor` workflow (`pull_request_target`, default-branch code, now also for `task/issue-N` heads) publishes it for every canonical PR through the new `ci/merge-gate.mjs`. It reads base, merge base and head as immutable Git data and is success only when no merge-gate path changed, or the PR is an exact release upgrade; its success never depends on labels. Otherwise it is red for low/normal and neutral for `risk:high`. Merge-gate paths are exact: the Mergify configuration files, every workflow-owned path in the base and candidate manifests, the release version and lock, `workflow-ownership.json`, `standard-exceptions.json`, `fleet-enrollment.json`, the `.claude/skills` alias, the managed AGENTS.md block and every file under `.github/workflows/`. A path counts as changed only when the head differs from both the base and the merge base.
- **Exact release upgrades merge at `risk:normal`.** An adopter's `./dev upgrade` PR is exempt only when the recorded tag is a published, non-draft release of `eliasroennow/openspec-workflow-public`, the tag commit equals the recorded commit and is on upstream main, the release is newer than the base release, the lock and every owned file and the managed block equal that release byte for byte, nothing else changed and no workflow file changed. Anything else that touches a gate path, including an upgrade with one changed byte, needs `risk:high`. New native rules: any change under `.github/workflows/`, `.mergify/` or `.github/mergify.yml` always needs `risk:high` with Elias's approval (no check can satisfy it), and a release upgrade (version or lock changed) is at least `risk:normal`.
- **Workflows cannot publish merge contexts.** `pr-labels` conformance (and `./dev upgrade --check`, as a `workflow-permissions` finding) rejects any workflow outside the workflow-owned set that has no top-level `permissions` or grants `checks: write`, `statuses: write` or `write-all`.
- **Upgrade PRs for this release are `risk:high`.** They change `.github/workflows/risk-floor.yml` and `.mergify.yml`, so they are the last ones that need Elias under both the old and the new rule. Later releases that change no workflow file upgrade at `risk:normal`.
- **Owner setup step.** Install each adopter's lifecycle App (`LIFECYCLE_APP_CLIENT_ID`/`LIFECYCLE_APP_PRIVATE_KEY`) on the upstream release source with Contents: read when that source is private. The trusted `risk-floor` job mints a token limited to that repository and permission. Without it no upgrade is exempt (fails closed to `risk:high`).
- **Changed workflow-owned files:** `.mergify.yml`, `.github/workflows/risk-floor.yml`, `ci/merge-gate.mjs` (new), `ci/merge-gate.test.mjs` (new), `ci/risk-floor.mjs`, `ci/risk-floor.test.mjs`, `ci/git-snapshot.mjs`, `ci/workflow-standard.mjs`, `ci/upgrade-preflight.mjs`, `ci/upgrade-preflight.test.mjs`, `ci/standard-vocabulary.mjs`, `ci/standard-conformance.test.mjs`, `ci/ruleset-template.test.mjs`, `ci/label-policy.test.mjs`, `workflow-ownership.json`, `GLOSSARY.md`, `REPO_SETUP_CHECKLIST.md`, `.github/ISSUE_INTAKE.md`, `.github/LIFECYCLE.md`, `.github/ONBOARDING.md`, `.github/pull_request_template.md`, `.github/rulesets/README.md`, `.agents/skills/scope-work/SKILL.md` and `.claude/skills/scope-work/SKILL.md`, plus the managed AGENTS.md block.

## Unreleased — the lifecycle stays within the GitHub API budget

- Event runs are scoped. An issue, PR or push run reconciles only what changed since the last successful lifecycle run (watermark minus 5 seconds): `updated_at` changes, native field and type writes from the repository's issue events, replaced PR runs, the event's item, one hop of phase dependency neighbours and their gates. Schedule, dispatch, label events and the retry still sweep everything; the schedule is now every 6 hours.
- Fewer runs: `assigned`/`unassigned` no longer trigger, non-phase PRs no longer start the job, and the concurrency group is job-level, so a burst coalesces into one running and one pending run.
- Cheaper runs: commit, tree and blob reads by SHA come from the trusted checkout, and a run-local read memo shares reads that never guard or verify a write.
- Optional read-only App token: set `LIFECYCLE_APP_CLIENT_ID` and `LIFECYCLE_APP_PRIVATE_KEY` to read with the repository's own App (5,000/hour). Writes, including `verified-phase-handoff`, stay on `GITHUB_TOKEN`.
- Rate limits are recognized (primary, secondary, GraphQL, own reserve), logged with `x-ratelimit-*` values, and end the in-scope gates `neutral` at once. The same job sleeps until the reset and retries a full sweep; a second limit fails the job. Other 403s still fail closed.
- **Behavior change:** an item that fails an invariant fails only its own gate and is reported as an `::error` annotation; the job stays green so scoped runs are not stalled.
- A request-count model test replays the busiest measured hour (170 runs in a benchmark project) and fails at 25% of the read budget; it measures 1,168 reads (23.4%) and 146 `GITHUB_TOKEN` requests (14.6%).

## Unreleased — pr-labels never cancelled; no red risk context on healthy PRs

- `pr-labels.yml` no longer declares a concurrency group. An agent that opened a PR and added its label straight away could leave a cancelled required `pr-labels` check that blocked the PR until a manual rerun (#78). A test now fails when a workflow that produces a Mergify `check-success` context declares concurrency.
- `risk-floor` publishes a risk context that does not apply to the PR's risk label as `neutral`, not `failure`, so a healthy risk:normal PR no longer shows a red `verified-issue-risk-low`. A context that applies and is unmet, or an unverifiable issue risk, still fails. `.mergify.yml` is unchanged and accepts only a matching success.

## Unreleased — risk-floor on self-hosted runners

- `risk-floor.yml` now sets up the pinned Node (same `actions/setup-node` SHA and Node 22 as `lifecycle.yml`) before `node ci/risk-floor.mjs`. On self-hosted shared runners without a system Node it failed with `node: command not found`, so risk:low/risk:normal phase PRs waited for a human review (#74).
- `ci/label-policy.test.mjs` fails when a shared workflow job runs `node`, `npm` or `npx` without an earlier pinned setup-node step in the same job, or with a different pin. All other shared workflows already conformed. Adopters take the fix with `./dev upgrade`.

## v0.3.1 — Adoption and operational compatibility (candidate)

- Enforce shared workflow interfaces, not arbitrary local script names or operational workflow names. Keep exact runner exceptions and reserve actual required/check contexts. Support `repository_dispatch` with explicit event types.
- Add read-only `./dev upgrade --check VERSION` using the target published validator and verified previous ownership evidence, with projected interfaces and active-base transition diagnostics. Document supervised one-time owner recovery only for verified bootstrap conflicts.
- Enroll all six repositories, mint a fresh read-only App installation token scoped to enrollment and the source, and distinguish verified older installations, incomplete adoption, drift and unknown evidence. Compare installed published contracts rather than target hashes.
- Add representative consumer and migration tests. Preserve six labels, branch/issue identity, required CI, lock integrity and review protections. Actual App credentials and positive/negative queue pilots remain activation requirements.

## v0.3.0 — Enforced standard (candidate)

- Machine-readable canonical vocabulary, derived glossary, exact workflow/job names, managed AGENTS headings and top-level script interfaces; declared operational names and runners use the existing protected exceptions file.
- Only `plan/issue-N`, `implement/issue-N`, and `task/issue-N`; exact native closing link and standalone Task verification. Existing native phase claims and risk/review gates remain unchanged.
- Required lightweight `pr-labels` reads candidate Git objects with base code and checks ownership bytes/modes, immutable same-release lock, and current standard conformance without running candidate code. Mergify independently enforces the branch allowlist.
- Daily source-only fleet audit compares enrolled consumers to published tags, effective required contexts, canonical labels and owned hashes; maintains one incident per repo and preserves incidents on unknown reads.
- Explicit administrator-only post-merge `./dev upgrade --reconcile-ruleset MERGED_PILOT_PR_NUMBER` adds missing required contexts after observed check-source evidence, preserves other rules and verifies readback.
- Migration and live pilot required; no release or live settings mutation is claimed by this candidate. See issue #69 and the onboarding guide.

## v0.2.4 — observed rollout compatibility (candidate)

- Fix the demonstrated queue self-block in infrastructure PR #409: explicitly set `queued_label`, `dequeued_label` and `checking_label` to YAML null in the common Mergify policy. No changes to the six canonical labels, approval gates, risk/hold policy or queue behavior.
- Regression checks reject missing, quoted, non-null and duplicate queue-label settings and continue rejecting queue-state label names on active PRs.
- Exact repo-owned runner exceptions for legitimate non-PR jobs, including isolated production deployment and restore. Required verification jobs cannot be excepted.
- Safe internal shared skills alias support in bootstrap, upgrade and lock verification; all other symlinks and path escapes remain rejected.
- Optional static nightly group matrix with failure propagation and unchanged required PR checks.
- Upgrade through the existing guarded workflow-owned release mechanism. Once the fixed policy is active on the default branch, explicitly remove stale queue-state assignments from affected open PRs; preserve risk/hold labels and historical records. Verify real queue entry and exit without new queue-state label writes before rollout. See issue #67 and the adoption guide.

## v0.2.3 — observed adoption regression fixes (candidate)

- **CI isolation:** independent lightweight `pr-labels` verification; label-only events no longer rerun full project CI. Mergify keeps its live allowlist and requires the new check. The native ruleset templates and adoption guide describe the additional required context.
- **Standard CI:** fixed `check.yml`/`check`/`./dev check` and `nightly.yml`/`nightly`/`./dev nightly`; enforce naming, event separation, runner expression and one project-test job. All shipped jobs use `SHARED_CI_RUNNER` with a self-hosted default. Preserve separate lightweight authorization gates.
- **Ownership:** exact common `.mergify.yml`, explicit manifest, guarded `./dev upgrade VERSION` and verified consumer lock; reject edited owned bytes/modes and path collisions before replacement.
- **Main health:** one reserved bot-authored incident for failed main/nightly verification, with verified recovery and no dispatch.
- **Standing work:** native pinned issues are excluded from all claims; recheck pins around reservation and fail closed.
- **Archive semantics:** archive state is not an API permission boundary. API clients can still apply archived labels; current name validation remains authoritative.
- **Merged PR race:** separate mutable label authorization from technical maintenance checks. Diagnose merged/closed or superseded PRs explicitly; retain phase verification and independent checks.
- **Maintenance intake:** explicit `kind: task` creates a verified, non-dispatchable native Task for reviewed maintenance work; native closing references close it without a synthetic plan phase.
- **Historical compatibility:** closed issues and parents retain historical labels regardless of cutoff. Reopening restores strict membership; delivery checks and the cutoff remain unchanged.
- Adoption: migrate project CI to the standard interface, preserve every mandatory test and protected path, configure self-hosted runner access, install the exact common Mergify policy, bootstrap ownership, and verify new check contexts/sources before activating or retiring native rules. No closed-issue cleanup or new label is required. See the OpenSpec change for issue #65 and the upgrade guide. Independent review and live consumer verification remain required before release.

## v0.2.2 — deterministic canonical label policy (draft candidate)

- One immutable registry defines the six existing names, colors and descriptions; combinations and the reviewed legacy metadata cutoff remain unchanged.
- Trusted reconciliation archives noncanonical labels and verifies native readback without deleting historical assignments. Migrate active work explicitly.
- Shared issue reads, native intake, claim, handoff, risk verification, technical CI and live Mergify policy reject unsupported applied labels independently of agent instructions. Repository and PR label events refresh the existing lifecycle gate; periodic reconciliation covers missed events.
- Regression tests cover combinations, malformed values, registry drift, idempotency, API/readback failures and invalidated phase authorization. The GitHub archive API and live queue/permission behavior require a consumer pilot before unattended rollout.
- Draft candidate only: transfer through the normal approved OpenSpec change and independent review, verify CI and live pilot, and publish the tag only from reviewed main.

## v0.2.1 — deterministic onboarding and intake reliability

Compatible pre-1.0 patch for supervised adoption.

### Onboarding prerequisites

- **Once per account/organization:** enable native Feature, Bug, Task and Harness types; configure and pin Priority (Urgent/High/Medium/Low) and Effort (High/Medium/Low).
- **Once per backend:** install the pinned OpenSpec CLI, verify supported Node, and have the existing credential provider inject fresh repository-scoped App credentials for every command. No manual token entry or personal-login fallback.
- **Once per repository:** verify actual native protections, issue status/dependency access, installed Apps and independent reviewer; run deterministic setup with the normal App token.
- **Each upgrade:** verify the release commit, preserve the repository policy/cutoff and project-local code/config, keep the managed instruction block and scope-work skill byte-identical, preserve existing valid skill symlinks, and run shared and project-local tests (including skill allowlists, format and instruction checks). Follow a protected review and live pilot.

### Changes

- **Automatic setup:** `node ci/issue-intake.mjs setup` discovers native repository issue types and field definitions using ordinary repository-scoped credentials, computes the initial legacy cutoff from actual issues/PRs, and writes/verifies the target policy locally. Preserves existing cutoff and mapping on reruns, refuses wrong-repository or conflicting policies. CI rejects deletion or alteration of the established cutoff.
- **Managed AGENTS.md updates:** stable managed markers and deterministic apply/check based on verified release tags/commits; preserve project-local text, refuse conflicting edits and require one reviewed integration for noncanonical legacy copies.
- **Relationship propagation:** bounded read-only retry (250/500/1000 ms) after successful parent/dependency writes, with no mutation retry or fail-open behavior.
- **Parent validation:** read-only validation recognizes organizational parents without executable phase or risk labels and verifies native hierarchy.
- **Durable planning checkpoint:** validate, commit and push the claimed plan branch before implementation intake. Intake verifies the remote committed artifacts and a changed plan tree before child writes. Recover the pushed plan after failure without a new claim or state store.
- **Reviewed maintenance queue:** native Mergify auto-merge conditions also admit independently approved maintenance PRs after full CI and all existing protections pass. No separate bot queue command.
- **Adoption guidance:** preserve project-specific skill/CI safeguards, precise no-work and failure handling for dispatch prompts. Existing phase, risk, CI and review protections remain unchanged.

### Upgrade

Follow [ONBOARDING.md](.github/ONBOARDING.md) and [REPO_SETUP_CHECKLIST.md](REPO_SETUP_CHECKLIST.md) from the published release. Copy shared code/tests/guides (not the source policy), run setup in the target with the usual App token, preserve existing cutoff, and apply/check the exact managed AGENTS block from verified releases. One-time integration may be needed for unmarked or locally modified prior instructions. Run project and shared tests and review the protected upgrade. Record tag/SHA only after verification. Do not interrupt an active v0.2.0 pilot or enable fleet rollout until real pilot evidence succeeds.

### Evidence and limitations

Infrastructure PR #389 verified repository-scoped schema discovery. Source runs 48640965583 and 48641209184 independently verified GraphQL schema, actual native issue/field writes, exact staged recovery after dependency propagation, and atomic plan claim. The first run failed closed and created no duplicate on resume; this patch addresses that observed delay. Validate the new checkpoint and independently approved maintenance queue in a real consumer pilot; a native configuration check alone does not demonstrate runtime review/queue enforcement. Continue validating actual independent installation tokens and Agent Canvas operation in each adopting repository. No live consumer settings or automation prompts are changed by the release. Historical v0.2.0 notes below describe its original setup procedure, superseded by automatic setup in v0.2.1.


## v0.2.0 — deterministic native intake and priority dispatch

Pre-1.0 candidate for supervised adoption; publish only from reviewed merged revision.

### Included

- One scope-work skill in both Codex/Claude discovery locations, using native GitHub issue metadata and official OpenSpec for subsequent planning/apply/archive.
- Deterministic intake command with canonical Type/Priority/Effort/phase/risk validation, verified native writes, staged Backlog creation, native sub-issue and blocker verification, and explicit selection/recovery.
- Strict metadata gate for new phase claims, implementation promotion and live phase handoff; bounded reviewed legacy cutoff for v0.1.0 work. Agent risk/priority/effort/type judgments remain delegated; CI and High/protected review remain unchanged.
- `claim-next plan|implement` uses verified eligibility, priority, oldest-first tie-break and existing atomic branch reservation; returns one claim or JSON null. No additional orchestration or Projects.
- Native hierarchy conventions and optional discovery artifact guidance.

### Migration from v0.1.0

Follow [native intake guide](.github/ISSUE_INTAKE.md) and [adoption checklist](REPO_SETUP_CHECKLIST.md). Pause dispatch; install the two matching skill files, metadata/intake and updated lifecycle/handoff/phase code and tests, workflows, forms and guidance as one reviewed upgrade. Configure Feature/Bug/Task/Harness and canonical Priority/Effort fields at the repository owner level. Use an owner-authorized field-definition read and the schema command to commit the target-specific protected .github/issue-intake.json with verified field IDs and the one-time actual existing issue/PR cutoff. Do not copy the source repo's cutoff. Verify native per-issue type, field and hierarchy writes with the actual installation bot; no personal/admin credentials on ordinary workers. Existing phase PRs within the cutoff retain v0.1.0 behavior; new work requires complete metadata. Configure Agent Canvas to invoke claim-next and handle JSON/null/errors exactly. Preserve all project-local settings, CI, existing OpenSpec specs, work and protections. Record the published release tag and SHA in .openspec-workflow-version.

### Outstanding live validation

Personal account field definition IDs require an owner-authorized schema read; the current connector cannot retrieve them. The shared source policy does not invent them. Test actual installation-token field writes, priority dispatch, and independent worker denial/review on an adopting repository before unattended rollout. Native hierarchy/metadata API changes are asynchronous. No GitHub Projects or automatic parent closure. No live repository settings modified by this release.

## v0.1.0 — first versioned workflow distribution

Pre-1.0 release candidate for supervised adoption. Publish only after the actual protected implementation PR is merged and verified; the existence of this file does not establish a published release.

### Included

- Official OpenSpec 2.1.1 integration, two-phase plan/implement lifecycle, native dependencies/status reconciliation, exact PR closure, deterministic archive replay and atomic branch claims.
- Verified Low/Normal auto merge, independent High/protected-path review, native branch rulesets, automatic issue closure and merged branch deletion.
- Agent-independent issue risk classification: human, user-authenticated App and installation bot labels count equally. No per-agent provenance allowlist. Highest previously recorded canonical issue risk remains a floor; lower relabeling cannot authorize unattended merges. CI, hold, handoff and review safeguards remain.
- Strict and owner-controlled native ruleset import profiles; both initially Disabled. Owner-controlled adds only the repository-administrator PR-only override.
- Reviewed versioned adoption and upgrade instructions, separate from the upstream OpenSpec pin.

### Migration from pre-release local copies

1. Fetch this published tag and verify its exact commit SHA. Record tag and commit in the target repository's `.openspec-workflow-version`. Keep the separate upstream CLI pin.
2. Merge the shared `ci/risk-floor.mjs`, `ci/risk-floor.test.mjs`, `ci/risk-labels.mjs`, `.github/workflows/risk-floor.yml`, corresponding Mergify policy, agent instructions, issue/PR forms, and adoption documentation. Preserve project-specific CI, runner, reviewer login, deployment, credentials, project specs, existing changes and additional safeguards. Use the chosen import profile for new repos, not to overwrite active settings.
3. Review the intentional policy change: an issue-writing agent may initially underclassify work; classification is no longer independent human approval. A higher recorded floor, required checks and independent High/protected reviews still constrain auto merge. No ordinary worker bypass.
4. Run project/native CI and obtain the independent review required for the protected upgrade PR. After it merges, refresh affected existing PRs by normal PR update or run `gh workflow run risk-floor.yml --repo OWNER/REPO --ref main -f phase=plan -f issue_number=376` using an authorized operator. No manual risk-label reapplication required; a current valid label from an installation bot is accepted if native history is consistent and has no higher floor. Use the actual phase, number and default branch.
5. Verify the Normal/Low check matrix, current phase handoff, real queue result, issue closure and branch deletion on the adopting repo.

### Outstanding validation

The pre-change active-ruleset Low/Normal lifecycle pilot succeeded. Independent non-exempt direct-write/merge denial, real High/stale-review behavior, administrator override and Agent Canvas claim/dispatch still need live validation. Agent-originated work remains Backlog until owner-selected. Do not treat this pre-1.0 release as a complete unattended enforcement certification.
