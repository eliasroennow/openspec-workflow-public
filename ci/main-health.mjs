import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { githubClient, sameRepo } from './issue-handoff.mjs';
import { isMainHealthIssue, mainHealthMarker } from './issue-metadata.mjs';

export const title = 'main is red';
const lanes = Object.freeze({ check: ['push'], nightly: ['schedule', 'workflow_dispatch'] });
const failures = new Set(['failure', 'timed_out', 'action_required', 'startup_failure']);
const sha = value => /^[a-f0-9]{40}$/.test(value ?? '');
const positive = value => Number.isSafeInteger(value) && value > 0;
const sameName = (actual, expected) => typeof actual === 'string' && actual.toLowerCase() === expected.toLowerCase();

function newest(runs) {
  return runs.filter(Boolean).sort((a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt)[0] ?? null;
}

function verifyRun(run, repo, branch, lane, event, completed) {
  assert(positive(run.id) && positive(run.run_number) && positive(run.run_attempt) &&
    run.name === lane && run.path === '.github/workflows/' + lane + '.yml' &&
    run.event === event && run.head_branch === branch && sha(run.head_sha) &&
    sameName(run.repository?.full_name, repo) && sameName(run.head_repository?.full_name, repo),
    'Unexpected workflow run identity for ' + lane);
  assert(typeof run.status === 'string' &&
    (!completed || run.status === 'completed') &&
    (run.status !== 'completed' || typeof run.conclusion === 'string'),
    'Incomplete workflow run state for ' + lane);
  return run;
}

async function latest({ api, repo, branch, lane, event, completed }) {
  const params = new URLSearchParams({ branch, event, per_page: '1' });
  if (completed) params.set('status', 'completed');
  const data = await api('/repos/' + repo + '/actions/workflows/' + lane + '.yml/runs?' + params);
  assert(Array.isArray(data?.workflow_runs) && data.workflow_runs.length <= 1 &&
    Number.isSafeInteger(data.total_count) && data.total_count >= data.workflow_runs.length &&
    (data.total_count === 0 || data.workflow_runs.length === 1), 'Incomplete latest workflow run for ' + lane);
  const run = data.workflow_runs[0];
  return run ? verifyRun(run, repo, branch, lane, event, completed) : null;
}

export async function healthSnapshot({ api, repo }) {
  const prefix = '/repos/' + repo;
  const repository = await api(prefix);
  assert(sameName(repository?.full_name, repo) && repository.default_branch === 'main',
    'Standard main health requires the verified main branch.');
  const ref = prefix + '/git/ref/heads/main';
  const base = (await api(ref)).object?.sha;
  assert(sha(base), 'Cannot verify current main revision.');
  const result = {};
  for (const [lane, events] of Object.entries(lanes)) {
    const all = [], finished = [];
    for (const event of events) {
      all.push(await latest({ api, repo, branch: 'main', lane, event, completed: false }));
      finished.push(await latest({ api, repo, branch: 'main', lane, event, completed: true }));
    }
    const current = newest(all), completed = newest(finished);
    assert(!completed || (current && (current.run_number > completed.run_number ||
      (current.run_number === completed.run_number && current.run_attempt >= completed.run_attempt))),
      'Workflow run state changed during read: ' + lane);
    const settled = current && completed && current.id === completed.id &&
      current.run_attempt === completed.run_attempt && current.status === 'completed' &&
      current.conclusion === completed.conclusion;
    result[lane] = { current, completed, settled: !!settled };
  }
  assert.equal((await api(ref)).object?.sha, base, 'Main changed during health verification; retry.');
  return { base, lanes: result };
}

export function healthDecision(snapshot) {
  const values = Object.values(snapshot.lanes);
  const red = values.some(lane => failures.has(lane.completed?.conclusion));
  // A cancelled or in-flight run is not recovery. Main must be green at the
  // current head; nightly must have a successful latest settled run.
  const recovered = values.every(lane => lane.settled && lane.completed?.conclusion === 'success') &&
    snapshot.lanes.check.completed.head_sha === snapshot.base;
  return red ? 'red' : recovered ? 'green' : 'unknown';
}

function render(snapshot, repo) {
  const rows = Object.entries(snapshot.lanes).map(([name, lane]) => {
    const result = lane.completed;
    const link = result ? '[' + result.conclusion + '](https://github.com/' + repo + '/actions/runs/' + result.id + ')' : 'No completed result';
    const revision = result ? result.head_sha : '—';
    return '| ' + name + ' | ' + link + ' | ' + revision + ' | ' +
      (lane.settled ? 'settled' : 'pending or unavailable') + ' |';
  });
  return mainHealthMarker + '\n\nMain verification is failing or has not yet recovered.\n\n' +
    'Current main: ' + snapshot.base + '\n\n' +
    '| Lane | Latest completed run | Revision | State |\n| --- | --- | --- | --- |\n' +
    rows.join('\n') + '\n\nThis issue is maintained by openspec-workflow. Do not add phase labels or close it manually to claim recovery.\n';
}

function verifyIncident(issue, repo) {
  assert(sameRepo(issue, repo) && positive(issue.id) && positive(issue.number) &&
    issue.state === 'open' && issue.title === title && isMainHealthIssue(issue) &&
    issue.user?.login === 'github-actions[bot]' && issue.user?.type === 'Bot' &&
    Array.isArray(issue.labels) && issue.labels.length === 0 && !issue.pull_request,
    'Conflicting main health issue; inspect it rather than overwrite or close it.');
}

export async function reconcileMainHealth({ api, list, repo }) {
  const prefix = '/repos/' + repo;
  const snapshot = await healthSnapshot({ api, repo });
  const decision = healthDecision(snapshot);
  const all = await list(prefix + '/issues?state=open');
  assert(Array.isArray(all), 'Cannot enumerate open issues.');
  const matches = all.filter(i => !i.pull_request && (i.title === title || isMainHealthIssue(i)));
  assert(matches.length <= 1, 'Multiple main health issues; reconcile explicitly.');
  let issue = matches[0] ?? null;
  if (issue) {
    verifyIncident(issue, repo);
    const fresh = await api(prefix + '/issues/' + issue.number);
    verifyIncident(fresh, repo);
    assert.equal(fresh.id, issue.id, 'Main health issue identity changed.');
    assert.equal(fresh.updated_at, issue.updated_at, 'Main health issue changed during verification.');
    issue = fresh;
  }
  // Confirm current results before mutating; do not rely on event ordering.
  if (decision === 'unknown' || (decision === 'green' && !issue)) return { decision, issue: issue?.number ?? null };
  const again = await healthSnapshot({ api, repo });
  assert.deepEqual(again, snapshot, 'Main health changed before reconciliation; retry.');
  const body = render(snapshot, repo);
  if (decision === 'red') {
    if (!issue) {
      const created = await api(prefix + '/issues', { method: 'POST', body: { title, body, labels: [] } });
      assert(positive(created?.number) && positive(created?.id), 'Unverified health issue creation; inspect before retrying.');
      const current = await api(prefix + '/issues/' + created.number);
      verifyIncident(current, repo);
      assert.equal(current.id, created.id);
      assert.equal(current.body, body, 'Health issue creation was not verified.');
      return { decision, issue: current.number };
    }
    if (issue.body !== body) {
      await api(prefix + '/issues/' + issue.number, { method: 'PATCH', body: { body } });
      const current = await api(prefix + '/issues/' + issue.number);
      verifyIncident(current, repo);
      assert.equal(current.id, issue.id);
      assert.equal(current.body, body, 'Health issue update was not verified.');
    }
    return { decision, issue: issue.number };
  }
  await api(prefix + '/issues/' + issue.number, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
  const current = await api(prefix + '/issues/' + issue.number);
  assert(current.id === issue.id && current.state === 'closed' && current.state_reason === 'completed' &&
    isMainHealthIssue(current), 'Health recovery closure was not verified.');
  return { decision, issue: issue.number };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repo = process.env.GITHUB_REPOSITORY;
  assert(/^[^/]+\/[^/]+$/.test(repo ?? ''), 'Set GITHUB_REPOSITORY.');
  console.log(JSON.stringify(await reconcileMainHealth({ ...githubClient(), repo })));
}
