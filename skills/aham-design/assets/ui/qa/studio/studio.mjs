// 设计实验室：左边是当前发布的样式，右边是候选。两边共用数据、筛选、选中项和处理结果；焦点和动画各自独立。
// 只在内存里改右边的变量，结果导出成差异包，不写仓库。
import { downloadText, toast, icon, escapeHtml as esc } from '../../aham.js';
import { GROUPS, keyOf, paramOf, baseOf, createHistory, apply, toPack, precheck, missingReason, weakPairs } from './core.mjs';
import { inspectElement } from './inspect.mjs';
import { checkPage, explain } from '../rule-checks.mjs';
import { probe, TOUCH } from '../probe.mjs';

const root = document.querySelector('.st'), $ = s => root.querySelector(s), $$ = s => [...root.querySelectorAll(s)];
const SCENES = [['arrivals', '到货处理'], ['requisition', '采购申请'], ['inspection', 'Pad 点检'], ['scan', 'PDA 连续扫码'], ['board', '生产看板']];
const DEVICES = [['pc-1440', '电脑 1440×900', 1440, 900], ['pc-1280', '电脑 1280×800', 1280, 800], ['pad-1280', 'Pad 1280×800', 1280, 800, true], ['pda-480', 'PDA 480×800', 480, 800, true], ['phone-390', '手机 390×844', 390, 844, true], ['board-1920', '看板 1920×1080', 1920, 1080]];
const NATURAL = { arrivals: 'pc-1440', requisition: 'pc-1440', inspection: 'pad-1280', scan: 'pda-480', board: 'board-1920' };
const PRESETS = [['b-row-40', 'B 表格行高 40'], ['b-body-16', 'B 正文 16px'], ['c-quiet', 'C 弱底色、大章节间距']];
const cond = { scene: 'arrivals', device: 'pc-1440', theme: 'light', density: 'standard', data: 'normal', fail: false, mode: 'both', zoom: 'fit' };
const narrow = matchMedia('(max-width:1100px)');
let source, history, views = [], picking = false, picked = null, latest = null, timer = 0, run = 0;

const deviceOf = () => { const [id, label, width, height, touch = false] = DEVICES.find(d => d[0] === cond.device); return { id, label, width, height, touch }; };
const inFrame = (view, fn, arg) => view.win.eval(`(${fn})`)(arg);
const frameRoot = view => view.doc?.querySelector('.aham-workbench');

// ── 画布 ──
async function build() {
  const id = ++run, d = deviceOf(), url = `../../examples/${cond.scene}.html?data=${cond.data}${cond.fail ? '&fail=once' : ''}`;
  // 换掉整个 iframe，样例页里没保存的内容不会弹出离开提示。
  $('#stage').innerHTML = [['base', '基线', `${source.version} 发布版`], ['next', '候选', '']].map(([side, label, note]) => `<section class="st-view" data-side="${side}" aria-label="${label}"><p><b>${label}</b><span>${note}</span></p><div class="st-box"><iframe title="${label}" width="${d.width}" height="${d.height}"></iframe></div></section>`).join('');
  picked = null; showPicked();
  const next = $$('.st-view').map(el => ({ side: el.dataset.side, el, frame: el.querySelector('iframe') }));
  await Promise.all(next.map(v => new Promise(done => { v.frame.addEventListener('load', done, { once: true }); v.frame.src = url; })));
  if (id !== run) return;
  views = next;
  for (const v of views) {
    v.win = v.frame.contentWindow; v.doc = v.frame.contentDocument;
    const r = frameRoot(v);
    if (!r) continue;
    v.style = v.doc.head.appendChild(v.doc.createElement('style'));
    v.mark = v.doc.head.appendChild(v.doc.createElement('style'));
    r.dataset.theme = cond.theme;
    r.addEventListener('aham:change', () => { const other = views.find(o => o !== v), to = other && frameRoot(other)?.sceneState; if (to && r.sceneState) to.set(r.sceneState.get()); check(); });
    v.doc.addEventListener('click', e => onFrameClick(v, e), true);
    // 在画布里切换主题，两边一起换。
    new v.win.MutationObserver(() => { const t = r.dataset.theme; if (views === next && ['light', 'dark'].includes(t) && t !== cond.theme) { cond.theme = t; $('#theme').value = t; changed(); } }).observe(r, { attributeFilter: ['data-theme'] });
  }
  paint(); layout();
}
function onFrameClick(v, e) {
  if (picking) { e.preventDefault(); e.stopPropagation(); picking = false; picked = { side: v.side, path: pathOf(e.target) }; showPicked(); buttons(); return; }
  if (e.target.closest?.('a[href]')) e.preventDefault();   // 画布里不跳到别的样例页
}
function pathOf(el) {
  const parts = [];
  for (let e = el; e; e = e.parentElement) {
    if (e === el.ownerDocument.body) { parts.unshift('body'); break; }
    if (e.id) { parts.unshift(`#${CSS.escape(e.id)}`); break; }
    const same = [...(e.parentElement?.children ?? [])].filter(x => x.tagName === e.tagName);
    parts.unshift(`${e.localName}${same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ''}`);
  }
  return parts.join('>');
}
function layout() {
  const mode = narrow.matches && cond.mode === 'both' ? 'next' : cond.mode, d = deviceOf(), stage = $('#stage'), n = mode === 'both' ? 2 : 1;
  const room = (stage.clientWidth - 32 - (n - 1) * 16) / n, scale = cond.zoom === 'fit' ? Math.min(1, room / d.width) : Number(cond.zoom);
  for (const el of $$('.st-view')) {
    el.hidden = mode !== 'both' && el.dataset.side !== mode;
    const box = el.querySelector('.st-box');
    box.style.width = `${d.width * scale}px`; box.style.height = `${d.height * scale}px`;
    el.querySelector('iframe').style.transform = `scale(${scale})`;
    if (el.dataset.side === 'next') el.querySelector('p span').textContent = `${Object.keys(history.changes()).length} 项改动，显示 ${Math.round(scale * 100)}%`;
  }
  $$('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode));
}
// 两边写同样的主题和密度，只有候选写改动。
function paint() {
  const { css, attrs } = apply(history.changes());
  for (const v of views) {
    const r = frameRoot(v);
    if (!r) continue;
    r.dataset.theme = cond.theme;
    v.doc.querySelectorAll('.wb-list').forEach(l => { l.dataset.listDensity = cond.density; });
    v.style.textContent = v.side === 'next' ? css : '';
    if (v.side === 'next' && attrs.surface) r.dataset.surface = attrs.surface; else delete r.dataset.surface;
  }
  layout(); check(); showPicked();
}

// ── 检查 ──
function measure(d) {
  const rows = [...document.querySelectorAll('tr[data-id],tr[data-row],tr[data-line],li:has(>button[data-open]),li[data-code]')].filter(r => { const b = r.getBoundingClientRect(); return b.height && b.top >= 0 && b.bottom <= innerHeight; }).length;
  const first = [...document.querySelectorAll('[data-task-region] :is(button,input,select,textarea):not(:disabled)')].find(e => e.getClientRects().length);
  return { rows, entry: first ? Math.round(first.getBoundingClientRect().top) : null, coarse: matchMedia('(pointer:coarse)').matches, shopFloor: Boolean(document.querySelector('.is-field,.is-hand')), overflow: document.documentElement.scrollWidth > innerWidth + 1 };
}
function check() { clearTimeout(timer); timer = setTimeout(checkNow, 300); }
function checkNow() {
  const d = deviceOf(), result = {};
  for (const v of views) {
    try {
      const m = inFrame(v, measure), touch = d.touch && (m.coarse || m.shopFloor), arg = { touch, min: TOUCH };
      const list = [...explain(inFrame(v, checkPage, arg)), ...inFrame(v, probe, arg).map(p => ({ rule: p.check, level: 'important', selector: p.selector, where: p.where, actual: p.detail, expected: '没有这个问题', advice: '见 rules/9-验收.md 9.8' }))];
      result[v.side] = { ...m, findings: list };
    } catch (e) { result[v.side] = { error: e.message }; }
  }
  const bad = theme => weakPairs(source, history.changes(), theme).map(p => ({ theme, ...p }));
  latest = { pairs: [...bad('light'), ...bad('dark')], conditions: { scene: cond.scene, device: cond.device, theme: cond.theme, density: cond.density, data: cond.data }, ...result };
  showChecks(d);
}
const notVerified = d => ['真机显示和操作', '其他系统的字体和换行', ...(d.touch && !latest?.next?.coarse && !latest?.next?.shopFloor ? ['触屏样式和点击区域（实验室里没有触屏，用 qa/studio/shots.mjs 查）'] : [])];
function showChecks(d) {
  const { base, next } = latest, LEVEL = { block: '阻断', important: '重要', advice: '建议', review: '人工核查' };
  if (!base || !next || base.error || next.error) { $('#summary').textContent = `未验证：检查没有运行成功（${base?.error ?? next?.error ?? '画布没有加载'}）`; $('#metrics').innerHTML = ''; $('#pairs').innerHTML = ''; $('#findings').innerHTML = ''; return; }
  const old = new Set(base.findings.map(f => `${f.rule}|${f.selector}`)), fresh = next.findings.filter(f => !old.has(`${f.rule}|${f.selector}`)).length;
  $('#summary').textContent = `候选 ${next.findings.length} 项，其中新增 ${fresh} 项；基线 ${base.findings.length} 项。未验证：${notVerified(d).join('、')}`;
  const n = (v, f) => (v.findings.filter(f).length), row = (label, get) => `<tr><th scope="row">${label}</th><td>${get(base)}</td><td>${get(next)}</td></tr>`;
  $('#metrics').innerHTML = `<table><thead><tr><th scope="col">项目</th><th scope="col">基线</th><th scope="col">候选</th></tr></thead><tbody>${row('首屏完整可见的行', v => v.rows)}${row('第一个可操作控件距顶部', v => (v.entry === null ? '–' : `${v.entry}px`))}${row('对比度不足', v => n(v, f => f.rule === 'CON-01'))}<tr><th scope="row">颜色配对不达标</th><td>0 / ${source.pairs.length * 2}</td><td>${latest.pairs.length} / ${source.pairs.length * 2}</td></tr>${row('溢出和截断', v => n(v, f => /溢出|截断|撑破|竖排|重叠/.test(f.rule)))}${row('点击区域偏小', v => (d.touch && !v.coarse && !v.shopFloor ? '未验证' : d.touch ? n(v, f => /HIT|点击/.test(f.rule)) : '不适用'))}</tbody></table>`;
  const where = `${SCENES.find(s => s[0] === cond.scene)[1]} · ${d.label} · ${cond.theme === 'dark' ? '深色' : '浅色'} · ${{ normal: '常规', stress: '极端', empty: '空' }[cond.data]}数据`;
  $('#pairs').innerHTML = latest.pairs.map(p => `<li>${p.theme === 'dark' ? '深色' : '浅色'}，${esc(p.what)}：${p.fg} / ${p.bg} 是 ${p.ratio}，要求 ${p.min}</li>`).join('');
  $('#findings').innerHTML = next.findings.slice(0, 60).map((f, i) => `<li><button type="button" data-finding="${i}"><span class="wb-status" data-tone="${{ block: 'danger', important: 'warning' }[f.level] ?? 'info'}"><b></b><span>${LEVEL[f.level]}</span></span><span>${esc(f.rule)}</span><span>${esc(f.where)}：${esc(f.actual)}</span><small>${where}${old.has(`${f.rule}|${f.selector}`) ? '，基线也有' : ''}</small></button></li>`).join('') || '<li>没有发现问题</li>';
}
function highlight(view, path) {
  const el = view.doc.querySelector(path);
  view.mark.textContent = el ? `${path}{outline:3px solid var(--wb-danger)!important;outline-offset:2px!important}` : '';
  el?.scrollIntoView({ block: 'center', inline: 'nearest' });
}

// ── 参数和改动 ──
function params() {
  const changes = history.changes(), open = new Set($$('#params details[open]').map(d => d.dataset.group));
  $('#params').innerHTML = GROUPS.map((g, i) => `<details data-group="${g.label}"${open.has(g.label) || (!open.size && i === 0) ? ' open' : ''}><summary>${g.label}${g.params.some(p => keyOf(p, cond.theme) in changes) ? '（有改动）' : ''}</summary>${g.params.map(p => {
    const key = keyOf(p, cond.theme), now = changes[key]?.value ?? baseOf(source.vars, key) ?? '', from = source.vars[key];
    const input = p.kind === 'color' ? `<span class="st-pair"><input type="color" data-key="${key}" value="${now}" aria-label="${p.label}取色"><input class="wb-field sm wb-code" data-key="${key}" value="${now}" aria-label="${p.label}"></span>`
      : p.kind === 'px' ? `<input class="wb-field sm" type="number" data-key="${key}" value="${parseInt(now, 10)}" min="${p.min}" max="${p.max}" aria-label="${p.label}（px）">`
        : `<select class="wb-field sm" data-key="${key}" aria-label="${p.label}">${p.options.map(([v, l]) => `<option value="${esc(v)}"${(changes[key]?.value ?? '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    return `<div class="st-param"${key in changes ? ' data-changed' : ''}><span>${p.label}<small>${from ? from.key : `data-${p.name}`}${p.note ? `，${p.note}` : ''}</small></span>${input}</div>`;
  }).join('')}</details>`).join('');
}
const labelOf = key => `${paramOf(key).label}${key.startsWith('dark:') ? '（深色）' : ''}`;
function changeList() {
  const c = history.changes(), keys = Object.keys(c);
  $('#changes').innerHTML = keys.length ? keys.map(k => `<div class="st-change"><header><span>${labelOf(k)}</span><button type="button" class="wb-icon-btn" data-drop="${k}" aria-label="去掉改动：${labelOf(k)}">${icon('close')}</button></header><code>${esc(baseOf(source.vars, k) || '（未设置）')} → ${esc(c[k].value || '（未设置）')}</code><input class="wb-field sm" data-reason="${k}" value="${esc(c[k].reason)}" placeholder="为什么改" aria-label="${labelOf(k)}的原因" maxlength="200"></div>`).join('') : '<p class="wb-meta">还没有改动，候选和基线相同。</p>';
}
function buttons() { $('#undo').disabled = !history.canUndo(); $('#redo').disabled = !history.canRedo(); $('#reset').disabled = !Object.keys(history.changes()).length; $('#pick').setAttribute('aria-pressed', picking); }
function changed() {
  const el = document.activeElement, token = el?.dataset?.key ? `[data-key="${el.dataset.key}"][type="${el.type}"],[data-key="${el.dataset.key}"]` : null;
  params(); changeList(); buttons(); paint();
  if (token) $(token)?.focus({ preventScroll: true });
}
function set(key, value) {
  if (!history.set(key, value)) { const p = paramOf(key); say('danger', `${p.label}没有改`, [p.kind === 'px' ? `填 ${p.min} 到 ${p.max} 的整数` : '颜色写成 #RRGGBB']); params(); return; }
  say(); changed();
}
function showPicked() {
  const box = $('#picked');
  box.hidden = !picked;
  if (!picked) return;
  const v = views.find(x => x.side === picked.side), changes = history.changes();
  const list = v ? inFrame(v, inspectElement, picked.path) : [];
  const chain = name => {
    const key = [`${cond.theme}:${name}`, `all:${name}`].find(k => source.vars[k]);
    if (!key) return `--wb-${name}（页面运行时设置）`;
    const c = v.side === 'next' ? changes[key] : null;
    return `${c ? `候选改为 ${c.value}，覆盖 ` : ''}--wb-${name} → ${source.vars[key].chain.join(' → ')} = ${source.vars[key].value}`;
  };
  $('#picked-body').innerHTML = list.length ? `<p class="wb-meta">${picked.side === 'next' ? '候选' : '基线'} · <code>${esc(picked.path)}</code></p><dl class="st-picked">${list.map(p => `<dt>${p.label}：${esc(p.value)}</dt><dd>${p.vars.length ? p.vars.map(x => esc(chain(x))).join('<br>') : '固定值，不来自变量'}<br><code>${esc(p.selector)}</code></dd>`).join('')}</dl>` : '<p class="wb-meta">元素已经不在页面上，重新选取。</p>';
}
function say(tone, title, items = []) { $('#message').innerHTML = title ? `<div class="wb-strip" data-tone="${tone}" role="alert">${icon(tone === 'danger' ? 'error' : 'info')}<div class="wb-grow">${esc(title)}${items.length ? `<ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}</div></div>` : ''; }
function importPack(pack) {
  const r = precheck(pack, source);
  if (r.conflicts) { say('danger', '没有导入，一项都没有改', r.conflicts.map(c => `${c.key ? `${paramOf(c.key)?.label ?? c.key}：` : ''}${c.why}`)); return false; }
  history.load(r.changes); say(); changed(); toast(`已导入 ${Object.keys(r.changes).length} 项改动`);
  return true;
}
function exportPack() {
  const c = history.changes(), lost = missingReason(c);
  if (!Object.keys(c).length) { say('info', '没有改动，不用导出'); return; }
  if (lost.length) { say('danger', `还有 ${lost.length} 项没写原因`, lost.map(labelOf)); $(`[data-reason="${lost[0]}"]`).focus(); return; }
  checkNow();
  const brief = s => (s.error ? { status: '未验证', error: s.error } : { rows: s.rows, findings: s.findings.map(({ rule, level, selector, actual }) => ({ rule, level, selector, actual })) });
  const pack = toPack({ source, changes: c, conditions: [latest.conditions], checks: { base: brief(latest.base), next: brief(latest.next), pairs: latest.pairs }, notVerified: [...notVerified(deviceOf()), '截图（用 qa/studio/shots.mjs 生成）'] });
  downloadText(`aham-${source.version}-diff.json`, `${JSON.stringify(pack, null, 2)}\n`, 'application/json');
  say();
}

const fill = (id, list) => { $(id).insertAdjacentHTML('beforeend', list.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')); };
async function start() {
  try { const r = await fetch('vars.json'); if (!r.ok) throw new Error(`HTTP ${r.status}`); source = await r.json(); }
  catch (e) { $('#stage').innerHTML = `<div class="wb-empty" role="alert"><strong>未验证：没有读到取值清单</strong><p>用 npm run lab 启动，不能直接打开文件（${esc(e.message)}）。</p></div>`; return; }
  history = createHistory(source.vars);
  fill('#scene', SCENES); fill('#device', DEVICES); fill('#preset', PRESETS);
  for (const k of ['scene', 'device', 'theme', 'density', 'data']) $(`#${k}`).addEventListener('change', e => {
    cond[k] = e.target.value;
    if (k === 'scene') { cond.device = NATURAL[cond.scene]; $('#device').value = cond.device; }
    if (k === 'theme') changed(); else if (k === 'density') paint(); else build();
  });
  $('#device').value = cond.device;
  $('#fail').addEventListener('change', e => { cond.fail = e.target.checked; build(); });
  $('#zoom').addEventListener('change', e => { cond.zoom = e.target.value; layout(); });
  $('#mode').addEventListener('click', e => { const m = e.target.dataset.mode; if (m) { cond.mode = m; layout(); } });
  $('#restart').addEventListener('click', () => { try { Object.keys(localStorage).filter(k => k.startsWith('aham-ui:inspection-drafts:')).forEach(k => localStorage.removeItem(k)); } catch { /* 没有存储 */ } build(); });
  $('#undo').addEventListener('click', () => { history.undo(); changed(); });
  $('#redo').addEventListener('click', () => { history.redo(); changed(); });
  $('#reset').addEventListener('click', () => { history.reset(); changed(); });
  $('#pick').addEventListener('click', () => { picking = !picking; buttons(); });
  $('#params').addEventListener('change', e => { if (e.target.dataset.key) set(e.target.dataset.key, e.target.value); });
  $('#changes').addEventListener('change', e => { if (e.target.dataset.reason) history.reason(e.target.dataset.reason, e.target.value); });
  $('#changes').addEventListener('click', e => { const b = e.target.closest('[data-drop]'); if (b) set(b.dataset.drop, baseOf(source.vars, b.dataset.drop)); });
  $('#preset').addEventListener('change', async e => { const id = e.target.value; e.target.value = ''; if (id) try { importPack(await (await fetch(`presets/${id}.json`)).json()); } catch { say('danger', '方案没有读到'); } });
  $('#import').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; let pack = null; try { pack = JSON.parse(await f.text()); } catch { /* precheck 会说明 */ } importPack(pack); });
  $('#export').addEventListener('click', exportPack);
  $('#findings').addEventListener('click', e => { const b = e.target.closest('[data-finding]'); if (b) { if (cond.mode === 'base') { cond.mode = 'next'; layout(); } highlight(views.find(v => v.side === 'next'), latest.next.findings[b.dataset.finding].selector); } });
  narrow.addEventListener('change', layout); addEventListener('resize', layout);
  params(); changeList(); buttons();
  await build();
  root.dataset.ready = '';
}
start();
