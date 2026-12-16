import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { phaseOf, verifyPlanFiles, verifyImplementationFiles, verifyTechnicalHandoff } from './phase-check.mjs';

const plan = 'openspec/changes/issue-7';

test('branch names determine phase; malformed phase branches fail', () => {
  assert.deepEqual(phaseOf('plan/issue-7'), { phase: 'plan', number: 7 });
  assert.deepEqual(phaseOf('implement/issue-12'), { phase: 'implement', number: 12 });
  assert.deepEqual(phaseOf('maintenance/upgrade'), { phase: 'maintenance' });
  assert.throws(() => phaseOf('plan/issue-0'));
  assert.throws(() => phaseOf('implement/feature'));
});

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'workflow-phase-test-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const run = (command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8' }).trim();
  const git = (...args) => run('git', ...args);
  const write = (path, body) => {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  };
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  write('openspec/config.yaml', 'schema: spec-driven\n');
  write('openspec/changes/.gitkeep', '');
  write('openspec/specs/example/spec.md', '# Example Specification\n\n## Purpose\n\nDescribe the example behavior for this test project.\n\n## Requirements\n\n### Requirement: Existing behavior\nThe example SHALL respond.\n\n#### Scenario: Existing response\n- **WHEN** requested\n- **THEN** the example responds\n');
  const initial = commit();
  const tasks = '## 1. Implementation\n\n- [ ] 1.1 Add the new behavior\n';
  function propose({ complete = false, missingDesign = false } = {}) {
    run('openspec', 'new', 'change', 'issue-7');
    write(plan + '/proposal.md', '## Why\n\nAdd example behavior for the fixture.\n\n## What Changes\n\n- Add a new response.\n\n## Capabilities\n\n### New Capabilities\n\n### Modified Capabilities\n- example: add a response.\n\n## Impact\n\nExample response logic.\n');
    if (!missingDesign) write(plan + '/design.md', '## Context\n\nExample project.\n\n## Goals / Non-Goals\n\nAdd a response.\n\n## Decisions\n\nUse existing response logic.\n\n## Risks / Trade-offs\n\nNo additional dependencies.\n');
    write(plan + '/specs/example/spec.md', '## ADDED Requirements\n\n### Requirement: New response\nThe example SHALL return the new response.\n\n#### Scenario: New response\n- **WHEN** the new response is requested\n- **THEN** it is returned\n');
    write(plan + '/tasks.md', complete ? tasks.replace('[ ]', '[x]') : tasks);
    return commit();
  }
  function finish() {
    write(plan + '/tasks.md', tasks.replace('[ ]', '[x]'));
    run('openspec', 'archive', 'issue-7', '--yes');
    write('src/feature.txt', 'implemented\n');
    return readdirSync(join(cwd, 'openspec/changes/archive')).find(name => name.endsWith('-issue-7'));
  }
  return { cwd, write, git, initial, commit, propose, finish };
}

test('planning accepts a complete native change, rejects source changes', t => {
  const f = fixture(t);
  f.propose();
  verifyPlanFiles({ cwd: f.cwd, base: f.initial, number: 7 });
  f.write('src/feature.txt', 'not allowed\n');
  f.commit();
  assert.throws(() => verifyPlanFiles({ cwd: f.cwd, base: f.initial, number: 7 }), /Planning PR may change only/);
});

test('planning rejects missing native artifacts and checked tasks', async t => {
  await t.test('missing design', t => {
    const f = fixture(t);
    f.propose({ missingDesign: true });
    assert.throws(() => verifyPlanFiles({ cwd: f.cwd, base: f.initial, number: 7 }), /planning artifacts/);
  });
  await t.test('already checked', t => {
    const f = fixture(t);
    f.propose({ complete: true });
    assert.throws(() => verifyPlanFiles({ cwd: f.cwd, base: f.initial, number: 7 }), /unchecked/);
  });
});

test('implementation requires the approved plan, all tasks, and exact native archive output', async t => {
  await t.test('valid native archive', t => {
    const f = fixture(t);
    const base = f.propose();
    f.finish(); f.commit();
    verifyImplementationFiles({ cwd: f.cwd, base, planningNumber: 7 });
  });
  await t.test('still active', t => {
    const f = fixture(t);
    const base = f.propose();
    f.write('src/feature.txt', 'not archived\n'); f.commit();
    assert.throws(() => verifyImplementationFiles({ cwd: f.cwd, base, planningNumber: 7 }), /still active/);
  });
  await t.test('modified approved design', t => {
    const f = fixture(t);
    const base = f.propose();
    const name = f.finish();
    f.write('openspec/changes/archive/' + name + '/design.md', '# Different design\n'); f.commit();
    assert.throws(() => verifyImplementationFiles({ cwd: f.cwd, base, planningNumber: 7 }), /Approved artifact was changed/);
  });
  await t.test('incomplete archived tasks', t => {
    const f = fixture(t);
    const base = f.propose();
    const name = f.finish();
    const path = 'openspec/changes/archive/' + name + '/tasks.md';
    f.write(path, readFileSync(join(f.cwd, path), 'utf8').replace('[x]', '[ ]')); f.commit();
    assert.throws(() => verifyImplementationFiles({ cwd: f.cwd, base, planningNumber: 7 }), /Complete all approved tasks/);
  });
  await t.test('baseline not synchronized', t => {
    const f = fixture(t);
    const base = f.propose();
    f.finish();
    f.write('openspec/specs/example/spec.md', f.git('show', base + ':openspec/specs/example/spec.md') + '\n'); f.commit();
    assert.throws(() => verifyImplementationFiles({ cwd: f.cwd, base, planningNumber: 7 }), /Baseline spec differs/);
  });
});


test('technical handoff delegates PR membership only, and reports a verified merged-PR race clearly', async () => {
  const pr = { number: 3, head: { sha: 'a'.repeat(40) }, base: { ref: 'main' } };
  const ctx = { repo: 'example/repo', pr, api: async () => { throw Error('Unexpected API read'); } };
  assert.equal(await verifyTechnicalHandoff(ctx, async (input, options) => {
    assert.equal(input, ctx);
    assert.deepEqual(options, { checkPRLabels: false });
    return 17;
  }), 17);
  const underlying = Error('Phase issue must be open.');
  const rejected = async () => { throw underlying; };
  const merged = { ...pr, state: 'closed', merged: true };
  await assert.rejects(verifyTechnicalHandoff({ ...ctx, api: async path => {
    assert.equal(path, '/repos/example/repo/pulls/3');
    return merged;
  } }, rejected), /already merged.*verify the merged revision.*Phase issue must be open/);
  for (const current of [
    { ...merged, state: 'open' },
    { ...merged, merged: false },
    { ...merged, head: { sha: 'b'.repeat(40) } },
  ]) await assert.rejects(verifyTechnicalHandoff({ ...ctx, api: async () => current }, rejected),
    e => e === underlying);
  await assert.rejects(verifyTechnicalHandoff(ctx, rejected), e => e === underlying);
});
