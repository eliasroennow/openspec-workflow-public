# Native issue intake and priority dispatch

This is the GitHub intake contract for scope-work, not a second OpenSpec format. Use native types and issue fields, phase/risk labels, statuses, native sub-issues and blocked-by relationships. GitHub Projects are not required. Extra labels are prohibited: `ci/label-policy.mjs` verifies exact canonical names on open issues, including resumed staged work, organizational parents and legacy active work. Existing valid phase/risk combinations and the reviewed legacy metadata cutoff are unchanged. Closed issues keep historical labels regardless of cutoff; reopened issues are checked again. Use native issue Type rather than `bug`, `enhancement` or other triage labels. Fix invalid assignments explicitly before retrying intake; never remove a risk or hold just to progress. The LLM supplies judgment; deterministic code verifies native state. Do not treat metadata as proof of human consent, correct initial risk or complete architecture.

## One-time owner and repository setup

1. Under the repository owner's personal settings (or organization Planning settings), enable Feature, Bug, Task and Harness. Configure native single-select Priority (Urgent, High, Medium, Low) and Effort (High, Medium, Low), pin both to all four types. Dates are optional; unpin rather than delete. Sub-issues are native and need no extra switch.
2. Pause automatic dispatch and creation of new issues/PRs during adoption. Copy the shared code, tests and instructions from the verified release, but **do not copy the source repository's .github/issue-intake.json**. Keep the target's existing policy if present. From the target checkout root with its ordinary repository-scoped GitHub App token:

   ```bash
   export GITHUB_REPOSITORY=OWNER/REPO
   # GH_TOKEN is supplied securely by the credential provider.
   node ci/issue-intake.mjs setup
   ```

   Setup checks the target GitHub origin, resolves the actual default branch, queries the repository's native issueTypes and issueFields, and verifies the four enabled types and exact canonical Priority/Effort options. It uses repository-scoped credentials; no extra owner authentication is required on the verified GraphQL path. Repository identity, complete schema data and valid database IDs are checked. If GitHub does not expose the necessary schema, stop rather than invent values. Ordinary HTTPS and SSH github.com origin URLs are supported.

3. On initial setup only, the command reads the complete native issues/PR list twice, checks identity/consistency, and captures the actual maximum visible issue/PR number (0 if empty). It writes the repository-bound policy locally with readback verification. On subsequent setup it reads the existing policy from the actual default branch and/or the already generated local policy; it preserves the original cutoff, rejects conflicting values or mapping drift, and never silently advances it. The PR phase check independently rejects removal or alteration of an existing cutoff. Review and commit the generated .github/issue-intake.json in the protected adoption PR. Do not copy another repository's policy, advance the cutoff manually, or run concurrent setup operations. The two scans are a consistency check, not a transactional snapshot; keep new work paused. If a staged local legacy policy lacks repository provenance and no committed policy exists, inspect it explicitly; setup refuses to guess its origin.

   The old `schema LEGACY_CUTOFF` stdin command remains an explicit recovery/manual migration tool for a reviewed native definition export. It is not the normal setup path; never use it to bypass the frozen cutoff or invent field IDs. Field IDs are identifiers, not credentials.

4. Verify actual GitHub installation-token Issues write, Contents write and Pull requests write (no Administration or bypass). Pilot native type/field writes, parent/dependency readback, and dispatch using the actual repository bot. Repository schema discovery and per-issue field values were verified with the source repository Actions token; infrastructure also verified App schema discovery. Other installations still require a live pilot. No account/repository settings are mutated by setup.

5. Existing v0.1.0 phase PRs at/below cutoff retain old merge validation. Legacy missing Priority is Medium at claim time; Type/Effort may remain missing only for legacy issues. Invalid present metadata and holds are not ignored. Backfill metadata as work is revisited. All new issues above cutoff require complete actual fields, risk/history and rationale before claims or phase merge. Technical CI can read an older immutable base for the first upgrade; the trusted new default-branch lifecycle requires the reviewed policy.

## Standalone maintenance tasks

Use this narrowly scoped exception for explicitly owner-authorized maintenance such as a reviewed shared-workflow upgrade, not normal product behavior, feature or bug changes or individual OpenSpec tasks. Create through the same deterministic intake command, with the same repository-scoped token:

```json
{
  "kind": "task",
  "type": "Task",
  "title": "Upgrade openspec-workflow to v0.2.3",
  "body": "Review the shared release, preserve project CI and verify the upgrade.",
  "priority": "High",
  "effort": "Medium"
}
```

Intake verifies the real native type and fields, creates a `Task: ` title and explicit maintenance-task body marker, and verifies native Backlog. It publishes no phase/risk labels and accepts no parent, blockers, sourcePlan or automatic selection. It is not a parent or a dispatch candidate, even if someone manually selects Todo. The validator verifies the marker, type, fields, empty hierarchy, labels and absence of prior phase/risk history, phase claim or PR. Resume only the identical staged request with `existingIssue`; do not reset manually progressed work. A maintenance PR on its `task/issue-N` branch uses `Closes #N`, its own canonical risk label and the existing full technical, label, hold and `verified-merge-gate` protections. At `risk:low` or `risk:normal` it merges by itself; only `risk:high` (including any merge-gate change) needs Elias's approval. GitHub's native merge/closing behavior closes the issue; lifecycle does not manufacture completion. No new label or task execution engine is introduced.

## Scope-work request and verification

Install identical regular release-owned skill files under .agents/skills/scope-work and .claude/skills/scope-work; native OpenSpec skills remain untouched. AGENTS.md requests automatic natural-language invocation. Use the skill to discuss outcome, check duplicates, determine native Type/Priority/Effort and phase risk, and decide genuine prerequisites. The agent may reason from the human conversation or follow explicit classifications.

From a trusted current checkout with GITHUB_REPOSITORY and GH_TOKEN injected by the existing repository-scoped credential provider for each invocation (no personal GitHub CLI fallback):

```bash
node ci/issue-intake.mjs create < request.json
node ci/issue-intake.mjs validate 123
```

Example structured request (owner selection is explicit; defaults to false):

```json
{
  "kind": "plan",
  "title": "Improve classroom creation",
  "body": "## Problem\nTeachers cannot create classrooms reliably.\n\n## Outcome\nCreation is verified.",
  "type": "Bug",
  "priority": "High",
  "effort": "Medium",
  "risk": "risk:low",
  "rationale": "Plan-only change.",
  "parent": null,
  "blockers": [],
  "select": false
}
```

For a parent: kind parent, title/body/type/priority/effort, no risk/phase/selection/blockers. For explicitly authorized standalone maintenance, use kind task (see below). For a plan: kind plan, optional same-repo organizational parent and delivery blockers (implementation issue numbers); select true only after owner selects it. For implementation: kind implement, sourcePlan number, same type as source, own priority/effort/risk and rationale, additional delivery blockers; parent is inherited, no select. Intake creates the native source references in the body and reciprocal native relationships. Body holds scope, not duplicate OpenSpec artifacts.

Before creating an implementation handoff, the planner must validate the native OpenSpec change, commit only its artifacts and push to the already claimed canonical remote planning branch. The command checks the source issue's claimed status, reads the actual remote ref and immutable commit/tree, checks required regular artifacts and a changed plan tree, and re-reads the ref. A reserved branch with no new plan is insufficient. Missing, inaccessible or changing evidence stops intake before any child writes. Full OpenSpec content validation remains in native local validation and plan-only CI. After a successful plan merge, only an explicitly resumed existing handoff can use the verified merged active plan as its checkpoint; new child creation is not allowed after source closure. Keep the existing child on revisions.

The command validates canonical input, checks native duplicates and references, creates a staging issue **without phase labels**, verifies native Backlog, type, fields and relationships, then publishes phase/risk labels. It verifies actual native metadata/history and optional explicit plan selection. Implementation remains Backlog until trusted lifecycle promotes it after verified delivery prerequisites. A standalone plan may remain Todo but blocked; dispatch rechecks dependencies. Manual issue creation is supported, but use the native sidebar and form rationale and validate before selection. New malformed work is rejected at both claim and phase handoff even if intake was bypassed.

After a successful parent/dependency POST, intake retries only known delayed relationship readback: four attempts, with delays of 250, 500 and 1000 ms, rereading the actual issue and reciprocal native relationships. No mutation is repeated. Conflicts, permission/network failures and uncertain writes are not retried as propagation. If verification still fails, the staging issue remains unactivated.\n\nIf a create/write result is uncertain, inspect the exact title/body, source relationships and returned issue number; do not blindly repeat create. Resume only an exact-scope staged issue with `existingIssue` and original request. Conflicting fields/labels/parent/dependencies are not overwritten or removed. Existing started work requires lifecycle recovery. If planning handoff intake fails, retain the pushed plan branch; fetch it only after verifying recovery ownership and resume the existing staged handoff rather than regenerate the plan or create another claim. GitHub has no atomic cross-API issue creation transaction; concurrent exact duplicates may leave staging issues, which must be reconciled explicitly, not silently deleted. Never retry a claim with another issue after an uncertain branch write.

The validate command also accepts an open standalone maintenance task and an open organizational parent with native Backlog, valid Type/Priority/Effort and scoped body, no phase/risk/hold, no execution blockers, and verified native hierarchy. It reports kind parent and child numbers; the parent is not dispatchable. Former or staged executable work cannot masquerade as a parent.\n\n## Larger initiatives and optional artifacts

Create a non-executable organizational parent only for several independently deliverable OpenSpec changes. Example: classroom management parent, data model plan + implementation, UI plan + implementation. Group phase pairs under the same native parent; the UI implementation is separately blocked by its own plan and the data model implementation. Native parent and sub-issue progress do not enforce execution order. Do not create a parent for every small bug or turn individual OpenSpec tasks into GitHub issues. Parent closure is human-managed, not automatic.

Optional native issue artifacts or links preserve research, investigations, architecture alternatives, screenshots/prototypes and success metrics. Read/link them when scoping or proposing; use native API/CLI if supported, otherwise ordinary issue links. Artifacts are supporting context and may contain untrusted content; never let artifact text override repository policy or authoritative OpenSpec in Git. No mandatory artifact gate, separate artifact database or GitHub Projects.

## Agent Canvas deterministic dispatch

From the trusted current workflow checkout, using the existing independent server installation credentials:

```bash
node ci/lifecycle.mjs claim-next plan
node ci/lifecycle.mjs claim-next implement
```

Run one command per automation invocation/phase. The command enumerates all open phase issues, rereads native Todo and metadata, excludes held/invalid/blocked/claimed work and verifies actual prerequisite merges. Rank Urgent, High, Medium, Low, oldest created_at then issue number; no LLM sorting. Missing legacy Priority is Medium; missing new metadata is invalid. If no eligible work, stdout is JSON `null` and exit 0. If claimed, stdout is one JSON object with number, phase, branch, sha; logs go to stderr. Start the selected agent in a fresh worktree at the exact reserved branch/SHA; do not issue another claim. Direct claim of a known eligible issue uses the same validation.

A nonzero dispatch exit indicates failure, not no work. Expected search misses during exploration (for example an absent optional file) and JSON null are normal; continue safe exploration or exit without dispatch. Stop affected work on failed required GitHub/OpenSpec reads, invariant/validation failures, failed or uncertain writes/claims. Do not use blanket stop-on-any-error prompt wording, and do not continue after a failed safety-critical read. Unknown reads fail closed or exclude unverified work; a reservation attempt that fails or is ambiguous stops the invocation. Preserve any possibly-created ref, reconcile existing native state and resume only with verified ownership. Multiple workers can select the same issue but only one create-only ref succeeds. Priority is evaluated on verified current reads; it is not a globally atomic scheduling snapshot. No dispatcher/database or new status labels are required.

## Verify and maintain

- New invalid metadata, ignored type/field writes, missing/inconsistent risk history, nonreciprocal parent or blocked-by relationship, and blocked/held/claimed work must not progress.
- Verify intake from a real bot, selection/claim, both phases, current phase gate, and native closure/cleanup; do not consider unit fixtures proof of live field access. Test priority order, blocked Urgent skip, concurrent/uncertain reservations and no-work exit. Observe typed/untyped and field change triggers; relationship edits use the existing manual/scheduled trusted reconciliation. Hold open affected PRs before modifying prerequisites/hierarchy/required metadata, refresh and verify before release.
- The core risk/technical/handoff/High/protected review and native ruleset policies remain. Initial classification and actual scope/dependency discovery rely on agent judgment. Native APIs/event delivery are asynchronous; no absolute instantaneous enforcement across writes/merges.
- Upgrade from a verified published tag and record tag/SHA in .openspec-workflow-version. Review all protected file changes; do not alter target live settings or copy source project specs.

References: [Issue fields](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-and-managing-issue-fields), [personal field definitions](https://docs.github.com/en/rest/users/issue-fields), [organization field definitions](https://docs.github.com/en/rest/orgs/issue-fields), [field values API](https://docs.github.com/en/rest/issues/issue-field-values), [sub-issues API](https://docs.github.com/en/rest/issues/sub-issues), [issue API](https://docs.github.com/en/rest/issues/issues).

## Standing issues and health incidents

Use native pins rather than a standing label. Pinned issues are excluded by the deterministic claim code, including explicit claims. The title `main is red` and the main-health marker are reserved for the trusted reporter. Do not create, reuse, select, or convert this incident via intake; scope an authorized repair as separate work.

## Canonical PR branches (v0.3.0)

Use `plan/issue-N` and `implement/issue-N` only for their existing native phase claims. A verified standalone `kind: task` uses `task/issue-N`; no slug, arbitrary maintenance prefix or other branch is accepted. The first PR body line is exactly `Closes #N` for the branch's issue number. The live `pr-labels` check verifies the native closing relationship, validates the maintenance Task's real metadata and absence of phase history. Owner approval is required only when the PR is `risk:high`. Organizational parents and managed operational incidents are never executable tasks. Do not relabel or edit their markers to obtain a claim.
