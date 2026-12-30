// Production board (references/patterns/board.md). Old data is marked, a missing value reads 无数据, and neither turns into zero.
import { escapeHtml as esc } from '../aham.js';
import { feed, view, ageText } from './board-model.mjs';

const root = document.querySelector('.aham-workbench'), $ = s => root.querySelector(s), url = new URLSearchParams(location.search);
if (url.get('theme')) root.dataset.theme = url.get('theme') === 'light' ? 'light' : 'dark';
const mode = ['stall', 'gap'].includes(url.get('feed')) ? url.get('feed') : 'live', start = Date.now();
const n = v => v.toLocaleString('en-US'), clock = s => new Date(start + s * 1000).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });

function render() {
  const now = Math.floor((Date.now() - start) / 1000), v = view(feed(now, mode, url.get('data')), now);
  root.toggleAttribute('data-stale', v.stale);
  $('#fresh').dataset.tone = v.stale ? 'warning' : 'success';
  $('#fresh span').textContent = v.stale ? `数据已过期，${ageText(v.age)}` : '数据正常';
  $('#at').textContent = `最后更新 ${clock(now - v.age)}`;
  // Written only when it changes, so a screen reader hears it once and not every second.
  const warn = v.stale ? `数据停在 ${clock(now - v.age)}，下面不是现在的产量` : '';
  if ($('#alert').textContent !== warn) $('#alert').innerHTML = warn && `<div class="bd-alert" role="alert">${warn}</div>`;
  if (!v.lines.length) { $('#body').innerHTML = '<div class="bd-total"><strong>没有排产</strong><p>今天没有下达生产计划。</p></div>'; return; }
  $('#body').innerHTML = `<section class="bd-total" aria-label="车间合计"><p>已完成</p><strong>${v.made === null ? '无数据' : n(v.made)}</strong>${v.made === null ? '' : `<p>计划 ${n(v.plan)} 件，完成 ${v.plan ? Math.round(v.made / v.plan * 100) : 0}%</p>`}${v.missing ? `<p><span class="wb-status" data-tone="warning"><b></b><span>${v.missing} 条产线无数据，没有算进合计</span></span></p>` : ''}</section>`
    + `<table class="bd-lines"><colgroup><col style="width:40%"><col style="width:24%"><col class="c-track"></colgroup><thead><tr><th scope="col">产线</th><th scope="col" class="number">完成 / 计划</th><th scope="col" class="c-track">进度</th></tr></thead><tbody>${v.lines.map(l => `<tr data-line="${l.name}"><td>${l.name}<small title="${esc(l.product)}">${esc(l.product)}</small></td><td class="number">${l.made === null ? '无数据' : n(l.made)} / ${n(l.plan)}</td><td class="c-track">${l.made === null ? '' : `<div class="bd-track" role="img" aria-label="完成 ${Math.round(l.rate * 100)}%"><i style="--rate:${l.rate}"></i></div>`}${l.stop ? `<span class="wb-status" data-tone="danger"><b></b><span>${esc(l.stop)}</span></span>` : ''}</td></tr>`).join('')}</tbody></table>`;
}
render();
setInterval(render, 1000);
