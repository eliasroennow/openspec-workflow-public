## Context

See proposal.md for the failure. The shared workflows are plain block-style YAML. `ci/workflow-standard.mjs` already reads them with a deliberately restricted parser and `ci/label-policy.test.mjs` already loads every file in `.github/workflows/` and asserts shared workflow properties. Seven of the eight workflows already use `actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v6` with `node-version: '22'`; `risk-floor.yml` has no setup step.

## Goals / Non-Goals

**Goals:**
- Make `risk-floor` run on the default self-hosted shared runner.
- Add a regression test that catches the whole class (Node tooling without an earlier pinned setup step in the same job) in every shared workflow.

**Non-Goals:**
- No change to `ci/risk-floor.mjs`, triggers, permissions, concurrency or runner selection.
- No enforcement on adopters' project-owned `check.yml`/`nightly.yml`; projects may provision Node differently (container, preinstalled runner). Only this source repository, which owns all its workflows, checks every file.
- Indirect Node use through `./dev` is out of scope; the jobs that call `./dev` already set up Node and the test targets direct `node`/`npm`/`npx` commands as the issue scopes it.
- Publishing the release; the owner releases.

## Decisions

- **Copy the lifecycle step exactly.** Same step name style, same action SHA and `node-version: '22'`, inserted after checkout and before the run step. Alternative: a composite action shared by all workflows; rejected as new tooling for a one-step fix.
- **Test location: `ci/label-policy.test.mjs`.** It is workflow-owned (ships to adopters and runs in their `./dev check`) and already loads all workflow files. Alternative: a new test file; rejected because it would need a new workflow-owned entry and lock change for no benefit.
- **Scope of files checked:** the workflow-owned files listed under `.github/workflows/` in `workflow-ownership.json`; in the source repository (detected the same way the existing test does, by `fleet-drift.yml` being present) every workflow file. This covers all eight files here and the five shared files in adopters.
- **Detection:** split each job's `steps:` into steps by their `- ` list items; within a job, the first step whose `run:` text contains a `node`, `npm` or `npx` command word must be preceded by a step using `actions/setup-node@<shared SHA>` with `node-version: '22'`. Every `actions/setup-node` use must match the shared SHA and version. The shared SHA and version are read from `lifecycle.yml` so the test has one source and an intentional pin bump updates all files together. Negative fixtures (missing step, step after use, divergent SHA/version) prove the guard fails.

## Risks / Trade-offs

- [Restricted line-based parsing could miss an unusual YAML form] → shared workflows use a fixed block style; the test fails closed on a job whose steps cannot be read and includes negative fixtures.
- [Adopters still fail until they upgrade] → patch release plus `./dev upgrade`; noted in CHANGELOG.
- [Word matching flags `node` in a comment or string inside `run:`] → acceptable: it only demands a setup step, which is harmless.

## Migration Plan

Merge, owner publishes the patch release, adopters run `./dev upgrade --check VERSION` then `./dev upgrade VERSION`. Rollback: revert the commit; the setup step is additive.
