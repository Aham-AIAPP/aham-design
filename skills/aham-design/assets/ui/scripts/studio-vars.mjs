// qa/studio 用的取值清单：每个 --wb-* 变量现在的值、对应的 tokens.json 键和别名链。每次由 tokens.json 算出，不另存一份。
import {createHash} from 'node:crypto';
import {tokens, resolve, leaves, source, chain} from './tokens.mjs';
import {VAR_GROUPS} from './build.mjs';
import {PAIRS} from './lib/contrast.mjs';

export function studioVars() {
  const vars = {};
  const put = (theme, group) => { for (const [name, path] of leaves(group)) vars[`${theme}:${name}`] = {value: resolve(path), key: source(path), chain: / \+ /.test(source(path)) ? [source(path)] : chain(source(path))}; };
  for (const g of VAR_GROUPS) put('all', g);
  for (const theme of ['light', 'dark']) put(theme, `color.${theme}`);
  const digest = createHash('sha256').update(JSON.stringify(Object.entries(vars).map(([k, v]) => [k, v.value]))).digest('hex').slice(0, 16);
  return {version: tokens.$meta.version, digest, vars, pairs: PAIRS};
}
