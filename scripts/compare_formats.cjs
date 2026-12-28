// compare_formats.py 的辅助：用 aham-ppt 引擎目录里的 Playwright 和组件做三件事。
// 用法：
//   node compare_formats.cjs info                     输出 Node、Playwright、Chromium 版本
//   node compare_formats.cjs png  <图.svg> <图.png>    SVG 转 PNG，作 Word 的备用图
//   node compare_formats.cjs pdf  <页面.html> <输出.pdf>  按 A4 打印
//   node compare_formats.cjs deck <内容.json> <目录>    拼幻灯片，交给 html2pptx.js 导出
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');
const ENGINE = path.resolve(__dirname, '../skills/aham-ppt/assets/html2pptx');
const load = name => require(require.resolve(name, { paths: [ENGINE] }));

async function browser(work) {
  const instance = await load('playwright').chromium.launch();
  try { return await work(instance); } finally { await instance.close(); }
}

const commands = {
  info: () => browser(async b => ({
    node: process.version, playwright: load('playwright/package.json').version, chromium: b.version(),
    pptxgenjs: load('pptxgenjs/package.json').version,
  })),

  png: (source, target) => browser(async b => {
    const page = await b.newPage({ deviceScaleFactor: 3 });
    await page.setContent(`<body style="margin:0">${fs.readFileSync(source, 'utf8')}</body>`);
    await page.locator('svg').screenshot({ path: target });
    return {};
  }),

  pdf: (source, target) => browser(async b => {
    const page = await b.newPage();
    await page.goto(pathToFileURL(path.resolve(source)).href);
    await page.evaluate(() => document.fonts.ready);
    await page.pdf({ path: target, format: 'A4', printBackground: true, preferCSSPageSize: true });
    return {};
  }),

  deck: (source, target) => {
    const K = require(path.join(ENGINE, 'components.js'));
    const data = JSON.parse(fs.readFileSync(source, 'utf8'));
    const foot = `${data.company}｜${data.version}`;
    const scale = 2, left = (K.CANVAS.w - data.flow.size[0] * scale) / 2, top = K.MAIN.y0 + 60;
    const X = v => left + v * scale, Y = v => top + v * scale;
    // 引擎的连线一次最多拐一个弯：两段折线用 hv 或 vh
    const route = p => (p.length === 2 ? '' : p[0][1] === p[1][1] ? 'hv' : 'vh');
    const flow = data.flow.nodes.map(({ text, box: [x, y, w, h] }) =>
      K.box(X(x), Y(y), w * scale, h * scale, { fill: K.C.white, stroke: K.C.slate }) +
      K.text(X(x + w / 2), Y(y + h / 2) - 12, text, { size: K.FS.name, color: K.C.ink1, weight: 700, align: 'center' })).join('') +
      data.flow.edges.map(({ points: p, label, label_at: at }) =>
        K.arrow(X(p[0][0]), Y(p[0][1]), X(p[p.length - 1][0]), Y(p[p.length - 1][1]), { route: route(p) }) +
        (label ? K.text(X(at[0]), Y(at[1]) - 20, label, { align: 'center', color: K.C.ink2 }) : '')).join('');

    // 引擎没有表格组件：用文字和线拼三线表
    const rows = [data.table.columns, ...data.table.rows, data.table.total];
    const right = [0, 900, 1300, K.RIGHT], step = 76, y0 = K.MAIN.y0 + 20;
    const table = rows.map((row, r) => row.map((cell, c) => {
      const o = { size: K.FS.name, color: K.C.ink1, weight: r === 0 || r === rows.length - 1 ? 700 : 400 };
      return c ? K.text(right[c], y0 + r * step + 20, cell, { ...o, align: 'right' }) : K.text(K.MARGIN, y0 + r * step + 20, cell, o);
    }).join('')).join('') +
      [0, 1, rows.length - 1, rows.length].map(r => K.line(K.MARGIN, y0 + r * step, K.RIGHT, y0 + r * step, { color: K.C.line2 })).join('');

    K.writeDeck(target, [
      { id: 's01-flow', html: K.page({ title: data.title, sub: data.flow.title, body: flow, foot, no: 1 }) },
      { id: 's02-amount', html: K.page({ title: data.title, sub: data.table.title, body: table, foot, no: 2 }) },
    ]);
    return {};
  },
};

(async () => {
  const [name, ...args] = process.argv.slice(2);
  if (!commands[name]) throw new Error(`未知命令：${name || ''}`);
  console.log(JSON.stringify(await commands[name](...args)));
})().catch(error => { console.error(error.message || error); process.exit(1); });
