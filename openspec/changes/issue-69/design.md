## Context

The existing standard already validates CI configuration, ownership locks and native phase handoffs, but project CI is too expensive for metadata-only changes. Move reusable conformance logic out of its tests into executable shared code. The required pr-labels context stays stable.

## Goals / Non-Goals

- Enforce workflow names and the three exact issue branch patterns without changing the existing plan and implement reservation protocol.
- Enforce exact repository-owned operational exceptions with explicit reasons. Standard gates and ownership are not exceptable.
- Read immutable candidate Git objects as data using trusted base code, not execute candidate modules or shell commands.
- Observe fleet drift centrally without granting consumer write access or inferring drift from failed reads.
- Do not automatically publish a release or mutate live settings during unreviewed local upgrades.

## Decisions

The vocabulary defines standard workflow and job names, hooks, managed AGENTS headings and reserved aliases. Project-specific operational workflow/job and top-level script names need an exact declaration; ordinary source code, nested helpers and local AGENTS headings are outside the standard. Reject unsupported workflow syntax rather than guessing.

Use the current PR identity, current native issue/closing reference and immutable base/head tree. Reuse existing intake validation for standalone tasks and the existing phase handoff for phase authorization. Same-version lock transitions cannot change hashes. For a reviewed release upgrade, the consumer verifies internal lock consistency; the upstream fleet audit and privileged upgrade operation compare the lock to the actual published tag. The initial conformance activation itself is reviewed and tested in CI, not falsely reported as a live pre-merge gate.

Fleet enrollment is explicit and versioned. The reader has scoped read access; the upstream issue writer is separate. Compare live effective main rules, canonical active labels, installed version/lock and owned file hashes with the expected release. Use exact incident markers and a single serialized reporter, preserve incidents on unknown reads, and close only on verified recovery. No consumer repair.

Ruleset reconciliation is a separate explicit administrator-only invocation of the upgrade command after the reviewed upgrade and successful check evidence on main. Verify the repository, exact active repository ruleset, check sources, published release and preservation of existing rules and bypass actors. Add missing contexts only; refuse conflicts, incomplete state or unsafe permission boundaries. Verify readback. Do not retry an uncertain mutation.

## Risks / Trade-offs

GitHub events and multi-API reads are not atomic; current-state checks reduce but cannot eliminate races. Protected review remains necessary for workflow changes. A private upstream cannot be read with every consumer token; fleet audit and the reviewed release installer verify actual published identity. No credentials in Git, command arguments or logs. Live permissions, runner and queue pilots must be recorded before unattended rollout.
