import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseManifest, parseVersion, readRelease, releaseLock, bootstrapInstall, upgradeInstall, verifyInstalled, assertLockTransition } from './upgrade.mjs';

const manifestPath='workflow-ownership.json', lockPath='.openspec-workflow-lock.json', versionPath='.openspec-workflow-version';
const managed = message => '# Instructions\n\n<!-- BEGIN OPENSPEC-WORKFLOW MANAGED -->\n' + message + '\n<!-- END OPENSPEC-WORKFLOW MANAGED -->\n';
const skills = ['.agents/skills/scope-work/SKILL.md', '.claude/skills/scope-work/SKILL.md'];
const owned = [manifestPath,'.mergify.yml','.openspec-version','dev','ci/upgrade.mjs',...skills];
const manifest = (paths=owned) => ({ schema:1, workflowOwned:paths, managedBlock:['AGENTS.md'],
  repoOwned:['.github/workflows/check.yml','.github/workflows/nightly.yml','.github/issue-intake.json','scripts/project-check','all other unlisted project files'],
  generated:[versionPath,lockPath] });
const json=v=>JSON.stringify(v,null,2)+'\n';
const git=(root,...args)=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe']}).toString().trim();
function put(root,path,bytes,mode=0o644) {
  const dest=join(root,path);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,bytes);chmodSync(dest,mode);
}
const read=(root,path)=>readFileSync(join(root,path),'utf8');
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'workflow-upgrade-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const source=join(dir,'source'), root=join(dir,'consumer');mkdirSync(source);mkdirSync(root);
  git(source,'init','-q');git(source,'config','user.email','test@example.invalid');git(source,'config','user.name','Test');
  function publish(tag,content,paths=owned) {
    put(source,manifestPath,json(manifest(paths)));
    put(source,'.mergify.yml','policy '+content+'\n');
    put(source,'.openspec-version','2.1.1\n');
    put(source,'dev','#!/bin/sh\nexit 0\n',0o755);
    put(source,'ci/upgrade.mjs','// '+content+'\n');
    put(source,'AGENTS.md',managed(content));
    for (const path of skills) put(source,path,'skill '+content+'\n');
    for (const path of paths.filter(p=>!owned.includes(p))) put(source,path,'// new file\n');
    git(source,'add','-A');git(source,'commit','-qm',tag);git(source,'tag',tag);
    return readRelease(source,tag);
  }
  const previous=publish('v0.2.3','old');
  const next=publish('v0.2.4','new',[...owned,'ci/main-health.mjs']);
  for (const [path,file] of Object.entries(previous.files)) put(root,path,file.bytes,file.mode==='100755'?0o755:0o644);
  put(root,'AGENTS.md',previous.agents+'\nLocal project instructions.\n');
  put(root,'.github/workflows/check.yml','local check\n');
  put(root,'.github/workflows/nightly.yml','local nightly\n');
  put(root,'.github/issue-intake.json','local policy\n');
  put(root,'scripts/project-check','#!/bin/sh\nexit 0\n',0o755);
  put(root,'README.md','local README\n');
  const install=()=>bootstrapInstall(root,previous);
  return {root,source,previous,next,install,publish};
}

test('bootstrap verifies the exact release and records its bytes and mode without changing repo-owned files',t=>{
  const f=fixture(t);
  assert.deepEqual(f.install(),f.previous.version);
  assert.deepEqual(verifyInstalled(f.root),f.previous.version);
  assert.deepEqual(JSON.parse(read(f.root,lockPath)),releaseLock(f.previous));
  assert.equal(read(f.root,'.github/issue-intake.json'),'local policy\n');
  assert.match(read(f.root,'AGENTS.md'),/Local project instructions/);
  assert.throws(f.install,/already exists/);
});

test('upgrade changes only workflow-owned paths, preserves local instructions and hooks, and is idempotent',t=>{
  const f=fixture(t);f.install();
  assert.deepEqual(upgradeInstall(f.root,f.previous,f.next),f.next.version);
  assert.equal(read(f.root,'.mergify.yml'),'policy new\n');
  assert.equal(read(f.root,'ci/main-health.mjs'),'// new file\n');
  assert.match(read(f.root,'AGENTS.md'),/\nnew\n/);
  assert.match(read(f.root,'AGENTS.md'),/Local project instructions/);
  for(const [path,value] of [
    ['.github/workflows/check.yml','local check\n'],['.github/workflows/nightly.yml','local nightly\n'],
    ['.github/issue-intake.json','local policy\n'],['README.md','local README\n'],['scripts/project-check','#!/bin/sh\nexit 0\n']
  ]) assert.equal(read(f.root,path),value);
  assert.deepEqual(verifyInstalled(f.root),f.next.version);
  assert.deepEqual(upgradeInstall(f.root,f.next,f.next),f.next.version);
});

test('bootstrap refuses altered release files and does not create records',t=>{
  const f=fixture(t);put(f.root,'.mergify.yml','local edits\n');
  assert.throws(f.install,/differs from release/);
  assert(!existsSync(join(f.root,lockPath)));
  assert(!existsSync(join(f.root,versionPath)));
  assert.equal(read(f.root,'.mergify.yml'),'local edits\n');
});

test('upgrade rejects owned content, mode, managed instruction or lock drift before writing',async t=>{
  for(const [name,mutate] of [
    ['bytes', f=>put(f.root,'.mergify.yml','local edits\n')],
    ['mode',f=>chmodSync(join(f.root,'dev'),0o644)],
    ['instructions',f=>put(f.root,'AGENTS.md',managed('locally edited'))],
    ['missing file',f=>rmSync(join(f.root,'ci/upgrade.mjs'))],
    ['lock version',f=>{const l=JSON.parse(read(f.root,lockPath));l.version.commit='a'.repeat(40);put(f.root,lockPath,json(l));}],
  ]) await t.test(name,t=>{
    const f=fixture(t);f.install();mutate(f);
    const original=read(f.root,versionPath);
    assert.throws(()=>upgradeInstall(f.root,f.previous,f.next));
    assert.equal(read(f.root,versionPath),original);
    assert(!existsSync(join(f.root,'ci/main-health.mjs')));
    if(name!=='bytes')assert.equal(read(f.root,'.mergify.yml'),'policy old\n');
  });
});

test('new owned path collisions and ownership removal are rejected before writes',t=>{
  const f=fixture(t);f.install();
  put(f.root,'ci/main-health.mjs','project local file\n');
  assert.throws(()=>upgradeInstall(f.root,f.previous,f.next),/collides with local file/);
  assert.equal(read(f.root,'ci/main-health.mjs'),'project local file\n');
  assert.equal(read(f.root,'.mergify.yml'),'policy old\n');
  const removed={...f.next,manifest:{...f.next.manifest,workflowOwned:f.next.manifest.workflowOwned.filter(p=>p!=='dev')}};
  assert.throws(()=>upgradeInstall(f.root,f.previous,removed),/Ownership removal/);
  assert.equal(read(f.root,'.mergify.yml'),'policy old\n');
});

test('a locally recomputed lock cannot legitimize edited files against a verified previous release',t=>{
  const f=fixture(t);f.install();
  const tampered={...f.previous,files:{...f.previous.files,'.mergify.yml':{mode:'100644',bytes:Buffer.from('local policy\n')}}};
  put(f.root,'.mergify.yml',tampered.files['.mergify.yml'].bytes);
  put(f.root,lockPath,json(releaseLock(tampered)));
  assert.deepEqual(verifyInstalled(f.root),f.previous.version);
  assert.throws(()=>upgradeInstall(f.root,f.previous,f.next),/differs from release/);
  assert.throws(()=>assertLockTransition(releaseLock(f.previous),releaseLock(tampered)),/without a new workflow version/);
});

test('symlinked files and ancestors are refused rather than overwritten',async t=>{
  for(const kind of ['file','directory']) await t.test(kind,t=>{
    const f=fixture(t);f.install();
    const target=join(f.root,'outside');
    if(kind==='file'){
      put(f.root,'outside','outside\n');rmSync(join(f.root,'.mergify.yml'));symlinkSync(target,join(f.root,'.mergify.yml'));
    }else{
      mkdirSync(target);rmSync(join(f.root,'ci'),{recursive:true});symlinkSync(target,join(f.root,'ci'));
    }
    assert.throws(()=>upgradeInstall(f.root,f.previous,f.next),/Not a real directory|Not a regular file/);
    if(kind==='file')assert.equal(read(f.root,'outside'),'outside\n');
  });
});

test('manifest rejects unsafe, duplicate and repo-owned paths, and versions must be exact tags and SHAs',()=>{
  for(const path of ['../outside','/tmp/file','.git/config','.github/issue-intake.json','.github/workflows/check.yml','README.md','dev']){
    assert.throws(()=>parseManifest(Buffer.from(json(manifest([...owned,path])))),/Invalid or unsafe/);
  }
  for(const value of ['tag=main\ncommit='+'a'.repeat(40),'tag=v0.2.3\ncommit=short','tag=v01.2.3\ncommit='+'a'.repeat(40)]){
    assert.throws(()=>parseVersion(Buffer.from(value)),/Invalid recorded/);
  }
});

test('the lock cannot disappear or change at the same release; a reviewed new release may replace it',t=>{
  const f=fixture(t), before=releaseLock(f.previous), after=releaseLock(f.next);
  assert.doesNotThrow(()=>assertLockTransition(null,before));
  assert.doesNotThrow(()=>assertLockTransition(before,before));
  assert.doesNotThrow(()=>assertLockTransition(before,after));
  assert.throws(()=>assertLockTransition(before,null),/Cannot remove/);
  assert.throws(()=>assertLockTransition(before,{...before,managedAgentsSha256:'c'.repeat(64)}),/without a new workflow version/);
});

// Verify the actual installed tree on project CI and on main/nightly checks.
// Local isolated fixture runs can select the other tests by name.
test('current repository satisfies the committed workflow ownership contract',()=>{
  const root=dirname(dirname(new URL(import.meta.url).pathname));
  verifyInstalled(root);
});


test('canonical internal skills directory alias supports bootstrap and upgrade without replacing the link', t => {
  const f = fixture(t);
  rmSync(join(f.root,'.claude/skills'), {recursive:true});
  symlinkSync('../.agents/skills', join(f.root,'.claude/skills'));
  assert.deepEqual(f.install(),f.previous.version);
  assert.deepEqual(upgradeInstall(f.root,f.previous,f.next),f.next.version);
  assert(lstatSync(join(f.root,'.claude/skills')).isSymbolicLink());
  assert.equal(read(f.root,skills[0]),'skill new\n');
  assert.equal(read(f.root,skills[1]),'skill new\n');
  assert.deepEqual(verifyInstalled(f.root),f.next.version);
});

test('skill alias cannot target unrelated internal paths, outside paths or a symlinked canonical directory', async t => {
  for (const link of ['../unrelated','../../outside','../.agents/missing']) await t.test(link,t=>{
    const f=fixture(t);
    rmSync(join(f.root,'.claude/skills'),{recursive:true});
    symlinkSync(link,join(f.root,'.claude/skills'));
    assert.throws(f.install,/Unsafe skills alias/);
    assert(!existsSync(join(f.root,lockPath)));
  });
  const f=fixture(t);
  rmSync(join(f.root,'.claude/skills'),{recursive:true});
  symlinkSync('../.agents/skills',join(f.root,'.claude/skills'));
  rmSync(join(f.root,'.agents/skills'),{recursive:true});
  mkdirSync(join(f.root,'unrelated'));
  symlinkSync('../unrelated',join(f.root,'.agents/skills'));
  assert.throws(f.install);
});

test('divergent target-release mirror cannot overwrite an internal alias', t=>{
  const f=fixture(t);
  rmSync(join(f.root,'.claude/skills'),{recursive:true});
  symlinkSync('../.agents/skills',join(f.root,'.claude/skills'));
  f.install();
  const bad={...f.next,files:{...f.next.files,[skills[1]]:{mode:'100644',bytes:Buffer.from('different skill\n')}}};
  assert.throws(()=>upgradeInstall(f.root,f.previous,bad),/Aliased release skills must be identical/);
  assert.equal(read(f.root,skills[0]),'skill old\n');
  assert.equal(read(f.root,'.mergify.yml'),'policy old\n');
});
