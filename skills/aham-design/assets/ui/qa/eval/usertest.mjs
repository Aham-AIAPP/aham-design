// 任务测试汇总：真人用旧版和新版各做一遍同样难度的任务（记录格式见同目录 README.md）。
//   node qa/eval/usertest.mjs <记录.json>        没有达标或记录不全时退出码为 1
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {median} from './blind.mjs';

const count = v => Number.isInteger(v) && v >= 0;
// 一个场景的结论。独立完成：做完了，而且没有人提示。
export function judgeScene({scene, participants = []}) {
  const invalid = [], reasons = [], n = participants.length, versions = ['before', 'after'];
  if (n < 5) invalid.push(`只有 ${n} 人，至少 5 人`);
  if (new Set(participants.map(p => p.id)).size < n) invalid.push('有人被记了两次');
  for (const first of versions) if (!participants.some(p => p.first === first)) invalid.push(`没有人先做${first === 'before' ? '旧版' : '新版'}，顺序要交叉`);
  for (const p of participants) {
    if (!p.role) invalid.push(`${p.id} 没有写岗位`);
    if (typeof p.after?.nextStep !== 'boolean') invalid.push(`${p.id} 没有记录能不能指出下一步`);
    for (const v of versions) { const r = p[v]; if (typeof r?.done !== 'boolean' || !count(r.hints) || !count(r.misclicks) || !count(r.critical) || !(r.seconds > 0)) invalid.push(`${p.id} 的${v === 'before' ? '旧版' : '新版'}记录不全`); }
  }
  if (invalid.length) return {scene, valid: false, accepted: false, reasons: invalid};
  const alone = r => r.done && r.hints === 0, sum = v => ({alone: participants.filter(p => alone(p[v])).length, misclicks: participants.reduce((k, p) => k + p[v].misclicks, 0), critical: participants.reduce((k, p) => k + p[v].critical, 0)});
  const before = sum('before'), after = sum('after'), both = participants.filter(p => alone(p.before) && alone(p.after)), need = Math.ceil(n * 0.8);
  // 只比较两版都独立做完的人：旧版没做完的只记失败，不算节省了时间。
  const seconds = both.length ? {people: both.length, before: median(both.map(p => p.before.seconds)), after: median(both.map(p => p.after.seconds))} : null;
  const next = participants.filter(p => p.after.nextStep).length;
  if (after.alone < need) reasons.push(`新版独立完成 ${after.alone} / ${n} 人，至少 ${need} 人`);
  if (after.critical) reasons.push(`新版有 ${after.critical} 次关键误操作`);
  if (next < need) reasons.push(`能指出下一步的 ${next} / ${n} 人，至少 ${need} 人`);
  if (seconds && seconds.after > seconds.before) reasons.push(`耗时中位数从 ${seconds.before} 秒到 ${seconds.after} 秒，变慢了`);
  return {scene, valid: true, accepted: !reasons.length, participants: n, before, after, seconds, nextStep: next, reasons};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.error('用法：usertest.mjs <记录.json>'); process.exit(2); }
  const results = JSON.parse(await readFile(process.argv[2], 'utf8')).scenes.map(judgeScene);
  console.log(JSON.stringify(results, null, 2));
  console.log('人数少，只用来发现问题，不能说明统计上有差别。');
  process.exitCode = results.length && results.every(r => r.accepted) ? 0 : 1;
}
