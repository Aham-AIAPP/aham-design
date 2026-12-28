// 设计实验室和规则检查的浏览器测试：node qa/run-studio.mjs [--browser chromium,webkit]
//   实验室：两个场景、改 3 项撤销 1 项、导出再导入只剩 2 项、冲突的包不导入、恢复后和基线相同、断外网
//   规则检查：每条检查各有一个应当报错的反例和一个不应报错的正例
import {spawn} from 'node:child_process';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import * as playwright from '@playwright/test';
import {CHECKS, checkPage, explain} from './rule-checks.mjs';

const {values: opt} = parseArgs({options: {browser: {type: 'string', default: 'chromium,webkit'}, port: {type: 'string', default: '8776'}}});
const base = `http://127.0.0.1:${opt.port}`;
const server = spawn(process.execPath, [fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url))], {env: {...process.env, PORT: opt.port}, stdio: 'pipe'});
await new Promise((ok, fail) => { server.stdout.once('data', ok); server.once('error', fail); server.once('exit', code => fail(new Error(`server ${code}`))); });

// [编号, 应报错的写法, 不应报错的写法, 选项]
const region = (name, html) => `<section data-task-region="${name}">${html}</section>`, primary = '<button class="wb-btn primary">提交</button>';
export const CASES = [
  ['BTN-01', region('审批', primary + primary), region('甲', primary) + region('乙', primary)],
  ['BTN-01', `<form>${primary}${primary}</form>`, `<form>${primary}</form><form>${primary}</form>`],
  ['BTN-01', region('审批', primary + primary), region('审批', `${primary}<button class="wb-btn primary" hidden>通过</button><button class="wb-btn primary" style="display:none">通过</button>`)],
  // 弹窗打开时只算弹窗里的。
  ['BTN-01', `<dialog data-open aria-label="确认">${primary}${primary}</dialog>`, `${region('列表', primary)}<dialog data-open aria-label="确认">${primary}</dialog>`],
  ['BTN-02', '<button class="wb-btn"><svg aria-hidden="true"></svg></button>', '<button class="wb-btn" aria-label="关闭"><svg aria-hidden="true"></svg></button>'],
  ['BTN-02', '<button class="wb-btn"><img alt="" src="data:,"></button>', '<button class="wb-btn"><img alt="打印" src="data:,"></button>'],
  ['FLD-01', '<label><select class="wb-field"><option>生产一部</option></select></label>', '<input type="submit" value="提交"><input class="wb-field" title="数量">'],
  ['FLD-01', '<input class="wb-field" placeholder="数量">', '<label>数量<input class="wb-field"></label>'],
  ['FLD-02', '<label>数量<input class="wb-field" aria-invalid="true"></label>', '<label>数量<input class="wb-field" aria-invalid="true" aria-describedby="why"></label><p id="why">填大于 0 的整数</p>'],
  ['FLT-01', '<div class="wb-chip"><span>阶段</span></div>', '<div class="wb-chip" role="group" aria-label="阶段 是 采购"><span>阶段</span><button class="wb-chip-remove" aria-label="移除筛选：阶段"></button></div>'],
  ['TBL-01', '<table class="wb-table"><thead><tr><th>名称</th></tr></thead><tbody><tr><td>甲</td></tr></tbody></table>', '<table class="wb-table"><thead><tr><th scope="col">名称</th></tr></thead><tbody><tr><td>甲</td></tr></tbody></table>'],
  ['TBL-02', '<table class="wb-table"><thead><tr><th scope="col">甲</th><th scope="col">乙</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>', '<table class="wb-table"><thead><tr><th scope="col">甲</th><th scope="col">乙</th></tr></thead><tbody><tr><td colspan="2">没有数据</td></tr></tbody></table>'],
  ['STS-01', '<span class="wb-status" data-tone="danger"><b></b></span>', '<span class="wb-status" data-tone="danger"><b></b><span>晚 6 天</span></span>'],
  ['PNL-01', '<aside class="wb-panel" data-size="wide" aria-label="详情">内容</aside>', '<aside class="wb-panel" data-size="wide" aria-label="详情">内容<button aria-label="关闭详情">×</button></aside>'],
  ['DLG-01', '<dialog data-open><p>删除？</p><button>删除</button></dialog>', '<dialog data-open aria-label="删除记录"><button>删除</button></dialog>'],
  ['TST-01', '<div class="wb-toast"><span>已保存</span></div>', '<div class="wb-toast" role="status"><span>已保存</span></div>'],
  ['CON-01', '<p style="color:#9B9B9B">三级灰文字</p>', '<p style="color:#5D6675">辅助文字</p><button class="wb-btn" disabled>不可用</button>'],
  ['CON-01', '<p style="color:#5D6675;opacity:.5">半透明</p>', '<label>名称<input class="wb-field" value="泵" placeholder="名称"></label>'],
  ['CON-01', '<label>名称<input class="wb-field" value="泵" style="color:#B0B0B0"></label>', '<label>名称<input class="wb-field" placeholder="名称"></label>'],
  ['HIT-01', '<button class="wb-btn" style="width:20px;min-width:0;height:20px;min-height:0">存</button>', '<style>.grow{position:relative}.grow::after{content:"";position:absolute;inset:-14px}</style><button class="wb-btn grow" style="width:20px;min-width:0;height:20px;min-height:0">存</button>', {touch: true}],
  ['HIT-01', '<button class="wb-btn" style="width:43px;height:48px;min-height:0">存</button>', '<button class="wb-btn" style="width:48px;height:48px">存</button>', {touch: true}],
];

async function rules(browser) {
  const page = await browser.newPage();
  await page.goto(`${base}/qa/browser.html`);
  const run = async (html, options) => {
    await page.evaluate(h => { document.body.innerHTML = `<div class="aham-workbench wb-bare" data-theme="light">${h}</div>`; document.querySelectorAll('dialog[data-open]').forEach(d => d.showModal()); }, html);
    return explain(await page.evaluate(checkPage, options ?? {}));
  };
  for (const [id, bad, good, options] of CASES) {
    const hit = (await run(bad, options)).filter(f => f.rule === id && f.level !== 'review');
    assert(hit.length, `${id} 没有拦住反例：${bad.slice(0, 80)}`);
    assert(hit.every(f => f.selector && f.actual && f.expected && f.advice && f.where), `${id} 的结果缺字段`);
    assert.deepEqual((await run(good, options)).filter(f => f.rule === id), [], `${id} 误报：${good.slice(0, 80)}`);
  }
  // 没有标任务区域：只提示人工核查，不判失败。
  const loose = await run(primary + primary);
  assert.deepEqual(loose.map(f => [f.rule, f.level]), [['BTN-01', 'review']]);
  assert.deepEqual(CHECKS.map(c => c.id).filter(id => !CASES.some(c => c[0] === id)), [], '有检查没有反例');
  await page.close();
}

async function studio(browser, engine) {
  const dir = await mkdtemp(join(tmpdir(), 'aham-studio-')), context = await browser.newContext({viewport: {width: 1680, height: 1000}, locale: 'zh-CN', reducedMotion: 'reduce', acceptDownloads: true}), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(engine === 'webkit' ? 40_000 : 15_000);
  page.on('pageerror', e => errors.push(e.message));
  await context.route(u => !u.href.startsWith(base), r => { errors.push(`请求了外部地址 ${r.request().url()}`); return r.abort(); });
  const open = async () => { await page.goto(`${base}/qa/studio/`); await page.locator('.st[data-ready]').waitFor(); };
  const side = s => page.frameLocator(`[data-side=${s}] iframe`), css = (s, name) => side(s).locator('.aham-workbench').evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);
  const values = s => side(s).locator('.aham-workbench').evaluate(el => { const c = getComputedStyle(el); return [...['ink', 'canvas', 'row', 'body', 's6', 'line', 'control-radius', 'action'].map(n => c.getPropertyValue(`--wb-${n}`).trim()), el.dataset.surface ?? '', el.dataset.theme]; });
  const field = async (group, key, value) => { const d = page.locator(`details[data-group=${group}]`); if (!(await d.evaluate(x => x.open))) await d.locator('summary').click(); await d.locator(`.wb-field[data-key="${key}"]`).fill(value); await page.keyboard.press('Enter'); await page.keyboard.press('Tab'); };
  try {
    await open();
    assert.deepEqual(await values('base'), await values('next'), '打开时两边相同');
    // 数据、筛选和选中项共用，焦点不共用。
    await side('base').locator('[data-view=late]').click();
    await side('base').locator('[data-select="3"]').check();
    assert.equal(await side('next').locator('[data-view=late]').getAttribute('aria-pressed'), 'true');
    assert(await side('next').locator('[data-select="3"]').isChecked());
    assert.equal(await page.evaluate(() => document.activeElement.title), '基线');
    // 改 3 项，撤销 1 项。
    await field('颜色', 'light:canvas', '#F1F3F7');
    await field('行高', 'all:row', '40');
    await field('字体', 'all:body', '16');
    assert.deepEqual([await css('next', '--wb-canvas'), await css('next', '--wb-row'), await css('next', '--wb-body')], ['#F1F3F7', '40px', '16px']);
    assert.equal(await css('base', '--wb-row'), '36px', '基线不变');
    await page.locator('#undo').click();
    assert.equal(await css('next', '--wb-body'), '14px');
    await page.locator('#redo').click(); assert.equal(await css('next', '--wb-body'), '16px');
    await page.locator('#undo').click();
    // 来源：选中一格，写出变量、键名和候选的覆盖。
    await page.locator('#pick').click();
    await side('next').locator('tr[data-id] td').nth(3).click();
    const picked = await page.locator('#picked-body').innerText();
    assert.match(picked, /高度：\d+px[\s\S]*候选改为 40px，覆盖 --wb-row → layout\.ui\.size\.row = 36px/);
    assert.match(picked, /左内边距：8px\s+--wb-s2/);
    assert.doesNotMatch(picked, /上内边距：0px\s+--wb-s2/);
    // 取值不能用时不写入。
    await field('行高', 'all:row', '999');
    assert.match(await page.locator('#message').innerText(), /填 28 到 64 的整数/);
    assert.equal(await css('next', '--wb-row'), '40px');
    // 没写原因不能导出。
    await page.locator('#export').click();
    assert.match(await page.locator('#message').innerText(), /还有 2 项没写原因/);
    for (const key of ['light:canvas', 'all:row']) await page.locator(`[data-reason="${key}"]`).fill('试验');
    await page.keyboard.press('Tab');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export').click()]), file = join(dir, 'pack.json');
    await download.saveAs(file);
    const pack = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(pack.changes.map(c => [c.key, c.token, c.from, c.to, c.reason]).sort(), [['all:row', 'layout.ui.size.row', '36px', '40px', '试验'], ['light:canvas', 'color.gray.4', '#E8EBF0', '#F1F3F7', '试验']]);
    assert.equal(pack.conditions[0].scene, 'arrivals');
    assert(pack.checks.next.rows > 0 && pack.notVerified.length);
    // 恢复初始值后和基线相同，像素也相同。
    await page.locator('#reset').click();
    assert.deepEqual(await values('next'), await values('base'));
    // 重新打开，换第二个场景，导入只复现 2 项。
    await open();
    await page.locator('#scene').selectOption('requisition');
    await side('next').locator('tr[data-row]').first().waitFor();
    await page.locator('#file').setInputFiles(file);
    await page.locator('.st-change').nth(1).waitFor();
    assert.equal(await page.locator('.st-change').count(), 2);
    assert.deepEqual([await css('next', '--wb-canvas'), await css('next', '--wb-row'), await css('next', '--wb-body')], ['#F1F3F7', '40px', '14px']);
    // 冲突的包：一项都不写。
    await page.locator('#reset').click();
    const stale = join(dir, 'stale.json');
    await writeFile(stale, JSON.stringify({...pack, base: {version: '1.2.0', digest: 'old'}, changes: [pack.changes[0], {...pack.changes[1], from: '#000000'}]}));
    await page.locator('#file').setInputFiles(stale);
    await page.locator('#message', {hasText: '没有导入'}).waitFor();
    assert.match(await page.locator('#message').innerText(), /1\.2\.0[\s\S]*导出时基线是 #000000/);
    assert.equal(await page.locator('.st-change').count(), 0);
    assert.deepEqual(await values('next'), await values('base'));
    // 自带的三个方案对当前版本都能载入。
    for (const id of ['b-row-40', 'b-body-16', 'c-quiet']) { await page.locator('#preset').selectOption(id); await page.locator('.st-change').first().waitFor(); assert.equal(await page.locator('#message > *').count(), 0, id); await page.locator('#reset').click(); }
    // 故意做坏的颜色：检查列出问题，点击定位到候选里的元素。
    await field('颜色', 'light:muted', '#B0B0B0');
    await page.locator('#findings', {hasText: 'CON-01'}).waitFor();
    assert.match(await page.locator('#pairs').innerText(), /浅色，次要文字：muted \/ bg 是 2\.\d+，要求 4\.5/);
    await page.locator('[data-finding="0"]').click();
    assert.equal(await side('next').locator('*').evaluateAll(list => list.filter(e => { const c = getComputedStyle(e); return c.outlineStyle === 'solid' && c.outlineWidth === '3px' && c.outlineOffset === '2px'; }).length), 1);
    // 在画布里换主题，两边和工具栏一起换。
    await side('base').locator('[data-action=theme]').click();
    await side('next').locator('.aham-workbench[data-theme=dark]').waitFor();
    assert.equal(await page.locator('#theme').inputValue(), 'dark');
    // 窄屏：同一位置切换。
    await page.setViewportSize({width: 900, height: 900});
    await page.locator('[data-side=base]').waitFor({state: 'hidden'});
    assert.equal(await page.locator('.st-view:visible').count(), 1);
    await page.locator('[data-mode=base]').click();
    assert.equal(await page.locator('.st-view:visible').getAttribute('data-side'), 'base');
    // 用别的方式打开、读不到取值清单时说明没有验证。
    await page.route('**/vars.json', r => r.fulfill({status: 404}));
    await page.goto(`${base}/qa/studio/`);
    await page.locator('#stage', {hasText: '未验证'}).waitFor();
    assert.deepEqual(errors, []);
  } catch (e) { await page.screenshot({path: `qa-results/studio-${engine}.png`}).catch(() => {}); throw e; }
  finally { await context.close(); await rm(dir, {recursive: true, force: true}); }
}

try {
  await Promise.all(opt.browser.split(',').map(async name => {
    const browser = await playwright[name].launch();
    try { await Promise.all([rules(browser).then(() => console.log(`✓ ${name}：${CASES.length} 组规则反例和正例`)), studio(browser, name).then(() => console.log(`✓ ${name}：设计实验室`))]); }
    finally { await browser.close(); }
  }));
} catch (e) { console.error(e); process.exitCode = 1; }
finally { server.kill(); }
