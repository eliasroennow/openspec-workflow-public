# Tasks

## 1. Prepare native GitHub configuration

- [x] 1.1 Confirm the current official GitHub ruleset format, private-repository eligibility, observed status-check sources and Mergify compatibility; document any repository-specific prerequisites.
- [x] 1.2 Add a native, reviewable importable branch-ruleset JSON baseline and link it from the adoption checklist. Validate the format and ensure its settings preserve the existing conditional risk policy and Mergify queue.

## 2. Document independent identity and rollout

- [x] 2.1 Document how to reuse the existing server GitHub App installation tokens for agent PR authorship, least privilege and verification of distinct authorship; keep all credentials out of the repo.
- [x] 2.2 Document administrator-only import, check-source selection, safe activation ordering, recovery, and a live positive/negative pilot checklist including stale reviews. Explicitly separate pending operational verification from code verification.

## 3. Verify and deliver

- [x] 3.1 Review the proposed configuration against the official documentation and repository policy, and validate its import in an authorized test environment if available. Record what was actually verified and any external prerequisites or unavailable test environment; do not claim live enforcement without evidence.
- [x] 3.2 Run repository checks, verify the approved plan, complete the tasks, use native OpenSpec archive, and open the finishing implementation PR. Leave production activation and live pilot acceptance to the authorized administrator after merge.
