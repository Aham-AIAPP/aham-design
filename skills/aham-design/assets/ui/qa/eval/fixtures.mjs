// 评测数据：normal 是 tasks.json 里的 data，stress 和 empty 按固定规则算出来，不用随机数，每次结果相同。
// 三套数据既写进交给模型的 data.json，也是评分时的预期结果。
import {createHash} from 'node:crypto';

export const TODAY = '2026-10-14';
const LONG_NAME = '示例工业园区某某精密机械制造股份有限公司第二分公司';
const LONG_CODE = 'A7F3K9Q2M4X8B1C6D5E0H3J7L2N9P4R8S1T6V5W0';

export function datasets(task) {
  const {data, stress = {}, empty = {}} = task;
  if (!data.rows) return {normal: data, stress: {...data, ...stress.set}, empty: {...data, ...empty}};
  const rows = Array.from({length: stress.rows}, (_, i) => {
    const n = String(i + 1).padStart(4, '0'), row = {...data.rows[i % data.rows.length]};
    row.id = `${row.id}-${n}`;
    if (i % 6 === 0) {
      for (const key of stress.long ?? []) row[key] = `${LONG_NAME}${n}`;
      for (const key of stress.code ?? []) row[key] = `${LONG_CODE}${n}`;
    }
    if (i % 7 === 0) for (const key of stress.money ?? []) row[key] = 999_999_999;
    if (i % 11 === 0) for (const key of stress.money ?? []) row[key] = 0;
    if (i % 13 === 0) for (const key of stress.nullable ?? []) row[key] = null;
    return row;
  });
  return {normal: data, stress: {...data, ...stress.set, rows}, empty: {...data, ...empty, rows: []}};
}

export const sha = text => createHash('sha256').update(text).digest('hex').slice(0, 16);
// 题目摘要：题目、数据、标记或检查项改了，摘要就不同。
export const digest = task => sha(JSON.stringify([task, datasets(task)]));
