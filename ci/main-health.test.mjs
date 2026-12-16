import assert from 'node:assert/strict';
import test from 'node:test';
import { healthSnapshot, healthDecision, reconcileMainHealth, title } from './main-health.mjs';
import { mainHealthMarker } from './issue-metadata.mjs';

const repo = 'example/repo';
const prefix = '/repos/' + repo;
const base = 'a'.repeat(40);
const previous = 'b'.repeat(40);
const run = (lane, event, n, conclusion = 'success', extra = {}) => ({
  id: (lane === 'check' ? 1000 : 2000) + n, run_number: n, run_attempt: 1,
  name: lane, path: '.github/workflows/' + lane + '.yml', event,
  head_branch: 'main', head_sha: base, status: 'completed', conclusion,
  repository: { full_name: repo }, head_repository: { full_name: repo }, ...extra,
});
const clone = v => JSON.parse(JSON.stringify(v));
function fixture() {
  const runs = [run('check', 'push', 1), run('nightly', 'schedule', 1)];
  const issues = new Map(), writes = [];
  let currentBase = base, next = 80, reads = 0, ignore = false;
  const incident = (number, extra = {}) => ({
    number, id: number + 100, repository_url: 'https://api.github.com' + prefix,
    title, body: mainHealthMarker + '\n\nExisting incident.\n', state: 'open',
    user: { login: 'github-actions[bot]', type: 'Bot' }, labels: [], updated_at: '1', ...extra,
  });
  const put = (number, extra) => issues.set(number, incident(number, extra));
  const api = async (path, request = {}) => {
    const method = request.method ?? 'GET';
    if (method === 'GET') {
      if (path === prefix) return { full_name: repo, default_branch: 'main' };
      if (path === prefix + '/git/ref/heads/main') {
        reads++;
        return { object: { sha: currentBase } };
      }
      const match = /\/actions\/workflows\/(check|nightly)\.yml\/runs\?(.+)$/.exec(path);
      if (match) {
        const q = new URLSearchParams(match[2]);
        assert.equal(q.get('branch'), 'main');
        assert.equal(q.get('per_page'), '1');
        const found = runs.filter(r => r.name === match[1] && r.event === q.get('event') &&
          r.head_branch === q.get('branch') && (!q.has('status') || r.status === q.get('status')))
          .sort((a,b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt);
        return clone({ total_count: found.length, workflow_runs: found.slice(0,1) });
      }
      const id = Number(path.split('/').at(-1));
      assert(path === prefix + '/issues/' + id && issues.has(id), 'Unexpected API read ' + path);
      return clone(issues.get(id));
    }
    writes.push({ path, ...request });
    if (method === 'POST' && path === prefix + '/issues') {
      const n = next++;
      put(n, request.body);
      if (ignore) issues.get(n).body = mainHealthMarker + '\n\nIgnored.\n';
      return { id: n + 100, number: n };
    }
    const n = Number(path.split('/').at(-1));
    assert(method === 'PATCH' && path === prefix + '/issues/' + n && issues.has(n));
    if (!ignore) Object.assign(issues.get(n), request.body, { updated_at: String(writes.length + 1) });
    return clone(issues.get(n));
  };
  const ctx = { repo, api, list: async path => {
    assert.equal(path, prefix + '/issues?state=open');
    return clone([...issues.values()].filter(i => i.state === 'open'));
  }};
  return { ctx, runs, issues, writes, put, changeBase: sha => { currentBase = sha; },
    reads: () => reads, ignore: () => { ignore = true; } };
}

test('main and nightly success at current main leave unrelated issues untouched', async () => {
  const f = fixture();
  f.put(4, { title: 'Unrelated', body: 'Do not close', labels: [{ name: 'plan' }] });
  assert.equal(healthDecision(await healthSnapshot(f.ctx)), 'green');
  assert.deepEqual(await reconcileMainHealth(f.ctx), { decision: 'green', issue: null });
  assert.equal(f.writes.length, 0);
});

test('one standard incident opens, updates without duplicates, and closes after both lanes recover', async () => {
  const f = fixture();
  f.runs.push(run('check', 'push', 2, 'failure'));
  const opened = await reconcileMainHealth(f.ctx);
  assert.deepEqual(opened, { decision: 'red', issue: 80 });
  const issue = f.issues.get(80);
  assert.equal(issue.title, title);
  assert.deepEqual(issue.labels, []);
  assert.match(issue.body, /actions\/runs\/1002/);
  assert.deepEqual(await reconcileMainHealth(f.ctx), opened);
  assert.equal(f.writes.length, 1, 'repeated failure must not write or duplicate');
  f.runs.push(run('nightly', 'workflow_dispatch', 2, 'timed_out'));
  await reconcileMainHealth(f.ctx);
  assert.match(issue.body, /actions\/runs\/2002/);
  assert.equal(f.writes.length, 2);
  f.runs.push(run('check', 'push', 3));
  assert.equal((await reconcileMainHealth(f.ctx)).decision, 'red');
  assert.equal(issue.state, 'open');
  f.runs.push(run('nightly', 'schedule', 3));
  assert.equal((await reconcileMainHealth(f.ctx)).decision, 'green');
  assert.equal(issue.state, 'closed');
  assert.equal(issue.state_reason, 'completed');
  assert.equal(f.issues.size, 1);
  assert.equal((await reconcileMainHealth(f.ctx)).issue, null);
});

test('pending, cancelled, absent, superseded or stale-head evidence cannot close an incident', async t => {
  for (const [name, mutate] of [
    ['pending main', f => f.runs.push(run('check','push',2,null,{status:'in_progress'}))],
    ['cancelled nightly', f => f.runs.push(run('nightly','schedule',2,'cancelled'))],
    ['no nightly', f => f.runs.splice(1,1)],
    ['older main SHA', f => f.changeBase(previous)],
    ['pending rerun', f => f.runs.push(run('nightly','schedule',1,null,{run_attempt:2,status:'queued'}))],
  ]) await t.test(name, async () => {
    const f=fixture(); f.put(9); mutate(f);
    assert.deepEqual(await reconcileMainHealth(f.ctx), { decision: 'unknown', issue: 9 });
    assert.equal(f.issues.get(9).state,'open');
    assert.equal(f.writes.length,0);
  });
});

test('a later manual nightly result supersedes the older scheduled one, and non-main runs are ignored', async () => {
  const f=fixture();
  f.runs.push(run('nightly','schedule',2,'failure'));
  f.runs.push(run('nightly','workflow_dispatch',3));
  f.runs.push(run('nightly','workflow_dispatch',4,'failure',{head_branch:'feature'}));
  f.runs.push(run('check','pull_request',99,'failure'));
  assert.equal((await reconcileMainHealth(f.ctx)).decision,'green');
  assert.equal(f.writes.length,0);
});

test('ambiguous, user-owned, wrongly labelled or changed incidents are never overwritten', async t => {
  for (const [name, mutate] of [
    ['multiple', f => {f.put(9);f.put(10);}],
    ['user-owned', f => f.put(9,{user:{login:'human',type:'User'}})],
    ['unmarked', f => f.put(9,{body:'User issue'})],
    ['phase label', f => f.put(9,{labels:[{name:'plan'}]})],
    ['wrong repository', f => f.put(9,{repository_url:'https://api.github.com/repos/other/repo'})],
  ]) await t.test(name, async () => {
    const f=fixture();f.runs.push(run('check','push',2,'failure'));mutate(f);
    await assert.rejects(reconcileMainHealth(f.ctx), /health issue/);
    assert.equal(f.writes.length,0);
  });
});

test('API failure, unverifiable run identity or a changing main revision causes no incident mutation', async t => {
  for(const [name, mutate] of [
    ['bad run path', f => {f.runs[0].path='.github/workflows/other.yml';}],
    ['wrong repository', f => {f.runs[0].head_repository.full_name='other/repo';}],
    ['API outage', f => {const api=f.ctx.api; f.ctx.api=(path,request)=>path.includes('/actions/')?Promise.reject(Error('API unavailable')):api(path,request);}],
    ['main moves', f => {const api=f.ctx.api; f.ctx.api=async(path,request)=>{const v=await api(path,request); if(path.endsWith('/heads/main') && f.reads()===1) f.changeBase(previous);return v;};}],
    ['results change', f => {const list=f.ctx.list;f.ctx.list=async path=>{const v=await list(path);f.runs.push(run('check','push',3));return v;};}],
  ]) await t.test(name,async()=>{
    const f=fixture();f.runs.push(run('check','push',2,'failure'));mutate(f);
    if(name==='bad run path') f.runs.at(-1).path='.github/workflows/other.yml';
    if(name==='wrong repository') f.runs.at(-1).head_repository.full_name='other/repo';
    await assert.rejects(reconcileMainHealth(f.ctx));
    assert.equal(f.writes.length,0);
  });
});

test('ignored writes fail readback rather than report recovery', async () => {
  const f=fixture();f.put(9);f.ignore();
  await assert.rejects(reconcileMainHealth(f.ctx),/closure was not verified/);
  assert.equal(f.issues.get(9).state,'open');
  assert.equal(f.writes.length,1);
});
