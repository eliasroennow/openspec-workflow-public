import assert from 'node:assert/strict';
import { requireAllowedLabels } from './label-policy.mjs';
import { readFileSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isNewIssue, priorities, verifyPhaseMetadata, nativeParent, verifyPhasePair } from './issue-metadata.mjs';
import { branchName, phaseOf, issuePhase, issuePath, completed, isPhase, readIssue,
  phasePRs, matchesPhasePR, reopenedAfter, proveMerged, prerequisites,
  relationships, sourcePlan, verifyHandoff, createGitHubContext, githubClient, gitObjects, RateLimitError } from './issue-handoff.mjs';

export const gateName = 'verified-phase-handoff';
const names = { Backlog: 'backlog', Todo: 'planned', 'In progress': 'started', 'In review': 'started', Done: 'completed' };
const prefix = ctx => '/repos/' + ctx.repo;

export async function nativeStatuses(ctx) {
  const values = await ctx.api(prefix(ctx) + '/planning-statuses');
  assert(Array.isArray(values), 'Native GitHub issue statuses are unavailable.');
  const result = {};
  for (const [name, category] of Object.entries(names)) {
    const matches = values.filter(status => status.name === name && status.category === category &&
      Number.isSafeInteger(status.id));
    assert.equal(matches.length, 1, 'Required native status is missing or ambiguous: ' + name);
    result[name] = matches[0];
  }
  assert.equal(new Set(Object.values(result).map(x => x.id)).size, Object.keys(result).length,
    'Native status IDs are ambiguous.');
  return result;
}

// Always read live. A moved base invalidates the whole pass, not one item.
export async function assertCurrentBase(ctx) {
  const ref = await (ctx.fresh ?? ctx).api(prefix(ctx) + '/git/ref/heads/' + ctx.defaultBranch);
  if (ref.object.sha !== ctx.baseSha) {
    throw Object.assign(new assert.AssertionError({ message: 'Default branch changed; refresh verification.' }), { passLevel: true });
  }
}

export async function phaseRef(ctx, phase, number) {
  const name = branchName(phase, number);
  try {
    const ref = await ctx.api(prefix(ctx) + '/git/ref/heads/' + name);
    assert.equal(ref.ref, 'refs/heads/' + name, 'Unexpected phase branch.');
    assert(/^[a-f0-9]{40}$/.test(ref.object?.sha), 'Invalid phase branch SHA.');
    return ref.object.sha;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

// Never use a closed status to advance work or reopen an issue. GitHub does not
// expose an atomic issue/ref transaction: re-read immediately before a write,
// verify afterwards, and report conflicts rather than overwrite newer decisions.
async function setOpenStatus(ctx, issue, target, statuses) {
  assert(['Backlog', 'Todo', 'In progress', 'In review'].includes(target), 'Open status required.');
  const live = ctx.fresh ?? ctx;
  const current = await readIssue(live, issue.number, issuePhase(issue));
  assert.equal(current.id, issue.id);
  assert.equal(current.state, 'open', 'Issue is no longer open.');
  assert.equal(current.updated_at, issue.updated_at, 'Issue changed during reconciliation; retry.');
  if (current.status?.id === statuses[target].id) return current;
  await assertCurrentBase(ctx);
  // REST requires the canonical name; status IDs are resolved and verified.
  await ctx.api(issuePath(ctx.repo, issue.number), { method: 'PATCH', body: { state: 'open', status: target } });
  const result = await readIssue(live, issue.number, issuePhase(issue));
  assert.equal(result.id, issue.id);
  assert.equal(result.state, 'open');
  assert.equal(result.status?.id, statuses[target].id, 'Native status write was not applied.');
  console.error('Issue #' + issue.number + ' -> ' + target);
  return result;
}

export async function deliveredArtifact(ctx, issue, phase) {
  if (phase === 'plan') {
    assert(['active', 'archived'].includes(await ctx.artifactState(issue.number)), 'Merged plan artifacts are absent.');
  } else {
    const parent = sourcePlan(await relationships(ctx, issue, 'blocked_by'));
    assert(completed(parent), 'Source planning issue is not completed.');
    await proveMerged(ctx, parent, 'plan');
    assert.equal(await ctx.artifactState(parent.number), 'archived', 'Merged implementation archive is absent.');
  }
}

// Prefer native closing-keyword automation. Only repair an open issue after
// an actual matching merge, verified artifacts and no later reopening decision.
async function repairClosure(ctx, issue, phase, merged, statuses) {
  assert(!await reopenedAfter(ctx, issue, merged), 'Owner reopened the issue; do not close it automatically.');
  await deliveredArtifact(ctx, issue, phase);
  const live = ctx.fresh ?? ctx;
  const current = await readIssue(live, issue.number, phase);
  assert.equal(current.id, issue.id);
  assert.equal(current.state, 'open');
  assert.equal(current.updated_at, issue.updated_at, 'Issue changed during closure verification.');
  const latest = await phasePRs(live, phase, issue.number);
  assert(!latest.open && latest.merged?.number === merged.number, 'Phase PR history changed.');
  assert(!await reopenedAfter(live, current, merged), 'Issue was reopened.');
  await assertCurrentBase(ctx);
  await ctx.api(issuePath(ctx.repo, issue.number), { method: 'PATCH',
    body: { state: 'closed', state_reason: 'completed' } });
  const closed = await readIssue(live, issue.number, phase);
  assert(completed(closed) && closed.status?.id === statuses.Done.id, 'Native closure was not verified.');
  console.log('Verified merged PR #' + merged.number + '; repaired missing issue closure #' + issue.number);
  return closed;
}

export async function verifyClosed(ctx, issue, phase, statuses) {
  assert(completed(issue), 'Managed issue is closed without completion: #' + issue.number);
  await proveMerged(ctx, issue, phase);
  await deliveredArtifact(ctx, issue, phase);
  assert.equal(issue.status?.id, statuses.Done.id, 'Completed issue has no verified native Done status.');
  return issue;
}

export async function reconcileIssue(ctx, number, statuses) {
  const issue = await readIssue(ctx, number);
  const phase = issuePhase(issue);
  if (!phase) return { issue, phase: null };
  if (issue.state === 'closed') {
    if (!completed(issue)) return { issue, phase, canceled: true };
    return { issue: await verifyClosed(ctx, issue, phase, statuses), phase, done: true };
  }
  assert.equal(issue.state, 'open');
  const history = await phasePRs(ctx, phase, number);
  const ref = await phaseRef(ctx, phase, number);
  if (history.open) {
    requireAllowedLabels(history.open);
    assert(matchesPhasePR(history.open, ctx, phase, number), 'Open PR has incorrect phase linkage.');
    assert.equal(ref, history.open.head.sha, 'Open PR and claimed branch disagree.');
    const status = history.open.draft ? 'In progress' : 'In review';
    return { issue: await setOpenStatus(ctx, issue, status, statuses), phase, claimed: true };
  }
  if (history.merged && !await reopenedAfter(ctx, issue, history.merged)) {
    return { issue: await repairClosure(ctx, issue, phase, history.merged, statuses), phase, done: true };
  }
  if (history.merged) {
    // An explicitly reopened plan may be revised only while its change is active.
    assert(phase === 'plan' && await ctx.artifactState(number) === 'active',
      'Previously delivered issue must not be dispatched again.');
  }
  if (ref) return { issue: await setOpenStatus(ctx, issue, 'In progress', statuses), phase, claimed: true };
  // No claim exists. A stale started status is not permission to release an
  // interrupted worker; an owner must reconcile and select Todo explicitly.
  assert(!issue.status || !['started', 'completed', 'not_planned', 'duplicate'].includes(issue.status.category),
    'Started or closed status without a phase claim; explicit recovery required.');
  if (phase === 'plan') {
    if (!issue.status) return { issue: await setOpenStatus(ctx, issue, 'Backlog', statuses), phase };
    assert([statuses.Backlog.id, statuses.Todo.id].includes(issue.status.id), 'Unknown open native status.');
    return { issue, phase, selected: issue.status.id === statuses.Todo.id };
  }
  let ready = false;
  let reason;
  try {
    await prerequisites(ctx, issue, phase);
    if (isNewIssue(ctx, issue)) await dispatchMetadata(ctx, issue, phase);
    ready = true;
  } catch (error) {
    reason = error.message;
  }
  // An expected blocked handoff is normal; all unknown reads remain ineligible
  // and visible. Re-read state before changing the board.
  const next = await setOpenStatus(ctx, issue, ready ? 'Todo' : 'Backlog', statuses);
  if (!ready) console.log('Implementation #' + number + ' ineligible: ' + reason);
  return { issue: next, phase, ready, reason };
}

// Use the same metadata/readback contract for manual and priority-based claims.
// Pins are native GitHub state, not labels. Require a complete connection and
// verify repository and issue identity; never fall back to an empty pin set.
export async function pinnedIssueNumbers(ctx) {
  assert(typeof ctx.graphql === 'function', 'Native pin lookup is unavailable.');
  const [owner, name] = ctx.repo.split('/');
  const query = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){nameWithOwner pinnedIssues(first:100){totalCount pageInfo{hasNextPage} nodes{issue{number id repository{nameWithOwner}}}}}}';
  const data = await ctx.graphql(query, { owner, name });
  const repository = data?.repository;
  assert(repository?.nameWithOwner?.toLowerCase() === ctx.repo.toLowerCase(), 'Cannot verify pinned issue repository.');
  const pins = repository.pinnedIssues;
  assert(Array.isArray(pins?.nodes) && pins.pageInfo?.hasNextPage === false &&
    Number.isSafeInteger(pins.totalCount) && pins.totalCount === pins.nodes.length, 'Incomplete native pinned issue list.');
  const numbers = new Set(), ids = new Set();
  for (const node of pins.nodes) {
    const issue = node?.issue;
    assert(Number.isSafeInteger(issue?.number) && issue.number > 0 &&
      typeof issue.id === 'string' && issue.id &&
      issue.repository?.nameWithOwner?.toLowerCase() === ctx.repo.toLowerCase() &&
      !numbers.has(issue.number) && !ids.has(issue.id), 'Invalid or duplicate pinned issue identity.');
    numbers.add(issue.number); ids.add(issue.id);
  }
  return numbers;
}

async function assertNotPinned(ctx, number) {
  assert(!(await pinnedIssueNumbers(ctx)).has(number),
    'Pinned issue #' + number + ' is reserved for reference; unpin before claiming.');
}

export async function dispatchMetadata(ctx, issue, phase) {
  const metadata = await verifyPhaseMetadata(ctx, issue);
  if (isNewIssue(ctx, issue)) {
    const parent = await nativeParent(ctx, issue);
    if (phase === 'implement') {
      const plan = sourcePlan(await relationships(ctx, issue, 'blocked_by'));
      await verifyPhasePair(ctx, plan, issue);
    }
    return { ...metadata, parent: parent?.id ?? null };
  }
  return metadata;
}

export async function phasePRsForIntake(ctx, phase, number) {
  const history = await phasePRs(ctx, phase, number);
  return !!(history.open || history.merged || history.closed.length);
}

// An explicit owner instruction/selection moves planning to Todo. Dispatchers
// use this operation; it never creates a second branch or takes an existing one.
export async function claim(ctx, phase, number, statuses, { expectedMetadata } = {}) {
  assert(isPhase(phase), 'Expected plan or implement.');
  await assertNotPinned(ctx, number);
  const issue = await readIssue(ctx, number, phase);
  assert.equal(issue.state, 'open');
  assert.equal(issue.status?.id, statuses.Todo.id, 'Only native Todo work is eligible for a new claim.');
  const metadata = await dispatchMetadata(ctx, issue, phase);
  if (expectedMetadata) assert.deepEqual(metadata, expectedMetadata, 'Issue metadata changed during priority selection.');
  await prerequisites(ctx, issue, phase);
  const history = await phasePRs(ctx, phase, number);
  assert(!history.open && !await phaseRef(ctx, phase, number), 'Work already claimed; reconcile or resume explicitly.');
  if (history.merged) {
    assert(phase === 'plan' && await reopenedAfter(ctx, issue, history.merged) &&
      await ctx.artifactState(number) === 'active', 'Phase already merged; do not create duplicate work.');
  }
  await assertCurrentBase(ctx);
  const fresh = await readIssue(ctx, number, phase);
  assert.equal(fresh.updated_at, issue.updated_at, 'Issue changed before reservation.');
  assert.equal(fresh.status?.id, statuses.Todo.id);
  assert.deepEqual(await dispatchMetadata(ctx, fresh, phase), metadata, 'Issue metadata changed before reservation.');
  await prerequisites(ctx, fresh, phase);
  await assertNotPinned(ctx, number);
  // POST creates exactly once. A 422 or ambiguous network failure is not success.
  const ref = await ctx.api(prefix(ctx) + '/git/refs', { method: 'POST',
    body: { ref: 'refs/heads/' + branchName(phase, number), sha: ctx.baseSha } });
  assert.equal(ref.ref, 'refs/heads/' + branchName(phase, number));
  assert.equal(ref.object.sha, ctx.baseSha);
  assert.equal(await phaseRef(ctx, phase, number), ctx.baseSha, 'Reservation not verified.');
  const current = await readIssue(ctx, number, phase);
  assert.equal(current.state, 'open');
  // A concurrent reconciliation may already have applied In progress.
  assert([statuses.Todo.id, statuses['In progress'].id].includes(current.status?.id),
    'Issue changed after reservation; retain the branch for recovery.');
  assert.deepEqual(await dispatchMetadata(ctx, current, phase), metadata, 'Issue metadata changed after reservation; retain the branch.');
  await prerequisites(ctx, current, phase);
  assert(!(await phasePRs(ctx, phase, number)).open, 'PR appeared during claim.');
  await assertNotPinned(ctx, number);
  await setOpenStatus(ctx, current, 'In progress', statuses);
  await assertNotPinned(ctx, number);
  return { branch: branchName(phase, number), sha: ctx.baseSha };
}

// Ordered selection is pure over verified native candidates; API order is irrelevant.
export function compareCandidates(a, b) {
  return priorities.indexOf(a.metadata.priority) - priorities.indexOf(b.metadata.priority) ||
    Date.parse(a.issue.created_at) - Date.parse(b.issue.created_at) || a.issue.number - b.issue.number;
}

export async function claimNext(ctx, phase, statuses) {
  assert(isPhase(phase), 'Expected plan or implement.');
  const pins = await pinnedIssueNumbers(ctx);
  const list = await ctx.list(prefix(ctx) + '/issues?state=open&labels=' + phase);
  assert(Array.isArray(list) && new Set(list.map(i => i.id)).size === list.length,
    'Native candidate enumeration is incomplete or duplicated.');
  const candidates = [];
  for (const summary of list) {
    if (summary.pull_request || pins.has(summary.number)) continue;
    try {
      const issue = await readIssue(ctx, summary.number, phase);
      assert.equal(issue.id, summary.id, 'Candidate identity changed.');
      if (issue.state !== 'open' || issue.status?.id !== statuses.Todo.id) continue;
      assert(Number.isFinite(Date.parse(issue.created_at)), 'Invalid native issue creation timestamp.');
      const metadata = await dispatchMetadata(ctx, issue, phase);
      await prerequisites(ctx, issue, phase);
      const history = await phasePRs(ctx, phase, issue.number);
      if (history.open || await phaseRef(ctx, phase, issue.number)) continue;
      if (history.merged && !(phase === 'plan' && await reopenedAfter(ctx, issue, history.merged) &&
          await ctx.artifactState(issue.number) === 'active')) continue;
      candidates.push({ issue, metadata });
    } catch (error) {
      // Invalid or known-blocked issue is not eligible. Network/permission
      // errors are not evidence of lower priority or no work: stop the scan.
      if (error.code !== 'ERR_ASSERTION') throw error;
      console.error('Skipping ineligible #' + summary.number + ': ' + error.message);
    }
  }
  candidates.sort(compareCandidates);
  const next = candidates[0];
  if (!next) return null;
  // Do not try another candidate after claim() starts; a write might have
  // succeeded despite a lost response. Existing claim recovery is authoritative.
  const result = await claim(ctx, phase, next.issue.number, statuses, { expectedMetadata: next.metadata });
  return { number: next.issue.number, phase, ...result };
}

export async function verifyCurrentPR(ctx, pr, statuses) {
  const { phase, number } = phaseOf(pr.head.ref);
  assert(isPhase(phase), 'Not a phase PR.');
  assert(matchesPhasePR(pr, ctx, phase, number), 'Invalid current phase PR.');
  assert.equal(pr.state, 'open');
  assert(!pr.draft, 'Draft PR not ready for merge.');
  const history = await phasePRs(ctx, phase, number);
  assert.equal(history.open?.number, pr.number, 'PR is not the unique open phase PR.');
  assert.equal(history.open?.head.sha, pr.head.sha, 'PR head changed.');
  const associated = await ctx.list(prefix(ctx) + '/commits/' + pr.head.sha + '/pulls');
  const open = associated.filter(p => p.state === 'open' && p.head?.sha === pr.head.sha);
  assert(open.length === 1 && open[0].number === pr.number, 'Head SHA is shared by multiple or unverified PRs.');
  assert.equal(await phaseRef(ctx, phase, number), pr.head.sha, 'Phase branch head changed.');
  const planningNumber = await verifyHandoff({ ...ctx, phase, number, pr });
  // With a run-local memo the verification may have used remembered reads;
  // the live issue must still be the one that was verified.
  const live = ctx.fresh ?? ctx;
  const seen = ctx.fresh ? await readIssue(ctx, number, phase) : null;
  const issue = await readIssue(live, number, phase);
  assert(!seen || seen.updated_at === issue.updated_at, 'Issue changed during gate verification.');
  assert.equal(issue.status?.id, statuses['In review'].id, 'Native review status has not been verified.');
  const fresh = await live.api(prefix(ctx) + '/pulls/' + pr.number);
  requireAllowedLabels(fresh);
  assert(fresh.state === 'open' && !fresh.draft && fresh.head.sha === pr.head.sha &&
    matchesPhasePR(fresh, ctx, phase, number), 'PR changed during gate verification.');
  await assertCurrentBase(ctx);
  return planningNumber;
}


// A run-local read memo for reconcile only (design D3). Identical GETs are
// answered from memory until the next write, and every write clears it. Reads
// that guard or verify a write use ctx.fresh, which never touches the memo.
export function readMemo({ api, list }) {
  const cache = new Map();
  const remember = (key, load) => {
    if (!cache.has(key)) {
      // A 404 is a stable answer (for example no parent or no branch); other errors are not remembered.
      const pending = load().catch(error => {
        if (error.status !== 404 && cache.get(key) === pending) cache.delete(key);
        throw error;
      });
      cache.set(key, pending);
    }
    return cache.get(key).then(value => structuredClone(value));
  };
  return {
    api: async (path, options = {}) => {
      if ((options.method ?? 'GET') === 'GET') return remember('api ' + path, () => api(path, options));
      cache.clear();
      try { return await api(path, options); } finally { cache.clear(); }
    },
    list: path => remember('list ' + path, () => list(path)),
  };
}

export const watermarkMarginMs = 5_000;
const maxWatermarkAgeMs = 24 * 3600_000;
const maxScopePages = 3;
const runsPath = repo => '/repos/' + repo + '/actions/workflows/lifecycle.yml/runs';

// W = start of the latest lifecycle run that concluded success, minus a margin.
// Only a pass that completed its whole scope concludes success (design D2).
export async function watermark({ repo, api, now = Date.now() }) {
  const result = await api(runsPath(repo) + '?status=success&per_page=20', { workflowToken: true });
  assert(Array.isArray(result?.workflow_runs), 'Cannot read lifecycle run history.');
  const starts = result.workflow_runs.filter(run => run.conclusion === 'success')
    .map(run => Date.parse(run.run_started_at)).filter(Number.isFinite);
  if (!starts.length) return null;
  const value = Math.max(...starts) - watermarkMarginMs;
  return now - value > maxWatermarkAgeMs ? null : value;
}

// Up to three pages; null means the bound was exceeded (the caller sweeps fully).
async function boundedPages(api, path, { options, reached = () => false } = {}) {
  const items = [];
  for (let page = 1; page <= maxScopePages; page++) {
    const result = await api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page, options);
    const batch = Array.isArray(result) ? result : result?.workflow_runs;
    assert(Array.isArray(batch), 'Unexpected GitHub list response.');
    items.push(...batch);
    if (batch.length < 100 || reached(batch)) return items;
  }
  return null;
}

const phaseNumber = branch => {
  try { return phaseOf(branch ?? '').number ?? null; } catch { return null; }
};
const hasPhaseLabel = issue => (issue.labels ?? []).some(label => /^(plan|implement)$/.test(label.name));

// Changed items since W, their one-hop dependency neighbours and the phase PR
// numbers to refresh (design D2). Returns null when a bound requires a full sweep.
export async function eventScope({ repo, api, list, prs, event = {}, now = Date.now() }) {
  const p = '/repos/' + repo;
  const since = await watermark({ repo, api, now });
  if (since === null) return null;
  const iso = new Date(since).toISOString();
  const updated = await boundedPages(api, p + '/issues?state=all&since=' + encodeURIComponent(iso) + '&sort=updated&direction=asc');
  // Native field and type writes do not reliably move updated_at.
  const events = await boundedPages(api, p + '/issues/events', {
    reached: batch => batch.some(item => Date.parse(item.created_at) < since) });
  // A replaced pending PR run is exactly a PR event whose run never executed.
  const cancelled = await boundedPages(api, runsPath(repo) + '?event=pull_request_target&status=cancelled&created=' +
    encodeURIComponent('>=' + iso), { options: { workflowToken: true } });
  if (!updated || !events || !cancelled) return null;
  const known = new Map();
  const issues = new Set(), changedPRs = new Set();
  for (const item of updated) {
    if (item.pull_request) {
      changedPRs.add(item.number);
      // A closed phase PR (for example closed without merge) still changes its issue.
      if (item.state === 'closed') {
        const number = phaseNumber((await api(p + '/pulls/' + item.number)).head?.ref);
        if (number) issues.add(number);
      }
    } else { known.set(item.number, item); issues.add(item.number); }
  }
  for (const item of events) {
    if (Date.parse(item.created_at) >= since && /^issue_(field|type)_/.test(item.event ?? '') &&
        item.issue && !item.issue.pull_request) issues.add(item.issue.number);
  }
  for (const run of cancelled.filter(run => run.conclusion === 'cancelled')) {
    const number = phaseNumber(run.head_branch);
    if (number) issues.add(number);
  }
  if (event.issue) issues.add(event.issue);
  if (event.pr) changedPRs.add(event.pr);
  for (const pr of prs) if (changedPRs.has(pr.number) && phaseNumber(pr.head?.ref)) issues.add(phaseNumber(pr.head.ref));
  const neighbours = new Set();
  for (const number of [...issues]) {
    let issue = known.get(number);
    if (!issue) {
      try { issue = await api(p + '/issues/' + number); }
      catch (error) { if ([404, 410].includes(error.status)) continue; throw error; }
    }
    if (issue.pull_request) continue;
    const summary = issue.issue_dependencies_summary ?? {};
    const directions = [];
    if (summary.total_blocking > 0) directions.push('blocking');
    if (hasPhaseLabel(issue) && summary.total_blocked_by > 0) directions.push('blocked_by');
    for (const direction of directions) {
      for (const related of await list(p + '/issues/' + number + '/dependencies/' + direction)) {
        if (related.state === 'open' && hasPhaseLabel(related) && !related.pull_request) neighbours.add(related.number);
      }
    }
    if (!hasPhaseLabel(issue) && number !== event.issue) issues.delete(number);
  }
  for (const number of neighbours) issues.add(number);
  return { since: iso, issues, prs: changedPRs };
}

// An invariant failure (or a vanished item) fails closed on its own gate only.
const itemFailure = error => !(error instanceof RateLimitError) && !error.passLevel &&
  (error.code === 'ERR_ASSERTION' || [404, 410].includes(error.status));

// Check runs are attached to the PR head rather than the workflow's base SHA.
// In-scope phase PRs are marked pending before reconciliation so known-invalid
// state cannot retain a previous green check once refresh begins. A rate limit
// finishes every pending gate neutral; it never leaves or keeps a success.
export async function reconcileAll({ repo, defaultBranch, api, list, closingRefs, targetIssue = null,
  mode = 'full', event = {}, reserve = () => null, localObjects = null, memo = true, now = Date.now(), log = () => {} }) {
  const p = '/repos/' + repo;
  const reader = memo ? readMemo({ api, list }) : { api, list };
  const gates = [];
  const itemErrors = new Map();
  let scope = null, ctx, statuses, rateLimited = null, incomplete = null, numbers = new Set();
  async function finish(gate, conclusion, summary, title) {
    await reader.api(p + '/check-runs/' + gate.id, { method: 'PATCH',
      body: { status: 'completed', conclusion, output: {
        title: title ?? (conclusion === 'success' ? 'Current native handoff verified' : 'Current native handoff not authorized'),
        summary: String(summary).slice(0, 4000),
      } } });
    gate.done = true;
  }
  const guard = () => {
    const low = reserve();
    if (low) throw new RateLimitError('Rate-limit reserve reached for ' + low.identity + ' ' + low.resource + ': ' +
      low.remaining + ' of ' + low.limit + ' remaining', { kind: 'reserve', resetAt: low.resetAt });
  };
  try {
    const prs = (await reader.list(p + '/pulls?state=open&base=' + encodeURIComponent(defaultBranch)))
      .filter(pr => /^(plan|implement)\//.test(pr.head?.ref ?? ''));
    if (mode === 'event') {
      scope = await eventScope({ repo, api: reader.api, list: reader.list, prs, event, now });
      log(scope ? 'Scoped event run since ' + scope.since + ': issues ' + ([...scope.issues].sort((a, b) => a - b).join(',') || 'none') +
        '; PRs ' + ([...scope.prs].sort((a, b) => a - b).join(',') || 'none') : 'Event run falls back to a full sweep.');
    }
    const inScope = pr => !scope || scope.prs.has(pr.number) || scope.issues.has(phaseNumber(pr.head?.ref));
    const grouped = new Map();
    for (const pr of prs.filter(inScope)) {
      if (!/^[a-f0-9]{40}$/.test(pr.head?.sha ?? '')) { itemErrors.set('PR #' + pr.number, 'Invalid head on PR #' + pr.number); continue; }
      const group = grouped.get(pr.head.sha) ?? [];
      group.push(pr);
      grouped.set(pr.head.sha, group);
    }
    for (const [sha, group] of grouped) {
      const run = await reader.api(p + '/check-runs', { method: 'POST',
        body: { name: gateName, head_sha: sha, status: 'in_progress',
          external_id: 'phase-handoff:' + group.map(pr => pr.number).sort().join(',') } });
      assert(Number.isSafeInteger(run.id), 'No native check-run ID.');
      gates.push({ id: run.id, group, done: false });
    }
    try {
      ctx = await createGitHubContext({ repo, defaultBranch, api: reader.api, list: reader.list, closingRefs, localObjects });
      ctx.fresh = { ...ctx, api, list };
      statuses = await nativeStatuses(ctx);
    } catch (error) { throw Object.assign(error, { passLevel: true }); }
    if (scope) numbers = new Set(scope.issues);
    else {
      for (const label of ['plan', 'implement']) {
        for (const issue of await reader.list(p + '/issues?state=open&labels=' + label)) if (!issue.pull_request) numbers.add(issue.number);
      }
      if (targetIssue !== null) numbers.add(targetIssue);
    }
    for (const gate of gates) for (const pr of gate.group) { const n = phaseNumber(pr.head.ref); if (n) numbers.add(n); }
    // Plans first: a missing native closure can be repaired before the child.
    for (const number of [...numbers].sort((a, b) => a - b)) {
      guard();
      try { await reconcileIssue(ctx, number, statuses); }
      catch (error) { if (!itemFailure(error)) throw error; itemErrors.set(number, error.message); }
    }
    for (const gate of gates) {
      guard();
      try {
        assert.equal(gate.group.length, 1, 'Shared phase head SHA.');
        const [pr] = gate.group;
        const { number } = phaseOf(pr.head.ref);
        assert(!itemErrors.has(number), 'Phase issue reconciliation failed: ' + itemErrors.get(number));
        const planningNumber = await verifyCurrentPR(ctx, pr, statuses);
        await finish(gate, 'success', 'Verified phase PR #' + pr.number + ', source plan #' + planningNumber + '.');
      } catch (error) {
        if (!itemFailure(error)) throw error;
        await finish(gate, 'failure', error.message);
        log('Phase gate blocked: ' + error.message);
      }
    }
  } catch (error) {
    if (error instanceof RateLimitError) rateLimited = error;
    else incomplete = error;
  }
  const writeErrors = [];
  for (const gate of gates.filter(g => !g.done)) {
    try {
      if (rateLimited) {
        await finish(gate, 'neutral', 'GitHub rate limit (' + rateLimited.kind + '). Try later: the lifecycle retries after ' +
          new Date(rateLimited.resetAt).toISOString() + '. Not authorized until a later pass verifies this PR.', 'Rate limited, try later');
      } else await finish(gate, 'failure', incomplete.message);
    } catch (writeError) { writeErrors.push('Cannot finish phase gate ' + gate.id + ': ' + writeError.message); }
  }
  const result = { checked: gates.length, issues: numbers.size, scope: scope ? 'event' : 'full', since: scope?.since ?? null,
    itemErrors: [...itemErrors].map(([item, message]) => (typeof item === 'number' ? 'Issue #' + item : item) + ': ' + message),
    rateLimited: rateLimited && { kind: rateLimited.kind, resetAt: new Date(rateLimited.resetAt).toISOString(), message: rateLimited.message },
    writeErrors };
  if (incomplete) {
    throw Object.assign(Error([incomplete.message, ...result.itemErrors, ...writeErrors].join('\n')), { result });
  }
  return result;
}

const retryMarginMs = 30_000;
const maxSleepMs = 72 * 60_000; // inside the job's 75-minute timeout
const realSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// After a rate limit the pass has already finished its pending gates neutral.
// Sleep in-process until the reset plus a margin and retry with a full sweep
// in the same job (design D5). A second limit fails the job visibly.
export async function reconcileWithRetry(options, { sleep = realSleep, clock = () => Date.now(), log = () => {} } = {}) {
  const first = await reconcileAll({ ...options, now: clock(), log });
  if (!first.rateLimited) return { first, retry: null };
  const wait = Math.min(Math.max(Date.parse(first.rateLimited.resetAt) - clock(), 0) + retryMarginMs, maxSleepMs);
  log('Rate limited (' + first.rateLimited.kind + '): gates are neutral; sleeping ' + Math.round(wait / 1000) +
    ' s, then retrying with a full sweep. ' + first.rateLimited.message);
  await sleep(wait);
  const retry = await reconcileAll({ ...options, mode: 'full', now: clock(), log });
  if (retry.rateLimited) {
    throw Object.assign(Error('Rate limited again during the retry pass (' + retry.rateLimited.kind +
      '); the request budget model needs review.'), { result: retry, first });
  }
  return { first, retry };
}

function summaryLines(client, label) {
  const lines = [];
  for (const [identity, { requests, rate }] of Object.entries(client.stats)) {
    lines.push(label + ' requests ' + identity + ': read=' + requests.read + ' write=' + requests.write + ' graphql=' + requests.graphql);
    for (const [resource, value] of Object.entries(rate)) {
      lines.push(label + ' last headers ' + identity + ' ' + resource + ': limit=' + value.limit + ' used=' + value.used +
        ' remaining=' + value.remaining + ' reset=' + new Date(Number(value.reset) * 1000).toISOString());
    }
  }
  return lines;
}

async function logRateLimits(client, when) {
  const lines = [];
  for (const [identity, resources] of Object.entries(await client.rateLimits())) {
    if (resources.error) { lines.push('rate ' + when + ' ' + identity + ': unavailable (' + resources.error + ')'); continue; }
    for (const resource of ['core', 'graphql']) {
      const r = resources[resource];
      if (r) lines.push('rate ' + when + ' ' + identity + ' ' + resource + ': limit=' + r.limit + ' used=' + r.used +
        ' remaining=' + r.remaining + ' reset=' + new Date(r.reset * 1000).toISOString());
    }
  }
  return lines;
}

export function readIdentityReason(client, env = process.env) {
  if (client.readIdentity === 'app') return 'app';
  return 'github-token (' + (env.LIFECYCLE_APP_CONFIGURED === 'true' ? 'mint failed' : 'not configured') + ')';
}

async function reconcileMain(repo, defaultBranch, client) {
  const env = process.env;
  const mode = ['issues', 'pull_request_target', 'push'].includes(env.GITHUB_EVENT_NAME) ? 'event' : 'full';
  const event = {};
  if (env.GITHUB_EVENT_PATH) {
    const payload = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    if (payload.issue && !payload.issue.pull_request) event.issue = payload.issue.number;
    if (payload.pull_request) {
      event.pr = payload.pull_request.number;
      // Malformed PR branches are blocked during reconciliation.
      event.issue = phaseNumber(payload.pull_request.head?.ref) ?? undefined;
    }
  }
  const lines = ['read identity: ' + readIdentityReason(client, env), 'mode: ' + mode,
    ...await logRateLimits(client, 'start')];
  lines.forEach(line => console.log(line));
  let passes = null, failure = null;
  try {
    passes = await reconcileWithRetry({ repo, defaultBranch, api: client.api, list: client.list, closingRefs: client.closingRefs,
      targetIssue: event.issue ?? null, mode, event, reserve: client.reserve, localObjects: gitObjects(process.cwd()) },
    { log: line => console.log(line) });
  } catch (error) { failure = error; passes = { first: error.first ?? error.result ?? null, retry: error.first ? error.result : null }; }
  const end = [...summaryLines(client, 'run'), ...await logRateLimits(client, 'end')];
  end.forEach(line => console.log(line));
  const summary = ['## lifecycle', '', ...[...lines, ...end].map(line => '- ' + line)];
  for (const [label, result] of [['pass', passes?.first], ['retry', passes?.retry]]) {
    if (!result) continue;
    for (const message of result.itemErrors) console.log('::error title=lifecycle item::' + message.replace(/\r?\n/g, ' '));
    console.log(label + ': ' + JSON.stringify({ ...result, itemErrors: result.itemErrors.length }));
    summary.push('- ' + label + ' scope: ' + result.scope + (result.since ? ' since ' + result.since : '') +
      '; issues ' + result.issues + '; gates ' + result.checked);
    for (const message of result.itemErrors) summary.push('- item error: ' + message);
    if (result.rateLimited) summary.push('- ' + label + ' rate limited (' + result.rateLimited.kind + '); reset ' + result.rateLimited.resetAt);
  }
  if (failure) summary.push('- failed: ' + failure.message.split('\n')[0]);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
  if (failure) throw failure;
}

async function main() {
  const [command = 'reconcile', phase, rawNumber] = process.argv.slice(2);
  const repo = process.env.GITHUB_REPOSITORY;
  assert(typeof repo === 'string' && /^[^/]+\/[^/]+$/.test(repo), 'Set GITHUB_REPOSITORY=OWNER/REPO.');
  // Only reconcile reads with the optional App token; claims keep one identity.
  const client = githubClient({ readToken: command === 'reconcile' ? process.env.GH_READ_TOKEN || null : null });
  const { api, list, closingRefs, graphql } = client;
  let defaultBranch;
  try { defaultBranch = (await api('/repos/' + repo)).default_branch; }
  catch (error) {
    // A limit before any gate was touched: wait for the reset and read again.
    if (!(error instanceof RateLimitError) || command !== 'reconcile') throw error;
    console.log('Rate limited before reconciliation; sleeping until ' + new Date(error.resetAt).toISOString());
    await realSleep(Math.min(Math.max(error.resetAt - Date.now(), 0) + retryMarginMs, maxSleepMs));
    defaultBranch = (await api('/repos/' + repo)).default_branch;
  }
  if (command === 'claim-next') {
    assert(isPhase(phase) && rawNumber === undefined, 'Usage: lifecycle.mjs claim-next plan|implement');
    const ctx = await createGitHubContext({ repo, defaultBranch, api, list, closingRefs, graphql });
    console.log(JSON.stringify(await claimNext(ctx, phase, await nativeStatuses(ctx))));
    return;
  }
  if (command === 'claim') {
    const number = Number(rawNumber);
    assert(isPhase(phase) && Number.isSafeInteger(number) && number > 0, 'Usage: lifecycle.mjs claim plan|implement ISSUE');
    const ctx = await createGitHubContext({ repo, defaultBranch, api, list, closingRefs, graphql });
    console.log(JSON.stringify(await claim(ctx, phase, number, await nativeStatuses(ctx))));
    return;
  }
  assert.equal(command, 'reconcile', 'Usage: lifecycle.mjs reconcile | claim plan|implement ISSUE | claim-next plan|implement');
  await reconcileMain(repo, defaultBranch, client);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
