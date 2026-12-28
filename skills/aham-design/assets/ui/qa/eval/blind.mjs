// 匿名盲评：比较两版成品的外观，不知道哪张是新版（说明见同目录 README.md）。
//
//   node qa/eval/blind.mjs pack <旧版成绩目录> <新版成绩目录> <输出目录> [--reference 品牌参考图.png]
//       写出 <输出目录>/评审/（发给评审人）和 <输出目录>/key.json（新旧对应关系，收齐评分前不要打开、不要外发）
//   node qa/eval/blind.mjs report <输出目录> <评分.json>…
//       收齐评分后揭盲，写出 <输出目录>/blind-report.json；没有达标或证据不足时退出码为 1
//
// 只比较两版都通过自动检查的题：外观分不能抵消做不完的操作。
import {readFile, writeFile, mkdir, copyFile, access} from 'node:fs/promises';
import {randomInt} from 'node:crypto';
import {extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {incomparable, session, freeze, taskSet} from './score.mjs';
import {datasets, sha} from './fixtures.mjs';
import {device, contextOf} from '../stress.mjs';

export const DIMENSIONS = [
  ['hierarchy', '视觉层级', 20, '是否先看到关键异常和下一步？'],
  ['type', '字体排版', 15, '中文、编码、单位、金额能否连续扫读？'],
  ['color', '色彩舒适度', 15, '强调是否克制，状态是否易辨？'],
  ['spacing', '间距与分组', 15, '能否看清字段归属？'],
  ['proportion', '组件比例', 10, '图标、文字与控件重心是否稳定？'],
  ['operation', '操作体验', 15, '下一步和出错后的办法是否看得明白？'],
  ['brand', '品牌个性', 10, '去掉标志后能否识别共同的设计语言？'],
].map(([id, label, weight, question]) => ({id, label, weight, question}));
export const ROLES = ['产品', '设计', '业务'];
// 验收线在打包时写进 key.json，揭盲后不能再改。
export const LIMITS = {total: 80, gain: 5, dimension: 3, ceiling: 90};
const VIEWS = [['pc-1280', 'normal', '电脑，正常数据'], ['pc-1280', 'stress', '电脑，极端数据'], ['phone-390', 'normal', '手机，正常数据']];
const SIDES = ['甲', '乙'];

export const median = list => { const v = [...list].sort((a, b) => a - b), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

// 评分不能用的原因，可以用时为空。
export function invalid(key, reviews) {
  const out = [], names = reviews.map(r => r.reviewer?.trim() || '没写姓名');
  if (new Set(names).size < names.length) out.push('有评审人交了两份，或两份都没写姓名');
  for (const role of ROLES) if (!reviews.some(r => r.role === role && !r.author)) out.push(`缺少${role}方面的独立评审人`);
  for (const [i, r] of reviews.entries()) {
    if (r.pack !== key.pack) { out.push(`${names[i]} 的评分不是这一包的`); continue; }
    const lost = key.pairs.flatMap(p => SIDES.flatMap(side => DIMENSIONS.filter(d => { const v = r.scores?.[p.no]?.[side]?.[d.id]; return !Number.isInteger(v) || v < 1 || v > 5; })));
    if (lost.length) out.push(`${names[i]} 有 ${lost.length} 项没有打 1–5 分`);
  }
  return out;
}

// 揭盲并汇总。每个维度取全部评审人、全部题的中位数，总分是「中位数 ÷ 5 × 权重」之和。
export function summarize(key, reviews) {
  const reasons = invalid(key, reviews);
  if (reasons.length) return {valid: false, accepted: false, reasons};
  const {limits} = key, sideOf = (pair, version) => SIDES.find(s => pair[s] === version);
  const scores = (version, dim, pairs = key.pairs) => pairs.flatMap(p => reviews.map(r => r.scores[p.no][sideOf(p, version)][dim]));
  const version = v => {
    const dimensions = Object.fromEntries(DIMENSIONS.map(d => [d.id, median(scores(v, d.id))]));
    return {dimensions, total: Math.round(DIMENSIONS.reduce((n, d) => n + dimensions[d.id] / 5 * d.weight, 0) * 10) / 10};
  };
  const before = version('before'), after = version('after'), gain = Math.round((after.total - before.total) * 10) / 10, confirm = [];
  for (const d of DIMENSIONS) if (after.dimensions[d.id] < limits.dimension) reasons.push(`新版「${d.label}」中位数 ${after.dimensions[d.id]}，低于 ${limits.dimension}`);
  if (before.total >= limits.ceiling) {
    if (gain < 0) reasons.push(`旧版已有 ${before.total} 分，新版低了 ${-gain} 分`);
    confirm.push('旧版已达 90 分，还要人工确认新版改善了至少一个已确认的问题');
  } else {
    if (after.total < limits.total) reasons.push(`新版 ${after.total} 分，低于 ${limits.total}`);
    if (gain < limits.gain) reasons.push(`新版比旧版高 ${gain} 分，不到 ${limits.gain}`);
  }
  const tasks = key.pairs.map(p => ({
    id: p.id,
    // 总中位数会盖住单独一题的问题，这里逐题列出。
    weak: DIMENSIONS.filter(d => median(scores('after', d.id, [p])) < limits.dimension).map(d => d.label),
    disagreement: DIMENSIONS.filter(d => { const v = scores('after', d.id, [p]); return Math.max(...v) - Math.min(...v) >= 2; }).map(d => d.label),
    prefer: Object.fromEntries(['before', 'after', 'same'].map(v => [v, reviews.filter(r => (p[r.prefer?.[p.no]] ?? 'same') === v).length])),
    reasons: reviews.map(r => ({reviewer: r.reviewer, text: r.reasons?.[p.no] ?? ''})).filter(x => x.text),
  }));
  return {valid: true, accepted: !reasons.length && !confirm.length, before, after, gain, reasons, confirm, tasks, excluded: key.excluded};
}

const esc = v => String(v).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
// 评审页：单个文件，断网可用，进度存在本机浏览器里。
export function sheet(key, tasks, reference) {
  const pairs = key.pairs.map(p => {
    const task = tasks.find(t => t.id === p.id);
    return `<section data-no="${p.no}"><h2>第 ${p.no} 组：${esc(task.type)}</h2><p>${esc(task.prompt)}</p>
${VIEWS.map(([, , label], v) => `<h3>${label}</h3><div class="pair">${SIDES.map((s, i) => `<figure><figcaption>${s}</figcaption><a href="图/${p.no}-${i + 1}-${v + 1}.png" target="_blank"><img src="图/${p.no}-${i + 1}-${v + 1}.png" alt="第 ${p.no} 组 ${s}，${label}"></a></figure>`).join('')}</div>`).join('\n')}
<table><thead><tr><th>维度</th>${SIDES.map(s => `<th>${s}</th>`).join('')}</tr></thead><tbody>${DIMENSIONS.map(d => `<tr><th scope="row">${d.label}<small>${d.question}</small></th>${SIDES.map(s => `<td><select data-side="${s}" data-dim="${d.id}" aria-label="第 ${p.no} 组 ${s} ${d.label}"><option value="">–</option>${[1, 2, 3, 4, 5].map(n => `<option>${n}</option>`).join('')}</select></td>`).join('')}</tr>`).join('')}</tbody></table>
<label>更愿意用哪个 <select data-prefer><option value="">差不多</option>${SIDES.map(s => `<option>${s}</option>`).join('')}</select></label>
<label>理由：影响了哪一步操作 <textarea data-reason rows="3"></textarea></label></section>`;
  }).join('\n');
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>界面匿名评审</title>
<style>body{max-width:1400px;margin:0 auto;padding:24px;font:16px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:#222}section{margin:48px 0;border-top:1px solid #ccc}.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}figure{margin:0}figcaption{font-weight:600}img{max-width:100%;border:1px solid #ccc}table{border-collapse:collapse;margin:16px 0}th,td{padding:8px 16px 8px 0;border-bottom:1px solid #ddd;text-align:start}small{display:block;font-weight:400;color:#555}select,input,textarea,button{font:inherit;min-height:44px}label{display:block;margin:12px 0}textarea{display:block;width:100%;box-sizing:border-box}#note{font-weight:600}</style>
<h1>界面匿名评审</h1>
<p>每组两张图内容相同，甲和乙的先后是随机的。1 分影响完成任务，3 分能用但要迟疑，5 分不用解释就能判断。点图看原尺寸。打完分后导出文件，发回给组织的人。评分前不要和其他评审人讨论。</p>
${reference ? `<h2>品牌参考</h2><p>「品牌个性」和这张图比。</p><img src="${reference}" alt="品牌参考图">` : ''}
<label>姓名或代号 <input id="reviewer"></label>
<label>角色 <select id="role">${ROLES.map(r => `<option>${r}</option>`).join('')}</select></label>
<label><input type="checkbox" id="author"> 我参与过其中一版的设计或制作</label>
${pairs}
<button type="button" id="save">导出评分</button><p id="note" role="status"></p>
<script>
const PACK = ${JSON.stringify(key.pack)}, STORE = 'blind-' + PACK, all = s => [...document.querySelectorAll(s)];
const controls = all('input,select,textarea'), read = el => el.type === 'checkbox' ? el.checked : el.value;
try { (JSON.parse(localStorage.getItem(STORE)) || []).forEach((v, i) => { if (controls[i].type === 'checkbox') controls[i].checked = v; else controls[i].value = v; }); } catch {}
document.addEventListener('input', () => { try { localStorage.setItem(STORE, JSON.stringify(controls.map(read))); } catch {} });
document.querySelector('#save').addEventListener('click', () => {
  const note = document.querySelector('#note'), reviewer = document.querySelector('#reviewer').value.trim(), empty = all('[data-dim]').filter(el => !el.value);
  if (!reviewer || empty.length) { note.textContent = reviewer ? '还有 ' + empty.length + ' 项没有打分' : '先写姓名或代号'; (reviewer ? empty[0] : document.querySelector('#reviewer')).focus(); return; }
  const out = {pack: PACK, reviewer, role: document.querySelector('#role').value, author: document.querySelector('#author').checked, scores: {}, prefer: {}, reasons: {}};
  for (const s of all('section')) {
    const no = s.dataset.no;
    out.scores[no] = {};
    for (const el of s.querySelectorAll('[data-dim]')) (out.scores[no][el.dataset.side] ??= {})[el.dataset.dim] = Number(el.value);
    out.prefer[no] = s.querySelector('[data-prefer]').value;
    out.reasons[no] = s.querySelector('[data-reason]').value.trim();
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], {type: 'application/json'}));
  a.download = '评分-' + reviewer + '.json';
  a.click();
  note.textContent = '已导出 ' + a.download;
});
</script></html>
`;
}

const read = async f => JSON.parse(await readFile(f, 'utf8'));
const shuffle = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export async function pack(beforeDir, afterDir, out, {reference, port = 8776} = {}) {
  if (await access(join(out, 'key.json')).then(() => true, () => false)) throw new Error(`${out} 里已经有一包评审，换一个目录`);
  const {tasks} = await taskSet(), scores = {before: await read(join(beforeDir, 'score.json')), after: await read(join(afterDir, 'score.json'))};
  // 修正轮数和外观无关，这里不要求填完。
  const blocked = incomparable(...['before', 'after'].map(v => ({...scores[v], tasks: scores[v].tasks.map(t => ({...t, rounds: t.rounds ?? 0}))})));
  if (blocked.length) throw new Error(`两轮成绩不能比较：${blocked.join('；')}`);
  const clean = (v, id) => scores[v].tasks.find(t => t.id === id)?.problems.length === 0;
  const ready = tasks.filter(t => clean('before', t.id) && clean('after', t.id));
  if (!ready.length) throw new Error('没有两版都通过自动检查的题，先改到能用再评外观');
  const pairs = shuffle(ready).map((t, i) => { const [a, b] = shuffle(['before', 'after']); return {no: String(i + 1), id: t.id, 甲: a, 乙: b}; });
  const key = {pairs, limits: LIMITS, excluded: tasks.filter(t => !ready.includes(t)).map(t => t.id), spec: {before: scores.before.conditions.spec, after: scores.after.conditions.spec}};
  key.pack = sha(JSON.stringify(key) + randomInt(2 ** 40));
  const images = join(out, '评审', '图');
  await mkdir(images, {recursive: true});
  await Promise.all([['before', beforeDir, port], ['after', afterDir, port + 1]].map(([version, dir, p]) => session(dir, p, async (browser, base) => {
    for (const pair of pairs) for (const [v, [name, set]] of VIEWS.entries()) {
      const context = await browser.newContext(contextOf(device(name))), page = await context.newPage();
      await freeze(page, datasets(tasks.find(t => t.id === pair.id)));
      await page.goto(`${base}/${pair.id}/index.html?data=${set}`, {waitUntil: 'networkidle'});
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      await page.screenshot({path: join(images, `${pair.no}-${SIDES.findIndex(s => pair[s] === version) + 1}-${v + 1}.png`), animations: 'disabled', caret: 'hide'});
      await context.close();
    }
  })));
  const image = reference && `图/参考${extname(reference)}`;
  if (image) await copyFile(reference, join(out, '评审', image));
  await writeFile(join(out, '评审', 'index.html'), sheet(key, tasks, image));
  await writeFile(join(out, 'key.json'), `${JSON.stringify(key, null, 2)}\n`);
  return key;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values, positionals: [command, ...args]} = parseArgs({allowPositionals: true, options: {reference: {type: 'string'}}});
  try {
    if (command === 'pack' && args.length === 3) {
      const key = await pack(...args.map(a => resolve(a)), {reference: values.reference});
      console.log(`已打包 ${key.pairs.length} 题${key.excluded.length ? `，没有放进来的：${key.excluded.join('、')}（没有两版都通过自动检查）` : ''}\n把「评审」目录发给产品、设计、业务各至少一人。key.json 收齐评分前不要打开。`);
    } else if (command === 'report' && args.length > 1) {
      const result = summarize(await read(join(args[0], 'key.json')), await Promise.all(args.slice(1).map(read)));
      await writeFile(join(args[0], 'blind-report.json'), `${JSON.stringify(result, null, 2)}\n`);
      if (result.valid) for (const d of DIMENSIONS) console.log(`${d.label}  旧版 ${result.before.dimensions[d.id]}  新版 ${result.after.dimensions[d.id]}`);
      console.log(result.valid ? `总分  旧版 ${result.before.total}  新版 ${result.after.total}` : '评分不能用');
      for (const line of [...result.reasons, ...(result.confirm ?? [])]) console.log(`- ${line}`);
      console.log(result.accepted ? '外观达标' : '不能宣布外观提升');
      process.exitCode = result.accepted ? 0 : 1;
    } else { console.error('用法：blind.mjs pack <旧版成绩目录> <新版成绩目录> <输出目录> [--reference 图片] | report <输出目录> <评分.json>…'); process.exitCode = 2; }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
