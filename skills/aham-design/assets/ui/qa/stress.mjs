// 挤压测试（rules/9-验收.md 9.8）：同一页面换上正常、极端和空三套数据，在五种设备下逐项检查，有问题时退出码为 1。
//
//   node qa/stress.mjs                                         检查本目录的示例页
//   node qa/stress.mjs --base http://127.0.0.1:5173 --pages "/orders,/orders/1"      检查产品页面
//
//   --pages   逗号分隔的页面地址，相对 --base；缺省是下面的 SAMPLES
//   --data    数据集名，缺省 normal,stress,empty；按 ?data=<名> 加在地址后，页面自己按这个参数换数据
//   --devices 缺省 pc-1280,pc-1024,pc-768,pad-1280,phone-390；写法是 <设备>-<宽度>。pc 用鼠标，pad 和 phone 用触屏，
//             pda 也是触屏，board 是大屏；是不是触屏只看设备，不看宽度
//   --out     写出 report.json 和截图的目录；不写时只打印结果
//   --browser chromium（缺省）或 webkit
//
// 能自动判断的只有qa/probe.mjs 里的六项。标签有没有看懂、重点对不对、好不好看，要人看截图。
// 需要 @playwright/test 和浏览器：npm ci && npx playwright install --with-deps chromium
import {spawn} from 'node:child_process';
import {mkdir, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {probe, TOUCH} from './probe.mjs';
export {probe, TOUCH};

const SAMPLES = ['examples/list.html', 'examples/variants.html?v=a', 'examples/variants.html?v=b', 'examples/variants.html?v=c', 'examples/settings.html', 'examples/form.html', 'examples/controls.html', 'examples/arrivals.html', 'examples/requisition.html', 'examples/inspection.html', 'examples/scan.html', 'examples/board.html'];

const HEIGHT = {pc: 800, pad: 800, phone: 844, pda: 800, board: 1080};
// 'pad-1280' → {name, width, height, touch}；高度不是默认值时写成 'pc-1440x900'
export function device(name) {
  const [, kind, width, height] = /^(pc|pad|phone|pda|board)-(\d{3,4})(?:x(\d{3,4}))?$/.exec(name) ?? [];
  if (!kind) throw new Error(`设备「${name}」写得不对，应为 pc-1280、pad-1280 或 phone-390 这样的写法`);
  return {name, width: Number(width), height: Number(height) || HEIGHT[kind], touch: !['pc', 'board'].includes(kind)};
}
export const contextOf = d => ({viewport: {width: d.width, height: d.height}, hasTouch: d.touch, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce'});

async function main() {
  const {values: opt} = parseArgs({options: {
    base: {type: 'string'}, pages: {type: 'string', default: SAMPLES.join(',')}, data: {type: 'string', default: 'normal,stress,empty'},
    devices: {type: 'string', default: 'pc-1280,pc-1024,pc-768,pad-1280,phone-390'}, out: {type: 'string'}, browser: {type: 'string', default: 'chromium'}, port: {type: 'string', default: '8772'},
  }});
  const playwright = await import('@playwright/test').catch(() => createRequire(import.meta.url)('playwright'));
  const list = v => v.split(',').map(x => x.trim()).filter(Boolean), devices = list(opt.devices).map(device);
  let base = opt.base, server;
  if (!base) {
    server = spawn(process.execPath, [fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url))], {env: {...process.env, PORT: opt.port}, stdio: 'pipe'});
    await new Promise((ok, fail) => { server.stdout.once('data', ok); server.once('error', fail); server.once('exit', code => fail(new Error(`server ${code}`))); });
    base = `http://127.0.0.1:${opt.port}`;
  }
  const out = opt.out && resolve(opt.out), report = [];
  if (out) await mkdir(out, {recursive: true});
  const browser = await playwright[opt.browser].launch();
  try {
    await Promise.all(devices.map(async d => {
      const context = await browser.newContext(contextOf(d));
      for (const path of list(opt.pages)) for (const data of list(opt.data)) {
        const url = new URL(path, `${base}/`);
        url.searchParams.set('data', data);
        const page = await context.newPage(), problems = [];
        page.on('pageerror', e => problems.push({check: '脚本报错', where: path, detail: e.message}));
        page.on('request', r => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== url.origin) problems.push({check: '请求了外部地址', where: path, detail: new URL(r.url()).origin}); });
        const response = await page.goto(url.href, {waitUntil: 'load'});
        if (!response?.ok()) problems.push({check: '页面打不开', where: path, detail: String(response?.status())});
        await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
        problems.push(...await page.evaluate(probe, {touch: d.touch, min: TOUCH}));
        if (out) await page.screenshot({path: join(out, `${path.replace(/^\W+|\.html/g, '').replace(/[^\w-]+/g, '-')}-${data}-${d.name}.png`)});
        report.push({page: path, data, device: d.name, problems});
        await page.close();
      }
      await context.close();
    }));
    report.sort((a, b) => a.page.localeCompare(b.page));
  } finally {
    await browser.close();
    server?.kill();
  }
  if (out) await writeFile(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const bad = report.filter(r => r.problems.length);
  for (const r of bad) {
    console.log(`\n${r.page}  数据 ${r.data}  设备 ${r.device}`);
    const groups = Map.groupBy ? Map.groupBy(r.problems, p => p.check) : r.problems.reduce((m, p) => m.set(p.check, [...(m.get(p.check) ?? []), p]), new Map());
    for (const [check, items] of groups) console.log(`  ${check} ${items.length} 处，例如 ${items[0].where}：${items[0].detail}`);
  }
  console.log(`\n${bad.length ? '挤压测试未通过' : '挤压测试通过'}：${report.length} 种组合，${bad.length} 种有问题。`);
  process.exitCode = bad.length ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
