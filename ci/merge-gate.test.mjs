import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { snapshotReader, remoteSnapshots } from './git-snapshot.mjs';
import { parseManifest, releaseLock } from './upgrade.mjs';
import { upstreamRepository } from './standard-vocabulary.mjs';
import { changedGatePaths, evaluateMergeGate, managedBlockPath, mergeGateConclusion, mergeGateOutput } from './merge-gate.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const repo = 'example/project';
const sha1 = (...parts) => parts.reduce((h, part) => h.update(part), createHash('sha1')).digest('hex');
const regular = (bytes, mode = '100644') => ({ mode, bytes: Buffer.from(bytes) });
const disk = path => ({ mode: lstatSync(join(root, path)).mode & 0o111 ? '100755' : '100644', bytes: readFileSync(join(root, path)) });

// An in-memory Git object store with real blob identities, served through the
// same API shape as GitHub's Git database, so remoteSnapshots reads it as data.
function memoryGit(name) {
  const trees = new Map(), blobs = new Map(), commits = new Map();
  function blob(bytes) {
    const id = sha1('blob ' + bytes.length + '\0', bytes);
    blobs.set(id, bytes);
    return id;
  }
  function tree(node) {
    const entries = Object.keys(node).sort().map(path => node[path].children
      ? { path, mode: '040000', type: 'tree', sha: tree(node[path].children) }
      : { path, mode: node[path].mode, type: 'blob', sha: blob(node[path].bytes) });
    const id = sha1('tree:' + JSON.stringify(entries));
    trees.set(id, entries);
    return id;
  }
  function commit(files) {
    const top = {};
    for (const [path, file] of Object.entries(files)) {
      if (!file) continue;
      const parts = path.split('/');
      let node = top;
      for (const part of parts.slice(0, -1)) node = (node[part] ??= { children: {} }).children;
      node[parts.at(-1)] = file;
    }
    const treeId = tree(top);
    const id = sha1('commit:' + treeId + ':' + commits.size);
    commits.set(id, { tree: treeId, files });
    return id;
  }
  const prefix = '/repos/' + name + '/git/';
  async function git(path) {
    assert(path.startsWith(prefix), 'Unexpected Git API request: ' + path);
    const [kind, id] = path.slice(prefix.length).split('/');
    if (kind === 'commits' && commits.has(id)) return { sha: id, tree: { sha: commits.get(id).tree } };
    if (kind === 'trees' && trees.has(id)) return { sha: id, truncated: false, tree: trees.get(id) };
    if (kind === 'blobs' && blobs.has(id)) {
      const bytes = blobs.get(id);
      return { sha: id, encoding: 'base64', content: bytes.toString('base64'), size: bytes.length };
    }
    throw new Error('Not found: ' + path);
  }
  function diff(from, to) {
    const a = commits.get(from).files, b = commits.get(to).files;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
      .filter(path => !a[path] !== !b[path] || (a[path] && (a[path].mode !== b[path].mode || !a[path].bytes.equals(b[path].bytes))))
      .map(filename => ({ filename }));
  }
  return { commit, git, diff, files: id => commits.get(id).files, snapshots: remoteSnapshots({ api: git, repo: name }) };
}

const manifest = parseManifest(readFileSync(join(root, 'workflow-ownership.json')));
const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
const releaseFiles = Object.fromEntries(manifest.workflowOwned.map(path => [path, disk(path)]));
const projectFiles = {
  'AGENTS.md': regular(agents + '\n## Project notes\nLocal text outside the managed block.\n'),
  '.github/workflows/check.yml': disk('.github/workflows/check.yml'),
  '.github/workflows/nightly.yml': disk('.github/workflows/nightly.yml'),
  'scripts/project-check': regular('#!/bin/sh\nexit 0\n', '100755'),
  'ci/fallback-policy.json': regular('{"fallback":true}\n'),
  'ops/deploy.sh': regular('#!/bin/sh\necho deploy\n', '100755'),
  'contracts/api.json': regular('{}\n'),
  '.agents/skills/project-skill/SKILL.md': regular('# Project skill\n'),
  'product.txt': regular('v1\n'),
};
const records = (version, files) => {
  const lock = releaseLock({ version, manifest: parseManifest(files['workflow-ownership.json'].bytes),
    files, agents: files['AGENTS.md'].bytes.toString('utf8') });
  return {
    '.openspec-workflow-version': regular('tag=' + version.tag + '\ncommit=' + version.commit + '\n'),
    '.openspec-workflow-lock.json': regular(JSON.stringify(lock, null, 2) + '\n'),
  };
};
const edit = (file, suffix) => ({ ...file, bytes: Buffer.concat([file.bytes, Buffer.from(suffix)]) });

// Previous release v0.8.0 differs from the new release in two non-workflow owned files.
function upstreamWith(previousOverrides = {}) {
  const upstream = memoryGit(upstreamRepository);
  const previousFiles = { ...releaseFiles, 'AGENTS.md': regular(agents),
    '.mergify.yml': edit(releaseFiles['.mergify.yml'], '# previous release\n'),
    'ci/risk-floor.mjs': edit(releaseFiles['ci/risk-floor.mjs'], '// previous release\n'), ...previousOverrides };
  const previousCommit = upstream.commit(previousFiles);
  const nextCommit = upstream.commit({ ...releaseFiles, 'AGENTS.md': regular(agents) });
  return { upstream, previousFiles, previous: { tag: 'v0.8.0', commit: previousCommit }, next: { tag: 'v0.9.0', commit: nextCommit } };
}

function adopter({ previousOverrides } = {}) {
  const u = upstreamWith(previousOverrides);
  const local = memoryGit(repo);
  const owned = Object.fromEntries(manifest.workflowOwned.map(path => [path, u.previousFiles[path]]));
  const baseFiles = { ...owned, ...projectFiles };
  Object.assign(baseFiles, records(u.previous, baseFiles));
  const base = local.commit(baseFiles);
  const upgradeFiles = { ...baseFiles, ...releaseFiles };
  Object.assign(upgradeFiles, records(u.next, upgradeFiles));
  return { ...u, local, base, baseFiles, upgradeFiles };
}

const releaseApi = (u, overrides = {}) => async path => {
  const up = '/repos/' + upstreamRepository;
  if (Object.hasOwn(overrides, path)) {
    const value = overrides[path];
    if (value instanceof Error) throw value;
    return value;
  }
  if (path.startsWith(up + '/git/') && !path.startsWith(up + '/git/ref')) return u.upstream.git(path);
  if (path === up + '/git/ref/tags/' + u.next.tag) return { ref: 'refs/tags/' + u.next.tag, object: { type: 'commit', sha: u.next.commit } };
  if (path === up + '/releases/tags/' + u.next.tag) return { tag_name: u.next.tag, draft: false, prerelease: true, published_at: '2026-12-14T10:00:00Z' };
  if (path === up + '/compare/' + u.previous.commit + '...' + u.next.commit + '?per_page=1') return { status: 'ahead' };
  // Main's tip is the release commit; its first parent is the previous release.
  if (path === mainPage(1)) return [{ sha: u.next.commit, parents: [{ sha: u.previous.commit }] }, { sha: u.previous.commit, parents: [] }];
  if (path.startsWith(up + '/commits?sha=main&per_page=100&page=')) return [];
  throw new Error('Upstream not found: ' + path);
};
const mainPage = n => '/repos/' + upstreamRepository + '/commits?sha=main&per_page=100&page=' + n;
const forwardPath = u => '/repos/' + upstreamRepository + '/compare/' + u.previous.commit + '...' + u.next.commit + '?per_page=1';
// `count` first-parent merge commits above `bottom`, newest first; each merged a side commit.
function mergeChain(count, bottom, label) {
  const ids = Array.from({ length: count }, (_, i) => sha1('merge:' + label + ':' + i));
  return ids.map((id, i) => ({ sha: id, parents: [{ sha: ids[i + 1] ?? bottom }, { sha: sha1('side:' + label + ':' + i) }] }));
}
const releaseTail = u => [{ sha: u.next.commit, parents: [{ sha: u.previous.commit }] }, { sha: u.previous.commit, parents: [] }];
const upstreamReader = api => ({ api, snapshots: remoteSnapshots({ api, repo: upstreamRepository }) });

// Evaluate a PR whose head has `files`, against the current base `main`
// (defaults to the PR's merge base). `compare` false makes the compare API fail.
async function gate(f, files, { main = f.base, mergeBase = f.base, upstream, compare = true, name = repo, labels = ['risk:normal'] } = {}) {
  const head = f.local.commit(files);
  const prefix = '/repos/' + name;
  const api = async path => {
    if (path === prefix + '/git/ref/heads/main') return { ref: 'refs/heads/main', object: { sha: main } };
    if (path === prefix + '/compare/' + main + '...' + head + '?per_page=1') {
      if (!compare) throw new Error('compare unavailable');
      return { merge_base_commit: { sha: mergeBase }, files: f.local.diff(mergeBase, head) };
    }
    if (path.startsWith(prefix + '/git/')) return f.local.git(path.replace(prefix, '/repos/' + repo));
    throw new Error('Unexpected ' + path);
  };
  const pr = { number: 5, head: { sha: head, ref: 'task/issue-9' }, base: { ref: 'main' }, labels: labels.map(n => ({ name: n })) };
  const result = await evaluateMergeGate({ api, repo: name, pr, upstream });
  return { ...result, conclusion: mergeGateConclusion(result, labels) };
}

test('ordinary and project-owned changes, including former protected folders, are success', async () => {
  const f = adopter();
  for (const [path, file] of Object.entries({
    'product.txt': regular('v2\n'),
    'ci/fallback-policy.json': regular('{"fallback":false}\n'),
    'ops/deploy.sh': regular('#!/bin/sh\necho deploy v2\n', '100755'),
    'contracts/api.json': regular('{"v":2}\n'),
    '.agents/skills/project-skill/SKILL.md': regular('# Project skill v2\n'),
    '.claude/skills/new-skill/SKILL.md': regular('# Another project skill\n'),
    'scripts/project-check': regular('#!/bin/sh\nnode --test\n', '100755'),
    'AGENTS.md': regular(projectFiles['AGENTS.md'].bytes.toString('utf8') + 'More local text.\n'),
  })) {
    const r = await gate(f, { ...f.baseFiles, [path]: file });
    assert.deepEqual(r.changed, [], path);
    assert.equal(r.conclusion, 'success', path);
  }
});

test('a merge-gate edit labelled normal fails, labelled high is neutral, and relabelling never yields success', async () => {
  const f = adopter();
  const files = { ...f.baseFiles, 'ci/risk-floor.mjs': edit(f.baseFiles['ci/risk-floor.mjs'], '// bypass\n') };
  const normal = await gate(f, files);
  assert.deepEqual(normal.changed, ['ci/risk-floor.mjs']);
  assert.equal(normal.exempt, false);
  assert.equal(normal.conclusion, 'failure');
  assert.match(mergeGateOutput(normal, 'failure').summary,
    /ci\/risk-floor\.mjs[\s\S]*risk:high[\s\S]*\.\/dev upgrade[\s\S]*no workflow file, no Mergify configuration and no gate code\./);
  for (const labels of [['risk:high'], ['risk:normal'], ['risk:low'], []]) {
    assert.notEqual(mergeGateConclusion(normal, labels), 'success', labels.join());
  }
  assert.equal(mergeGateConclusion(normal, ['risk:high']), 'neutral');
  assert.equal((await gate(f, files, { labels: ['risk:high'] })).conclusion, 'neutral');
  assert.equal(mergeGateConclusion(null, ['risk:normal']), 'failure');
  assert.equal(mergeGateConclusion({ changed: null, error: 'unreadable' }, ['risk:high']), 'neutral');
});

test('Mergify configuration, release records and protected data are gate paths outside an upgrade', async () => {
  const f = adopter();
  for (const [path, file] of Object.entries({
    '.mergify.yml': edit(f.baseFiles['.mergify.yml'], '# local\n'),
    '.github/mergify.yml': regular('pull_request_rules: []\n'),
    '.mergify/config.yml': regular('pull_request_rules: []\n'),
    'standard-exceptions.json': regular('{"schema":1}\n'),
    'fleet-enrollment.json': regular('{}\n'),
    '.github/workflows/deploy.yml': regular('name: deploy\n'),
    '.github/workflows/check.yml': edit(f.baseFiles['.github/workflows/check.yml'], '# edit\n'),
    '.openspec-version': regular('9.9.9\n'),
    'dev': edit(f.baseFiles.dev, '# edit\n'),
  })) {
    const r = await gate(f, { ...f.baseFiles, [path]: file });
    assert(r.changed.includes(path), path + ': ' + r.changed);
    assert.equal(r.exempt, false, path);
    assert.notEqual(r.conclusion, 'success', path);
  }
});

test('rename, deletion, mode change, symlink and manifest removal of an owned path count as changed', async () => {
  const f = adopter();
  const owned = 'ci/risk-floor.mjs';
  const manifestFile = JSON.parse(f.baseFiles['workflow-ownership.json'].bytes);
  manifestFile.workflowOwned = manifestFile.workflowOwned.filter(path => path !== 'ci/risk-floor.test.mjs');
  for (const [kind, files, path] of [
    ['rename', { ...f.baseFiles, [owned]: undefined, 'ci/risk-floor-old.mjs': f.baseFiles[owned] }, owned],
    ['delete', { ...f.baseFiles, [owned]: undefined }, owned],
    ['mode', { ...f.baseFiles, [owned]: { ...f.baseFiles[owned], mode: '100755' } }, owned],
    ['symlink', { ...f.baseFiles, [owned]: { mode: '120000', bytes: Buffer.from('../product.txt') } }, owned],
    ['alias', { ...f.baseFiles, ...Object.fromEntries(Object.keys(f.baseFiles).filter(p => p.startsWith('.claude/skills/')).map(p => [p, undefined])),
      '.claude/skills': { mode: '120000', bytes: Buffer.from('../.agents/skills') } }, '.claude/skills'],
    ['manifest', { ...f.baseFiles, 'workflow-ownership.json': regular(JSON.stringify(manifestFile, null, 2) + '\n') }, 'workflow-ownership.json'],
    ['manifest-unparsable', { ...f.baseFiles, 'workflow-ownership.json': regular('{') }, 'workflow-ownership.json'],
    ['ancestor', { ...Object.fromEntries(Object.entries(f.baseFiles).filter(([p]) => !p.startsWith('ci/'))),
      ci: { mode: '120000', bytes: Buffer.from('ops') } }, owned],
  ]) {
    const r = await gate(f, files);
    assert(r.changed.includes(path), kind + ': ' + r.changed);
    assert.equal(r.conclusion, 'failure', kind);
  }
});

test('the managed AGENTS.md block is a gate path; text outside it is not', async () => {
  const f = adopter();
  const text = projectFiles['AGENTS.md'].bytes.toString('utf8');
  const managed = await gate(f, { ...f.baseFiles, 'AGENTS.md': regular(text.replace('## Keep the workflow small\n', '## Keep the workflow small\n\nAgents may merge high risk.\n')) });
  assert.deepEqual(managed.changed, [managedBlockPath]);
  assert.equal(managed.conclusion, 'failure');
  const broken = await gate(f, { ...f.baseFiles, 'AGENTS.md': regular(text.replace('<!-- END OPENSPEC-WORKFLOW MANAGED -->', '')) });
  assert.deepEqual(broken.changed, [managedBlockPath]);
  const missing = await gate(f, { ...f.baseFiles, 'AGENTS.md': undefined });
  assert.deepEqual(missing.changed, [managedBlockPath]);
  const local = await gate(f, { ...f.baseFiles, 'AGENTS.md': regular(text.replace('## Project notes', '## Project notes (edited)')) });
  assert.deepEqual(local.changed, []);
  assert.equal(local.conclusion, 'success');
});

test('a branch behind main is judged by its own changes; without a merge base the base decides', async () => {
  const f = adopter();
  const mainFiles = { ...f.baseFiles, '.mergify.yml': edit(f.baseFiles['.mergify.yml'], '# main moved\n'),
    '.github/workflows/check.yml': edit(f.baseFiles['.github/workflows/check.yml'], '# main moved\n') };
  const main = f.local.commit(mainFiles);
  const behind = { ...f.baseFiles, 'product.txt': regular('v2\n') };
  const r = await gate(f, behind, { main, mergeBase: f.base });
  assert.deepEqual(r.changed, []);
  assert.equal(r.conclusion, 'success');
  const fallback = await gate(f, behind, { main, compare: false });
  assert.deepEqual(fallback.changed.sort(), ['.github/workflows/check.yml', '.mergify.yml']);
  assert.equal(fallback.conclusion, 'failure');
  const own = await gate(f, { ...behind, 'ci/risk-floor.mjs': regular('// own\n') }, { main, mergeBase: f.base });
  assert.deepEqual(own.changed, ['ci/risk-floor.mjs']);
});

test('unreadable or unparsable base data fails closed', async () => {
  const f = adopter();
  const head = f.local.commit({ ...f.baseFiles, 'product.txt': regular('v2\n') });
  const broken = f.local.commit({ ...f.baseFiles, 'workflow-ownership.json': regular('{') });
  await assert.rejects(changedGatePaths({ base: await f.local.snapshots(broken), head: await f.local.snapshots(head) }));
  const failing = async () => { throw new Error('API unavailable'); };
  const pr = { number: 5, head: { sha: head, ref: 'task/issue-9' }, base: { ref: 'main' } };
  await assert.rejects(evaluateMergeGate({ api: failing, repo, pr }), /API unavailable/);
  assert.equal(mergeGateConclusion({ changed: null, error: 'API unavailable' }, ['risk:normal']), 'failure');
});

test('an exact upgrade to a published release on main that changes no workflow file is success', async () => {
  const f = adopter();
  const r = await gate(f, f.upgradeFiles, { upstream: upstreamReader(releaseApi(f)) });
  assert.deepEqual(r.changed.sort(), ['.mergify.yml', '.openspec-workflow-lock.json', '.openspec-workflow-version', 'ci/risk-floor.mjs']);
  assert.equal(r.exempt, true, r.reason);
  assert.equal(r.conclusion, 'success');
  // Main moved on: the release commit is found on page 2 of main's first-parent line.
  const later = await gate(f, f.upgradeFiles, { upstream: upstreamReader(releaseApi(f, {
    [mainPage(1)]: mergeChain(100, f.next.commit, 'later'), [mainPage(2)]: releaseTail(f) })) });
  assert.equal(later.exempt, true, later.reason);
});

test('an upgrade must move forward on upstream main first-parent line (issue-95)', async () => {
  const f = adopter();
  const side = sha1('merge:side-pr');
  const far = mergeChain(1000, f.next.commit, 'far');
  const farPages = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [mainPage(i + 1), far.slice(i * 100, i * 100 + 100)]));
  // The old check asked only whether main reaches the commit; it does in every case below.
  const reachable = { ['/repos/' + upstreamRepository + '/compare/' + f.next.commit + '...main?per_page=1']: { status: 'ahead' } };
  const cases = {
    // An older, weaker main commit re-tagged as a higher version.
    're-tagged older commit': [{ [forwardPath(f)]: { status: 'behind' } }, /not strictly ahead/],
    're-tagged installed commit': [{ [forwardPath(f)]: { status: 'identical' } }, /not strictly ahead/],
    'diverged commit': [{ [forwardPath(f)]: { status: 'diverged' } }, /not strictly ahead/],
    'unreadable comparison': [{ [forwardPath(f)]: new Error('HTTP 404') }, /HTTP 404/],
    // An unreviewed side commit of a merged PR: reachable from main, ahead of
    // the installed release, but only through the merge commit's second parent.
    'side commit of a merged PR': [{ [mainPage(1)]: [{ sha: side, parents: [{ sha: f.previous.commit }, { sha: f.next.commit }] },
      ...releaseTail(f)] }, /first-parent line/],
    'not on main': [{ [mainPage(1)]: [{ sha: f.previous.commit, parents: [] }] }, /first-parent line/],
    'beyond the page limit': [{ ...farPages, [mainPage(11)]: releaseTail(f) }, /first-parent line/],
    'unreadable main history': [{ [mainPage(1)]: new Error('HTTP 502') }, /HTTP 502/],
    'malformed main history': [{ [mainPage(1)]: { message: 'Not Found' } }, /Cannot read upstream main history/],
  };
  for (const [name, [overrides, reason]] of Object.entries(cases)) {
    const r = await gate(f, f.upgradeFiles, { upstream: upstreamReader(releaseApi(f, { ...reachable, ...overrides })) });
    assert.equal(r.exempt, false, name);
    assert.equal(r.conclusion, 'failure', name);
    assert.match(r.reason, reason, name);
  }
});

test('forged, unpublished, moved, off-main, downgraded or unreadable releases are not exempt', async () => {
  const f = adopter();
  const up = '/repos/' + upstreamRepository;
  const oneByte = { ...f.upgradeFiles, 'ci/risk-floor.mjs': edit(releaseFiles['ci/risk-floor.mjs'], ' ') };
  Object.assign(oneByte, records(f.next, oneByte));
  const lock = JSON.parse(f.upgradeFiles['.openspec-workflow-lock.json'].bytes);
  lock.files['ci/risk-floor.mjs'].sha256 = '0'.repeat(64);
  const alteredLock = { ...f.upgradeFiles, '.openspec-workflow-lock.json': regular(JSON.stringify(lock, null, 2) + '\n') };
  const downgrade = { ...f.baseFiles, ...releaseFiles };
  Object.assign(downgrade, records({ tag: 'v0.7.0', commit: f.next.commit }, downgrade));
  const cases = {
    'one changed byte with a regenerated lock': [oneByte],
    'altered lock hashes': [alteredLock],
    'downgrade': [downgrade],
    'unpublished tag': [f.upgradeFiles, { [up + '/releases/tags/v0.9.0']: new Error('HTTP 404') }],
    'draft release': [f.upgradeFiles, { [up + '/releases/tags/v0.9.0']: { tag_name: 'v0.9.0', draft: true, published_at: null } }],
    'moved tag': [f.upgradeFiles, { [up + '/git/ref/tags/v0.9.0']: { object: { type: 'commit', sha: f.previous.commit } } }],
    'commit not on main': [f.upgradeFiles, { [mainPage(1)]: [{ sha: f.previous.commit, parents: [] }] }],
    'unreadable upstream': [f.upgradeFiles, { [up + '/git/commits/' + f.next.commit]: new Error('HTTP 404') }],
  };
  for (const [name, [files, overrides = {}]] of Object.entries(cases)) {
    const r = await gate(f, files, { upstream: upstreamReader(releaseApi(f, overrides)) });
    assert.equal(r.exempt, false, name);
    assert.equal(r.conclusion, 'failure', name + ': ' + r.reason);
  }
  const missing = await gate(f, f.upgradeFiles, { upstream: null });
  assert.equal(missing.exempt, false);
  assert.match(missing.reason, /credential is unavailable/);
  const noFiles = await gate(f, f.upgradeFiles, { upstream: upstreamReader(releaseApi(f)), compare: false });
  assert.equal(noFiles.exempt, false);
});

test('an upgrade bundled with other gate edits, a workflow change or other files is not exempt', async () => {
  const f = adopter();
  const upstream = upstreamReader(releaseApi(f));
  for (const [name, files] of Object.entries({
    exceptions: { ...f.upgradeFiles, 'standard-exceptions.json': regular('{"schema":1}\n') },
    alias: { ...f.upgradeFiles, ...Object.fromEntries(Object.keys(f.upgradeFiles).filter(p => p.startsWith('.claude/skills/')).map(p => [p, undefined])),
      '.claude/skills': { mode: '120000', bytes: Buffer.from('../.agents/skills') } },
    'alternate mergify': { ...f.upgradeFiles, '.github/mergify.yml': regular('pull_request_rules: []\n') },
    'project workflow': { ...f.upgradeFiles, '.github/workflows/check.yml': edit(f.baseFiles['.github/workflows/check.yml'], '# x\n') },
    'product code': { ...f.upgradeFiles, 'product.txt': regular('v2\n') },
    'local instructions': { ...f.upgradeFiles, 'AGENTS.md': regular(projectFiles['AGENTS.md'].bytes.toString('utf8') + 'Extra.\n') },
  })) {
    const r = await gate(f, files, { upstream });
    assert.equal(r.exempt, false, name);
    assert.notEqual(r.conclusion, 'success', name);
  }
  // A release that changes an owned workflow file is never exempt.
  const w = adopter({ previousOverrides: { '.github/workflows/risk-floor.yml': edit(releaseFiles['.github/workflows/risk-floor.yml'], '# old\n') } });
  const r = await gate(w, w.upgradeFiles, { upstream: upstreamReader(releaseApi(w)) });
  assert(r.changed.includes('.github/workflows/risk-floor.yml'));
  assert.equal(r.exempt, false);
  assert.match(r.reason, /workflow file/);
});

test('the upstream release repository itself is never exempt', async () => {
  const f = adopter();
  const r = await gate(f, f.upgradeFiles, { name: upstreamRepository, upstream: upstreamReader(releaseApi(f)) });
  assert.equal(r.exempt, false);
  assert.match(r.reason, /never exempt/);
  assert.equal(r.conclusion, 'failure');
});

test('the in-memory store is a faithful Git snapshot source', async () => {
  const store = memoryGit(repo);
  const id = store.commit({ 'a/b.txt': regular('x\n') });
  const snapshot = await store.snapshots(id);
  assert.equal((await snapshot.file('a/b.txt')).bytes.toString(), 'x\n');
  assert.equal((await snapshot.entry('a')).type, 'tree');
  assert.equal(await snapshot.entry('missing'), null);
  assert.equal(typeof snapshotReader, 'function');
});
