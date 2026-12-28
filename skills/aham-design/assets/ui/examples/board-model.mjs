// Production board. A value nobody reported is null and stays unknown: it is never shown or added as zero. Pure functions, no DOM.
export const STALE_AFTER = 120;   // seconds without an update before the board says the data is old
const LINES = [['一线', '离心泵 A 型', 120, 86], ['二线', '离心泵 B 型', 96, 71], ['三线', '管道组件', 240, 201], ['四线', '控制柜', 40, 18], ['五线', '离心泵 C 型', 64, 0]];

// The feed at second t. stall: nothing arrives between 30 s and 300 s. gap: line 3 reports no count until 300 s.
export function feed(t, mode = 'live', set = 'normal') {
  const at = mode === 'stall' && t > 30 && t < 300 ? 30 : Math.floor(t / 10) * 10;
  if (set === 'empty') return { at, lines: [] };
  return { at, lines: LINES.map(([name, product, plan, made], i) => ({
    name, plan: set === 'stress' ? plan * 10000 : plan, product: set === 'stress' ? `${product}（含热处理与探伤报告的出口加急批次）` : product,
    made: mode === 'gap' && i === 2 && at < 300 ? null : Math.min(set === 'stress' ? plan * 10000 : plan, (set === 'stress' ? made * 10000 : made) + (made ? Math.floor(at / 60) : 0)),
    stop: i === 3 ? '缺料：控制柜壳体' : '',
  })) };
}
export function view(snapshot, now) {
  const age = now - snapshot.at, lines = snapshot.lines.map(l => ({ ...l, rate: l.made === null ? null : l.made / l.plan }));
  const known = lines.filter(l => l.made !== null);
  return { age, stale: age >= STALE_AFTER, lines, missing: lines.length - known.length, made: known.length ? known.reduce((n, l) => n + l.made, 0) : null, plan: known.reduce((n, l) => n + l.plan, 0) };
}
export const ageText = s => (s < 60 ? `${s} 秒前` : `${Math.floor(s / 60)} 分钟前`);
