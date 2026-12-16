# Deterministic onboarding and upgrades

Use a verified published openspec-workflow tag and exact commit. Setup is local and repository-scoped: it never changes GitHub account settings, live rulesets, branches, issues or credentials. Pause new issues/PRs and dispatch until the reviewed upgrade and pilot are complete. Preserve project code, OpenSpec changes, upstream CLI pin, CI runners and extra project safeguards.

## Before setup

- Once per repository owner: enable Feature, Bug, Task and Harness and the canonical native Priority/Effort options; pin both fields.
- Once per backend: install the OpenSpec CLI at the release's `.openspec-version`, Node at the supported version, and configure the existing credential provider to inject a fresh repository-scoped `GH_TOKEN` and `GITHUB_REPOSITORY` for every required invocation. Do not require manual token entry or silently fall back to a personal login. Verify the pinned CLI in the actual agent environment before enabling dispatch.
- Once per repository: verify its native ruleset, required checks, issue automation and Mergify reviewer identity, then run deterministic setup. Reuse the repository's existing policy on upgrades.

## Native setup

Copy/merge shared files from the verified release, excluding the source repository's intake policy and source project specs. Retain the target's existing policy. From the target Git checkout root, with the usual repository-scoped GH_TOKEN supplied by the credential provider:

```bash
export GITHUB_REPOSITORY=OWNER/REPO
node ci/issue-intake.mjs setup
```

The command discovers actual repository-native enabled types and canonical field options, binds the policy to that repository, computes the actual maximum existing issue/PR number on first adoption, and preserves the original cutoff on all subsequent runs. It checks the origin, existing reviewed and staged policies, immutable base revision and local write/readback. It refuses conflicting or malformed configuration and unexpected mapping drift. It does not update the version marker, commit or push anything. Include the generated .github/issue-intake.json in the reviewed adoption PR. The PR check independently prohibits changing or deleting an established cutoff. See [native intake guide](ISSUE_INTAKE.md).

## Canonical label migration

Copy `ci/label-policy.mjs`, `ci/pr-label-check.mjs`, their tests and the related workflows/verifiers together. The release intentionally archives noncanonical labels; review installed Apps and automation for extra labels before merging the upgrade. Archiving does not stop API application: authorization checks applied names regardless of archive state. Explicitly migrate only open work, preserve historical assignments and risk/hold history, and verify all six labels and archive readback on the reviewed default branch. Closed issues, including those above the reviewed cutoff, are exempt only from name membership; their identity, phase and delivery evidence remain required. Do not remove historical labels from closed issues or adjust the cutoff. Reopened work must satisfy the current allowlist. Never restore missing permissions by weakening checks or silently allowing new names. See the [label policy](../README.md#label-policy) and [adoption checklist](../REPO_SETUP_CHECKLIST.md). A live consumer pilot is required before unattended rollout.

## Mergify queue-label compatibility

The shared `.mergify.yml` explicitly disables all Mergify queue-state labels (`queued_label`, `dequeued_label`, `checking_label`: YAML null). The six-name canonical registry remains authoritative; do not allowlist Mergify-generated labels or rely on archiving to stop API application. Use `./dev upgrade VERSION` for the reviewed shared update, not a local edit to the owned policy. After the fixed policy is active on the default branch, inspect affected open PRs and remove only stale `queued`, `dequeued` or `checking` assignments, preserving all canonical risk and hold labels. Do not delete labels or clean closed history. Verify a real reviewed PR enters and leaves the queue without new queue-state label events, and that normal merge protection and CI checks remain active. A green configuration check on the upgrade PR alone is not evidence that the new configuration is active. See https://docs.mergify.com/configuration/file-format/#merge-queue.

## Separate label authorization from project CI

The first v0.2.3 adoption is a reviewed migration, not an automatic overwrite. Rename/consolidate the project CI into `.github/workflows/check.yml`, workflow `check`, one job `check`. Move every previously mandatory test and project rule check into executable `scripts/project-check`, preserving setup, environment, database/browser checks and failure propagation. The check job runs `./dev check`; only a verified plan-only PR may skip it. Use the template's exact PR event list and main push trigger, without path filters or label events. Add `.github/workflows/nightly.yml`, workflow/job `nightly`, running `./dev nightly`; preserve extended tests in optional executable `scripts/project-nightly`. Preserve non-PR deployment workflows. Use the standard runner expression unless an exact, reviewed non-PR runner exception is declared. The separate `.github/workflows/pr-labels.yml` runs lightweight mutable-label verification. Already-merged phase errors remain explicit; project checks run independently and main pushes verify the merged revision.

Require `pr-labels` in Mergify alongside `check` and retain the live name/risk/hold policy. Once the new check is observed with the actual GitHub Actions app source on a representative PR, an authorized administrator adds its context to the active ruleset (do not overwrite existing project rules or grant worker bypass). The versioned JSON is an import template, not a mutation of live settings. Keep dispatch/merges paused until label-only events start lightweight checks only, archived unauthorized names are rejected, and both existing and new gates pass. Existing non-Mergify configurations require the separate native context too.

For an explicitly owner-scoped maintenance upgrade, `kind: task` creates a standalone native Task with verified metadata; the normal `task/issue-N` maintenance PR closes it using `Closes #N` and merges by itself at `risk:low` or `risk:normal`. It is never a phase candidate. See the [intake guide](ISSUE_INTAKE.md#standalone-maintenance-tasks).

## Managed agent instructions

The source AGENTS.md contains one canonical block delimited by the full-line HTML comments:

```text
<!-- BEGIN OPENSPEC-WORKFLOW MANAGED -->
... shared workflow instructions ...
<!-- END OPENSPEC-WORKFLOW MANAGED -->
```

Project-specific architecture, commands, skills and policies stay outside the markers. In the target root, after obtaining the exact published old and new release checkouts and copying the new shared onboarding code, run:

```bash
# Replace paths, tag and SHA with the actual verified release values.
node ci/onboarding.mjs instructions apply /tmp/workflow-new v0.2.1 NEW_COMMIT_SHA /tmp/workflow-old
node ci/onboarding.mjs instructions check /tmp/workflow-new v0.2.1 NEW_COMMIT_SHA
```

The operation resolves the target release tag to the supplied commit and reads AGENTS.md directly from that commit, not mutable checkout content. For updates it reads the previous release tag/SHA from the target's existing .openspec-workflow-version and verifies the prior tag/commit in the previous release checkout. Do not update that marker before running the instruction replacement. The previous checkout argument is unnecessary for check, or for apply if the target already contains the exact new marked block. Source checkouts must contain the relevant tags.

The command replaces only an exact prior canonical managed block, preserves bytes outside it (including line-ending convention), and verifies the result. It also recognizes an exact unmarked shared block from the verified v0.1.0/v0.2.0 release. If an earlier adoption modified/reordered the shared text, or the project has unmarked local instructions with no known prior release, it stops: perform one reviewed integration that removes the obsolete shared rules, moves project-specific additions outside the boundaries and inserts the exact canonical new block. Do not delete arbitrary local text or mark locally edited shared text as canonical. Run instructions check afterward. For a fresh repository with no AGENTS.md, apply may create a minimal file containing the new canonical block (add project instructions separately). Duplicate, malformed or locally modified markers/blocks are errors; do not bypass the comparison. Subsequent unchanged marked blocks upgrade mechanically.

## Project-local tests and rollout

Inspect any project-specific skill allowlist/discovery tests, exact heading/structure checks and CI workflow allowlists. Explicitly include the release's scope-work skill in the appropriate list, and adapt heading assertions to the managed block. Preserve deliberate existing skill restrictions, CI allowlists and additional checks. If the project has Markdown formatting rules, keep the canonical managed block byte-identical (use a narrowly scoped project formatter exclusion or format only local content); verify with the managed-block check rather than relaxing exact comparison. Ownership verification accepts two regular skill files or the exact internal alias `.claude/skills` → `../.agents/skills` with a real canonical directory and matching released bytes/modes. Other symlinks, escapes and unrelated aliases remain invalid. The upgrader preserves the alias and writes the shared skill once. Run the shared test suite and the project's actual tests; report any deviation before updating .openspec-workflow-version with the published tag and commit. Use a reviewed protected upgrade PR, then refresh affected phase checks and conduct the real bot/Agent Canvas pilot before enabling unattended work.

Agent Canvas automation invokes the existing deterministic claim-next commands; no duplicate LLM work-selection algorithm. JSON null means no work, not an error. Expected optional lookup misses during scoping can continue. Stop affected work on failed required reads, failed validation/invariants, failed or uncertain GitHub/OpenSpec writes and claims. Do not repeat uncertain mutations. This wording applies to project-specific automation prompts; the shared release does not install or change those prompts.

See [adoption checklist](../REPO_SETUP_CHECKLIST.md), [intake guide](ISSUE_INTAKE.md), and [native lifecycle](LIFECYCLE.md).

## Standard ownership and guarded upgrades

Use `workflow-ownership.json` to distinguish exact workflow-owned files from repo-owned paths. The shared Mergify policy is identical across adopters. Elias's approval is required only for `risk:high`; merge-gate content (Mergify configuration, workflow-owned files, release records, `standard-exceptions.json`, `fleet-enrollment.json`, the skills alias, the managed AGENTS.md block and workflow files) is forced to `risk:high` by the trusted `verified-merge-gate` context, except for an exact `./dev upgrade` to a published release on upstream main's first-parent line, strictly ahead of the installed release. Workflow files, every Mergify configuration file, `workflow-ownership.json` and gate code (every module `ci/risk-floor.mjs`, `ci/lifecycle.mjs` and `ci/pr-label-check.mjs` load) always need `risk:high` and Elias's approval through a native rule that no check can satisfy, also in an upgrade. Project files under `ci/`, `ops/`, `contracts/`, `scripts/` and `.agents/` are ordinary. Every workflow outside the workflow-owned set must declare top-level `permissions` and never grant `checks: write`, `statuses: write` or `write-all`; `./dev upgrade --check` reports a `workflow-permissions` finding otherwise. The project owns its check and nightly workflow setup, project-check/nightly scripts, native intake policy, local specifications and application/deployment code. Do not put project-specific verification in a second required PR workflow. Retire a previous required context only after proving its tests are present in `check` and the administrator has reviewed the live ruleset migration. The `pr-labels`, phase/risk and Mergify authorization checks are distinct from project CI and remain enforced.

Every standard job uses GitHub-hosted Ubuntu by default. Private repositories can select their shared runner with the JSON variable `SHARED_CI_RUNNER`. Public repositories always use GitHub-hosted Ubuntu for these jobs. A legitimate non-PR deployment runner may be declared by exact workflow/job and literal self-hosted labels in the repo-owned `standard-exceptions.json`; protected review is required. No exception can authorize standard verification jobs or PR triggers. Verify the runner is registered, online, and authorized for the repository; a runner outage leaves both checks and the main-health reporter queued. `main-health.yml` reads current main/nightly runs, maintains one bot-authored `main is red` incident, and never closes unrelated issues or dispatches the incident. Confirm recovery with successful current main and settled nightly results.

For the initial transition from a pre-lock release, install the exact new owned files after reviewing all local differences; preserve repo-owned files and the local portion of AGENTS.md. Verify the trusted published tag/commit and run `./dev upgrade --bootstrap v0.2.3` only after that reviewed integration. Bootstrap checks bytes/modes and creates `.openspec-workflow-version` and `.openspec-workflow-lock.json`; it will not silently overwrite a modified owned file. Run `./dev check` and review the resulting upgrade PR. For later versions run `./dev upgrade VERSION`; it requires Git read access to `https://github.com/eliasroennow/openspec-workflow-public.git`, verifies previous and target tags, compares all previously installed owned files and rejects collisions/drift before writing. It leaves local project files and AGENTS local text intact. Do not supply credentials in the command line or commit them. The ordinary local upgrade does not change live settings; v0.3.0 provides a separate explicit administrator-only post-merge reconciliation described below. A changed lock/release is protected by independent review; consumer CI verifies local bytes/modes against the committed lock, not the private upstream repository on every run. Do not regenerate locks to bless manual edits. If a local write is interrupted, inspect `git diff` and recover explicitly before retrying. Do not use a partial installation.

Native pinned issues replace standing labels: `claim` and `claim-next` require complete native GraphQL pin reads, exclude pinned issues, and recheck pin eligibility around reservation. Validate this using the actual repository-scoped installation token before resuming dispatch. If pin reads are inaccessible, dispatch stops rather than assuming no pins.

## v0.2.4 project portability

Use one optional repo-owned `standard-exceptions.json` with `schema: 1` and a `runners` array. The reason is mandatory, each workflow/job must exist and exactly match its declared self-hosted labels, and unused, duplicated, wildcard or standard-lane exceptions fail. For example, a project with isolated release jobs may declare:

```json
{
  "schema": 1,
  "runners": [
    {
      "workflow": "production-deploy.yml",
      "job": "deploy",
      "labels": [
        "self-hosted",
        "release-vault"
      ],
      "reason": "Production deployment credentials are restricted to the isolated release runner."
    },
    {
      "workflow": "production-database-way-back.yml",
      "job": "database_way_back",
      "labels": [
        "self-hosted",
        "release-vault"
      ],
      "reason": "Restore-point private keys remain on the isolated release runner."
    }
  ]
}
```

Keep the original production environment, owner gating, secrets and deployment protections. This is a runner selection exception, not authorization to skip validation or move a production credential onto a general-purpose runner. `standard-exceptions.json` is a merge-gate path: `verified-merge-gate` forces any change to it to `risk:high`.

For an existing incompatible v0.2.3 upgrader, obtain the independently verified v0.2.4 release checkout first. From the consumer repository root, run `node /absolute/path/to/verified-v0.2.4/ci/upgrade.mjs v0.2.4` (or `--bootstrap v0.2.4` for a reviewed exact pre-lock adoption). The v0.2.3 upgrader cannot load an already-aliased skill directory before it reads the new release. Do not edit the installed upgrader or lock to get around that check.

Optional parallel nightly lane: keep workflow/job `nightly`, the same schedule and required shared runner expression. Add a single static `matrix.group`, `fail-fast: false`, and optionally `max-parallel` to fit runner capacity. Set `NIGHTLY_GROUP: ${{ matrix.group }}` in the verification step's environment and run `./dev nightly "$NIGHTLY_GROUP"`. Every shard retains shared and mandatory project verification; the repo-owned executable `scripts/project-nightly` receives the group name and must reject unknown groups. Review the static matrix against all required project test groups, isolate their resources and verify an individual group failure makes the whole workflow red. Existing serial nightly workflows are unchanged.

## Enforced standard and project ownership (v0.3.1)

The sole machine-readable vocabulary is `ci/standard-vocabulary.mjs`; `GLOSSARY.md` must match its generated table. Shared workflow filenames, workflow names and job IDs/display names use the same canonical name (`check`, `nightly`, `pr-labels`, `labels`, `lifecycle`, `risk-floor`, `main-health`). The source-only `fleet-drift` workflow is not copied into consumers. The managed AGENTS heading list and exact shared bytes remain protected. Local headings outside the managed block, application scripts at any depth and ordinary source names are project-owned. Only `scripts/project-check` and optional `scripts/project-nightly` must have the canonical executable interface. Operational workflow filenames, display names and job names need no declarations; they may not impersonate reserved check contexts or introduce separate PR workflows. `repository_dispatch` must declare explicit unique literal event types. Project code retains responsibility for trusted payload validation, credential boundaries and deployment controls. The shared validator deliberately accepts conventional block-style YAML, not arbitrary aliases/flow-map structures; use the supported format. Required checks, locks, phase and risk gates have no exceptions.

Use only `plan/issue-N`, `implement/issue-N` and `task/issue-N`. Start every PR with exactly `Closes #N` for that branch's native issue. The existing required `pr-labels` job uses the PR's verified base checkout and reads candidate Git objects at the immutable head SHA; it does not execute candidate modules or run expensive tests. A change to any `pull_request` workflow definition always needs `risk:high` and Elias's approval. It rejects missing/unavailable evidence, noncanonical interface names, invalid native links and changed same-release locks. A changed version/lock is at least `risk:normal`. It merges without Elias only when the trusted `verified-merge-gate` proves an exact upgrade to a published upstream release that changes no workflow file; that read uses the optional lifecycle App token for the private upstream, and without it the upgrade needs `risk:high`. The guarded upgrader and source fleet audit verify the actual published tag. Do not confuse internal lock consistency with independent release authenticity. After activation, pilot all three branch forms, invalid names/links, lock tampering, valid exceptions and current metadata changes. Existing in-flight noncanonical PR branches must be recovered or re-created through reviewed native work before enabling strict conformance; do not rename a claimed phase branch.

Use only the existing repo-owned runner exception entries in `standard-exceptions.json` (see the v0.2.4 example above). Each specialized runner is an exact workflow/job/label declaration with a reason; no exception can replace a required verification lane. Legacy `workflows` and `scripts` declarations from v0.3.0 remain readable but are no longer required. Retain them on the upgrade PR if the old active verifier needs them. Remove obsolete declarations in a separate reviewed PR only after the new policy is active. Do not move unrelated scripts to subdirectories solely to satisfy the workflow.

### Optional lifecycle App read token

The lifecycle reads with `GITHUB_TOKEN` (1,000 requests per hour per repository) unless the repository configures its own GitHub App. A busy repository should configure one:

1. Create or reuse a GitHub App owned by the repository owner and install it on this repository only, so its 5,000 reads per hour are not shared.
2. Grant read-only Contents, Issues and Pull requests (Metadata read is implicit). Grant no write or Administration permission.
3. Set the repository variable `LIFECYCLE_APP_CLIENT_ID` to the App's client ID and the repository secret `LIFECYCLE_APP_PRIVATE_KEY` to its private key.
4. Trigger the `lifecycle` workflow manually on the default branch and confirm its log shows `read identity: app`.
5. To let exact release upgrades merge at `risk:normal`, install the same App on an upstream release source when that source is private. The trusted `risk-floor` job mints a separate token limited to that repository with Contents: read only, to verify the published release. Without this installation `verified-merge-gate` cannot verify an upgrade, and upgrade PRs need `risk:high` (fail closed).

The workflow mints a fresh installation token limited to this repository with read-only permissions on every run. Every write, including the `verified-phase-handoff` gate, stays on `GITHUB_TOKEN`. Without the variable the log shows `read identity: github-token (not configured)`; if minting fails the run continues and logs `github-token (mint failed)`. Same-repository branch workflows can read the secret; it is the repository's own App, the minted token is read-only, and a default-branch-only environment is optional hardening. Remove the variable to fall back.

### Read-only upgrade preflight

From the target repository root, with the exact published source tag independently verified and Git read access configured, run:

```bash
./dev upgrade --check v0.3.1
```

On an older installation without this command, use `node /absolute/path/to/verified-v0.3.1/ci/upgrade.mjs --check v0.3.1` from the target root. Preflight fetches the published release into an isolated temporary directory and runs only that release's verifier. It does not execute project code, modify the target checkout, write GitHub state or grant privileges. Its JSON findings distinguish `info`, `migration`, `blocker`, `owner` and `unknown`; exit 0 means the inspected boundaries are ready, exit 1 means investigate the findings. Fetch the actual default branch before preflight when the local Git object is unavailable. Use the existing repository-scoped GH_TOKEN and matching GITHUB_REPOSITORY to check native label inventory, issue type/field mapping and effective main rules; inaccessible evidence is unknown. A green report is not an approval or a live PR check result.

For locked installations it shares the upgrader's exact ownership/collision validation. For pre-lock consumers it reports a reviewed bootstrap requirement, not a way to manufacture an old lock. It projects only target-owned workflows on top of current project-owned interfaces and checks the target hooks. Where the active base verifier exists and its published identity is verified, preflight also evaluates it on the projection. Preserve prior declarations until activation; keep unrelated new operational changes out of the upgrade when the previous verifier rejects them.

### Supervised one-time upgrade transition

The default-branch Mergify configuration and authorization verifier remain authoritative until the upgrade merges. A proposed YAML null does not stop the old queue from writing its labels. Preflight reports that potential bootstrap conflict, not a guaranteed failure.

1. Pause new dispatch and isolate a single verified native Task upgrade PR. Preserve all old protections, canonical labels, project tests and local files. Run preflight, complete migrations, and record exact head/base SHA, successful project checks, ownership validation, target conformance and an independent review.
2. Attempt the normal merge path. Check actual Mergify queue events and check results. If the upgrade is blocked by its own obsolete queue labels or the previous verifier, distinguish that exact conflict from real failing tests, invalid ownership, risk/hold, issue linkage, review or unrelated rule drift.
3. Only the authorized human owner may use an already configured PR-only override for this one reviewed transition, if normal merge is genuinely blocked solely by the old contract. Record the observed failed gate, tested revision, reason and approval on the PR. Never use override for ordinary work, failing project tests, unreviewed content or a changed revision. Do not grant a worker bypass, disable rulesets, relax the canonical allowlist, or automate this step. If no approved owner path exists, stop and obtain authorized recovery.
4. Verify the merged main revision and actual active config, refresh required checks, and use the explicit admin-only reconciliation command below where appropriate. Remove only stale queue-state assignments from affected open PRs once the new producer is disabled; preserve canonical risk/hold and closed history.
5. Prove a new valid Low/Normal-risk phase PR merges through the real queue, and that a held/high-risk/unapproved or noncanonical PR remains blocked. Test a genuine provider-generated queue operation if one appears; do not allow arbitrary branch prefixes or waive issue identity. Record outcomes before broader unattended rollout.

### Daily fleet audit (source repository only)

Fleet monitoring is opt-in and runs only on the private source repository's main branch. Copy [the enrollment example](../fleet-enrollment.example.json) into the repository Actions secret `WORKFLOW_FLEET_ENROLLMENT` and fill in each consumer's `repo` (an `OWNER/REPO` under the source owner) and desired published `tag`. Set the repository variable `WORKFLOW_FLEET_ENABLED` to `true` only after setting up the secret and the read-only App. Keep private repository names in the secret and deploy the reporter only in a private source repository because its incidents and results identify consumers.

Use a dedicated GitHub App installed on the source and enrolled repositories with Contents read, Issues read and Metadata read. Configure the repository variable `WORKFLOW_FLEET_APP_CLIENT_ID` and the repository secret `WORKFLOW_FLEET_APP_PRIVATE_KEY`. The pinned token-generation action mints an installation token for only the source and enrolled repositories, and revokes it on completion. The source job's ordinary `GITHUB_TOKEN` writes only to its own incident issues.

The audit checks effective main rules, canonical label inventory and the immutable installed release/lock/owned bytes against the installed published contract. It separately reports the desired target:

- `conforming`: installed contract intact and at target.
- `upgrade-needed`: earlier verified intact release.
- `ahead-of-target`: verified intact release newer than enrollment.
- `not-adopted`: no ownership installation, or a verified pre-lock release; observations are migration information, not verified modern drift.
- `drift`: verified violation of the recorded published contract; maintain one bot-authored upstream incident per repository.
- `unknown`: missing credentials, unavailable published tag, incomplete API reads or moving refs; fail visibly and preserve incidents.

Incomplete adoption and unknown results do not falsely close a prior incident. A verified intact applicable contract can close a drift incident even if an upgrade remains needed. No consumer writes, automatic repair or worker Administration. Confirm the target tag actually exists before relying on the scheduled results; pilot real credential access, drift deduplication and recovery before unattended use.

### Administrator-only required check reconciliation

Ordinary `./dev upgrade VERSION` remains a local reviewed file installation. After the upgrade has merged and a real pilot PR has produced successful `check` and `pr-labels` contexts from the actual GitHub Actions App, run from a clean current `main` checkout of the consumer with its separate, repository-scoped Administration-write and Checks-read App credential injected as `WORKFLOW_ADMIN_TOKEN`, plus the correct `GITHUB_REPOSITORY`:

```bash
./dev upgrade --reconcile-ruleset MERGED_PILOT_PR_NUMBER
```

The operation verifies the installed release against the trusted published tag, current main and the merged pilot. It selects only the active repository-owned `main-protection` ruleset, confirms existing Mergify/PR/current-base safeguards and observed GitHub Actions App identity, adds only missing `check` and `pr-labels` with their pinned source, preserves all other rules, required contexts and bypass actors, and checks both rule and effective readback. Conflicting sources, ambiguous/inherited rulesets, inaccessible settings, concurrent changes or uncertain writes fail closed; inspect before retrying. It never grants permissions to ordinary workers, disables protections, or silently rewrites rulesets before review. No manual required-context edit is needed in the supported configuration; other rule drift needs explicit administrator review. See https://docs.github.com/en/rest/repos/rules#update-a-repository-ruleset.
