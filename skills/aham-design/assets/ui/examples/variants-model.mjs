// Data for the three-variant sample: purchase arrivals that may miss the date production needs them. Pure functions, no DOM.
// Suppliers, items, orders and amounts are all fictional. `stress` follows rules/9-验收.md 9.8.
export const TODAY = '2026-10-14';
const DAY = 86400000;
const time = d => Date.parse(`${d}T00:00:00Z`);
export const daysBetween = (a, b) => Math.round((time(b) - time(a)) / DAY);
export const addDays = (d, n) => new Date(time(d) + n * DAY).toISOString().slice(0, 10);

export const short = d => (d.startsWith(TODAY.slice(0, 5)) ? d.slice(5) : d);   // another year is written in full

// name, supplier, qty, unit, cents, needed on, promised on (null: the supplier has not replied), work order, product
const NORMAL = [
  ['泵体铸件', '示例精密铸件', 120, '件', 86_400_00, '10-20', '10-26', 'WO-1042', '离心泵 A 型'],
  ['变频控制板', '示例电子', 60, '块', 51_000_00, '10-19', null, 'WO-1042', '离心泵 A 型'],
  ['机械密封', '示例密封件', 240, '套', 40_800_00, '10-20', '10-22', 'WO-1045', '离心泵 B 型'],
  ['不锈钢法兰', '示例管件', 300, '件', 27_600_00, '10-22', '10-27', 'WO-1047', '管道组件'],
  ['深沟球轴承', '示例轴承', 480, '套', 19_200_00, '10-21', '10-19', 'WO-1045', '离心泵 B 型'],
  ['电机 7.5 kW', '示例电机', 40, '台', 124_000_00, '10-26', '10-30', 'WO-1051', '离心泵 C 型'],
  ['压力传感器', '示例仪表', 80, '只', 33_600_00, '10-23', null, 'WO-1051', '离心泵 C 型'],
  ['铜端子', '示例电子', 2000, '只', 3_200_00, '10-23', '10-20', 'WO-1048', '控制柜'],
  ['控制柜壳体', '示例钣金', 25, '台', 45_000_00, '10-27', '10-28', 'WO-1048', '控制柜'],
  ['橡胶垫圈', '示例密封件', 1500, '件', 2_250_00, '10-26', '10-22', 'WO-1047', '管道组件'],
  ['叶轮毛坯', '示例精密铸件', 120, '件', 38_400_00, '10-28', '10-27', 'WO-1053', '离心泵 A 型'],
  ['联轴器', '示例传动件', 60, '套', 21_000_00, '10-29', '10-29', 'WO-1053', '离心泵 A 型'],
];
const LONG = ['双相不锈钢高温高压耐腐蚀多级离心泵用整体锻造加工叶轮毛坯件含热处理与探伤报告', '示例工业园区精密机械制造股份有限公司第二分公司', 'WO-2026-1042-A7F3K9Q2M4X8B1C6D5E0H3J7L2N9P4R8S1T6'];
const make = ([name, supplier, qty, unit, cents, need, promise, wo, product], i) => ({
  id: i + 1, code: `PO-${String(412 + i).padStart(4, '0')}`, name, supplier, qty, unit, cents,
  need: need.length === 5 ? `2026-${need}` : need, promise: promise && (promise.length === 5 ? `2026-${promise}` : promise), wo, product,
});

export const DATASETS = [{ id: 'normal', label: '正常' }, { id: 'stress', label: '极端' }, { id: 'empty', label: '空' }];
export function arrivals(set) {
  if (set === 'empty') return [];
  if (set !== 'stress') return NORMAL.map(make);
  // 500 rows: long names, long codes, zero and very large amounts, a missing value, and dates far outside the usual range.
  return Array.from({ length: 500 }, (_, i) => {
    const row = make(NORMAL[i % NORMAL.length], i);
    const shift = Math.floor(i / NORMAL.length) % 9;
    Object.assign(row, { need: addDays(row.need, shift), promise: row.promise && addDays(row.promise, shift) });
    if (i % 6 === 0) Object.assign(row, { name: LONG[0], supplier: LONG[1], wo: LONG[2], product: '' });
    if (i % 7 === 0) row.cents = 999_999_999_00;
    if (i % 11 === 0) Object.assign(row, { cents: 0, qty: 0 });
    if (i % 13 === 0) row.promise = addDays(row.need, 180);
    return row;
  });
}

// late: promised after the needed date. silent: no promised date. ok: on time or early.
export const gapOf = r => (r.promise ? daysBetween(r.need, r.promise) : null);
export const riskOf = r => (r.promise ? (gapOf(r) > 0 ? 'late' : 'ok') : 'silent');
// Most urgent first: the date production needs the item, then the longer delay.
export const byUrgency = (a, b) => a.need.localeCompare(b.need) || (gapOf(b) ?? 1) - (gapOf(a) ?? 1) || a.id - b.id;

export const ACTIONS = [
  { id: 'push', label: '催交', done: '已催交', text: r => `要求供应商在 ${short(r.need)} 前到货，工单日期不变` },
  { id: 'move', label: '推迟工单', done: '已推迟工单', text: r => (r.promise ? `工单开工日从 ${short(r.need)} 改到 ${short(r.promise)}` : '供应商还没有回复交期，不能确定新的开工日'), blocked: r => !r.promise },
  { id: 'swap', label: '找替代供应商', done: '找替代中', text: () => '转给采购员询价，原订单保留' },
];
