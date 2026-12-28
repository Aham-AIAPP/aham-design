// 差异包的截图：同一条件下基线和候选各一张，另存去色版（看去掉颜色后还能不能分出主次）。带真实的触屏环境，补上实验室里查不了的点击区域。
//   node qa/studio/shots.mjs --pack 差异包.json [--scenes arrivals,requisition] [--devices pc-1440x900,pad-1280] [--themes light,dark] [--out qa-results/studio]
// 输出截图和写好截图索引的新差异包 pack.json。差异包和当前版本有冲突时不截图。
import {spawn} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {arch, platform, release} from 'node:os';
import {chromium} from '@playwright/test';
import {device, contextOf, probe, TOUCH} from '../stress.mjs';
import {checkPage, explain} from '../rule-checks.mjs';
import {apply, precheck} from './core.mjs';
import {studioVars} from '../../scripts/studio-vars.mjs';

const {values: opt} = parseArgs({options: {pack: {type: 'string'}, scenes: {type: 'string', default: 'arrivals,requisition'}, devices: {type: 'string', default: 'pc-1440x900,pad-1280'}, themes: {type: 'string', default: 'light,dark'}, out: {type: 'string', default: 'qa-results/studio'}, port: {type: 'string', default: '8777'}}});
if (!opt.pack) { console.error('用法：node qa/studio/shots.mjs --pack 差异包.json'); process.exit(2); }
const pack = JSON.parse(await readFile(opt.pack, 'utf8')), {changes, conflicts} = precheck(pack, studioVars());
if (conflicts) { for (const c of conflicts) console.error(`✗ ${c.key ? `${c.key}：` : ''}${c.why}`); process.exit(1); }
const {css, attrs} = apply(changes), out = resolve(opt.out), list = v => v.split(',').filter(Boolean), shots = [], fonts = new Set();
await mkdir(out, {recursive: true});
const server = spawn(process.execPath, [fileURLToPath(new URL('../../scripts/serve.mjs', import.meta.url))], {env: {...process.env, PORT: opt.port}, stdio: 'pipe'});
await new Promise((ok, fail) => { server.stdout.once('data', ok); server.once('error', fail); server.once('exit', code => fail(new Error(`server ${code}`))); });
const browser = await chromium.launch();
try {
  const jobs = list(opt.scenes).flatMap(scene => list(opt.devices).flatMap(d => list(opt.themes).flatMap(theme => ['base', 'next'].map(side => ({scene, d: device(d), theme, side})))));
  await Promise.all(Array.from({length: 4}, async () => {
    for (let j; (j = jobs.shift());) {
      const context = await browser.newContext(contextOf(j.d)), page = await context.newPage(), name = `${j.scene}-${j.d.name}-${j.theme}-${j.side}`;
      await page.goto(`http://127.0.0.1:${opt.port}/examples/${j.scene}.html`);
      await page.addStyleTag({content: '*,*::before,*::after{transition:none!important}'});   // 换主题后马上量颜色，不等过渡
      await page.evaluate(({theme, css, surface}) => { const r = document.querySelector('.aham-workbench'); r.dataset.theme = theme; if (surface) r.dataset.surface = surface; document.head.appendChild(document.createElement('style')).textContent = css; }, {theme: j.theme, css: j.side === 'next' ? css : '', surface: j.side === 'next' ? attrs.surface : ''});
      const arg = {touch: j.d.touch, min: TOUCH}, findings = [...explain(await page.evaluate(checkPage, arg)).map(f => `${f.rule} ${f.where}：${f.actual}`), ...(await page.evaluate(probe, arg)).map(p => `${p.check} ${p.where}：${p.detail}`)];
      const cdp = await context.newCDPSession(page), {root: doc} = await cdp.send('DOM.getDocument');
      await cdp.send('CSS.enable');
      const {nodeIds} = await cdp.send('DOM.querySelectorAll', {nodeId: doc.nodeId, selector: 'h1,td,button,label'});
      for (const nodeId of nodeIds.slice(0, 40)) for (const f of (await cdp.send('CSS.getPlatformFontsForNode', {nodeId})).fonts) fonts.add(f.familyName);
      await page.screenshot({path: join(out, `${name}.png`), animations: 'disabled'});
      await page.addStyleTag({content: 'html{filter:grayscale(1)}'});
      await page.screenshot({path: join(out, `${name}-去色.png`), animations: 'disabled'});
      shots.push({scene: j.scene, device: j.d.name, theme: j.theme, side: j.side, file: `${name}.png`, gray: `${name}-去色.png`, findings});
      await context.close();
    }
  }));
  shots.sort((a, b) => a.file.localeCompare(b.file));
  const result = {...pack, shots, environment: {system: `${platform()} ${release()} ${arch()}`, browser: `chromium ${browser.version()}`, fonts: [...fonts].sort()}, notVerified: [...new Set([...(pack.notVerified ?? []).filter(x => !/截图|触屏样式/.test(x)), '其他系统的字体和换行', '真机'])]};
  await writeFile(join(out, 'pack.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const s of shots.filter(s => s.findings.length)) console.log(`${s.file}\n  ${s.findings.join('\n  ')}`);
  const bad = side => shots.filter(s => s.side === side).reduce((n, s) => n + s.findings.length, 0);
  console.log(`截图 ${shots.length * 2} 张，问题：基线 ${bad('base')} 项，候选 ${bad('next')} 项。实际用到的字体：${result.environment.fonts.join('、')}`);
  process.exitCode = bad('next') > bad('base') ? 1 : 0;
} finally { await browser.close(); server.kill(); }
