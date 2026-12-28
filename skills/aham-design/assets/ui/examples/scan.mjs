// Handheld scanning (references/patterns/scan.md). The count on screen is what was scanned here; the link status says how much of it the
// server has confirmed. Offline scans wait in the queue and are sent again with the same event id.
import { openConfirm, escapeHtml as esc } from '../aham.js';
import { load, createScanner, createServer } from './scan-model.mjs';
import { shareState, wait } from './scene-state.mjs';

const root = document.querySelector('.aham-workbench'), $ = s => root.querySelector(s), url = new URLSearchParams(location.search);
if (url.get('theme')) root.dataset.theme = url.get('theme') === 'dark' ? 'dark' : 'light';
const lines = load(url.get('data')), server = createServer();
let loseAck = ['ack', 'once'].includes(url.get('fail')), last = null, failed = false, finished = false, closing = false, n = 0;
const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${n++}`;
const scanner = createScanner({ lines, onChange: () => render(), send: async e => {
  if (!navigator.onLine) throw new Error('offline');
  await wait(60);
  server.apply(e);
  if (loseAck) { loseAck = false; throw new Error('no confirmation'); }
} });
root.serverCounts = server.counts;   // for the tests: what the receiving side holds
const changed = shareState(root, { get: () => ({ events: scanner.events(), last, finished }), set: s => { last = s.last; finished = s.finished; scanner.restore(s.events); render(); } });

async function upload() {
  const ok = await scanner.flush();
  failed = !ok && navigator.onLine;
  render(); changed();
}
function say(tone, title, detail) { last = { tone, title, detail }; render(); }
function take({ id = newId(), code }) {
  const value = String(code).trim().toUpperCase();
  if (!value || finished) return;
  const r = scanner.scan({ id, code: value });
  if (r.status === 'repeat') return;
  if (r.status === 'unknown') { say('danger', '不在这张收料单里', value); changed(); }
  else if (r.status === 'full') say('danger', `${r.line.name}已经收满`, `${value}，应收 ${r.line.need}`), changed();
  else { say('', r.line.name, `${r.count} / ${r.line.need}`); upload(); }
  root.querySelector(`[data-code="${CSS.escape(value)}"]`)?.scrollIntoView({ block: 'nearest' });
}
function render() {
  const waiting = scanner.pending().length, off = !navigator.onLine;
  const tone = finished ? 'success' : off || failed ? 'warning' : waiting ? 'info' : 'success';
  $('#link').dataset.tone = tone;
  $('#link span').textContent = finished ? '已完成' : off ? `离线，${waiting} 条待上传` : failed ? `${waiting} 条没有上传` : waiting ? '上传中' : '已上传';
  $('#last').dataset.tone = last?.tone ?? '';
  $('#last').innerHTML = last ? `<strong>${esc(last.title)}</strong>${last.tone ? `<span>${esc(last.detail)}</span>` : `<b>${esc(last.detail)}</b>`}` : `<strong>${lines.length ? '扫第一件' : '没有要收的物料'}</strong>`;
  $('#list').innerHTML = lines.map(l => { const c = scanner.count(l.code), q = scanner.count(l.code, 'queued'); return `<li data-code="${l.code}"${last?.title === l.name ? ' data-current' : ''}><span>${esc(l.name)}</span><small>${l.code}${q ? ' · 待上传' : ''}</small><strong>${c} / ${l.need}</strong></li>`; }).join('');
  $('#undo').disabled = finished || !scanner.events().some(e => e.by === 1 && !e.undone);
  $('#retry').hidden = !failed || finished;
  $('#finish').disabled = finished || !lines.length;
  $('#code').disabled = finished || !lines.length;
}
const refocus = () => { if (!root.querySelector('dialog[open]') && !finished) $('#code').focus({ preventScroll: true }); };

$('#form').addEventListener('submit', e => { e.preventDefault(); take({ code: $('#code').value }); $('#code').value = ''; refocus(); });
root.addEventListener('aham:scan', e => take(e.detail));
$('#undo').addEventListener('click', () => { const e = scanner.undo(newId()); if (e) { const l = lines.find(x => x.code === e.code); say('', l.name, `${scanner.count(l.code)} / ${l.need}`); upload(); } refocus(); });
$('#retry').addEventListener('click', () => { upload(); refocus(); });
$('#finish').addEventListener('click', async e => {
  const button = e.currentTarget;
  if (closing || finished || root.querySelector('dialog[open]')) return;
  // Scans can still come in while this waits or the dialog is open, so the queue is checked again right before closing.
  const settled = async () => {
    closing = true;
    const ok = await scanner.flush() && !scanner.pending().length;
    closing = false; failed = !ok && navigator.onLine;
    if (!ok) { say('danger', '还有没上传的记录', '联网后再完成收料'); changed(); }
    return ok;
  };
  if (!(await settled())) return;
  const finish = async () => { if (!(await settled())) return; finished = true; last = { tone: '', title: '收料完成', detail: `${lines.reduce((s, l) => s + scanner.count(l.code), 0)} 件` }; render(); changed(); };
  const short = lines.filter(l => scanner.count(l.code) < l.need);
  if (!short.length) finish();
  else openConfirm({ root, returnFocus: button, title: '按实收数量完成收料？', text: `${short.length} 种物料没有收满，差额留在采购订单里。`, confirm: '完成收料', onConfirm: finish });
});
addEventListener('online', upload);
addEventListener('offline', render);
addEventListener('beforeunload', e => { if (scanner.pending().length) e.preventDefault(); });
render(); refocus();
