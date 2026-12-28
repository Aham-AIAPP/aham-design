// qa/eval 的题目和验收线，以及三方案示例的极端数据（rules/9-验收.md 9.8）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {judge, compareRuns} from '../qa/eval/score.mjs';
import {datasets, digest} from '../qa/eval/fixtures.mjs';
import {checkData, checkStates, FLOWS} from '../qa/eval/checks.mjs';
import {device} from '../qa/stress.mjs';
import {arrivals, ACTIONS, riskOf, gapOf, byUrgency} from '../examples/variants-model.mjs';
import {makeProjects, stressProjects} from '../examples/list-model.mjs';

const {tasks} = JSON.parse(readFileSync(new URL('../qa/eval/tasks.json', import.meta.url), 'utf8'));
const taskOf = id => tasks.find(t => t.id === id);
const CONDITIONS = {version: 2, scorer: 's', model: 'm', effort: 'high', tools: 't', spec: 'abc', browser: 'b', today: '2026-10-14'};
// passed 题通过，十题的修正轮数合计 rounds。
const runOf = (passed, rounds, conditions = {}) => ({conditions: {...CONDITIONS, ...conditions}, tasks: tasks.map((t, i) => ({id: t.id, digest: digest(t), status: i < passed ? 'passed' : 'failed', passed: i < passed, rounds: Math.floor(rounds / 10) + (i < rounds % 10 ? 1 : 0)}))});
const edit = (run, change) => { const copy = structuredClone(run); change(copy); return copy; };

test('the evaluation set holds ten complete tasks', () => {
  assert.equal(tasks.length, 10);
  assert.equal(new Set(tasks.map(t => t.id)).size, 10);
  for (const t of tasks) assert.ok(t.prompt && t.data && t.markers.length && Array.isArray(t.expect) && t.review.length === 3 && FLOWS[t.id], t.id);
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

test('unfinished tasks are untested, not failed or passed', () => {
  const ok = {delivered: true, problems: []}, yes = {review: [true, true, true], rounds: 0};
  assert.equal(judge(tasks[0], {delivered: false, problems: ['没有成品']}, yes).status, 'untested');
  assert.equal(judge(tasks[0], ok, undefined).status, 'untested');
  assert.equal(judge(tasks[0], ok, {review: [true, false, true]}).status, 'failed');
  assert.equal(judge(tasks[0], {delivered: true, problems: ['x']}, undefined).status, 'failed');
});

test('acceptance: at least 8, not below the old version, 20% fewer rounds', () => {
  assert.equal(compareRuns(runOf(7, 20), runOf(8, 16)).accepted, true);
  assert.equal(compareRuns(runOf(7, 20), runOf(8, 17)).accepted, false);
  assert.equal(compareRuns(runOf(9, 20), runOf(8, 10)).accepted, false);
  assert.equal(compareRuns(runOf(6, 20), runOf(7, 10)).accepted, false);
  assert.equal(compareRuns(runOf(8, 0), runOf(8, 0)).accepted, true);
  assert.equal(compareRuns(runOf(8, 0), runOf(8, 1)).accepted, false);
  assert.equal(compareRuns(runOf(7, 20), edit(runOf(8, 10), r => { r.tasks[9].status = 'untested'; })).accepted, false);
});

test('runs under different or unrecorded conditions are not compared', () => {
  const a = runOf(7, 20), b = runOf(8, 10), blocked = (x, y, why) => { const r = compareRuns(x, y); assert.equal(r.comparable, false, why); assert.ok(r.reasons.length, why); };
  assert.equal(compareRuns(a, b).comparable, true);
  for (const key of ['version', 'scorer', 'model', 'effort', 'tools', 'browser', 'today']) {
    blocked(a, runOf(8, 10, {[key]: 'other'}), `${key} differs`);
    blocked(runOf(7, 20, {[key]: null}), runOf(8, 10, {[key]: null}), `${key} missing on both sides`);
  }
  blocked(a, runOf(8, 10, {spec: null}), 'spec missing');
  blocked(a, edit(b, r => { r.tasks[0].id = 'another-task'; }), 'same number of different tasks');
  blocked(a, edit(b, r => { r.tasks[1] = {...r.tasks[0]}; }), 'a task listed twice');
  blocked(a, edit(b, r => { r.tasks[0].digest = 'changed'; }), 'the task text changed');
  blocked(a, edit(b, r => { r.tasks[0].rounds = -3; }), 'negative rounds');
  blocked(a, edit(b, r => { delete r.tasks[0].rounds; }), 'missing rounds');
  blocked({tasks: a.tasks}, {tasks: b.tasks}, 'no conditions at all');
});

test('fixtures are fixed, and stress data holds long, zero, large and missing values', () => {
  for (const t of tasks) assert.deepEqual(datasets(t), datasets(structuredClone(t)), t.id);
  assert.notEqual(digest(tasks[0]), digest({...tasks[0], prompt: 'x'}));
  const {stress, empty} = datasets(taskOf('supplier-list'));
  assert.equal(stress.rows.length, 500);
  assert.equal(new Set(stress.rows.map(r => r.id)).size, 500);
  assert.ok(stress.rows.some(r => r.id.length >= 40) && stress.rows.some(r => r.expires === null));
  assert.deepEqual(empty.rows, []);
  const prices = datasets(taskOf('stock-table')).stress.rows.map(r => r.price);
  assert.ok(prices.includes(0) && prices.includes(999_999_999));
});

test('a page that ignores ?data= is caught', () => {
  const task = taskOf('supplier-list'), sets = datasets(task);
  const page = (data, extra = {}) => { const text = data.rows.map(r => `${r.name} ${r.id}`); return {rows: data.rows.slice(0, 50).map((r, i) => ({id: r.id, text: text[i]})), total: String(data.rows.length), empty: data.rows.length ? '' : '没有供应商，清除条件', text: text.join(), shown: '', ...extra}; };
  for (const set of ['normal', 'stress', 'empty']) assert.deepEqual(checkData(task, set, sets[set], page(sets[set])), [], set);
  for (const set of ['stress', 'empty']) assert.ok(checkData(task, set, sets[set], page(sets.normal)).length, `normal rows shown for ${set}`);
  assert.ok(checkData(task, 'empty', sets.empty, page(sets.empty, {empty: ''})).length, 'an empty list without an explanation');
  const twice = page(sets.normal);
  twice.rows.push(twice.rows[0]);
  assert.ok(checkData(task, 'normal', sets.normal, twice).length, 'the same row twice');
});

test('the four page states must differ and hide project names', () => {
  const task = taskOf('page-states'), state = (shown, mark) => ({shown, html: shown, busy: false, empty: '', error: '', denied: '', ...mark});
  const good = {loading: state('正在加载', {busy: true}), empty: state('还没有项目', {empty: 'x'}), error: state('没有加载出来', {error: 'x'}), denied: state('找许宁开通', {denied: 'x'})};
  assert.deepEqual(checkStates(task, good), []);
  const same = state('项目', {busy: true, empty: 'x', error: 'x', denied: 'x'});
  assert.ok(checkStates(task, {loading: same, empty: same, error: same, denied: same}).some(p => p.includes('相同')));
  assert.ok(checkStates(task, {...good, denied: {...good.denied, html: '示例泵站改造'}}).some(p => p.includes('页面代码')), 'a hidden project name');
});

test('touch depends on the device, not on the width', () => {
  assert.equal(device('pc-1280').touch, false);
  assert.equal(device('pad-1280').touch, true);
  assert.equal(device('pc-390').touch, false);
  assert.throws(() => device('1280'));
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
