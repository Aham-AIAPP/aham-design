// Purchase requisition (references/patterns/line-entry.md): a head and its lines, checked and saved together.
import { initShell, initPalette, toast, icon, escapeHtml as esc } from '../aham.js';
import { initAccount } from './account.mjs';
import { money } from './format.mjs';
import { load, DEPTS, amount, overStandard, total, validate } from './requisition-model.mjs';
import { shareState, failOnce, wait } from './scene-state.mjs';

const root = document.querySelector('.aham-workbench'), $ = s => root.querySelector(s), form = $('#form');
const shouldFail = failOnce();
let state = { ...load(new URLSearchParams(location.search).get('data')), problems: [], error: '', submitted: false }, busy = false, dirty = false;
state.seq = Math.max(0, ...state.lines.map(l => l.id));   // line ids only go up, so an undone deletion never meets a new line with its id
const lineOf = id => state.lines.find(l => l.id === Number(id));
const changed = shareState(root, { get: () => state, set: next => { state = next; render(); } });

const problem = (field, line) => state.problems.find(p => p.field === field && p.line === line);
const cell = (l, field, label, extra = '') => { const p = problem(field, l.id); return `<input value="${esc(l[field])}" data-line="${l.id}" data-field="${field}" aria-label="${label}，${esc(l.name) || '新行'}"${p ? ` aria-invalid="true" aria-describedby="e-${l.id}"` : ''} ${extra}>`; };
function lineHTML(l, i) {
  const a = amount(l), over = overStandard(l), mine = state.problems.filter(p => p.line === l.id), more = over || mine.length;
  return `<tr data-row="${l.id}"${more ? ' data-over' : ''}><td class="wb-tnum">${i + 1}</td><td class="rq-item">${l.code ? `<span>${esc(l.name)}</span><span class="wb-table-code">${esc(l.code)}</span>` : cell(l, 'name', '物料', 'class="is-left" maxlength="80"')}</td>`
    + `<td>${cell(l, 'qty', '数量', 'inputmode="numeric"')}</td><td>${esc(l.unit)}</td><td>${cell(l, 'price', '单价（元）', 'inputmode="decimal"')}</td><td class="number" data-amount="${l.id}">${a === null ? '–' : money(a)}</td><td><button type="button" class="wb-icon-btn" data-remove="${l.id}" aria-label="删除第 ${i + 1} 行">${icon('trash')}</button></td></tr>`
    + (more ? `<tr class="rq-more" data-more="${l.id}"><td></td><td colspan="6"><div class="rq-reason">${over ? `<span class="wb-risk warning">${icon('warning')}高于标准价 ${money(l.std)} 元</span>${cell(l, 'reason', '超标准价原因', 'class="is-left" placeholder="原因，例如：急用，只有现货" maxlength="200"')}` : ''}</div>${mine.length ? `<p class="wb-value-error" id="e-${l.id}">${mine.map(p => esc(p.message)).join('；')}</p>` : ''}</td></tr>` : '');
}
function render() {
  const el = document.activeElement, keep = el?.dataset?.line ? [`[data-line="${el.dataset.line}"][data-field="${el.dataset.field}"]`, el.selectionStart] : null;
  form.dept.innerHTML = `<option value="">选择部门</option>${DEPTS.map(d => `<option>${d}</option>`).join('')}`;
  for (const k of ['dept', 'need', 'use']) form.elements[k].value = state.head[k];
  for (const k of ['dept', 'need']) { const p = problem(k); form.elements[k].toggleAttribute('aria-invalid', false); if (p) form.elements[k].setAttribute('aria-invalid', 'true'); $(`[data-error=${k}]`).textContent = p?.message ?? ''; }
  $('#lines').innerHTML = `<colgroup><col class="c-no"><col><col class="c-qty"><col class="c-unit"><col class="c-price"><col class="c-money"><col class="c-del"></colgroup><thead><tr><th scope="col">行</th><th scope="col">物料</th><th scope="col" class="number">数量</th><th scope="col">单位</th><th scope="col" class="number">单价（元）</th><th scope="col" class="number">金额（元）</th><th scope="col"><span class="wb-sr-only">操作</span></th></tr></thead><tbody>${state.lines.map(lineHTML).join('') || '<tr><td colspan="7">还没有明细，添加第一行。</td></tr>'}</tbody>`;
  problemBox();
  sums();
  const b = $('#submit');
  b.disabled = busy || state.submitted; b.toggleAttribute('aria-busy', busy);
  b.textContent = busy ? '提交中…' : state.submitted ? '已提交' : '提交审批';
  form.inert = busy;
  $('#save-state').textContent = state.submitted ? '已提交，等采购主管审批' : '';
  if (keep) { const next = root.querySelector(keep[0]); next?.focus({ preventScroll: true }); try { next?.setSelectionRange(keep[1], keep[1]); } catch { /* not a text field */ } }
}
function problemBox() {
  $('#problems').innerHTML = state.problems.length || state.error ? `<div class="wb-strip rq-problems" data-tone="danger" role="alert">${icon('error')}<div class="wb-grow">${state.error ? esc(state.error) : `有 ${state.problems.length} 处要改，填写的内容都还在`}${state.problems.length ? `<ul>${state.problems.slice(0, 8).map((p, i) => `<li><button type="button" data-goto="${i}">${esc(p.message)}</button></li>`).join('')}${state.problems.length > 8 ? `<li>还有 ${state.problems.length - 8} 处，改掉前面的会接着列出</li>` : ''}</ul>` : ''}</div></div>` : '';
}
// Clears a corrected field where it stands. Rebuilding the table here would replace the field the person has just clicked.
function clearProblem(el, field, line) {
  if (!problem(field, line)) return;
  state.problems = state.problems.filter(p => p !== problem(field, line));
  el.removeAttribute('aria-invalid');
  const note = line ? $(`#e-${line}`) : $(`[data-error=${field}]`);
  if (note) note.textContent = state.problems.filter(p => p.line === line && (line || p.field === field)).map(p => p.message).join('；');
  problemBox();
}
function sums() {
  const t = total(state.lines), over = state.lines.filter(overStandard);
  $('#total').textContent = money(t.sum);
  $('#lines-meta').textContent = `${state.lines.length} 行${t.unknown ? `，${t.unknown} 行没有算进合计` : ''}`;
  const b = $('#next-over');
  b.hidden = !over.length; b.textContent = `${over.length} 行高于标准价`;
}
function go(p) {
  const target = p.line ? root.querySelector(`[data-line="${p.line}"][data-field="${p.field}"]`) : p.field === 'add' ? $('#add') : form.elements[p.field];
  target?.scrollIntoView({ block: 'center' });
  target?.focus({ preventScroll: true });
}

// Any change after submitting makes it a draft again.
function edited() {
  dirty = true;
  if (state.submitted) { state.submitted = false; $('#submit').disabled = false; $('#submit').textContent = '提交审批'; $('#save-state').textContent = ''; }
}
form.addEventListener('input', e => {
  const { line, field } = e.target.dataset, name = e.target.name;
  edited();
  if (line) {
    const l = lineOf(line), before = overStandard(l);
    l[field] = e.target.value;
    clearProblem(e.target, field, l.id);
    // The row below appears or goes only when the price crosses the standard; typing otherwise keeps the field in place.
    if (before !== overStandard(l)) render();
    else { const a = amount(l); $(`[data-amount="${line}"]`).textContent = a === null ? '–' : money(a); sums(); }
  } else if (name) { state.head[name] = e.target.value; clearProblem(e.target, name); }
  changed();
});
root.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || busy) return;
  if (b.id === 'add') {
    const id = ++state.seq;
    state.lines.push({ id, name: '', code: '', qty: '1', unit: '件', price: '', std: null, reason: '' });
    state.problems = state.problems.filter(p => p.field !== 'add'); edited();
    render(); changed(); go({ line: id, field: 'name' });
  } else if (b.dataset.remove) {
    const i = state.lines.findIndex(l => l.id === Number(b.dataset.remove)), [gone] = state.lines.splice(i, 1);
    state.problems = state.problems.filter(p => p.line !== gone.id); edited();
    render(); changed(); (root.querySelectorAll('[data-remove]')[Math.min(i, state.lines.length - 1)] ?? $('#add')).focus();
    toast(`已删除 ${gone.name || '空行'}`, { action: { label: '撤销', run: () => { if (busy) { toast('正在提交，这一行没有恢复'); return; } edited(); state.lines.splice(Math.min(i, state.lines.length), 0, gone); render(); changed(); } } });
  } else if (b.dataset.goto) go(state.problems[Number(b.dataset.goto)]);
  else if (b.id === 'next-over') {
    const over = state.lines.filter(overStandard), here = over.findIndex(l => l.id === Number(b.dataset.at));
    const next = over[(here + 1) % over.length];
    b.dataset.at = next.id; go({ line: next.id, field: 'reason' });
  }
});
form.addEventListener('submit', async e => {
  e.preventDefault();
  if (busy || state.submitted) return;
  state.problems = validate(state); state.error = '';
  if (state.problems.length) { render(); changed(); go(state.problems[0]); return; }
  busy = true; render();
  await wait();
  busy = false;
  if (shouldFail()) state.error = '没有提交成功：连接中断。填写的内容都还在，可以再提交一次。';
  else { state.submitted = true; dirty = false; toast('采购申请已提交'); }
  render(); changed();
  (state.submitted ? $('#save-state') : $('#submit')).focus({ preventScroll: true });
});
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

initShell(root);
render();
const account = initAccount(root, { onShortcuts: () => palette.showShortcuts() });
const palette = initPalette({ root, shell: true, accountItems: () => account.commands(), groups: () => [{ heading: '采购申请', items: [
  { id: 'add', label: '添加行', icon: 'plus', run: () => $('#add').click() },
  { id: 'submit', label: '提交审批', icon: 'send', run: () => form.requestSubmit() },
] }] });
