## Context

v0.2.2 added label checks to the technical check and label-triggered full CI. Consumer feedback shows unnecessary CI load and mutable metadata failures in otherwise unrelated project checks. The label archive operation also does not prevent API clients from applying archived names.

## Goals / Non-Goals

- Run only lightweight label verification for label-only PR events.
- Preserve current live issue/PR authorization, canonical labels and independent approval.
- Maintain closed historical records, without changing delivery checks.
- Allow a plain maintenance Task without bypassing the two-phase feature and behavior workflow.
- No new infrastructure or general YAML parser dependency; preserve project-specific workflow files.

## Decisions

1. A separate read-only PR-label workflow validates the current PR head and applied names. The existing technical check does not verify mutable PR labels and is not triggered by label-only edits. Mergify requires the new check and retains its live allowlist. Native ruleset templates and adoption instructions include the observed new check source; active rulesets are not silently changed.
2. Require `check.yml`, workflow and job `check`, and `./dev check`; no alternate check discovery. Require `nightly.yml`, workflow and job `nightly`, and `./dev nightly`. Project workflow files remain repo-owned so setup, caches and deployments are preserved; executable shared tests enforce their public contract.
3. For closed/merged or superseded PRs the lightweight gate reports a specific non-authorizing result. Technical maintenance CI uses its immutable event snapshot rather than a live label check. For phase checks retain handoff verification, provide a precise diagnostic when a matching PR has already merged, and preserve existing post-merge project CI. Never claim active authorization from a stale run.
4. Archiving is inventory/UI hygiene, not an API permission boundary. Applied unauthorized names still fail validation. Apply strict label membership only to open issues, including reopened issues and parents, regardless of the existing metadata cutoff. Continue identity, phase, dependency, closure and delivery evidence checks for closed issues.
5. Add an explicit kind task, fixed native Type Task, verified Priority/Effort and a reserved maintenance-task body marker. No phase labels, risk labels, dependencies, parent or automatic selection. It stays non-dispatchable and distinct from an organizational parent. Reject previous phase/risk history, existing claims, nonempty hierarchy or conflicting metadata. Reviewed maintenance PRs use native Closes #N and their existing PR risk/review gates; do not make a new task execution engine.

## Risks / Trade-offs

The new check must be observed and configured before unattended rollout. Existing Mergify and native checks remain active during migration. The dedicated workflow reads current metadata, but GitHub events are asynchronous and can be missed; keep trusted lifecycle/risk refresh and live Mergify conditions. Native task closure is GitHub's existing behavior, not a new automatic close operation. Live GitHub and Mergify evidence is still required.

## Standardization extension

- The shared runner expression reads `vars.SHARED_CI_RUNNER` as JSON only in private repositories. The default is GitHub-hosted Ubuntu.
- `dev` delegates project checks to repo-owned executable hooks. Project workflows retain necessary setup but must run the shared entry point inside a single check job. Nightly runs the check plus optional extended project checks. The merge policy is byte-identical and includes the union of existing protected paths. The small PR-label check and native phase/risk gates are unchanged.
- A manifest enumerates workflow-owned files. Upgrade fetches immutable old/new release tags from the trusted source, compares previous contents and modes, rejects drift/collisions before writing, preserves the repo-owned files and managed instruction boundary, and records the verified release and file hashes. An adoption lock detects later edits in consumer CI. First migration from pre-lock versions requires a reviewed bootstrap, especially for customized merge policy or skill symlinks.
- A trusted main-health workflow reads completed main/nightly run results and maintains one marked `main is red` issue, without a phase label. Stale/inconclusive results cannot clear failure. Its own self-hosted runner must be available.
- Query GitHub's native pinnedIssues GraphQL connection with complete verified repository identity. Skip pinned candidates and recheck direct claims before and after branch reservation. No new label or state store.
