// Purchase requisition with line items. Amounts are integer cents; a unit price above the standard price needs a reason.
// Pure functions, no DOM. Items and prices are fictional.
const LINES = [
  ['劳保手套', 'LB-014 · 丁腈，L 码', 200, '双', 6_80, 7_00],
  ['切削液', 'YL-003 · 20 L 桶装', 12, '桶', 486_00, 450_00],
  ['数控刀片', 'DP-118 · CNMG120408', 60, '片', 38_50, 38_50],
  ['工业吸尘器', 'SB-027 · 3 kW，380 V', 1, '台', 5_980_00, 5_200_00],
  ['防锈油', 'YL-009 · 4 L 桶装', 8, '桶', 126_00, 130_00],
];
const LONG = ['双相不锈钢高温高压耐腐蚀多级离心泵用整体锻造加工叶轮毛坯件含热处理与探伤报告', 'WL-2026-1042-A7F3K9Q2M4X8B1C6D5E0H3J7L2N9P4R8S1T6'];
const line = ([name, code, qty, unit, price, std], id) => ({ id: id + 1, name, code, qty: String(qty), unit, price: (price / 100).toFixed(2), std, reason: '' });
export const DEPTS = ['设备部', '生产一部', '仓储部', '质量部'];
export function load(set) {
  const head = { dept: '生产一部', need: '2026-10-28', use: '四季度机加工车间日常消耗和一台吸尘器' };
  if (set === 'empty') return { head: { dept: '', need: '', use: '' }, lines: [] };
  if (set !== 'stress') return { head, lines: LINES.map(line) };
  return { head: { ...head, use: '四季度机加工车间日常消耗'.repeat(12) }, lines: Array.from({ length: 60 }, (_, i) => ({ ...line(LINES[i % 5], i), ...(i % 6 === 0 && { name: LONG[0], code: LONG[1] }), ...(i % 7 === 0 && { qty: '999', price: '999999.99' }), ...(i % 11 === 0 && { price: '0.00' }) })) };
}

// '1,280.5' → 128050 cents. null: not a number, negative, or more than two decimals.
export function cents(text) {
  const t = String(text).replace(/,/g, '').trim();
  return /^\d{1,9}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
}
export const quantity = text => (/^\d{1,6}$/.test(String(text).trim()) && Number(text) > 0 ? Number(text) : null);
export const amount = l => { const q = quantity(l.qty), p = cents(l.price); return q === null || p === null ? null : q * p; };
export const overStandard = l => l.std !== null && cents(l.price) !== null && cents(l.price) > l.std;
// Lines that cannot be calculated are counted, never added as zero.
export const total = lines => lines.reduce((s, l) => { const a = amount(l); return a === null ? { ...s, unknown: s.unknown + 1 } : { ...s, sum: s.sum + a }; }, { sum: 0, unknown: 0 });

// [{ field, line?, message }] in page order.
export function validate({ head, lines }, today = '2026-10-14') {
  const out = [];
  if (!head.dept) out.push({ field: 'dept', message: '选择申请部门' });
  if (!head.need) out.push({ field: 'need', message: '填写需要日期' });
  else if (head.need < today) out.push({ field: 'need', message: `需要日期不能早于今天 ${today}` });
  if (!lines.length) out.push({ field: 'add', message: '至少添加一行明细' });
  lines.forEach((l, i) => {
    const at = message => `第 ${i + 1} 行${message}`;
    if (!l.name.trim()) out.push({ field: 'name', line: l.id, message: at('没有物料名称') });
    if (quantity(l.qty) === null) out.push({ field: 'qty', line: l.id, message: at('数量应是大于 0 的整数') });
    if (cents(l.price) === null) out.push({ field: 'price', line: l.id, message: at('单价应是最多两位小数的数字') });
    if (overStandard(l) && !l.reason.trim()) out.push({ field: 'reason', line: l.id, message: at('单价高于标准价，写明原因') });
  });
  return out;
}
