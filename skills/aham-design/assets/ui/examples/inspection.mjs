// Tablet inspection (references/patterns/inspection.md): list → one task → draft or submit → back to the same place in the list.
// Every value belongs to a task id, so switching tasks cannot mix them.
import { icon, toast, escapeHtml as esc } from '../aham.js';
import { load, items, judge, explain, range, stateOf, STATES, actionsFor, blocker } from './inspection-model.mjs';
import { shareState, failOnce, wait } from './scene-state.mjs';

const root = document.querySelector('.aham-workbench'), view = root.querySelector('#view');
const url = new URLSearchParams(location.search), KEY = `aham-ui:inspection-drafts:v1:${url.get('data') ?? 'normal'}`;
const role = url.get('role') === 'operator' ? 'operator' : 'lead', shouldFail = failOnce();
if (url.get('theme')) root.dataset.theme = url.get('theme') === 'dark' ? 'dark' : 'light';
// write() says whether it worked: with storage off or full, drafts last only as long as the page.
const store = { read: () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } }, write: v => { try { localStorage.setItem(KEY, JSON.stringify(v)); return true; } catch { return false; } } };

let state = { filter: 'all', term: '', open: null, tasks: load(url.get('data')), action: {}, error: '', focus: '' };
const saved = store.read();
for (const t of state.tasks) if (saved[t.id]) { t.values = saved[t.id].values; if (saved[t.id].action) state.action[t.id] = saved[t.id].action; }
const history = new Map();   // task id → earlier values, newest last
const sending = new Set();   // ids being submitted; their form is locked, other tasks are not affected
let listTop = 0, note = '';
const task = () => state.tasks.find(t => t.id === state.open);
const changed = shareState(root, { get: () => state, set: next => { state = next; render(); } });

const TONE = { todo: 'draft', doing: 'info', bad: 'danger', done: 'success' };
const status = t => { const s = stateOf(t); return `<span class="wb-status" data-tone="${TONE[s]}"><b></b><span>${STATES.find(x => x[0] === s)[1]}</span></span>`; };
const bads = t => items().filter(i => judge(i, t.values[i.id]) === 'bad').map(i => `${i.name}${explain(i, t.values[i.id]).replace('异常：', '')}`);
const matches = t => (state.filter === 'all' || stateOf(t) === state.filter) && (!state.term.trim() || `${t.name} ${t.id} ${t.place}`.toLowerCase().includes(state.term.trim().toLowerCase()));

function listMain() {
  const list = state.tasks.filter(matches);
  const none = state.tasks.length ? `<div class="wb-empty"><strong>没有符合条件的点检</strong><p>今天共有 ${state.tasks.length} 张点检单。</p><div><button type="button" class="wb-btn" data-clear>清除条件</button></div></div>` : '<div class="wb-empty"><strong>今天没有点检任务</strong><p>点检计划生成后会出现在这里。</p></div>';
  return `${list.length ? `<ul class="in-list">${list.map(t => `<li><button type="button" data-open="${t.id}"><b>${esc(t.name)}</b>${status(t)}<small>${t.id} · ${esc(t.place)}${bads(t).length ? ` · ${esc(bads(t).join('，'))}` : ''}</small></button></li>`).join('')}</ul>` : none}`;
}
const countText = () => `${state.tasks.filter(matches).length} / ${state.tasks.length}`;
function listHTML() {
  return `<header class="in-bar"><h1>今日点检</h1><span class="wb-meta" id="count">${countText()}</span><span class="wb-grow"></span><input class="wb-field in-search" type="search" id="term" value="${esc(state.term)}" placeholder="设备名称或编号" aria-label="搜索设备名称或编号"><div class="wb-seg" role="group" aria-label="状态">${STATES.map(([id, label]) => `<button type="button" data-filter="${id}" aria-pressed="${state.filter === id}">${label}</button>`).join('')}</div></header>`
    + `<main class="in-main" id="main" data-task-region="点检列表">${listMain()}</main>`;
}
function control(i, t) {
  const v = t.values[i.id] ?? '', off = t.submitted || sending.has(t.id) ? ' disabled' : '';
  if (i.choices) return `<div class="in-choices" role="radiogroup" aria-labelledby="l-${i.id}">${i.choices.map(c => `<label><input type="radio" name="${i.id}" value="${c}"${v === c ? ' checked' : ''}${off}>${c}</label>`).join('')}</div>`;
  return `<input class="wb-field" name="${i.id}" value="${esc(v)}" inputmode="decimal" autocomplete="off" aria-labelledby="l-${i.id}" aria-describedby="r-${i.id}"${judge(i, v) === 'invalid' ? ' aria-invalid="true"' : ''}${off}><span class="wb-meta">${i.unit}</span>`;
}
const result = (i, t) => { const j = judge(i, t.values[i.id]), text = explain(i, t.values[i.id]); return j === 'ok' || j === 'missing' ? `<span class="wb-meta">${text}</span>` : `<span class="wb-risk">${icon('warning')}${esc(text)}</span>`; };
function taskHTML(t) {
  const bad = stateOf(t) === 'bad', busy = sending.has(t.id);
  return `<header class="in-bar"><button type="button" class="wb-btn" data-back>${icon('arrow-left')}<span>返回</span></button><h1 id="title" tabindex="-1">${esc(t.name)}</h1>${status(t)}<span class="wb-grow"></span><span class="wb-meta">${t.id} · ${esc(t.place)}</span></header>`
    + `<main class="in-main" id="main" data-task-region="点检"><div class="in-feedback" id="feedback">${state.error ? `<div class="wb-strip" data-tone="danger" role="alert">${icon('error')}<span class="wb-grow">${esc(state.error)}</span></div>` : ''}</div>`
    + `<form class="in-items" id="form" novalidate>${items().map(i => `<div class="in-item" data-item="${i.id}"><div><span id="l-${i.id}">${i.name}</span><small>${range(i)}</small></div><div class="in-value">${control(i, t)}</div><div id="r-${i.id}" aria-live="polite">${result(i, t)}</div></div>`).join('')}</form>`
    + `<section class="in-actions" id="actions" aria-labelledby="h-action"${bad ? '' : ' hidden'}><h2 id="h-action">异常怎么处理</h2><div class="in-choices" role="radiogroup" aria-labelledby="h-action">${actionsFor(role).map(a => `<label><input type="radio" name="action" value="${a.id}"${state.action[t.id] === a.id ? ' checked' : ''}${t.submitted || busy ? ' disabled' : ''}>${a.label}</label>`).join('')}</div></section></main>`
    + `<footer class="in-foot"><span role="status" id="note">${esc(note)}</span>${t.submitted ? '' : `<button type="button" class="wb-btn" id="undo"${history.get(t.id)?.length && !busy ? '' : ' disabled'}>撤销</button><button type="button" class="wb-btn" id="draft"${busy ? ' disabled' : ''}>暂存</button><button type="button" class="wb-btn primary" id="submit"${busy ? ' disabled aria-busy="true"' : ''}>${busy ? '提交中…' : bad ? '提交异常' : '完成点检'}</button>`}</footer>`;
}
function render() {
  const el = document.activeElement, main = root.querySelector('#main'), top = main?.scrollTop ?? 0, same = main && Boolean(root.querySelector('#form')) === Boolean(task());
  const token = el?.name ? `[name="${el.name}"]${el.type === 'radio' ? `[value="${el.value}"]` : ''}` : el?.id && view.contains(el) ? `#${el.id}` : null, caret = el?.type === 'search' || el?.type === 'text' ? el.selectionStart : null;
  view.innerHTML = task() ? taskHTML(task()) : listHTML();
  if (same) root.querySelector('#main').scrollTop = top;
  const next = same && token ? view.querySelector(token) : null;
  next?.focus({ preventScroll: true });
  if (next && caret !== null) next.setSelectionRange(caret, caret);
}
// Typing updates the result beside the field and leaves the field alone, so the on-screen keyboard stays open.
function refresh(t) {
  for (const i of items()) root.querySelector(`#r-${i.id}`).innerHTML = result(i, t);
  const bad = stateOf(t) === 'bad';
  root.querySelector('#actions').hidden = !bad;
  root.querySelector('.in-bar .wb-status').outerHTML = status(t);
  root.querySelector('#submit').textContent = bad ? '提交异常' : '完成点检';
  root.querySelector('#undo').disabled = !history.get(t.id)?.length;
}
const remember = t => { const h = history.get(t.id) ?? []; h.push({ values: { ...t.values }, action: state.action[t.id] }); history.set(t.id, h); };
const keep = t => store.write({ ...store.read(), [t.id]: { values: t.values, action: state.action[t.id] } });
const goto = id => { const el = root.querySelector(id === 'action' ? '[name=action]' : `[name="${id}"]`); reveal(el); el?.focus({ preventScroll: true }); };
const reveal = el => el?.closest('.in-item,.in-actions')?.scrollIntoView({ block: 'center' });

function open(id) { listTop = root.querySelector('#main').scrollTop; state.open = id; state.error = ''; note = ''; render(); root.querySelector('#title').focus({ preventScroll: true }); changed(); }
function back() { const id = state.open, t = task(); if (!t.submitted) keep(t); state.open = null; state.error = ''; render(); root.querySelector('#main').scrollTop = listTop; const row = root.querySelector(`[data-open="${id}"]`); if (row) row.focus({ preventScroll: true }); else { root.querySelector('#term').focus({ preventScroll: true }); toast('这张点检单的状态变了，不在当前筛选里'); } changed(); }
async function submit() {
  const t = task();
  if (sending.has(t.id) || t.submitted) return;
  const stop = blocker(t, state.action[t.id]);
  if (stop) { state.error = stop.message; render(); goto(stop.item); changed(); return; }
  const id = t.id;
  sending.add(id); state.error = ''; render();
  await wait();
  sending.delete(id);
  const now = state.tasks.find(x => x.id === id), here = state.open === id, ok = !shouldFail();
  if (ok) { now.submitted = true; if (here) note = '已提交'; const all = store.read(); delete all[id]; store.write(all); toast(`已提交 ${id}`); }
  else {
    const kept = keep(now) ? '填写的内容已暂存' : '填写的内容都还在，先不要关掉页面';
    if (here) state.error = `没有提交成功：连接中断。${kept}，可以再提交一次。`;
    else toast(`${id} 没有提交成功，${kept}`);
  }
  if (here || !state.open) render();
  if (here) root.querySelector(ok ? '#title' : '#submit').focus({ preventScroll: true });
  changed();
}

root.addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'term') { state.term = el.value; root.querySelector('#main').innerHTML = listMain(); root.querySelector('#count').textContent = countText(); changed(); return; }   // the search box stays: replacing it breaks an input method in the middle of a word
  const t = task();
  if (!t || !el.name) return;
  // One undo step per field visit, not per keystroke.
  if (el.type === 'radio' || el.dataset.touched !== 'yes') { remember(t); el.dataset.touched = 'yes'; }
  if (el.name === 'action') state.action[t.id] = el.value; else t.values[el.name] = el.value.trim();
  if (state.error) { state.error = ''; root.querySelector('#feedback').innerHTML = ''; }
  el.toggleAttribute('aria-invalid', false);
  keep(t); refresh(t); changed();
});
root.addEventListener('focusout', e => { if (e.target.dataset) delete e.target.dataset.touched; });
root.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.open) open(b.dataset.open);
  else if (b.dataset.filter) { state.filter = b.dataset.filter; render(); root.querySelector(`[data-filter=${state.filter}]`).focus(); changed(); }
  else if ('clear' in b.dataset) { state.filter = 'all'; state.term = ''; render(); root.querySelector('#term').focus(); changed(); }
  else if ('back' in b.dataset) back();
  else if (b.id === 'undo') { const t = task(), last = history.get(t.id)?.pop(); if (last) { t.values = last.values; state.action[t.id] = last.action; keep(t); render(); if (!history.get(t.id).length) root.querySelector('#draft').focus({ preventScroll: true }); changed(); } }
  else if (b.id === 'draft') { note = keep(task()) ? '已暂存在这台设备上' : '没有暂存：浏览器不允许保存，关掉页面会丢失'; root.querySelector('#note').textContent = note; }
  else if (b.id === 'submit') submit();
});
root.addEventListener('submit', e => { e.preventDefault(); submit(); });
// The on-screen keyboard shrinks the page: bring the field back into view above it.
const lift = () => { const el = document.activeElement; if (el?.matches?.('.in-item input')) reveal(el); };
root.addEventListener('focusin', lift);
window.visualViewport?.addEventListener('resize', lift);
addEventListener('resize', lift);
render();
