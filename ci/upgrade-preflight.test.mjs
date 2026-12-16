import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, lstatSync, writeFileSync, chmodSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseManifest, bootstrapInstall, planUpgrade } from './upgrade.mjs';
import { queuePolicy, projectedInterfaces, upgradePreflight, inspectNativePreflight } from './upgrade-preflight.mjs';
import { runner } from './workflow-standard.mjs';

const source=fileURLToPath(new URL('../',import.meta.url));
const oldQueue='merge_queue:\n  mode: serial\nqueue_rules:\n  - name: main\n';
const newQueue='merge_queue:\n  queued_label: null\n  dequeued_label: null\n  checking_label: null\n  mode: serial\nqueue_rules:\n  - name: main\n';

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'upgrade-preflight-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const manifest=parseManifest(readFileSync(join(source,'workflow-ownership.json')));
  const file=path=>({bytes:readFileSync(join(source,path)),mode:lstatSync(join(source,path)).mode&0o111?'100755':'100644'});
  const put=(path,bytes,mode='100644')=>{
    const dest=join(root,path);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,bytes);
    chmodSync(dest,mode==='100755'?0o755:0o644);
  };
  const shared=Object.fromEntries(manifest.workflowOwned.map(p=>[p,file(p)]));
  const agents=readFileSync(join(source,'AGENTS.md'),'utf8');
  const previous={manifest,agents,version:{tag:'v0.3.0',commit:'a'.repeat(40)},
    files:{...shared,'.mergify.yml':{bytes:Buffer.from(oldQueue),mode:'100644'}}};
  const target={manifest,agents,version:{tag:'v0.3.1',commit:'b'.repeat(40)},
    files:{...shared,'.mergify.yml':{bytes:Buffer.from(newQueue),mode:'100644'}}};
  for(const [path,f] of Object.entries(previous.files))put(path,f.bytes,f.mode);
  for(const path of ['.github/workflows/check.yml','.github/workflows/nightly.yml'])put(path,file(path).bytes);
  put('AGENTS.md',agents);
  put('scripts/project-check','#!/bin/sh\nexit 0\n','100755');
  for(let i=0;i<100;i++)put('scripts/internal-'+i+'.mjs','// local\n');
  bootstrapInstall(root,previous);
  const base={sha:'c'.repeat(40),mergify:newQueue,verifier:'verified'};
  return {root,put,previous,target,base,baseValidator:()=>{}};
}
function contents(root,path='') {
  const out={};
  for(const name of readdirSync(join(root,path)).sort()){
    const rel=path?path+'/'+name:name, p=join(root,rel), s=lstatSync(p);
    if(s.isDirectory())Object.assign(out,contents(root,rel));
    else if(s.isSymbolicLink())out[rel]={mode:s.mode,link:true};
    else out[rel]={mode:s.mode,bytes:readFileSync(p).toString('base64')};
  }
  return out;
}

test('queue diagnostics detect canonical old defaults, explicit nulls, and unsupported or duplicate settings',()=>{
  assert.deepEqual(queuePolicy(oldQueue),{state:'emits-labels',labels:['queued','dequeued']});
  assert.deepEqual(queuePolicy(newQueue),{state:'disabled',labels:[]});
  assert.deepEqual(queuePolicy(newQueue.replace('checking_label: null','checking_label: checking')),
    {state:'emits-labels',labels:['checking']});
  assert.equal(queuePolicy(newQueue.replace('queued_label: null','queued_label: "null"')).state,'unknown');
  assert.equal(queuePolicy(newQueue.replace('queued_label: null','queued_label: null\n  queued_label: queued')).state,'unknown');
  assert.equal(queuePolicy(null).state,'absent');
  assert.equal(queuePolicy('merge_queue: {}').state,'unknown');
});

test('target projection is read-only and accepts internal scripts and project operational dispatch',t=>{
  const f=fixture(t);
  f.put('.github/workflows/audit.yml','name: External audit\non:\n  repository_dispatch:\n    types: [audit-main]\npermissions: { contents: read }\njobs:\n  audit:\n    runs-on: '+runner+'\n    steps:\n      - run: echo audit\n');
  const before=contents(f.root);
  const result=upgradePreflight(f);
  assert.equal(result.ready,true);
  assert(result.findings.some(x=>x.code==='ownership-verified'));
  assert(result.findings.some(x=>x.code==='target-interfaces'));
  assert.deepEqual(contents(f.root),before);
  assert(projectedInterfaces(f.root,f.target).scripts.length>100);
  assert.doesNotThrow(()=>planUpgrade(f.root,f.previous,f.target));
});

test('old queue policy and active validator are reported separately from successful target checks',t=>{
  const f=fixture(t);const before=contents(f.root);
  const result=upgradePreflight({...f,base:{...f.base,mergify:oldQueue},baseValidator:()=>{
    throw Error('Unknown top-level project script');
  }});
  assert.equal(result.ready,false);
  assert(result.findings.some(x=>x.code==='queue-bootstrap'&&x.severity==='owner'));
  assert(result.findings.some(x=>x.code==='active-interface-conflict'&&x.severity==='migration'));
  assert(result.findings.some(x=>x.code==='target-interfaces'&&x.severity==='info'));
  assert.deepEqual(contents(f.root),before);
});

test('migration and unknown findings never hide ownership drift or mutate local files',t=>{
  const f=fixture(t);
  f.put('ci/upgrade.mjs','unauthorized local edit');
  rmSync(join(f.root,'scripts/project-check'));
  f.put('.github/workflows/ci.yml','name: CI\non: pull_request\njobs:\n  check:\n    runs-on: '+runner+'\n');
  const before=contents(f.root);
  const result=upgradePreflight({...f,base:null});
  assert.equal(result.ready,false);
  for(const code of ['ownership-blocked','project-migration','base-unverified'])
    assert(result.findings.some(x=>x.code===code),code);
  assert.deepEqual(contents(f.root),before);
});

test('pre-lock migration, missing hook and unsafe interface directories are explicit findings',t=>{
  const f=fixture(t);
  rmSync(join(f.root,'.openspec-workflow-lock.json'));
  rmSync(join(f.root,'scripts/project-check'));
  const r=upgradePreflight(f);
  assert(r.findings.some(x=>x.code==='bootstrap-required'));
  assert(r.findings.some(x=>x.code==='project-migration'&&/Missing repository project check hook/.test(x.message)));
  rmSync(join(f.root,'scripts'),{recursive:true});
  symlinkSync('ci',join(f.root,'scripts'));
  assert(upgradePreflight(f).findings.some(x=>x.code==='project-migration'&&/real directory/.test(x.message)));
});


test('native preflight marks absent credentials and moving base as unknown without writes',async t=>{
  const f=fixture(t),repo='example/project',base={...f.base,repo};
  assert.deepEqual((await inspectNativePreflight({root:f.root,base,client:null})).map(x=>x.severity),['unknown']);
  const calls=[];
  const client={api:async(path,options)=>{calls.push({path,options});if(path==='/repos/'+repo)return {full_name:repo,default_branch:'main'};return {ref:'refs/heads/main',object:{sha:'d'.repeat(40)}};}};
  const result=await inspectNativePreflight({root:f.root,base,client});
  assert.equal(result[0].code,'native-unverified');
  assert.equal(result[0].severity,'unknown');
  assert(calls.every(c=>c.options===undefined));
});


test('a project workflow that can publish checks is a workflow-permissions finding',t=>{
  const f=fixture(t);
  const ready=upgradePreflight(f);
  assert(!ready.findings.some(x=>x.code==='workflow-permissions'));
  f.put('.github/workflows/forge.yml','name: Forge\non: workflow_dispatch\npermissions:\n  checks: write\njobs:\n  forge:\n    runs-on: '+runner+'\n    steps:\n      - run: echo forge\n');
  const result=upgradePreflight(f);
  assert.equal(result.ready,false);
  assert(result.findings.some(x=>x.code==='workflow-permissions'&&x.severity==='migration'&&/checks: write/.test(x.message)));
  assert(result.findings.some(x=>x.code==='target-interfaces'),'Other interfaces still conform.');
  f.put('.github/workflows/forge.yml','name: Forge\non: workflow_dispatch\njobs:\n  forge:\n    runs-on: '+runner+'\n    steps:\n      - run: echo forge\n');
  assert(upgradePreflight(f).findings.some(x=>x.code==='workflow-permissions'&&/top-level permissions/.test(x.message)));
});
