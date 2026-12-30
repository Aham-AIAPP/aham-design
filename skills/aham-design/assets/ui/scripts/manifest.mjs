// 版本清单：写明一份界面资源来自哪个提交、有哪些变量、组件和接口，供使用方锁定、复核和回退。清单由仓库算出，不手改。
// 路径按运行命令时所在的目录算。
//   node scripts/manifest.mjs --out aham-manifest.json [--consumer 项目名]   生成
//   node scripts/manifest.mjs --verify aham-manifest.json --dir static/aham   使用方核对自己那份文件，有缺失或不同时退出码 1
//   node scripts/manifest.mjs --diff 上一份.json                              和现在比较，有不兼容时退出码 1
// 摘要按 LF 换行计算，Windows 上检出成 CRLF 也能对上。
// 提交号只在规范自己的仓库里写。装好的插件、拷进别的仓库的副本查不到提交号，写 null，用版本号和文件摘要辨认。
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url)), FORMAT = 1;
const TEXT = /\.(css|m?js|ts|svg|json|md|txt|html)$/;
export const digest = file => createHash('sha256').update(TEXT.test(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : readFileSync(file)).digest('hex');
const walk = (dir, at = '') => readdirSync(join(dir, at)).sort().flatMap(n => { const p = at ? `${at}/${n}` : n; return statSync(join(dir, p)).isDirectory() ? walk(dir, p) : [p]; });
const git = (...args) => { try { return execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim(); } catch { return null; } };

export async function manifest(consumer) {
  // 只有生成时才读 tokens.json，核对时单独拷走这个脚本也能用。
  const {studioVars} = await import('./studio-vars.mjs'), {tokensPath} = await import('./tokens.mjs'), {version, vars} = studioVars(), pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')), aham = await import('../aham.js');
  const files = ['aham.css', 'aham.js', 'aham.d.ts', ...walk(join(root, 'assets')).map(f => `assets/${f}`)];
  const components = readdirSync(join(root, 'components')).filter(f => !/^(index|schema)\.json$/.test(f)).sort().map(f => [f.replace('.json', ''), {contract: JSON.parse(readFileSync(join(root, 'components', f), 'utf8')).schemaVersion, sha256: digest(join(root, 'components', f))}]);
  const own = git('rev-parse', '--show-prefix') === 'skills/aham-design/assets/ui/';
  return {
    format: FORMAT, name: pkg.name, version, license: pkg.license,
    source: own ? {commit: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain', '--', '.', tokensPath()) === ''} : {commit: null, clean: null},
    compatible: {contracts: [...new Set(components.map(c => c[1].contract))].sort(), node: pkg.engines.node},
    consumers: consumer ? [consumer] : [],
    interfaces: Object.keys(aham).sort(),
    variables: Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, {token: v.key, value: v.value}])),
    components: Object.fromEntries(components),
    files: Object.fromEntries(files.map(f => [f, digest(join(root, f))])),
  };
}
export function verify(lock, dir) {
  if (lock?.format !== FORMAT || !lock.files) return ['清单格式不对，没有核对'];
  return Object.entries(lock.files).flatMap(([f, sum]) => (!existsSync(join(dir, f)) ? [`缺少 ${f}`] : digest(join(dir, f)) === sum ? [] : [`${f} 和清单不同`]));
}
// 去掉或改名算不兼容；取值和文件内容的变化列出来，由使用方看。
export function diff(old, now) {
  if (old?.format !== FORMAT || !old.variables || !old.interfaces || !old.components || !old.files) return {breaking: ['清单格式不对，没有比较'], changed: []};
  const gone = (a, b, what) => Object.keys(a).filter(k => !(k in b)).map(k => `${what} ${k} 没有了`), names = l => Object.fromEntries(l.map(x => [x, 1]));
  return {
    breaking: [...gone(old.variables, now.variables, '变量'), ...gone(names(old.interfaces), names(now.interfaces), '接口'), ...gone(old.components, now.components, '组件'), ...gone(old.files, now.files, '文件')],
    changed: [...Object.keys(now.variables).filter(k => old.variables[k] && old.variables[k].value !== now.variables[k].value).map(k => `${k}：${old.variables[k].value} → ${now.variables[k].value}`), ...Object.keys(now.components).filter(k => old.components[k] && old.components[k].sha256 !== now.components[k].sha256).map(k => `组件 ${k} 的契约有改动`), ...Object.keys(now.files).filter(k => old.files[k] && old.files[k] !== now.files[k]).map(k => `${k} 有改动`)],
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values: o} = parseArgs({options: {out: {type: 'string'}, consumer: {type: 'string'}, verify: {type: 'string'}, dir: {type: 'string'}, diff: {type: 'string'}}});
  const read = f => JSON.parse(readFileSync(f, 'utf8'));
  if (o.verify) {
    if (!o.dir) { console.error('用法：--verify 清单 --dir 资源目录'); process.exit(2); }
    const bad = verify(read(o.verify), resolve(o.dir));
    console.log(bad.length ? bad.map(b => `✗ ${b}`).join('\n') : '✓ 文件和清单一致');
    process.exitCode = bad.length ? 1 : 0;
  } else if (o.diff) {
    const d = diff(read(o.diff), await manifest());
    for (const l of d.breaking) console.log(`✗ ${l}`);
    for (const l of d.changed) console.log(`· ${l}`);
    console.log(`不兼容 ${d.breaking.length} 项，改动 ${d.changed.length} 项`);
    process.exitCode = d.breaking.length ? 1 : 0;
  } else {
    const text = `${JSON.stringify(await manifest(o.consumer), null, 2)}\n`;
    if (o.out) { writeFileSync(o.out, text); console.log(`已写入 ${o.out}`); } else process.stdout.write(text);
  }
}
