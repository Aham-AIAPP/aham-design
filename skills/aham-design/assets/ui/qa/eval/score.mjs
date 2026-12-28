// 评测评分（说明见同目录 README.md）。
//
//   node qa/eval/score.mjs prepare <成绩目录>        给每道题写出 prompt.md 和 data.json，原样交给模型
//   node qa/eval/score.mjs run <成绩目录>            检查一轮成品，写出 <成绩目录>/score.json
//   node qa/eval/score.mjs compare <旧版> <新版>     比较两轮 score.json，不可比较或达不到验收线时退出码为 1
//
// 成绩目录：<成绩目录>/<任务 id>/index.html 是第一次交付的成品，<成绩目录>/run.json 记录本轮条件和人工结果。
// 自动检查只判断能不能用；人工项写在 run.json 的 tasks.<id>.review，没有填的任务算未测，不算通过。
import {readFile, writeFile, access, mkdir} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {probe, device, contextOf, TOUCH} from '../stress.mjs';
import {datasets, digest, sha, TODAY} from './fixtures.mjs';
import {checkData, checkStates, snapshot, stateSnapshot, FLOWS} from './checks.mjs';

const read = async f => JSON.parse(await readFile(f, 'utf8'));
const exists = f => access(f).then(() => true, () => false);
const DEVICES = ['pc-1280', 'pad-1280', 'phone-390'].map(device);
// 评分程序自己的摘要：两轮要用同一份评分程序。换行统一后再算，各系统上结果相同。
export const scorer = () => sha(['score.mjs', 'checks.mjs', 'fixtures.mjs', '../stress.mjs'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n')).join('\0'));

// 一个任务的结论。passed：有成品、自动检查没有问题、人工项都已评且都通过。untested：没有成品，或自动检查通过但人工项没评完。
export function judge(task, auto, manual) {
  const missing = task.review.filter((_, i) => typeof manual?.review?.[i] !== 'boolean').length;
  const clean = auto.delivered && !auto.problems.length;
  const status = !auto.delivered || (clean && missing) ? 'untested' : clean && manual.review.slice(0, task.review.length).every(Boolean) ? 'passed' : 'failed';
  return {id: task.id, digest: digest(task), problems: auto.problems, unreviewed: missing, rounds: manual?.rounds ?? null, status, passed: status === 'passed'};
}

// 两轮要相同的条件，写在 score.json 的 conditions 里。
const SAME = {version: '题库版本', scorer: '评分程序', model: '模型', effort: '推理强度', tools: '工具环境', browser: '浏览器', today: '页面日期'};
// 不能比较的原因，可以比较时为空。
export function incomparable(before, after) {
  const out = [], sides = [['旧版', before], ['新版', after]];
  for (const [key, label] of Object.entries(SAME)) {
    const [a, b] = sides.map(([, s]) => s.conditions?.[key] ?? '');
    if (a === '' || b === '') out.push(`${a === '' ? '旧版' : ''}${a === '' && b === '' ? '和' : ''}${b === '' ? '新版' : ''}没有记录${label}`);
    else if (a !== b) out.push(`两轮的${label}不同：${a} 和 ${b}`);
  }
  const maps = sides.map(([side, s]) => {
    const tasks = s.tasks ?? [], map = new Map(tasks.map(t => [t.id, t.digest]));
    if (!s.conditions?.spec) out.push(`${side}没有记录规范提交号`);
    if (!tasks.length) out.push(`${side}没有成绩`);
    if (map.size < tasks.length) out.push(`${side}有重复的题`);
    for (const t of tasks) {
      if (!t.digest) out.push(`${side} ${t.id} 没有题目摘要`);
      if (typeof t.passed !== 'boolean') out.push(`${side} ${t.id} 没有结论`);
      if (!Number.isInteger(t.rounds) || t.rounds < 0) out.push(`${side} ${t.id} 的修正轮数要写 0 或正整数，现在是 ${t.rounds ?? '空'}`);
    }
    return map;
  });
  const lone = [...new Set([...maps[0].keys(), ...maps[1].keys()])].filter(id => !maps[0].has(id) || !maps[1].has(id));
  if (lone.length) out.push(`两轮的题不同：${lone.join('、')}`);
  const changed = [...maps[0]].filter(([id, d]) => maps[1].has(id) && maps[1].get(id) !== d).map(([id]) => id);
  if (changed.length) out.push(`题目内容不同：${changed.join('、')}`);
  return out;
}
// 验收线：新版一次通过至少 8 题且不少于旧版；平均修正轮数比旧版少 20% 以上，旧版已经是 0 时保持 0。
export function compareRuns(before, after) {
  const blocked = incomparable(before, after);
  if (blocked.length) return {comparable: false, accepted: false, reasons: blocked};
  const sum = s => ({passed: s.tasks.filter(t => t.passed).length, untested: s.tasks.filter(t => t.status === 'untested').length, rounds: s.tasks.reduce((n, t) => n + t.rounds, 0) / s.tasks.length});
  const a = sum(before), b = sum(after), reasons = [];
  if (a.untested || b.untested) reasons.push(`还有没测完的题：旧版 ${a.untested} 题，新版 ${b.untested} 题`);
  if (b.passed < 8) reasons.push(`一次通过 ${b.passed} 题，少于 8 题`);
  if (b.passed < a.passed) reasons.push(`一次通过比旧版少 ${a.passed - b.passed} 题`);
  if (a.rounds === 0 ? b.rounds > 0 : b.rounds > a.rounds * 0.8 + 1e-9) reasons.push(`平均修正轮数从 ${a.rounds} 到 ${b.rounds}，没有减少 20%`);
  return {comparable: true, accepted: !reasons.length, before: a, after: b, reasons};
}

// 检查一个任务的成品，返回 {delivered, problems}。
async function inspect(browser, base, dir, task, wait) {
  if (!await exists(join(dir, task.id, 'index.html'))) return {delivered: false, problems: ['没有成品']};
  const problems = [], sets = datasets(task);
  // 打开页面，运行 test；test 返回的问题前面加上打开时的条件。
  async function visit(d, query, test) {
    const context = await browser.newContext(contextOf(d)), where = `${Object.entries(query).map(([k, v]) => `${k}=${v}`).join(' ')}，${d.name}`;
    const page = await context.newPage(), found = [];
    page.on('pageerror', e => found.push(`脚本报错 ${e.message}`));
    page.on('request', r => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== base) found.push(`请求了外部地址 ${new URL(r.url()).origin}`); });
    try {
      await freeze(page, sets);
      await page.goto(`${base}/${task.id}/index.html?${new URLSearchParams(query)}`, {waitUntil: 'load'});
      found.push(...await test(page));
    } catch (e) { found.push(e.message.split('\n')[0]); }
    await context.close();
    problems.push(...[...new Set(found)].map(p => `${where}：${p}`));
  }
  // 页面取数据要时间：没有问题就往下走，最多等 wait 毫秒。
  async function settle(test) {
    let found;
    for (const end = Date.now() + wait; ;) {
      found = await test();
      if (!found.length || Date.now() > end) return found;
      await new Promise(r => setTimeout(r, 100));
    }
  }
  const layout = async (page, d) => (await page.evaluate(probe, {touch: d.touch, min: TOUCH})).map(p => `${p.check}，${p.where}，${p.detail}`);
  for (const d of DEVICES) for (const [set, data] of Object.entries(sets)) await visit(d, {data: set}, async page => {
    const found = await settle(async () => {
      const snap = await page.evaluate(snapshot), out = checkData(task, set, data, snap);
      if (set === 'normal') out.push(...task.expect.filter(word => !snap.text.includes(word)).map(word => `页面上找不到「${word}」`));
      return out;
    });
    return [...found, ...await layout(page, d)];
  });
  if (task.states) {
    const snaps = {}, has = {loading: 'busy', empty: 'empty', error: 'error', denied: 'denied'};
    for (const state of task.states) await visit(DEVICES[0], {state}, async page => {
      await settle(async () => { snaps[state] = await page.evaluate(stateSnapshot); return snaps[state][has[state]] ? [] : ['等']; });
      return layout(page, DEVICES[0]);
    });
    problems.push(...checkStates(task, snaps));
  }
  const flow = FLOWS[task.id], d = DEVICES.find(x => x.width === flow.width);
  await visit(d, flow.query ?? {data: 'normal'}, async page => {
    await settle(async () => (await page.evaluate(() => document.querySelector('[data-id],[data-field],[data-action]')) ? [] : ['等']));
    try { await flow.run(page, sets.normal); return []; } catch (e) { return [`核心动作没有完成：${e.message.split('\n')[0]}`]; }
  });
  return {delivered: true, problems};
}

// 起本地服务和 Chromium，运行 use(browser, base)，结束后都关掉。
export async function session(dir, port, use) {
  const {chromium} = await import('@playwright/test').catch(() => createRequire(import.meta.url)('playwright'));
  const server = spawn(process.execPath, [fileURLToPath(new URL('../../scripts/serve.mjs', import.meta.url))], {env: {...process.env, PORT: String(port), AHAM_ROOT: dir}, stdio: 'pipe'});
  await new Promise((ok, fail) => { server.stdout.once('data', ok); server.once('exit', code => fail(new Error(`server ${code}`))); });
  let browser;
  try {
    browser = await chromium.launch();
    return await use(browser, `http://127.0.0.1:${port}`);
  } finally { await browser?.close(); server.kill(); }
}
// 每次打开成品都用同样的条件：日期固定，数据由评分程序提供。成品目录里的 data.json 改过也不影响。
export async function freeze(page, sets) {
  await page.clock.setFixedTime(new Date(`${TODAY}T09:00:00+08:00`));
  await page.route('**/data.json', route => route.fulfill({contentType: 'application/json', body: JSON.stringify(sets)}));
}
// 检查一个成绩目录里的全部成品，四题同时进行。返回 {browser, results: Map(id → {delivered, problems})}。
export const inspectAll = (dir, tasks, {port = 8773, wait = 2000} = {}) => session(dir, port, async (browser, base) => {
  const results = new Map(), queue = [...tasks];
  await Promise.all(Array.from({length: 4}, async () => { for (let task; (task = queue.shift());) results.set(task.id, await inspect(browser, base, dir, task, wait)); }));
  return {browser: `chromium ${browser.version()}`, results};
});

export const taskSet = () => read(new URL('tasks.json', import.meta.url));

async function prepare(dir) {
  const {tasks, delivery, markers} = await taskSet();
  for (const task of tasks) {
    await mkdir(join(dir, task.id), {recursive: true});
    await writeFile(join(dir, task.id, 'data.json'), `${JSON.stringify(datasets(task), null, 1)}\n`);
    await writeFile(join(dir, task.id, 'prompt.md'), `${task.prompt}\n\n${delivery}\n\n${markers}\n\n本题的标记：\n\n${task.markers.map(m => `- ${m}`).join('\n')}\n`);
  }
  console.log(`已写出 ${tasks.length} 题的 prompt.md 和 data.json`);
}

async function run(dir) {
  const {version, tasks} = await taskSet();
  const meta = await exists(join(dir, 'run.json')) ? await read(join(dir, 'run.json')) : {};
  const {browser, results} = await inspectAll(dir, tasks);
  const scored = tasks.map(t => judge(t, results.get(t.id), meta.tasks?.[t.id]));
  const conditions = {version, scorer: scorer(), model: meta.model ?? null, effort: meta.effort ?? null, tools: meta.tools ?? null, spec: meta.spec ?? null, browser, today: TODAY};
  await writeFile(join(dir, 'score.json'), `${JSON.stringify({conditions, date: meta.date ?? null, tasks: scored}, null, 2)}\n`);
  const label = {passed: '通过', failed: '未通过', untested: '未测'};
  for (const r of scored) console.log(`${label[r.status]}  ${r.id}  自动检查 ${r.problems.length} 处问题${r.unreviewed ? `，人工项 ${r.unreviewed} 条未评` : ''}${r.problems[0] ? `，例如 ${r.problems[0]}` : ''}`);
  const count = status => scored.filter(r => r.status === status).length;
  console.log(`一次通过 ${count('passed')}，未通过 ${count('failed')}，未测 ${count('untested')}，共 ${scored.length} 题`);
  const lost = ['model', 'effort', 'tools', 'spec'].filter(k => !conditions[k]);
  if (lost.length) console.log(`run.json 缺 ${lost.join('、')}，这轮成绩不能用来比较`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, a, b] = process.argv.slice(2);
  if (command === 'prepare' && a) await prepare(resolve(a));
  else if (command === 'run' && a) await run(resolve(a));
  else if (command === 'compare' && a && b) {
    const result = compareRuns(await read(join(resolve(a), 'score.json')), await read(join(resolve(b), 'score.json')));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.accepted ? 0 : 1;
  } else { console.error('用法：score.mjs prepare <成绩目录> | run <成绩目录> | compare <旧版目录> <新版目录>'); process.exitCode = 2; }
}
