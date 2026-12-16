import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, symlinkSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseManifest, releaseLock } from './upgrade.mjs';
import { renderGlossary, vocabulary, managedHeadings, isReservedName, upstreamRepository, workflowNames } from './standard-vocabulary.mjs';
import { parseStandardExceptions, readStandardExceptions } from './standard-exceptions.mjs';
import { assertStandardWorkflows, assertScriptInterfaces, assertManagedHeadings, assertWorkflowPermissions, WorkflowPermissionError, runner } from './workflow-standard.mjs';
import { localSnapshots, remoteSnapshots, SnapshotPathError } from './git-snapshot.mjs';
import { parseStandardBranch, verifyPRIdentity, verifySnapshotStandard, verifySnapshotOwnership, verifyPRConformance } from './standard-conformance.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const repo = 'example/project';
const validVersion = { tag: 'v0.3.0', commit: 'a'.repeat(40) };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 });
const gitText = (cwd, ...args) => git(cwd, ...args).toString('utf8').trim();
const text = path => readFileSync(join(root, path), 'utf8');
const json = value => JSON.stringify(value, null, 2) + '\n';
const readWorkflows = () => Object.fromEntries(readdirSync(join(root, '.github/workflows'))
  .filter(name => workflowNames.some(standard => name === standard + '.yml'))
  .map(name => [name, text('.github/workflows/' + name)]));
const record = (path, mode = '100644', type = 'blob') => ({ path, mode, type });

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'standard-conformance-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  git(cwd, 'init', '-q');
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'config', 'user.email', 'test@example.invalid');
  const put = (path, value, mode = 0o644) => {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, value);
    chmodSync(target, mode);
  };
  const manifest = parseManifest(readFileSync(join(root, 'workflow-ownership.json')));
  for (const path of manifest.workflowOwned) {
    const source = join(root, path);
    put(path, readFileSync(source), lstatSync(source).mode & 0o111 ? 0o755 : 0o644);
  }
  put('AGENTS.md', text('AGENTS.md') + '\n## Tests\nLocal heading is outside the managed block.\n');
  put('.github/workflows/check.yml', text('.github/workflows/check.yml'));
  put('.github/workflows/nightly.yml', text('.github/workflows/nightly.yml'));
  put('scripts/project-check', '#!/bin/sh\nexit 0\n', 0o755);
  put('openspec/changes/.gitkeep', '');
  put('.github/issue-intake.json', json({ legacyThroughIssue: 0 }));
  const recompute = (version = validVersion) => {
    const owned = Object.fromEntries(manifest.workflowOwned.map(path => {
      const file = join(cwd, path);
      return [path, { mode: lstatSync(file).mode & 0o111 ? '100755' : '100644', bytes: readFileSync(file) }];
    }));
    const release = { version, manifest, files: owned, agents: readFileSync(join(cwd, 'AGENTS.md'), 'utf8') };
    put('.openspec-workflow-version', 'tag=' + version.tag + '\ncommit=' + version.commit + '\n');
    put('.openspec-workflow-lock.json', json(releaseLock(release)));
  };
  recompute();
  const commit = () => {
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-qm', 'Fixture change');
    return gitText(cwd, 'rev-parse', 'HEAD');
  };
  const baseSha = commit();
  const snapshots = localSnapshots(cwd);
  return { cwd, put, commit, snapshots, baseSha, recompute };
}

function gitAPI(cwd, repository = repo) {
  const prefix = '/repos/' + repository + '/git/';
  return async path => {
    assert(path.startsWith(prefix), 'Unexpected Git API request: ' + path);
    const [kind, id] = path.slice(prefix.length).split('/');
    if (kind === 'commits') return { sha: id, tree: { sha: gitText(cwd, 'rev-parse', id + '^{tree}') } };
    if (kind === 'trees') return { sha: id, truncated: false, tree: git(cwd, 'ls-tree', '-z', id).toString('utf8')
      .split('\0').filter(Boolean).map(line => {
        const [_, mode, type, sha, path] = /^([0-7]{6}) (tree|blob|commit) ([a-f0-9]{40})\t([\s\S]+)$/.exec(line);
        return { mode, type, sha, path };
      }) };
    if (kind === 'blobs') {
      const bytes = git(cwd, 'cat-file', 'blob', id);
      return { sha: id, encoding: 'base64', content: bytes.toString('base64'), size: bytes.length };
    }
    throw Error('Unexpected Git endpoint: ' + path);
  };
}

test('glossary is generated from a unique machine-readable vocabulary', () => {
  assert.equal(text('GLOSSARY.md'), renderGlossary());
  assert.equal(new Set(vocabulary.map(c => c.name)).size, vocabulary.length);
  for (const name of ['CI', 'tests.yml', 'integration-check.sh', 'nightly-tests', 'PR label policy'])
    assert(isReservedName(name), name);
  assert(!isReservedName('production-deploy'));
  assert.doesNotThrow(() => assertManagedHeadings(text('AGENTS.md')));
  assert.throws(() => assertManagedHeadings(text('AGENTS.md').replace(managedHeadings[0], '## Tests')), /heading/);
  assert.doesNotThrow(() => assertManagedHeadings(text('AGENTS.md') + '\n## Tests\nProject-local section.\n'));
});

test('standard branch and matching PR body reference are exact, with no slug or cross-repo escape', () => {
  for (const kind of ['plan','implement','task']) {
    assert.deepEqual(parseStandardBranch(kind + '/issue-69'), { kind, number: 69 });
  }
  for (const branch of ['task/69-fix','task/issue-69-fix','review/v0.3.0','maintenance/upgrade','feature/x',
    'Plan/issue-69','plan/issue-0','implement/issue-01','task/issue-9007199254740992','plan/issue-69/other']) {
    assert.throws(() => parseStandardBranch(branch), /Use only/);
  }
  const pr = { number: 8, state: 'open', body: 'Closes #69\n\nEvidence', head: { ref: 'task/issue-69', sha: 'a'.repeat(40), repo: {full_name: repo} },
    base: { ref: 'main', sha: 'b'.repeat(40), repo: {full_name: repo} } };
  assert.deepEqual(verifyPRIdentity(pr, repo), { kind: 'task', number: 69 });
  for (const body of ['Refs #69', 'Closes #70', 'Closes #69 ', '\nCloses #69', 'Fixes #69'])
    assert.throws(() => verifyPRIdentity({ ...pr, body }, repo), /exact matching/);
  assert.throws(() => verifyPRIdentity({...pr, head:{...pr.head,repo:{full_name:'other/project'}}}, repo), /same-repo/);
  assert.throws(() => verifyPRIdentity({...pr, base:{...pr.base,ref:'develop'}}, repo), /target main/);
});

test('ordinary operations need no name declarations; exact runner exceptions and reserved contexts remain enforced', () => {
  const workflows = readWorkflows();
  const extra = 'production-deploy.yml';
  workflows[extra] = 'name: Production deploy\non: workflow_dispatch\npermissions:\n  contents: read\njobs:\n  deploy:\n    name: deploy\n    runs-on: [self-hosted, release-vault]\n    steps:\n      - run: echo deploy\n';
  const config = { schema: 1, runners: [{workflow:extra,job:'deploy',labels:['self-hosted','release-vault'],reason:'Isolated credentials'}] };
  const exceptions = parseStandardExceptions(config);
  assertStandardWorkflows(workflows, exceptions);
  assert.throws(() => assertStandardWorkflows(workflows, parseStandardExceptions()), /Nonstandard runner/);
  assert.throws(() => assertStandardWorkflows({...workflows,[extra]:workflows[extra].replace('workflow_dispatch','pull_request_target')}, exceptions), /Separate PR/);
  assert.throws(() => assertStandardWorkflows({...workflows,[extra]:workflows[extra].replace('release-vault','other')}, exceptions), /do not match/);
  assert.throws(() => assertStandardWorkflows({...workflows,[extra]:workflows[extra].replace('name: deploy','name: check')}, exceptions), /Reserved/);
  for(const name of ['verified-phase-handoff','verified-issue-risk-low','Mergify Merge Protections']) {
    assert.throws(()=>assertStandardWorkflows({...workflows,[extra]:workflows[extra].replace('name: deploy','name: '+name)},exceptions),/Reserved/);
  }
  assert.throws(()=>assertStandardWorkflows({...workflows,[extra]:workflows[extra].replace('name: deploy','name: "c\\u0068eck"')},exceptions),/Unverifiable/);
  assert.throws(() => assertStandardWorkflows({...workflows,[extra]:workflows[extra].replace('  deploy:', '  check:')}, exceptions), /Reserved/);
  assert.throws(() => assertStandardWorkflows({...workflows,[extra]:workflows[extra].replace('name: Production deploy','name: CI')}, exceptions), /reserved workflow/);
  const old = parseStandardExceptions({...config,workflows:[{workflow:extra,name:'Production deploy',jobs:[{id:'deploy',name:'deploy'}],reason:'Legacy declaration'}],scripts:[{path:'scripts/deploy',reason:'Legacy declaration'}]});
  assertStandardWorkflows(workflows,old);
  assert.throws(() => parseStandardExceptions({...config,allowMissingCheck:true}), /schema/);
});

test('one hundred internal scripts are project-owned; only canonical hooks are checked', () => {
  const internal = Array.from({length:100},(_,i)=>record('operation-'+i+'.mjs','100755'));
  assertScriptInterfaces([record('project-check','100755'),record('tests.sh'),record('nested','040000','tree'),...internal]);
  assert.throws(() => assertScriptInterfaces(internal), /Missing repository project check hook/);
  assert.throws(() => assertScriptInterfaces([record('project-check'),...internal]), /executable regular/);
  assert.throws(() => assertScriptInterfaces([record('project-check','100755'),record('project-nightly','120000')]), /executable regular/);
  assert.throws(() => assertScriptInterfaces([record('project-check','100755'),record('project-check','100755')]), /Duplicate/);
});

test('scoped external dispatch works with normal and declared isolated runners, but not wildcard or PR triggers', () => {
  const workflows=readWorkflows(), extra='environment-audit.yml';
  const source='name: Environment audit\non:\n  repository_dispatch:\n    types: [audit-request, verify-main]\n  schedule:\n    - cron: "17 5 * * *"\npermissions: read-all\njobs:\n  audit:\n    name: environment-audit\n    runs-on: '+runner+'\n    steps:\n      - run: echo audit\n';
  workflows[extra]=source;
  assertStandardWorkflows(workflows);
  const isolated=source.replace(runner,'[self-hosted, release-vault]');
  const exceptions=parseStandardExceptions({schema:1,runners:[{workflow:extra,job:'audit',labels:['self-hosted','release-vault'],reason:'Isolated audit credentials'}]});
  assertStandardWorkflows({...workflows,[extra]:isolated},exceptions);
  for(const changed of [
    source.replace('    types: [audit-request, verify-main]\n',''),
    source.replace('[audit-request, verify-main]','["*"]'),
    source.replace('[audit-request, verify-main]','[audit-request, audit-request]'),
    source.replace('  schedule:','  pull_request:'),
  ]) assert.throws(()=>assertStandardWorkflows({...workflows,[extra]:changed}));
  assert.throws(()=>assertStandardWorkflows({...workflows,[extra]:source.replace('name: environment-audit','name: '+String.fromCharCode(36)+'{{ matrix.context }}')}),/dynamic/);
});

test('source standard workflows and local managed headings conform; fleet workflow remains source-only', () => {
  const workflows = Object.fromEntries(readdirSync(join(root,'.github/workflows')).filter(n=>/\.ya?ml$/.test(n))
    .map(n=>[n,text('.github/workflows/'+n)]));
  const source = Object.hasOwn(workflows,'fleet-drift.yml');
  const exceptions = readStandardExceptions(new URL('../', import.meta.url));
  assertStandardWorkflows(workflows, exceptions, {source});
  if (source) assert.throws(() => assertStandardWorkflows(workflows, exceptions), /reserved workflow/);
  const check = workflows['check.yml'];
  assert.throws(() => assertStandardWorkflows({...workflows,'check.yml':check.replace('name: check','name: check\nname: check')}, exceptions,{source}), /Duplicate/);
  assert.throws(() => assertStandardWorkflows({...workflows,'check.yml':check.replace('name: check','name: check\n"\\u006eame": tests')},exceptions,{source}), /Unverifiable/);
  assert.match(workflows['pr-labels.yml'], /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(workflows['pr-labels.yml'], /fetch-depth: 0/);
  assert.match(workflows['pr-labels.yml'], /issues: read/);
  assert.doesNotMatch(workflows['pr-labels.yml'], /:\s*write\b|npm (?:ci|install)/);
});

test('immutable Git conformance accepts a valid release, local instructions and safe internal alias', async t => {
  const f = fixture(t);
  const base = await f.snapshots(f.baseSha);
  const actual = await verifySnapshotStandard(base, {repo, base});
  assert.deepEqual(actual.version, validVersion);
  rmSync(join(f.cwd,'.claude/skills'),{recursive:true});
  symlinkSync('../.agents/skills', join(f.cwd,'.claude/skills'));
  const alias = await f.snapshots(f.commit());
  assert.deepEqual((await verifySnapshotStandard(alias,{repo,base})).lock,actual.lock);
  const remote = await remoteSnapshots({api:gitAPI(f.cwd),repo})(alias.commit);
  assert.deepEqual((await verifySnapshotOwnership(remote,{repo,base})).lock,actual.lock);
});

test('owned byte/mode drift, forged same-release lock, downgrade and unsafe alias fail', async t => {
  for (const kind of ['bytes','mode','forged-lock','downgrade','symlink']) await t.test(kind, async t => {
    const f = fixture(t), base = await f.snapshots(f.baseSha);
    if (kind === 'bytes' || kind === 'forged-lock') {
      f.put('.mergify.yml',text('.mergify.yml')+'\n# unexpected\n');
      if (kind === 'forged-lock') f.recompute();
    }
    if (kind === 'mode') chmodSync(join(f.cwd,'dev'),0o644);
    if (kind === 'downgrade') f.recompute({tag:'v0.2.4',commit:'b'.repeat(40)});
    if (kind === 'symlink') {
      rmSync(join(f.cwd,'.claude/skills'),{recursive:true});
      symlinkSync('../../outside',join(f.cwd,'.claude/skills'));
    }
    const candidate = await f.snapshots(f.commit());
    await assert.rejects(verifySnapshotOwnership(candidate,{repo,base}));
  });
});

test('remote snapshot rejects truncated trees, wrong blob identity and unavailable reads', async t => {
  const f = fixture(t);
  const api = gitAPI(f.cwd);
  const corrupt = kind => async path => {
    const value = await api(path);
    if (kind === 'tree' && path.includes('/trees/')) return {...value,truncated:true};
    if (kind === 'blob' && path.includes('/blobs/')) return {...value,content:Buffer.alloc(value.size,0).toString('base64')};
    if (kind === 'read' && path.includes('/blobs/')) throw Error('API unavailable');
    return value;
  };
  for (const kind of ['tree','blob','read']) {
    const snapshot = await remoteSnapshots({api:corrupt(kind),repo})(f.baseSha);
    await assert.rejects(snapshot.file('AGENTS.md'), /Incomplete remote Git tree|identity mismatch|API unavailable/);
  }
});

test('current PR conformance verifies immutable candidate, native linkage, and rejects late changes', async t => {
  const f = fixture(t);
  f.put('product.txt','new code\n');
  const head = f.commit();
  const pr = {number:8,state:'open',title:'Implement feature',body:'Closes #7\n\nEvidence',labels:[{name:'risk:low'}],
    head:{ref:'implement/issue-7',sha:head,repo:{full_name:repo}},base:{ref:'main',sha:f.baseSha,repo:{full_name:repo}}};
  const issue={number:7,id:70,node_id:'ISSUE_7',state:'open',labels:[{name:'implement'}],updated_at:'r1',
    repository_url:'https://api.github.com/repos/'+repo};
  let latePR=pr, lateIssue=issue, reads=0;
  const g=gitAPI(f.cwd);
  const client={
    api:async path=>{
      if(path.includes('/git/'))return g(path);
      if(path.endsWith('/issues/7'))return ++reads===1?issue:lateIssue;
      if(path.endsWith('/pulls/8'))return latePR;
      throw Error('Unexpected API '+path);
    },
    list:async path=>{assert(path.endsWith('/pulls/8/commits'));return [{commit:{message:'Implement feature'}}];},
    closingRefs:async()=>[{id:'ISSUE_7',number:7,repository:{nameWithOwner:repo}}],
  };
  const ctx={client,repo,pr,baseSha:f.baseSha,snapshots:f.snapshots};
  assert.deepEqual(await verifyPRConformance(ctx),{kind:'implement',number:7});
  reads=0;latePR={...pr,body:'Closes #70'};
  await assert.rejects(verifyPRConformance(ctx),/exact matching|changed/);
  reads=0;latePR=pr;lateIssue={...issue,updated_at:'r2'};
  await assert.rejects(verifyPRConformance(ctx),/issue changed/i);
});


test('workflows outside the owned set cannot hold a token that publishes checks or statuses', () => {
  const workflows = readWorkflows();
  // The owned risk-floor and lifecycle workflows publish API contexts and are byte-verified.
  assert.match(workflows['risk-floor.yml'], /checks: write/);
  assert.match(workflows['lifecycle.yml'], /checks: write/);
  assert.doesNotThrow(() => assertStandardWorkflows(workflows));
  const extra = 'deploy.yml';
  const project = permissions => 'name: Deploy\non: workflow_dispatch\n' + permissions + 'jobs:\n  deploy:\n    runs-on: ' + runner + '\n    steps:\n      - run: ./deploy\n';
  for (const ok of ['permissions: {}\n', 'permissions: read-all\n', 'permissions:\n  contents: read\n  checks: read\n  statuses: none\n',
    'permissions: { contents: write, pull-requests: write }\n']) {
    assert.doesNotThrow(() => assertStandardWorkflows({ ...workflows, [extra]: project(ok) }), ok);
  }
  const jobLevel = project('permissions: {}\n').replace('    runs-on:', '    permissions:\n      checks: write\n    runs-on:');
  for (const [name, text] of Object.entries({
    missing: project(''),
    checks: project('permissions:\n  contents: read\n  checks: write\n'),
    statuses: project('permissions:\n  statuses: write\n'),
    'write-all': project('permissions: write-all\n'),
    flow: project('permissions: { checks: write }\n'),
    expression: project('permissions: ${{ fromJSON(vars.P) }}\n'),
    'job-level': jobLevel,
    'job write-all': project('permissions: {}\n').replace('    runs-on:', '    permissions: write-all\n    runs-on:'),
  })) {
    assert.throws(() => assertStandardWorkflows({ ...workflows, [extra]: text }), WorkflowPermissionError, name);
    assert.throws(() => assertWorkflowPermissions({ [extra]: text }), WorkflowPermissionError, name);
  }
  // The project-owned check and nightly workflows are not exempt.
  assert.throws(() => assertStandardWorkflows({ ...workflows,
    'check.yml': workflows['check.yml'].replace('  pull-requests: read\n', '  pull-requests: read\n  checks: write\n') }), WorkflowPermissionError);
  assert.throws(() => assertWorkflowPermissions({ 'nightly.yml': workflows['nightly.yml'].replace(/^permissions:\n  contents: read\n/m, '') }), /top-level permissions/);
});

test('this repository’s own workflows meet the permission rule', () => {
  const all = Object.fromEntries(readdirSync(join(root, '.github/workflows')).filter(n => /\.ya?ml$/.test(n))
    .map(n => [n, text('.github/workflows/' + n)]));
  assert.doesNotThrow(() => assertWorkflowPermissions(all));
});

test('pr-labels conformance rejects a project workflow with checks: write', async t => {
  const f = fixture(t);
  const base = await f.snapshots(f.baseSha);
  f.put('.github/workflows/forge.yml', 'name: Forge\non: workflow_dispatch\npermissions:\n  checks: write\njobs:\n  forge:\n    runs-on: ' + runner + '\n    steps:\n      - run: ./publish\n');
  const candidate = await f.snapshots(f.commit());
  await assert.rejects(verifySnapshotStandard(candidate, { repo, base }), WorkflowPermissionError);
});
