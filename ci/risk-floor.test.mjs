import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { evaluatePR, evaluatePullRequest, verifiedRiskFloor, refreshTarget, upstreamReader } from './risk-floor.mjs';

const human = { id: 258306494, login: 'eliasroennow', type: 'User' };
const builder = { id: 351605676, login: 'er-canvas-infrastructure[bot]', type: 'Bot' };
const another = { id: 43, login: 'another-writer', type: 'User' };
const app = { id: 1144995, slug: 'chatgpt-codex-connector' };
const prefix = '/repos/eliasroennow/openspec-workflow-public';
const pr = { number: 12, labels: [], user: builder, body: 'Closes #7\n\n## Evidence', head: { ref: 'implement/issue-7', sha: 'a'.repeat(40) } };

function issue(...labels) {
  return { number: 7, state: 'open', labels: labels.map(name => ({ name })) };
}

function event(id, name, actor = human, kind = 'labeled') {
  return { id, label: { name }, actor, event: kind, created_at: '2026-12-03T10:00:00Z' };
}

test('risk classifications accept every repository writer, including installation bots', () => {
  for (const actor of [human, builder, another, undefined]) {
    const record = event(1, 'risk:normal', actor);
    if (actor === undefined) delete record.actor;
    for (const provenance of [undefined, null, app, { id: 99, slug: 'other-app' }]) {
      assert.equal(verifiedRiskFloor(issue('plan', 'risk:normal'),
        [{ ...record, performed_via_github_app: provenance }]), 'risk:normal');
    }
  }
});

test('native label history preserves the highest recorded risk, regardless of actor', () => {
  assert.equal(verifiedRiskFloor(issue('risk:normal'), [
    event(3, 'risk:low', builder, 'unlabeled'),
    event(2, 'risk:normal', builder),
    event(1, 'risk:low', human),
  ]), 'risk:normal');
  for (const actor of [human, builder, another]) {
    assert.equal(verifiedRiskFloor(issue('risk:low'), [
      event(1, 'risk:normal'), event(2, 'risk:normal', actor, 'unlabeled'),
      event(3, 'risk:low', actor),
    ]), null);
  }
  assert.equal(verifiedRiskFloor(issue('risk:normal'), [
    event(1, 'risk:high', builder), event(2, 'risk:normal'),
    event(3, 'risk:high', human, 'unlabeled'),
  ]), null);
  assert.equal(verifiedRiskFloor(issue('risk:high'), [
    event(1, 'risk:high', builder), event(2, 'risk:high', builder, 'unlabeled'),
    event(3, 'risk:normal', builder), event(4, 'risk:normal', human, 'unlabeled'),
    event(5, 'risk:high', another),
  ]), 'risk:high');
});

test('current label must match consistent native risk history', () => {
  const normal = event(1, 'risk:normal');
  for (const [candidate, events] of [
    [issue(), [normal]],
    [issue('risk:normal', 'risk:high'), [normal]],
    [issue('risk:custom'), [event(1, 'risk:custom')]],
    [issue('risk:normal'), []],
    [issue('risk:normal'), [normal, event(2, 'risk:normal', builder, 'unlabeled')]],
    [issue('risk:normal'), [normal, event(2, 'risk:low', builder)]],
    [issue('risk:normal'), [{ ...normal, created_at: 'invalid' }]],
    [{ ...issue('risk:normal'), state: 'closed' }, [normal]],
    [{ ...issue('risk:normal'), pull_request: {} }, [normal]],
  ]) assert.equal(verifiedRiskFloor(candidate, events), null);
  assert.equal(verifiedRiskFloor(issue('risk:normal'), [
    event(1, 'risk:custom'), event(2, 'risk:custom', builder, 'unlabeled'),
    event(3, 'risk:normal', builder),
  ]), 'risk:normal');
});

async function runCheck({
  risk,
  phase = 'implement',
  body = pr.body,
  associated = [{ ...pr, state: 'open' }],
  events,
  issueError = false,
  eventError = false,
  author = builder,
  issueLabels = [],
  prLabels = [],
} = {}) {
  const pending = new Map(), results = new Map();
  let requestsForEvents = 0;
  async function api(path, request = {}) {
    if (path === prefix + '/check-runs') {
      assert.equal(request.method, 'POST');
      assert.equal(request.body.head_sha, pr.head.sha);
      assert.equal(request.body.external_id, 'issue:7;pr:12');
      assert.equal(request.body.status, 'in_progress');
      const id = pending.size + 1;
      pending.set(id, request.body.name);
      return { id };
    }
    const match = /\/check-runs\/([12])$/.exec(path);
    if (match) {
      assert.equal(request.method, 'PATCH');
      const { status, conclusion, output } = request.body;
      assert.equal(status, 'completed');
      assert.ok(output.summary);
      results.set(pending.get(Number(match[1])), conclusion);
      return {};
    }
    assert.equal(pending.size, 2, 'invalidate previous results before reading issue risk');
    if (path === prefix + '/commits/' + pr.head.sha + '/pulls?per_page=100') return associated;
    if (path === prefix + '/issues/7') {
      if (issueError) throw new Error('issue API failure');
      return issue(phase, ...issueLabels, ...(risk ? [risk] : []));
    }
    if (path.startsWith(prefix + '/issues/7/events?')) {
      if (eventError) throw new Error('event API failure');
      const page = new URL('https://api.github.com' + path).searchParams.get('page');
      requestsForEvents++;
      return events?.[page] ?? (risk && page === '1' ? [event(1, risk, builder)] : []);
    }
    throw new Error('Unexpected request ' + path);
  }
  await evaluatePR({ api, pr: { ...pr, labels: prLabels.map(name => ({ name })), body, user: author, head: { ...pr.head, ref: phase + '/issue-7' } }, prefix });
  return { conclusions: Object.fromEntries(results), requestsForEvents };
}

const conclusions = async args => Object.values((await runCheck(args)).conclusions);

test('agent and human labels set the same Low, Normal and High check matrix in either phase', async () => {
  for (const phase of ['plan', 'implement']) {
    for (const actor of [human, builder, another]) {
      for (const [risk, expected] of [
        ['risk:low', ['success', 'success']],
        ['risk:normal', ['neutral', 'success']],
        ['risk:high', ['neutral', 'neutral']],
        [undefined, ['failure', 'failure']],
      ]) assert.deepEqual(await conclusions({ phase, risk, author: actor,
        events: { 1: risk ? [event(1, risk, actor)] : [] } }), expected);
    }
  }
});

test('bad reference, ambiguous head, wrong phase and failed API reads block unattended merge', async () => {
  for (const input of [
    { body: 'Closes #70' }, { associated: [] },
    { associated: [{ ...pr, state: 'open' }, { ...pr, state: 'open', number: 11 }] },
    { issueError: true }, { eventError: true }, { issueLabels: ['plan'] },
  ]) assert.deepEqual(await conclusions({ risk: 'risk:low', ...input }), ['failure', 'failure']);
});

test('risk history is paginated and a later lower label never erases a higher floor', async () => {
  const otherEvents = Array.from({ length: 99 }, (_, i) => event(i + 2, 'bug'));
  const r = await runCheck({ risk: 'risk:normal', events: {
    1: [event(1, 'risk:high', human), ...otherEvents],
    2: [event(101, 'risk:high', builder, 'unlabeled'), event(102, 'risk:normal', builder)],
  }});
  assert.equal(r.requestsForEvents, 2);
  assert.deepEqual(Object.values(r.conclusions), ['failure', 'failure']);
  const ok = await runCheck({ risk: 'risk:normal', events: {
    1: Array.from({ length: 100 }, (_, i) => event(i + 1, 'bug')),
    2: [event(101, 'risk:normal', builder)],
  }});
  assert.equal(ok.requestsForEvents, 2);
  assert.deepEqual(Object.values(ok.conclusions), ['neutral', 'success']);
});

test('legacy, held, malformed and multiple risk labels fail both automatic paths', async () => {
  for (const issueLabels of [
    ['work'], ['harness'], ['in-progress'], ['ready'], ['delegated'], ['blocked'],
    ['do-not-merge'], ['risk:medium'], ['risk:normal'], ['RISK:LOW'],
  ]) {
    const r = await runCheck({ risk: 'risk:low', issueLabels });
    assert.deepEqual(Object.values(r.conclusions), ['failure', 'failure']);
    assert.equal(r.requestsForEvents, 0);
  }
  assert.deepEqual(await conclusions({ risk: 'risk:normal', issueLabels: ['bug'] }), ['failure', 'failure']);
});

test('manual refresh only accepts the actual default branch and canonical phase issue', () => {
  const e = { repository: { default_branch: 'main' }, inputs: { phase: 'plan', issue_number: '376' } };
  assert.deepEqual(refreshTarget(e, 'refs/heads/main'), { phase: 'plan', number: 376 });
  for (const [inputs, ref] of [
    [e.inputs, 'refs/heads/other'],
    [{ phase: 'other', issue_number: '376' }, 'refs/heads/main'],
    [{ phase: 'plan', issue_number: '0' }, 'refs/heads/main'],
    [{ phase: 'plan', issue_number: '1.5' }, 'refs/heads/main'],
    [{ phase: 'implement', issue_number: '9007199254740993' }, 'refs/heads/main'],
  ]) assert.throws(() => refreshTarget({ ...e, inputs }, ref));
});


test('arbitrary or case-variant PR labels cannot authorize the risk-floor checks', async () => {
  for (const name of ['urgent', 'bug', 'risk:medium', 'RISK:LOW']) {
    assert.deepEqual(await conclusions({ risk: 'risk:low', prLabels: ['risk:low', name] }), ['failure', 'failure']);
  }
  assert.deepEqual(await conclusions({ risk: 'risk:low', prLabels: ['risk:low', 'implement'] }), ['success', 'success']);
  assert.equal(verifiedRiskFloor(issue('risk:normal', 'urgent'), [event(1, 'risk:normal')]), null);
});

test('a healthy PR shows no failed risk context; an applicable unmet context still fails', async () => {
  const run = (risk, prLabel) => conclusions({ risk, prLabels: prLabel ? [prLabel] : [],
    events: { 1: risk ? [event(1, risk, builder)] : [] } });
  // Healthy PRs: the non-matching context is neutral, never failure (#78).
  assert.deepEqual(await run('risk:normal', 'risk:normal'), ['neutral', 'success']);
  assert.deepEqual(await run('risk:low', 'risk:low'), ['success', 'success']);
  assert.deepEqual(await run('risk:high', 'risk:high'), ['neutral', 'neutral']);
  // Below-floor PR label: the applicable context fails.
  assert.deepEqual(await run('risk:normal', 'risk:low'), ['failure', 'success']);
  assert.deepEqual(await run('risk:high', 'risk:normal'), ['neutral', 'failure']);
  assert.deepEqual(await run('risk:high', 'risk:low'), ['failure', 'neutral']);
  // Unverifiable issue risk: every unmet context fails.
  assert.deepEqual(await run(undefined, 'risk:normal'), ['failure', 'failure']);
  assert.deepEqual(await run(undefined, 'risk:high'), ['failure', 'failure']);
});

test('the merge policy accepts only a successful context matching the PR risk label', () => {
  const mergify = readFileSync(new URL('../.mergify.yml', import.meta.url), 'utf8');
  for (const level of ['low', 'normal']) {
    assert.match(mergify, new RegExp(`- label = risk:${level}\\n\\s+- check-success = @github-actions/verified-issue-risk-${level}\\n`));
  }
  assert.doesNotMatch(mergify, /check-(?:neutral|skipped)/);
  assert.equal((mergify.match(/verified-issue-risk-/g) ?? []).length, 2);
});


test('the merge policy keeps the phase floor and adds a task arm without an issue floor', () => {
  const mergify = readFileSync(new URL('../.mergify.yml', import.meta.url), 'utf8');
  const rule = /name: Meet the recorded issue risk or get Elias's review\n([\s\S]*?)\n\n/.exec(mergify)[1];
  assert.match(rule, /      - or:\n          - approved-reviews-by = eliasroennow\n          - and:\n              - -from-fork\n              - head ~= \^\(plan\|implement\)\/issue-\[1-9\]\[0-9\]\*\$\n              - or:\n                  - and:\n                      - label = risk:low\n                      - check-success = @github-actions\/verified-issue-risk-low\n                  - and:\n                      - label = risk:normal\n                      - check-success = @github-actions\/verified-issue-risk-normal\n/);
  assert.match(rule, /\n          - and:\n              - -from-fork\n              - head ~= \^task\/issue-\[1-9\]\[0-9\]\*\$$/);
});

// A stub GitHub API that records check runs and fails every content read, so
// the gate result is unverifiable: failure, or neutral when labelled risk:high.
function gateStub({ phaseRisk } = {}) {
  const calls = [], created = [], results = {};
  async function api(path, request = {}) {
    calls.push(path);
    if (path === prefix + '/check-runs') {
      assert.equal(request.body.status, 'in_progress');
      assert.equal(request.body.head_sha, pr.head.sha);
      created.push(request.body.name);
      return { id: created.length };
    }
    const match = /\/check-runs\/(\d+)$/.exec(path);
    if (match) { results[created[Number(match[1]) - 1]] = request.body.conclusion; return {}; }
    if (path === prefix + '/commits/' + pr.head.sha + '/pulls?per_page=100') return [{ ...pr, state: 'open' }];
    if (path === prefix + '/issues/7') return issue('implement', phaseRisk);
    if (path.startsWith(prefix + '/issues/7/events?')) return path.endsWith('page=1') ? [event(1, phaseRisk, builder)] : [];
    throw new Error('content unavailable: ' + path);
  }
  return { api, calls, created, results };
}

const canonical = (ref, labels = ['risk:normal']) => ({ ...pr, state: 'open', labels: labels.map(name => ({ name })),
  head: { ...pr.head, ref, repo: { full_name: 'eliasroennow/openspec-workflow-public' } }, base: { ref: 'main' } });
const handle = (stub, candidate, upstream = null) => evaluatePullRequest({ api: stub.api, pr: candidate, prefix,
  repository: 'eliasroennow/openspec-workflow-public', defaultBranch: 'main', upstream });

test('a task PR gets only verified-merge-gate, created in progress before any read', async () => {
  const stub = gateStub();
  await handle(stub, canonical('task/issue-7'));
  assert.deepEqual(stub.created, ['verified-merge-gate']);
  assert.equal(stub.calls[0], prefix + '/check-runs');
  assert.deepEqual(stub.results, { 'verified-merge-gate': 'failure' });
  const high = gateStub();
  await handle(high, canonical('task/issue-7', ['risk:high']));
  assert.deepEqual(high.results, { 'verified-merge-gate': 'neutral' });
});

test('a phase PR gets verified-merge-gate and unchanged issue-floor contexts', async () => {
  const stub = gateStub({ phaseRisk: 'risk:low' });
  await handle(stub, canonical('implement/issue-7', ['risk:low']));
  assert.deepEqual(stub.created, ['verified-merge-gate', 'verified-issue-risk-low', 'verified-issue-risk-normal']);
  assert.deepEqual(stub.results, { 'verified-merge-gate': 'failure', 'verified-issue-risk-low': 'success', 'verified-issue-risk-normal': 'success' });
});

test('non-canonical, fork and other-base PRs get no context', async () => {
  for (const candidate of [
    canonical('feature/x'), canonical('task/issue-7-fix'),
    { ...canonical('task/issue-7'), head: { ...pr.head, ref: 'task/issue-7', repo: { full_name: 'fork/openspec-workflow' } } },
    { ...canonical('task/issue-7'), base: { ref: 'develop' } }, { ...canonical('task/issue-7'), state: 'closed' },
  ]) {
    const stub = gateStub();
    await handle(stub, candidate);
    assert.deepEqual(stub.created, []);
  }
});

test('the trusted workflow runs for task PRs and mints only an optional read-only upstream token', () => {
  const workflow = readFileSync(new URL('../.github/workflows/risk-floor.yml', import.meta.url), 'utf8');
  assert.match(workflow, /startsWith\(github\.head_ref, 'task\/issue-'\)/);
  assert.match(workflow, /on:\n  pull_request_target:/);
  assert.doesNotMatch(workflow, /^\s+pull_request:/m);
  const step = /      - name: Mint optional upstream release read token\n((?:        .*\n)+)/.exec(workflow)[1];
  assert.match(step, /if: vars\.LIFECYCLE_APP_CLIENT_ID != ''/);
  assert.match(step, /continue-on-error: true/);
  assert.match(step, /uses: actions\/create-github-app-token@64ab729a6294000f5aa4a4bc0b73d1f32bc45510 # v3\.3\.0/);
  assert.match(step, /owner: eliasroennow\n/);
  assert.match(step, /repositories: openspec-workflow\n/);
  assert.match(step, /permission-contents: read\n/);
  assert.doesNotMatch(step, /permission-(?!contents: read)/);
  assert.match(workflow, /GH_UPSTREAM_TOKEN: \$\{\{ steps\.upstream-token\.outputs\.token \}\}/);
  assert.match(workflow, /ref: \$\{\{ github\.workflow_sha \}\}/);
});

test('a missing upstream credential gives no upstream reader, so no upgrade can be exempt', async () => {
  assert.equal(upstreamReader({}), null);
  assert.equal(upstreamReader({ GH_UPSTREAM_TOKEN: '' }), null);
  const reader = upstreamReader({ GH_UPSTREAM_TOKEN: 'token', GITHUB_API_URL: 'https://api.github.invalid' });
  assert.equal(typeof reader.api, 'function');
  assert.equal(typeof reader.snapshots, 'function');
  // With no reader the gate is never success for gate content (see merge-gate.test.mjs).
  const stub = gateStub();
  await handle(stub, canonical('task/issue-7'), null);
  assert.deepEqual(stub.results, { 'verified-merge-gate': 'failure' });
});
