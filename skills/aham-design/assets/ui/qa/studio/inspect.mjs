// 在样例页里执行：找出一个元素的样式值由哪条规则、哪个变量决定。只读样式表，不改页面。
// 返回 [{ prop, label, value, selector, vars }]；算不出来源的 vars 为空、selector 写 null。
export function inspectElement(path) {
  const el = document.querySelector(path);
  if (!el) return [];
  const PROPS = [['color', '文字颜色', true], ['background-color', '底色'], ['font-size', '字号', true], ['line-height', '行高', true], ['height', '高度'], ['min-height', '最小高度'], ['padding-inline-start', '左内边距'], ['padding-block-start', '上内边距'], ['row-gap', '间隔'], ['border-top-left-radius', '圆角'], ['border-bottom-color', '下边线']];
  const SHORT = {'background-color': ['background'], 'font-size': ['font'], 'line-height': ['font'], 'padding-inline-start': ['padding-inline', 'padding-left', 'padding'], 'padding-block-start': ['padding-block', 'padding-top', 'padding'], 'row-gap': ['gap'], 'border-top-left-radius': ['border-start-start-radius', 'border-radius'], 'border-bottom-color': ['border-bottom', 'border-block-end', 'border-color', 'border']};
  // 选择器的优先级；:where() 算 0，:is()、:not()、:has() 取里面最高的。
  const split = t => { const out = []; let d = 0, cur = ''; for (const c of t) { if ('(['.includes(c)) d++; if (')]'.includes(c)) d--; if (c === ',' && !d) { out.push(cur); cur = ''; } else cur += c; } return [...out, cur]; };
  const weight = sel => {
    let score = 0, rest = '';
    for (let i = 0; i < sel.length; i++) {
      const m = /^:(where|is|not|has)\(/.exec(sel.slice(i));
      if (!m) { rest += sel[i]; continue; }
      let d = 1, j = i + m[0].length; for (; j < sel.length && d; j++) d += sel[j] === '(' ? 1 : sel[j] === ')' ? -1 : 0;
      if (m[1] !== 'where') score += Math.max(...split(sel.slice(i + m[0].length, j - 1)).map(weight));
      i = j - 1; rest += ' ';
    }
    const n = re => { let c = 0; rest = rest.replace(re, () => { c++; return ' '; }); return c; };
    const attr = n(/\[[^\]]*\]/g), pe = n(/::[\w-]+/g), id = n(/#[\w-]+/g), cls = n(/\.[\w-]+/g), pc = n(/:[\w-]+(\([^)]*\))?/g), tag = n(/[a-z][\w-]*/gi);
    return score + id * 1e6 + (cls + attr + pc) * 1e3 + tag + pe;
  };
  const rules = [];
  const walk = list => { for (const r of list) { if (r.selectorText && r.style) rules.push(r); else if (r.cssRules && (r.media ? matchMedia(r.media.mediaText).matches : !/^@(keyframes|starting-style|container)/.test(r.cssText))) walk(r.cssRules); } };
  for (const s of document.styleSheets) try { walk(s.cssRules); } catch { /* 读不到的样式表 */ }
  const find = (e, prop) => {
    let best = null;
    rules.forEach((r, order) => {
      const name = [prop, ...(SHORT[prop] ?? [])].find(p => r.style.getPropertyValue(p)), value = name && r.style.getPropertyValue(name);
      if (!value) return;
      for (const sel of split(r.selectorText)) {
        let hit = false; try { hit = !/::/.test(sel) && e.matches(sel); } catch { /* 浏览器不认识的选择器 */ }
        if (hit) { const w = weight(sel); if (!best || w > best.w || (w === best.w && order > best.order)) best = {w, order, value, name, selector: sel.trim()}; }
      }
    });
    const own = [prop, ...(SHORT[prop] ?? [])].map(p => e.style.getPropertyValue(p)).find(Boolean);
    return own ? {value: own, selector: 'style=""'} : best;
  };
  return PROPS.flatMap(([prop, label, inherits]) => {
    const value = getComputedStyle(el).getPropertyValue(prop);
    let from = null;
    for (let e = el; e; e = inherits ? e.parentElement : null) { const f = find(e, prop); if (f && f.value !== 'inherit') { from = f; break; } }
    if (!from && /^(0px|normal|auto|none|rgba\(0, 0, 0, 0\))$/.test(value)) return [];
    // font 简写里只留和这一项有关的部分。
    const font = from && /^(font-size|line-height)$/.test(prop) && /(var\([^)]*\)|\S+)\s*\/\s*(var\([^)]*\)|\S+)/.exec(from.value);
    if (font) from = {...from, value: font[prop === 'font-size' ? 1 : 2]};
    // padding 简写按位置取：第一个是上下，第二个是左右。
    const pad = from && /^padding-(inline|block)-start$/.exec(prop), parts = pad && from.value.match(/(?:[\w-]+\([^()]*(?:\([^()]*\)[^()]*)*\)|\S)+/g);
    if (parts?.length > 1 && from.name === 'padding') from = {...from, value: pad[1] === 'block' ? parts[0] : parts[3] ?? parts[1]};
    const vars = from ? [...from.value.matchAll(/var\(--wb-([\w-]+)/g)].map(m => m[1]) : [];
    return from ? [{prop, label, value, selector: from.selector, vars}] : [];
  });
}
