// 版式检查（rules/9-验收.md 9.8）。qa/stress.mjs、qa/eval 和 qa/studio 用同一份，不引用 Node 模块。

// 触屏的点击区域，宽和高都要达到。0.1 是浏览器换算小数像素的误差。
export const TOUCH = 44;

// 在页面里执行，返回 [{ check, where, detail, selector }]。
export function probe({touch, min = 44}) {
  const out = [], add = (check, el, detail) => out.push({check, where: name(el), detail, selector: path(el)});
  const path = el => { const p = []; for (let e = el; e; e = e.parentElement) { if (e === document.body) { p.unshift('body'); break; } if (e.id) { p.unshift(`#${CSS.escape(e.id)}`); break; } const same = [...(e.parentElement?.children ?? [])].filter(x => x.tagName === e.tagName); p.unshift(`${e.tagName.toLowerCase()}${same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ''}`); } return p.join('>'); };
  const name = el => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList].slice(0, 2).map(c => `.${c}`).join('')}「${(el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24)}」`;
  const seen = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !el.closest('[hidden],[aria-hidden=true],.wb-sr-only'); };
  const all = [...document.body.querySelectorAll('*')].filter(el => !el.closest('svg,script,style') && seen(el));
  const page = document.documentElement;
  if (page.scrollWidth > innerWidth + 1) add('页面横向溢出', document.body, `页面宽 ${page.scrollWidth}，窗口宽 ${innerWidth}`);
  for (const el of all) {
    const s = getComputedStyle(el), own = [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim());
    const over = el.scrollWidth - el.clientWidth;
    // 单行省略的文字，本身或外层要能看到全文。
    if (own && over > 1 && /hidden|clip/.test(s.overflowX) && !/^(SELECT|INPUT|TEXTAREA)$/.test(el.tagName) && !el.closest('[title],[data-tooltip]')) add('截断后看不到全文', el, `少显示 ${over}px，没有 title`);
    // 能横向滚动的容器要写明用途（role="region" 加名称），否则是内容撑破了容器。一行高的工具条除外，里面的按钮用 Tab 能走到。
    if (over > 1 && el.clientHeight > 60 && /auto|scroll/.test(s.overflowX) && !/^(SELECT|INPUT|TEXTAREA)$/.test(el.tagName) && !(el.getAttribute('role') === 'region' && el.hasAttribute('aria-label')) && el !== page && el !== document.body) add('内容撑破容器', el, `内容宽 ${el.scrollWidth}，容器宽 ${el.clientWidth}`);
    if (own && !el.children.length) {
      // 数文字实际分成几行。元素高度不能说明折行：触屏按钮只有一行字，也有 44px 高。
      const text = el.textContent.trim(), range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Set([...range.getClientRects()].map(r => Math.round(r.top))).size;
      if (text.length >= 2 && text.length <= 4 && el.tagName !== 'TD' && lines > 1 && el.getBoundingClientRect().width < parseFloat(s.fontSize) * text.length) add('短标签被挤成竖排', el, `${text.length} 个字分成 ${lines} 行`);
    }
  }
  // 表格列被压到看不见：上面只查看得见的元素，查不到宽度为 0 的列。
  for (const c of document.querySelectorAll('td,th')) { const w = c.getBoundingClientRect().width, t = c.textContent.trim(); if (t.length > 1 && c.getClientRects().length && w < parseFloat(getComputedStyle(c).fontSize) * 1.5 && !c.closest('[hidden]') && !(c.querySelector('.wb-sr-only')?.textContent.trim() === t)) add('表格列被挤没', c, `列宽 ${Math.round(w)}px`); }
  const grown = (el, r) => ['::before', '::after'].map(p => getComputedStyle(el, p)).filter(s => s.content !== 'none' && s.position === 'absolute' && s.pointerEvents !== 'none' && getComputedStyle(el).position !== 'static').reduce(([w, h], s) => [Math.max(w, parseFloat(s.width) || 0), Math.max(h, parseFloat(s.height) || 0)], [r.width, r.height]);
  const controls = all.filter(el => el.matches('button,select,textarea,input:not([type=hidden]),[role=button],[role=tab]'));
  if (touch) for (const el of controls) {
    const hit = el.matches('input[type=checkbox],input[type=radio]') ? el.closest('label') ?? el : el, [w, h] = grown(hit, hit.getBoundingClientRect());
    if (h < min - 0.1 || w < min - 0.1) add('触屏点击区域偏小', el, `${+w.toFixed(1)}×${+h.toFixed(1)}，宽高都要 ${min}`);
  }
  for (const el of controls) {
    const next = el.nextElementSibling;
    if (!next || !controls.includes(next)) continue;
    const a = el.getBoundingClientRect(), b = next.getBoundingClientRect();
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) add('相邻控件重叠', el, `和 ${name(next)}`);
  }
  return out;
}
