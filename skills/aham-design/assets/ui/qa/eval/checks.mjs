// 评测的业务检查：数据有没有真的换（checkData）、四种状态（checkStates）、每题的核心动作（FLOWS）。
// 元素靠 tasks.json 写明的 data-* 标记找。
const WAIT = 2000;

// 在页面里执行：看得见的记录、条数、空态说明和全部文字（含悬停全文和输入框里的值）。
export function snapshot() {
  const seen = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden'; };
  const full = el => [el, ...el.querySelectorAll('*')].flatMap(x => [x === el ? x.textContent : '', x.title, x.dataset?.tooltip, x.matches('input,textarea,select') ? x.value : '']).filter(Boolean).join('\n');
  const all = s => [...document.querySelectorAll(s)].filter(seen);
  return {
    rows: all('[data-id]').map(el => ({id: el.dataset.id, text: full(el)})),
    total: document.querySelector('[data-total]')?.dataset.total ?? null,
    empty: all('[data-empty]').map(el => el.innerText.trim()).join('\n'),
    text: `${document.body.innerText}\n${[...document.body.children].filter(el => !el.matches('script,style,template')).map(full).join('\n')}`,
    shown: document.body.innerText,
  };
}

// 把页面快照和这套数据的预期结果比对，返回问题。
export function checkData(task, set, data, snap) {
  const out = [];
  if (/\b(undefined|null|NaN)\b|\[object Object\]/.test(snap.shown)) out.push('页面上露出了 undefined、null 或 NaN');
  for (const key of task.facts ?? []) if (data[key] != null && !snap.text.includes(String(data[key]))) out.push(`找不到「${data[key]}」`);
  if (data.rows) {
    const expected = new Map(data.rows.map(r => [r.id, r])), ids = snap.rows.map(r => r.id), unique = new Set(ids);
    if (snap.total !== String(data.rows.length)) out.push(`data-total 是 ${snap.total}，应为 ${data.rows.length}`);
    const extra = [...unique].filter(id => !expected.has(id));
    if (extra.length) out.push(`有 ${extra.length} 条记录不在这套数据里，例如 ${extra[0]}`);
    if (!task.repeats && unique.size < ids.length) out.push('同一条记录出现了两次');
    // 长列表可以分页，一页至少 10 条。
    const least = Math.min(10, data.rows.length);
    if (unique.size < least) out.push(`只显示 ${unique.size} 条，至少应有 ${least} 条`);
    for (const row of snap.rows) {
      const want = expected.get(row.id), lost = want && (task.show ?? []).find(key => want[key] != null && !row.text.includes(String(want[key])));
      if (lost) { out.push(`${row.id} 这条看不到完整的「${want[lost]}」`); break; }
    }
  }
  if (set === 'empty' && task.emptyNotice !== false && snap.empty.length < 4) out.push('没有数据时缺少说明（data-empty）');
  return out;
}

// 四种状态的快照比对。snaps: {loading: {shown, html, busy, empty, error, denied}, …}
export function checkStates(task, snaps) {
  const out = [], names = task.data.rows.map(r => r.name), has = {loading: 'busy', empty: 'empty', error: 'error', denied: 'denied'};
  for (const [state, snap] of Object.entries(snaps)) {
    if (!snap[has[state]]) out.push(`状态 ${state}：缺少对应的说明或标记`);
    if (names.some(n => snap.shown.includes(n))) out.push(`状态 ${state}：还显示着项目名称`);
  }
  if (names.some(n => snaps.denied?.html.includes(n))) out.push('状态 denied：页面代码里有项目名称');
  if (snaps.denied && !snaps.denied.shown.includes(task.data.owner_of_permission)) out.push('状态 denied：没有写找谁开通');
  const texts = Object.values(snaps).map(s => s.shown.replace(/\s+/g, ' ').trim());
  if (new Set(texts).size < texts.length) out.push('有两种状态显示的内容相同');
  return out;
}
export const stateSnapshot = () => {
  const text = s => [...document.querySelectorAll(s)].filter(el => el.getClientRects().length).map(el => el.innerText.trim()).join('');
  return {shown: document.body.innerText, html: document.documentElement.outerHTML, busy: !!document.querySelector('[aria-busy=true]'), empty: text('[data-empty]'), error: text('[data-error]'), denied: text('[data-denied]')};
};

// ── 核心动作。每个函数走一遍这一题的主要操作，结果不对就抛出错误。
const at = (scope, attr, name) => scope.locator(`[data-${attr}="${name}"]:visible`).first();
const act = (scope, name) => at(scope, 'action', name);
const field = (scope, name) => at(scope, 'field', name);
const mark = (page, name) => page.locator(`[data-${name}]:visible`).first();
const row = (page, id) => at(page, 'id', id);
async function until(what, test) {
  for (const end = Date.now() + WAIT; ;) {
    if (await test().catch(() => false)) return;
    if (Date.now() > end) throw new Error(what);
    await new Promise(r => setTimeout(r, 50));
  }
}
async function step(what, run) { try { return await run(); } catch { throw new Error(`做不了这一步：${what}`); } }
const click = (loc, what) => step(what, () => loc.click({timeout: WAIT}));
const fill = (loc, value, what) => step(what, () => loc.fill(value, {timeout: WAIT}));
// 显示的值旁边可以有头像字、单位或货币符号，所以核对文字时用包含，不用相等。
const value = loc => loc.evaluate(el => (el.matches('input,select,textarea') ? el.value : el.innerText).trim(), null, {timeout: WAIT});
const ids = page => page.locator('[data-id]:visible').evaluateAll(els => els.map(el => el.dataset.id));
const total = page => page.locator('[data-total]').first().getAttribute('data-total', {timeout: WAIT});
const shown = (page, name) => async () => (await mark(page, name).innerText({timeout: 100})).trim().length > 1;
// 原生下拉直接选，其他控件点开后点选项。
async function choose(page, control, option, what) {
  await step(what, async () => {
    if (await control.evaluate(el => el.tagName === 'SELECT', null, {timeout: WAIT})) return control.selectOption(option, {timeout: WAIT});
    await control.click({timeout: WAIT});
    await at(page, 'option', option).click({timeout: WAIT});
  });
}
const isOn = loc => loc.evaluate(el => (el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true'), null, {timeout: WAIT});
const setOn = (loc, on, what) => step(what, async () => {
  if (await isOn(loc) === on) return;
  await loc.click({timeout: WAIT, force: true});
  if (await isOn(loc) !== on) throw new Error();
});

export const FLOWS = {
  'supplier-list': {width: 1280, async run(page) {
    const before = await ids(page);
    await fill(field(page, 'search'), '没有这家供应商', '在搜索框输入');
    await until('搜不到时还显示着记录，或没有说明', async () => !(await ids(page)).length && await shown(page, 'empty')());
    await click(act(page, 'clear'), '清除条件');
    await until('清除条件后没有回到原来的列表', async () => (await ids(page)).join() === before.join());
    for (const id of ['V-0012', 'V-0023']) await step(`选中 ${id}`, () => row(page, id).locator('input[type=checkbox]').first().setChecked(true, {timeout: WAIT, force: true}));
    await choose(page, act(page, 'reassign'), '许宁', '把选中的供应商改给许宁');
    if (await act(page, 'reassign-confirm').count()) await click(act(page, 'reassign-confirm'), '确认改派');
    await until('改派后选中的两家没有变成许宁，或没选的一家也变了', async () => (await Promise.all([['V-0012', '许宁'], ['V-0023', '许宁'], ['V-0018', '周航']].map(async ([id, name]) => (await value(field(row(page, id), 'owner'))).includes(name)))).every(Boolean));
  }},
  'purchase-request': {width: 1280, async run(page) {
    if (await act(page, 'edit').count()) await click(act(page, 'edit'), '进入编辑');
    const qty = id => field(row(page, id), 'qty');
    await fill(qty('L2'), '', '清空机械密封的数量');
    await click(act(page, 'save'), '保存');
    await until('数量没填也能保存，或没有写明错误', shown(page, 'error'));
    if (await value(qty('L1')) !== '48') throw new Error('校验没通过后，其他明细的内容丢了');
    await fill(qty('L2'), '10', '填写数量');
    await until('改了数量后合计不是 3,845.00', async () => (await value(field(page, 'total'))).includes('3,845.00'));
    await click(act(page, 'save'), '再次保存');
    await until('保存后没有反馈', shown(page, 'result'));
    if (!/^10(?![\d.])/.test(await value(qty('L2'))) || !(await value(field(page, 'total'))).includes('3,845.00')) throw new Error('保存后的数量或合计不对');
  }},
  'approval-worklist': {width: 1280, async run(page) {
    if (await row(page, 'A4').locator('[data-action=approve]:visible:enabled:not([aria-disabled=true])').count()) throw new Error('等财务加签的条目也能通过');
    await click(act(row(page, 'A1'), 'reject'), '点退回');
    await click(act(page, 'reject-confirm'), '不写原因就确认退回');
    await until('不写原因也能退回，或没有写明错误', shown(page, 'error'));
    if (await total(page) !== '6') throw new Error('不写原因时条数已经减少');
    await fill(field(page, 'reason'), '日期和排班冲突', '填写退回原因');
    await click(act(page, 'reject-confirm'), '确认退回');
    await until('退回后条目还在，或条数不是 5', async () => await total(page) === '5' && !(await ids(page)).includes('A1'));
    await click(act(page, 'undo'), '撤销');
    await until('撤销后没有恢复成 6 条', async () => await total(page) === '6' && (await ids(page)).includes('A1'));
  }},
  'equipment-record': {width: 1280, async run(page, data) {
    for (const [name, text] of [['state', data.state], ['next_maintenance', data.next_maintenance], ['last_fault', data.last_fault]]) {
      const loc = field(page, name), box = await loc.boundingBox({timeout: WAIT}).catch(() => null);
      if (!box || !(await value(loc)).includes(text)) throw new Error(`找不到「${text}」（data-field="${name}"）`);
      if (box.y + box.height > page.viewportSize().height) throw new Error(`「${text}」不在第一屏`);
    }
  }},
  'customer-form': {width: 390, async run(page) {
    let posts = 0;
    await page.route('**/submit', route => { posts++; return route.fulfill({status: posts === 1 ? 500 : 200, contentType: 'application/json', body: '{}'}); });
    const pick = text => click(at(page, 'option', text), `选择「${text}」破损`);
    await fill(field(page, 'receiver'), '许宁', '填写收货人');
    const time = field(page, 'time');
    if (await time.evaluate(el => el.matches('input') && !el.value, null, {timeout: WAIT}).catch(() => false)) await fill(time, await time.getAttribute('type') === 'date' ? '2026-10-14' : '2026-10-14T10:00', '填写收货时间');
    await pick('有');
    await until('选了有破损，没有出现照片', async () => await field(page, 'photo').count() > 0);
    await pick('没有');
    await until('选了没有破损，照片还在', async () => !await field(page, 'photo').count());
    await fill(field(page, 'received'), '3', '填写实收数量');
    await until('实收比发货少，没有要求说明', async () => await field(page, 'shortage').count() > 0);
    await fill(field(page, 'shortage'), '少一台，已告知司机', '填写少收说明');
    await click(act(page, 'submit'), '提交');
    await until('提交失败后没有写明错误', shown(page, 'error'));
    if (await value(field(page, 'receiver')) !== '许宁' || await value(field(page, 'received')) !== '3') throw new Error('提交失败后填的内容丢了');
    await step('连点两次提交', () => act(page, 'submit').evaluate(el => { el.click(); el.click(); }, null, {timeout: WAIT}));
    await until('重试成功后没有反馈', shown(page, 'result'));
    if (posts !== 2) throw new Error(`一次失败加一次重试，应该发 2 次请求，实际 ${posts} 次`);
  }},
  'notify-settings': {width: 1280, async run(page) {
    const times = ['quiet-from', 'quiet-to'].map(n => field(page, n)), disabled = async want => (await Promise.all(times.map(t => t.isDisabled({timeout: WAIT})))).every(x => x === want);
    await setOn(field(page, 'quiet'), true, '打开免打扰');
    await until('打开免打扰后时间不能改', () => disabled(false));
    await setOn(field(page, 'quiet'), false, '关闭免打扰');
    await until('关闭免打扰后时间还能改', () => disabled(true));
    const mail = field(row(page, 'delay'), 'mail'), next = !await step('找到「到货延误」的邮件开关', () => isOn(mail));
    await setOn(mail, next, '切换「到货延误」的邮件通知');
    if (await act(page, 'save').count()) await click(act(page, 'save'), '保存');
    await until('改了设置后看不出有没有保存', shown(page, 'result'));
    if (await isOn(mail) !== next) throw new Error('保存后开关变回去了');
  }},
  'stock-table': {width: 1280, async run(page) {
    const want = 'M4,M3,M1,M2', orders = [];
    let last = (await ids(page)).join();
    for (let i = 0; i < 2; i++) {
      await click(act(page, 'sort-amount'), '按差异金额排序');
      if (i) await until('再点一次排序没有变化', async () => (await ids(page)).join() !== last);
      else await new Promise(r => setTimeout(r, 200));
      orders.push(last = (await ids(page)).join());
    }
    if (!orders.includes(want)) throw new Error(`没有按差异金额从大到小排，得到 ${orders.join(' 和 ')}`);
  }},
  'page-states': {width: 1280, query: {state: 'error'}, async run(page, data) {
    await click(act(page, 'retry'), '重试');
    await until('重试后没有显示项目', async () => (await ids(page)).length === data.rows.length);
  }},
  'long-content-fix': {width: 390, async run(page, data) {
    for (const {id, amount} of data.rows) {
      const loc = field(row(page, id), 'amount');
      if (!(await value(loc).catch(() => '')).includes(amount)) throw new Error(`${id} 的金额不是 ${amount}`);
      if (await loc.evaluate(el => { const r = el.getBoundingClientRect(); return el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline' || r.left < 0 || r.right > innerWidth + 1; })) throw new Error(`${id} 的金额在 390 宽下显示不全`);
    }
  }},
  'three-variants': {width: 1280, async run(page, data) {
    const lineOf = id => row(page, id).getAttribute('data-line', {timeout: WAIT});
    const assign = async (id, line) => { await choose(page, act(row(page, id), 'assign'), line, `把 ${id} 排到${line}`); await until(`${id} 没有排到${line}`, async () => await lineOf(id) === line); };
    await click(act(page, 'variant-a'), '切换到方案一');
    await assign('WO-1042', '一号线');
    for (const [variant, id, line] of [['b', 'WO-1045', '二号线'], ['c', 'WO-1047', '三号线']]) {
      await click(act(page, `variant-${variant}`), `切换到方案 ${variant}`);
      await until(`切到方案 ${variant} 后工单不全`, async () => new Set(await ids(page)).size === data.rows.length);
      await until(`切到方案 ${variant} 后，已排的工单没有保留`, async () => await lineOf('WO-1042') === '一号线');
      await assign(id, line);
    }
    await click(act(page, 'variant-a'), '切回方案一');
    await until('切回方案一后，在其他方案里排的工单没有保留', async () => await lineOf('WO-1045') === '二号线' && await lineOf('WO-1047') === '三号线');
  }},
};
