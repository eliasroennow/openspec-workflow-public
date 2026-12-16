import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { begin, end, repositoryDefinitions, resolvePolicy, generatePolicy, setupLocal,
  issueSnapshot, originRepository, managedRange, updateManaged, verifyManaged, instructionsLocal } from './onboarding.mjs';
import { parseIntakePolicy, assertPolicyTransition } from './issue-metadata.mjs';

const repo = 'example/project', prefix = '/repos/' + repo;
const sha = n => n.toString(16).padStart(40, '0');
const connection = nodes => ({ nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } });
const field = (name, id, options) => ({ name, dataType: 'SINGLE_SELECT', fullDatabaseId: String(id),
  options: options.map((name, i) => ({ name, fullDatabaseId: String(id * 10 + i + 1) })) });
const schema = () => ({ repository: { nameWithOwner: repo,
  issueTypes: connection(['Task','Feature','Bug','Harness'].map(name => ({ name, isEnabled: true }))),
  issueFields: connection([field('Priority', 101, ['Urgent','High','Medium','Low']),
    field('Effort', 102, ['High','Medium','Low']), { name: 'Target date', dataType: 'DATE' }]),
} });
const defs = () => repositoryDefinitions(schema(), repo);
const expected = cutoff => ({ repository: repo, legacyThroughIssue: cutoff, fieldIds: { Priority: 101, Effort: 102 } });
const item = (number, extra = {}) => ({ number, id: number + 100, repository_url: 'https://api.github.com' + prefix, ...extra });

function fixture({ policy = null, lists = [[item(1), item(7, { pull_request: {} }), item(4, { state: 'closed' })]], drift = false, data = schema() } = {}) {
  let index = 0, refs = 0;
  const calls = [];
  return { calls, client: {
    async api(path, req) {
      assert(req === undefined || !req.method || req.method === 'GET', 'Onboarding must be read-only on GitHub');
      calls.push(path);
      if (path === prefix) return { full_name: repo, default_branch: 'main' };
      if (path === prefix + '/git/ref/heads/main') return { object: { sha: drift && refs++ > 0 ? sha(9) : sha(1) } };
      if (path === prefix + '/git/commits/' + sha(1)) return { tree: { sha: sha(2) } };
      if (path === prefix + '/git/trees/' + sha(2)) return { truncated: false, tree: [{ path: '.github', type: 'tree', mode: '040000', sha: sha(3) }] };
      if (path === prefix + '/git/trees/' + sha(3)) return { truncated: false, tree: policy ?
        [{ path: 'issue-intake.json', type: 'blob', mode: '100644', sha: sha(4) }] : [] };
      if (path === prefix + '/git/blobs/' + sha(4)) return { encoding: 'base64', content: Buffer.from(JSON.stringify(policy)).toString('base64') };
      throw Error('Unexpected API ' + path);
    },
    async graphql(query, variables) {
      calls.push('graphql');
      assert.match(query, /issueFields/);
      assert.deepEqual(variables, { owner: 'example', name: 'project' });
      return structuredClone(data);
    },
    async list(path) {
      calls.push(path);
      assert.equal(path, prefix + '/issues?state=all&sort=created&direction=desc');
      return structuredClone(lists[Math.min(index++, lists.length - 1)]);
    },
  } };
}

test('repository schema requires identity, complete connections, enabled types and exact native options', () => {
  assert.deepEqual(resolvePolicy({ repo, definitions: defs(), cutoff: 7 }), expected(7));
  for (const mutate of [
    d => d.repository.nameWithOwner = 'other/repo',
    d => d.repository.issueFields.pageInfo.hasNextPage = true,
    d => d.repository.issueTypes.totalCount++,
    d => d.repository.issueTypes.nodes[3].isEnabled = false,
    d => d.repository.issueFields.nodes[0].fullDatabaseId = '9007199254740993',
    d => d.repository.issueFields.nodes[0].options.pop(),
    d => { d.repository.issueFields.nodes.push(field('Effort', 999, ['High','Medium','Low'])); d.repository.issueFields.totalCount++; },
  ]) {
    const d = schema(); mutate(d);
    assert.throws(() => resolvePolicy({ repo, definitions: repositoryDefinitions(d, repo), cutoff: 7 }));
  }
});

test('initial setup counts all issue/PR numbers and freezes the exact verified boundary', async () => {
  const f = fixture();
  assert.deepEqual(await generatePolicy(f.client, repo), expected(7));
  assert.equal(f.calls.filter(x => x.includes('/issues?state=all')).length, 2);
  assert.deepEqual(await generatePolicy(fixture({ lists: [[]] }).client, repo), expected(0));
  const rerun = fixture({ lists: [[item(999)]] });
  assert.deepEqual(await generatePolicy(rerun.client, repo, expected(7)), expected(7));
  assert(!rerun.calls.some(x => x.includes('/issues?state=all')));
  const committed = fixture({ policy: { legacyThroughIssue: 7 } });
  assert.deepEqual(await generatePolicy(committed.client, repo), expected(7));
  assert(!committed.calls.some(x => x.includes('/issues?state=all')));
});

test('setup rejects changed enumeration, wrong repo, drift, cutoff resets and unbound copied policy', async () => {
  await assert.rejects(generatePolicy(fixture({ lists: [[item(1)], [item(1), item(2)]] }).client, repo), /population changed/);
  await assert.rejects(generatePolicy(fixture({ drift: true }).client, repo), /Default branch changed/);
  await assert.rejects(generatePolicy(fixture({ lists: [[item(1), item(1)]] }).client, repo), /Duplicate/);
  await assert.rejects(generatePolicy(fixture({ lists: [[item(1, { repository_url: 'https://api.github.com/repos/other/repo' })]] }).client, repo), /identity/);
  assert.throws(() => resolvePolicy({ repo, definitions: defs(), staged: { legacyThroughIssue: 56 } }), /Unbound/);
  assert.throws(() => resolvePolicy({ repo, definitions: defs(), committed: expected(7), staged: expected(8) }), /cutoff differs/);
  assert.throws(() => resolvePolicy({ repo, definitions: defs(), committed: { ...expected(7), fieldIds: { Priority: 101, Effort: 999 } } }), /mapping changed/);
  assert.throws(() => parseIntakePolicy({ ...expected(7), repository: 'other/repo' }, repo), /another repository/);
});

test('policy transition cannot remove or change the reviewed cutoff, even outside setup', () => {
  assert.doesNotThrow(() => assertPolicyTransition({ legacyThroughIssue: 7 }, expected(7), repo));
  assert.doesNotThrow(() => assertPolicyTransition(null, expected(0), repo));
  assert.throws(() => assertPolicyTransition(expected(7), null, repo), /remove/);
  assert.throws(() => assertPolicyTransition(expected(7), expected(8), repo), /cutoff/);
  assert.throws(() => assertPolicyTransition(expected(7), expected(6), repo), /cutoff/);
  assert.throws(() => assertPolicyTransition(expected(7), { ...expected(7), repository: 'other/repo' }, repo), /another repository/);
});

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'openspec-onboarding-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function init(root) {
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.invalid');
}

test('local setup verifies the checkout, writes canonical policy, is idempotent and rejects symlinks', async t => {
  const root = temp(t); init(root);
  git(root, 'remote', 'add', 'origin', 'git@github.com:example/project.git');
  assert.equal(originRepository('https://github.com/example/project.git'), repo);
  assert.equal(originRepository('git@github.com:example/project.git'), repo);
  assert.equal(originRepository('ssh://git@github.com/example/project.git'), repo);
  assert.equal(originRepository('https://evil.invalid/example/project.git'), null);
  const f = fixture();
  assert.deepEqual(await setupLocal(f.client, repo, root), expected(7));
  const path = join(root, '.github/issue-intake.json');
  const original = readFileSync(path, 'utf8');
  assert.equal(original, JSON.stringify(expected(7), null, 2) + '\n');
  assert.deepEqual(await setupLocal(fixture({ lists: [[item(999)]] }).client, repo, root), expected(7));
  assert.equal(readFileSync(path, 'utf8'), original);
  writeFileSync(path, JSON.stringify(expected(8)));
  await assert.rejects(setupLocal(fixture({ policy: expected(7) }).client, repo, root), /cutoff differs/);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).legacyThroughIssue, 8);
  rmSync(path); symlinkSync(join(root, 'outside'), path);
  await assert.rejects(setupLocal(fixture().client, repo, root), /non-regular/);
});

const block = content => begin + '\n' + content + '\n' + end;
const previous = block('## Planning agent\n\nOld canonical rules.');
const target = block('## Planning agent\n\nNew canonical rules.');

test('managed instruction update replaces only exact old block and preserves CRLF and project bytes', () => {
  const prefix = '# AGENTS.md\r\n\r\n## Local\r\nProject rules.\r\n\r\n';
  const suffix = '\r\n\r\n## Other local instructions\r\nKeep these. \r\n';
  const old = previous.replace(/\n/g, '\r\n');
  const next = target.replace(/\n/g, '\r\n');
  const current = prefix + old + suffix;
  assert.equal(updateManaged(current, previous, target), prefix + next + suffix);
  assert.equal(updateManaged(prefix + next + suffix, previous, target), prefix + next + suffix);
  assert(verifyManaged(prefix + next + suffix, target));
  assert.equal(updateManaged(null, null, target), '# AGENTS.md\n\n' + target + '\n');
});

test('unmarked migration requires exact old release block, not a heading guess', () => {
  const shared = '## Planning agent\n\nOld canonical rules.';
  const current = '# AGENTS.md\n\nLocal instructions.\n\n' + shared + '\n\nOther local context.\n';
  assert.equal(updateManaged(current, previous, target), current.replace(shared, target));
  assert.throws(() => updateManaged(current.replace('Old canonical rules.', 'Local change.'), previous, target), /reviewed integration/);
  assert.throws(() => updateManaged(current + shared, previous, target), /ambiguous/);
  assert.throws(() => updateManaged(current, null, target), /one-time reviewed integration/);
});

test('managed instruction conflicts, duplicate or malformed markers and invalid checks fail closed', () => {
  assert.throws(() => updateManaged(previous.replace('Old canonical', 'Modified'), previous, target), /Locally modified/);
  for (const bad of [begin, end + '\n' + begin, previous + '\n' + previous,
    'not a standalone ' + previous, previous.replace(end, '<!-- END OPENSPEC-WORKFLOW MANAGED -- >')]) {
    assert.throws(() => managedRange(bad, true));
  }
  assert.throws(() => verifyManaged(previous, target), /differ/);
});

test('local instruction upgrade reads exact tagged blobs and verifies previous version marker', t => {
  const root = temp(t);
  const source = join(root, 'source'), consumer = join(root, 'consumer');
  mkdirSync(source); mkdirSync(consumer); init(source); init(consumer);
  const oldFile = '# AGENTS.md\n\n## Project and commands\n\nSource-only context.\n\n## Initial scoping and planning agent\n\nOld canonical rules.\n';
  writeFileSync(join(source, 'AGENTS.md'), oldFile);
  git(source, 'add', 'AGENTS.md'); git(source, 'commit', '-qm', 'old');
  git(source, 'tag', 'v0.2.0'); const oldSha = git(source, 'rev-parse', 'HEAD');
  writeFileSync(join(source, 'AGENTS.md'), '# AGENTS.md\n\n' + target + '\n');
  git(source, 'add', 'AGENTS.md'); git(source, 'commit', '-qm', 'new');
  git(source, 'tag', 'v0.2.1'); const newSha = git(source, 'rev-parse', 'HEAD');
  const original = '# AGENTS.md\n\nProject content.\n\n' + oldFile.slice(oldFile.indexOf('## Initial scoping')) + '\nLocal suffix.\n';
  writeFileSync(join(consumer, 'AGENTS.md'), original);
  writeFileSync(join(consumer, '.openspec-workflow-version'), 'tag=v0.2.0\ncommit=' + oldSha + '\n');
  assert.throws(() => instructionsLocal('apply', source, 'v0.2.1', oldSha, source, consumer), /expected commit/);
  assert(instructionsLocal('apply', source, 'v0.2.1', newSha, source, consumer));
  assert(instructionsLocal('check', source, 'v0.2.1', newSha, null, consumer));
  assert.equal(readFileSync(join(consumer, 'AGENTS.md'), 'utf8'), '# AGENTS.md\n\nProject content.\n\n' + target + '\n\nLocal suffix.\n');
  assert.equal(readFileSync(join(consumer, '.openspec-workflow-version'), 'utf8'), 'tag=v0.2.0\ncommit=' + oldSha + '\n');
});

test('source AGENTS has one well-formed canonical block', () => {
  const source = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');
  assert.match(managedRange(source, true).block, /scope-work/);
  assert.match(managedRange(source, true).block, /claim-next/);
  assert(!managedRange(source, true).block.includes('## Project and commands'));
});
