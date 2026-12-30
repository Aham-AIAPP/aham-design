// 五个场景样例的计算、设计实验室的差异包、契约的两个版本，以及场景清单和模式说明的对应关系。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, existsSync, cpSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {load as arrivalsOf, visibleTo, query, sendAll} from '../examples/arrivals-model.mjs';
import * as req from '../examples/requisition-model.mjs';
import * as insp from '../examples/inspection-model.mjs';
import {createScanner, createServer, load as scanLines} from '../examples/scan-model.mjs';
import {feed, view, STALE_AFTER} from '../examples/board-model.mjs';
import {createHistory, precheck, toPack, apply, clean, PARAMS, baseOf, keyOf, weakPairs} from '../qa/studio/core.mjs';
import {manifest, verify, diff} from '../scripts/manifest.mjs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {studioVars} from '../scripts/studio-vars.mjs';
import {contracts, validate} from '../scripts/contracts.mjs';
import {CHECKS} from '../qa/rule-checks.mjs';

const root = new URL('../', import.meta.url), read = f => readFileSync(new URL(f, root), 'utf8'), json = f => JSON.parse(read(f));

test('arrivals: views, search and the longest delay', () => {
  const rows = arrivalsOf('normal'), none = new Set();
  assert.equal(query(rows, {view: 'open'}, none).length, 7);
  assert.equal(query(rows, {view: 'late'}, new Set([1])).length, 4);
  assert.equal(query(rows, {view: 'open', sort: 'gap'}, none)[0].name, '泵体铸件');
  assert.equal(query(rows, {view: 'all', term: ' po-0413 '}, none).length, 1);
  assert.equal(query(rows, {view: 'open', term: '没有'}, none).length, 0);
});
test('arrivals: a viewer receives no amounts', () => {
  assert(visibleTo('viewer', arrivalsOf('normal')).every(r => !('cents' in r)));
  assert(visibleTo('buyer', arrivalsOf('normal')).every(r => 'cents' in r));
});
test('arrivals: a batch keeps what succeeded and names what failed', async () => {
  const rows = arrivalsOf('normal').slice(0, 3);
  const r = await sendAll(rows, async x => { if (x.id === 2) throw new Error('超时'); });
  assert.deepEqual(r, {ok: [1, 3], failed: [{id: 2, name: rows[1].name, reason: '超时'}]});
});

test('requisition: amounts, unknown lines and the standard price', () => {
  assert.deepEqual(['1,280.5', '0', '6.888', '-1', '', 'abc'].map(req.cents), [128050, 0, null, null, null, null]);
  assert.deepEqual(['3', '0', '1.5', ' 12 '].map(req.quantity), [3, null, null, 12]);
  const {head, lines} = req.load('normal');
  assert.deepEqual(req.total(lines), {sum: 1649000, unknown: 0});
  lines[0].price = 'x';
  assert.deepEqual(req.total(lines), {sum: 1649000 - 136000, unknown: 1}, 'an unreadable line is counted, not added as zero');
  assert.deepEqual(req.validate({head, lines}).map(p => [p.field, p.line]), [['price', 1], ['reason', 2], ['reason', 4]]);
  assert.deepEqual(req.validate(req.load('empty')).map(p => p.field), ['dept', 'need', 'add']);
  assert.equal(req.validate({head: {...head, need: '2026-10-13'}, lines: []})[0].field, 'need');
});

test('inspection: limits, states, roles and what stops a submit', () => {
  const tasks = insp.load('normal'), count = s => tasks.filter(t => insp.stateOf(t) === s).length;
  assert.deepEqual(['todo', 'doing', 'bad', 'done'].map(count), [5, 3, 2, 2]);
  const temp = insp.items()[0], press = insp.items()[2];
  assert.deepEqual(['80', '80.1', '', 'x'].map(v => insp.judge(temp, v)), ['ok', 'bad', 'missing', 'invalid']);
  assert.equal(insp.explain(temp, '86'), '超出上限 6 ℃');
  assert.equal(insp.explain(press, '0.3'), '低于下限 0.1 MPa');
  assert.deepEqual(insp.actionsFor('operator').map(a => a.id), ['report']);
  assert.equal(insp.blocker(tasks[0]).item, 'action');
  assert.equal(insp.blocker(tasks[0], 'repair'), null);
  assert.equal(insp.blocker(tasks[2]).item, 'press');
  tasks[0].values.temp = '80';
  assert.equal(insp.stateOf(tasks[0]), 'doing');
  assert.notEqual(insp.load('normal')[0].values.temp, '80', 'each load is a fresh copy');
});

test('scan: a replayed event never counts twice, on either side', async () => {
  const server = createServer(), lines = scanLines('normal');
  let mode = 'lost';
  const s = createScanner({lines, send: async e => { if (mode === 'offline') throw new Error('offline'); server.apply(e); if (mode === 'lost') { mode = 'ok'; throw new Error('no confirmation'); } }});
  assert.equal(s.scan({id: 'a', code: 'SN-7502'}).count, 1);
  assert.equal(await s.flush(), false);
  assert.equal(s.pending().length, 1);
  assert.equal(await s.flush(), true);
  assert.equal(s.scan({id: 'a', code: 'SN-7502'}).status, 'repeat');
  mode = 'offline';
  assert.equal(s.scan({id: 'b', code: 'SN-7502'}).count, 2);
  assert.equal(s.scan({id: 'c', code: 'SN-7502'}).status, 'full');
  assert.equal(s.scan({id: 'd', code: 'SN-0000'}).status, 'unknown');
  const dropped = s.scan({id: 'n', code: 'SN-3307'}); assert.equal(dropped.status, 'counted');
  s.undo('n-'); assert.equal(s.count('SN-3307'), 0); assert.equal(s.pending().length, 1, 'a scan never sent leaves nothing to upload');
  await s.flush(); mode = 'ok'; await s.flush();
  assert.deepEqual(server.counts(), {'SN-7502': 2});
  s.undo('u1'); await s.flush();
  assert.deepEqual([s.count('SN-7502'), server.counts()['SN-7502']], [1, 1]);
  s.undo('u2'); assert.equal(s.undo('u3'), null, 'nothing left to take back');
});

test('board: old data is marked and a missing value is not zero', () => {
  assert.equal(view(feed(200, 'stall'), 200).stale, true);
  assert.equal(view(feed(30 + STALE_AFTER - 1, 'stall'), 30 + STALE_AFTER - 1).stale, false);
  assert.equal(view(feed(300, 'stall'), 300).stale, false);
  const gap = view(feed(10, 'gap'), 10), live = view(feed(10), 10);
  assert.equal(gap.missing, 1);
  assert.equal(gap.lines[2].rate, null);
  assert.equal(live.made - gap.made, 201);
  assert.equal(live.plan - gap.plan, 240, 'the plan of a missing line is left out of the rate too');
  const none = feed(10); none.lines.forEach(l => { l.made = null; }); assert.equal(view(none, 10).made, null, 'no line reported: unknown, not zero');
  assert.equal(view(feed(10), 10).lines[4].made, 0, 'a reported zero stays zero');
});

const source = studioVars(), H = () => createHistory(source.vars);
test('studio: undo, redo, reset and values that are refused', () => {
  const h = H();
  assert(h.set('all:row', '40') && h.set('light:canvas', '#f1f3f7') && h.set('all:body', '16px'));
  h.undo();
  assert.deepEqual(Object.keys(h.changes()), ['all:row', 'light:canvas']);
  assert.equal(h.changes()['light:canvas'].value, '#F1F3F7');
  h.redo(); assert.equal(h.changes()['all:body'].value, '16px');
  h.set('all:body', '14'); assert(!('all:body' in h.changes()), 'back at the base value it is no longer a change');
  for (const [k, v] of [['all:row', '5'], ['light:ink', 'red'], ['light:ink', '#FFF;}'], ['all:nope', '4'], ['dark:row', '40'], ['attr:surface', 'glow']]) assert.equal(h.set(k, v), false, `${k} ${v}`);
  h.reset(); assert.deepEqual(h.changes(), {}); assert.deepEqual(apply(h.changes()), {css: '', attrs: {}});
  for (const p of PARAMS) for (const t of ['light', 'dark']) assert.notEqual(baseOf(source.vars, keyOf(p, t)), undefined, p.name);
  assert.equal(clean('all:font', 'Comic Sans'), null);
  h.set('all:font', 'system-ui, sans-serif'); assert(h.set('all:font', '')); assert.deepEqual(h.changes(), {}, 'the current font is the base, not an empty value');
  for (const k of ['all:row', 'light:canvas', 'all:body']) h.set(k, {'all:row': '40', 'light:canvas': '#F1F3F7', 'all:body': '16'}[k]);
  h.reason('all:row', '甲'); h.reason('light:canvas', '乙'); h.undo();
  assert.deepEqual(Object.values(h.changes()).map(c => c.reason), ['甲', '乙'], 'undo keeps reasons written later');
});
test('studio: a pack round-trips, and any conflict refuses the whole pack', () => {
  const h = H(); h.set('all:row', '40'); h.set('dark:ink', '#FFFFFF'); h.set('attr:surface', 'line'); h.reason('all:row', '试验');
  const pack = JSON.parse(JSON.stringify(toPack({source, changes: h.changes()})));
  assert.deepEqual(precheck(pack, source).changes, h.changes());
  const broken = f => { const p = structuredClone(pack); f(p); const r = precheck(p, source); assert(r.conflicts.length && !r.changes); };
  broken(p => { p.base.version = '0.9.0'; }); broken(p => { p.base.digest = 'x'; }); broken(p => { p.changes[0].from = '1px'; });
  broken(p => { p.changes[1].key = 'light:gone'; }); broken(p => { p.changes.push(p.changes[0]); }); broken(p => { p.changes[0].to = '1px;}'; }); broken(p => { p.format = 2; });
  assert(precheck(null, source).conflicts.length);
  broken(p => { p.changes = []; }); broken(p => { p.changes[0].key = 5; }); broken(p => { p.changes[0] = null; }); broken(p => { p.changes = [{key: 'all:font', from: source.vars['all:font'].value, to: ''}]; });
});
test('studio: every shipped preset fits the current tokens', () => {
  for (const f of readdirSync(new URL('qa/studio/presets/', root))) { const r = precheck(json(`qa/studio/presets/${f}`), source); assert(r.changes, `${f}: ${JSON.stringify(r.conflicts)}。tokens.json 改过以后，用实验室重新导出这个方案`); }
});

test('contracts: versions 3 and 4 are both read, 4 needs more', async () => {
  const schema = json('components/schema.json'), old = json('components/switch.json'), now = json('components/button.json');
  assert.equal(old.schemaVersion, 3); assert.equal(now.schemaVersion, 4);
  assert.deepEqual(validate(old, schema), []); assert.deepEqual(validate(now, schema), []);
  for (const k of schema.then.required) { const {[k]: _, ...rest} = now; assert(validate(rest, schema).some(e => e.includes(k)), k); }
  assert(validate({...old, schemaVersion: 4}, schema).length); assert(validate({...old, schemaVersion: 5}, schema).length);
  const eight = ['button', 'field', 'filter-bar', 'list-view', 'status', 'side-panel', 'confirm-dialog', 'toast'];
  assert.deepEqual(eight.filter(s => json(`components/${s}.json`).schemaVersion !== 4), []);
  assert.deepEqual((await contracts()).errors, []);
  for (const c of CHECKS.filter(c => c.component)) assert(json(`components/${c.component}.json`).checks.includes(c.id), c.id);
});

const PATTERNS = '../../references/patterns/', files = () => readdirSync(new URL(PATTERNS, root)).filter(f => f !== 'README.md');
const HEADS = ['角色和目标', '不适用', '状态', '步骤', '失败和恢复', '键盘和触屏', '组件', '用例'];
test('patterns: ten, each complete, and the index says which can be run', () => {
  const {scenes} = json('qa/scenes.json'), index = read(`${PATTERNS}README.md`);
  assert.equal(files().length, 10);
  for (const f of files()) {
    const text = read(PATTERNS + f), id = f.replace('.md', ''), runs = scenes.filter(s => s.pattern === id).map(s => s.id);
    assert.deepEqual([...text.matchAll(/^## (.+)$/gm)].map(m => m[1]), HEADS, f);
    const line = index.split('\n').find(l => l.includes(`(${f})`));
    assert(line, `索引里没有 ${f}`);
    assert.equal(/可操作/.test(line), runs.length > 0, `${f} 的状态和 qa/scenes.json 不一致`);
    for (const r of runs) assert(text.includes(r), `${f} 没有写用例 ${r}`);
    for (const [, slug] of text.split('## 组件')[1].split('## ')[0].matchAll(/`([a-z][a-z-]+)`/g)) assert(existsSync(new URL(`components/${slug}.json`, root)), `${f}: ${slug}`);
    for (const [, link] of text.matchAll(/\]\(([^)#]+)[^)]*\)/g)) assert(existsSync(new URL(PATTERNS + link, root)), `${f} → ${link}`);
  }
  assert(new Set(scenes.map(s => s.pattern)).size >= 4);
  for (const s of scenes) { assert(files().includes(`${s.pattern}.md`), s.id); assert(existsSync(new URL(s.page.split('?')[0], root)), s.page); }
});

test('studio: colour pairs follow the candidate colours', () => {
  const h = H();
  for (const t of ['light', 'dark']) assert.deepEqual(weakPairs(source, h.changes(), t), []);
  h.set('light:muted', '#B0B0B0');
  assert(weakPairs(source, h.changes(), 'light').some(p => p.fg === 'muted' && p.bg === 'bg' && p.ratio < 4.5));
  assert.deepEqual(weakPairs(source, h.changes(), 'dark'), []);
});
test('manifest: a copy is verified and a removed name is reported', async () => {
  const now = await manifest('示例项目');
  assert.deepEqual(verify(now, fileURLToPath(root)), []);
  assert.deepEqual(diff(now, now), {breaking: [], changed: []});
  assert(verify({...now, files: {...now.files, 'aham.css': 'x', 'none.js': 'y'}}, fileURLToPath(root)).length === 2);
  assert(verify({}, '.').length); assert(diff({}, now).breaking.length);
  const old = structuredClone(now); old.variables['all:gone'] = {value: '1px'}; old.interfaces.push('initGone'); old.variables['all:row'].value = '30px';
  const d = diff(old, now);
  assert.deepEqual(d.breaking, ['变量 all:gone 没有了', '接口 initGone 没有了']); assert.deepEqual(d.changed, ['all:row：30px → 36px']);
});

test('manifest: the commit is written only when it is this kit\'s own repository', async t => {
  const plugin = fileURLToPath(new URL('../../../../', root)), dir = mkdtempSync(join(tmpdir(), 'aham-consumer-')), ui = 'skills/aham-design/assets/ui';
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  // A product keeps a copy of the kit in its own repository: that repository's commit says nothing about the kit.
  for (const f of ['tokens.json', '.claude-plugin', ui]) cpSync(join(plugin, f), join(dir, 'vendor', f), {recursive: true, filter: s => !/[\\/](?:node_modules|qa-results|examples)$/.test(s)});
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], {cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
  git('init', '-q'); writeFileSync(join(dir, 'app.txt'), 'x'); git('add', 'app.txt'); git('commit', '-qm', 'x');
  const copy = await import(pathToFileURL(join(dir, 'vendor', ui, 'scripts/manifest.mjs')));
  assert.deepEqual((await copy.manifest()).source, {commit: null, clean: null});
  if (existsSync(join(plugin, '.git'))) assert.match((await manifest()).source.commit, /^[0-9a-f]{40}$/);
});
