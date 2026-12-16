import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { checkPRLabels } from './pr-label-check.mjs';
import { readStandardExceptions, parseExceptions, verifyRunnerException, verifyUsedExceptions } from './standard-exceptions.mjs';
import { assertStandardWorkflows, runner, phaseIf } from './workflow-standard.mjs';
import { labelRegistry, labelNames, requireAllowedLabels, verifyCurrentPRLabels,
  planLabelReconciliation, reconcileLabels } from './label-policy.mjs';

const record = (label, i) => ({ ...label, id: i + 1, archived_at: null });
const canonical = () => labelRegistry.map(record);
const labels = names => ({ labels: names.map(name => ({ name })) });
const archiveTime = '2026-12-11T00:00:00Z';

test('allowlist validates names only; every canonical combination remains subject to existing checks', () => {
  assert.deepEqual(labelNames, ['plan', 'implement', 'risk:low', 'risk:normal', 'risk:high', 'do-not-merge']);
  for (let mask = 0; mask < 2 ** labelNames.length; mask++) {
    const names = labelNames.filter((_, i) => mask & (1 << i));
    assert.deepEqual(requireAllowedLabels(labels(names)), names);
  }
  for (const name of ['bug', 'urgent', 'queued', 'dequeued', 'checking', 'risk:medium', 'PLAN', 'risk:LOW', 'plan ', '', 'risk:high\n', 'arbitrary:+[x]']) {
    assert.throws(() => requireAllowedLabels(labels(['plan', name])), /Unknown or noncanonical labels|Duplicate/);
  }
  assert.throws(() => requireAllowedLabels({}), /unavailable/);
  assert.throws(() => requireAllowedLabels({ labels: [null] }), /Malformed/);
  assert.throws(() => requireAllowedLabels(labels(['plan', 'plan'])), /Duplicate/);
  assert.throws(() => requireAllowedLabels({ labels: [{ name: 'bug', archived_at: archiveTime }] }), /Unknown or noncanonical labels/);
});

test('live Mergify gate matches the canonical registry and has no approval bypass', () => {
  const pattern = '^(?!(?:' + labelNames.join('|') + ')(?![\\s\\S]))';
  assert(labelNames.every(name => /^[a-z:-]+$/.test(name)), 'Escape regex metacharacters when extending the registry.');
  const config = readFileSync(new URL('../.mergify.yml', import.meta.url), 'utf8');
  assert.match(config, /check-success = @github-actions\/pr-labels/);
  assert(config.includes("      - '-label ~= " + pattern + "'\n      - or:"));
  assert.match(config, /name: Valid PR labels;[^\n]*\n    if:\n      - base = [^\n]+\n    success_conditions:\n      #/);
  const rejects = new RegExp(pattern);
  for (const name of labelNames) assert(!rejects.test(name), name);
  for (const name of ['risk:medium', 'bug', 'urgent', 'queued', 'dequeued', 'checking', 'risk:HIGH', 'PLAN', 'plan\n', 'risk:low ']) assert(rejects.test(name), name);
});

test('lightweight check reads current PR labels, including maintenance PRs, and rejects stale or unverifiable data', async () => {
  const repo = 'example/repo';
  const pr = { number: 4, state: 'open', head: { ref: 'maintenance/test', sha: 'a'.repeat(40) }, base: { ref: 'main', sha: 'b'.repeat(40) }, ...labels(['risk:low']) };
  const ctx = { repo, pr, api: async path => {
    assert.equal(path, '/repos/example/repo/pulls/4');
    return pr;
  } };
  assert.deepEqual(await checkPRLabels({ ...ctx, event: { pull_request: pr } }), pr);
  // A base advance changes the merge result, not label membership.
  const newerBase = { ...pr, base: { ...pr.base, sha: 'c'.repeat(40) } };
  assert.deepEqual(await verifyCurrentPRLabels({ ...ctx, api: async () => newerBase }), newerBase);
  for (const [current, diagnostic] of [
    [{ ...pr, ...labels(['risk:low', 'bug']) }, /Unknown or noncanonical labels/],
    [{ ...pr, labels: [{ name: 'agent: claude-code', archived_at: archiveTime }] }, /Unknown or noncanonical labels/],
    [{ ...pr, labels: undefined }, /Native labels unavailable/],
    [{ ...pr, head: { ...pr.head, sha: 'c'.repeat(40) } }, /superseded or retargeted/],
    [{ ...pr, base: { ...pr.base, ref: 'development' } }, /superseded or retargeted/],
    [{ ...pr, state: 'closed', merged: true }, /already merged.*Project CI is independent/],
    [{ ...pr, state: 'closed', merged: false }, /is closed.*Project CI is independent/],
    [{ ...pr, number: 5 }, /PR identity/],
  ]) await assert.rejects(verifyCurrentPRLabels({ ...ctx, api: async () => current }), diagnostic);
  await assert.rejects(verifyCurrentPRLabels({ ...ctx, api: async () => { throw Error('API unavailable'); } }), /API unavailable/);
});

test('reconciliation produces no mutations for the exact canonical state plus archived historical labels', () => {
  assert.deepEqual(planLabelReconciliation([...canonical(), { id: 100, name: 'bug', color: 'ffffff', description: null, archived_at: archiveTime }]), []);
});

test('reconciliation repairs canonical drift, provisions missing labels and archives only unknown active labels', () => {
  const current = canonical();
  current[0].name = 'PLAN';
  current[1].color = 'abcdef';
  current[1].description = 'wrong';
  current[2].archived_at = archiveTime;
  const missing = current.splice(3, 1)[0];
  current.push({ id: 99, name: 'urgent / now', color: 'abcdef', description: null, archived_at: null });
  current.push({ id: 100, name: 'historical', color: 'abcdef', description: null, archived_at: archiveTime });
  assert.deepEqual(planLabelReconciliation(current), [
    { method: 'PATCH', name: 'PLAN', body: { new_name: 'plan' } },
    { method: 'PATCH', name: 'implement', body: { color: labelRegistry[1].color, description: labelRegistry[1].description } },
    { method: 'PATCH', name: 'risk:low', body: { archived: false } },
    { method: 'POST', name: null, body: { name: missing.name, color: missing.color, description: missing.description } },
    { method: 'PATCH', name: 'urgent / now', body: { archived: true } },
  ]);
});

test('malformed, incomplete or duplicate label inventory fails closed without mutation', async () => {
  for (const inventory of [
    null, [{ id: 1, name: 'bug' }], [...canonical(), { ...canonical()[0], id: 999 }],
    [...canonical(), { ...canonical()[0], name: 'unexpected' }],
    [{ ...canonical()[0], archived_at: undefined }],
  ]) {
    let writes = 0;
    await assert.rejects(reconcileLabels({ repo: 'example/repo', list: async () => inventory,
      api: async () => { writes++; } }));
    assert.equal(writes, 0);
  }
});

test('reconciliation is idempotent, archives using the native API and verifies readback', async () => {
  const current = canonical();
  current.push({ id: 100, name: 'urgent / now', color: 'ffffff', description: null, archived_at: null });
  const calls = [];
  const ctx = { repo: 'example/repo', list: async path => {
    assert.equal(path, '/repos/example/repo/labels');
    return structuredClone(current);
  }, api: async (path, request) => {
    calls.push({ path, ...request });
    assert.equal(path, '/repos/example/repo/labels/urgent%20%2F%20now');
    assert.equal(request.method, 'PATCH');
    assert.deepEqual(request.body, { archived: true });
    current.at(-1).archived_at = archiveTime;
    return {};
  } };
  assert.deepEqual(await reconcileLabels(ctx), { changed: 1, active: labelNames });
  assert.deepEqual(await reconcileLabels(ctx), { changed: 0, active: labelNames });
  assert.equal(calls.length, 1);
});

test('ignored writes and unavailable readback cannot produce successful reconciliation; no automatic mutation retry', async () => {
  const current = [...canonical(), { id: 100, name: 'unexpected', color: 'ffffff', description: null, archived_at: null }];
  for (const failure of ['ignored', 'mutation', 'readback']) {
    let reads = 0, writes = 0;
    await assert.rejects(reconcileLabels({ repo: 'example/repo',
      list: async () => { if (++reads === 2 && failure === 'readback') throw Error('API unavailable'); return current; },
      api: async () => { writes++; if (failure === 'mutation') throw Error('uncertain mutation'); },
    }), /readback differs|uncertain mutation|API unavailable/);
    assert.equal(writes, 1);
  }
});

test('trusted reconciliation and the lightweight PR-label gate refresh without triggering project CI', () => {
  const root = new URL('../.github/workflows/', import.meta.url);
  const workflows = Object.fromEntries(readdirSync(root).filter(name => /\.ya?ml$/.test(name))
    .map(name => [name, readFileSync(new URL(name, root), 'utf8')]));
  const sync = workflows['labels.yml'];
  assert.match(sync, /label:\n    types: \[created, edited, deleted\]/);
  assert.match(sync, /schedule:/);
  assert.match(sync, /workflow_dispatch:/);
  assert.match(sync, /ref: \$\{\{ github\.workflow_sha \}\}/);
  assert.match(sync, /apiVersion: '2026-03-10'/);
  assert.match(sync, /reconcileLabels/);
  assert.match(workflows['lifecycle.yml'], /converted_to_draft, closed, labeled, unlabeled/);
  assert.match(workflows['lifecycle.yml'], /github\.event_name == 'label'/);
  // Scoped, coalesced and rate-limit-aware lifecycle (issue-82).
  const lifecycle = workflows['lifecycle.yml'];
  assert.doesNotMatch(lifecycle, /\bassigned\b|unassigned/);
  assert.match(lifecycle, /startsWith\(github\.head_ref, 'plan\/'\) \|\| startsWith\(github\.head_ref, 'implement\/'\)/);
  assert.match(lifecycle, /\n    concurrency:\n      group: native-issue-lifecycle-\$\{\{ github\.repository \}\}\n      cancel-in-progress: false\n/);
  assert.doesNotMatch(lifecycle, /^concurrency:/m, 'The group is job-level so skipped jobs never replace a pending run.');
  assert.match(lifecycle, /cron: '37 \*\/6 \* \* \*'/);
  assert.match(lifecycle, /\n      actions: read\n/);
  assert.match(lifecycle, /\n    timeout-minutes: 75\n/);
  assert.match(lifecycle, /uses: actions\/create-github-app-token@64ab729a6294000f5aa4a4bc0b73d1f32bc45510 # v3\.3\.0/);
  assert.match(lifecycle, /continue-on-error: true\n        uses: actions\/create-github-app-token/);
  assert.match(lifecycle, /permission-contents: read\n          permission-issues: read\n          permission-pull-requests: read\n/);
  assert.doesNotMatch(lifecycle, /permission-[a-z-]+: write/);
  assert.match(lifecycle, /repositories: \$\{\{ steps\.scope\.outputs\.name \}\}/);
  assert.match(lifecycle, /GH_TOKEN: \$\{\{ github\.token \}\}\n          GH_READ_TOKEN: \$\{\{ steps\.read-token\.outputs\.token \}\}/);
  assert.deepEqual([...lifecycle.slice(lifecycle.indexOf('\njobs:\n')).matchAll(/^  ([a-z-]+):\n/gm)].map(m => m[1]), ['lifecycle'],
    'Exactly one lifecycle job; the rate-limit retry runs inside it.');
  assert.match(workflows['risk-floor.yml'], /\|\|\n      github\.event_name == 'issues'/);
  const dedicated = workflows['pr-labels.yml'];
  assert.match(dedicated, /types: \[opened, synchronize, reopened, edited, ready_for_review, labeled, unlabeled\]/);
  assert.doesNotMatch(dedicated, /concurrency:/);
  assert.match(dedicated, /pull-requests: read/);
  assert.doesNotMatch(dedicated, /:\s*write\b|npm (?:ci|install)|openspec validate|\.\/dev test/);
  assert.match(dedicated, /run: node ci\/pr-label-check\.mjs/);
  assertStandardWorkflows(workflows, readStandardExceptions(new URL('../', import.meta.url)), { source: Object.hasOwn(workflows, 'fleet-drift.yml') });
  assert(lstatSync(new URL('../scripts/project-check', import.meta.url)).isFile(), 'Missing repository project check hook.');
  assert(lstatSync(new URL('../scripts/project-check', import.meta.url)).mode & 0o111, 'Project check hook is not executable.');
  assert.match(workflows['main-health.yml'], /workflows: \[check, nightly\]/);
  assert.doesNotMatch(readFileSync(new URL('./phase-check.mjs', import.meta.url), 'utf8'), /verifyCurrentPRLabels/);
});

test('noncanonical names, duplicate checks, separate PR tests, hosted runners and label triggers are rejected', () => {
  const root = new URL('../.github/workflows/', import.meta.url);
  const baseline = Object.fromEntries(readdirSync(root).filter(name => /\.ya?ml$/.test(name))
    .map(name => [name, readFileSync(new URL(name, root), 'utf8')]));
  const exceptions = readStandardExceptions(new URL('../', import.meta.url));
  assert.doesNotThrow(() => assertStandardWorkflows(baseline, exceptions, { source: Object.hasOwn(baseline, 'fleet-drift.yml') }));
  for (const [mutate, diagnostic] of [
    [w => { w['ci.yml'] = w['check.yml']; delete w['check.yml']; }, /Missing standard workflow: check.yml/],
    [w => { w['check.yml'] = w['check.yml'].replace(/^name: check/m, 'name: CI'); }, /Noncanonical workflow name/],
    [w => { w['check.yml'] = w['check.yml'].replace('run: ./dev check', 'run: echo ./dev check'); }, /exactly one/],
    [w => { w['check.yml'] = w['check.yml'].replace('ready_for_review]', 'ready_for_review, labeled]'); }, /label-only PR events/],
    [w => { w['check.yml'] += '\n  extra:\n    runs-on: ' + runner + '\n    steps:\n      - run: npm test\n'; }, /one job/],
    [w => { w['labels.yml'] = w['labels.yml'].replace(runner, 'ubuntu-latest'); }, /Nonstandard runner/],
    [w => { w['other.yml'] = w['check.yml']; }, /Duplicate or misplaced/],
    [w => { w['other.yml'] = 'name: extra\non: pull_request\njobs:\n  extra:\n    runs-on: ' + runner + '\n    steps:\n      - run: npm test\n'; }, /Separate PR workflow/],
    [w => { w['nightly.yml'] = w['nightly.yml'].replace('run: ./dev nightly', 'run: ./dev check'); }, /exactly one/],
    [w => { w['check.yml'] = w['check.yml'].replace(phaseIf, 'false'); }, /verified plan phase/],
  ]) {
    const changed = { ...baseline };
    mutate(changed);
    assert.throws(() => assertStandardWorkflows(changed, exceptions, { source: Object.hasOwn(baseline, 'fleet-drift.yml') }), diagnostic);
  }
});


test('only exact reviewed repo-owned runner exceptions are allowed for non-PR jobs', () => {
  const workflow = 'production-deploy.yml', job = 'deploy';
  const e = { workflow, job, labels: ['self-hosted', 'release-vault'], reason: 'Production keys on isolated runner' };
  const make = runners => parseExceptions({ schema: 1, runners });
  const exceptions = make([e]), used = new Set();
  verifyRunnerException({ exceptions, used, workflow, job, labels: e.labels, events: ['workflow_dispatch'] });
  verifyUsedExceptions(exceptions, used);
  for (const change of [{ workflow: 'check.yml' }, { reason: '' }, { labels: ['ubuntu-latest'] },
    { labels: ['self-hosted', '*'] }, { job: '*' }]) assert.throws(() => make([{ ...e, ...change }]));
  assert.throws(() => make([e, e]), /Duplicate/);
  for (const change of [{ job: 'other' }, { labels: ['self-hosted', 'other'] }, { events: ['pull_request_target'] }]) {
    assert.throws(() => verifyRunnerException({ exceptions, used: new Set(), workflow, job, labels: e.labels, events: ['workflow_dispatch'], ...change }));
  }
  assert.throws(() => verifyUsedExceptions(exceptions, new Set()), /Unused/);
});


test('nightly may use a bounded static group matrix without relaxing the required check lane', () => {
  const root = new URL('../.github/workflows/', import.meta.url);
  const workflows = Object.fromEntries(readdirSync(root).filter(name => /\.ya?ml$/.test(name))
    .map(name => [name, readFileSync(new URL(name, root), 'utf8')]));
  const exceptions = readStandardExceptions(new URL('../', import.meta.url));
  const expr = '$' + '{{ matrix.group }}';
  const matrix = '    strategy:\n      fail-fast: false\n      max-parallel: 3\n      matrix:\n        group: [unit, browser, database]\n';
  const original = workflows['nightly.yml'];
  // The upstream source uses the single-job template; consumers may already shard.
  if (!original.includes('strategy:')) {
    workflows['nightly.yml'] = original.replace('    steps:', matrix + '    steps:')
      .replace('        run: ./dev nightly', '        env:\n          NIGHTLY_GROUP: ' + expr + '\n        run: ./dev nightly "$NIGHTLY_GROUP"');
  }
  assertStandardWorkflows(workflows, exceptions, { source: Object.hasOwn(workflows, 'fleet-drift.yml') });
  for (const [from, to] of [['fail-fast: false', 'fail-fast: true'], ['matrix:', 'matrix:\n        exclude: []'],
    ['./dev nightly "$NIGHTLY_GROUP"', './dev nightly'], [expr, 'unit']]) {
    const changed = { ...workflows, 'nightly.yml': workflows['nightly.yml'].replace(from, to) };
    assert.notEqual(changed['nightly.yml'], workflows['nightly.yml']);
    assert.throws(() => assertStandardWorkflows(changed, exceptions, { source: Object.hasOwn(workflows, 'fleet-drift.yml') }));
  }
});

// Private repositories may use self-hosted runners without system Node, so every
// shared job provisions the pinned Node runtime itself before Node tooling (#74).
const nodeTool = /(?:^|[^\w./-])(?:node|npm|npx)(?=\s|$)/m;
const indentOf = line => line.match(/^ */)[0].length;
const dropComment = value => value.replace(/\s+#.*$/, '').trim();

function workflowJobs(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => /^jobs:\s*$/.test(line));
  assert(start >= 0, 'Workflow has no jobs.');
  const jobs = [];
  for (const [i, line] of lines.entries()) {
    if (i <= start || !line.trim() || line.trimStart().startsWith('#')) continue;
    if (indentOf(line) === 0) break;
    if (indentOf(line) === 2) jobs.push({ name: line.trim().replace(/:.*$/, ''), lines: [] });
    else jobs.at(-1)?.lines.push(line);
  }
  return jobs.map(({ name, lines: body }) => {
    const at = body.findIndex(line => /^\s+steps:\s*$/.test(line));
    const steps = [];
    if (at >= 0) {
      const stepsIndent = indentOf(body[at]);
      for (const line of body.slice(at + 1)) {
        if (line.trim() && indentOf(line) <= stepsIndent) break;
        if (/^\s*- /.test(line) && indentOf(line) === stepsIndent + 2) steps.push([line]);
        else steps.at(-1)?.push(line);
      }
    }
    return { name, steps: steps.map(step => step.join('\n')) };
  });
}

function setupNodePin(step) {
  const uses = /^\s*(?:- )?uses:\s*(\S.*)$/m.exec(step);
  if (!uses || !dropComment(uses[1]).startsWith('actions/setup-node@')) return null;
  const version = /^\s*node-version:\s*(\S.*)$/m.exec(step);
  return { uses: dropComment(uses[1]), version: version ? dropComment(version[1]) : null };
}

function nodeSetupFindings(workflows, pin) {
  const findings = [];
  for (const [file, text] of Object.entries(workflows)) {
    for (const job of workflowJobs(text)) {
      let provisioned = false;
      for (const step of job.steps) {
        const setup = setupNodePin(step);
        if (setup) {
          if (setup.uses !== pin.uses || setup.version !== pin.version)
            findings.push(file + ' job ' + job.name + ': setup-node differs from the shared pin');
          else provisioned = true;
        }
        const run = /^\s*(?:- )?run:/m.exec(step);
        if (run && nodeTool.test(step.slice(run.index)) && !provisioned) {
          findings.push(file + ' job ' + job.name + ': runs Node tooling without an earlier pinned setup-node step');
          break;
        }
      }
    }
  }
  return findings;
}

test('every shared workflow job sets up the pinned Node before running node, npm or npx', () => {
  const root = new URL('../.github/workflows/', import.meta.url);
  const all = Object.fromEntries(readdirSync(root).filter(name => /\.ya?ml$/.test(name))
    .map(name => [name, readFileSync(new URL(name, root), 'utf8')]));
  const owned = JSON.parse(readFileSync(new URL('../workflow-ownership.json', import.meta.url), 'utf8')).workflowOwned
    .filter(path => path.startsWith('.github/workflows/')).map(path => path.slice('.github/workflows/'.length));
  // The source repository owns every workflow file; adopters' check/nightly stay project-owned.
  const shared = Object.hasOwn(all, 'fleet-drift.yml') ? Object.keys(all) : owned;
  assert(owned.length > 0 && owned.every(name => Object.hasOwn(all, name)), 'Missing shared workflow file.');
  const lifecycleSetup = workflowJobs(all['lifecycle.yml']).flatMap(job => job.steps).map(setupNodePin).find(Boolean);
  assert(lifecycleSetup?.uses && lifecycleSetup.version, 'lifecycle.yml must carry the shared Node pin.');
  assert.match(lifecycleSetup.uses, /^actions\/setup-node@[0-9a-f]{40}$/);
  const workflows = Object.fromEntries(shared.map(name => [name, all[name]]));
  assert.deepEqual(nodeSetupFindings(workflows, lifecycleSetup), []);
  for (const name of shared) assert(workflowJobs(workflows[name]).length > 0, 'Unreadable jobs in ' + name);

  const lifecycle = all['lifecycle.yml'];
  const setupStep = /      - name: Set up Node\n(?:        .*\n)+?(?=      - )/.exec(lifecycle)[0];
  const variants = {
    missing: lifecycle.replace(setupStep, ''),
    late: lifecycle.replace(setupStep, '') + setupStep.replace(/\n$/, ''),
    version: lifecycle.replace("node-version: '22'", "node-version: '20'"),
    sha: lifecycle.replace(lifecycleSetup.uses, 'actions/setup-node@' + '0'.repeat(40)),
    npx: lifecycle.replace(setupStep, '').replace('run: node ci/lifecycle.mjs reconcile', 'run: |\n          echo start\n          npx openspec validate'),
  };
  for (const [kind, text] of Object.entries(variants)) {
    assert.notEqual(text, lifecycle, kind);
    assert.match(nodeSetupFindings({ 'lifecycle.yml': text }, lifecycleSetup).join('\n'), /lifecycle\.yml job lifecycle: /, kind);
  }
  const unfixed = all['risk-floor.yml'].replace(/      - name: Set up Node\n(?:        .*\n)+?(?=      - )/, '');
  assert.deepEqual(nodeSetupFindings({ 'risk-floor.yml': unfixed }, lifecycleSetup),
    ['risk-floor.yml job risk-floor: runs Node tooling without an earlier pinned setup-node step']);
});

// A concurrency group lets GitHub cancel an in-progress or replaced pending run.
// A cancelled run of a context the merge policy requires blocks the PR until a
// manual rerun, e.g. pr-labels when a PR is opened with its label (#78).
// API contexts are published through the checks API by the trusted lifecycle
// and risk-floor runs, keyed to the head SHA; they are not job contexts.
const apiContexts = new Set(['verified-phase-handoff', 'verified-issue-risk-low', 'verified-issue-risk-normal', 'verified-merge-gate']);
function cancellableRequiredContexts(workflows, mergify) {
  const required = new Set([...mergify.matchAll(/check-success = @github-actions\/([A-Za-z0-9_.-]+)/g)].map(m => m[1])
    .filter(name => !apiContexts.has(name)));
  assert(required.has('check') && required.has('pr-labels'), 'No required job contexts found in .mergify.yml.');
  const findings = [];
  for (const [file, text] of Object.entries(workflows)) {
    const contexts = [...text.matchAll(/^    name:\s*['"]?([^'"\s#]+)['"]?\s*(?:#.*)?$/gm)].map(m => m[1]);
    if (contexts.some(name => required.has(name)) && /^(?: {4})?concurrency:/m.test(text)) {
      findings.push(file + ': required context ' + contexts.filter(name => required.has(name)).join(', ') + ' can be cancelled by concurrency');
    }
  }
  return findings;
}

test('workflows producing a required merge context never declare cancellable concurrency', () => {
  const root = new URL('../.github/workflows/', import.meta.url);
  const all = Object.fromEntries(readdirSync(root).filter(name => /\.ya?ml$/.test(name))
    .map(name => [name, readFileSync(new URL(name, root), 'utf8')]));
  const owned = JSON.parse(readFileSync(new URL('../workflow-ownership.json', import.meta.url), 'utf8')).workflowOwned
    .filter(path => path.startsWith('.github/workflows/')).map(path => path.slice('.github/workflows/'.length));
  const shared = Object.hasOwn(all, 'fleet-drift.yml') ? Object.keys(all) : owned;
  const mergify = readFileSync(new URL('../.mergify.yml', import.meta.url), 'utf8');
  const workflows = Object.fromEntries(shared.map(name => [name, all[name]]));
  assert.deepEqual(cancellableRequiredContexts(workflows, mergify), []);
  assert(Object.hasOwn(workflows, 'pr-labels.yml'), 'pr-labels.yml is a shared workflow.');

  const group = 'concurrency:\n  group: openspec-pr-labels-${{ github.event.pull_request.number }}\n  cancel-in-progress: true\n\n';
  const old = all['pr-labels.yml'].replace('jobs:\n', group + 'jobs:\n');
  assert.deepEqual(cancellableRequiredContexts({ 'pr-labels.yml': old }, mergify),
    ['pr-labels.yml: required context pr-labels can be cancelled by concurrency']);
  const pending = old.replace('cancel-in-progress: true', 'cancel-in-progress: false');
  assert.equal(cancellableRequiredContexts({ 'pr-labels.yml': pending }, mergify).length, 1);
  if (all['check.yml']) {
    const jobLevel = all['check.yml'].replace(/(\n    runs-on:)/, '\n    concurrency:\n      group: check-${{ github.ref }}\n      cancel-in-progress: true$1');
    assert.notEqual(jobLevel, all['check.yml']);
    assert.equal(cancellableRequiredContexts({ 'check.yml': jobLevel }, mergify).length, 1);
  }
  assert.deepEqual(cancellableRequiredContexts({ 'risk-floor.yml': all['risk-floor.yml'] }, mergify), []);
  // Every API context the policy requires is a known trusted API context.
  for (const name of mergify.matchAll(/check-success = @github-actions\/(verified-[A-Za-z0-9_.-]+)/g)) {
    assert(apiContexts.has(name[1]), name[1]);
  }
  assert(mergify.includes('check-success = @github-actions/verified-merge-gate'));
});
