import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEnrollment, auditOwnership, auditRepository, reconcileFleetIncident, runFleetAudit, publishedRelease, inspectInstallation, fleetScope } from './fleet-audit.mjs';
import { requiredChecks } from './required-checks.mjs';
import { labelRegistry } from './label-policy.mjs';
import { releaseLock } from './upgrade.mjs';
import { SnapshotPathError } from './git-snapshot.mjs';
import { upstreamRepository } from './standard-vocabulary.mjs';

const repo='example/project', target={tag:'v0.3.0',commit:'a'.repeat(40)}, main='b'.repeat(40);
const clone=value=>structuredClone(value);
const digest=value=>createHash('sha256').update(value).digest('hex');
const bytes=(text,mode='100644')=>({mode,bytes:Buffer.from(text)});
const marker='<!-- BEGIN OPENSPEC-WORKFLOW MANAGED -->\n## Rules\nKeep history.\n<!-- END OPENSPEC-WORKFLOW MANAGED -->';
const agentFile=bytes('# AGENTS.md\n\n'+marker+'\n');
const lock={schema:1,version:target,files:{'dev':{mode:'100755',sha256:digest(Buffer.from('dev\n'))}},managedAgentsSha256:digest(Buffer.from(marker))};
const expected={version:target,lock};
const goodFiles=()=>({
  '.openspec-workflow-version':bytes('tag='+target.tag+'\ncommit='+target.commit+'\n'),
  '.openspec-workflow-lock.json':bytes(JSON.stringify(lock)),
  'dev':bytes('dev\n','100755'),'AGENTS.md':agentFile,
});
const snapshot=(files)=>({file:async path=>files[path]??null});
const result=(drift=['Missing required context: pr-labels'])=>({repo,main,target,installed:target,drift});

test('fleet enrollment is explicit, versioned and rejects duplicates or unknown properties',()=>{
  const e={schema:1,repositories:[{repo,tag:target.tag}]};
  assert.deepEqual(parseEnrollment(e),e.repositories);
  for(const change of [{repo:'bad'},{repo:upstreamRepository},{tag:'main'},{tag:'v00.2.3'},{wildcard:true}])
    assert.throws(()=>parseEnrollment({schema:1,repositories:[{...e.repositories[0],...change}]}));
  assert.throws(()=>parseEnrollment({schema:1,repositories:[e.repositories[0],{repo:'EXAMPLE/project',tag:target.tag}]}),/duplicate/);
});

test('fleet ownership checks actual published bytes, mode, version, lock and managed block',async()=>{
  assert.deepEqual(await auditOwnership(snapshot(goodFiles()),expected),{installed:target,drift:[]});
  const files=goodFiles();
  files['dev']=bytes('changed\n','100644');
  files['.openspec-workflow-version']=bytes('tag=v0.2.4\ncommit='+'c'.repeat(40)+'\n');
  files['.openspec-workflow-lock.json']=bytes('{broken');
  files['AGENTS.md']=bytes('# AGENTS.md\n\n'+marker.replace('Keep history.','Change it.')+'\n');
  const r=await auditOwnership(snapshot(files),expected);
  assert(r.drift.includes('Owned file differs: dev'));
  assert(r.drift.includes('Recorded release does not match its published tag.'));
  assert(r.drift.includes('Malformed ownership lock.'));
  assert(r.drift.includes('Managed AGENTS.md differs from the published release.'));
  const missing=goodFiles();delete missing['.openspec-workflow-lock.json'];
  assert((await auditOwnership(snapshot(missing),expected)).drift.includes('Missing committed file: .openspec-workflow-lock.json'));
  const unsafe=await auditOwnership({file:async path=>{if(path==='dev')throw new SnapshotPathError('symlink');return goodFiles()[path];}},expected);
  assert(unsafe.drift.includes('Nonregular or unsafe owned path: dev'));
  await assert.rejects(auditOwnership({file:async()=>{throw Error('API unavailable');}},expected),/API unavailable/);
});

function gitFixture(files,commit=main){
  const tree='c'.repeat(40), blobs=new Map();
  const entries=Object.entries(files).map(([path,value])=>{
    const sha=createHash('sha1').update('blob '+value.bytes.length+'\0').update(value.bytes).digest('hex');
    blobs.set(sha,value.bytes);
    return {path,type:'blob',mode:value.mode,sha};
  });
  return async endpoint=>{
    if(endpoint.endsWith('/git/commits/'+commit))return {sha:commit,tree:{sha:tree}};
    if(endpoint.endsWith('/git/trees/'+tree))return {sha:tree,truncated:false,tree:entries};
    if(endpoint.includes('/git/blobs/')){
      const sha=endpoint.split('/').at(-1),value=blobs.get(sha);
      assert(value);
      return {sha,encoding:'base64',size:value.length,content:value.toString('base64')};
    }
    throw Error('Unexpected Git endpoint '+endpoint);
  };
}
const effective=()=>[
  {type:'pull_request'},{type:'deletion'},{type:'non_fast_forward'},
  {type:'required_status_checks',parameters:{strict_required_status_checks_policy:true,required_status_checks:clone(requiredChecks)}},
];
const labels=()=>labelRegistry.map((l,i)=>({...l,id:i+1,archived_at:null}));
function auditFixture({badRules=false,badLabels=false,missing=false,unstable=false}={}){
  let refs=0;const files=goodFiles();
  if(missing)delete files['dev'];
  const git=gitFixture(files);
  return {repo,expected,api:async path=>{
    if(path==='/repos/'+repo)return {full_name:repo,default_branch:'main'};
    if(path.endsWith('/git/ref/heads/main'))return {ref:'refs/heads/main',object:{sha:unstable&&++refs>1?'d'.repeat(40):main}};
    if(path.endsWith('/rules/branches/main')){
      const rules=effective();
      if(badRules)rules.at(-1).parameters.required_status_checks.pop();
      return rules;
    }
    return git(path);
  },list:async path=>{
    assert.equal(path,'/repos/'+repo+'/labels');
    const result=labels();
    if(badLabels)result.pop();
    return result;
  }};
}
test('fleet repository audit reads effective rules, archive-aware labels and immutable installed content',async()=>{
  assert.deepEqual((await auditRepository(auditFixture())).drift,[]);
  const r=await auditRepository(auditFixture({badRules:true,badLabels:true,missing:true}));
  assert(r.drift.includes('Missing required context: Mergify Merge Protections'));
  assert(r.drift.some(x=>x.startsWith('Canonical repository labels differ')));
  assert(r.drift.includes('Missing committed file: dev'));
  await assert.rejects(auditRepository(auditFixture({unstable:true})),/main changed/);
});

function writerFixture({ignored=false}={}){
  const p='/repos/'+upstreamRepository+'/issues';
  const issues=new Map();let writes=0;
  const base=(n,body,title)=>({number:n,id:n+100,repository_url:'https://api.github.com/repos/'+upstreamRepository,
    state:'open',title,body,user:{login:'github-actions[bot]',type:'Bot'},labels:[],updated_at:'r1'});
  const api=async(path,{method='GET',body}={})=>{
    if(path===p&&method==='POST'){
      writes++;
      const issue=base(1,body.body,body.title);issues.set(1,issue);return clone(issue);
    }
    assert(path.startsWith(p+'/'),'No consumer write permitted');
    const n=Number(path.split('/').at(-1)),issue=issues.get(n);
    assert(issue);
    if(method==='PATCH'){
      writes++;
      if(!ignored)Object.assign(issue,body,{updated_at:'r'+writes});
    }
    return clone(issue);
  };
  const list=async path=>{assert.equal(path,p+'?state=all');return clone([...issues.values()]);};
  return {api,list,issues,writes:()=>writes};
}

test('fleet incidents create once, update, close on verified recovery, and reopen the same issue',async()=>{
  const f=writerFixture();
  assert.deepEqual(await reconcileFleetIncident({...f,result:result()}),{action:'created',issue:1});
  assert.deepEqual(await reconcileFleetIncident({...f,result:result()}),{action:'none',issue:1});
  assert.equal(f.writes(),1);
  assert.deepEqual(await reconcileFleetIncident({...f,result:result(['Owned file differs: dev'])}),{action:'updated',issue:1});
  assert.deepEqual(await reconcileFleetIncident({...f,result:result([])}),{action:'closed',issue:1});
  assert.deepEqual(await reconcileFleetIncident({...f,result:result([])}),{action:'none',issue:1});
  assert.deepEqual(await reconcileFleetIncident({...f,result:result()}),{action:'reopened',issue:1});
  assert.equal(f.issues.size,1);
});

test('fleet reporter refuses spoofed or duplicate incidents, ignored writes and inaccessible audits',async t=>{
  for(const option of ['spoofed','duplicate','ignored'])await t.test(option,async()=>{
    const f=writerFixture({ignored:option==='ignored'});
    await reconcileFleetIncident({...f,result:result()});
    const original=f.issues.get(1);
    if(option==='spoofed')original.user={login:'human',type:'User'};
    if(option==='duplicate')f.issues.set(2,{...original,number:2,id:102});
    await assert.rejects(reconcileFleetIncident({...f,result:result(['Changed'])}),/Conflicting|Multiple|readback/);
    assert.equal(f.writes(),option==='ignored'?2:1);
  });
  const f=writerFixture();
  await reconcileFleetIncident({...f,result:result()});
  const audits=await runFleetAudit({reader:{api:async()=>{throw Error('Tag unavailable');}},writer:f,enrollment:[{repo,tag:target.tag}]});
  assert.equal(audits[0].decision,'unknown');
  assert.equal(f.writes(),1);
  assert.equal(f.issues.get(1).state,'open');
});

test('published release refuses a malformed or cyclic tag chain',async()=>{
  await assert.rejects(publishedRelease({tag:target.tag,api:async()=>({ref:'refs/tags/'+target.tag,object:{type:'blob',sha:target.commit}})}),/does not resolve/);
  const tag={type:'tag',sha:target.commit};
  await assert.rejects(publishedRelease({tag:target.tag,api:async p=>p.includes('/ref/tags/')?
    {ref:'refs/tags/'+target.tag,object:tag}:{sha:tag.sha,object:tag}}),/tag chain/);
});

test('daily fleet workflow is source-only with separate read credential and serialized source issue writes',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/fleet-drift.yml',import.meta.url),'utf8');
  assert.match(workflow,/schedule:\n    - cron:/);
  assert.match(workflow,/workflow_dispatch:/);
  assert.match(workflow,/github\.event\.repository\.private && vars\.WORKFLOW_FLEET_ENABLED == 'true'/);
  assert.equal((workflow.match(/WORKFLOW_FLEET_ENROLLMENT: \$\{\{ secrets\.WORKFLOW_FLEET_ENROLLMENT \}\}/g) ?? []).length, 2);
  assert.match(workflow,/group: openspec-fleet-drift\n  cancel-in-progress: false/);
  assert.match(workflow,/actions\/create-github-app-token@[a-f0-9]{40}/);
  assert.match(workflow,/WORKFLOW_FLEET_READ_TOKEN: \$\{\{ steps\.fleet-token\.outputs\.token \}\}/);
  assert.match(workflow,/repositories: \$\{\{ steps\.fleet-scope\.outputs\.repositories \}\}/);
  assert.match(workflow,/permission-contents: read\n          permission-issues: read/);
  assert.doesNotMatch(workflow,/permission-[^\n]+: write|secrets\.WORKFLOW_FLEET_READ_TOKEN/);
  assert.match(workflow,/issues: write/);
  assert.doesNotMatch(workflow,/administration: write|contents: write|pull_request:/);
});


test('fleet scope derives exactly the enrolled repositories plus the release source',()=>{
  const enrollment=parseEnrollment({schema:1,repositories:[
    {repo:'eliasroennow/infra',tag:target.tag},{repo:'eliasroennow/project',tag:target.tag},
  ]});
  assert.deepEqual(fleetScope(enrollment),{owner:'eliasroennow',repositories:'infra,openspec-workflow-public,project'});
  assert.throws(()=>fleetScope([{repo:'other/project',tag:target.tag}]),/source owner/);
  assert.throws(()=>fleetScope([]),/must not be empty/);
});

test('fleet scope reads the secret-backed enrollment and hides malformed values',()=>{
  const command = fileURLToPath(new URL('./fleet-audit.mjs', import.meta.url));
  const env = { ...process.env, GITHUB_REPOSITORY: upstreamRepository, GITHUB_REF: 'refs/heads/main' };
  const scope = enrollment => execFileSync(process.execPath, [command, '--scope'], {
    env: { ...env, WORKFLOW_FLEET_ENROLLMENT: enrollment }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const [owner, source] = upstreamRepository.split('/');
  assert.equal(scope(JSON.stringify({ schema: 1, repositories: [{ repo: owner + '/project', tag: target.tag }] })),
    'owner=' + owner + '\nrepositories=' + source + ',project\n');
  assert.throws(() => scope(''), error => /must contain the fleet enrollment JSON/.test(error.stderr));
  assert.throws(() => scope('private-payload sentinel'), error =>
    /contains invalid JSON/.test(error.stderr) && !error.stderr.includes('private-payload sentinel'));
});

test('older locked install is compared with its actual published contract, not the desired target',async()=>{
  const prior={tag:'v0.2.3',commit:'e'.repeat(40)};
  const priorLock={...clone(lock),version:prior};
  const previous={version:prior,lock:priorLock,checks:requiredChecks};
  const files=goodFiles();
  files['.openspec-workflow-version']=bytes('tag='+prior.tag+'\ncommit='+prior.commit+'\n');
  files['.openspec-workflow-lock.json']=bytes(JSON.stringify(priorLock));
  const resolveRelease=async tag=>{assert.equal(tag,prior.tag);return previous;};
  const installed=await inspectInstallation(snapshot(files),expected,resolveRelease);
  assert.equal(installed.adopted,true);
  assert.deepEqual(installed.drift,[]);
  const fixture=auditFixture();
  const git=gitFixture(files);
  const actual=await auditRepository({...fixture,resolveRelease,api:async path=>{
    if(path.includes('/git/')&&!path.includes('/ref/'))return git(path);
    if(path.endsWith('/rules/branches/main')){
      const rules=effective();
      rules.at(-1).parameters.required_status_checks=clone(previous.checks);
      return rules;
    }
    return fixture.api(path);
  }});
  assert.equal(actual.decision,'upgrade-needed');
  assert.deepEqual(actual.drift,[]);
  files.dev=bytes('tampered\n','100755');
  assert((await inspectInstallation(snapshot(files),expected,resolveRelease)).drift.includes('Owned file differs: dev'));
});

test('first adoption, verified pre-lock version and corrupted modern records are distinct',async()=>{
  const none=await inspectInstallation(snapshot({}),expected,async()=>{throw Error('must not fetch');});
  assert.equal(none.adopted,false);assert.deepEqual(none.drift,[]);
  const prior={tag:'v0.2.2',commit:'f'.repeat(40)};
  const files={'.openspec-workflow-version':bytes('tag='+prior.tag+'\ncommit='+prior.commit+'\n')};
  const resolveRelease=async()=>({version:prior,lock:null,checks:requiredChecks});
  const old=await inspectInstallation(snapshot(files),expected,resolveRelease);
  assert.equal(old.adopted,false);assert.deepEqual(old.drift,[]);
  const bad=await inspectInstallation(snapshot({...files,'.openspec-workflow-lock.json':bytes('{}')}),expected,resolveRelease);
  assert(bad.drift.length>0);
  const orphan=await inspectInstallation(snapshot({'.openspec-workflow-lock.json':bytes('{}')}),expected,resolveRelease);
  assert(orphan.drift.length>0);
  await assert.rejects(inspectInstallation(snapshot(files),expected,async()=>{throw Error('expired token');}),/expired token/);
});
