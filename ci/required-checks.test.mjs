import assert from 'node:assert/strict';
import test from 'node:test';
import { requiredChecks, requiredCheckDrift, planRequiredChecks, reconcileRequiredChecks } from './required-checks.mjs';

const repo = 'example/project', p = '/repos/' + repo, mainSha = 'a'.repeat(40), headSha = 'b'.repeat(40);
const clone = value => structuredClone(value);
const initial = () => ({
  id: 41, name: 'main-protection', target: 'branch', enforcement: 'active', source_type: 'Repository', source: repo,
  bypass_actors: [{ actor_id: 10562, actor_type: 'Integration', bypass_mode: 'exempt' }],
  conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
  rules: [
    { type: 'deletion' }, { type: 'non_fast_forward' },
    { type: 'pull_request', parameters: { dismiss_stale_reviews_on_push: true, required_approving_review_count: 0 } },
    { type: 'required_status_checks', parameters: {
      strict_required_status_checks_policy: true, do_not_enforce_on_create: false,
      required_status_checks: [clone(requiredChecks[0]), clone(requiredChecks[2]), {context:'security-scan',integration_id:991}],
    }},
    { type: 'required_signatures' },
  ],
});
const contexts = rule => rule.rules.find(r => r.type === 'required_status_checks').parameters.required_status_checks;

test('required context planning is additive, exact-source and preserves every other rule and bypass actor', () => {
  const rule = initial(), original = clone(rule);
  const plan = planRequiredChecks(rule,repo);
  assert.deepEqual(plan.added,['pr-labels']);
  assert.deepEqual(rule,original);
  assert.deepEqual(plan.desired.bypass_actors,original.bypass_actors);
  assert.deepEqual(plan.desired.conditions,original.conditions);
  assert.deepEqual(contexts(plan.desired),[...contexts(original),requiredChecks[1]]);
  const restored=clone(plan.desired);
  contexts(restored).pop();
  assert.deepEqual(restored,plan.before);
  const already={...rule,...plan.desired};
  assert.deepEqual(planRequiredChecks(already,repo).added,[]);
  assert.deepEqual(requiredCheckDrift(already.rules),[]);
});

test('wrong source, missing existing safeguards, inherited ruleset, unsafe target or incomplete admin response fail closed',()=>{
  for(const mutate of [
    r=>{contexts(r)[0].integration_id=999;},
    r=>{delete contexts(r)[0].integration_id;},
    r=>{contexts(r).splice(1,1);},
    r=>{delete r.bypass_actors;},
    r=>{r.source='other/project';},
    r=>{r.source_type='Organization';},
    r=>{r.enforcement='disabled';},
    r=>{r.conditions.ref_name.include.push('refs/heads/production');},
    r=>{r.conditions.ref_name.exclude.push('refs/heads/main');},
    r=>{r.rules=r.rules.filter(x=>x.type!=='pull_request');},
    r=>{r.rules.find(x=>x.type==='required_status_checks').parameters.strict_required_status_checks_policy=false;},
    r=>{contexts(r).push(clone(contexts(r)[0]));},
  ]){
    const rule=initial();mutate(rule);
    assert.throws(()=>planRequiredChecks(rule,repo));
  }
  assert.throws(()=>requiredCheckDrift([{type:'required_status_checks',parameters:{}}]),/Unverifiable/);
  const drift=requiredCheckDrift(initial().rules);
  assert.deepEqual(drift,['Missing required context: pr-labels']);
  const wrong=initial();contexts(wrong)[0].integration_id=0;
  assert(requiredCheckDrift(wrong.rules).includes('Wrong or unpinned check source: check'));
});

function fixture(options={}){
  let rule=initial(), writes=0, reads=0, refs=0;
  const calls=[];
  const path=p+'/rulesets/41';
  const checkRuns=ref=>requiredChecks.slice(0,2).map(c=>({
    name:c.context,app:{id:options.badSource?1:15368,slug:'github-actions'},head_sha:ref,
    status:'completed',conclusion:options.failedCheck?'failure':'success',
  }));
  async function api(endpoint,request={}){
    calls.push({endpoint,method:request.method??'GET',body:request.body});
    if(endpoint===p)return {full_name:repo,default_branch:'main'};
    if(endpoint===p+'/git/ref/heads/main'){
      refs++;
      return {ref:'refs/heads/main',object:{sha:options.mainMoves&&refs>1?'c'.repeat(40):mainSha}};
    }
    if(endpoint===p+'/pulls/7')return {
      number:7,merged:!options.unmerged,state:'closed',merge_commit_sha:mainSha,
      head:{sha:headSha,repo:{full_name:repo}},base:{ref:'main',repo:{full_name:repo}},
    };
    if(endpoint.startsWith(p+'/commits/')){
      const ref=endpoint.split('/')[5];
      const runs=checkRuns(ref);
      return {total_count:runs.length+(options.partialChecks?1:0),check_runs:runs};
    }
    if(endpoint===p+'/rules/branches/main'){
      if(options.otherDrift)return rule.rules.filter(r=>r.type!=='deletion');
      return clone(rule.rules);
    }
    if(endpoint===path+'?includes_parents=false'){
      reads++;
      if(options.concurrent&&reads===2)rule.rules.push({type:'creation'});
      return clone(rule);
    }
    if(endpoint===path&&request.method==='PUT'){
      writes++;
      if(options.denied)throw Error('API denied: 403');
      if(!options.ignored)rule={...rule,...clone(request.body)};
      return clone(rule);
    }
    throw Error('Unexpected request '+endpoint);
  }
  const list=async endpoint=>{
    assert.equal(endpoint,p+'/rulesets?includes_parents=false');
    const {id,name,target,enforcement,source_type,source}=rule;
    return [{id,name,target,enforcement,source_type,source},...(options.duplicate?[{id:42,name,target,enforcement,source_type,source}]:[])];
  };
  return {api,list,repo,mainSha,pilotPR:7,calls,rule:()=>rule,writes:()=>writes};
}

test('reconciliation uses observed check evidence, adds only missing contexts and is idempotent',async()=>{
  const f=fixture();
  const result=await reconcileRequiredChecks(f);
  assert.deepEqual(result,{rulesetId:41,added:['pr-labels'],verified:true});
  assert.equal(f.writes(),1);
  assert.deepEqual(contexts(f.rule()),[...contexts(initial()),requiredChecks[1]]);
  assert.deepEqual((await reconcileRequiredChecks(f)).added,[]);
  assert.equal(f.writes(),1);
});

test('unverified evidence, concurrent changes and other protection drift prevent the admin write',async t=>{
  for(const option of ['badSource','failedCheck','partialChecks','unmerged','mainMoves','concurrent','duplicate','otherDrift'])
    await t.test(option,async()=>{
      const f=fixture({[option]:true});
      await assert.rejects(reconcileRequiredChecks(f));
      assert.equal(f.writes(),0);
    });
});

test('denied or ignored admin writes never report success and are not retried',async t=>{
  for(const option of ['denied','ignored'])await t.test(option,async()=>{
    const f=fixture({[option]:true});
    await assert.rejects(reconcileRequiredChecks(f),/denied|readback/);
    assert.equal(f.writes(),1);
    assert.deepEqual(contexts(f.rule()),contexts(initial()));
  });
});
