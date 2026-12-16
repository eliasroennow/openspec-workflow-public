## Context

The actual infrastructure-project #409 issue events show that mergify[bot] added queued, removed it, then added dequeued repeatedly after manual removal. The common policy omitted the options, allowing Mergify's non-null defaults. Archiving does not stop API applications.

## Decision

Use the native nullable merge_queue options documented in https://docs.mergify.com/configuration/file-format/#merge-queue. Set queued_label, dequeued_label and checking_label to unquoted YAML null. The third option already defaults to null; make the invariant explicit. Do not change the canonical six names, risk and hold conditions, required checks, independent review or queue behavior. The workflow-owned policy is installed through the existing guarded upgrade.

Check these options inside the canonical merge_queue block in the existing regression suite; missing, quoted or non-null values must fail. Exercise canonical membership against queued, dequeued and checking names, not an exemption for Mergify.

## Verification and rollout

Require real PR configuration validation and native CI before release. Mergify evaluates the effective configuration from the default branch, so candidate validation alone cannot prove runtime behavior. After independent review and activation on a default branch, observe a reviewed real PR enter and leave the queue, inspect label event history for absence of queue-state writes, and verify normal merge protections. On affected open PRs remove only stale queued/dequeued/checking assignments explicitly after activation; do not remove risk or hold labels, delete historical labels, or repeatedly fight a still-active default. Do not change live consumer settings during preparation.

## Portability decisions

Keep shared verification runner defaults. Exact reasoned non-PR job exceptions are repo-owned, protected and cannot authorize standard jobs. Accept only the known internal skills directory alias, resolve both owned skill paths to the same physical file, verify equal release bytes and reject other symlinks. When upgrading an already-aliased pre-lock installation, invoke the verified target-release upgrader instead of editing the old code or lock. For long nightlies, allow one static group axis with fail-fast disabled and explicit group argument propagation; require the full project-specific group inventory and isolated resources during review. Preserve all existing serial defaults.
