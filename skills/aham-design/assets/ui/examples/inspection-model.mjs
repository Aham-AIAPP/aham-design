// Equipment inspection on a tablet. Pure functions, no DOM. Equipment, limits and people are fictional; the limits belong
// to the sample, not to the pattern.
const ITEMS = [
  { id: 'temp', name: '轴承温度', unit: '℃', max: 80 },
  { id: 'vib', name: '振动速度', unit: 'mm/s', max: 4.5 },
  { id: 'press', name: '出口压力', unit: 'MPa', min: 0.4, max: 0.8 },
  { id: 'oil', name: '油位', choices: ['正常', '偏低'], bad: '偏低' },
  { id: 'leak', name: '泄漏', choices: ['没有', '有'], bad: '有' },
  { id: 'guard', name: '防护罩', choices: ['完好', '松动'], bad: '松动' },
];
export const items = () => ITEMS;
const GOOD = { temp: '62', vib: '2.1', press: '0.60', oil: '正常', leak: '没有', guard: '完好' };
const TASKS = [
  ['循环水泵 1 号', '一车间', 'bad', { ...GOOD, temp: '86' }], ['冷却塔风机', '公用站', 'bad', { ...GOOD, vib: '5.2', leak: '有' }],
  ['空压机 A', '公用站', 'doing', { temp: '58', vib: '1.8' }], ['空压机 B', '公用站', 'doing', { temp: '61' }], ['液压站', '二车间', 'doing', { temp: '55', vib: '1.2', press: '0.55' }],
  ['循环水泵 2 号', '一车间', 'todo'], ['给水泵', '一车间', 'todo'], ['真空泵', '二车间', 'todo'], ['加热炉引风机', '二车间', 'todo'], ['除尘风机', '三车间', 'todo'],
  ['搅拌机 1 号', '三车间', 'done', GOOD], ['搅拌机 2 号', '三车间', 'done', GOOD],
];
export const load = set => (set === 'empty' ? [] : TASKS.map(([name, place, state, values = {}], i) => ({
  id: `DJ-${String(i + 1).padStart(3, '0')}`, place, submitted: state === 'done', values: { ...values },
  name: set === 'stress' && i % 3 === 0 ? `${name}（示例工业园区精密机械制造厂房东侧二层设备间备用机组）` : name,
})));

// ok | bad | missing | invalid
export function judge(item, value) {
  if (value === undefined || value === '') return 'missing';
  if (item.choices) return value === item.bad ? 'bad' : 'ok';
  if (!/^-?\d+(\.\d+)?$/.test(value)) return 'invalid';
  const n = Number(value);
  return (item.max !== undefined && n > item.max) || (item.min !== undefined && n < item.min) ? 'bad' : 'ok';
}
const round = n => Number(n.toFixed(3));
export function explain(item, value) {
  const j = judge(item, value);
  if (j === 'missing') return '';
  if (j === 'invalid') return '填数字';
  if (j === 'ok') return '正常';
  if (item.choices) return `异常：${value}`;
  const n = Number(value);
  return n > item.max ? `超出上限 ${round(n - item.max)} ${item.unit}` : `低于下限 ${round(item.min - n)} ${item.unit}`;
}
export const range = i => (i.choices ? '' : i.min === undefined ? `不高于 ${i.max} ${i.unit}` : `${i.min}–${i.max} ${i.unit}`);

export function stateOf(task) {
  if (task.submitted) return 'done';
  const j = ITEMS.map(i => judge(i, task.values[i.id]));
  if (j.includes('bad')) return 'bad';
  return j.every(x => x === 'missing') ? 'todo' : 'doing';
}
export const STATES = [['all', '全部'], ['todo', '待执行'], ['doing', '执行中'], ['bad', '异常'], ['done', '已完成']];

// What a role may do about an abnormal result. The measured values are kept whatever is chosen.
export const ACTIONS = [
  { id: 'report', label: '上报班长', roles: ['operator', 'lead'] },
  { id: 'watch', label: '继续观察', roles: ['lead'] },
  { id: 'repair', label: '申请维修', roles: ['lead'] },
];
export const actionsFor = role => ACTIONS.filter(a => a.roles.includes(role));
// First thing that stops a submit: { item, message } or null.
export function blocker(task, action) {
  for (const i of ITEMS) {
    const j = judge(i, task.values[i.id]);
    if (j === 'missing') return { item: i.id, message: `${i.name}还没有填` };
    if (j === 'invalid') return { item: i.id, message: `${i.name}要填数字` };
  }
  return stateOf(task) === 'bad' && !action ? { item: 'action', message: '有异常，先选处理方式' } : null;
}
