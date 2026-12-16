# Native issue lifecycle and dependencies

GitHub is the work queue, OpenSpec is the approved specification, and Agent
Canvas is the dispatcher. Use [scope-work and native intake](ISSUE_INTAKE.md) for all new phase issues. Do not maintain status labels, a second dependency
graph, or a duplicate task database.

## Prerequisites and rollout

- Native GitHub issue statuses are in public preview. Verify
  `GET /repos/OWNER/REPO/planning-statuses` exposes Backlog, Todo, In progress,
  In review and Done. The implementation resolves status IDs from that API,
  sends the native REST status name and verifies the returned status ID.
  If the API returns 404, is ignored or changes unexpectedly, unattended
  dispatch/merge authorization must stop. Do not emulate with status labels.
- In Settings → General → Issues, enable **Auto-close issues with merged linked
  pull requests**. Verify the actual native closing relationship in GitHub.
- The worker uses its existing server App installation token: Contents write
  (atomic branch creation), Issues write (native status/dependencies), Pull
  requests write (PR creation), no Administration or ruleset bypass.
  The trusted default-branch lifecycle action uses only Contents read, Issues
  write, Pull requests read and Checks write. Technical PR CI remains read-only.
- Adopt the two issue forms and PR template, the pinned OpenSpec CLI,
  `ci/issue-handoff.mjs`, `ci/lifecycle.mjs` and its tests, the phase guard and
  `.github/workflows/lifecycle.yml`. Keep the stable `check` job. Configure the
  actual default branch in the lifecycle and technical workflow triggers and
  Mergify policy. Enable Mergify's current native phase handoff protection.
  Activate the native ruleset only after the independent actor/reviewer pilot
  and owner review; verify that non-exempt direct merges require both technical
  CI and Mergify. See [ruleset adoption](rulesets/README.md).

## Lifecycle

| Native status | Eligibility and transition |
| --- | --- |
| Backlog | Unselected plan or unclaimed implementation without verified prerequisites |
| Todo | Owner-selected plan, or implementation with verified completed prerequisites |
| In progress | Exact remote phase ref reserved, or matching draft PR |
| In review | Matching open PR ready for review, with verified closing reference for merge |
| Done | Matching finishing PR merged and GitHub issue closed as completed |

A plan's native Todo is explicit owner selection, separate from delegated risk classification.
Agents must not sweep arbitrary Backlog plans. The implementation issue begins
in Backlog; the trusted action advances it to Todo after the source plan and
all other dependencies are verified complete. Closing a prerequisite manually
does not satisfy managed delivery. Selected plans may remain Todo while
blocked; dispatch always rechecks dependencies. An unclaimed implementation
returns to Backlog on a reopened/invalid prerequisite; claimed work retains
its reservation, is paused by the worker and receives a failed phase gate.
Never close an issue to advance a phase. A closed not-planned or duplicate
issue is canceled, not delivered.

The [native status documentation](https://docs.github.com/en/issues/tracking-your-work-with-issues/learning-about-issues/about-issue-statuses)
describes the automatic linked-PR transitions and actor permissions. The
first pilot proved native closure but not the intermediate transitions.
A native PR link created by an actor unable to choose issue status may not
advance the board. The trusted reconciliation verifies the actual native
link and repairs missing open statuses. The precise reason the earlier
connection did not advance status was not independently established.

## Claim and recover

The reviewed default-branch `ci/label-policy.mjs` defines the canonical label names. Open issue reads, claims, handoffs and current PR verification reject unknown applied names, including archived labels attached through the API. Closed issues and parents retain historical labels at any issue number; reopening restores membership checks. Identity, phase identity, dependencies, completion and delivery proof remain enforced. The native lifecycle workflow refreshes on issue and PR labeling, repository label changes and scheduled reconciliation. A separate read-only `pr-labels` workflow refreshes on PR labels without rerunning project CI; Mergify requires it and retains the live PR-label condition. Technical CI uses its immutable event revision. A stale/merged label check cannot authorize a merge, and a phase failure after merge is diagnosed explicitly. The reviewed default-branch `.github/issue-intake.json` defines native field IDs and the migration cutoff. New managed work must pass current native Type, Priority, Effort, risk/history and hierarchy validation; legacy missing Priority is Medium only at/below the cutoff. See [intake guide](ISSUE_INTAKE.md). Priority ordering never overrides eligibility or dependencies. `claim-next` excludes native pinned issues, and explicit claims refuse them; both require verified complete pin data and recheck pins around reservation. If a pin changes after branch creation, keep that branch for explicit recovery and do not dispatch. The main-health incident is not dispatchable.

From a trusted current checkout, with the appropriate server installation
token securely supplied as GH_TOKEN for every invocation by the existing credential provider (no personal-login fallback):

```bash
export GITHUB_REPOSITORY=OWNER/REPO
node ci/lifecycle.mjs claim-next plan
node ci/lifecycle.mjs claim-next implement
# OR, explicit already selected issue:
node ci/lifecycle.mjs claim plan 42
node ci/lifecycle.mjs claim implement 44
```

claim-next checks every candidate in the native paginated open-phase list and ranks eligible work by Urgent > High > Medium > Low, oldest creation time, then issue number. JSON null means no eligible work; a JSON claim carries number, phase, branch and sha. A nonzero claim-next exit stops that invocation; do not automatically try a second candidate after claim starts. JSON null and harmless optional search misses are normal, not failed work. In agent prompts stop affected work for failed required reads, invariant/validation failures, failed or uncertain GitHub/OpenSpec writes or claims; allow safe exploration after expected no-results. Both claim operations verify native Todo, exact phase, metadata, all blockers,
existing branch and open/merged PR history. It reads the current default ref,
uses the native create-only Git refs POST, rereads state and prerequisites,
and verifies In progress before returning the claimed branch and SHA.
Use a fresh worktree at that exact reservation. Only the successful caller
owns the claim. A simultaneous second POST cannot reserve the same ref.
Workers must use this operation; direct branch creation outside the claim
contract is not owner-selection or merge authorization.

Before creating the implementation handoff, validate the native plan, commit its change directory, and push to the claimed remote branch. The intake checks the remote commit/tree; a merely reserved branch or an unchanged plan tree is not a checkpoint. If intake fails after the push, keep the branch and resume the committed plan after explicit ownership verification. If a claim fails after a write, retain the branch and stop. Check the issue,
native relationship, ref and PR before explicitly resuming a stopped worker's
claim. Do not automatically delete, overwrite or release a branch because a
status is stale. Started status with no corresponding branch/PR is a visible
recovery error: stop the worker, preserve work, reconcile the branch/PR and
have the owner explicitly select Todo to retry. Closed-unmerged PRs are not
completion; a released claim can be retried after explicit selection. A
reopened previously merged plan can be revised on the same ID only while
its change is active and the owner explicitly selects it; archived work
requires a new planning issue.

## Dependencies between work

Native sub-issues organize larger initiatives, not execution order. An organizational parent has no phase label and is never dispatched; a standalone native maintenance Task is also non-dispatchable, cannot be a parent, and closes through its `task/issue-N` maintenance PR; attach a plan and its implementation child to the same parent. Keep true dependencies as blocked-by references to delivered implementation issues. Do not convert OpenSpec tasks into individual GitHub issues.

Use GitHub **Relationships → Blocked by** or its native REST API.

Example: plan #42 / implementation #44 deliver authentication; plan #50 /
implementation #52 deliver teacher permissions. If #50 can be planned
without the authentication code, block #52 by **both #50 and #44**.
If the planning itself depends on authentication, block #50 by #44 too.
The implementation issue has exactly one source planning dependency; other
delivery dependencies point to the other features' implementation issues.
Do not confuse an approved proposal with delivered code.

```bash
repo=OWNER/REPO
issue=52
prerequisite=44
id=$(gh api "repos/$repo/issues/$prerequisite" --jq .id)
gh api --method POST "repos/$repo/issues/$issue/dependencies/blocked_by" -F issue_id="$id"
gh api --paginate "repos/$repo/issues/$issue/dependencies/blocked_by?per_page=100"
gh api --paginate "repos/$repo/issues/$prerequisite/dependencies/blocking?per_page=100"
```

Use the immutable numeric ID for writes, the repository-qualified number for
reads, and check both directions. Reconcile before retrying an ambiguous
write. GitHub rejects self/cyclic dependency requests; the verifier also
rejects self edges, missing/partial relationship results and contradictory
reciprocal links. A managed issue needs actual matching merged PR evidence
and closed-as-completed state; a delivered implementation needs its source
plan's archive on the default branch. The currently supported automation
scope is same-repo prerequisites. Cross-repo relationships are not silently
accepted: verify access and establish a supported cross-repo rollout before
using them unattended.

## PR linkage and current authorization

Start a phase PR with exactly `Closes #<phase issue>` and no other closing
reference. Do not manually link another issue or add closing keywords to
commit messages/PR titles. The read-only phase check verifies the actual
native closing references via GitHub GraphQL as well as commit messages.
Merge into the default branch. GitHub closes the issue automatically; the
trusted action verifies completed/Done and the corresponding delivered
artifacts. A missing native closure is repaired only for a proven matching
merge with no later reopen decision. Canceled or explicitly reopened issues
are not silently closed.

The technical CI still validates complete planning artifacts and deterministic
native archive replay. Mutable labels, dependencies and PR linkage can change
after that check passes. The trusted `lifecycle` action reads
fresh default-branch metadata and publishes the head-bound check
`verified-phase-handoff` independently of risk classification and review. Mergify requires
this check for both phase prefixes, even for PRs Elias approved.
Maintenance PRs do not depend on this phase-only check. Every canonical PR,
including `task/issue-N`, also needs the content-only `verified-merge-gate`
context from the trusted `risk-floor` run, or `risk:high` with Elias's approval.

The action runs from trusted default-branch code on supported issue events
(including typed/untyped and field_added/field_removed; not assignment),
PR events from `plan/` and `implement/` branches, default-branch updates,
repository label changes, manual dispatch and a 6-hour scheduled backstop
(`37 */6 * * *`). No privileged action runs code from PR heads or newly
created agent branches. The worker claim operation handles branch reservation
immediately. A missed or duplicate event is reconciled from current API
state rather than the payload.

Runs are coalesced: the `lifecycle` job holds one repository-wide job-level
concurrency group, so one run executes and at most one waits; a newer pending
run replaces the older. An issue, PR or push run is scoped. It reads the
start of the last lifecycle run that concluded `success`, minus 5 seconds
(the watermark), and reconciles only what changed since then:

- items whose `updated_at` moved (`issues?since=`);
- issues with native field or type writes since the watermark (repository
  issue events), because those writes do not reliably move `updated_at`;
- the phase branches of PR runs that were replaced while pending
  (cancelled `pull_request_target` lifecycle runs);
- the event's own item;
- one hop of open phase dependency neighbours of those items, and the
  phase gates of all of them.

Its request count does not grow with the number of open items. Schedule,
manual dispatch, label events and the rate-limit retry sweep everything, and
an event run sweeps everything when no successful run is younger than 24
hours or a list exceeds 3 pages. In-scope gates are marked pending before
verification; gates outside scope are untouched because nothing they depend
on changed. A failed gate does not grant authorization.

An item that fails an invariant (or whose issue returns 404 or 410) fails
closed on its own gate and appears as an `::error` annotation and in the job
summary; the run still reconciles the rest of its scope and succeeds, so one
invalid issue cannot stall later scoped runs. Any other API failure (a 403
without rate-limit evidence, 5xx, network, a moved default branch, context or
enumeration failure) fails the in-scope gates and the job. If an issue
status/dependency/API read is inaccessible, the affected work remains
ineligible.

### API budget and rate limits

Reads (GET and GraphQL) use a read-only installation token of the
repository's own GitHub App when `LIFECYCLE_APP_CLIENT_ID` and
`LIFECYCLE_APP_PRIVATE_KEY` are configured (5,000 requests per hour);
otherwise, or when minting fails, they use `GITHUB_TOKEN`. Every write,
including `verified-phase-handoff`, stays on `GITHUB_TOKEN`, so the gate's
`@github-actions` identity is unchanged and the lifecycle's own writes start
no workflow runs. Each run logs its read identity, the `x-ratelimit-*`
values of each token at start and end, and its own request counts, and
writes them to the job summary. A required request-count model test replays
the busiest measured hour (170 runs) and fails at 25% of the read budget.

A 403 or 429 with `x-ratelimit-remaining: 0`, a `retry-after` header or
GitHub's secondary-limit message, a GraphQL `RATE_LIMITED` error, or the
run's own reserve (below max(50, 5%) remaining) stops the pass. Every gate
the run marked pending ends `neutral` at once ("Rate limited, try later",
with the reset time); neutral never satisfies Mergify and an earlier green is
never kept. The same job then sleeps until the reset plus 30 seconds (the job
timeout is 75 minutes) and retries with a full sweep. The run succeeds, and
becomes a watermark, only when that retry completes. A second limit fails the
job visibly. If the neutral write itself fails, the gate stays pending.

Native dependency and parent/sub-issue relationship changes are not direct supported GitHub Actions triggers; use the existing trusted refresh after those edits. Agent Canvas or an authorized maintainer may invoke
the same workflow on the default branch after a dependency edit. **Hold
affected PRs with do-not-merge before changing prerequisites, hierarchy or required metadata**, refresh the
native lifecycle workflow and confirm the current gate before removing the
hold. Events are best-effort, and the 6-hour scheduled backstop can be delayed.
There is no atomic GitHub transaction spanning status, refs, checks and
merges. An API outage before a pending gate is published, a lost event, or
an intervening concurrent edit can leave a previously green check visible
until a refresh. Stop unattended dispatch on reconciliation failures and
investigate rather than treating an old green check as fresh proof. Do not
claim absolute instantaneous enforcement. Native GitHub ruleset activation
and independent identity verification are separate requirements.

## Pilot and evidence

- [ ] Select a planning issue to native Todo, claim it from the real server
  App, confirm In progress, open a linked draft then ready PR, confirm In
  review. Try two simultaneous claims; only one owns the ref.
- [ ] Create its single implementation issue with native blocking
  relationship. Confirm Backlog until the planning PR merges. Confirm
  closed-as-completed/Done for the planning issue and Todo for the
  implementation without manual status changes.
- [ ] Add two additional prerequisite implementation issues; complete only
  one, manually close/cancel the other, reopen a prerequisite and confirm
  dispatch/merge remains blocked. Only actual merged/delivered proof
  satisfies managed prerequisites. Verify reciprocity and pagination.
- [ ] Verify that incorrect native closing references, additional closing
  keywords, missing or conflicting phase labels, unknown status, missing
  active plan, and a failed native archive check do not authorize a merge.
- [ ] Repeat and reorder event deliveries, interrupt after branch creation,
  run manual and scheduled reconciliation, and confirm no duplicate work,
  status drift recovery, and red/pending gates on failed verification.
- [ ] Implement and archive the approved change, run full project CI, verify
  fresh phase gate and appropriate risk classification/review, merge, confirm native
  implementation closure and Done. Repeat with real Low/Normal classification from an installation bot
  and Elias's approval of a `risk:high` (or merge-gate) PR under the active ruleset.

References: [native statuses](https://docs.github.com/en/rest/repos/planning-statuses),
[issue status events](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/issue-status-webhooks-and-workflows),
[native dependencies](https://docs.github.com/en/rest/issues/issue-dependencies),
[linked PRs](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue),
[auto-close setting](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/managing-auto-closing-issues).

The canonical PR branch families are `plan/issue-N`, `implement/issue-N`, and `task/issue-N`. Standalone Tasks are not phase candidates; the live `pr-labels` conformance check verifies the branch's linked native issue and exact first-line closing reference. The existing phase claims, risk history, dependency and archive verification remain authoritative. Do not convert an old phase into a maintenance Task to bypass a gate.
