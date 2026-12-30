// 场景用例：按 qa/scenes.json 的场景，用真实点击和键盘走完一件事，核对结果。Chromium 和 WebKit 都跑，有失败时退出码为 1。
//   node qa/scenes.mjs [--only S3-PC,S3-PAD] [--browser chromium,webkit] [--out qa-results/scenes]
// 每个场景另外运行 qa/rule-checks.mjs 和 qa/probe.mjs，结果写进 report.json。模拟的触屏和软键盘不能代替真机。
import {spawn} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {arch, platform, release} from 'node:os';
import assert from 'node:assert/strict';
import {device, contextOf, probe, TOUCH} from './stress.mjs';
import {checkPage, explain} from './rule-checks.mjs';

const text = l => l.innerText(), eq = assert.equal;
const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const row = (page, name) => page.locator('tr[data-id]', {hasText: name});
const covered = l => l.evaluate(el => { const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(hit && (el.contains(hit) || hit.contains(el))); });

export const RUNS = {
  async 'S2-ARR'(page) {
    await page.locator('[data-sort=gap]').click();
    const first = page.locator('tr[data-id]').first();
    assert.match(await text(first), /泵体铸件[\s\S]*周航[\s\S]*120/);
    assert.match(await text(first), /晚 6 天/);
    await first.locator('[data-open]').click();
    await page.locator('#detail [data-push]').click();
    await page.locator('.wb-toast', {hasText: '已催交 泵体铸件'}).waitFor();
    assert.match(await text(page.locator('#detail')), /已催交/);
    eq(await page.evaluate(() => document.activeElement.id), 'detail');
    await page.keyboard.press('Escape');
    assert(await page.locator('#detail').isHidden());
    await page.locator('[data-view=done]').click();
    eq(await page.locator('tr[data-id]').count(), 1);
  },
  async 'S2-REQ'(page, shot) {
    const price = page.locator('[data-line="1"][data-field=price]'), value = l => l.inputValue();
    assert.match(await text(page.locator('#next-over')), /2 行/);
    for (const line of ['2', '4', '2']) { await page.locator('#next-over').click(); eq(await page.evaluate(() => `${document.activeElement.dataset.line}/${document.activeElement.dataset.field}`), `${line}/reason`); }
    await price.fill('6.888');
    await page.locator('#submit').click();
    eq(await page.locator('#problems li').count(), 3);
    eq(await value(price), '6.888');
    eq(await page.evaluate(() => document.activeElement.dataset.field), 'price');
    await shot('校验失败');
    assert.match(await text(page.locator('#lines-meta')), /1 行没有算进合计/);
    await price.fill('6.80');
    await page.locator('[data-line="2"][data-field=reason]').fill('急用，只有现货');
    await page.locator('[data-line="4"][data-field=reason]').fill('标准型号停产');
    await page.locator('#submit').click();
    await page.locator('#problems', {hasText: '没有提交成功'}).waitFor();
    eq(await page.locator('tr[data-row]').count(), 5);
    eq(await value(page.locator('[data-line="4"][data-field=reason]')), '标准型号停产');
    await page.locator('#submit').click();
    await page.locator('#save-state', {hasText: '已提交'}).waitFor();
    eq(await text(page.locator('#total')), '16,490.00');
    assert(await page.locator('#submit').isDisabled());
    eq(await page.evaluate(() => document.activeElement.id), 'save-state');
    // 提交后加行：回到未提交，可以再提交。
    await page.locator('#add').click();
    eq(await text(page.locator('#save-state')), '');
    assert(await page.locator('#submit').isEnabled());
    // 删最后一行，加一行，再撤销删除：两行各改各的。
    await page.locator('tr[data-row]').last().locator('[data-field=name]').fill('甲');
    await page.locator('[data-remove]').last().click();
    await page.locator('#add').click();
    await page.locator('.wb-toast', {hasText: '已删除 甲'}).getByRole('button', {name: '撤销'}).click();
    eq(await page.locator('tr[data-row]').count(), 7);
    await page.locator('tr[data-row]').nth(6).locator('[data-field=price]').fill('9');
    const rows = await page.evaluate(() => document.querySelector('.aham-workbench').sceneState.get().lines.map(l => [l.id, l.name, l.price]).slice(5));
    eq(new Set(rows.map(r => r[0])).size, 2);
    eq(rows.filter(r => r[2] === '9').length, 1);
    eq(rows[1][2], '9');
  },
  async 'S2-VAR'(page) {
    await page.locator('[data-decide]').first().click();
    await page.getByRole('option', {name: '催交'}).click();
    for (const v of ['b', 'c', 'a']) { await page.locator(`[data-vb-variant=${v}]`).click(); assert.match(await text(page.locator('#count')), /待处理 6 条/); }
  },
  async 'S3-PC'(page, shot) {
    await page.locator('[data-view=late]').click();
    eq(await page.locator('tr[data-id]').count(), 5);
    await row(page, '泵体铸件').locator('[data-select]').check();
    await row(page, '机械密封').locator('[data-select]').check();
    await page.locator('#push').dblclick();
    await page.locator('dialog[open]', {hasText: '1 / 2'}).waitFor();
    assert.match(await text(page.locator('dialog[open]')), /机械密封[\s\S]*供应商接口超时/);
    await shot('一条失败');
    await page.locator('dialog[open] [type=submit]').click();
    await page.locator('dialog.wb-dialog').waitFor({state: 'detached'});
    eq(await page.evaluate(() => document.activeElement.dataset.action), 'retry');
    assert.match(await text(page.locator('#bulk-count')), /已选 1 条/);
    await page.locator('[data-action=retry]').click();
    await page.locator('.wb-toast', {hasText: '已催交 机械密封'}).waitFor();
    eq(await page.locator('#feedback .wb-strip').count(), 0);
    eq(await page.evaluate(() => document.activeElement.id), 'scroll');
    await page.locator('[data-select]').first().check();
    await page.locator('[data-action=clear-selection]').click();
    eq(await page.evaluate(() => document.activeElement.id), 'scroll');
    await page.locator('[data-view=done]').click();
    eq(await page.locator('tr[data-id]').count(), 2);
    const state = await page.evaluate(() => document.querySelector('.aham-workbench').sceneState.get());
    assert.deepEqual([...state.done].sort(), [1, 3]);
    // 地址带着条件，刷新后还在。
    await page.locator('[data-view=late]').click();
    await page.reload();
    eq(await page.locator('[data-view=late]').getAttribute('aria-pressed'), 'true');
  },
  async 'S3-PAD'(page, shot) {
    const open = id => page.locator(`[data-open=${id}]`).tap(), field = n => page.locator(`input[name=${n}]`);
    // 搜索时不换掉输入框，拼音不会被打断。
    eq(await page.evaluate(() => { const box = document.querySelector('#term'); box.focus(); box.value = '泵'; box.dispatchEvent(new InputEvent('input', {bubbles: true, isComposing: true})); return box.isConnected && document.activeElement === box; }), true);
    assert.match(await text(page.locator('#count')), /^[1-9]\d* \/ 12$/);
    await page.locator('#term').fill('');
    await page.locator('[data-filter=bad]').tap();
    eq(await page.locator('[data-open]').count(), 2);
    await open('DJ-001');
    await field('temp').fill('79');
    assert.match(await text(page.locator('#r-temp')), /正常/);
    await page.locator('#undo').tap();
    eq(await field('temp').inputValue(), '86');
    await field('temp').fill('85');
    await page.locator('#draft').tap();
    await page.locator('[data-back]').tap();
    await open('DJ-002');
    eq(await field('temp').inputValue(), '62');
    eq(await field('vib').inputValue(), '5.2');
    await page.locator('[data-back]').tap();
    await open('DJ-001');
    eq(await field('temp').inputValue(), '85');
    // 软键盘弹出：可视高度减半，正在填的框仍然看得见。
    const size = page.viewportSize();
    await field('press').focus();
    await page.setViewportSize({width: size.width, height: 420});
    await settle(page);
    eq(await covered(field('press')), false, '焦点被遮住');
    await shot('软键盘');
    await page.setViewportSize(size);
    await page.locator('#submit').tap();
    assert.match(await text(page.locator('#feedback')), /先选处理方式/);
    await page.locator('label', {hasText: '申请维修'}).tap();
    await page.locator('#submit').tap();
    await page.locator('#feedback', {hasText: '没有提交成功'}).waitFor();
    eq(await field('temp').inputValue(), '85');
    // 离开再进，草稿还在。
    await page.reload();
    await open('DJ-001');
    eq(await field('temp').inputValue(), '85');
    // 提交还没有结果就换到另一张：失败提示不出现在另一张上，原来那张没有丢。
    await page.locator('label', {hasText: '申请维修'}).tap();
    await page.evaluate(() => { document.querySelector('#submit').click(); document.querySelector('[data-back]').click(); document.querySelector('[data-open=DJ-004]').click(); });
    assert(await page.locator('#submit').isEnabled(), '别的单在提交，不影响这一张');
    await page.locator('.wb-toast', {hasText: 'DJ-001 没有提交成功'}).waitFor();
    eq(await page.locator('#feedback .wb-strip').count(), 0);
    await page.locator('[data-back]').tap();
    await open('DJ-001');
    eq(await field('temp').inputValue(), '85');
    // 不点暂存就刷新，刚填的也在。提交途中锁住这张单，成功后焦点在标题。
    await field('temp').fill('84');
    await page.reload();
    await open('DJ-001');
    eq(await field('temp').inputValue(), '84');
    await page.locator('#submit').tap();
    await page.locator('#feedback', {hasText: '没有提交成功'}).waitFor();
    eq(await page.evaluate(() => document.activeElement.id), 'submit');
    eq(await page.evaluate(() => { document.querySelector('#submit').click(); return document.querySelector('[name=temp]').disabled; }), true);
    await page.locator('.wb-toast', {hasText: '已提交 DJ-001'}).waitFor();
    eq(await page.evaluate(() => document.activeElement.id), 'title');
    // 没填完时定位到第一处。
    await page.locator('[data-back]').tap();
    await open('DJ-003');
    await page.locator('#submit').tap();
    eq(await page.evaluate(() => document.activeElement.name), 'press');
  },
  async 'S3-PDA'(page, shot, context) {
    const count = async code => (await text(page.locator(`[data-code=${code}] strong`))).split(' / ')[0];
    const event = (id, code) => page.evaluate(d => document.querySelector('.aham-workbench').dispatchEvent(new CustomEvent('aham:scan', {detail: d})), {id, code});
    const server = () => page.evaluate(() => document.querySelector('.aham-workbench').serverCounts());
    await event('e1', 'SN-6204');
    // 第一次的回执丢了：接收方已经记了一件，本机等着重试。
    await page.locator('#retry').waitFor();
    assert.deepEqual(await server(), {'SN-6204': 1});
    await page.locator('#retry').tap();
    await page.locator('#link', {hasText: '已上传'}).waitFor();
    assert.deepEqual(await server(), {'SN-6204': 1});
    await event('e1', 'SN-6204');
    eq(await count('SN-6204'), '1');
    await event('e2', 'SN-6204');
    eq(await count('SN-6204'), '2');
    await page.locator('#link', {hasText: '已上传'}).waitFor();
    await context.setOffline(true);
    await page.locator('#code').fill('sn-8815'); await page.keyboard.press('Enter');
    await page.locator('#code').fill('SN-8815'); await page.keyboard.press('Enter');
    eq(await count('SN-8815'), '2');
    assert.match(await text(page.locator('#link')), /离线，2 条待上传/);
    await shot('离线');
    await context.setOffline(false);
    await page.locator('#link', {hasText: '已上传'}).waitFor();
    assert.deepEqual(await server(), {'SN-6204': 2, 'SN-8815': 2});
    await page.locator('#code').fill('SN-0000'); await page.keyboard.press('Enter');
    assert.match(await text(page.locator('#last')), /不在这张收料单里/);
    await page.locator('#undo').tap();
    await page.locator('#link', {hasText: '已上传'}).waitFor();
    assert.deepEqual(await server(), {'SN-6204': 2, 'SN-8815': 1});
    eq(await page.evaluate(() => document.activeElement.id), 'code');
    // 上传途中再扫一件，马上完成：两边数量一致。
    await event('e8', 'SN-3307');
    await page.waitForTimeout(20);
    await event('e9', 'SN-3307');
    await page.evaluate(() => { const b = document.querySelector('#finish'); b.click(); b.click(); });
    await page.locator('dialog[open]').waitFor();
    eq(await page.locator('dialog[open]').count(), 1);
    await event('e10', 'SN-3307');
    await page.locator('dialog[open] [type=submit]').click();
    await page.locator('#last', {hasText: '收料完成'}).waitFor();
    assert.match(await text(page.locator('#last')), /6 件/);
    assert.deepEqual(await server(), {'SN-6204': 2, 'SN-8815': 1, 'SN-3307': 3});
  },
  async 'S3-BOARD-STALL'(page, shot) {
    assert.match(await text(page.locator('#fresh')), /数据正常/);
    await page.clock.runFor(200_000);
    assert.match(await text(page.locator('#fresh')), /已过期，2 分钟前/);
    assert.match(await text(page.locator('#alert')), /不是现在的产量/);
    await shot('停更');
    await page.clock.runFor(110_000);
    assert.match(await text(page.locator('#fresh')), /数据正常/);
    eq(await page.locator('#alert > *').count(), 0);
  },
  async 'S3-BOARD-GAP'(page) {
    const line = page.locator('[data-line=三线]');
    assert.match(await text(line), /无数据 \/ 240/);
    assert.match(await text(page.locator('[data-line=五线]')), /0 \/ 64/);
    assert.match(await text(page.locator('.bd-total')), /175[\s\S]*320[\s\S]*1 条产线无数据/);
    await page.clock.runFor(310_000);
    assert.match(await text(line), /206 \/ 240/);
    eq(await page.getByText('无数据').count(), 0);
    // 5 米外看：1920 宽的 55 英寸屏上，最小的字约 15 mm。
    const small = await page.evaluate(() => Math.min(...[...document.querySelectorAll('body *')].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && !e.closest('script,style')).map(e => parseFloat(getComputedStyle(e).fontSize))));
    assert(small >= 24, `最小字号 ${small}`);
  },
  async 'S3-EMPTY'(page, shot, context, base) {
    const go = q => page.goto(`${base}/examples/arrivals.html?${q}`), box = page.locator('#scroll');
    await go('role=viewer');
    eq(await page.locator('tr[data-id]').count(), 7);
    const html = await page.content();
    assert(!html.includes('86,400.00') && !(await page.evaluate(() => JSON.stringify(document.querySelector('.aham-workbench').sceneState.get()))).includes('cents'));
    eq(await page.locator('[data-select]').count(), 0);
    await go('state=denied'); assert.match(await text(box), /没有查看到货的权限/); eq(await page.locator('tr[data-id]').count(), 0);
    await go('state=loading'); eq(await box.getAttribute('aria-busy'), 'true');
    await go('state=error&view=late'); await page.locator('[data-action=reload]').click(); await page.locator('tr[data-id]').first().waitFor(); eq(await page.locator('tr[data-id]').count(), 5);
    await go('data=empty'); assert.match(await text(box), /没有在途的采购到货/);
    await go(''); await page.locator('#term').fill('不存在的物料'); assert.match(await text(box), /没有找到/); await shot('没有匹配');
    await page.locator('[data-action=clear-term]').click(); eq(await page.locator('tr[data-id]').count(), 7);
  },
  async 'S3-DRAWER'(page) {
    const panel = page.locator('#detail'), names = page.locator('[data-open]');
    await names.nth(1).focus();
    const id = await names.nth(1).getAttribute('data-open');
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Enter'); await page.keyboard.press('Escape'); }
    assert(await panel.isHidden());
    eq(await page.evaluate(() => document.activeElement.dataset.open), id);
    await page.keyboard.press('Enter');
    assert(await panel.isVisible());
    await page.locator('[data-action=close-detail]').click();
    assert(await panel.isHidden());
    eq(await page.evaluate(() => document.activeElement.dataset.open), id);
  },
};

async function main() {
  const {values: opt} = parseArgs({options: {only: {type: 'string'}, browser: {type: 'string', default: 'chromium,webkit'}, out: {type: 'string', default: 'qa-results/scenes'}, port: {type: 'string', default: '8774'}}});
  const {scenes, today, version} = JSON.parse(await readFile(new URL('scenes.json', import.meta.url), 'utf8'));
  const picked = scenes.filter(s => !opt.only || opt.only.split(',').includes(s.id)), playwright = await import('@playwright/test');
  const server = spawn(process.execPath, [fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url))], {env: {...process.env, PORT: opt.port}, stdio: 'pipe'});
  await new Promise((ok, fail) => { server.stdout.once('data', ok); server.once('error', fail); server.once('exit', code => fail(new Error(`server ${code}`))); });
  const base = `http://127.0.0.1:${opt.port}`, out = resolve(opt.out), results = [];
  await mkdir(out, {recursive: true});
  try {
    await Promise.all(opt.browser.split(',').map(async name => {
      const browser = await playwright[name].launch(), engine = `${name} ${browser.version()}`;
      try {
        const queue = [...picked];
        await Promise.all(Array.from({length: 4}, async () => { for (let s; (s = queue.shift());) {
          const d = device(s.device), context = await browser.newContext(contextOf(d)), page = await context.newPage(), errors = [], shots = [];
          page.setDefaultTimeout(name === 'webkit' ? 30_000 : 10_000);
          page.on('pageerror', e => errors.push(e.message));
          page.on('request', r => { if (/^https?:/.test(r.url()) && !r.url().startsWith(base)) errors.push(`请求了外部地址 ${new URL(r.url()).origin}`); });
          const shot = async label => { const f = `${s.id}-${label}-${name}.png`; await page.screenshot({path: join(out, f)}); shots.push(f); };
          const inspect = async () => [...explain(await page.evaluate(checkPage, {touch: d.touch, min: TOUCH})), ...(await page.evaluate(probe, {touch: d.touch, min: TOUCH})).map(p => ({rule: p.check, level: 'important', where: p.where, selector: p.selector, actual: p.detail}))];
          const started = Date.now();
          let problem = null, findings = [];
          try {
            if (s.pattern === 'board') await page.clock.install({time: new Date(`${today}T10:00:00+08:00`)});
            const url = new URL(s.page, `${base}/`);
            url.searchParams.set('data', s.data);
            await page.goto(url.href);
            await settle(page).catch(() => {});
            findings = await inspect();
            await RUNS[s.id](page, shot, context, base);
            findings.push(...await inspect());
            await shot('结束');
            assert.deepEqual(errors, [], '脚本报错或外部请求');
          } catch (e) { problem = e.message.split('\n').slice(0, 6).join(' '); await shot('失败').catch(() => {}); }
          const block = findings.filter(f => f.level !== 'review');
          results.push({scene: s.id, phase: s.phase, engine, device: d, status: problem || block.length ? 'failed' : 'passed', problem, findings, shots, ms: Date.now() - started});
          await context.close();
        } }));
      } finally { await browser.close(); }
    }));
  } finally { server.kill(); }
  results.sort((a, b) => a.engine.localeCompare(b.engine) || picked.findIndex(s => s.id === a.scene) - picked.findIndex(s => s.id === b.scene));
  await writeFile(join(out, 'report.json'), `${JSON.stringify({version, today, system: `${platform()} ${release()} ${arch()}`, notVerified: ['真机触屏和软键盘', '现场距离和光线', '实体扫码枪'], results}, null, 2)}\n`);
  for (const r of results) { console.log(`${r.status === 'passed' ? '✓' : '✗'} ${r.scene}  ${r.engine}  ${r.device.name}  ${r.ms} ms${r.problem ? `\n    ${r.problem}` : ''}`); for (const f of r.findings) console.log(`    ${f.rule} ${f.level} ${f.where}：${f.actual}`); }
  const bad = results.filter(r => r.status === 'failed').length;
  console.log(`\n${bad ? '场景用例未通过' : '场景用例通过'}：${results.length} 次，${bad} 次失败。没有验证：真机触屏和软键盘、现场距离、实体扫码枪。`);
  process.exitCode = bad ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
