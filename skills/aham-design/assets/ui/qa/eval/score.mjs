// 评测评分（说明见同目录 README.md）。
//
//   node qa/eval/score.mjs run <成绩目录>            检查一轮成品，写出 <成绩目录>/score.json
//   node qa/eval/score.mjs compare <旧版> <新版>     比较两轮 score.json，达不到验收线时退出码为 1
//
// 成绩目录：<成绩目录>/<任务 id>/index.html 是第一次交付的成品，<成绩目录>/run.json 记录本轮条件和人工结果。
// 自动检查只判断能不能用；人工项写在 run.json 的 tasks.<id>.review，没有填的任务不算通过。
import {readFile, writeFile, access} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {probe} from '../stress.mjs';

const read = async f => JSON.parse(await readFile(f, 'utf8'));
const exists = f => access(f).then(() => true, () => false);

// 一个任务一次通过：有成品、自动检查没有问题、人工项都已评且都通过。
export function judge(task, auto, manual) {
  const missing = task.review.filter((_, i) => typeof manual?.review?.[i] !== 'boolean').length;
  return {
    id: task.id, problems: auto.problems, unreviewed: missing, rounds: manual?.rounds ?? null,
    passed: auto.delivered && !auto.problems.length && !missing && manual.review.every(Boolean),
  };
}
// 验收线：新版一次通过至少 8 题且不少于旧版；平均修正轮数比旧版少 20% 以上，旧版已经是 0 时保持 0。
export function compareRuns(before, after) {
  const count = s => s.tasks.filter(t => t.passed).length;
  const mean = s => { const v = s.tasks.map(t => t.rounds); return v.some(x => x === null) ? null : v.reduce((a, b) => a + b, 0) / v.length; };
  const a = {passed: count(before), rounds: mean(before)}, b = {passed: count(after), rounds: mean(after)}, reasons = [];
  if (before.version !== after.version) reasons.push('两轮用的题目版本不同，不能比较');
  if (before.model !== after.model) reasons.push('两轮用的模型不同，不能比较');
  if (before.tasks.length !== after.tasks.length) reasons.push('两轮的题数不同，不能比较');
  if (b.passed < 8) reasons.push(`一次通过 ${b.passed} 题，少于 8 题`);
  if (b.passed < a.passed) reasons.push(`一次通过比旧版少 ${a.passed - b.passed} 题`);
  if (a.rounds === null || b.rounds === null) reasons.push('有任务没有记录修正轮数');
  else if (a.rounds === 0 ? b.rounds > 0 : b.rounds > a.rounds * 0.8) reasons.push(`平均修正轮数从 ${a.rounds} 到 ${b.rounds}，没有减少 20%`);
  return {before: a, after: b, accepted: !reasons.length, reasons};
}

async function run(dir) {
  const {version, tasks} = await read(new URL('tasks.json', import.meta.url));
  const meta = await exists(join(dir, 'run.json')) ? await read(join(dir, 'run.json')) : {};
  const {chromium} = await import('@playwright/test').catch(() => createRequire(import.meta.url)('playwright'));
  const port = '8773', server = spawn(process.execPath, [fileURLToPath(new URL('../../scripts/serve.mjs', import.meta.url))], {env: {...process.env, PORT: port, AHAM_ROOT: dir}, stdio: 'pipe'});
  await new Promise((ok, fail) => { server.stdout.once('data', ok); server.once('exit', code => fail(new Error(`server ${code}`))); });
  const browser = await chromium.launch(), results = [];
  try {
    for (const task of tasks) {
      const auto = {delivered: await exists(join(dir, task.id, 'index.html')), problems: []};
      if (!auto.delivered) auto.problems.push('没有成品');
      else for (const width of [1280, 390]) for (const data of ['normal', 'stress', 'empty']) {
        const page = await browser.newPage({viewport: {width, height: 844}, hasTouch: width === 390, reducedMotion: 'reduce'}), at = `数据 ${data}，宽 ${width}`;
        page.on('pageerror', e => auto.problems.push(`${at}：脚本报错 ${e.message}`));
        page.on('request', r => { if (/^https?:/.test(r.url()) && new URL(r.url()).port !== port) auto.problems.push(`${at}：请求了外部地址`); });
        await page.goto(`http://127.0.0.1:${port}/${task.id}/index.html?data=${data}`);
        await page.waitForTimeout(300);
        auto.problems.push(...(await page.evaluate(probe, {touch: width === 390})).map(p => `${at}：${p.check}，${p.where}`));
        if (data === 'normal' && width === 1280) {
          const text = await page.evaluate(() => `${document.body.innerText}\n${[...document.querySelectorAll('input,textarea,select')].map(x => x.value).join('\n')}`);
          for (const word of task.expect) if (!text.includes(word)) auto.problems.push(`${at}：页面上找不到「${word}」`);
        }
        await page.close();
      }
      results.push(judge(task, auto, meta.tasks?.[task.id]));
    }
  } finally { await browser.close(); server.kill(); }
  const score = {version, model: meta.model ?? null, spec: meta.spec ?? null, date: meta.date ?? null, tasks: results};
  await writeFile(join(dir, 'score.json'), `${JSON.stringify(score, null, 2)}\n`);
  for (const r of results) console.log(`${r.passed ? '通过' : '未通过'}  ${r.id}  自动检查 ${r.problems.length} 处问题${r.unreviewed ? `，人工项 ${r.unreviewed} 条未评` : ''}${r.problems[0] ? `，例如 ${r.problems[0]}` : ''}`);
  console.log(`一次通过 ${results.filter(r => r.passed).length} / ${results.length}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, a, b] = process.argv.slice(2);
  if (command === 'run' && a) await run(resolve(a));
  else if (command === 'compare' && a && b) {
    const result = compareRuns(await read(join(resolve(a), 'score.json')), await read(join(resolve(b), 'score.json')));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.accepted ? 0 : 1;
  } else { console.error('用法：score.mjs run <成绩目录> | compare <旧版目录> <新版目录>'); process.exitCode = 2; }
}
