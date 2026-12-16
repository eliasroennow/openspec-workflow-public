import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('both supported discovery locations contain the same scope-work skill', () => {
  const agent = read('../.agents/skills/scope-work/SKILL.md');
  assert.equal(agent, read('../.claude/skills/scope-work/SKILL.md'));
  assert.match(agent, /^---\nname: scope-work\ndescription: /);
  assert.match(agent, /node ci\/issue-intake\.mjs create/);
  assert.match(agent, /"select": false/);
  assert.match(read('../AGENTS.md'), /scope-work/);
});
