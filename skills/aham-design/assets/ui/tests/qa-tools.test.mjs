// qa/eval 的题目和验收线，以及三方案示例的极端数据（rules/9-验收.md 9.8）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {judge, compareRuns} from '../qa/eval/score.mjs';
import {arrivals, ACTIONS, riskOf, gapOf, byUrgency} from '../examples/variants-model.mjs';
import {makeProjects, stressProjects} from '../examples/list-model.mjs';

const {tasks} = JSON.parse(readFileSync(new URL('../qa/eval/tasks.json', import.meta.url), 'utf8'));
const runOf = (passed, rounds, extra = {}) => ({version: 1, model: 'm', tasks: tasks.map((t, i) => ({id: t.id, passed: i < passed, rounds})), ...extra});

test('the evaluation set holds ten complete tasks', () => {
  assert.equal(tasks.length, 10);
  assert.equal(new Set(tasks.map(t => t.id)).size, 10);
  for (const t of tasks) assert.ok(t.prompt && t.data && Array.isArray(t.expect) && t.review.length === 3, t.id);
});

test('the scoring script starts and explains its commands', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../qa/eval/score.mjs', import.meta.url)), 'help'], {encoding: 'utf8'});
  assert.equal(r.status, 2);
  assert.ok(r.stderr.startsWith('用法'), r.stderr);
});

test('a task without a finished human review does not pass', () => {
  const ok = {delivered: true, problems: []};
  assert.equal(judge(tasks[0], ok, {review: [true, true, true], rounds: 0}).passed, true);
  assert.equal(judge(tasks[0], ok, {review: [true, true]}).passed, false);
  assert.equal(judge(tasks[0], ok, undefined).passed, false);
  assert.equal(judge(tasks[0], {delivered: true, problems: ['x']}, {review: [true, true, true]}).passed, false);
});

test('acceptance: at least 8, not below the old version, 20% fewer rounds', () => {
  assert.equal(compareRuns(runOf(7, 2), runOf(8, 1.6)).accepted, true);
  assert.equal(compareRuns(runOf(7, 2), runOf(8, 1.7)).accepted, false);
  assert.equal(compareRuns(runOf(9, 2), runOf(8, 1)).accepted, false);
  assert.equal(compareRuns(runOf(6, 2), runOf(7, 1)).accepted, false);
  assert.equal(compareRuns(runOf(8, 0), runOf(8, 0)).accepted, true);
  assert.equal(compareRuns(runOf(8, 0), runOf(8, 0.1)).accepted, false);
  assert.equal(compareRuns(runOf(8, 1), runOf(9, 0, {model: 'other'})).accepted, false);
  assert.equal(compareRuns(runOf(8, null), runOf(9, 0)).accepted, false);
});

test('stress data covers the cases of rules/9-验收.md 9.8', () => {
  for (const rows of [arrivals('stress').map(r => ({name: r.name, code: r.wo, cents: r.cents})), stressProjects().map(r => ({name: r.name, code: r.code, cents: r.budgetCents}))]) {
    assert.equal(rows.length, 500);
    assert.ok(rows.some(r => r.name.length >= 35), 'long name');
    assert.ok(rows.some(r => /^\S{40,}$/.test(r.code)), 'long code');
    assert.ok(rows.some(r => r.cents === 0) && rows.some(r => r.cents === 99_999_999_900), 'zero and large amounts');
  }
  assert.ok(arrivals('stress').some(r => r.promise === null) && stressProjects().some(r => r.budgetCents === null), 'missing values');
  assert.deepEqual(arrivals('empty'), []);
  assert.equal(makeProjects().length, 128, 'the normal list is unchanged');
});

test('arrival risk and order', () => {
  const rows = arrivals('normal'), late = rows.find(r => r.name === '泵体铸件'), silent = rows.find(r => !r.promise);
  assert.equal(gapOf(late), 6);
  assert.deepEqual([riskOf(late), riskOf(silent), riskOf(rows.find(r => r.name === '联轴器'))], ['late', 'silent', 'ok']);
  assert.equal(ACTIONS.find(a => a.id === 'move').blocked(silent), true);
  assert.equal([...rows].sort(byUrgency)[0].need, '2026-10-19');
});
