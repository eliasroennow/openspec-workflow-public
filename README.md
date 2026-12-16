# openspec-workflow

A reusable, two-phase engineering workflow around official [OpenSpec](https://openspec.dev/). GitHub Issues track work; native dependencies encode handoffs; OpenSpec stores the plans and baseline specs; Agent Canvas (or a human) dispatches agents; GitHub Actions verifies; the shared Mergify policy controls merging. Each project owns its own specs and project-specific checks.

## Start here

The public release source is `eliasroennow/openspec-workflow-public`. Its Git history starts with the publication snapshot. Existing installations remain tied to their original release source. Before publishing a new release, configure the [native repository settings](#native-repository-settings) for this repository and run the [adoption checklist](REPO_SETUP_CHECKLIST.md).

Set your local `git config user.email` to your GitHub `noreply` address before making commits you plan to publish. The commit email is recorded in Git history.

Install the upstream release pinned in `.openspec-version` (Node.js 22.20.0 or newer for npm):

```bash
npm install -g "@fission-ai/openspec@$(cat .openspec-version)"
openspec init --scope project --tools claude,codex --profile core
```

OpenSpec generates its own skills. Do not fork them or the default `spec-driven` schema. Install our one project-local `scope-work` skill in `.agents/skills` and `.claude/skills` alongside them; it handles initial GitHub intake and handoff, not formal OpenSpec planning. Commit generated project-scoped skills in consuming projects if that is how their agents discover them. Run `openspec update` when upgrading the pin.

## Label policy

> Agents should be responsible for reasoning and implementation. Deterministic software should be responsible for enforcing workflow invariants.

The sole registry in `ci/label-policy.mjs` defines the six exact, case-sensitive names:

| Label | Meaning |
| --- | --- |
| `plan` | Planning phase |
| `implement` | Implementation phase |
| `risk:low` | Limited impact and easy recovery |
| `risk:normal` | Bounded behavior change |
| `risk:high` | Elias's approval required under Mergify; the only reason he is asked |
| `do-not-merge` | Explicit merge hold |

Name membership is separate from the existing phase, risk, hold and native metadata rules. Valid combinations stay valid: e.g. `plan` + `risk:low`; adding a hold blocks progression as before. Use native Type, Priority, Effort, statuses and dependencies rather than additional labels. New phase issues retain the one-phase/one-risk requirements, and organizational parents retain the non-executable metadata rules. Mergify requires exactly one PR risk and independently validates live PR labels; it does not add a new combination restriction.

- **Intake, claim and handoff:** shared code checks current labels even when native issue creation bypassed the skill. Unknown labels prevent authorization. The reviewed legacy cutoff still allows older incomplete metadata. Every closed issue, including one above the cutoff, retains its historical labels; reopening restores strict membership validation. Phase identity, dependency and delivery evidence still apply to closed managed work.
- **CI and merge:** the separate read-only `pr-labels` workflow validates current PR labels and executable standard conformance on open, synchronize, edit, reopen, ready-for-review and label events, including maintenance PRs. Label-only changes do not trigger project CI. The trusted lifecycle gate checks source/child/PR state, and the risk verifier refuses unknown names. Mergify requires `pr-labels` and retains its live label condition, independently of approval. A regression test compares its static allowlist to the registry and enforces the fixed workflow/job/command names described in the [glossary](GLOSSARY.md). The standard adopter contract uses the shared Mergify policy and both native check contexts. A non-Mergify setup is outside the standardized automatic merge contract.
- **Reconciliation:** trusted `labels.yml` provisions the registry, repairs names/color/descriptions, unarchives canonical labels, archives unknown active labels using the native REST archive field, and verifies readback. It never deletes historical labels or silently detaches applied labels. Existing extra labels on active issues/PRs must be explicitly migrated. Repository label events and an hourly fallback trigger reconciliation; the lifecycle gate also refreshes on label changes and its existing schedule.

Archiving is inventory and UI hygiene, not a permission boundary: API clients can still apply an archived label. Open-issue and PR authorization rejects the applied name regardless of archive state. GitHub writer access can still create/rename/delete/apply labels before asynchronous checks run; Actions-token events can be suppressed. No atomic label permission boundary is claimed. A deleted canonical label can be recreated but its previous issue/PR associations cannot be inferred. Recover missing risk or hold assignments explicitly. Adopt through the [reviewed checklist](REPO_SETUP_CHECKLIST.md), with dispatch paused and a live negative/positive pilot. Do not publish a release or enable unattended rollout based only on mocked API tests.

## Lifecycle

```mermaid
flowchart TD
    A["Planning issue #42 (plan)"] --> B["Planner: plan/issue-42"]
    B --> C["OpenSpec propose: issue-42"]
    C --> D["Create implementation issue #44 (implement), blocked by #42"]
    D --> E["Planning PR: Closes #42"]
    E --> F{"OpenSpec + phase check + merge policy"}
    F -->|pass and merge| G["Plan on main; #42 closed"]
    G --> H["Builder: implement/issue-44"]
    H --> I["OpenSpec apply + project tests"]
    I --> J["Native archive: issue-42"]
    J --> K["Implementation PR: Closes #44"]
    K --> L{"OpenSpec + archive guard + project CI + merge policy"}
    L -->|pass and merge| M["Code, live specs and archive on main; #44 closed"]
```

### Plan

Use the **scope-work** skill and shared intake command for initial scoping, native type/priority/effort, phase/risk, optional hierarchy and dependencies. Use the Plan a change GitHub issue form for manual entry, then fill native fields and validate. Select native Todo explicitly when authorized. Backlog is not dispatchable. Agent Canvas uses deterministic `claim-next plan` (or an explicit native claim) to reserve `plan/issue-N` and verify native In progress. The planning agent uses OpenSpec propose to create the deterministic change ID **`issue-N`**, with the human-readable title in GitHub and proposal. Native `status --change issue-N --json` must report `isPlanningComplete: true`; native `list --json` must report at least one task and zero completed tasks. Run strict native validation, then commit only `openspec/changes/issue-N/` and push it to the already claimed `plan/issue-N` branch before creating the implementation handoff. Intake verifies the committed remote plan tree, so failure after that point leaves a recoverable Git checkpoint. Native CI still validates complete content and plan-only diffs.

Use the same scope-work intake command with kind implement and sourcePlan N to create exactly one native handoff, independently risk-classified, with the same type and optional organizational parent and verified source/additional delivery dependencies. The planning PR starts with `Closes #N`. It can change only `openspec/changes/issue-N/` and must not mark tasks complete, change live specs or touch code. When the PR merges, GitHub closes the planning issue; the trusted lifecycle workflow verifies all prerequisites and promotes the unclaimed implementation to Todo.

### Implement

Agent Canvas uses deterministic `claim-next implement` to select an unpinned open native Todo issue only after all native blockers are verified complete (managed work has actual merged/delivered evidence), the source planning PR actually merged, and the change is active on the default branch. Use the shared claim command to reserve `implement/issue-M` where M is the implementation issue number, not the planning number. Use the approved change `issue-N` from the planning dependency. Invoke the native apply skill and run relevant project tests; exercise spec scenarios; mark tasks complete only when their actual work is done.

After verification, run native strict validation, inspect the task counts, and use the pinned native deterministic archive CLI:

```bash
openspec validate --all --strict --no-interactive
openspec list --json
openspec archive issue-42 --yes
openspec validate --all --strict --no-interactive
openspec validate --archived --no-interactive
```

Do not use archive bypass flags, and do not manually delete plans or rewrite approved artifacts. Native archive moves the change and syncs its deltas. The guard replays this CLI on the approved plan in isolation and compares the resulting baseline; this is intentionally a deterministic standard for the default schema, not a second spec-merging implementation. A no-spec change must declare upstream `skip_specs: true` in its approved metadata.

The finishing implementation PR starts with `Closes #M`, includes code, tests, updated baseline and archive, and links the original change. A material plan revision requires reopening the planning issue and merging a plan-only revision before implementation proceeds. Do not reuse a completed/archived planning issue for new scope.

## Native issue intake and organization

Use [the intake guide](.github/ISSUE_INTAKE.md) and [scope-work skill](.agents/skills/scope-work/SKILL.md). The agent determines classifications; the command verifies actual GitHub type, Priority, Effort, one canonical phase/risk, scoped rationale, status and relationships. New issues cannot be claimed or pass the phase gate with malformed metadata. For larger initiatives use an organizational parent without either phase label, group phase pairs as native sub-issues and retain actual blocked-by relationships. For an explicitly authorized standalone maintenance task such as a workflow upgrade, use `kind: task`, native Type `Task`, Priority and Effort; intake creates a non-dispatchable issue without phase/risk labels or execution relationships. A separately reviewed maintenance PR with its normal risk label can close that task using `Closes #N`. Do not use this exception for ordinary product changes or individual OpenSpec tasks. Optional native issue artifacts hold supporting research or prototypes; OpenSpec artifacts remain authoritative in Git. Dates and Projects are not required.

The repository-local reviewed `.github/issue-intake.json` maps native field IDs and records the one-time legacy issue cutoff. Generate it in the target checkout with `node ci/issue-intake.mjs setup`; do not copy this repository's policy. Setup discovers native repository schema with existing App credentials, records the initial cutoff once, and preserves it on upgrades. Existing phase work at or below the reviewed cutoff retains v0.1.0 merge behavior; missing legacy Priority defaults to Medium at dispatch. New work requires complete native metadata. Missing or conflicting native schema fails setup, never guessed or replaced by custom labels.

## Work queue and retries

Only `plan` and `implement` are workflow-type labels. The six-name canonical registry and deterministic enforcement are described in [Label policy](#label-policy). Native issue statuses represent Backlog, Todo, In progress, In review and Done. No custom status labels, queue database or dispatcher are required. The exact branch reservation remains the concurrency lock. `node ci/lifecycle.mjs claim-next plan` and `claim-next implement` order verified eligible work by native Priority, oldest creation timestamp, and issue number; they return one JSON claim or null, with no second claim after an ambiguous error. An issue may be Todo but still blocked by dependencies. The trusted lifecycle workflow reconciles native status and publishes a current phase-handoff check.

See [native lifecycle and dependencies](.github/LIFECYCLE.md) for the claim command, inter-change dependencies, recovery, scheduled/manual reconciliation and pilot instructions.

Enable GitHub **Settings → General → Pull Requests → Automatically delete head branches** on every adopting repository. Native cleanup removes successfully merged phase branches while retaining PR and issue history. If a protection or another PR prevents deletion, report it and preserve the branch; never delete active or unmerged claims to make an issue look complete. Verify completion from the merged PR, completed issue and approved OpenSpec artifacts, not branch absence.

## CI

| Check | Planning | Implementation | Maintenance |
| --- | --- | --- | --- |
| Native OpenSpec strict validation and archived-task validation | Yes | Yes | Yes |
| Native issue relationship and phase guard | Yes | Yes | Not applicable |
| Trusted current phase-handoff gate (Mergify) | Yes | Yes | Not applicable |
| Project-specific checks | No | Yes | Yes |
| Merge policy | Yes | Yes | Manual review |

The single required project-verification workflow and job are `check` in `.github/workflows/check.yml`; it invokes `./dev check` for implementation, maintenance and main pushes. The nightly lane is `nightly` in `.github/workflows/nightly.yml`, invoking `./dev nightly`. It runs on PR open/reopen/code changes and the existing technical events into `main`, with no top-level path filters. The small independent `pr-labels` job is also required; remove `labeled` and `unlabeled` from the project workflow's PR event list, including any consumer-specific workflow. Consolidate existing mandatory project PR checks in `scripts/project-check`; move extended scheduled checks to `scripts/project-nightly` and preserve deployment workflows. Do not install a second expensive check just to refresh labels. Only a verified plan-only PR may skip project-specific checks. The only accepted PR branches are `plan/issue-N`, `implement/issue-N`, and `task/issue-N`; the latter is verified standalone maintenance and runs full checks. The lightweight gate and Mergify reject all other branches and require the matching exact first-line native closing reference. The guard checks the immutable event merge result against its base and uses read-only GitHub API calls for phase handoff. Maintenance CI no longer depends on a live PR-label read; a merged or superseded PR is reported explicitly by the separate label check, and an already-merged phase failure explains that its pre-merge handoff is no longer applicable. The shared template still runs project checks on unverified/non-plan work after a phase error; the error remains red. Main pushes also run `check`; `main-health.yml` maintains a single non-dispatchable `main is red` issue when main or nightly verification fails. Recovery requires settled green evidence from both lanes, with main verification on the current head. The trusted lifecycle workflow rechecks mutable handoff metadata against the latest default branch and posts `verified-phase-handoff`; Mergify requires it in addition to the stable technical check. Hold affected PRs before dependency edits, run the trusted workflow manually and verify the result before releasing the hold. Native GitHub event delivery is asynchronous. CI validates structure and deterministic archive output, not whether code truly implements every requirement; project tests and review remain essential.

## Human-initiated work and delegated risk classification

Start with ordinary natural-language scoping via scope-work: desired outcome, constraints, dependencies, type, priority, effort and risk. OpenSpec explore is optional during investigation; the initial GitHub planning issue is a work request, not the native OpenSpec change. Once selected to Todo and claimed, the planner uses the official OpenSpec propose skill for `issue-N`.

The owner selects the work and the agent uses verified intake to record native metadata and a valid risk classification on the planning issue and eventual implementation issue, using judgment from the scoped conversation or explicit owner direction. The two phases may have different risk. Any repository-authorized issue writer, including a GitHub App installation bot, can apply the risk label. No actor-specific allowlist, manual human re-labeling or separate risk-signature step is required. Agent-originated suggestions remain Backlog until owner selection; the risk label is not a dispatch command.

The issue's current canonical risk and native label history establish the floor. The builder applies exactly one PR risk label at or above the floor; a prior higher issue risk cannot be silently lowered for automatic merging. For new issues restore the higher issue risk before claim/phase handoff. Independent PR review can still satisfy the existing PR risk gate for an exceptional correction. Low/Normal work still needs all technical, phase and merge protections. Only `risk:high` work requires Elias's approval, and agents never ask him to approve a low or normal PR. Content decides when High is required: the trusted `verified-merge-gate` context fails for a low or normal PR that changes a merge-gate path, unless it is an exact `./dev upgrade` to a published release without workflow changes (see [merge gate](#merge-gate-content)). CI verifies the classification record, not a human's consent or the correctness of an agent's initial risk judgment. Accepting any issue writer deliberately delegates that judgment. Separate non-exempt worker and reviewer identities remain necessary.

Refresh an existing phase PR's risk check after upgrading without changing its labels:

```bash
gh workflow run risk-floor.yml --repo OWNER/REPO --ref main -f phase=plan -f issue_number=376
```

Use the actual default branch and phase/issue number, and an authorized operator with Actions write. A normal PR synchronize/edit event also refreshes risk. See [AGENTS.md](AGENTS.md).

## Native repository settings

Use [REPO_SETUP_CHECKLIST.md](REPO_SETUP_CHECKLIST.md) as the portable setup contract. Enable native issue statuses and auto-close linked issues on merged PRs, and enable native automatic deletion of merged head branches. Install the shared OpenSpec/CI and Mergify workflows, provision the standard phase/risk/hold labels, configure the human reviewer and independent server GitHub App identities, and import the disabled native ruleset baseline before verifying and activating it. The required contexts are `check` and `pr-labels` (GitHub Actions) and `Mergify Merge Protections` (Mergify); verify their actual sources and default branch for each repository. Mergify is the queue, not a second GitHub native merge queue.

Choose one of the two disabled import profiles: [strict](.github/rulesets/main-protection.json) (Mergify-only bypass) or [owner-controlled](.github/rulesets/main-protection-owner.json) (Mergify plus administrator PR-only override). Use the latter for personal repositories when the owner explicitly chooses it. See the [ruleset import guide](.github/rulesets/README.md). This is a deliberate departure from the strict baseline, not a worker permission. A user-authenticated agent may inherit the owner's privilege; use independent installation credentials for ordinary workers and never use an agent to exercise the override. Record any deliberate human override and its rationale in the PR. It is not independent approval or proof of enforcement.

Do not rely on unattended operation until actual native settings and actor permissions, queue behavior, non-exempt merge denial and independent review have been verified. See the verification steps in the adoption checklist.

## Versioned adoption and upgrades

The shared workflow and the upstream OpenSpec CLI are separate versions. Use a published GitHub release of this repository, not a moving main branch, for new adoption and upgrades. Use the verified published release; pre-1.0 releases remain supervised while live installation-token and non-exempt enforcement pilots are incomplete. Changes on main do not automatically modify adopting repositories.

Set `VERSION` to an available published tag, then fetch that exact release:

```bash
git clone --branch "$VERSION" --depth 1 https://github.com/eliasroennow/openspec-workflow-public.git /tmp/openspec-workflow-release
git -C /tmp/openspec-workflow-release rev-parse HEAD
```

For first adoption, follow the [adoption checklist](REPO_SETUP_CHECKLIST.md) and complete the reviewed ownership bootstrap. Subsequent upgrades use `./dev upgrade VERSION` with Git read access to the trusted upstream repository. The command verifies exact prior and new release bytes and modes, preserves repo-owned files and the local portion of AGENTS.md, and writes the verified version and ownership lock. Run native intake setup with the actual repository-scoped token when needed; never copy the source intake policy. Run checks and submit an independently reviewed upgrade PR. Do not manually edit an owned file or regenerate a lock to hide local drift.

In the consuming repository, commit a small `.openspec-workflow-version` file with the published release tag as `tag=VERSION` and `commit=<full verified release commit SHA>` on separate lines. Keep `.openspec-version` for the upstream CLI pin. Merge only the shared workflow files into project-local code, tests, instructions, OpenSpec artifacts and deployment settings; never overwrite project-specific files wholesale. Follow the [adoption checklist](REPO_SETUP_CHECKLIST.md) and [release notes](CHANGELOG.md). Upgrades are reviewed PRs; refresh open phase PRs after the new verifier reaches the default branch.

Publish a release from the exact reviewed and merged default-branch revision, after its CI and OpenSpec archive are verified. Use the native GitHub release UI or `gh release create "$VERSION" --repo eliasroennow/openspec-workflow-public --target "$VERIFIED_COMMIT" --title "openspec-workflow $VERSION" --notes-file CHANGELOG.md --prerelease` from the reviewed checkout. Do not publish from an unmerged feature branch or move a published tag. Enable immutable releases if available. Use patch versions for compatible fixes, minor versions for additive improvements (pre-1.0 incompatible changes must be explicitly noted), and major versions for breaking changes after v1.0.0.

## Adopt and maintain

Follow [REPO_SETUP_CHECKLIST.md](REPO_SETUP_CHECKLIST.md). All adopters use the same release-owned files, `dev`, `.mergify.yml`, and lightweight authorization workflows. The project owns `check.yml`, `nightly.yml`, and executable `scripts/project-check` (plus optional `scripts/project-nightly`); the shared test suite enforces the names, event types, runner expression and entry points. Standard jobs use GitHub-hosted Ubuntu by default. Only private repositories may override the runner with `vars.SHARED_CI_RUNNER`. Exact non-PR runner exceptions live in protected repo-owned `standard-exceptions.json`. Nightly may opt into an explicit group matrix without changing the required `check` lane. The upgrader accepts the canonical internal shared skills alias. See [v0.2.4 portability](.github/ONBOARDING.md#v024-project-portability). Preserve project tests, caches, toolchain setup and deployment behavior when consolidating them. Keep project-local OpenSpec specs and the native intake policy. The manifest `workflow-ownership.json` is the authoritative boundary; after the reviewed first adoption, `./dev upgrade VERSION` verifies the installed release and rejects drift before updating shared files. See [onboarding](.github/ONBOARDING.md) and the [glossary](GLOSSARY.md).

Maintenance PRs on `task/issue-N` for a verified standalone Task run full CI and carry their own risk label. At `risk:low` or `risk:normal` they enter the same Mergify queue by themselves once all applicable protections pass; at `risk:high` they need Elias's approval. No extra bot queue command is needed. Malformed reserved phase prefixes remain invalid. Historical labels on all closed issues remain intact, irrespective of the metadata cutoff; explicitly migrate only active issues/PRs before enabling reconciliation. Do not copy unreviewed changes to a consumer repository's policy or native settings.

### Merge-gate content

Elias's approval is required only for `risk:high`. Which content forces High is decided by deterministic software, not by an agent's label:

- The trusted `risk-floor` workflow (`pull_request_target`, code from the default branch) publishes `verified-merge-gate` for every canonical PR. It reads base, merge-base and head as immutable Git data and is success only when no merge-gate path changed, or the PR is an exact release upgrade. Its success never depends on labels. When it is not success it is red for low/normal and neutral for `risk:high`.
- Merge-gate paths are an exact list: the Mergify configuration files, every workflow-owned path in the base and candidate `workflow-ownership.json`, `.openspec-workflow-version`, `.openspec-workflow-lock.json`, `workflow-ownership.json`, `standard-exceptions.json`, `fleet-enrollment.json`, the `.claude/skills` alias, the managed AGENTS.md block and every file under `.github/workflows/`. Project files under `ci/`, `ops/`, `contracts/`, `scripts/` (including `scripts/project-check`), `.agents/` and `.claude/` are ordinary.
- An exact upgrade is an adopter PR whose recorded tag is a published, non-draft release of `eliasroennow/openspec-workflow-public`, whose tag commit equals the recorded commit, lies on upstream main's first-parent line and is strictly ahead of the base release commit (compare `ahead`), and whose owned files, managed block and lock equal that release byte for byte, with nothing else changed and no workflow file changed. If an upstream is private, reading it needs the repository's optional lifecycle App (`LIFECYCLE_APP_CLIENT_ID`/`LIFECYCLE_APP_PRIVATE_KEY`) installed on `openspec-workflow` with Contents: read; without it upgrades fail closed to `risk:high`.
- Any change under `.github/workflows/`, to any Mergify configuration file (`.mergify.yml`, `.mergify.yaml`, `.mergify/`, `.github/mergify.yml`, `.github/mergify.yaml`), to `workflow-ownership.json` or to gate code always needs `risk:high` and Elias's approval, also in an exact upgrade. No check can satisfy this rule, because a workflow on any branch can publish any check name. Gate code is every module the trusted `ci/risk-floor.mjs`, `ci/lifecycle.mjs` and `ci/pr-label-check.mjs` load; a test keeps the Mergify list equal to it. Release upgrades (version or lock changed) are at least `risk:normal`.
- `pr-labels` rejects any workflow outside the workflow-owned set that lacks top-level `permissions` or grants `checks: write`, `statuses: write` or `write-all`, so no workflow running candidate code can publish a merge context.

## Enforced standard (v0.3.1)

The generated [glossary](GLOSSARY.md) and `ci/standard-vocabulary.mjs` define one canonical name per shared interface. The `pr-labels` context checks current PR/issue identity and immutable candidate Git objects without executing candidate code; the lock, managed AGENTS headings, reserved workflow/job contexts and canonical executable hooks are verified. Internal scripts and operational names are project-owned; scoped external dispatch is supported. Exact protected `standard-exceptions.json` entries govern specialized runners, not names of internal scripts. Read-only `./dev upgrade --check VERSION` reports projected target compatibility, active-base transition risks and migration requirements. The source-only `fleet-drift` workflow audits all six enrolled repositories using fresh scoped GitHub App credentials and distinguishes intact older releases, incomplete adoption, verified drift and unknown evidence. An explicit administrator-only `./dev upgrade --reconcile-ruleset MERGED_PILOT_PR_NUMBER` adds missing required contexts after reviewed activation and verifies readback; normal worker credentials stay non-admin. See [enforced standard onboarding](.github/ONBOARDING.md#enforced-standard-and-project-ownership-v031) for migration, credentials, safety boundaries and live pilots.
