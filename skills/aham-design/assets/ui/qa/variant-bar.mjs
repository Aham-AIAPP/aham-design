// Variant bar for prototypes: shows one variant at a time and switches the data under it. Rules/9-验收.md 9.6 and 9.8.
// For review only. It is not part of the product UI and is not shipped with it, so it carries its own styles (vb-*).
//
//   const bar = initVariantBar({
//     root,
//     variants: [{ id: 'a', label: '分组列表', fits: '…', cost: '…' }],      2–4 variants
//     datasets: [{ id: 'normal', label: '正常' }, { id: 'stress', label: '极端' }],
//     onChange: ({ variant, data }) => render(variant, data),               called once at the start and after each switch
//   });
//
// Keys: ← → switch the variant, D the data, N the trade-off table. The address keeps ?v= and ?data=, so a link opens the same view.
import { registerShortcut, escapeHtml as esc } from '../aham.js';

const CSS = `
.vb-bar{position:fixed;inset-block-end:var(--wb-s4);inset-inline-start:50%;z-index:var(--wb-z-nav);translate:-50% 0;display:flex;align-items:center;gap:var(--wb-s3);max-width:calc(100vw - var(--wb-s5));padding:var(--wb-s1);border-radius:var(--wb-radius);background:var(--wb-ink);color:var(--wb-bg);box-shadow:var(--wb-shadow-float)}
.vb-group{display:flex;gap:2px;min-width:0}
.vb-group+.vb-group{padding-inline-start:var(--wb-s3);border-inline-start:1px solid color-mix(in srgb,var(--wb-bg) 24%,transparent)}
.aham-workbench .vb-bar button{height:var(--wb-header-control);padding:0 var(--wb-s3);border:0;border-radius:var(--wb-control-radius);background:transparent;color:inherit;font:inherit;white-space:nowrap;cursor:pointer}
.aham-workbench .vb-bar button:hover{background:color-mix(in srgb,var(--wb-bg) 14%,transparent)}
.aham-workbench .vb-bar button[aria-pressed=true]{background:var(--wb-bg);color:var(--wb-ink);font-weight:500}
.aham-workbench .vb-bar button:focus-visible{outline:2px solid var(--wb-bg);outline-offset:1px}
.vb-notes{position:fixed;inset-block-end:calc(var(--wb-s4) + var(--wb-touch) + var(--wb-s3));inset-inline-start:50%;z-index:var(--wb-z-nav);translate:-50% 0;width:min(760px,calc(100vw - var(--wb-s5)));max-height:60vh;overflow:auto;padding:var(--wb-s4);border-radius:var(--wb-radius);background:var(--wb-bg);box-shadow:var(--wb-shadow-float)}
.vb-notes[hidden]{display:none}
.vb-notes h2{margin:0 0 var(--wb-s2);font-size:var(--wb-body);font-weight:600}
.vb-notes table{width:100%;border-collapse:collapse}
.vb-notes :is(th,td){padding:var(--wb-s2) var(--wb-s3) var(--wb-s2) 0;border-bottom:var(--wb-hairline) solid var(--wb-line);text-align:start;vertical-align:top;font-weight:400}
.vb-notes thead th{color:var(--wb-muted);font-size:var(--wb-text-xs)}
.vb-notes tbody th{white-space:nowrap;font-weight:500}
.vb-notes tr[aria-current] th{box-shadow:inset 2px 0 0 var(--wb-blue);padding-inline-start:var(--wb-s2)}
@media (max-width:640px),(pointer:coarse){.aham-workbench .vb-bar button{height:var(--wb-touch);min-height:var(--wb-touch)}.vb-notes{inset-block-end:calc(var(--wb-s4) + 2 * var(--wb-touch) + var(--wb-s6))}}
@media (max-width:640px){.vb-bar{flex-wrap:wrap;justify-content:center;gap:var(--wb-s1);width:max-content}.vb-bar .vb-group+.vb-group{padding-inline-start:0;border:0}}
/* Toasts sit above the bar. */
.aham-workbench:has(.vb-bar) .wb-toasts{bottom:calc(var(--wb-s4) + var(--wb-touch) + var(--wb-s2))}
@media (max-width:640px){.aham-workbench:has(.vb-bar) .wb-toasts{bottom:calc(var(--wb-s4) + 2 * var(--wb-touch) + var(--wb-s5))}}
@media print{.vb-bar,.vb-notes{display:none}}`;

export function initVariantBar({ root, variants, datasets = [], notes = '取舍说明', onChange }) {
  const url = new URLSearchParams(location.search);
  const known = (list, id) => (list.some(x => x.id === id) ? id : list[0]?.id);
  const state = { variant: known(variants, url.get('v')), data: known(datasets, url.get('data')) };

  const style = document.createElement('style');
  style.textContent = CSS;
  const bar = document.createElement('div');
  bar.className = 'vb-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '方案切换，只用于评审');
  const group = (name, label, list) => `<div class="vb-group" role="group" aria-label="${label}">${list.map(x => `<button type="button" data-vb-${name}="${esc(x.id)}">${esc(x.label)}</button>`).join('')}</div>`;
  const hasNotes = variants.some(v => v.fits || v.cost);
  bar.innerHTML = group('variant', '方案', variants) + (datasets.length ? group('data', '数据', datasets) : '')
    + (hasNotes ? `<div class="vb-group"><button type="button" data-vb-notes aria-expanded="false">${esc(notes)}</button></div>` : '');
  const panel = document.createElement('section');
  panel.className = 'vb-notes';
  panel.hidden = true;
  panel.setAttribute('aria-label', notes);
  root.append(style, panel, bar);

  const sync = () => {
    bar.querySelectorAll('[data-vb-variant]').forEach(b => b.setAttribute('aria-pressed', b.dataset.vbVariant === state.variant));
    bar.querySelectorAll('[data-vb-data]').forEach(b => b.setAttribute('aria-pressed', b.dataset.vbData === state.data));
    panel.innerHTML = `<h2>${esc(notes)}</h2><table><thead><tr><th scope="col">方案</th><th scope="col">适合的情况</th><th scope="col">代价</th></tr></thead><tbody>${variants.map(v => `<tr${v.id === state.variant ? ' aria-current="true"' : ''}><th scope="row">${esc(v.label)}</th><td>${esc(v.fits ?? '')}</td><td>${esc(v.cost ?? '')}</td></tr>`).join('')}</tbody></table>`;
  };
  function set(next) {
    Object.assign(state, next);
    const q = new URLSearchParams(location.search);
    q.set('v', state.variant);
    if (state.data) q.set('data', state.data);
    try { history.replaceState(null, '', `?${q}${location.hash}`); } catch { /* sandboxed frame: the address stays as it is */ }
    sync();
    onChange({ ...state });
  }
  const step = (key, list, by) => { const i = list.findIndex(x => x.id === state[key]); set({ [key]: list[(i + by + list.length) % list.length].id }); };
  function toggleNotes(open = panel.hidden) {
    panel.hidden = !open;
    bar.querySelector('[data-vb-notes]')?.setAttribute('aria-expanded', open);
  }
  const onClick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.vbVariant) set({ variant: b.dataset.vbVariant });
    else if (b.dataset.vbData) set({ data: b.dataset.vbData });
    else toggleNotes();
  };
  const onEscape = e => { if (e.key === 'Escape' && !panel.hidden && !e.defaultPrevented) toggleNotes(false); };
  bar.addEventListener('click', onClick);
  document.addEventListener('keydown', onEscape);
  // Arrow keys keep their own meaning inside a scrolling region, a menu or a dialog.
  const free = e => !e?.target?.closest?.('dialog,[role=dialog],[role=menu],[role=region],[role=listbox]');
  const off = [
    registerShortcut({ keys: 'right', label: '下一个方案', group: '方案评审', when: free, run: () => step('variant', variants, 1) }),
    registerShortcut({ keys: 'left', label: '上一个方案', group: '方案评审', when: free, run: () => step('variant', variants, -1) }),
    ...(datasets.length ? [registerShortcut({ keys: 'd', label: '切换数据', group: '方案评审', when: free, run: () => step('data', datasets, 1) })] : []),
    ...(hasNotes ? [registerShortcut({ keys: 'n', label: notes, group: '方案评审', when: free, run: () => toggleNotes() })] : []),
  ];
  set({});
  return { state, set, toggleNotes, destroy() { off.forEach(f => f()); document.removeEventListener('keydown', onEscape); [style, bar, panel].forEach(x => x.remove()); } };
}
