// Three structures for one task, switched with the variant bar (qa/variant-bar.mjs): a buyer checks which purchase
// arrivals will miss the date production needs them, and decides what to do about each. All three read the same rows and
// write the same decisions, so the comparison is about structure only.
import { initShell, initPalette, openPicker, toast, registerShortcut, icon, escapeHtml as esc } from '../aham.js';
import { initVariantBar } from '../qa/variant-bar.mjs';
import { initAccount } from './account.mjs';
import { money } from './format.mjs';
import { arrivals, DATASETS, TODAY, ACTIONS, gapOf, riskOf, byUrgency, short, addDays, daysBetween } from './variants-model.mjs';

const root = document.querySelector('.aham-workbench'), stage = root.querySelector('#stage');
const VARIANTS = [
  { id: 'a', label: '分组列表', fits: '每天要处理几十条，并对多条做同一个决定。', cost: '日期是文字，看不出几条延误是不是挤在同一周。' },
  { id: 'b', label: '时间轴', fits: '先看延误集中在哪几天，再和计划员商量排产。', cost: '一屏的行数比列表少，手机上要横向滚动。' },
  { id: 'c', label: '逐条处理', fits: '逐条判断影响，处理完一条自动到下一条。', cost: '一次只看一条，不能批量处理。' },
];
const PAGE = 50, DAYS = 21, START = '2026-10-12';
let rows = [], view = 'a', data = 'normal', page = 1, current = null;
const decisions = new Map(), selected = new Set();

const open = () => rows.filter(r => riskOf(r) !== 'ok' && !decisions.has(r.id)).sort(byUrgency);
const rowOf = id => rows.find(r => r.id === id);
const lateText = r => (riskOf(r) === 'silent' ? '未回复交期' : gapOf(r) > 0 ? `晚 ${gapOf(r)} 天` : gapOf(r) < 0 ? `早 ${-gapOf(r)} 天` : '按期');
const tone = r => ({ late: 'danger', silent: 'warning', ok: 'success' })[riskOf(r)];
const status = r => { const d = ACTIONS.find(a => a.id === decisions.get(r.id)); return `<span class="wb-status" data-tone="${d ? 'info' : tone(r)}"><b></b><span>${d ? d.done : lateText(r)}</span></span>`; };
const emptyHTML = all => (all ? '<div class="wb-empty"><strong>没有在途的采购到货</strong><p>下达采购订单后，到货计划会出现在这里。</p></div>' : '<div class="wb-empty"><strong>有风险的到货都处理完了</strong><p>供应商改了交期时，会重新出现在这里。</p></div>');
const pagerHTML = total => (total <= PAGE ? '' : `<footer class="wb-pager" aria-label="翻页"><span>第 ${(page - 1) * PAGE + 1}–${Math.min(page * PAGE, total)} 条，共 ${total} 条</span><div><button type="button" class="wb-btn sm" data-page="-1"${page === 1 ? ' disabled' : ''}>上一页</button><button type="button" class="wb-btn sm" data-page="1"${page * PAGE >= total ? ' disabled' : ''}>下一页</button></div></footer>`);
const paged = list => { page = Math.min(page, Math.max(1, Math.ceil(list.length / PAGE))); return list.slice((page - 1) * PAGE, page * PAGE); };

// ── A 分组列表: single-line rows grouped by what has to happen, batch actions in the header ──
const GROUPS = [['late', '延误'], ['silent', '未回复交期'], ['done', '已处理'], ['ok', '按期']];
const groupOf = r => (decisions.has(r.id) ? 'done' : riskOf(r));
function viewA() {
  const order = GROUPS.map(g => g[0]);
  const list = [...rows].sort((a, b) => order.indexOf(groupOf(a)) - order.indexOf(groupOf(b)) || byUrgency(a, b)), shown = paged(list);
  if (!list.length) return emptyHTML(true);
  const line = r => {
    const act = ['late', 'silent'].includes(groupOf(r));
    return `<tr data-id="${r.id}"${selected.has(r.id) ? ' data-selected' : ''}><td class="wb-check">${act ? `<label class="wb-check-hit"><input type="checkbox" data-select="${r.id}"${selected.has(r.id) ? ' checked' : ''} aria-label="选择 ${esc(r.name)}"></label>` : ''}</td>`
      + `<td class="wb-cell-meta">${r.code}</td><td class="wb-cell-name"><span class="va-name" title="${esc(r.name)}">${esc(r.name)}</span></td><td class="wb-cell-wait">${status(r)}</td><td class="wb-cell-meta" title="${esc(r.supplier)}">${esc(r.supplier)}</td><td class="wb-cell-meta" title="${esc(r.wo)}">${esc(r.wo)}</td>`
      + `<td class="wb-cell-meta">${short(r.need)} 需要</td><td class="number">${money(r.cents)}</td><td class="wb-cell-end">${act ? `<button type="button" class="wb-btn sm" data-decide="${r.id}" aria-label="处理 ${esc(r.name)}">处理</button>` : decisions.has(r.id) ? `<button type="button" class="wb-btn sm ghost" data-undo="${r.id}" aria-label="撤销 ${esc(r.name)}的处理">撤销</button>` : ''}</td></tr>`;
  };
  const body = GROUPS.map(([id, label]) => {
    const inGroup = shown.filter(r => groupOf(r) === id);
    return inGroup.length ? `<tbody><tr class="wb-group-head"><th colspan="9" scope="rowgroup"><span class="va-group">${label}<span class="wb-group-count">${rows.filter(r => groupOf(r) === id).length}</span></span></th></tr>${inGroup.map(line).join('')}</tbody>` : '';
  }).join('');
  return `<section class="wb-list" aria-label="采购到货"><div class="wb-list-scroll" tabindex="0" role="region" aria-label="采购到货，可滚动"><table class="wb-table wb-list-table wb-list-rows va-table" data-mobile="stack"><colgroup><col class="va-c0"><col class="va-c1"><col><col class="va-c3"><col class="va-c4"><col class="va-c5"><col class="va-c6"><col class="va-c7"><col class="va-c8"></colgroup><thead><tr><th scope="col">选择</th><th scope="col">订单</th><th scope="col">物料</th><th scope="col">交期</th><th scope="col">供应商</th><th scope="col">工单</th><th scope="col">需要日期</th><th scope="col">金额</th><th scope="col">操作</th></tr></thead>${body}</table></div>${pagerHTML(list.length)}</section>`;
}

// ── B 时间轴: three weeks, one line per item; the bar is the gap between the needed and the promised date ──
function viewB() {
  if (!rows.length) return emptyHTML(true);
  const list = [...rows].sort(byUrgency), shown = paged(list);
  const at = d => daysBetween(START, d), clamp = n => Math.max(0, Math.min(DAYS - 1, n));
  const days = Array.from({ length: DAYS }, (_, i) => addDays(START, i));
  const head = `<div class="vt-row vt-head"><div class="vt-item">物料</div><div class="vt-track">${days.map((d, i) => `<span class="vt-day${d === TODAY ? ' is-today' : ''}" style="--d:${i}">${d === TODAY ? '今天' : i % 7 === 0 || d.endsWith('-01') ? short(d) : d.slice(8)}</span>`).join('')}</div></div>`;
  const line = r => {
    const need = at(r.need), promise = r.promise ? at(r.promise) : null, from = clamp(Math.min(need, promise ?? need)), to = clamp(Math.max(need, promise ?? need));
    const beyond = promise !== null && promise >= DAYS, sel = current === r.id;
    const label = `需要 ${short(r.need)}，${r.promise ? `承诺 ${short(r.promise)}，${lateText(r)}` : '供应商未回复交期'}`;
    const needLabelLeft = promise !== null && promise < need;
    return `<div class="vt-row" data-risk="${decisions.has(r.id) ? 'done' : riskOf(r)}"${sel ? ' data-open' : ''}><button type="button" class="vt-item" data-pick="${r.id}" aria-expanded="${sel}" title="${esc(`${r.name} · ${r.supplier}`)}"><span>${esc(r.name)}</span><small>${esc(r.supplier)}</small></button>`
      + `<div class="vt-track" role="img" aria-label="${label}">${need < DAYS ? `<i class="vt-need" style="--d:${clamp(need)}"></i>` : ''}${promise === null ? '' : `<i class="vt-bar" style="--d:${from};--n:${to - from}"></i>${beyond ? '' : `<i class="vt-promise" style="--d:${clamp(promise)}"></i>`}`}<span class="vt-label${to > DAYS - 5 ? ' is-start' : ''}" style="--d:${to > DAYS - 5 ? (needLabelLeft ? from : clamp(need)) : to}">${decisions.has(r.id) ? ACTIONS.find(a => a.id === decisions.get(r.id)).done : lateText(r)}</span></div></div>`
      + (sel ? `<div class="vt-detail"><p>${detail(r)}</p><div>${decisions.has(r.id) ? `<button type="button" class="wb-btn sm" data-undo="${r.id}">撤销处理</button>` : riskOf(r) === 'ok' ? '' : ACTIONS.map(a => `<button type="button" class="wb-btn sm" data-act="${a.id}" data-row="${r.id}"${a.blocked?.(r) ? ' disabled' : ''}>${a.label}</button>`).join('')}</div></div>` : '');
  };
  return `<section class="wb-list" aria-label="到货时间轴"><div class="vt-legend"><span><i class="vt-need"></i>生产需要</span><span><i class="vt-promise"></i>供应商承诺</span><span><i class="vt-key"></i>延误</span></div><div class="wb-list-scroll" tabindex="0" role="region" aria-label="到货时间轴，可滚动"><div class="vt">${head}<div class="vt-body">${shown.map(line).join('')}</div></div></div>${pagerHTML(list.length)}</section>`;
}
const detail = r => `工单 ${esc(r.wo)}${r.product ? `（${esc(r.product)}）` : ''} ${short(r.need)} 开工，需要 ${r.qty.toLocaleString('en-US')} ${r.unit}。${riskOf(r) === 'silent' ? '供应商还没有回复交期。' : riskOf(r) === 'late' ? `供应商承诺 ${short(r.promise)} 到货，晚 ${gapOf(r)} 天。` : `供应商承诺 ${short(r.promise)} 到货，赶得上开工。`}`;

// ── C 逐条处理: a queue on the left, one item with its consequence and three choices ──
function viewC() {
  if (!rows.length) return emptyHTML(true);
  const queue = open();
  if (!queue.length) return emptyHTML(false);
  if (!queue.some(r => r.id === current)) current = queue[0].id;
  const r = rowOf(current), i = queue.indexOf(r), late = riskOf(r) === 'late', total = rows.filter(x => riskOf(x) !== 'ok').length;
  return `<div class="vq"><nav class="vq-list" aria-label="待处理的到货">${queue.map(x => `<button type="button" data-pick="${x.id}"${x === r ? ' aria-current="true"' : ''} title="${esc(x.name)}"><span>${esc(x.name)}</span><small data-risk="${riskOf(x)}">${lateText(x)}</small></button>`).join('')}</nav>`
    + `<article class="vq-main" aria-labelledby="vq-title"><div class="vq-step"><span>已处理 ${total - queue.length} / ${total}</span><span class="vq-move"><button type="button" class="wb-icon-btn" data-step="-1" aria-label="上一条" data-tooltip="上一条" data-keys="k"${i === 0 ? ' disabled' : ''}>${icon('chevron-up')}</button><button type="button" class="wb-icon-btn" data-step="1" aria-label="下一条" data-tooltip="下一条" data-keys="j"${i === queue.length - 1 ? ' disabled' : ''}>${icon('chevron-down')}</button></span></div>`
    + `<h1 id="vq-title" tabindex="-1">${esc(r.name)}</h1><p class="vq-sub">${esc(r.supplier)} · ${r.code} · ${money(r.cents)} 元</p>`
    + `<dl class="vq-facts"><div><dt>生产需要</dt><dd>${short(r.need)}</dd></div><div><dt>供应商承诺</dt><dd>${r.promise ? short(r.promise) : '未回复'}</dd></div><div${late ? ' class="is-late"' : ''}><dt>延误</dt><dd>${late ? `${gapOf(r)} 天` : '–'}</dd></div></dl>`
    + `<p class="vq-effect">${detail(r)}</p>`
    + `<div class="vq-actions" role="group" aria-label="处理方式">${ACTIONS.map((a, n) => `<button type="button" data-act="${a.id}" data-row="${r.id}"${a.blocked?.(r) ? ' disabled' : ''}><kbd class="wb-kbd" aria-hidden="true">${n + 1}</kbd><span><b>${a.label}</b><small>${a.text(r)}</small></span></button>`).join('')}</div></article></div>`;
}

function render({ keepScroll = true } = {}) {
  const box = stage.querySelector('.wb-list-scroll'), top = keepScroll && box ? [box.scrollTop, box.scrollLeft] : [0, 0];
  const queue = stage.querySelector('.vq-list'), queueTop = keepScroll && queue ? queue.scrollTop : 0;
  const el = document.activeElement, token = stage.contains(el) ? ['decide', 'undo', 'pick', 'select', 'page', 'step'].filter(k => k in el.dataset).map(k => `[data-${k}="${el.dataset[k]}"]`)[0] : null;
  const risky = rows.filter(r => riskOf(r) !== 'ok').length;
  root.querySelector('#count').textContent = rows.length ? `在途 ${rows.length} 条，有风险 ${risky} 条，待处理 ${open().length} 条` : '在途 0 条';
  const navCount = root.querySelector('.wb-rail .wb-nav-count'), left = open().length;
  navCount.textContent = left; navCount.setAttribute('aria-label', `${left} 项待办`); navCount.hidden = !left;
  const bulk = view === 'a' && selected.size > 0;
  root.querySelectorAll('[data-when=idle]').forEach(x => { x.hidden = bulk; });
  root.querySelectorAll('[data-when=bulk]').forEach(x => { x.hidden = !bulk; });
  root.querySelector('#bulk-count').textContent = `已选 ${selected.size} 条`;
  stage.innerHTML = { a: viewA, b: viewB, c: viewC }[view]();
  const next = stage.querySelector('.wb-list-scroll');
  if (next) [next.scrollTop, next.scrollLeft] = top;
  // On a narrow screen the first weeks can be empty: start at the first date production needs something.
  if (next && view === 'b' && !keepScroll) next.scrollLeft = Math.max(0, (stage.querySelector('.vt-body .vt-need')?.offsetLeft ?? 0) - 24);
  const list = stage.querySelector('.vq-list');
  if (list) { list.scrollTop = queueTop; list.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }
  if (token && !el.isConnected) (stage.querySelector(`${token}:not(:disabled)`) ?? stage.querySelector('#vq-title,[data-decide],[data-pick]'))?.focus({ preventScroll: true });
}
function decide(ids, action) {
  const a = ACTIONS.find(x => x.id === action), todo = ids.filter(id => !a.blocked?.(rowOf(id))), before = new Map(decisions);
  if (!todo.length) { toast('供应商还没有回复交期，不能推迟工单'); return; }
  if (view === 'c') { const q = open(), i = q.findIndex(r => r.id === todo[0]); current = (q[i + 1] ?? q[i - 1])?.id ?? null; }
  todo.forEach(id => { decisions.set(id, action); selected.delete(id); });
  const hadFocus = stage.contains(document.activeElement);
  render();
  if (view === 'c' && hadFocus) stage.querySelector('#vq-title')?.focus({ preventScroll: true });
  const skipped = ids.length - todo.length;
  toast(`${a.done}：${todo.length === 1 ? rowOf(todo[0]).name : `${todo.length} 条`}${skipped ? `，${skipped} 条没有交期，未处理` : ''}`, { action: { label: '撤销', run: () => { decisions.clear(); before.forEach((v, k) => decisions.set(k, v)); if (view === 'c') current = todo[0]; render(); } } });
}
const pick = (anchor, ids) => openPicker(anchor, {
  // The row can move or the bulk bar can close after a decision; keep the keyboard user in the list.
  returnFocus: { focus: () => (anchor.isConnected && anchor.offsetParent ? anchor : stage.querySelector('[data-decide],[data-undo]'))?.focus({ preventScroll: true }) },
  label: '处理方式', options: ACTIONS.filter(a => ids.length > 1 || !a.blocked?.(rowOf(ids[0]))).map(a => a.label), onSelect: label => { decide(ids, ACTIONS.find(a => a.label === label).id); } });
const step = by => { const q = open(), i = q.findIndex(r => r.id === current) + by; if (q[i]) { current = q[i].id; render(); } };

root.addEventListener('change', e => { const id = Number(e.target.dataset.select); if (id) { e.target.checked ? selected.add(id) : selected.delete(id); render(); } });
root.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.decide) pick(b, [Number(d.decide)]);
  else if (d.act) decide([Number(d.row)], d.act);
  else if (d.undo) { decisions.delete(Number(d.undo)); render(); }
  else if (d.pick) { const id = Number(d.pick); current = view === 'b' && current === id ? null : id; render(); }
  else if (d.page) { page += Number(d.page); render({ keepScroll: false }); }
  else if (d.step) step(Number(d.step));
  else if (d.action === 'bulk') pick(b, [...selected]);
  else if (d.action === 'clear-selection') { selected.clear(); render(); }
});

initShell(root);
const bar = initVariantBar({ root, variants: VARIANTS, datasets: DATASETS, onChange: next => {
  if (next.data !== data || !rows.length) { rows = arrivals(next.data); decisions.clear(); selected.clear(); }
  if (next.variant !== view || next.data !== data) { page = 1; current = null; selected.clear(); }
  view = next.variant; data = next.data;
  render({ keepScroll: false });
} });
const inC = e => view === 'c' && open().length > 0 && !e?.target?.closest?.('dialog,[role=dialog]');
ACTIONS.forEach((a, i) => registerShortcut({ keys: String(i + 1), label: a.label, group: '逐条处理', when: inC, run: () => decide([current], a.id) }));
registerShortcut({ keys: 'j', label: '下一条', group: '逐条处理', when: inC, run: () => step(1) });
registerShortcut({ keys: 'k', label: '上一条', group: '逐条处理', when: inC, run: () => step(-1) });

const account = initAccount(root, { onShortcuts: () => palette.showShortcuts() });
const palette = initPalette({ root, shell: true, accountItems: () => account.commands(), groups: () => [
  { heading: '方案', items: VARIANTS.map(v => ({ id: `v-${v.id}`, label: v.label, icon: 'eye', run: () => bar.set({ variant: v.id }) })) },
  { heading: '数据', items: DATASETS.map(d => ({ id: `d-${d.id}`, label: `${d.label}数据`, icon: 'file', run: () => bar.set({ data: d.id }) })) },
] });
