// Arrivals list (references/patterns/batch.md): filter → select → remind in one go → retry only the rows that failed.
import { initShell, initPalette, initPanels, toast, showBatchResult, icon, escapeHtml as esc } from '../aham.js';
import { initAccount } from './account.mjs';
import { money } from './format.mjs';
import { riskOf, short } from './variants-model.mjs';
import { load, visibleTo, query, inView, lateText, nextStep, sendAll, VIEWS } from './arrivals-model.mjs';
import { shareState, failOnce, wait } from './scene-state.mjs';

const root = document.querySelector('.aham-workbench'), $ = s => root.querySelector(s);
const url = new URLSearchParams(location.search), PAGE = 50;
const role = url.get('role') === 'viewer' ? 'viewer' : 'buyer', shouldFail = failOnce();
let mode = ['loading', 'error', 'denied'].includes(url.get('state')) ? url.get('state') : 'ready';
let rows = mode === 'ready' ? visibleTo(role, load(url.get('data'))) : [];
const pick = (key, allowed, fallback) => (allowed.includes(url.get(key)) ? url.get(key) : fallback);
const first = () => ({ view: pick('view', VIEWS.map(v => v[0]), 'open'), term: url.get('q') ?? '', sort: pick('sort', ['need', 'gap'], 'need'), page: 1, selected: [], done: [], failed: [], current: null });
let state = first(), busy = false;

const doneSet = () => new Set(state.done), rowOf = id => rows.find(r => r.id === id);
const shown = () => query(rows, state, doneSet());
const canPush = r => role === 'buyer' && riskOf(r) !== 'ok' && !state.done.includes(r.id);
const failure = id => state.failed.find(f => f.id === id);
const status = r => { const done = state.done.includes(r.id), f = failure(r.id); return `<span class="wb-status" data-tone="${f ? 'danger' : done ? 'info' : { late: 'danger', silent: 'warning', ok: 'success' }[riskOf(r)]}"><b></b><span>${f ? '催交失败' : done ? '已催交' : lateText(r)}</span></span>`; };

const NOTICE = {
  error: ['没有读到到货数据', '连接中断。已有的筛选条件会保留。', '<button type="button" class="wb-btn" data-action="reload">重新加载</button>'],
  denied: ['你没有查看到货的权限', '需要「采购查看」权限，找管理员开通。', ''],
};
function empty() {
  if (NOTICE[mode]) { const [t, p, b] = NOTICE[mode]; return `<div class="wb-empty" role="${mode === 'error' ? 'alert' : 'status'}"><strong>${t}</strong><p>${p}</p>${b && `<div>${b}</div>`}</div>`; }
  if (!rows.length) return '<div class="wb-empty"><strong>没有在途的采购到货</strong><p>下达采购订单后，到货计划会出现在这里。</p></div>';
  const term = state.term.trim();
  return `<div class="wb-empty"><strong>${term ? `没有找到「${esc(term)}」` : `「${VIEWS.find(v => v[0] === state.view)[1]}」里没有到货`}</strong><p>共有 ${rows.length} 条在途。</p><div>${term ? '<button type="button" class="wb-btn" data-action="clear-term">清除搜索</button>' : ''}${state.view === 'all' ? '' : '<button type="button" class="wb-btn" data-action="show-all">查看全部</button>'}</div></div>`;
}
function table(list) {
  const buyer = role === 'buyer', able = list.filter(canPush), all = able.length > 0 && able.every(r => state.selected.includes(r.id));
  const sorted = k => (state.sort === k ? ` aria-sort="${k === 'gap' ? 'descending' : 'ascending'}"` : '');
  return `<table class="wb-table wb-list-table ar-table"><colgroup>${buyer ? '<col class="c-check">' : ''}<col class="c-risk"><col><col class="c-supplier"><col class="c-owner"><col class="c-qty"><col class="c-date"><col class="c-date">${buyer ? '<col class="c-money">' : ''}<col class="c-next"></colgroup>`
    + `<thead><tr>${buyer ? `<th scope="col" class="wb-check"><label class="wb-check-hit"><input type="checkbox" data-select-page${all ? ' checked' : ''}${able.length ? '' : ' disabled'} aria-label="选择本页可催交的到货"></label></th>` : ''}<th scope="col"${sorted('gap')}>交期风险</th><th scope="col">物料</th><th scope="col">供应商</th><th scope="col">责任人</th><th scope="col" class="number">数量</th><th scope="col" class="c-need"${sorted('need')}>需要</th><th scope="col">承诺</th>${buyer ? '<th scope="col" class="number">金额（元）</th>' : ''}<th scope="col">下一步</th></tr></thead><tbody>`
    + list.map(r => `<tr data-id="${r.id}"${state.selected.includes(r.id) ? ' data-selected' : ''}${state.current === r.id ? ' data-current' : ''}>${buyer ? `<td class="wb-check">${canPush(r) ? `<label class="wb-check-hit"><input type="checkbox" data-select="${r.id}"${state.selected.includes(r.id) ? ' checked' : ''} aria-label="选择 ${esc(r.name)}"></label>` : ''}</td>` : ''}`
      + `<td>${status(r)}</td><td><button type="button" class="ar-name" data-open="${r.id}" title="${esc(r.name)}">${esc(r.name)}</button></td><td title="${esc(r.supplier)}">${esc(r.supplier)}</td><td>${esc(r.owner)}</td><td class="number">${r.qty.toLocaleString('en-US')}<span class="ar-unit">${esc(r.unit)}</span></td><td class="c-need wb-tnum">${short(r.need)}</td><td class="wb-tnum">${r.promise ? short(r.promise) : '–'}</td>${buyer ? `<td class="number">${money(r.cents)}</td>` : ''}<td title="${esc(nextStep(r, state.done.includes(r.id)))}">${esc(nextStep(r, state.done.includes(r.id)))}</td></tr>`).join('') + '</tbody></table>';
}
function detail() {
  const r = rowOf(state.current), panel = $('#detail');
  if (!r) { panel.innerHTML = ''; return; }
  const done = state.done.includes(r.id), f = failure(r.id);
  const facts = [['交期风险', status(r)], ['下一步', esc(nextStep(r, done))], ['供应商', esc(r.supplier)], ['责任人', esc(r.owner)], ['数量', `${r.qty.toLocaleString('en-US')} ${esc(r.unit)}`], ['生产需要', short(r.need)], ['供应商承诺', r.promise ? short(r.promise) : '未回复'], ['工单', `${esc(r.wo)}${r.product ? ` · ${esc(r.product)}` : ''}`], ['订单', esc(r.code)], ...('cents' in r ? [['金额', `${money(r.cents)} 元`]] : [])];
  panel.innerHTML = `<div class="ar-panel"><header><h2>${esc(r.name)}</h2><button type="button" class="wb-icon-btn" data-action="close-detail" aria-label="关闭详情">${icon('close')}</button></header>${f ? `<div class="wb-strip" data-tone="danger" role="alert">${icon('error')}<span class="wb-grow">${esc(f.reason)}</span></div>` : ''}<dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${canPush(r) ? `<div><button type="button" class="wb-btn primary" data-push="${r.id}"${busy ? ' disabled' : ''}>${f ? '重试' : '催交'}</button></div>` : ''}</div>`;
}
const changed = shareState(root, { get: () => state, set: next => { state = { ...first(), ...next }; panels.show(state.current ? 'detail' : null); render(); } });
function render({ top = false } = {}) {
  const scroll = $('#scroll'), at = top ? 0 : scroll.scrollTop, left = scroll.scrollLeft, el = document.activeElement;
  const token = root.contains(el) ? ['select', 'open', 'push', 'view', 'sort', 'page', 'action'].filter(k => k in el.dataset).map(k => `[data-${k}="${el.dataset[k]}"]`)[0] : null;
  const list = mode === 'ready' ? shown() : [], pages = Math.max(1, Math.ceil(list.length / PAGE)), done = doneSet();
  state.page = Math.min(state.page, pages);
  const part = list.slice((state.page - 1) * PAGE, state.page * PAGE);
  $('#views').innerHTML = VIEWS.map(([id, label]) => `<button type="button" data-view="${id}" aria-pressed="${state.view === id}">${label}${mode === 'ready' ? ` ${rows.filter(r => inView(id, r, done)).length}` : ''}</button>`).join('');
  root.querySelectorAll('#sorts [data-sort]').forEach(b => b.setAttribute('aria-pressed', b.dataset.sort === state.sort));
  if ($('#term').value !== state.term) $('#term').value = state.term;
  $('#count').textContent = mode === 'ready' ? `${list.length} / ${rows.length} 条` : '';
  root.querySelectorAll('[data-when=idle]').forEach(x => { x.hidden = state.selected.length > 0; });
  root.querySelectorAll('[data-when=bulk]').forEach(x => { x.hidden = !state.selected.length; });
  $('#bulk-count').textContent = `已选 ${state.selected.length} 条`;
  const push = $('#push');
  push.disabled = busy; push.toggleAttribute('aria-busy', busy);
  push.textContent = busy ? '催交中…' : `催交 ${state.selected.length} 条`;
  $('#feedback').innerHTML = state.failed.length ? `<div class="wb-strip" data-tone="danger" role="alert">${icon('error')}<span class="wb-grow">${state.failed.length} 条没有催成：${state.failed.slice(0, 3).map(f => `${esc(f.name)}（${esc(f.reason)}）`).join('、')}${state.failed.length > 3 ? '等' : ''}</span><button type="button" class="wb-btn sm" data-action="retry"${busy ? ' disabled' : ''}>重试失败的 ${state.failed.length} 条</button></div>` : '';
  scroll.setAttribute('aria-busy', mode === 'loading');
  scroll.innerHTML = mode === 'loading' ? `<div class="ar-skeleton" role="status" aria-label="正在读取到货">${'<span class="wb-skeleton" style="width:72%"></span><span class="wb-skeleton" style="width:56%"></span>'.repeat(4)}</div>` : part.length ? table(part) : empty();
  [scroll.scrollTop, scroll.scrollLeft] = [at, left];
  const pager = $('#pager');
  pager.hidden = list.length <= PAGE;
  pager.innerHTML = pager.hidden ? '' : `<span>第 ${(state.page - 1) * PAGE + 1}–${Math.min(state.page * PAGE, list.length)} 条，共 ${list.length} 条</span><div><button type="button" class="wb-btn sm" data-page="-1"${state.page === 1 ? ' disabled' : ''}>上一页</button><button type="button" class="wb-btn sm" data-page="1"${state.page === pages ? ' disabled' : ''}>下一页</button></div>`;
  detail();
  const nav = $('.wb-rail .wb-nav-count'), todo = rows.filter(r => inView('open', r, done)).length;
  if (nav) { nav.textContent = todo; nav.setAttribute('aria-label', `${todo} 项待办`); nav.hidden = !todo; }
  if (token && !el.isConnected) (root.querySelector(`${token}:not(:disabled)`) ?? scroll).focus({ preventScroll: true });
  else if (!busy && root.contains(el) && !el.checkVisibility()) scroll.focus({ preventScroll: true });
}
function update(next, options) {
  Object.assign(state, next);
  const q = new URLSearchParams(location.search);
  for (const [k, v, d] of [['view', state.view, 'open'], ['q', state.term, ''], ['sort', state.sort, 'need']]) v === d ? q.delete(k) : q.set(k, v);
  try { history.replaceState(null, '', `${q.size ? `?${q}` : location.pathname}${location.hash}`); } catch { /* sandboxed frame: the address stays as it is */ }
  render(options); changed();
}

// The stub stands for the supplier interface. With ?fail=once the last row sent in the first batch times out.
async function push(ids) {
  if (busy || !ids.length) return;
  busy = true; render();
  const list = ids.map(rowOf), bad = shouldFail() ? list.at(-1).id : null;
  const result = await sendAll(list, async r => { await wait(); if (r.id === bad) throw new Error('供应商接口超时'); });
  busy = false;
  const left = state.failed.filter(f => !ids.includes(f.id));
  update({ done: [...state.done, ...result.ok], failed: [...left, ...result.failed], selected: [...state.selected.filter(id => !ids.includes(id)), ...result.failed.map(f => f.id)] });
  if (ids.length === 1) {
    if (result.ok.length) toast(`已催交 ${list[0].name}`);
    // The button that was pressed is gone or was disabled: go to what can be done next, unless the person has moved on.
    const at = document.activeElement;
    if (at === document.body || at === $('#scroll') || !at.checkVisibility()) (result.failed.length ? $('#detail [data-push]') ?? $('[data-action=retry]') : state.current ? $('#detail') : $('#scroll')).focus({ preventScroll: true });
  }
  else showBatchResult({ root, action: '催交', noun: '到货', total: ids.length, failed: result.failed, returnFocus: $('[data-action=retry]') ?? $('#scroll') });
}
const open = id => { const opener = document.activeElement; update({ current: id }); panels.show('detail', { layer: true, focus: true, returnTo: { focus: () => { update({ current: null }); (root.querySelector(`[data-open="${id}"]`) ?? opener ?? $('#scroll')).focus(); } } }); $('#detail').focus({ preventScroll: true }); };
const close = () => { const id = state.current; panels.show(null); update({ current: null }); root.querySelector(`[data-open="${id}"]`)?.focus(); };

root.addEventListener('change', e => {
  const d = e.target.dataset;
  if (d.select) { const id = Number(d.select); update({ selected: e.target.checked ? [...state.selected, id] : state.selected.filter(x => x !== id) }); }
  else if ('selectPage' in d) { const ids = [...root.querySelectorAll('[data-select]')].map(x => Number(x.dataset.select)); update({ selected: e.target.checked ? [...new Set([...state.selected, ...ids])] : state.selected.filter(id => !ids.includes(id)) }); }
});
$('#term').addEventListener('input', e => update({ term: e.target.value, page: 1, selected: [] }, { top: true }));
root.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.view) update({ view: d.view, page: 1, selected: [] }, { top: true });
  else if (d.sort) update({ sort: d.sort, page: 1 }, { top: true });
  else if (d.page) update({ page: state.page + Number(d.page) }, { top: true });
  else if (d.open) (Number(d.open) === state.current ? close() : open(Number(d.open)));
  else if (d.push) push([Number(d.push)]);
  else if (b.id === 'push') push([...state.selected]);
  else ({ retry: () => push(state.failed.map(f => f.id)), 'clear-selection': () => { update({ selected: [] }); $('#scroll').focus({ preventScroll: true }); }, 'clear-term': () => update({ term: '', page: 1 }), 'show-all': () => update({ view: 'all', page: 1 }), 'close-detail': close,
    reload: async () => { mode = 'loading'; render(); await wait(); mode = 'ready'; rows = visibleTo(role, load(url.get('data'))); render(); } })[d.action]?.();
});

initShell(root);
const panels = initPanels(root);
render();
const account = initAccount(root, { onShortcuts: () => palette.showShortcuts() });
const palette = initPalette({ root, shell: true, accountItems: () => account.commands(), groups: () => [
  { heading: '交期', items: VIEWS.map(([id, label]) => ({ id: `view-${id}`, label, icon: 'filter', run: () => update({ view: id, page: 1, selected: [] }, { top: true }) })) },
  ...(state.selected.length ? [{ heading: `已选 ${state.selected.length} 条`, items: [{ id: 'push', label: '催交选中的到货', icon: 'send', run: () => push([...state.selected]) }] }] : []),
] });
