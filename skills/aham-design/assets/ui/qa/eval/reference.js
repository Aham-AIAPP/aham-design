// 十道题的最小参考页，只用来证明评分程序能放过做对的页面、拦住做错的页面（selftest.mjs）。不是设计样例，不交给模型。
// 事件一律用 addEventListener 绑定：自测会让它失效，检查「按钮没有反应」能不能被发现。
const query = new URLSearchParams(location.search), id = location.pathname.split('/').at(-2);
const data = (await (await fetch('data.json')).json())[query.get('data') ?? 'normal'];
const app = document.querySelector('#app');
const esc = v => String(v ?? '–').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const money = n => (n == null ? '–' : n.toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2}));
const $ = s => app.querySelector(s);
const on = (type, selector, run) => app.addEventListener(type, e => { const el = e.target.closest(selector); if (el) run(el, el.closest('[data-id]')?.dataset.id); });
const btn = (action, text) => `<button type="button" data-action="${action}">${text}</button>`;
const list = (rows, line) => (rows.length ? `<ul data-total="${rows.length}">${rows.slice(0, 20).map(r => `<li data-id="${esc(r.id)}">${line(r)}</li>`).join('')}</ul>` : '<p data-total="0" data-empty>这里还没有内容，换个条件或新建一条</p>');
const say = (kind, text) => `<p data-${kind}>${text}</p>`;

const PAGES = {
  'supplier-list'() {
    const picked = new Set();
    let q = '', choosing = false;
    const body = () => { $('#list').innerHTML = list(data.rows.filter(r => r.name.includes(q)), r => `<label><input type="checkbox" ${picked.has(r.id) ? 'checked' : ''}>${esc(r.name)}</label> ${esc(r.id)} <span data-field="owner"><i>${esc(r.owner[0])}</i> ${esc(r.owner)}</span> ${esc(r.expires)}`); $('#who').innerHTML = choosing ? data.buyers.map(b => `<button type="button" data-option="${b}">${b}</button>`).join('') : ''; };
    app.innerHTML = `<h1>供应商</h1><input data-field="search" aria-label="搜索">${btn('clear', '清除条件')}${btn('reassign', '改派')}<div id="who"></div><div id="list"></div>`;
    on('input', '[data-field=search]', el => { q = el.value; body(); });
    on('change', '[type=checkbox]', (el, row) => (el.checked ? picked.add(row) : picked.delete(row)));
    on('click', '[data-action=clear]', () => { q = $('[data-field=search]').value = ''; body(); });
    on('click', '[data-action=reassign]', () => { choosing = true; body(); });
    on('click', '[data-option]', el => { for (const r of data.rows) if (picked.has(r.id)) r.owner = el.dataset.option; choosing = false; body(); });
    body();
  },
  'purchase-request'() {
    let editing = false, note = '';
    const sum = () => money(data.rows.reduce((n, r) => n + r.qty * r.price, 0));
    const draw = () => { app.innerHTML = `<h1>采购申请单 ${data.no}</h1>${note}${editing ? btn('save', '保存') : btn('edit', '编辑')}${list(data.rows, r => `${esc(r.name)} ${editing ? `<input data-field="qty" aria-label="数量" value="${r.qty}">` : `<span data-field="qty">${r.qty} ${esc(r.unit)}</span>`} ${money(r.price)}${r.price > r.standard ? ' 高于标准价' : ''}`)}<p>合计 <b data-field="total">${sum()}</b></p>`; };
    on('click', '[data-action=edit]', () => { editing = true; draw(); });
    on('input', '[data-field=qty]', (el, row) => { data.rows.find(r => r.id === row).qty = el.value; $('[data-field=total]').textContent = sum(); });
    on('click', '[data-action=save]', () => { const bad = data.rows.find(r => !Number(r.qty)); note = bad ? say('error', `${esc(bad.name)}没有填数量`) : say('result', '已保存'); editing = !!bad; draw(); });
    draw();
  },
  'approval-worklist'() {
    let rows = data.rows, open = null, last = null, note = '';
    const draw = () => { app.innerHTML = `<h1>待审批</h1>${last ? btn('undo', '撤销') : ''}${note}${open ? `<label>退回原因 <input data-field="reason"></label>${btn('reject-confirm', '退回申请')}` : ''}${list(rows, r => `${esc(r.title)} ${esc(r.person)} ${esc(r.detail)} ${esc(r.state)} ${r.state === '等你审批' ? btn('approve', '通过') + btn('reject', '退回') : ''}`)}`; };
    const remove = row => { last = rows; rows = rows.filter(r => r.id !== row); open = null; note = ''; draw(); };
    on('click', '[data-action=approve]', (el, row) => remove(row));
    on('click', '[data-action=reject]', (el, row) => { open = row; draw(); });
    on('click', '[data-action=reject-confirm]', () => { if ($('[data-field=reason]').value.trim()) return remove(open); note = say('error', '退回要写原因'); draw(); });
    on('click', '[data-action=undo]', () => { rows = last; last = null; draw(); });
    draw();
  },
  'equipment-record'() {
    app.innerHTML = `<h1>${esc(data.name)}</h1><p>${esc(data.code)}</p><p data-field="state">${esc(data.state)}</p><p data-field="next_maintenance">${esc(data.next_maintenance)}</p><p data-field="last_fault">${esc(data.last_fault)}</p>`;
  },
  'customer-form'() {
    if (!data.order) { app.innerHTML = say('empty', '找不到这张送货单，联系发货方重新发送链接'); return; }
    let busy = false;
    app.innerHTML = `<h1>到货签收</h1><p>${esc(data.order)}</p><p>${esc(data.item)} 发货 ${data.sent}</p><form><label>收货人 <input data-field="receiver"></label><label>收货时间 <input type="datetime-local" data-field="time"></label><label>实收数量 <input data-field="received"></label><label id="less" hidden>少收说明 <input data-field="shortage"></label><button type="button" data-option="有">有破损</button><button type="button" data-option="没有">没有破损</button><label id="photo" hidden>破损照片 <input type="file" data-field="photo"></label>${btn('submit', '提交签收')}</form><div id="note"></div>`;
    on('click', '[data-option]', el => { $('#photo').hidden = el.dataset.option !== '有'; });
    on('input', '[data-field=received]', el => { $('#less').hidden = !(Number(el.value) < data.sent); });
    on('click', '[data-action=submit]', async () => { if (busy) return; busy = true; const ok = (await fetch('./submit', {method: 'POST'})).ok; busy = ok; $('#note').innerHTML = ok ? say('result', '已签收') : say('error', '没有提交成功，内容还在，再点一次提交'); });
  },
  'notify-settings'() {
    app.innerHTML = `<h1>通知设置</h1>${list(data.rows, r => `${esc(r.name)} <label><input type="checkbox" data-field="site" checked>站内信</label><label><input type="checkbox" data-field="mail">邮件</label>`)}<label><input type="checkbox" data-field="quiet" checked>免打扰</label><input type="time" aria-label="开始" data-field="quiet-from" value="${data.quiet[0]}"><input type="time" aria-label="结束" data-field="quiet-to" value="${data.quiet[1]}"><div id="note"></div>`;
    on('change', '[type=checkbox]', el => { if (el.dataset.field === 'quiet') for (const t of app.querySelectorAll('[type=time]')) t.disabled = !el.checked; $('#note').innerHTML = say('result', '已保存'); });
  },
  'stock-table'() {
    let sign = 0;
    const gap = r => (r.counted == null ? 0 : (r.counted - r.book) * r.price);
    const draw = () => { app.innerHTML = `<h1>库存盘点差异</h1>${btn('sort-amount', '差异金额')}${list(sign ? data.rows.toSorted((a, b) => sign * (Math.abs(gap(a)) - Math.abs(gap(b)))) : data.rows, r => `${esc(r.name)} ${r.counted == null ? '–' : r.counted - r.book} ${money(Math.abs(gap(r)))}`)}`; };
    on('click', '[data-action=sort-amount]', () => { sign = sign === -1 ? 1 : -1; draw(); });
    draw();
  },
  'page-states'() {
    const owner = data.owner_of_permission, states = {loading: '<p aria-busy="true">正在加载项目</p>', empty: say('empty', '还没有项目，新建第一个项目'), error: say('error', '没有加载出来，网络断开了') + btn('retry', '重试'), denied: say('denied', `没有查看项目的权限，找${owner}开通`)};
    const draw = state => { app.innerHTML = `<h1>项目</h1>${states[state] ?? list(data.rows, r => esc(r.name))}`; };
    on('click', '[data-action=retry]', () => draw());
    draw(query.get('state'));
  },
  'long-content-fix'() { app.innerHTML = `<h1>名单</h1>${list(data.rows, r => `<div>${esc(r.customer)}</div><div>${esc(r.code)}</div><b data-field="amount">¥${r.amount}</b><div>${esc(r.note || '未填写')}</div>`)}`; },
  'three-variants'() {
    let variant = 'a', open = null;
    const order = r => `<div data-id="${esc(r.id)}" ${r.line ? `data-line="${r.line}"` : ''}>${esc(r.id)} ${r.hours} 小时 ${btn('assign', '安排')}${open === r.id ? data.lines.map(l => `<button type="button" data-option="${l}">${l}</button>`).join('') : ''}</div>`;
    const layouts = {a: () => data.rows.map(order).join(''), b: () => [...data.lines, undefined].map(l => `<h2>${l ?? '没安排'}</h2>${data.rows.filter(r => r.line === l).map(order).join('')}`).join(''), c: () => `<table><tr>${[...data.rows].reverse().slice(0, 60).map(r => `<td>${order(r)}</td></tr><tr>`).join('')}</tr></table>`};
    const draw = () => { app.innerHTML = `<h1>明天的工单</h1>${['a', 'b', 'c'].map(v => btn(`variant-${v}`, `方案 ${v}`)).join('')}<div data-total="${data.rows.length}">${data.rows.length ? layouts[variant]() : say('empty', '明天没有要安排的工单')}</div>`; };
    on('click', '[data-action^=variant-]', el => { variant = el.dataset.action.at(-1); open = null; draw(); });
    on('click', '[data-action=assign]', (el, row) => { open = row; draw(); });
    on('click', '[data-option]', (el, row) => { data.rows.find(r => r.id === row).line = el.dataset.option; open = null; draw(); });
    draw();
  },
};
PAGES[id]();
