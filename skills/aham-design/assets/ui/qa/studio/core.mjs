// 设计实验室的计算部分：参数、撤销重做、差异包。不操作页面，浏览器和 node 测试都能用。
import {contrast} from '../../scripts/lib/contrast.mjs';

// 改动的键：light:ink（浅色主题的颜色）、all:row（不分主题的尺寸）、attr:surface（写在根元素上的 data-surface）。

const color = (name, label) => ({name, label, kind: 'color'}), px = (name, label, min, max) => ({name, label, kind: 'px', min, max});
export const GROUPS = [
  ['颜色', [color('ink', '正文'), color('ink-2', '次要正文'), color('muted', '辅助文字'), color('canvas', '侧栏和外框'), color('bg', '内容区'), color('fill', '小元素底色'), color('blue', '焦点和当前项'), color('action', '主按钮')]],
  ['字体', [px('body', '正文字号', 12, 20), px('text-xs', '辅助字号', 12, 16), px('title', '标题字号', 16, 32), {name: 'font', label: '字体', kind: 'choice', options: [['', '当前字体'], ['system-ui, sans-serif', '系统默认']]}]],
  ['行高', [px('leading', '正文行高', 16, 32), px('row', '数据表格行', 28, 64), px('row-double', '两行内容的行', 40, 80), px('list-row', '单行列表行', 28, 64), px('control', '按钮和输入框', 28, 56)]],
  ['间距', [px('s1', '标签到值', 0, 16), px('s2', '控件之间', 4, 24), px('s4', '字段之间', 8, 40), px('s5', '字段组之间', 12, 56), px('s6', '章节之间', 16, 80), px('page-gutter', '页面边距', 8, 96)]],
  ['表面', [{name: 'surface', label: '章节分组', note: '只对采购申请有效', kind: 'attr', options: [['', '只用间距'], ['line', '细分隔线'], ['box', '有限容器']]}, color('line', '分栏线'), color('line-soft', '行间线'), px('control-radius', '控件圆角', 0, 16), px('radius', '浮层圆角', 0, 24)]],
  ['状态', [color('hover', '悬停'), color('selected', '选中和按下'), color('action-hover', '主按钮悬停'), color('action-press', '主按钮按下'), color('success', '成功'), color('warning', '警示'), color('danger', '错误'), color('faint', '禁用和图标')]],
].map(([label, params]) => ({label, params}));
export const PARAMS = GROUPS.flatMap(g => g.params);

export const keyOf = (param, theme) => (param.kind === 'attr' ? `attr:${param.name}` : param.kind === 'color' ? `${theme}:${param.name}` : `all:${param.name}`);
export const paramOf = key => { if (typeof key !== 'string') return null; const [scope, name] = key.split(':'), p = PARAMS.find(x => x.name === name); return p && keyOf(p, scope) === key && (p.kind !== 'color' || ['light', 'dark'].includes(scope)) ? p : null; };
export const baseOf = (vars, key) => (key.startsWith('attr:') ? '' : vars[key]?.value);

// 能用时返回规范写法，不能用时返回 null。
export function clean(key, value) {
  const p = paramOf(key), v = String(value ?? '').trim();
  if (!p) return null;
  if (p.kind === 'color') return /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : null;
  if (p.kind === 'px') { const m = /^(\d{1,3})(px)?$/.exec(v); return m && m[1] >= p.min && m[1] <= p.max ? `${Number(m[1])}px` : null; }
  return p.options.some(o => o[0] === v && (v || p.kind === 'attr')) ? v : null;   // 字体的空值代表基线，不能写进样式
}

// 色对（rules/2-视觉.md 2.3）按改动后的颜色重算，返回不达标的。只看颜色取值，和当前页面上有没有用到无关。
export function weakPairs(source, changes, theme) {
  const at = name => changes[`${theme}:${name}`]?.value ?? source.vars[`${theme}:${name}`].value;
  return source.pairs.map(([fg, bg, min, what]) => ({fg, bg, min, what, ratio: Math.floor(contrast(at(fg), at(bg)) * 100) / 100})).filter(p => p.ratio < p.min);
}

// 改动历史。每一步是 { 键: 取值 }，撤销和重做只移动位置。原因另存，不算一步，撤销时不会丢。
export function createHistory(vars) {
  let steps = [{}], at = 0, reasons = {};
  const now = () => steps[at];
  const push = next => { steps = [...steps.slice(0, at + 1), next]; at = steps.length - 1; };
  return {
    changes: () => Object.fromEntries(Object.entries(now()).map(([k, value]) => [k, {value, reason: reasons[k] ?? ''}])),
    set(key, value) {
      const base = baseOf(vars, key), raw = value === '' && paramOf(key)?.kind === 'choice' ? base : value, v = raw === base && paramOf(key) ? base : clean(key, raw);
      if (v === null || v === undefined) return false;
      const {[key]: old, ...rest} = now();
      if (v === (old ?? base)) return true;
      push(v === base ? rest : {...now(), [key]: v});
      return true;
    },
    reason(key, text) { if (key in now()) reasons = {...reasons, [key]: text}; },
    load(changes) { push(Object.fromEntries(Object.entries(changes).map(([k, c]) => [k, c.value]))); reasons = {...reasons, ...Object.fromEntries(Object.entries(changes).map(([k, c]) => [k, c.reason]))}; },
    undo() { if (at > 0) at--; }, redo() { if (at < steps.length - 1) at++; }, reset() { if (Object.keys(now()).length) push({}); },
    canUndo: () => at > 0, canRedo: () => at < steps.length - 1,
  };
}

// 候选版注入的样式和根元素属性。
export function apply(changes) {
  const root = '.aham-workbench.aham-workbench.aham-workbench', by = {light: [], dark: [], all: []}, attrs = {};
  for (const [key, {value}] of Object.entries(changes)) { const [scope, name] = key.split(':'); if (scope === 'attr') attrs[name] = value; else by[scope].push(`--wb-${name}:${value}`); }
  return {attrs, css: [by.all.length && `${root}{${by.all.join(';')}}`, by.light.length && `${root}[data-theme=light]{${by.light.join(';')}}`, by.dark.length && `${root}[data-theme=dark]{${by.dark.join(';')}}`].filter(Boolean).join('\n')};
}

export const FORMAT = 1;
export const missingReason = changes => Object.keys(changes).filter(k => !changes[k].reason.trim());
export function toPack({source, changes, conditions = [], checks = null, shots = [], notVerified = []}) {
  return {format: FORMAT, base: {version: source.version, digest: source.digest}, changes: Object.entries(changes).map(([key, c]) => ({key, token: source.vars[key]?.key ?? null, from: baseOf(source.vars, key), to: c.value, reason: c.reason.trim()})), conditions, checks, shots, notVerified};
}
// 导入前核对。有一处冲突就整包不导入，返回 { conflicts } 或 { changes }。
export function precheck(pack, source) {
  if (pack?.format !== FORMAT || !Array.isArray(pack.changes) || !pack.base) return {conflicts: [{key: '', why: '不是实验室导出的差异包，或格式版本不同'}]};
  const conflicts = [], changes = {};
  const other = pack.base.version !== source.version || pack.base.digest !== source.digest;
  if (!pack.changes.length) return {conflicts: [{key: '', why: '差异包里没有改动'}]};
  for (const c of pack.changes) {
    if (typeof c?.key !== 'string') { conflicts.push({key: '', why: '有一项改动没有写键名'}); continue; }
    const now = baseOf(source.vars, c.key);
    if (!paramOf(c.key) || now === undefined) conflicts.push({key: c.key, why: '现在的版本没有这个参数'});
    else if (c.from !== now) conflicts.push({key: c.key, why: `导出时基线是 ${c.from || '（未设置）'}，现在是 ${now || '（未设置）'}`});
    else if (clean(c.key, c.to) === null) conflicts.push({key: c.key, why: `取值 ${c.to} 不能用`});
    else if (c.key in changes) conflicts.push({key: c.key, why: '同一项出现两次'});
    else changes[c.key] = {value: clean(c.key, c.to), reason: String(c.reason ?? '')};
  }
  if (other) conflicts.unshift({key: '', why: `差异包基于 ${pack.base.version}（${pack.base.digest}），现在是 ${source.version}（${source.digest}）`});
  return conflicts.length ? {conflicts} : {changes};
}
