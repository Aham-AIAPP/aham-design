// Continuous scanning on a handheld. Every scan is an event with its own id: replaying an event never counts twice, the
// same code scanned again is a new event and counts one more. Pure logic, no DOM.
const LINES = [['SN-6204', '深沟球轴承', 6], ['SN-8815', '机械密封', 4], ['SN-3307', '橡胶垫圈', 12], ['SN-7502', '压力传感器', 2]];
export const load = set => (set === 'empty' ? [] : LINES.map(([code, name, need], i) => ({ code, name: set === 'stress' && i === 0 ? '双相不锈钢高温高压耐腐蚀多级离心泵用深沟球轴承（含检测报告）' : name, need: set === 'stress' && i === 2 ? 999999 : need })));

// The receiving side: applies each event id once and reports the counts it holds.
export function createServer() {
  const seen = new Set(), counts = {};
  return {
    apply(e) { if (!seen.has(e.id)) { seen.add(e.id); counts[e.code] = (counts[e.code] ?? 0) + e.by; } return { ...counts }; },
    counts: () => ({ ...counts }),
  };
}

// send(event) resolves when the server has confirmed it. A failed or unconfirmed event stays queued with the same id.
export function createScanner({ lines, send, onChange = () => {} }) {
  const events = [], known = new Set();
  let flushing = null;
  const count = (code, state) => events.filter(e => e.code === code && (!state || e.state === state)).reduce((n, e) => n + e.by, 0);
  const pending = () => events.filter(e => e.state === 'queued');
  function scan({ id, code }) {
    if (known.has(id)) return { status: 'repeat', code };
    const line = lines.find(l => l.code === code);
    if (!line) return { status: 'unknown', code };
    if (count(code) >= line.need) return { status: 'full', code, line };
    known.add(id);
    events.push({ id, code, by: 1, state: 'queued' });
    onChange();
    return { status: 'counted', code, line, count: count(code) };
  }
  // Takes back the last scan with an event of its own, so a scan already confirmed is corrected on the server too.
  function undo(id) {
    const last = events.findLast(e => e.by === 1 && !e.undone);
    if (!last || known.has(id)) return null;
    // Never sent: nothing to correct on the server, so the scan is simply dropped.
    if (last.state === 'queued' && !last.tried) { events.splice(events.indexOf(last), 1); onChange(); return last; }
    last.undone = true;
    known.add(id);
    events.push({ id, code: last.code, by: -1, state: 'queued' });
    onChange();
    return last;
  }
  // Goes on until nothing is queued, including scans made while it runs. True only when everything is confirmed.
  function flush() {
    flushing ??= (async () => {
      try { for (let e; (e = pending()[0]);) { e.tried = true; await send({ id: e.id, code: e.code, by: e.by }); e.state = 'sent'; onChange(); } return true; }
      catch { return false; }
      finally { flushing = null; }
    })();
    return flushing;
  }
  return { scan, undo, flush, count, pending, done: () => lines.length > 0 && lines.every(l => count(l.code) === l.need), events: () => structuredClone(events),
    restore(list) { events.splice(0, events.length, ...structuredClone(list)); known.clear(); events.forEach(e => known.add(e.id)); onChange(); } };
}
