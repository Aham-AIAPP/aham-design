// Arrivals list: the same purchase arrivals as the three-variant sample, with an owner and a next step. Pure functions, no DOM.
import { arrivals, riskOf, gapOf, byUrgency, short } from './variants-model.mjs';

const OWNERS = ['林悦', '周航', '许宁', '陈默'];
export const load = set => arrivals(set).map(r => ({ ...r, owner: OWNERS[r.id % OWNERS.length] }));

// A viewer never receives amounts: the field is removed from the data, not hidden on the page.
export const visibleTo = (role, rows) => (role === 'viewer' ? rows.map(({ cents, ...r }) => r) : rows);

export const VIEWS = [['open', '待处理'], ['late', '延误'], ['silent', '未回复交期'], ['done', '已催交'], ['all', '全部']];
export const inView = (view, r, done) => ({
  open: riskOf(r) !== 'ok' && !done.has(r.id), late: riskOf(r) === 'late' && !done.has(r.id), silent: riskOf(r) === 'silent' && !done.has(r.id), done: done.has(r.id), all: true,
})[view];
const text = r => `${r.name} ${r.code} ${r.supplier} ${r.wo} ${r.owner}`.toLowerCase();
export function query(rows, { view, term = '', sort = 'need' }, done) {
  const t = term.trim().toLowerCase();
  const order = sort === 'gap' ? (a, b) => (gapOf(b) ?? -Infinity) - (gapOf(a) ?? -Infinity) || byUrgency(a, b) : byUrgency;
  return rows.filter(r => inView(view, r, done) && (!t || text(r).includes(t))).sort(order);
}

export const lateText = r => (riskOf(r) === 'silent' ? '未回复交期' : gapOf(r) > 0 ? `晚 ${gapOf(r)} 天` : gapOf(r) < 0 ? `早 ${-gapOf(r)} 天` : '按期');
export const nextStep = (r, done) => (done ? '等供应商确认' : { late: `要求 ${short(r.need)} 前到货`, silent: '要求回复交期', ok: '等到货' }[riskOf(r)]);

// Sends the reminders one by one. send(row) rejects for a row that failed; the others are kept.
export async function sendAll(rows, send) {
  const results = await Promise.allSettled(rows.map(send));
  return {
    ok: rows.filter((_, i) => results[i].status === 'fulfilled').map(r => r.id),
    failed: rows.flatMap((r, i) => (results[i].status === 'rejected' ? [{ id: r.id, name: r.name, reason: results[i].reason.message }] : [])),
  };
}
