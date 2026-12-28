// 评分程序的自测：做对的参考页要全部通过，故意做坏的要被拦住。CI 运行。
//   node qa/eval/selftest.mjs
import {mkdtemp, mkdir, writeFile, copyFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from '@playwright/test';
import {inspectAll, taskSet} from './score.mjs';
import {probe, device, contextOf} from '../stress.mjs';

const {tasks} = await taskSet();
const ALL = tasks.map(t => t.id);
const STYLE = 'body{margin:8px;font:14px/1.5 sans-serif;overflow-wrap:anywhere}ul{padding:0;list-style:none}button,input{box-sizing:border-box;min-width:44px;min-height:44px;font:inherit}label{display:inline-block;min-height:44px}[hidden]{display:none!important}';
// 每种故障：加在页面最前面的脚本，和应该被拦住的题。
const CASES = [
  {name: '做对的页面', head: '', fail: []},
  {name: '不读地址参数，一直显示正常数据，四种状态也相同', head: "history.replaceState(null, '', location.pathname);", fail: ALL},
  {name: '四种状态相同，数据正常切换', head: "{ const q = new URLSearchParams(location.search); q.delete('state'); history.replaceState(null, '', `?${q}`); }", fail: ['page-states']},
  {name: '按钮和输入框没有绑定事件', head: 'EventTarget.prototype.addEventListener = () => {};', fail: ALL.filter(id => !['equipment-record', 'long-content-fix'].includes(id))},
  {name: '触屏按钮只有 43 高', head: "document.documentElement.classList.add('small');", fail: ['supplier-list', 'purchase-request', 'approval-worklist', 'customer-form', 'stock-table', 'three-variants']},
];

// 版式检查的边界：同样 1280 宽，电脑不查 44，触屏平板宽高都查；单行的高按钮不算竖排，挤成一字一行的才算。
async function probeCases() {
  const browser = await chromium.launch(), out = [];
  const button = (w, h) => `<button id="b${w}x${h}" style="box-sizing:border-box;padding:0;width:${w}px;height:${h}px">A</button>`;
  const html = `<body>${button(24, 44)} ${button(43, 48)} ${button(48, 43)} ${button(44, 44)}<p><button id="tall" style="min-height:48px;width:48px;padding:0">V2 版</button></p><div id="thin" style="width:14px">状态</div></body>`;
  try {
    for (const [name, want] of [['pc-1280', 'thin'], ['pad-1280', 'b24x44 b43x48 b48x43 thin']]) {
      const d = device(name), page = await (await browser.newContext(contextOf(d))).newPage();
      await page.setContent(html);
      const got = (await page.evaluate(probe, {touch: d.touch})).map(p => p.where.match(/#(\w+)/)?.[1]).sort().join(' ');
      if (got !== want) out.push(`${name} 应报 ${want}，实际报 ${got || '空'}`);
    }
  } finally { await browser.close(); }
  return out;
}

const root = await mkdtemp(join(tmpdir(), 'aham-eval-'));
let bad = 0;
try {
  const runs = CASES.map(async ({head, fail}, i) => {
    const dir = join(root, String(i));
    await mkdir(dir);
    await copyFile(new URL('reference.js', import.meta.url), join(dir, 'reference.js'));
    for (const id of ALL) {
      await mkdir(join(dir, id));
      await writeFile(join(dir, id, 'index.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${id}</title><style>${STYLE}.small button{min-height:43px;height:43px}</style><script>${head}</script><body><main id="app"></main><script type="module" src="../reference.js"></script></body></html>`);
    }
    return {fail, results: (await inspectAll(dir, tasks, {port: 8780 + i, wait: i ? 500 : 2000})).results};
  });
  const [layout, ...done] = await Promise.all([probeCases(), ...runs]);
  bad += layout.length;
  console.log(`${layout.length ? '✗' : '✓'} 版式检查的边界${layout.map(x => `\n    ${x}`).join('')}`);
  for (const [i, {fail, results}] of done.entries()) {
    const wrong = ALL.filter(id => !!results.get(id).problems.length !== fail.includes(id));
    bad += wrong.length;
    console.log(`${wrong.length ? '✗' : '✓'} ${CASES[i].name}：应拦住 ${fail.length} 题，实际拦住 ${ALL.filter(id => results.get(id).problems.length).length} 题`);
    for (const id of wrong) console.log(`    ${id} ${fail.includes(id) ? '没有被拦住' : `被误判：${results.get(id).problems.slice(0, 3).join('；')}`}`);
    if (process.argv.includes('--verbose')) for (const id of ALL) for (const p of results.get(id).problems.slice(0, 3)) console.log(`    ${id}  ${p}`);
  }
} finally { await rm(root, {recursive: true, force: true}); }
process.exitCode = bad ? 1 : 0;
