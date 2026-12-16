import assert from 'node:assert/strict';
import test from 'node:test';
import { branchName, createGitHubContext, prerequisites, verifyHandoff, readIssue, githubClient, gitObjects, RateLimitError } from './issue-handoff.mjs';
import { verifyLinkedWork, verifyPRIdentity } from './standard-conformance.mjs';
import { claim, claimNext, nativeStatuses, reconcileIssue, reconcileAll, verifyCurrentPR, verifyClosed, gateName, pinnedIssueNumbers,
  readMemo, watermark, eventScope, reconcileWithRetry, readIdentityReason } from './lifecycle.mjs';

import { intake, normalizeRequest, validateIntakeIssue } from './issue-intake.mjs';
import { policyFromDefinitions, parseIntakePolicy, verifyPhaseMetadata, nativeParent, mainHealthMarker } from './issue-metadata.mjs';

const repo = 'example/project';
const repoUrl = 'https://api.github.com/repos/' + repo;
const prefix = '/repos/' + repo;
const baseSha = 'a'.repeat(40);
const statusList = [
  { id: 21, name: 'Backlog', category: 'backlog' },
  { id: 22, name: 'Todo', category: 'planned' },
  { id: 23, name: 'In progress', category: 'started' },
  { id: 24, name: 'In review', category: 'started' },
  { id: 25, name: 'Done', category: 'completed' },
  { id: 26, name: 'Not planned', category: 'not_planned' },
  { id: 27, name: 'Duplicate', category: 'duplicate' },
];
const statuses = Object.fromEntries(statusList.map(s => [s.name, s]));
const sha = n => n.toString(16).padStart(40, '0');
const now = '2026-01-02T00:00:00Z';
const old = '2026-01-01T00:00:00Z';
const error = (message, status) => Object.assign(Error(message), { status });
const clone = value => structuredClone(value);

function fixture() {
  const issues = new Map(), deps = new Map(), refs = new Map(), prs = new Map();
  const artifacts = new Map(), events = new Map(), links = new Map(), messages = new Map();
  const checks = [], calls = [];
  const pushedPlans = new Map();
  const fields = new Map(), parents = new Map();
  const policy = { legacyThroughIssue: 10000, fieldIds: { Priority: 101, Effort: 102 } };
  let ignore = () => false;
  let createNumber = 100;
  const field = (name, value) => ({ issue_field_id: policy.fieldIds[name], issue_field_name: name,
    data_type: 'single_select', value: 100 + ['Urgent','High','Medium','Low'].indexOf(value),
    single_select_option: { id: 100 + ['Urgent','High','Medium','Low'].indexOf(value), name: value } });
  let tick = 0;
  // Timestamps are ISO strings from a settable clock; each write adds 1 ms, so
  // every revision stays unique and comparable with since-list filters.
  const clock = { ms: Date.parse('2026-01-02T00:00:00Z') };
  const stamp = () => new Date(clock.ms + (++tick)).toISOString();
  const repoEvents = [], runs = [];
  let graphqlCalls = 0;
  let fail = () => false;
  let statusAvailable = true;
  let statusIgnored = false;
  let totalMismatch = false;
  let brokenReverse = false;
  let currentBase = baseSha;
  function issue(n, phase, state = 'open', status = 'Backlog', reason = null) {
    const value = { id: n + 100, node_id: 'ISSUE_' + n, number: n, repository_url: repoUrl,
      state, state_reason: reason, status: statuses[status],
      closed_at: state === 'closed' ? now : null,
      updated_at: stamp(), created_at: old, title: 'Issue ' + n, body: '### Risk rationale\n\nBounded scope',
      type: null, labels: phase ? [{ name: phase }] : [] };
    issues.set(n, value); deps.set(n, []); events.set(n, []); fields.set(n, []);
    return value;
  }
  function dependency(n, ...blockers) { deps.set(n, blockers); }
  function detail(n) {
    const v = issues.get(n);
    if (!v) throw error('Issue missing', 404);
    const blockers = deps.get(n) ?? [];
    const children = [...deps].filter(([, values]) => values.includes(n)).map(([key]) => key);
    return clone({ ...v, sub_issues_summary: { total: [...parents.values()].filter(p => p === n).length },
      parent_issue_url: parents.has(n) ? repoUrl + '/issues/' + parents.get(n) : null, issue_dependencies_summary: {
      total_blocked_by: blockers.length + (totalMismatch ? 1 : 0),
      total_blocking: children.length,
      blocked_by: blockers.filter(k => issues.get(k)?.state !== 'closed').length,
    } });
  }
  function addPR(phase, n, { merged = false, draft = false, number = n + 1000, headSha = sha(n), body = 'Closes #' + n } = {}) {
    const ref = branchName(phase, n);
    const pr = { number, body, title: 'Phase work', labels: [], state: merged ? 'closed' : 'open', updated_at: stamp(),
      draft, merged_at: merged ? old : null, head: { ref, sha: headSha, repo: { full_name: repo } },
      base: { ref: 'main', sha: baseSha, repo: { full_name: repo } } };
    prs.set(number, pr);
    links.set(number, [{ id: 'ISSUE_' + n, number: n, repository: { nameWithOwner: repo } }]);
    messages.set(number, [{ commit: { message: 'Implement verified work' } }]);
    if (!merged) refs.set(ref, headSha);
    return pr;
  }
  function deliveredPlan(n, artifact = 'active') {
    issue(n, 'plan', 'closed', 'Done', 'completed');
    addPR('plan', n, { merged: true });
    artifacts.set(n, artifact);
  }
  function deliveredImplementation(n, parent) {
    issue(n, 'implement', 'closed', 'Done', 'completed');
    dependency(n, parent);
    addPR('implement', n, { merged: true });
    artifacts.set(parent, 'archived');
  }
  function pushPlan(n, { head = sha(20000 + n), changed = true, missingFile = null, badMode = null } = {}) {
    assert(refs.has(branchName('plan', n)), 'A claim must exist before a push.');
    pushedPlans.set(head, { n, changed, missingFile, badMode });
    refs.set(branchName('plan', n), head);
    return head;
  }
  function entry(path, id) { return { path, sha: id, type: 'tree', mode: '040000' }; }
  const file = path => ({ path, sha: sha(999), type: 'blob', mode: '100644' });
  function gitObject(kind, id) {
    if (kind === 'blob' && id === 'policy-blob') return { encoding: 'base64', content: Buffer.from(JSON.stringify(policy)).toString('base64') };
    if (kind === 'commit') {
      const commit = id;
      return { sha: commit, tree: { sha: pushedPlans.has(commit) ? 'checkpoint-root-' + commit : 'root-tree' } };
    }
    if (kind === 'tree') {
      const treeId = id;
      let tree;
      const checkpoint = /^checkpoint-(root|open|changes|plan)-([a-f0-9]{40})$/.exec(treeId);
      if (checkpoint) {
        const [, level, commit] = checkpoint, plan = pushedPlans.get(commit);
        assert(plan, 'Unknown pushed plan tree');
        if (level === 'root') tree = [entry('openspec', 'checkpoint-open-' + commit)];
        else if (level === 'open') tree = [entry('changes', 'checkpoint-changes-' + commit)];
        else if (level === 'changes') tree = plan.changed ?
          [entry('issue-' + plan.n, 'checkpoint-plan-' + commit)] :
          artifacts.get(plan.n) === 'active' ? [entry('issue-' + plan.n, 'plan-' + plan.n)] : [];
        else tree = ['.openspec.yaml', 'proposal.md', 'design.md', 'tasks.md']
          .filter(p => p !== plan.missingFile).map(p => ({ ...file(p), ...(p === plan.badMode ? { mode: '120000' } : {}) }));
      } else if (treeId === 'root-tree') tree = [entry('openspec', 'open-tree'), entry('.github', 'github-tree')];
      else if (treeId === 'github-tree') tree = [{ path: 'issue-intake.json', sha: 'policy-blob', type: 'blob', mode: '100644' }];
      else if (treeId === 'open-tree') tree = [entry('changes', 'changes-tree')];
      else if (treeId === 'changes-tree') tree = [
        entry('archive', 'archive-tree'),
        ...[...artifacts].filter(([, v]) => v === 'active').map(([n]) => entry('issue-' + n, 'plan-' + n)),
      ];
      else if (treeId === 'archive-tree') tree = [...artifacts]
        .filter(([, v]) => v === 'archived').map(([n]) => entry('2026-01-01-issue-' + n, 'archive-' + n));
      else tree = ['.openspec.yaml', 'proposal.md', 'design.md', 'tasks.md'].map(file);
      return { truncated: false, tree };
    }
    throw error('Git object absent', 404);
  }
  async function api(path, { method = 'GET', body } = {}) {
    calls.push({ path, method, body: clone(body) });
    if (fail(path, method, body)) throw error('Simulated API failure', 503);
    if (path === prefix + '/planning-statuses') {
      if (!statusAvailable) throw error('Preview unavailable', 404);
      return clone(statusList);
    }
    if (path === prefix + '/issues' && method === 'POST') {
      const n = Math.max(createNumber, ...issues.keys()) + 1; createNumber = n;
      const v = issue(n, null); v.title = body.title; v.body = body.body;
      if (!ignore(path, method, body)) v.type = { id: 3, name: body.type, is_enabled: true };
      return detail(n);
    }
    const child = new RegExp('^' + prefix + '/issues/(\\d+)/(parent|sub_issues|issue-field-values|dependencies/blocked_by|labels)$').exec(path);
    if (child) {
      const n = Number(child[1]), op = child[2];
      if (op === 'parent') {
        if (!parents.has(n)) throw error('Parent absent', 404);
        return detail(parents.get(n));
      }
      assert.equal(method, 'POST');
      if (ignore(path, method, body)) return {};
      if (op === 'issue-field-values') {
        for (const v of body.issue_field_values) {
          const name = Object.keys(policy.fieldIds).find(k => policy.fieldIds[k] === v.field_id);
          assert(name); fields.get(n).push(field(name, v.value));
        }
      } else if (op === 'sub_issues') {
        assert.equal(body.replace_parent, false);
        const v = [...issues.values()].find(i => i.id === body.sub_issue_id);
        assert(v && !parents.has(v.number)); parents.set(v.number, n);
      } else if (op === 'dependencies/blocked_by') {
        const v = [...issues.values()].find(i => i.id === body.issue_id); assert(v);
        deps.get(n).push(v.number);
      } else if (op === 'labels') {
        for (const name of body.labels) {
          issues.get(n).labels.push({ name });
          events.get(n).push({ id: ++tick, event: 'labeled', label: { name }, created_at: now });
        }
      }
      issues.get(n).updated_at = stamp();
      return {};
    }
    const matchIssue = new RegExp('^' + prefix + '/issues/(\\d+)$').exec(path);
    if (matchIssue) {
      const n = Number(matchIssue[1]);
      if (method === 'PATCH') {
        const v = issues.get(n);
        assert(v, 'Cannot mutate absent issue.');
        if (body.type !== undefined) {
          if (!ignore(path, method, body)) v.type = { id: 3, name: body.type, is_enabled: true };
        } else if (body.state === 'closed') {
          v.state = 'closed'; v.state_reason = body.state_reason; v.status = statuses.Done; v.closed_at = now;
        } else {
          assert.equal(v.state, 'open', 'Never reopen a closed issue in the test fixture.');
          assert.equal(body.state, 'open');
          if (!statusIgnored) v.status = statuses[body.status];
        }
        v.updated_at = stamp();
      }
      return detail(n);
    }
    if (path === prefix + '/git/ref/heads/main') return { ref: 'refs/heads/main', object: { sha: currentBase } };
    if (path.startsWith(prefix + '/git/ref/heads/')) {
      const ref = path.slice((prefix + '/git/ref/heads/').length);
      if (!refs.has(ref)) throw error('Branch absent', 404);
      return { ref: 'refs/heads/' + ref, object: { sha: refs.get(ref) } };
    }
    if (path === prefix + '/git/refs' && method === 'POST') {
      const ref = body.ref.slice('refs/heads/'.length);
      if (refs.has(ref)) throw error('Already exists', 422);
      refs.set(ref, body.sha);
      return { ref: body.ref, object: { sha: body.sha } };
    }
    const object = /^\/repos\/example\/project\/git\/(commit|tree|blob)s\/(.+)$/.exec(path);
    if (object) return gitObject(object[1], object[2]);
    const runList = new RegExp('^' + prefix + '/actions/workflows/lifecycle\\.yml/runs\\?(.*)$').exec(path);
    if (runList) {
      const q = new URLSearchParams(runList[1]);
      const created = q.get('created')?.replace(/^>=/, '');
      const matches = runs.filter(r => (!q.get('status') || r.conclusion === q.get('status')) &&
        (!q.get('event') || r.event === q.get('event')) && (!created || r.created_at >= created))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      const size = Number(q.get('per_page') ?? 30), page = Number(q.get('page') ?? 1);
      return { total_count: matches.length, workflow_runs: clone(matches.slice((page - 1) * size, page * size)) };
    }
    const repoList = new RegExp('^' + prefix + '/issues(?:/events)?\\?(.*)$').exec(path);
    if (repoList && method === 'GET') {
      const q = new URLSearchParams(repoList[1]);
      const size = Number(q.get('per_page') ?? 30), page = Number(q.get('page') ?? 1);
      let items;
      if (path.includes('/issues/events')) items = [...repoEvents].reverse();
      else {
        const since = q.get('since');
        items = [...[...issues.keys()].map(detail), ...[...prs.values()].map(pr => ({ number: pr.number, state: pr.state,
          updated_at: pr.updated_at, labels: [], pull_request: { url: 'pulls/' + pr.number } }))]
          .filter(i => !since || i.updated_at >= since).sort((a, b) => a.updated_at.localeCompare(b.updated_at));
      }
      return clone(items.slice((page - 1) * size, page * size));
    }
    const matchPR = new RegExp('^' + prefix + '/pulls/(\\d+)$').exec(path);
    if (matchPR) return clone(prs.get(Number(matchPR[1])));
    if (path === prefix + '/check-runs' && method === 'POST') {
      const gate = { ...clone(body), id: checks.length + 1 };
      checks.push(gate); return clone(gate);
    }
    if (path.startsWith(prefix + '/check-runs/') && method === 'PATCH') {
      const gate = checks.find(g => g.id === Number(path.split('/').at(-1)));
      Object.assign(gate, clone(body)); return clone(gate);
    }
    throw Error('Unexpected API ' + method + ' ' + path);
  }
  async function list(path) {
    calls.push({ path, method: 'LIST' });
    if (fail(path, 'LIST')) throw error('Simulated list failure', 503);
    const url = new URL(path, 'https://api.github.com');
    const fv = /\/issues\/(\d+)\/issue-field-values$/.exec(url.pathname);
    if (fv) return clone(fields.get(Number(fv[1])) ?? []);
    const sub = /\/issues\/(\d+)\/sub_issues$/.exec(url.pathname);
    if (sub) return [...parents].filter(([, p]) => p === Number(sub[1])).map(([n]) => detail(n));
    const d = /\/issues\/(\d+)\/dependencies\/(blocked_by|blocking)$/.exec(url.pathname);
    if (d) {
      const n = Number(d[1]);
      if (d[2] === 'blocked_by') return (deps.get(n) ?? []).map(detail);
      if (brokenReverse) return [];
      return [...deps].filter(([, values]) => values.includes(n)).map(([k]) => detail(k));
    }
    const e = /\/issues\/(\d+)\/events$/.exec(url.pathname);
    if (e) return clone(events.get(Number(e[1])) ?? []);
    const c = /\/pulls\/(\d+)\/commits$/.exec(url.pathname);
    if (c) return clone(messages.get(Number(c[1])) ?? []);
    const a = /\/commits\/([a-f0-9]+)\/pulls$/.exec(url.pathname);
    if (a) return clone([...prs.values()].filter(p => p.head.sha === a[1]));
    if (url.pathname === prefix + '/pulls') {
      const head = url.searchParams.get('head'), state = url.searchParams.get('state');
      return clone([...prs.values()].filter(p => (!head || head === 'example:' + p.head.ref) &&
        (!state || state === 'all' || p.state === state)));
    }
    if (url.pathname === prefix + '/issues') {
      const label = url.searchParams.get('labels');
      return [...issues.values()].filter(i => i.state === 'open' && (!label || i.labels.some(l => l.name === label))).map(i => detail(i.number));
    }
    throw Error('Unexpected list ' + path);
  }
  async function closingRefs(n) { graphqlCalls++; return clone(links.get(n) ?? []); }
  const pinned = new Set();
  const graphql = async (query, variables) => {
    assert.match(query, /pinnedIssues/);
    assert.deepEqual(variables, { owner: 'example', name: 'project' });
    const nodes = [...pinned].map(number => ({ issue: { number, id: 'ISSUE_' + number, repository: { nameWithOwner: repo } } }));
    return { repository: { nameWithOwner: repo, pinnedIssues: { totalCount: nodes.length, pageInfo: { hasNextPage: false }, nodes } } };
  };
  const ctx = { repo, defaultBranch: 'main', baseSha, api, list, closingRefs, graphql,
    artifactState: async n => artifacts.get(n) ?? 'missing', intakePolicy: policy,
    planCheckpoint: async n => (await createGitHubContext({ ...full, baseSha, api: ctx.api })).planCheckpoint(n) };
  const full = { repo, defaultBranch: 'main', api, list, closingRefs, graphql };
  return { ctx, full, issues, deps, refs, prs, artifacts, events, links, messages, checks, calls, pinned,
    clock, stamp, repoEvents, runs, gitObject, graphqlCalls: () => graphqlCalls,
    issue, dependency, detail, addPR, deliveredPlan, deliveredImplementation, fields, parents, policy, field, pushPlan,
    ignoreWith: fn => { ignore = fn; },
    failWith: fn => { fail = fn; }, noStatuses: () => { statusAvailable = false; },
    ignoreStatus: () => { statusIgnored = true; }, mismatch: () => { totalMismatch = true; },
    breakReverse: () => { brokenReverse = true; }, changeBase: () => { currentBase = 'b'.repeat(40); } };
}

function builder(f, n = 12, parent = 7) {
  f.deliveredPlan(parent);
  f.issue(n, 'implement');
  f.dependency(n, parent);
}

test('native statuses resolve IDs rather than assuming fixed values', async () => {
  const f = fixture();
  assert.equal((await nativeStatuses(f.ctx)).Todo.id, 22);
  f.noStatuses();
  await assert.rejects(nativeStatuses(f.ctx), /Preview unavailable/);
});

test('native handoff, claim and review transitions are idempotent', async () => {
  const f = fixture();
  builder(f);
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'Todo');
  const writes = f.calls.filter(c => c.method === 'PATCH').length;
  await reconcileIssue(f.ctx, 12, statuses);
  assert.equal(f.calls.filter(c => c.method === 'PATCH').length, writes);
  assert.deepEqual(await claim(f.ctx, 'implement', 12, statuses), { branch: 'implement/issue-12', sha: baseSha });
  assert.equal(f.detail(12).status.name, 'In progress');
  const pr = f.addPR('implement', 12, { draft: true });
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'In progress');
  pr.draft = false;
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'In review');
  assert.equal(await verifyCurrentPR(f.ctx, pr, statuses), 7);
  pr.draft = true;
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'In progress');
});

test('Backlog plans are never automatically selected; atomic reservation permits one worker', async () => {
  const f = fixture();
  f.issue(7, 'plan');
  await reconcileIssue(f.ctx, 7, statuses);
  assert.equal(f.detail(7).status.name, 'Backlog');
  await assert.rejects(claim(f.ctx, 'plan', 7, statuses), /Todo/);
  f.issues.get(7).status = statuses.Todo;
  const results = await Promise.allSettled([claim(f.ctx, 'plan', 7, statuses), claim(f.ctx, 'plan', 7, statuses)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(f.refs.size, 1);
  assert.equal(f.detail(7).status.name, 'In progress');
  f.issues.get(7).status = statuses.Backlog;
  await assert.rejects(claim(f.ctx, 'plan', 7, statuses));
  assert.equal((await reconcileIssue(f.ctx, 7, statuses)).issue.status.name, 'In progress');
});

test('an interrupted claim preserves its ref and is repaired without duplicate work', async () => {
  const f = fixture();
  f.issue(7, 'plan', 'open', 'Todo');
  f.failWith((path, method) => path.endsWith('/issues/7') && method === 'PATCH');
  await assert.rejects(claim(f.ctx, 'plan', 7, statuses), /API failure/);
  assert.equal(f.refs.get('plan/issue-7'), baseSha);
  f.failWith(() => false);
  await assert.rejects(claim(f.ctx, 'plan', 7, statuses), /already claimed/);
  assert.equal((await reconcileIssue(f.ctx, 7, statuses)).issue.status.name, 'In progress');
  f.refs.delete('plan/issue-7');
  await assert.rejects(reconcileIssue(f.ctx, 7, statuses), /explicit recovery/);
});

test('all native prerequisites need completed state, actual managed merges and delivered archives', async () => {
  const f = fixture();
  builder(f);
  f.deliveredPlan(5, 'archived'); f.deliveredImplementation(8, 5);
  f.deliveredPlan(6, 'archived'); f.deliveredImplementation(10, 6);
  f.dependency(12, 7, 8, 10);
  assert.equal(await prerequisites(f.ctx, f.detail(12), 'implement'), 7);
  f.issues.get(10).state = 'open';
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'Backlog');
  f.issues.get(10).state = 'closed';
  f.issues.get(10).state_reason = 'not_planned';
  await assert.rejects(prerequisites(f.ctx, f.detail(12), 'implement'), /canceled/);
  f.issues.get(10).state_reason = 'completed';
  f.prs.delete(1010);
  await assert.rejects(prerequisites(f.ctx, f.detail(12), 'implement'), /merged/);
  f.addPR('implement', 10, { merged: true });
  f.artifacts.set(6, 'active');
  await assert.rejects(prerequisites(f.ctx, f.detail(12), 'implement'), /not delivered/);
  f.artifacts.set(6, 'archived');
  f.events.get(10).push({ event: 'reopened', created_at: now });
  await assert.rejects(prerequisites(f.ctx, f.detail(12), 'implement'), /reopened/);
});

test('unclaimed implementation returns to Backlog when dependency reopens and recovers when completed', async () => {
  const f = fixture(); builder(f);
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'Todo');
  f.issues.get(7).state = 'open';
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'Backlog');
  f.issues.get(7).state = 'closed';
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'Todo');
});

test('cross-repo, missing, conflicting, count-mismatched and nonreciprocal blockers fail closed', async t => {
  for (const [label, change, pattern] of [
    ['foreign', f => { f.issues.get(7).repository_url = 'https://api.github.com/repos/other/project'; }, /Cross-repository/],
    ['missing source', f => f.dependency(12), /exactly one/],
    ['conflicting labels', f => f.issues.get(7).labels.push({ name: 'implement' }), /conflicting/],
    ['partial list', f => f.mismatch(), /Incomplete/],
    ['broken reverse', f => f.breakReverse(), /not reciprocal/],
    ['manual closure', f => f.prs.delete(1007), /merged/],
    ['missing artifact', f => f.artifacts.delete(7), /not active/],
    ['API error', f => f.failWith(path => path.endsWith('/dependencies/blocked_by')), /failure/],
  ]) await t.test(label, async () => {
    const f = fixture(); builder(f); change(f);
    await assert.rejects(prerequisites(f.ctx, f.detail(12), 'implement'), pattern);
  });
});

test('a removed managed phase label cannot turn a prerequisite into ordinary closed work', async () => {
  const f = fixture(); builder(f);
  f.issue(9, null, 'closed', 'Done', 'completed');
  f.events.get(9).push({ event: 'unlabeled', label: { name: 'implement' } });
  f.dependency(12, 7, 9);
  await assert.rejects(prerequisites(f.ctx, f.detail(12), 'implement'), /lost its phase label/);
});

test('planning handoff requires exactly one child and exact native closing reference', async () => {
  const f = fixture();
  f.issue(7, 'plan', 'open', 'In review');
  f.issue(12, 'implement'); f.dependency(12, 7);
  const pr = f.addPR('plan', 7);
  const input = { ...f.ctx, phase: 'plan', number: 7, pr };
  assert.equal(await verifyHandoff(input), 7);
  f.issue(13, 'implement'); f.dependency(13, 7);
  await assert.rejects(verifyHandoff(input), /exactly one open implementation/);
  f.dependency(13);
  f.links.get(pr.number).push({ id: 'ISSUE_13', number: 13, repository: { nameWithOwner: repo } });
  await assert.rejects(verifyHandoff(input), /exactly the intended/);
  f.links.get(pr.number).pop();
  f.messages.set(pr.number, [{ commit: { message: 'Fixes #13' } }]);
  await assert.rejects(verifyHandoff(input), /closing keywords/);
  f.messages.set(pr.number, [{ commit: { message: 'Native plan' } }]);
  pr.body += '\n\nResolves #13';
  await assert.rejects(verifyHandoff(input), /Additional closing keyword/);
});

test('native completion is verified; missing closure is repaired only on a real merge', async () => {
  const f = fixture(); builder(f);
  f.issues.get(12).status = statuses['In review'];
  const pr = f.addPR('implement', 12);
  await reconcileIssue(f.ctx, 12, statuses);
  assert.equal(f.detail(12).state, 'open');
  pr.state = 'closed'; pr.merged_at = old;
  f.artifacts.set(7, 'archived');
  const done = await reconcileIssue(f.ctx, 12, statuses);
  assert.equal(done.issue.state, 'closed'); assert.equal(done.issue.status.name, 'Done');
  const count = f.calls.filter(c => c.method === 'PATCH').length;
  await reconcileIssue(f.ctx, 12, statuses);
  assert.equal(f.calls.filter(c => c.method === 'PATCH').length, count);
});

test('manual closure, cancellation and explicit reopening do not manufacture delivery', async () => {
  const f = fixture(); builder(f);
  f.issues.get(12).state = 'closed'; f.issues.get(12).state_reason = 'completed';
  f.issues.get(12).status = statuses.Done; f.issues.get(12).closed_at = now;
  await assert.rejects(verifyClosed(f.ctx, f.detail(12), 'implement', statuses), /merged/);
  f.issues.get(12).state_reason = 'not_planned';
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).canceled, true);
  f.issues.get(12).state = 'open';
  f.issues.get(12).status = statuses.Todo;
  f.addPR('implement', 12, { merged: true }); f.artifacts.set(7, 'archived');
  f.events.get(12).push({ event: 'reopened', created_at: now });
  await assert.rejects(reconcileIssue(f.ctx, 12, statuses), /Previously delivered/);
  assert.equal(f.detail(12).state, 'open');
});

test('status API that ignores writes cannot authorize an agent', async () => {
  const f = fixture(); builder(f); f.ignoreStatus();
  await assert.rejects(reconcileIssue(f.ctx, 12, statuses), /not applied/);
  assert.equal(f.detail(12).status.name, 'Backlog');
});

test('live gate refresh invalidates a prior success on a reopened prerequisite', async () => {
  const f = fixture(); builder(f);
  f.addPR('implement', 12);
  await reconcileAll(f.full);
  assert.equal(f.checks.at(-1).name, gateName);
  assert.equal(f.checks.at(-1).conclusion, 'success');
  assert.equal(f.detail(12).status.name, 'In review');
  f.issues.get(7).state = 'open';
  f.issues.get(7).status = statuses.Todo;
  f.events.get(7).push({ event: 'reopened', created_at: now });
  await reconcileAll(f.full);
  assert.equal(f.checks.at(-1).conclusion, 'failure');
  assert.match(f.checks.at(-1).output.summary, /dependency/);
  assert.equal(f.detail(12).status.name, 'In review');
  assert.equal(f.refs.size, 1);
});

test('missed/out-of-order events reconcile from current state, not the event payload', async () => {
  const f = fixture(); builder(f);
  await reconcileAll(f.full);
  assert.equal(f.detail(12).status.name, 'Todo');
  const pr = f.addPR('implement', 12);
  await reconcileAll({ ...f.full, targetIssue: 7 });
  assert.equal(f.detail(12).status.name, 'In review');
  assert.equal(f.checks.at(-1).conclusion, 'success');
  pr.draft = true;
  await reconcileAll({ ...f.full, targetIssue: 7 });
  assert.equal(f.detail(12).status.name, 'In progress');
  assert.equal(f.checks.at(-1).conclusion, 'failure');
  pr.draft = false;
  await reconcileAll(f.full);
  assert.equal(f.checks.at(-1).conclusion, 'success');
});

test('unsupported statuses or failed enumeration invalidate pending gates', async () => {
  const f = fixture(); builder(f); f.addPR('implement', 12);
  f.noStatuses();
  await assert.rejects(reconcileAll(f.full), /Preview unavailable/);
  assert.equal(f.checks.at(-1).conclusion, 'failure');
  const g = fixture(); builder(g); g.addPR('implement', 12);
  g.failWith((path, method) => method === 'LIST' && path.includes('/issues?state=open'));
  await assert.rejects(reconcileAll(g.full), /failure/);
  assert.equal(g.checks.at(-1).conclusion, 'failure');
});

test('base change or shared PR head cannot pass current authorization', async () => {
  const f = fixture(); builder(f);
  const pr = f.addPR('implement', 12);
  await reconcileIssue(f.ctx, 12, statuses);
  f.changeBase();
  await assert.rejects(verifyCurrentPR(f.ctx, pr, statuses), /Default branch changed/);
  const g = fixture(); builder(g); const first = g.addPR('implement', 12);
  g.issue(20, 'plan'); g.addPR('plan', 20, { headSha: first.head.sha });
  await reconcileAll(g.full);
  assert.equal(g.checks.length, 1);
  assert.equal(g.checks[0].conclusion, 'failure');
});

test('Git tree context resolves active and archived changes at one immutable base', async () => {
  const f = fixture(); builder(f);
  f.deliveredPlan(5, 'archived');
  const ctx = await createGitHubContext(f.full);
  assert.equal(await ctx.artifactState(7), 'active');
  assert.equal(await ctx.artifactState(5), 'archived');
  assert.equal(await ctx.artifactState(999), 'missing');
});


function classify(f, n, { type = 'Feature', priority = 'Medium', effort = 'Medium', risk = 'risk:low' } = {}) {
  const i = f.issues.get(n);
  i.type = { id: 3, name: type, is_enabled: true };
  f.fields.set(n, [f.field('Priority', priority), f.field('Effort', effort)]);
  i.labels.push({ name: risk });
  f.events.get(n).push({ id: 10000 + n, event: 'labeled', label: { name: risk }, created_at: old });
  return i;
}

const request = extra => ({ kind: 'plan', title: 'Improve workflow', body: '### Problem\n\nRepeated agent friction.\n\n### Outcome\n\nDeterministic startup.',
  type: 'Harness', priority: 'High', effort: 'Medium', risk: 'risk:low', rationale: 'Plan only.', ...extra });

test('native schema is verified without hardcoding account field IDs', () => {
  const def = (id, name, values) => ({ id, name, data_type: 'single_select',
    options: values.map((name, i) => ({ name, id: i + 1 })) });
  const definitions = [def(101, 'Priority', ['Urgent', 'High', 'Medium', 'Low']),
    def(102, 'Effort', ['High', 'Medium', 'Low'])];
  assert.deepEqual(policyFromDefinitions(definitions, 56), { legacyThroughIssue: 56, fieldIds: { Priority: 101, Effort: 102 } });
  assert.throws(() => policyFromDefinitions(definitions.slice(1), 56), /missing/);
  assert.throws(() => policyFromDefinitions([...definitions, definitions[0]], 56), /ambiguous/);
  assert.throws(() => policyFromDefinitions([def(101, 'Priority', ['High']), definitions[1]], 56), /canonical/);
  assert.throws(() => parseIntakePolicy({ legacyThroughIssue: -1 }), /cutoff/);
  assert.throws(() => parseIntakePolicy({ legacyThroughIssue: 0, fieldIds: { Priority: 1, Effort: 1 } }), /distinct/);
});

test('native intake validates all metadata before creation and stages before phase publication', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  for (const invalid of [{ priority: 'Critical' }, { type: 'Chore' }, { effort: 'Small' }, { risk: 'risk:medium' },
    { rationale: '' }, { select: 'yes' }, { blockers: [1, 1] }, { labels: ['plan'] }]) {
    await assert.rejects(intake(f.ctx, request(invalid), statuses));
  }
  assert.equal(f.calls.length, 0);
  const created = await intake(f.ctx, request(), statuses);
  const i = f.detail(created.number);
  assert.equal(i.status.name, 'Backlog');
  assert.deepEqual(i.labels.map(l => l.name).sort(), ['plan', 'risk:low']);
  assert.deepEqual(await verifyPhaseMetadata(f.ctx, i), { type: 'Harness', priority: 'High', effort: 'Medium', risk: 'risk:low' });
  const writes = f.calls.filter(c => c.method === 'POST');
  assert.deepEqual(writes.map(c => c.path), [prefix + '/issues', prefix + '/issues/' + i.number + '/issue-field-values',
    prefix + '/issues/' + i.number + '/labels']);
  assert.deepEqual(writes[0].body.labels, []);
  await assert.rejects(intake(f.ctx, request(), statuses), /duplicate/);
  assert.equal(f.issues.size, 1);
  const selected = await intake(f.ctx, request({ existingIssue: i.number, select: true }), statuses);
  assert.equal(selected.status, 'Todo');
  assert.equal(f.issues.size, 1);
});

test('ignored type and field writes cannot select or publish a phase; explicit resume repairs staged issue', async () => {
  for (const op of ['type', 'fields']) {
    const f = fixture(); f.policy.legacyThroughIssue = 0;
    f.ignoreWith((path, method, body) => op === 'type' ?
      (method === 'POST' && path === prefix + '/issues') || (method === 'PATCH' && !!body.type) :
      path.endsWith('/issue-field-values') && method === 'POST');
    await assert.rejects(intake(f.ctx, request({ select: true }), statuses), /native issue|native Priority|Native type/i);
    assert.equal(f.issues.size, 1);
    const i = [...f.issues.values()][0];
    assert.equal(i.status.name, 'Backlog');
    assert.equal(i.labels.length, 0);
    f.ignoreWith(() => false);
    await assert.rejects(intake(f.ctx, request({ select: true }), statuses), /duplicate/);
    const resumed = await intake(f.ctx, request({ existingIssue: i.number, select: true }), statuses);
    assert.equal(resumed.status, 'Todo');
    assert.equal(f.issues.size, 1);
  }
});

test('native parent and delivery blockers are distinct, reciprocal, and inherited by the handoff', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const parent = await intake(f.ctx, request({ kind: 'parent', title: 'Large harness initiative', risk: null, rationale: null }), statuses);
  assert.equal(f.detail(parent.number).labels.length, 0);
  const plan = await intake(f.ctx, request({ parent: parent.number, select: true }), statuses);
  await claim(f.ctx, 'plan', plan.number, statuses);
  f.pushPlan(plan.number);
  const handoff = await intake(f.ctx, request({ kind: 'implement', sourcePlan: plan.number, title: 'Build harness', risk: 'risk:normal' }), statuses);
  assert.equal(handoff.status, 'Backlog');
  assert.equal((await nativeParent(f.ctx, f.detail(handoff.number))).number, parent.number);
  assert.deepEqual(f.deps.get(handoff.number), [plan.number]);
  assert.deepEqual(f.deps.get(plan.number), []);
  await assert.rejects(intake(f.ctx, request({ kind: 'implement', sourcePlan: plan.number, title: 'Duplicate handoff', risk: 'risk:normal' }), statuses), /duplicate|already has/);
  const pr = f.addPR('plan', plan.number);
  f.issues.get(plan.number).status = statuses['In review'];
  assert.equal(await verifyHandoff({ ...f.ctx, phase: 'plan', number: plan.number, pr }), plan.number);
  f.parents.delete(handoff.number);
  await assert.rejects(verifyHandoff({ ...f.ctx, phase: 'plan', number: plan.number, pr }), /share their organizational parent/);
});

test('ignored hierarchy and dependency writes remain unactivated', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.issue(1, null); f.issue(2, 'implement');
  f.ignoreWith((path, method) => path.endsWith('/sub_issues') && method === 'POST');
  await assert.rejects(intake(f.ctx, request({ parent: 1, select: true }), statuses), /parent write/);
  assert.equal(f.detail(101).labels.length, 0);
  f.ignoreWith((path, method) => path.endsWith('/dependencies/blocked_by') && method === 'POST');
  await assert.rejects(intake(f.ctx, request({ title: 'Another plan', blockers: [2], select: true }), statuses), /blocker writes/);
  assert.equal(f.detail(102).labels.length, 0);
});

test('new manually created malformed work cannot be claimed or pass native phase gate', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.issue(7, 'plan', 'open', 'Todo'); classify(f, 7);
  f.fields.get(7).pop();
  await assert.rejects(claim(f.ctx, 'plan', 7, statuses), /Effort/);
  assert.equal(f.refs.size, 0);
  f.issue(12, 'implement'); classify(f, 12); f.dependency(12, 7);
  const pr = f.addPR('plan', 7);
  await assert.rejects(verifyHandoff({ ...f.ctx, phase: 'plan', number: 7, pr }), /Effort/);
  f.fields.get(7).push(f.field('Effort', 'Medium'));
  f.fields.get(12).pop();
  await assert.rejects(verifyHandoff({ ...f.ctx, phase: 'plan', number: 7, pr }), /Effort/);
});

test('new implementation readiness cannot be promoted without complete metadata', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 10; builder(f);
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'Backlog');
  classify(f, 12);
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'Todo');
  f.fields.get(12).pop();
  assert.equal((await reconcileIssue(f.ctx, 12, statuses)).issue.status.name, 'Backlog');
});

test('legacy missing fields default Medium only during migration, invalid present values still fail', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 10;
  f.issue(7, 'plan', 'open', 'Todo');
  assert.equal((await verifyPhaseMetadata(f.ctx, f.detail(7))).priority, 'Medium');
  f.fields.set(7, [f.field('Priority', 'Invalid')]);
  await assert.rejects(claim(f.ctx, 'plan', 7, statuses), /Invalid native Priority/);
  f.issue(11, 'plan', 'open', 'Todo');
  await assert.rejects(claim(f.ctx, 'plan', 11, statuses), /type/);
  assert.equal(f.refs.size, 0);
});

test('claim-next orders eligible work by priority, oldest creation, then issue number', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  for (const n of [10, 7, 9, 8, 6, 11]) f.issue(n, 'plan', 'open', 'Todo');
  classify(f, 10, { priority: 'Urgent' }); f.issue(99, 'implement'); f.dependency(10, 99);
  classify(f, 7, { priority: 'High' }); classify(f, 8, { priority: 'High' }); classify(f, 9, { priority: 'High' });
  classify(f, 6, { priority: 'Medium' });
  classify(f, 11, { priority: 'Urgent' }); f.refs.set('plan/issue-11', sha(11));
  f.issues.get(7).created_at = now;
  const result = await claimNext(f.ctx, 'plan', statuses);
  assert.deepEqual(result, { number: 8, phase: 'plan', branch: 'plan/issue-8', sha: baseSha });
  assert.equal(f.detail(10).status.name, 'Todo');
  assert.equal((await claimNext(f.ctx, 'plan', statuses)).number, 9);
});

test('claim-next skips invalid or held work, but API failures and uncertain writes do not try a second claim', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.issue(1, 'plan', 'open', 'Todo');
  f.issue(2, 'plan', 'open', 'Todo'); classify(f, 2, { priority: 'Urgent' });
  f.issues.get(2).labels.push({ name: 'do-not-merge' });
  assert.equal(await claimNext(f.ctx, 'plan', statuses), null);
  f.issue(3, 'plan', 'open', 'Todo'); classify(f, 3, { priority: 'High' });
  f.issue(4, 'plan', 'open', 'Todo'); classify(f, 4);
  f.failWith((path, method) => path.endsWith('/issues/3/issue-field-values') && method === 'LIST');
  await assert.rejects(claimNext(f.ctx, 'plan', statuses), /API failure|list failure/);
  assert.equal(f.refs.size, 0);
  f.failWith((path, method) => path.endsWith('/issues/3') && method === 'PATCH');
  await assert.rejects(claimNext(f.ctx, 'plan', statuses), /API failure/);
  assert.equal(f.refs.get('plan/issue-3'), baseSha);
  assert(!f.refs.has('plan/issue-4'));
});

test('concurrent priority dispatch preserves the exclusive claim', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.issue(7, 'plan', 'open', 'Todo'); classify(f, 7);
  const results = await Promise.allSettled([claimNext(f.ctx, 'plan', statuses), claimNext(f.ctx, 'plan', statuses)]);
  assert.equal(results.filter(r => r.status === 'fulfilled' && r.value?.number === 7).length, 1);
  assert.equal(f.refs.size, 1);
});

test('native field changes invalidate strict phase authorization even with valid risk', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.issue(7, 'plan', 'open', 'In review'); classify(f, 7);
  f.issue(12, 'implement'); classify(f, 12); f.dependency(12, 7);
  const pr = f.addPR('plan', 7);
  await reconcileAll(f.full);
  assert.equal(f.checks.at(-1).conclusion, 'success');
  f.fields.get(12).pop();
  await reconcileAll(f.full);
  assert.equal(f.checks.at(-1).conclusion, 'failure');
  assert.match(f.checks.at(-1).output.summary, /Effort/);
});


test('intake retries only reads when a successful blocker write has stale native counts', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.issue(7, 'implement');
  const actualApi = f.ctx.api;
  const delays = [];
  let posted = false, stale = true;
  f.ctx.api = async (path, req = {}) => {
    const value = await actualApi(path, req);
    if (path.endsWith('/dependencies/blocked_by') && req.method === 'POST') posted = true;
    if (posted && stale && path === prefix + '/issues/101' && (req.method ?? 'GET') === 'GET') {
      value.issue_dependencies_summary.total_blocked_by = 0;
    }
    return value;
  };
  const result = await intake(f.ctx, request({ blockers: [7], select: true }), statuses, {
    wait: async ms => { delays.push(ms); stale = false; },
  });
  assert.equal(result.status, 'Todo');
  assert.deepEqual(delays, [250]);
  assert.deepEqual(f.deps.get(result.number), [7]);
  assert.equal(f.calls.filter(c => c.method === 'POST' && c.path.endsWith('/dependencies/blocked_by')).length, 1);
});

test('native parent propagation is verified before phase publication without repeating the write', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const p = await intake(f.ctx, request({ kind: 'parent', risk: null, rationale: null }), statuses);
  const api = f.ctx.api;
  const delays = [];
  let posted = false, stale = true;
  f.ctx.api = async (path, req = {}) => {
    const value = await api(path, req);
    if (path.endsWith('/sub_issues') && req.method === 'POST') posted = true;
    if (posted && stale && path === prefix + '/issues/' + p.number && (req.method ?? 'GET') === 'GET') {
      value.sub_issues_summary.total = 0;
    }
    return value;
  };
  const result = await intake(f.ctx, request({ title: 'Child', parent: p.number, select: true }), statuses, {
    wait: async ms => { delays.push(ms); stale = false; },
  });
  assert.equal(result.status, 'Todo');
  assert.deepEqual(delays, [250]);
  assert.equal(f.calls.filter(c => c.method === 'POST' && c.path.endsWith('/sub_issues')).length, 1);
});

test('readback retry exhaustion retains a staged issue; ambiguous writes and conflicts are not retried', async () => {
  for (const kind of ['exhausted', 'ambiguous', 'conflict', 'read error']) {
    const f = fixture(); f.policy.legacyThroughIssue = 0;
    f.issue(7, 'implement'); f.issue(8, 'implement');
    const api = f.ctx.api;
    const delays = [];
    let posted = false;
    f.ctx.api = async (path, req = {}) => {
      const value = await api(path, req);
      if (path.endsWith('/dependencies/blocked_by') && req.method === 'POST') {
        posted = true;
        if (kind === 'ambiguous') throw error('Response lost after write', 503);
        if (kind === 'conflict') f.deps.get(101).push(8);
      }
      if (posted && path === prefix + '/issues/101' && (req.method ?? 'GET') === 'GET') {
        if (kind === 'exhausted') value.issue_dependencies_summary.total_blocked_by = 0;
        if (kind === 'read error') throw error('Native read failed', 403);
      }
      return value;
    };
    await assert.rejects(intake(f.ctx, request({ blockers: [7], select: true }), statuses, {
      wait: async ms => delays.push(ms),
    }), /resume explicitly/);
    assert.deepEqual(delays, kind === 'exhausted' ? [250, 500, 1000] : []);
    assert.deepEqual(f.detail(101).labels, []);
    assert.equal(f.detail(101).status.name, 'Backlog');
    assert.equal(f.calls.filter(c => c.method === 'POST' && c.path.endsWith('/dependencies/blocked_by')).length, 1);
  }
});

test('validate recognizes native organizational parent and verifies its children without phase or risk', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const p = await intake(f.ctx, request({ kind: 'parent', title: 'Initiative', risk: null, rationale: null }), statuses);
  const a = await intake(f.ctx, request({ parent: p.number }), statuses);
  assert.deepEqual(await validateIntakeIssue(f.ctx, p.number, statuses), {
    number: p.number, kind: 'parent', status: 'Backlog', type: 'Harness', priority: 'High', effort: 'Medium',
    risk: null, parent: null, blockers: [], children: [a.number],
  });
  const result = await validateIntakeIssue(f.ctx, a.number, statuses);
  assert.equal(result.kind, 'plan');
  assert.equal(result.risk, 'risk:low');
  assert.equal(result.parent, p.number);
  f.issues.get(p.number).labels.push({ name: 'risk:normal' });
  await assert.rejects(validateIntakeIssue(f.ctx, p.number, statuses), /phase risk/);
  f.issues.get(p.number).labels = [];
  f.issues.get(p.number).status = statuses.Todo;
  await assert.rejects(validateIntakeIssue(f.ctx, p.number, statuses), /Backlog/);
  f.issues.get(p.number).status = statuses.Backlog;
  f.fields.get(p.number).pop();
  await assert.rejects(validateIntakeIssue(f.ctx, p.number, statuses), /Effort/);
});

test('parent validation rejects staged executable work and former phase issues', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const p = await intake(f.ctx, request({ kind: 'parent', title: 'Initiative', risk: null, rationale: null }), statuses);
  const i = f.issues.get(p.number);
  i.body += '\n\n### Risk rationale\n\nScope';
  await assert.rejects(validateIntakeIssue(f.ctx, p.number, statuses), /Staged executable/);
  i.body = 'Organizational scope';
  f.events.get(p.number).push({ event: 'labeled', label: { name: 'plan' }, id: 123, created_at: old });
  await assert.rejects(validateIntakeIssue(f.ctx, p.number, statuses), /Previously executable/);
  f.events.get(p.number).length = 0;
  f.issue(7, 'implement'); f.dependency(p.number, 7);
  await assert.rejects(validateIntakeIssue(f.ctx, p.number, statuses), /execution blockers/);
});


test('implementation intake rejects missing, reserved, unchanged and incomplete remote plans before any handoff writes', async t => {
  for (const kind of ['not claimed', 'missing ref', 'reserved ref', 'unrelated commit',
    'unchanged revised plan', 'missing artifact', 'symlink artifact', 'required read failure', 'drifted ref']) {
    await t.test(kind, async () => {
      const f = fixture();
      f.policy.legacyThroughIssue = 0;
      const plan = await intake(f.ctx, request({ select: true }), statuses);
      if (kind !== 'not claimed') await claim(f.ctx, 'plan', plan.number, statuses);
      if (kind === 'missing ref') f.refs.delete(branchName('plan', plan.number));
      if (kind === 'unrelated commit') f.pushPlan(plan.number, { changed: false });
      if (kind === 'unchanged revised plan') {
        f.artifacts.set(plan.number, 'active');
        f.pushPlan(plan.number, { changed: false });
      }
      if (kind === 'missing artifact') f.pushPlan(plan.number, { missingFile: 'tasks.md' });
      if (kind === 'symlink artifact') f.pushPlan(plan.number, { badMode: 'proposal.md' });
      if (kind === 'required read failure') {
        f.pushPlan(plan.number);
        f.failWith((path, method) => path.includes('/git/commits/') && method === 'GET');
      }
      if (kind === 'drifted ref') {
        f.pushPlan(plan.number);
        const api = f.ctx.api;
        let reads = 0;
        f.ctx.api = async (path, req) => {
          if (path.endsWith('/git/ref/heads/' + branchName('plan', plan.number)) && ++reads === 2) {
            f.pushPlan(plan.number, { head: sha(90001) });
          }
          return api(path, req);
        };
      }
      const writes = f.calls.filter(c => ['POST','PATCH'].includes(c.method)).length;
      await assert.rejects(intake(f.ctx, request({ kind: 'implement', sourcePlan: plan.number,
        title: 'Deliver work', risk: 'risk:normal' }), statuses),
        /claimed before|checkpoint|Missing regular native artifact|API failure/);
      assert.equal(f.issues.size, 1);
      assert.equal(f.calls.filter(c => ['POST','PATCH'].includes(c.method)).length, writes);
    });
  }
});

test('pushed plan survives failed handoff and explicit recovery without duplicate creation or ref mutation', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const plan = await intake(f.ctx, request({ select: true }), statuses);
  await claim(f.ctx, 'plan', plan.number, statuses);
  const pushed = f.pushPlan(plan.number);
  const req = request({ kind: 'implement', sourcePlan: plan.number, title: 'Deliver durable plan', risk: 'risk:normal' });
  f.failWith((path, method) => method === 'POST' && path.endsWith('/dependencies/blocked_by'));
  await assert.rejects(intake(f.ctx, req, statuses), /resume explicitly/);
  const staged = [...f.issues.values()].find(i => i.number !== plan.number);
  assert(staged && staged.labels.length === 0);
  assert.equal(f.refs.get(branchName('plan', plan.number)), pushed);
  f.failWith(() => false);
  const resumed = await intake(f.ctx, { ...req, existingIssue: staged.number }, statuses);
  assert.equal(resumed.number, staged.number);
  assert.equal(f.issues.size, 2);
  assert.equal(f.refs.get(branchName('plan', plan.number)), pushed);
  assert.equal(f.calls.filter(c => c.method === 'POST' && c.path === prefix + '/issues').length, 2);
  assert.deepEqual(f.deps.get(staged.number), [plan.number]);
});

test('a verified merged active plan permits only explicit exact existing handoff recovery', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const plan = await intake(f.ctx, request({ select: true }), statuses);
  await claim(f.ctx, 'plan', plan.number, statuses);
  f.pushPlan(plan.number);
  const req = request({ kind: 'implement', sourcePlan: plan.number, title: 'Deliver work', risk: 'risk:normal' });
  const child = await intake(f.ctx, req, statuses);
  const source = f.issues.get(plan.number);
  Object.assign(source, { state: 'closed', state_reason: 'completed', status: statuses.Done, closed_at: now });
  f.addPR('plan', plan.number, { merged: true });
  f.artifacts.set(plan.number, 'active');
  f.refs.delete(branchName('plan', plan.number));
  assert.equal((await intake(f.ctx, { ...req, existingIssue: child.number }, statuses)).number, child.number);
  f.artifacts.set(plan.number, 'archived');
  await assert.rejects(intake(f.ctx, { ...req, existingIssue: child.number }, statuses), /merged active plan/);
  f.artifacts.set(plan.number, 'active');
  f.prs.delete(plan.number + 1000);
  await assert.rejects(intake(f.ctx, { ...req, existingIssue: child.number }, statuses), /merged/);
  f.issues.get(child.number).state = 'closed';
  f.addPR('plan', plan.number, { merged: true });
  await assert.rejects(intake(f.ctx, { ...req, title: 'Another implementation' }, statuses), /closed source plan/);
  assert.equal(f.issues.size, 2);
});


test('unauthorized labels block intake resume and validation before further writes', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const created = await intake(f.ctx, request(), statuses);
  f.issues.get(created.number).labels.push({ name: 'urgent' });
  const before = f.calls.filter(c => ['POST', 'PATCH'].includes(c.method)).length;
  await assert.rejects(validateIntakeIssue(f.ctx, created.number, statuses), /Unknown or noncanonical labels/);
  await assert.rejects(intake(f.ctx, request({ existingIssue: created.number, select: true }), statuses), /Unknown or noncanonical labels/);
  assert.equal(f.calls.filter(c => ['POST', 'PATCH'].includes(c.method)).length, before);
});

test('open legacy and current phase issues with extra labels cannot be claimed', async () => {
  for (const cutoff of [0, 10000]) {
    const f = fixture(); f.policy.legacyThroughIssue = cutoff;
    f.issue(7, 'plan', 'open', 'Todo'); classify(f, 7);
    f.issues.get(7).labels.push({ name: 'bug' });
    await assert.rejects(claim(f.ctx, 'plan', 7, statuses), /Unknown or noncanonical labels/);
    assert.equal(await claimNext(f.ctx, 'plan', statuses), null);
    assert.equal(f.refs.size, 0);
    f.issues.get(7).labels.pop();
    assert.equal((await claimNext(f.ctx, 'plan', statuses)).number, 7);
  }
});

test('unknown labels on the source, child or PR invalidate the trusted gate even after success', async t => {
  for (const target of ['plan', 'child', 'pr']) await t.test(target, async () => {
    const f = fixture(); f.policy.legacyThroughIssue = 0;
    f.issue(7, 'plan', 'open', 'In review'); classify(f, 7);
    f.issue(12, 'implement'); classify(f, 12); f.dependency(12, 7);
    const pr = f.addPR('plan', 7);
    pr.labels.push({ name: 'risk:low' });
    await reconcileAll(f.full);
    assert.equal(f.checks.at(-1).conclusion, 'success');
    const item = target === 'pr' ? pr : f.issues.get(target === 'plan' ? 7 : 12);
    item.labels.push({ name: 'arbitrary-label' });
    await assert.rejects(verifyHandoff({ ...f.ctx, phase: 'plan', number: 7, pr }), /Unknown or noncanonical labels/);
    try { await reconcileAll(f.full); } catch (error) {
      assert.match(error.message, /Unknown or noncanonical labels/);
    }
    assert.equal(f.checks.at(-1).conclusion, 'failure');
    item.labels.pop();
    await reconcileAll(f.full);
    assert.equal(f.checks.at(-1).conclusion, 'success');
  });
});

test('all closed dependencies preserve historical labels; reopening restores strict membership', async () => {
  const f = fixture(); builder(f);
  f.issues.get(7).labels.push({ name: 'agent: claude-code', archived_at: now });
  for (const cutoff of [0, 10000]) {
    f.policy.legacyThroughIssue = cutoff;
    assert.equal(await prerequisites(f.ctx, f.detail(12), 'implement'), 7);
    assert.equal((await readIssue(f.ctx, 7)).labels.at(-1).name, 'agent: claude-code');
  }
  f.issues.get(7).state = 'open';
  await assert.rejects(readIssue(f.ctx, 7), /Unknown or noncanonical labels/);
  await assert.rejects(prerequisites(f.ctx, f.detail(12), 'implement'), /Unknown or noncanonical labels/);
  f.issues.get(7).state = 'closed';
  f.prs.delete(1007);
  await assert.rejects(prerequisites(f.ctx, f.detail(12), 'implement'), /No unambiguous merged/);
});

test('closed plain and canceled issues above cutoff no longer break lifecycle sweeps', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 56;
  for (const [number, reason] of [[92, 'completed'], [94, 'completed'], [95, 'not_planned']]) {
    const i = f.issue(number, null, 'closed', 'Done', reason);
    i.labels.push({ name: 'agent: claude-code' });
    assert.equal((await reconcileIssue(f.ctx, number, statuses)).phase, null);
    assert.equal((await reconcileAll({ ...f.full, targetIssue: number })).issues, 1);
    i.state = 'open';
    await assert.rejects(reconcileIssue(f.ctx, number, statuses), /Unknown or noncanonical labels/);
    i.state = 'closed';
  }
});

test('closed parents preserve historical labels while reopened parents and incompatible hierarchy fail', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const parent = f.issue(90, null, 'closed', 'Done', 'completed');
  parent.labels.push({ name: 'agent: claude-code' });
  f.issue(91, 'plan'); f.parents.set(91, 90);
  assert.equal((await nativeParent(f.ctx, f.detail(91))).number, 90);
  parent.state = 'open';
  await assert.rejects(nativeParent(f.ctx, f.detail(91)), /Unknown or noncanonical labels/);
  parent.state = 'closed';
  parent.labels.push({ name: 'plan' });
  await assert.rejects(nativeParent(f.ctx, f.detail(91)), /without phase labels/);
});

test('technical handoff delegates PR labels but trusted handoff still rejects unknown PR labels', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.issue(7, 'plan', 'open', 'In review'); classify(f, 7);
  f.issue(12, 'implement'); classify(f, 12); f.dependency(12, 7);
  const pr = f.addPR('plan', 7);
  pr.labels.push({ name: 'risk:low' }, { name: 'agent: claude-code', archived_at: now });
  const ctx = { ...f.ctx, phase: 'plan', number: 7, pr };
  await assert.rejects(verifyHandoff(ctx), /Unknown or noncanonical labels/);
  assert.equal(await verifyHandoff(ctx, { checkPRLabels: false }), 7);
  await reconcileAll(f.full).catch(() => {});
  assert.equal(f.checks.at(-1).conclusion, 'failure');
});

const taskRequest = extra => request({ kind: 'task', type: 'Task', title: 'Upgrade shared workflow',
  risk: null, rationale: null, ...extra });

test('native maintenance task intake verifies type and fields, resumes exactly, never dispatches, and supports native closure', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const req = taskRequest();
  const created = await intake(f.ctx, req, statuses);
  const i = f.detail(created.number);
  assert.equal(i.title, 'Task: Upgrade shared workflow');
  assert.match(i.body, /^### Maintenance task\n\n/);
  assert.deepEqual(i.labels, []);
  assert.equal(i.type.name, 'Task');
  assert.equal(created.kind, 'task');
  assert.equal(created.status, 'Backlog');
  assert.deepEqual(await validateIntakeIssue(f.ctx, i.number, statuses), {
    number: i.number, kind: 'task', status: 'Backlog', type: 'Task', priority: 'High', effort: 'Medium',
    risk: null, parent: null, blockers: [], children: [],
  });
  const resumed = await intake(f.ctx, { ...req, existingIssue: i.number }, statuses);
  assert.equal(resumed.number, i.number);
  assert.equal(f.issues.size, 1);
  assert.equal(await claimNext(f.ctx, 'plan', statuses), null);
  assert.equal(await claimNext(f.ctx, 'implement', statuses), null);
  await assert.rejects(claim(f.ctx, 'plan', i.number, statuses), /phase does not match/);
  // Model GitHub's native closing reference completing a reviewed maintenance
  // PR. The workflow does not manufacture closure or create a phase branch.
  const pr = f.addPR('maintenance', i.number, { merged: true });
  assert.equal(pr.body, 'Closes #' + i.number);
  Object.assign(f.issues.get(i.number), { state: 'closed', state_reason: 'completed', status: statuses.Done, closed_at: now });
  const done = await reconcileIssue(f.ctx, i.number, statuses);
  assert.equal(done.phase, null);
  assert.equal(done.issue.state, 'closed');
  assert.equal(done.issue.status.name, 'Done');
  assert.equal(f.refs.size, 0);
});

test('maintenance task rejects invalid request shapes before any writes', async () => {
  const f = fixture();
  for (const invalid of [{ type: 'Feature' }, { risk: 'risk:low', rationale: 'Low' }, { select: true },
    { parent: 8 }, { blockers: [8] }, { sourcePlan: 8 }, { body: '### Maintenance task\n\nForged marker' }]) {
    await assert.rejects(intake(f.ctx, taskRequest(invalid), statuses));
  }
  assert.equal(f.calls.length, 0);
});

test('maintenance task cannot be resumed with a conflicting phase, labels, history, claims, hierarchy or metadata', async t => {
  const cases = [
    ['phase', (f, n) => f.issues.get(n).labels.push({ name: 'plan' }), /phase label/],
    ['extra label', (f, n) => f.issues.get(n).labels.push({ name: 'bug' }), /Unknown or noncanonical labels/],
    ['risk history', (f, n) => f.events.get(n).push({ event: 'unlabeled', label: { name: 'risk:low' } }), /Previously executable/],
    ['phase claim', (f, n) => f.refs.set(branchName('plan', n), baseSha), /Existing phase claim or PR/],
    ['phase PR', (f, n) => f.addPR('implement', n, { merged: true }), /Existing phase claim or PR/],
    ['child', (f, n) => { f.issue(9, null); f.parents.set(9, n); }, /parent, children or execution relationships/],
    ['blocker', (f, n) => { f.issue(9, 'implement'); f.deps.set(n, [9]); }, /parent, children or execution relationships/],
    ['native type', (f, n) => { f.issues.get(n).type.name = 'Bug'; }, /Native type write was ignored or conflicts/],
    ['priority', (f, n) => { f.fields.set(n, [f.field('Priority', 'Low'), f.field('Effort', 'Medium')]); }, /Existing Priority differs/],
    ['manual progress', (f, n) => { f.issues.get(n).status = statuses.Todo; }, /not staged in Backlog/],
  ];
  for (const [name, mutate, diagnostic] of cases) await t.test(name, async () => {
    const f = fixture(); f.policy.legacyThroughIssue = 0;
    const created = await intake(f.ctx, taskRequest(), statuses);
    mutate(f, created.number);
    const before = f.calls.filter(c => ['POST','PATCH'].includes(c.method)).length;
    await assert.rejects(intake(f.ctx, taskRequest({ existingIssue: created.number }), statuses), diagnostic);
    assert.equal(f.calls.filter(c => ['POST','PATCH'].includes(c.method)).length, before);
  });
});

test('maintenance task cannot be an organizational parent or phase candidate', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const task = await intake(f.ctx, taskRequest(), statuses);
  await assert.rejects(intake(f.ctx, request({ parent: task.number }), statuses), /organizational parent/);
  const issue = f.issues.get(task.number);
  issue.labels.push({ name: 'plan' }, { name: 'risk:low' });
  issue.status = statuses.Todo;
  assert.equal(await claimNext(f.ctx, 'plan', statuses), null);
  await assert.rejects(validateIntakeIssue(f.ctx, task.number, statuses), /Maintenance task cannot carry a phase label/);
  assert.equal(f.refs.size, 0);
});


test('native pins exclude both phase claims and priority selection, with no standing label', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.issue(7, 'plan', 'open', 'Todo'); classify(f, 7, { priority: 'Urgent' });
  f.issue(8, 'plan', 'open', 'Todo'); classify(f, 8, { priority: 'Low' });
  f.pinned.add(7);
  assert.deepEqual([...await pinnedIssueNumbers(f.ctx)], [7]);
  await assert.rejects(claim(f.ctx, 'plan', 7, statuses), /Pinned issue/);
  assert.equal(f.refs.size, 0);
  assert.equal((await claimNext(f.ctx, 'plan', statuses)).number, 8);
  assert.equal(await claimNext(f.ctx, 'plan', statuses), null);
  f.pinned.delete(7);
  assert.equal((await claimNext(f.ctx, 'plan', statuses)).number, 7);
  const g = fixture(); builder(g); g.issues.get(12).status = statuses.Todo;
  g.pinned.add(12);
  await assert.rejects(claim(g.ctx, 'implement', 12, statuses), /Pinned issue/);
  assert.equal(await claimNext(g.ctx, 'implement', statuses), null);
});

test('missing, inaccessible or incomplete native pin data fails closed before dispatch', async () => {
  const f = fixture(); f.issue(7, 'plan', 'open', 'Todo');
  const good = await f.ctx.graphql('pinnedIssues', { owner: 'example', name: 'project' });
  for (const graphql of [
    undefined,
    async () => { throw Error('Pin API failed'); },
    async () => ({ repository: { nameWithOwner: repo, pinnedIssues: null } }),
    async () => ({ repository: { ...good.repository, nameWithOwner: 'other/repo' } }),
    async () => ({ repository: { ...good.repository, pinnedIssues: { totalCount: 1, nodes: [], pageInfo: { hasNextPage: false } } } }),
    async () => ({ repository: { ...good.repository, pinnedIssues: { totalCount: 0, nodes: [], pageInfo: { hasNextPage: true } } } }),
  ]) {
    const ctx = { ...f.ctx, graphql };
    await assert.rejects(claimNext(ctx, 'plan', statuses));
    await assert.rejects(claim(ctx, 'plan', 7, statuses));
  }
  assert.equal(f.refs.size, 0);
});

test('pin race after branch creation stops dispatch without deleting or duplicating the reservation', async () => {
  const f = fixture(); f.issue(7, 'plan', 'open', 'Todo');
  const api = f.ctx.api;
  f.ctx.api = async (path, request) => {
    const value = await api(path, request);
    if (path === prefix + '/git/refs' && request?.method === 'POST') f.pinned.add(7);
    return value;
  };
  await assert.rejects(claim(f.ctx, 'plan', 7, statuses), /Pinned issue/);
  assert(f.refs.has(branchName('plan', 7)));
  assert.equal(await claimNext(f.ctx, 'plan', statuses), null);
});


test('main health incident is reserved for the trusted reporter and cannot be dispatched or reused as an organizational parent', async () => {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  const issue = f.issue(90, null);
  issue.title = 'main is red';
  issue.body = mainHealthMarker + '\n\nIncident evidence.';
  await assert.rejects(validateIntakeIssue(f.ctx, 90, statuses), /managed by the trusted reporter/);
  await assert.rejects(intake(f.ctx, request({ parent: 90 }), statuses), /organizational parent/);
  await assert.rejects(intake(f.ctx, request({ title: 'main is red' }), statuses), /title is reserved/);
  await assert.rejects(intake(f.ctx, request({ body: issue.body }), statuses), /marker is reserved/);
  issue.labels.push({ name: 'plan' });
  issue.status = statuses.Todo;
  assert.equal(await claimNext(f.ctx, 'plan', statuses), null);
  await assert.rejects(claim(f.ctx, 'plan', 90, statuses), /Managed operational incident cannot carry a phase label/);
  assert.equal(f.refs.size, 0);
});


test('canonical task PR requires verified native task, exact closing link, and no former phase', async t => {
  for (const bad of [null,'kind','field','phase-history','extra-link','closing-keyword','closed']) await t.test(bad ?? 'valid', async () => {
    const f=fixture();f.policy.legacyThroughIssue=0;
    const created=await intake(f.ctx,taskRequest(),statuses);
    const n=created.number, pr=f.addPR('task',n);
    const identity=verifyPRIdentity(pr,repo);
    if(bad==='kind')f.issues.get(n).body='Ordinary issue';
    if(bad==='field')f.fields.get(n).pop();
    if(bad==='phase-history')f.events.get(n).push({event:'unlabeled',label:{name:'plan'}});
    if(bad==='extra-link')f.links.get(pr.number).push({id:'EXTRA',number:99,repository:{nameWithOwner:repo}});
    if(bad==='closing-keyword')f.messages.set(pr.number,[{commit:{message:'Fixes #99'}}]);
    if(bad==='closed')f.issues.get(n).state='closed';
    if(bad)await assert.rejects(verifyLinkedWork(f.ctx,pr,identity));
    else assert.equal((await verifyLinkedWork(f.ctx,pr,identity)).number,n);
  });
});

test('fleet incident marker cannot be forged through intake or dispatched as phase work',async()=>{
  const f=fixture();f.policy.legacyThroughIssue=0;
  const i=f.issue(90,null);i.title='Fleet drift: example/project';i.body='<!-- openspec-workflow:fleet-drift:example/project -->\n\nDrift.';
  await assert.rejects(intake(f.ctx,request({body:i.body}),statuses),/marker is reserved/);
  await assert.rejects(intake(f.ctx,request({title:i.title}),statuses),/title is reserved/);
  await assert.rejects(validateIntakeIssue(f.ctx,90,statuses),/managed by the trusted reporter/);
  i.labels.push({name:'plan'});i.status=statuses.Todo;
  assert.equal(await claimNext(f.ctx,'plan',statuses),null);
  await assert.rejects(claim(f.ctx,'plan',90,statuses),/operational incident/);
});

// ---- Request-count model (design D6) ----

// Anonymized lifecycle trace for one benchmark hour (170 runs):
// [offset seconds, event kind, item index or null, item has a phase PR].
// mapping display titles and phase head branches to items in order of first appearance.
const peakTrace = [[1263,"issue",0,false],[1263,"issue",0,false],[1263,"issue",0,false],[1265,"issue",0,false],[1266,"issue",0,false],[1314,"issue",1,true],[1315,"issue",1,true],[1315,"issue",1,true],[1318,"issue",1,true],[1318,"issue",1,true],[1329,"issue",1,true],[1330,"issue",1,true],[1337,"issue",1,true],[1344,"issue",2,true],[1345,"issue",2,true],[1346,"issue",2,true],[1347,"issue",2,true],[1348,"issue",2,true],[1359,"issue",2,true],[1359,"issue",2,true],[1366,"issue",2,true],[1373,"issue",3,true],[1374,"issue",3,true],[1375,"issue",3,true],[1376,"issue",3,true],[1377,"issue",3,true],[1387,"issue",3,true],[1387,"issue",3,true],[1396,"issue",3,true],[1404,"issue",4,false],[1404,"issue",4,false],[1404,"issue",4,false],[1407,"issue",4,false],[1407,"issue",4,false],[1419,"issue",4,false],[1419,"issue",4,false],[1430,"issue",5,false],[1430,"issue",5,false],[1431,"issue",5,false],[1433,"issue",5,false],[1433,"issue",5,false],[1445,"issue",5,false],[1445,"issue",5,false],[1456,"issue",6,false],[1456,"issue",6,false],[1457,"issue",6,false],[1459,"issue",6,false],[1460,"issue",6,false],[1470,"issue",6,false],[1470,"issue",6,false],[1480,"issue",7,false],[1481,"issue",7,false],[1481,"issue",7,false],[1484,"issue",7,false],[1484,"issue",7,false],[1495,"issue",7,false],[1495,"issue",7,false],[1563,"issue",8,false],[1563,"issue",8,false],[1569,"issue",9,false],[1569,"issue",9,false],[1575,"issue",10,false],[1575,"issue",10,false],[1580,"issue",11,false],[1580,"issue",11,false],[1586,"issue",12,false],[1586,"issue",12,false],[1592,"issue",13,false],[1592,"issue",13,false],[1597,"issue",14,false],[1598,"issue",14,false],[1604,"issue",15,false],[1604,"issue",15,false],[1609,"issue",16,false],[1609,"issue",16,false],[1614,"issue",17,false],[1614,"issue",17,false],[1619,"issue",18,false],[1619,"issue",18,false],[1625,"issue",19,false],[1625,"issue",19,false],[1757,"issue",1,true],[1784,"issue",3,true],[1895,"issue",2,true],[2044,"issue",20,false],[2044,"issue",20,false],[2044,"issue",20,false],[2046,"issue",20,false],[2046,"issue",20,false],[2062,"issue",20,false],[2063,"issue",20,false],[2065,"issue",21,false],[2065,"issue",21,false],[2067,"issue",21,false],[2068,"issue",21,false],[2068,"issue",21,false],[2084,"issue",21,false],[2084,"issue",21,false],[2092,"pr",1,true],[2093,"issue",1,true],[2096,"pr",1,true],[2117,"pr",2,true],[2117,"issue",2,true],[2120,"pr",2,true],[2235,"issue",22,false],[2235,"issue",22,false],[2236,"issue",22,false],[2238,"issue",22,false],[2239,"issue",22,false],[2257,"issue",22,false],[2257,"issue",22,false],[2300,"pr",3,true],[2301,"issue",3,true],[2304,"pr",3,true],[3092,"issue",23,false],[3092,"issue",23,false],[3093,"issue",23,false],[3095,"issue",23,false],[3095,"issue",23,false],[3100,"push",null,false],[3100,"pr",3,true],[3101,"issue",3,true],[3101,"issue",3,true],[3110,"issue",24,false],[3111,"issue",24,false],[3112,"issue",24,false],[3113,"issue",24,false],[3113,"issue",24,false],[3122,"pr",2,true],[3126,"issue",24,false],[3126,"issue",24,false],[3133,"issue",24,false],[3140,"issue",25,false],[3141,"issue",25,false],[3141,"issue",25,false],[3144,"issue",25,false],[3144,"issue",25,false],[3156,"issue",25,false],[3156,"issue",25,false],[3164,"issue",25,false],[3172,"issue",26,false],[3173,"issue",26,false],[3173,"issue",26,false],[3176,"issue",26,false],[3176,"issue",26,false],[3187,"issue",26,false],[3187,"issue",26,false],[3196,"issue",26,false],[3204,"issue",27,false],[3204,"issue",27,false],[3206,"issue",27,false],[3208,"issue",27,false],[3208,"issue",27,false],[3219,"issue",27,false],[3219,"issue",27,false],[3226,"issue",27,false],[3230,"pr",2,true],[3230,"push",null,false],[3231,"issue",2,true],[3231,"issue",2,true],[3237,"pr",1,true],[3262,"issue",23,false],[3262,"issue",23,false],[3270,"issue",23,false],[3378,"pr",1,true],[3456,"issue",24,false],[3536,"push",null,false],[3536,"pr",1,true],[3537,"issue",1,true],[3537,"issue",1,true]];
const hourStart = Date.parse('2026-12-13T23:00:00Z');
const iso = ms => new Date(ms).toISOString();

// Open plans 1..P, open implementations 1001.. and R open phase PRs: half on
// plans with a child, half on implementations of delivered plans. All valid,
// new-style issues, so every gate runs its full verification.
function modelRepo(P, I, R) {
  const f = fixture(); f.policy.legacyThroughIssue = 0;
  f.clock.ms = hourStart - 24 * 3600_000;
  const planPRs = Math.ceil(R / 2), implPRs = R - planPRs;
  assert(I >= planPRs + implPRs && P >= planPRs);
  const withPR = [], withoutPR = [];
  let impl = 1000, pr = 5000;
  for (let n = 1; n <= P; n++) { f.issue(n, 'plan', 'open', n <= planPRs ? 'In review' : 'Backlog'); classify(f, n); }
  for (let n = 1; n <= planPRs; n++) {
    f.issue(++impl, 'implement'); classify(f, impl); f.dependency(impl, n);
    f.refs.set(branchName('plan', n), sha(n)); f.addPR('plan', n, { number: ++pr }); withPR.push(n);
  }
  for (let k = 1; k <= implPRs; k++) {
    const plan = 3000 + k; f.deliveredPlan(plan); classify(f, plan);
    f.issue(++impl, 'implement', 'open', 'In review'); classify(f, impl); f.dependency(impl, plan);
    f.refs.set(branchName('implement', impl), sha(impl));
    f.addPR('implement', impl, { number: ++pr }); withPR.push(impl);
  }
  for (let n = planPRs + 1; impl < 1000 + I; n++) { f.issue(++impl, 'implement'); classify(f, impl); f.dependency(impl, n); }
  // Items without a PR in the trace were mostly new intake work: plans without
  // a child or PR. Later items fall back to implementation issues.
  for (let n = P; n > planPRs; n--) withoutPR.push(n);
  for (let n = 1000 + I; n > 1000; n--) withoutPR.push(n);
  const prOf = n => [...f.prs.values()].find(p => p.state === 'open' && phaseNumberOf(p) === n);
  return { f, withPR, withoutPR, prOf };
}
const phaseNumberOf = pr => Number(/issue-(\d+)$/.exec(pr.head.ref)[1]);

function counted(f, from) {
  const calls = f.calls.slice(from);
  const token = calls.filter(c => ['POST', 'PATCH'].includes(c.method) || c.path.includes('/actions/')).length;
  return { read: calls.length - token, token };
}

async function primed(f, options = {}) {
  await reconcileAll({ ...f.full, localObjects: f.gitObject, now: f.clock.ms, ...options });
  f.runs.push({ conclusion: 'success', event: 'schedule', run_started_at: iso(f.clock.ms), created_at: iso(f.clock.ms) });
}

// Replay with one running and one pending run (a newer pending run replaces
// the older, which ends cancelled) and a fixed run duration.
async function replayPeak({ duration = 20_000, memo = true, local = true } = {}) {
  const { f, withPR, withoutPR, prOf } = modelRepo(48, 26, 18);
  f.clock.ms = hourStart - 10 * 60_000;
  await primed(f, { memo, localObjects: local ? f.gitObject : null });
  assert(f.checks.length === 18 && f.checks.every(c => c.conclusion === 'success'), 'Model repository must be valid.');
  const start = f.calls.length, graphqlStart = f.graphqlCalls();
  const items = new Map();
  const itemOf = (index, hasPR) => {
    if (!items.has(index)) {
      const pool = hasPR ? withPR : withoutPR;
      items.set(index, pool[[...items.entries()].filter(([, v]) => (hasPR ? withPR : withoutPR).includes(v)).length % pool.length]);
    }
    return items.get(index);
  };
  const events = peakTrace.map(([offset, kind, index, hasPR]) => {
    const at = hourStart + offset * 1000;
    if (kind === 'push') return { at, kind };
    const issue = itemOf(index, hasPR);
    return { at, kind, issue, pr: kind === 'pr' ? prOf(issue)?.number : undefined };
  });
  let applied = 0, busyUntil = -Infinity, pending = null, executed = 0;
  const apply = until => {
    for (; applied < events.length && events[applied].at <= until; applied++) {
      const e = events[applied];
      f.clock.ms = e.at;
      if (e.kind === 'issue') f.issues.get(e.issue).updated_at = f.stamp();
      if (e.kind === 'pr' && e.pr) f.prs.get(e.pr).updated_at = f.stamp();
    }
  };
  const run = async e => {
    apply(e.start);
    f.clock.ms = e.start;
    const event = e.kind === 'push' ? {} : e.kind === 'pr' ? { issue: e.issue, pr: e.pr } : { issue: e.issue };
    const result = await reconcileAll({ ...f.full, mode: 'event', event, now: e.start, memo, localObjects: local ? f.gitObject : null });
    assert.equal(result.rateLimited, null);
    f.runs.push({ conclusion: 'success', event: e.kind, run_started_at: iso(e.start), created_at: iso(e.at) });
    busyUntil = e.start + duration; executed++;
  };
  for (const e of events) {
    while (pending && busyUntil <= e.at) { const next = pending; pending = null; await run({ ...next, start: Math.max(busyUntil, next.at) }); }
    if (!pending && busyUntil <= e.at) await run({ ...e, start: e.at });
    else {
      if (pending) f.runs.push({ conclusion: 'cancelled', event: pending.kind === 'pr' ? 'pull_request_target' : 'issues',
        head_branch: pending.kind === 'pr' ? branchName(f.issues.get(pending.issue).labels[0].name, pending.issue) : 'main',
        run_started_at: iso(pending.at), created_at: iso(pending.at) });
      pending = e;
    }
  }
  if (pending) await run({ ...pending, start: Math.max(busyUntil, pending.at) });
  const peak = { ...counted(f, start), graphql: f.graphqlCalls() - graphqlStart, executed };
  const before = f.calls.length;
  f.clock.ms = hourStart + 3600_000;
  await reconcileAll({ ...f.full, now: f.clock.ms, memo, localObjects: local ? f.gitObject : null });
  return { peak, sweep: counted(f, before) };
}

test('request-count model: the measured 170-run peak hour stays under 25% of the read budget', async () => {
  const { peak, sweep } = await replayPeak();
  console.log('peak model: ' + JSON.stringify({ ...peak, readShare: (peak.read / 5000 * 100).toFixed(1) + '%',
    tokenShare: (peak.token / 1000 * 100).toFixed(1) + '%', sweep, withSweep: peak.read + sweep.read }));
  assert(peak.read < 1250, 'Peak hour uses ' + peak.read + ' read-token requests (>= 25% of 5,000).');
  assert(peak.token < 250, 'Peak hour uses ' + peak.token + ' GITHUB_TOKEN requests (>= 25% of 1,000).');
  assert(peak.read + sweep.read < 2000, 'Peak hour plus one full sweep uses ' + (peak.read + sweep.read) + ' reads.');
});

test('request-count model: without the read memo or local Git objects the peak misses the budget', async () => {
  const noMemo = await replayPeak({ memo: false });
  const noLocal = await replayPeak({ local: false });
  console.log('peak model without memo: ' + noMemo.peak.read + ' reads; without local objects: ' + noLocal.peak.read + ' reads');
  assert(noMemo.peak.read >= 1250, 'The memo is required by the arithmetic.');
  assert(noLocal.peak.read >= 1250, 'Local Git objects are required by the arithmetic.');
});

async function oneEventRun(P, I, R, mode = 'event') {
  const { f } = modelRepo(P, I, R);
  f.clock.ms = hourStart;
  await primed(f);
  // A later quiet successful run bounds the watermark after the priming writes.
  f.clock.ms += 5 * 60_000;
  f.runs.push({ conclusion: 'success', event: 'issues', run_started_at: iso(f.clock.ms), created_at: iso(f.clock.ms) });
  f.clock.ms += 5 * 60_000;
  f.issues.get(1).updated_at = f.stamp();
  const before = f.calls.length;
  const result = await reconcileAll({ ...f.full, mode, event: { issue: 1 }, now: f.clock.ms, localObjects: f.gitObject });
  return { ...counted(f, before), result, gate: f.checks.at(-1) };
}

test('request-count model: one event run costs the same for 5/5/2 and 200/200/40 open items', async () => {
  const small = await oneEventRun(5, 5, 2), large = await oneEventRun(200, 200, 40);
  console.log('one event run: ' + JSON.stringify({ small: [small.read, small.token], large: [large.read, large.token] }));
  assert.deepEqual([large.read, large.token], [small.read, small.token]);
  assert.equal(small.result.scope, 'event');
  assert.equal(large.gate.conclusion, 'success');
  // A full sweep as the event run grows with the repository.
  const fullSmall = await oneEventRun(5, 5, 2, 'full'), fullLarge = await oneEventRun(200, 200, 40, 'full');
  assert(fullLarge.read > 10 * fullSmall.read / 2 && fullLarge.read !== fullSmall.read);
});

// ---- Rate-limit-aware GitHub client (design D4, D5) ----

function fakeFetch(handler) {
  const seen = [];
  const fetch = async (url, init = {}) => {
    seen.push({ url, method: init.method ?? 'GET', auth: init.headers?.Authorization });
    const { status = 200, headers = {}, body = {} } = handler(url, init) ?? {};
    return new Response(JSON.stringify(body), { status, headers });
  };
  return { fetch, seen };
}
const later = Math.floor(Date.now() / 1000) + 600;
const rate = (remaining, extra = {}) => ({ 'x-ratelimit-limit': '5000', 'x-ratelimit-used': String(5000 - remaining),
  'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(later), 'x-ratelimit-resource': 'core', ...extra });

test('client classifies primary, secondary and GraphQL rate limits; other 403s fail closed with headers', async () => {
  const cases = [
    [{ status: 403, headers: rate(0) }, 'primary', later * 1000],
    [{ status: 429, headers: rate(0) }, 'primary', later * 1000],
    [{ status: 403, headers: { ...rate(12), 'retry-after': '120' } }, 'secondary', 120_000],
    [{ status: 429, headers: { ...rate(12), 'retry-after': '5' } }, 'secondary', 60_000],
    [{ status: 403, headers: rate(12), body: { message: 'You have exceeded a secondary rate limit.' } }, 'secondary', 60_000],
  ];
  for (const [answer, kind, reset] of cases) {
    const client = githubClient({ token: 'write', repo, fetch: fakeFetch(() => answer).fetch });
    const start = Date.now();
    const error = await client.api(prefix + '/issues/1').catch(e => e);
    assert(error instanceof RateLimitError, kind);
    assert.equal(error.kind, kind);
    if (kind === 'primary') assert.equal(error.resetAt, reset);
    else assert(error.resetAt >= start + reset && error.resetAt <= Date.now() + reset);
  }
  const graphql = githubClient({ token: 'write', repo, fetch: fakeFetch(() => ({ headers: rate(0, { 'x-ratelimit-resource': 'graphql' }),
    body: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] } })).fetch });
  const limited = await graphql.closingRefs(5).catch(e => e);
  assert(limited instanceof RateLimitError && limited.kind === 'graphql' && limited.resetAt === later * 1000);
  const plain = githubClient({ token: 'write', repo, fetch: fakeFetch(() => ({ status: 403, headers: rate(4000),
    body: { message: 'Resource not accessible by integration' } })).fetch });
  const denied = await plain.api(prefix + '/issues/1').catch(e => e);
  assert(!(denied instanceof RateLimitError) && denied.status === 403);
  assert.match(denied.message, /GET \/repos\/example\/project\/issues\/1 failed: 403 \(limit=5000 used=1000 remaining=4000/);
});

test('client reads with the optional App token and always writes with the workflow token', async () => {
  const { fetch, seen } = fakeFetch(url => ({ headers: rate(4900), body: url.endsWith('graphql') ?
    { data: { repository: { pullRequest: { closingIssuesReferences: { nodes: [], pageInfo: { hasNextPage: false } } } } } } : [] }));
  const client = githubClient({ token: 'workflow', readToken: 'app', repo, fetch });
  await client.api(prefix + '/issues/1');
  await client.list(prefix + '/issues?state=open');
  await client.closingRefs(5);
  await client.api(prefix + '/check-runs', { method: 'POST', body: {} });
  await client.api(prefix + '/issues/1', { method: 'PATCH', body: {} });
  await client.api(prefix + '/actions/workflows/lifecycle.yml/runs?status=success', { workflowToken: true });
  assert.deepEqual(seen.map(c => c.method + ' ' + c.auth), ['GET Bearer app', 'GET Bearer app', 'POST Bearer app',
    'POST Bearer workflow', 'PATCH Bearer workflow', 'GET Bearer workflow']);
  assert.equal(client.readIdentity, 'app');
  assert.deepEqual(client.stats.app.requests, { read: 2, write: 0, graphql: 1 });
  assert.deepEqual(client.stats['github-token'].requests, { read: 1, write: 2, graphql: 0 });
  assert.equal(client.stats.app.rate.core.remaining, '4900');
  assert.equal(readIdentityReason(client, {}), 'app');
  const fallback = githubClient({ token: 'workflow', repo, fetch });
  await fallback.api(prefix + '/issues/1');
  assert.equal(seen.at(-1).auth, 'Bearer workflow');
  assert.equal(readIdentityReason(fallback, {}), 'github-token (not configured)');
  assert.equal(readIdentityReason(fallback, { LIFECYCLE_APP_CONFIGURED: 'true' }), 'github-token (mint failed)');
  assert.deepEqual(Object.keys(fallback.stats), ['github-token']);
});

test('reserve guard trips below max(50, 5%) of a live window and stops the pass as rate limited', async () => {
  let remaining = 300;
  const client = githubClient({ token: 'workflow', repo, fetch: fakeFetch(() => ({ headers: rate(remaining) })).fetch });
  await client.api(prefix + '/issues/1');
  assert.equal(client.reserve(), null);
  remaining = 249;
  await client.api(prefix + '/issues/1');
  assert.deepEqual({ ...client.reserve(), resetAt: undefined }, { identity: 'github-token', resource: 'core', limit: 5000,
    remaining: 249, resetAt: undefined });
  const expired = githubClient({ token: 'workflow', repo, fetch: fakeFetch(() => ({ headers: { ...rate(1), 'x-ratelimit-reset': '1' } })).fetch });
  await expired.api(prefix + '/issues/1');
  assert.equal(expired.reserve(), null, 'A window that has reset no longer counts.');

  const f = fixture(); builder(f); f.addPR('implement', 12); f.issue(30, 'plan');
  let reads = 0;
  const reserve = () => ++reads > 2 ? { identity: 'app', resource: 'core', limit: 5000, remaining: 10, resetAt: later * 1000 } : null;
  const result = await reconcileAll({ ...f.full, reserve });
  assert.equal(result.rateLimited.kind, 'reserve');
  assert.equal(f.checks.at(-1).conclusion, 'neutral');
  assert.equal(f.checks.at(-1).output.title, 'Rate limited, try later');
  assert.match(f.checks.at(-1).output.summary, new RegExp(new Date(later * 1000).toISOString()));
});

// ---- Cheaper reconciliation (design D3) ----

test('local Git objects and the API give the same artifact context; missing local objects fall back to the API', async t => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { execFileSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'lifecycle-objects-')), empty = mkdtempSync(join(tmpdir(), 'lifecycle-empty-'));
  t.after(() => { rmSync(dir, { recursive: true, force: true }); rmSync(empty, { recursive: true, force: true }); });
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
  git(dir, 'init', '-q'); git(empty, 'init', '-q');
  for (const change of ['openspec/changes/issue-5', 'openspec/changes/archive/2026-01-01-issue-6']) {
    mkdirSync(join(dir, change), { recursive: true });
    for (const file of ['.openspec.yaml', 'proposal.md', 'design.md', 'tasks.md']) writeFileSync(join(dir, change, file), file + '\n');
  }
  mkdirSync(join(dir, '.github'));
  writeFileSync(join(dir, '.github/issue-intake.json'), JSON.stringify({ legacyThroughIssue: 10000, fieldIds: { Priority: 101, Effort: 102 } }));
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'fixture');
  const head = git(dir, 'rev-parse', 'HEAD').trim();
  // An independent API stand-in built from git cat-file output.
  const calls = [];
  const api = async path => {
    calls.push(path);
    const [, kind, id] = /\/git\/(commit|tree|blob)s\/([a-f0-9]{40})$/.exec(path);
    if (kind === 'commit') return { sha: id, tree: { sha: /^tree ([a-f0-9]{40})$/m.exec(git(dir, 'cat-file', '-p', id))[1] } };
    if (kind === 'blob') return { sha: id, encoding: 'base64', content: Buffer.from(git(dir, 'cat-file', '-p', id)).toString('base64') };
    return { sha: id, truncated: false, tree: git(dir, 'cat-file', '-p', id).trim().split('\n').map(line => {
      const [meta, name] = line.split('\t'); const [mode, type, sha] = meta.split(' ');
      return { path: name, mode, type, sha };
    }) };
  };
  const states = async localObjects => {
    calls.length = 0;
    const ctx = await createGitHubContext({ repo, defaultBranch: 'main', api, list: null, baseSha: head, localObjects });
    return { states: [await ctx.artifactState(5), await ctx.artifactState(6), await ctx.artifactState(7)],
      policy: ctx.intakePolicy.legacyThroughIssue, apiCalls: calls.length };
  };
  const viaApi = await states(null), local = await states(gitObjects(dir)), fallback = await states(gitObjects(empty));
  assert.deepEqual(viaApi.states, ['active', 'archived', 'missing']);
  assert.deepEqual(local.states, viaApi.states);
  assert.deepEqual(fallback.states, viaApi.states);
  assert.equal(local.policy, 10000);
  assert.equal(local.apiCalls, 0);
  assert(viaApi.apiCalls > 5 && fallback.apiCalls === viaApi.apiCalls);
  assert.equal(gitObjects(dir)('tree', head), null, 'A commit is never served as a tree.');
  assert.equal(gitObjects(dir)('blob', 'HEAD'), null, 'Only full object IDs are read.');
});

test('run-local read memo: repeated reads are shared, writes clear it, only 404 answers are remembered', async () => {
  const seen = [];
  let fail = false;
  const api = async (path, options = {}) => {
    seen.push((options.method ?? 'GET') + ' ' + path);
    if (path.endsWith('/missing')) throw error('absent', 404);
    if (fail) { fail = false; throw error('unavailable', 503); }
    return { path, n: seen.length };
  };
  const memo = readMemo({ api, list: async path => { seen.push('LIST ' + path); return [path]; } });
  assert.deepEqual(await memo.api('/a'), await memo.api('/a'));
  const copy = await memo.api('/a'); copy.path = 'mutated';
  assert.equal((await memo.api('/a')).path, '/a', 'Callers cannot mutate remembered values.');
  await memo.list('/l'); await memo.list('/l');
  await assert.rejects(memo.api('/missing')); await assert.rejects(memo.api('/missing'));
  fail = true;
  await assert.rejects(memo.api('/b'), /unavailable/);
  await memo.api('/b');
  assert.deepEqual(seen, ['GET /a', 'LIST /l', 'GET /missing', 'GET /b', 'GET /b']);
  await memo.api('/c', { method: 'PATCH', body: {} });
  await memo.api('/a'); await memo.list('/l');
  assert.deepEqual(seen.slice(5), ['PATCH /c', 'GET /a', 'LIST /l']);
});

function memoCtx(f) {
  const ctx = { ...f.ctx, ...readMemo(f.ctx) };
  ctx.fresh = f.ctx;
  return ctx;
}

test('a change between memoized reads blocks a status write and a gate success', async () => {
  const f = fixture(); builder(f);
  const ctx = memoCtx(f);
  await readIssue(ctx, 12, 'implement');
  f.issues.get(12).updated_at = f.stamp();
  await assert.rejects(reconcileIssue(ctx, 12, statuses), /changed during reconciliation/);
  assert.equal(f.detail(12).status.name, 'Backlog');
  assert.equal(f.calls.filter(c => c.method === 'PATCH').length, 0);

  const g = fixture(); builder(g); const pr = g.addPR('implement', 12);
  await reconcileIssue(g.ctx, 12, statuses);
  const gate = memoCtx(g);
  await readIssue(gate, 12, 'implement');
  g.issues.get(12).updated_at = g.stamp();
  await assert.rejects(verifyCurrentPR(gate, pr, statuses), /Issue changed during gate verification/);
  assert.equal(await verifyCurrentPR(memoCtx(g), pr, statuses), 7);
});

test('claim and intake contexts never use the read memo', async () => {
  const f = fixture();
  f.issue(7, 'plan', 'open', 'Todo');
  const ctx = await createGitHubContext({ ...f.full, baseSha });
  assert.equal(ctx.fresh, undefined);
  await claim(ctx, 'plan', 7, statuses);
  const reads = f.calls.filter(c => c.method === 'GET' && c.path === prefix + '/issues/7').length;
  assert(reads >= 4, 'Every claim read reaches GitHub: ' + reads);
});

// ---- Scoped event runs (design D2) ----

test('watermark counts only lifecycle runs that concluded success', async () => {
  const f = fixture();
  const now = Date.parse('2026-01-03T00:00:00Z');
  const run = (conclusion, minutesAgo, status = 'completed') => f.runs.push({ conclusion, status, event: 'issues',
    run_started_at: iso(now - minutesAgo * 60_000), created_at: iso(now - minutesAgo * 60_000) });
  const w = () => watermark({ repo, api: f.full.api, now });
  assert.equal(await w(), null, 'No successful run means a full sweep.');
  run('success', 30);
  for (const [conclusion, status] of [['cancelled'], ['skipped'], ['failure'], [null, 'in_progress'], ['failure'], ['cancelled']]) {
    run(conclusion, 5, status); // replaced, skipped, failed, sleeping/retrying, limited again, timed out
  }
  assert.equal(await w(), now - 30 * 60_000 - 5_000);
  run('success', 2);
  assert.equal(await w(), now - 2 * 60_000 - 5_000);
  const stale = fixture();
  stale.runs.push({ conclusion: 'success', event: 'schedule', run_started_at: iso(now - 25 * 3600_000), created_at: iso(now - 25 * 3600_000) });
  assert.equal(await watermark({ repo, api: stale.full.api, now }), null, 'Older than 24 hours means a full sweep.');
  assert(f.calls.filter(c => c.path.includes('/actions/')).every(c => c.path.includes('status=success')));
});

// A primed repository whose last successful run is a minute old.
async function scopedFixture(setup) {
  const f = fixture();
  f.clock.ms = Date.parse('2026-01-02T00:00:00Z');
  setup(f);
  await reconcileAll({ ...f.full, now: f.clock.ms });
  f.clock.ms += 10 * 60_000;
  f.runs.push({ conclusion: 'success', event: 'schedule', run_started_at: iso(f.clock.ms), created_at: iso(f.clock.ms) });
  f.clock.ms += 60_000;
  const run = event => reconcileAll({ ...f.full, mode: 'event', event, now: f.clock.ms });
  return { f, run };
}

test('scoped runs reach dependency neighbours: a plan closure refreshes its blocked implementation', async () => {
  const { f, run } = await scopedFixture(f => { f.issue(7, 'plan', 'open', 'Todo'); f.issue(12, 'implement'); f.dependency(12, 7); f.issue(30, 'plan'); });
  assert.equal(f.detail(12).status.name, 'Backlog');
  const plan = f.issues.get(7);
  Object.assign(plan, { state: 'closed', state_reason: 'completed', status: statuses.Done, closed_at: f.stamp(), updated_at: f.stamp() });
  f.addPR('plan', 7, { merged: true }); f.prs.get(1007).merged_at = iso(f.clock.ms - 1000); f.artifacts.set(7, 'active');
  const before = f.calls.length;
  const result = await run({ issue: 7 });
  assert.equal(result.scope, 'event');
  assert.equal(f.detail(12).status.name, 'Todo');
  assert(!f.calls.slice(before).some(c => c.path.endsWith('/issues/30')), 'Unchanged issues stay out of scope.');
});

test('scoped runs refresh a plan gate when its child changes, and the replaced events of other items', async () => {
  const { f, run } = await scopedFixture(f => {
    f.issue(7, 'plan', 'open', 'In review'); f.issue(12, 'implement'); f.dependency(12, 7); f.addPR('plan', 7);
    f.issue(20, 'plan'); f.issue(21, 'plan', 'open', 'Todo');
  });
  const gates = f.checks.length;
  f.issues.get(12).updated_at = f.stamp();       // the child changed
  f.issues.get(21).status = statuses.Backlog;     // an earlier event whose own run was replaced
  f.issues.get(21).updated_at = f.stamp();
  const result = await run({ issue: 20 });
  assert.equal(f.checks.length, gates + 1, 'The plan PR gate was refreshed.');
  assert.equal(f.checks.at(-1).conclusion, 'success');
  assert.equal(result.issues, 4, 'Event item, replaced item, child and its plan.');
});

test('scoped runs catch field writes without an updated timestamp and replaced PR pushes', async () => {
  const { f, run } = await scopedFixture(f => {
    builder(f); f.addPR('implement', 12); f.issue(20, 'plan'); f.issue(25, 'plan');
  });
  const gates = f.checks.length;
  f.repoEvents.push({ event: 'issue_field_added', created_at: iso(f.clock.ms - 1000), issue: { number: 25 } });
  f.runs.push({ conclusion: 'cancelled', event: 'pull_request_target', head_branch: 'implement/issue-12',
    run_started_at: iso(f.clock.ms - 2000), created_at: iso(f.clock.ms - 2000) });
  const before = f.calls.length;
  await run({ issue: 20 });
  assert(f.calls.slice(before).some(c => c.method === 'GET' && c.path.endsWith('/issues/25')), 'The field write is reconciled.');
  assert.equal(f.checks.length, gates + 1, 'The replaced push refreshes the PR gate.');
  assert.equal(f.checks.at(-1).conclusion, 'success');
  for (let i = 0; i < 300; i++) f.repoEvents.push({ event: 'labeled', created_at: iso(f.clock.ms), issue: { number: 20 } });
  assert.equal((await run({ issue: 20 })).scope, 'full', 'An events list that does not reach W means a full sweep.');
});

test('one invalid item fails only its own gate; the pass completes and other gates refresh', async () => {
  const f = fixture(); builder(f); f.addPR('implement', 12);
  f.issue(20, 'plan', 'open', 'In review'); f.issue(21, 'implement'); f.dependency(21, 20); f.addPR('plan', 20);
  f.issues.get(20).labels.push({ name: 'arbitrary-label' });
  const result = await reconcileAll(f.full);
  assert.deepEqual(result.itemErrors.map(e => e.split(':')[0]), ['Issue #20']);
  const byHead = new Map(f.checks.map(c => [c.head_sha, c.conclusion]));
  assert.equal(byHead.get(sha(12)), 'success');
  assert.equal(byHead.get(sha(20)), 'failure');
  f.issues.delete(21);
  const missing = await reconcileAll({ ...f.full, targetIssue: 21 });
  assert(missing.itemErrors.some(e => /Issue #21: Issue missing/.test(e)), '404 is an item failure.');
  f.failWith((path, method) => method === 'GET' && path.endsWith('/issues/12'));
  const failed = await reconcileAll(f.full).catch(e => e);
  assert.match(failed.message, /Simulated API failure/);
  assert.equal(f.checks.at(-1).conclusion, 'failure', 'Pass-level failures fail the job and the in-scope gates.');
});

// ---- Neutral finish and in-job retry (design D5) ----

function limitedFixture() {
  const f = fixture(); builder(f); f.addPR('implement', 12);
  const order = [];
  let limits = 0, patchFails = false, plain = false;
  const api = async (path, options = {}) => {
    const method = options.method ?? 'GET';
    if (method === 'PATCH' && path.includes('/check-runs/')) {
      if (patchFails) throw new RateLimitError('limited', { kind: 'primary', resetAt: later * 1000 });
      order.push(options.body.conclusion);
    }
    if (method === 'GET' && path === prefix + '/planning-statuses') {
      if (plain) throw Object.assign(Error('GitHub API GET planning-statuses failed: 403 (remaining=4000)'), { status: 403 });
      if (limits > 0) { limits--; throw new RateLimitError('GitHub primary rate limit', { kind: 'primary', resetAt: later * 1000 }); }
    }
    return f.full.api(path, options);
  };
  return { f, order, options: { ...f.full, api },
    limit: n => { limits = n; }, failPatch: () => { patchFails = true; }, plain403: () => { plain = true; } };
}

test('a rate limit finishes gates neutral before sleeping, then the same job retries with a full sweep', async () => {
  const { f, order, options, limit } = limitedFixture();
  await reconcileAll(f.full);
  assert.equal(f.checks.at(-1).conclusion, 'success');
  limit(1);
  const clock = { ms: later * 1000 - 120_000 };
  const passes = await reconcileWithRetry({ ...options, mode: 'event', event: { issue: 12 } },
    { clock: () => clock.ms, sleep: async ms => { order.push('sleep ' + ms); clock.ms += ms; } });
  assert.deepEqual(order, ['neutral', 'sleep 150000', 'success']);
  assert.equal(passes.first.rateLimited.kind, 'primary');
  assert.equal(passes.retry.scope, 'full');
  const neutral = f.checks.at(-2);
  assert.equal(neutral.conclusion, 'neutral');
  assert.equal(neutral.output.title, 'Rate limited, try later');
  assert.match(neutral.output.summary, new RegExp(iso(later * 1000)));
  assert.equal(f.checks.at(-1).conclusion, 'success');
});

test('a second limit fails the job visibly, a plain 403 fails closed, and a failed neutral write stays pending', async () => {
  const twice = limitedFixture();
  twice.limit(2);
  const sleeps = [];
  const error = await reconcileWithRetry(twice.options, { sleep: async ms => { sleeps.push(ms); } }).catch(e => e);
  assert.match(error.message, /Rate limited again during the retry pass/);
  assert.equal(sleeps.length, 1);
  assert.deepEqual(twice.f.checks.map(c => c.conclusion), ['neutral', 'neutral'], 'No gate is ever success after a limit.');

  const denied = limitedFixture();
  denied.plain403();
  await assert.rejects(reconcileWithRetry(denied.options, { sleep: async () => assert.fail('no retry') }), /403/);
  assert.equal(denied.f.checks.at(-1).conclusion, 'failure');

  const stuck = limitedFixture();
  stuck.limit(1); stuck.failPatch();
  const result = await reconcileAll(stuck.options);
  assert(result.rateLimited && result.writeErrors.length === 1);
  assert.equal(stuck.f.checks.at(-1).status, 'in_progress', 'A pending gate never authorizes a merge.');
  assert.equal(stuck.f.checks.at(-1).conclusion, undefined);
});
