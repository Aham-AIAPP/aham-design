// 组件契约里 checks 编号对应的检查。checkPage 在页面里执行，不引用外部变量，Playwright 和 qa/studio 用同一份。
//   page.evaluate(checkPage, {touch: true})    →  [{ rule, level, selector, where, actual }]
// level：block 阻断，important 重要，advice 建议，review 脚本判断不了、要人看。

export const CHECKS = [
  ['BTN-01', 'button', 'important', '同一个任务区域最多一个可见的主按钮', '保留最重要的一个，其余换成普通按钮'],
  ['BTN-02', 'button', 'important', '按钮有可访问名', '补文字或 aria-label'],
  ['FLD-01', 'field', 'important', '输入框有关联的标签', '用 label 包住，或写 aria-labelledby、aria-label'],
  ['FLD-02', 'field', 'important', '标成错误的输入框写出了原因', '用 aria-describedby 指向说明，或在同一个 label 里写说明'],
  ['FLT-01', 'filter-bar', 'important', '每条筛选条件有完整名称，能单独移除', '条件标签写 role="group" 和 aria-label，移除按钮写明字段'],
  ['TBL-01', 'list-view', 'important', '表头写了 scope，横向滚动区有名称', 'th 加 scope；滚动区加 role="region" 和 aria-label'],
  ['TBL-02', 'list-view', 'important', '每行的列数和表头相同', '补齐或删掉多出的单元格'],
  ['STS-01', 'status', 'block', '状态写了文字，不只有颜色', '圆点后面写状态名'],
  ['PNL-01', 'side-panel', 'important', '打开的侧面板有名称和关闭按钮', '面板加 aria-label，页内放「关闭」按钮'],
  ['DLG-01', 'confirm-dialog', 'block', '打开的弹窗有名称，焦点在弹窗里', '用 openDialog、openConfirm 打开'],
  ['TST-01', 'toast', 'important', '轻提示最多 3 条，会被读屏播报', '用 toast() 发出'],
  ['CON-01', null, 'important', '普通文字对比度至少 4.5:1，大号文字至少 3:1', '换成对比度够的语义变量'],
  ['HIT-01', null, 'important', '触屏点击区域宽高都至少 44px', '加大控件，或用 label、::after 扩大点击区域'],
].map(([id, component, level, what, advice]) => ({id, component, level, what, advice}));

export function checkPage({touch = false, min = 44} = {}) {
  const out = [], seen = el => el.checkVisibility?.({visibilityProperty: true, opacityProperty: false}) !== false && el.getClientRects().length > 0 && !el.closest('[inert],[hidden]');
  const path = el => {
    const parts = [];
    for (let e = el; e; e = e.parentElement) {
      if (e === document.body) { parts.unshift('body'); break; }
      if (e.id) { parts.unshift(`#${CSS.escape(e.id)}`); break; }
      const same = [...(e.parentElement?.children ?? [])].filter(x => x.tagName === e.tagName);
      parts.unshift(`${e.tagName.toLowerCase()}${same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ''}`);
    }
    return parts.join('>');
  };
  const label = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().replace(/\s+/g, ' ');
  const add = (rule, el, actual, level) => out.push({rule, ...(level && {level}), selector: path(el), where: `${el.tagName.toLowerCase()}「${label(el).slice(0, 24)}」`, actual});
  const names = el => { const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.textContent.trim()).join(''); return by || el.getAttribute('aria-label')?.trim() || ''; };

  // 有打开的弹窗时，只看最上面那一层。
  const dialogs = [...document.querySelectorAll('dialog[open],[role=dialog][aria-modal=true]')].filter(seen), layer = dialogs.at(-1) ?? document.body;
  const all = s => [...layer.querySelectorAll(s)].filter(seen);

  // 主按钮按任务区域计数。区域用 data-task-region 标；没有标时一个 form、dialog 或侧面板算一个区域，其余的只提示人工核查。
  const regions = new Map();
  for (const b of all('.wb-btn.primary')) {
    const marked = b.closest('[data-task-region]'), own = marked ?? b.closest('dialog,[role=dialog],form,.wb-panel');
    const key = marked ? marked.dataset.taskRegion || marked : own ?? null;
    regions.set(key, [...(regions.get(key) ?? []), b]);
  }
  for (const [key, list] of regions) if (list.length > 1) for (const b of list.slice(1)) add('BTN-01', b, key === null ? `没有标出任务区域，页面上有 ${list.length} 个主按钮，要人看是不是同一件事` : `这个区域有 ${list.length} 个主按钮`, key === null ? 'review' : undefined);
  for (const b of all('button,a.wb-btn')) if (!names(b) && !b.textContent.trim() && !b.title && !b.querySelector('img[alt]:not([alt=""])')) add('BTN-02', b, '没有文字，也没有 aria-label');

  for (const f of all('input:not([type=hidden],[type=submit],[type=button],[type=reset],[type=image]),select,textarea')) {
    // 标签里的选项和输入内容不算标签文字。
    const own = [...(f.labels ?? [])].map(l => { const c = l.cloneNode(true); c.querySelectorAll('select,textarea').forEach(x => x.remove()); return c.textContent.trim(); }).join('');
    if (!names(f) && !own && !f.title.trim()) add('FLD-01', f, f.placeholder ? '只有占位文字' : '没有标签');
    if (f.getAttribute('aria-invalid') === 'true') {
      const text = (f.getAttribute('aria-describedby') ?? f.getAttribute('aria-errormessage') ?? '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.textContent.trim()).join('');
      if (!text && !f.closest('label')?.querySelector('.wb-value-error,[role=alert]')?.textContent.trim()) add('FLD-02', f, '标成了错误，没有写原因');
    }
  }
  for (const c of all('.wb-chip')) {
    if (c.getAttribute('role') !== 'group' || !names(c)) add('FLT-01', c, '条件标签没有 role="group" 或名称');
    const x = c.querySelector('.wb-chip-remove');
    if (!x || !names(x)) add('FLT-01', c, '没有写明字段的移除按钮');
  }
  for (const t of all('table.wb-table')) {
    for (const h of t.querySelectorAll('thead th:not([scope])')) add('TBL-01', h, '表头没有 scope');
    for (let e = t.parentElement; e && e !== layer; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowX)) { if (e.scrollWidth > e.clientWidth + 1 && !names(e)) add('TBL-01', e, '能横向滚动，没有名称'); break; }
    const span = r => [...r.cells].reduce((n, c) => n + c.colSpan, 0), head = t.tHead?.rows[0], body = [...t.tBodies].flatMap(b => [...b.rows]);
    if (head && !t.querySelector('[rowspan]')) { const bad = body.find(r => span(r) !== span(head)); if (bad) add('TBL-02', bad, `表头 ${span(head)} 列，这一行 ${span(bad)} 列`); }
  }
  for (const s of all('.wb-status')) if (!s.textContent.trim() && !s.nextElementSibling?.textContent.trim()) add('STS-01', s, '只有圆点');
  for (const p of all('.wb-panel')) {
    if (!names(p)) add('PNL-01', p, '没有名称');
    if (p.dataset.size === 'wide' && ![...p.querySelectorAll('button')].some(b => /关闭|收起/.test(label(b))) && !document.querySelector(`[data-panel-toggle="${p.id}"]`)) add('PNL-01', p, '没有关闭按钮');
  }
  for (const d of dialogs) {
    if (!names(d)) add('DLG-01', d, '没有名称');
    if (d === layer && document.hasFocus() && !d.contains(document.activeElement)) add('DLG-01', d, '焦点不在弹窗里');
  }
  const toasts = [...document.querySelectorAll('.wb-toast:not([data-leaving])')].filter(seen);
  if (toasts.length > 3) add('TST-01', toasts[0], `同时有 ${toasts.length} 条`);
  for (const t of toasts) if (!/status|alert/.test(t.getAttribute('role') ?? '')) add('TST-01', t, '没有 role="status"');

  // 实际颜色：把文字和各层底色画到画布上读出来，color-mix、oklch 这些写法也能算。
  const ctx = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true}), cache = new Map();
  const rgba = c => { if (!cache.has(c)) { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; cache.set(c, [d[0], d[1], d[2], d[3] / 255]); } return cache.get(c); };
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = c => { const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ground = el => { const stack = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== 'none') return null; const c = rgba(s.backgroundColor); if (c[3] > 0) stack.push(c); if (c[3] === 1) break; } return stack.reduceRight((b, c) => over(c, b), [255, 255, 255, 1]); };
  // 自己和上层的透明度相乘，半透明的文字按变淡后的颜色算。
  const fade = el => { let o = 1; for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
  const typed = el => el.matches('input:not([type=checkbox],[type=radio],[type=hidden],[type=color],[type=range],[type=file]),textarea') && (el.value || el.placeholder);
  for (const el of all('*')) {
    if (!(el instanceof HTMLElement) || (![...el.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && !typed(el)) || el.matches(':disabled,option,style,script') || el.closest(':disabled,[aria-disabled=true],.wb-sr-only')) continue;
    const s = getComputedStyle(el), r = el.getBoundingClientRect(), bg = ground(el), shown = fade(el);
    if (!bg || r.width <= 1 || shown === 0) continue;
    const ink = rgba(typed(el) && !el.value ? getComputedStyle(el, '::placeholder').color : s.color);
    const [x, y] = [lum(over([ink[0], ink[1], ink[2], ink[3] * shown], bg)), lum(bg)].sort((a, b) => b - a), ratio = (x + 0.05) / (y + 0.05), size = parseFloat(s.fontSize), need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < need) add('CON-01', el, `${ratio.toFixed(2)}:1，要求 ${need}:1`);
  }
  // 绝对定位的 ::before、::after 也接收点击。
  const grown = (el, r) => ['::before', '::after'].map(p => getComputedStyle(el, p)).filter(s => s.content !== 'none' && s.position === 'absolute' && s.pointerEvents !== 'none' && getComputedStyle(el).position !== 'static').reduce(([w, h], s) => [Math.max(w, parseFloat(s.width) || 0), Math.max(h, parseFloat(s.height) || 0)], [r.width, r.height]);
  if (touch) for (const el of all('button,select,textarea,input:not([type=hidden]),[role=button],[role=tab]')) {
    const hit = el.matches('[type=checkbox],[type=radio]') ? el.closest('label') ?? el : el, r = hit.getBoundingClientRect(), [w, h] = grown(hit, r);
    if (w < min - 0.1 || h < min - 0.1) add('HIT-01', el, `${+w.toFixed(1)}×${+h.toFixed(1)}`);
  }
  return out;
}
// 补上登记里的级别、预期和改法。
export const explain = list => list.map(f => { const c = CHECKS.find(x => x.id === f.rule); return {level: c.level, ...f, expected: c.what, advice: c.advice}; });
