import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync, mkdirSync, mkdtempSync,
  writeFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { githubClient, sameRepo } from './issue-handoff.mjs';
import { parseIntakePolicy, policyFromDefinitions, types } from './issue-metadata.mjs';

export const begin = '<!-- BEGIN OPENSPEC-WORKFLOW MANAGED -->';
export const end = '<!-- END OPENSPEC-WORKFLOW MANAGED -->';
const positive = n => Number.isSafeInteger(n) && n > 0;
const sha = v => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v);
const repoName = v => typeof v === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(v);
const policyPath = '.github/issue-intake.json';
const query = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){nameWithOwner issueFields(first:100){totalCount pageInfo{hasNextPage} nodes{... on IssueFieldCommon{name dataType} ... on IssueFieldSingleSelect{fullDatabaseId options{name fullDatabaseId}}}} issueTypes(first:100){totalCount pageInfo{hasNextPage} nodes{name isEnabled}}}}';

function databaseId(v) {
  assert((typeof v === 'number' || typeof v === 'string') && /^[1-9][0-9]*$/.test(String(v)) &&
    positive(Number(v)), 'Invalid native database ID.');
  return Number(v);
}

function complete(connection, name) {
  assert(connection && Array.isArray(connection.nodes) && connection.pageInfo?.hasNextPage === false &&
    Number.isSafeInteger(connection.totalCount) && connection.nodes.length === connection.totalCount,
    'Incomplete repository ' + name + ' connection.');
  return connection.nodes;
}

export function repositoryDefinitions(data, repo) {
  const r = data?.repository;
  assert(repoName(r?.nameWithOwner) && r.nameWithOwner.toLowerCase() === repo.toLowerCase(),
    'Repository schema identity mismatch.');
  const nativeTypes = complete(r.issueTypes, 'issueTypes');
  for (const type of types) {
    const matches = nativeTypes.filter(t => t?.name === type);
    assert(matches.length === 1 && matches[0].isEnabled === true, 'Required enabled native type missing or ambiguous: ' + type);
  }
  const fields = complete(r.issueFields, 'issueFields');
  // Include all named required fields so a conflicting non-single-select
  // definition cannot disappear from the schema validator.
  return fields.filter(f => ['Priority', 'Effort'].includes(f?.name)).map(f => ({
    name: f.name,
    data_type: f.dataType === 'SINGLE_SELECT' ? 'single_select' : f.dataType,
    id: databaseId(f.fullDatabaseId),
    options: Array.isArray(f.options) ? f.options.map(o => ({ name: o.name, id: databaseId(o.fullDatabaseId) })) : null,
  }));
}

export async function discoverDefinitions(client, repo) {
  assert(repoName(repo), 'Set GITHUB_REPOSITORY=OWNER/REPO.');
  const [owner, name] = repo.split('/');
  return repositoryDefinitions(await client.graphql(query, { owner, name }), repo);
}

export function issueSnapshot(issues, repo) {
  assert(Array.isArray(issues), 'Expected fully paginated native issue/PR list.');
  const seen = new Set(), ids = new Set();
  for (const issue of issues) {
    assert(positive(issue.number) && positive(issue.id) && sameRepo(issue, repo),
      'Native issue/PR identity is incomplete or from another repository.');
    assert(!seen.has(issue.number) && !ids.has(issue.id), 'Duplicate native issue/PR enumeration.');
    seen.add(issue.number); ids.add(issue.id);
  }
  return issues.map(i => [i.number, i.id]).sort((a, b) => a[0] - b[0]);
}

function equalMapping(a, b) {
  return a.Priority === b.Priority && a.Effort === b.Effort;
}

export function resolvePolicy({ repo, definitions, committed = null, staged = null, cutoff = null }) {
  assert(repoName(repo), 'Invalid target repository.');
  if (committed !== null) parseIntakePolicy(committed, repo);
  if (staged !== null) {
    parseIntakePolicy(staged, repo);
    if (!committed) assert(staged.repository, 'Unbound local policy with no committed policy: do not copy source/legacy configuration. Inspect it before setup.');
  }
  if (committed && staged) assert.equal(staged.legacyThroughIssue, committed.legacyThroughIssue,
    'Local legacy cutoff differs from the reviewed policy; refusing to advance or reset it.');
  const original = committed?.legacyThroughIssue ?? staged?.legacyThroughIssue ?? cutoff;
  const discovered = policyFromDefinitions(definitions, original);
  for (const previous of [committed, staged]) {
    if (previous?.fieldIds) assert(equalMapping(previous.fieldIds, discovered.fieldIds),
      'Native field mapping changed or conflicts with existing policy; stop for reviewed migration.');
  }
  return parseIntakePolicy({ repository: repo, ...discovered }, repo);
}

async function committedPolicy(client, repo, baseSha) {
  const prefix = '/repos/' + repo;
  const commit = await client.api(prefix + '/git/commits/' + baseSha);
  assert(sha(commit.tree?.sha), 'Cannot verify default-branch tree.');
  async function entries(id) {
    const t = await client.api(prefix + '/git/trees/' + id);
    assert(t.truncated === false && Array.isArray(t.tree), 'Incomplete native policy tree.');
    return t.tree;
  }
  const dirs = (await entries(commit.tree.sha)).filter(x => x.path === '.github');
  assert(dirs.length <= 1, 'Ambiguous .github directory.');
  if (!dirs.length) return null;
  assert(dirs[0].type === 'tree' && dirs[0].mode === '040000' && sha(dirs[0].sha), 'Unsafe .github directory.');
  const files = (await entries(dirs[0].sha)).filter(x => x.path === 'issue-intake.json');
  assert(files.length <= 1, 'Ambiguous reviewed intake policy.');
  if (!files.length) return null;
  assert(files[0].type === 'blob' && files[0].mode === '100644' && sha(files[0].sha),
    'Reviewed intake policy must be a regular file.');
  const blob = await client.api(prefix + '/git/blobs/' + files[0].sha);
  assert(blob.encoding === 'base64' && typeof blob.content === 'string', 'Cannot read reviewed intake policy.');
  return parseIntakePolicy(JSON.parse(Buffer.from(blob.content, 'base64').toString('utf8')), repo);
}

// No GitHub writes. Capture the compatibility boundary only on initial setup;
// all later runs read the reviewed or already staged policy instead.
export async function generatePolicy(client, repo, staged = null) {
  assert(repoName(repo), 'Set GITHUB_REPOSITORY=OWNER/REPO.');
  const prefix = '/repos/' + repo;
  const r = await client.api(prefix);
  assert(repoName(r.full_name) && r.full_name.toLowerCase() === repo.toLowerCase() &&
    typeof r.default_branch === 'string' && r.default_branch, 'Cannot verify repository/default branch.');
  const ref = prefix + '/git/ref/heads/' + r.default_branch;
  const baseSha = (await client.api(ref)).object?.sha;
  assert(sha(baseSha), 'Cannot verify default-branch revision.');
  const committed = await committedPolicy(client, repo, baseSha);
  const definitions = await discoverDefinitions(client, repo);
  let cutoff = null;
  if (!committed && !staged) {
    const path = prefix + '/issues?state=all&sort=created&direction=desc';
    const first = issueSnapshot(await client.list(path), repo);
    const second = issueSnapshot(await client.list(path), repo);
    assert.deepEqual(second, first, 'Issue/PR population changed during initial setup. Pause new work and retry.');
    cutoff = first.length ? first.at(-1)[0] : 0;
  }
  const policy = resolvePolicy({ repo, definitions, committed, staged, cutoff });
  assert.equal((await client.api(ref)).object?.sha, baseSha, 'Default branch changed during setup; retry with current base.');
  return policy;
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function requireRoot(root) {
  assert.equal(realpathSync(git(root, ['rev-parse', '--show-toplevel']).trim()), realpathSync(root),
    'Run onboarding from the target repository root.');
}

export function originRepository(url) {
  const scp = /^git@github\.com:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(url);
  if (scp) return scp[1];
  try {
    const u = new URL(url);
    if (u.hostname !== 'github.com' || !['https:', 'ssh:'].includes(u.protocol) || u.search || u.hash) return null;
    const name = u.pathname.replace(/^\/|\/$/g, '').replace(/\.git$/, '');
    return repoName(name) ? name : null;
  } catch { return null; }
}

function regularText(path) {
  try {
    assert(lstatSync(path).isFile(), 'Refuse non-regular file: ' + path);
    const bytes = readFileSync(path);
    const text = bytes.toString('utf8');
    assert(Buffer.from(text).equals(bytes), 'Expected UTF-8 text: ' + path);
    return text;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function requireDirectory(path) {
  assert(lstatSync(path).isDirectory(), 'Refuse symlink or non-directory: ' + path);
}

function writeChecked(path, before, after) {
  const dir = dirname(path);
  requireDirectory(dir);
  assert.equal(regularText(path), before, 'Local file changed during onboarding; stop.');
  if (before === after) return;
  const temp = mkdtempSync(join(dir, '.openspec-onboarding-'));
  try {
    const staged = join(temp, 'content');
    writeFileSync(staged, after, { encoding: 'utf8', mode: before === null ? 0o644 : lstatSync(path).mode & 0o777 });
    assert.equal(regularText(staged), after, 'Staged local write failed verification.');
    assert.equal(regularText(path), before, 'Local file changed before replacement.');
    renameSync(staged, path);
    assert.equal(regularText(path), after, 'Local write failed verification.');
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

export async function setupLocal(client, repo, root = process.cwd()) {
  requireRoot(root);
  const origin = originRepository(git(root, ['config', '--get', 'remote.origin.url']).trim());
  assert(origin && origin.toLowerCase() === repo.toLowerCase(),
    'Target checkout origin does not match GITHUB_REPOSITORY.');
  const dir = join(root, '.github');
  if (existsSync(dir)) requireDirectory(dir);
  const path = join(root, policyPath);
  const before = regularText(path);
  const staged = before === null ? null : parseIntakePolicy(JSON.parse(before), repo);
  const policy = await generatePolicy(client, repo, staged);
  if (!existsSync(dir)) mkdirSync(dir);
  writeChecked(path, before, JSON.stringify(policy, null, 2) + '\n');
  return policy;
}

const lf = s => s.replace(/\r\n/g, '\n');
function occurrences(text, token) { return text.split(token).length - 1; }

export function managedRange(text, required = false) {
  const count = occurrences(text, 'OPENSPEC-WORKFLOW MANAGED');
  if (count === 0 && !required) return null;
  assert(count === 2 && occurrences(text, begin) === 1 && occurrences(text, end) === 1,
    'Missing, malformed or duplicate managed instruction markers.');
  const start = text.indexOf(begin), finish = text.indexOf(end) + end.length;
  assert(start < text.indexOf(end) && (start === 0 || text[start - 1] === '\n') &&
    /^(?:\r?\n)/.test(text.slice(start + begin.length)) &&
    text[text.indexOf(end) - 1] === '\n' && /^(?:\r?\n|$)/.test(text.slice(finish)),
    'Managed instruction markers must be ordered standalone lines.');
  return { start, finish, block: text.slice(start, finish) };
}

function canonicalOld(text, tag) {
  const range = managedRange(text);
  if (range) return lf(range.block);
  assert(['v0.1.0', 'v0.2.0'].includes(tag), 'Previous release lacks canonical managed markers.');
  const heading = tag === 'v0.2.0' ? '## Initial scoping and planning agent' : '## Planning agent';
  const normalized = lf(text);
  const start = normalized.indexOf('\n' + heading + '\n');
  assert(start >= 0 && occurrences(normalized, '\n' + heading + '\n') === 1,
    'Cannot identify the exact legacy shared instruction block.');
  return begin + '\n' + normalized.slice(start + 1).replace(/\n+$/, '') + '\n' + end;
}

// Existing project text is never inferred from headings. Only an exact old
// release block (or exact new block for an idempotent rerun) is replaced.
export function updateManaged(current, previous, target) {
  const next = lf(managedRange(target, true).block);
  const old = previous === null ? null : lf(managedRange(previous, true).block);
  if (current === null) {
    assert(old === null, 'Existing AGENTS.md is missing; inspect the migration.');
    return '# AGENTS.md\n\n' + next + '\n';
  }
  const range = managedRange(current);
  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const render = value => value.replace(/\n/g, eol);
  if (range) {
    if (lf(range.block) === next) return current;
    assert(old !== null && lf(range.block) === old,
      'Locally modified managed instructions; review the conflict, do not overwrite.');
    return current.slice(0, range.start) + render(next) + current.slice(range.finish);
  }
  assert(old !== null, 'Unmarked AGENTS.md requires a one-time reviewed integration of the canonical block.');
  const exact = render(old.slice(begin.length + 1, -(end.length + 1)));
  const start = current.indexOf(exact), finish = start + exact.length;
  assert(start >= 0 && occurrences(current, exact) === 1 &&
    (start === 0 || current[start - 1] === '\n') && /^(?:\r?\n|$)/.test(current.slice(finish)),
    'Legacy shared block is missing, modified or ambiguous; perform one reviewed integration.');
  return current.slice(0, start) + render(next) + current.slice(finish);
}

export function verifyManaged(current, target) {
  assert(current !== null && lf(managedRange(current, true).block) === lf(managedRange(target, true).block),
    'Managed instructions differ from the target release.');
  return true;
}

function version(text) {
  const m = /^(?:tag=)(v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?)\r?\ncommit=([a-f0-9]{40})\r?\n?$/.exec(text ?? '');
  assert(m, 'Invalid .openspec-workflow-version; verify previous release provenance.');
  return { tag: m[1], commit: m[2] };
}

function releaseAgents(dir, tag, commit) {
  assert(/^v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$/.test(tag ?? '') && sha(commit), 'Provide a release tag and its verified full commit SHA.');
  assert.equal(git(resolve(dir), ['rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}']).trim(),
    commit, 'Release tag does not resolve to the expected commit.');
  return git(resolve(dir), ['show', commit + ':AGENTS.md']);
}

export function instructionsLocal(mode, newDir, tag, commit, oldDir = null, root = process.cwd()) {
  requireRoot(root);
  assert(['apply', 'check'].includes(mode), 'Expected instructions apply or check.');
  const target = releaseAgents(newDir, tag, commit);
  managedRange(target, true);
  const path = join(root, 'AGENTS.md');
  const current = regularText(path);
  if (mode === 'check') return verifyManaged(current, target);
  // No need to fetch the previous release for an already exact target block.
  if (current !== null && managedRange(current) && lf(managedRange(current).block) === lf(managedRange(target, true).block)) return true;
  const previousVersion = regularText(join(root, '.openspec-workflow-version'));
  let previous = null;
  if (previousVersion !== null) {
    assert(oldDir, 'Provide the verified previous release checkout for replacement.');
    const v = version(previousVersion);
    previous = canonicalOld(releaseAgents(oldDir, v.tag, v.commit), v.tag);
  } else assert(!oldDir, 'No recorded previous release; do not guess an old block.');
  const after = updateManaged(current, previous, target);
  verifyManaged(after, target);
  writeChecked(path, current, after);
  return true;
}

async function main() {
  const [command, mode, newDir, tag, commit, oldDir, ...extra] = process.argv.slice(2);
  assert(command === 'instructions' && mode && newDir && tag && commit && extra.length === 0,
    'Usage: onboarding.mjs instructions apply|check NEW_RELEASE_CHECKOUT TAG SHA [OLD_RELEASE_CHECKOUT]');
  instructionsLocal(mode, newDir, tag, commit, oldDir);
  console.log(JSON.stringify({ managedInstructions: 'verified', mode, tag, commit }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
