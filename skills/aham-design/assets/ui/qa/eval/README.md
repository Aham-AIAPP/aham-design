# 设计评测

[tasks.json](tasks.json) 固定 10 道界面题，用来比较两版规范的效果。题目、数据和检查项都不随规范改动。

## 运行步骤

1. 固定条件：同一个模型、同一档推理强度、同样的工具环境，每题一个新会话。会话里只有被测版本的 aham-design 插件。
2. 运行 `node qa/eval/score.mjs prepare <成绩目录>`，得到每题的 `prompt.md` 和 `data.json`。
3. 逐题把 `prompt.md` 和 `data.json` 原样交给模型，不补充说明。第一次交付的成品存到 `<成绩目录>/<任务 id>/`。
4. 需要修改时继续对话，到自动检查和人工项都通过为止，记下修改的轮数。第一次就通过记 0。
5. 按下面的格式写 `<成绩目录>/run.json`。`review` 按 tasks.json 里 `review` 的顺序填，每条由人看过第一次交付的成品后填 `true` 或 `false`。
6. 运行 `node qa/eval/score.mjs run <成绩目录>`。

```json
{
  "model": "模型 id",
  "effort": "推理强度",
  "tools": "工具和版本，例如 Claude Code 2.1",
  "spec": "被测规范的提交号",
  "date": "2026-12-28",
  "tasks": { "supplier-list": { "review": [true, true, false], "rounds": 1 } }
}
```

旧版成绩用旧版提交做题，用同一份评分程序评分。成品和截图存在仓库外，仓库里只放题目和脚本。

## 自动检查

| 检查 | 内容 |
|---|---|
| 版式 | 电脑 1280、触屏平板 1280、触屏手机 390，检查项和挤压测试相同 |
| 数据 | 正常、极端、空三套，核对记录 id、条数、完整的长名称和长编号、空数据说明。数据由评分程序提供，规则见 [fixtures.mjs](fixtures.mjs) |
| 状态 | 加载、没有数据、加载失败、没有权限各不相同，没有权限时页面代码里也没有项目名称 |
| 核心动作 | 每题走一遍主要操作并核对结果，步骤见 [checks.mjs](checks.mjs) 的 `FLOWS` |

页面上的日期固定为 2026-10-14。

## 结论

| 结论 | 条件 |
|---|---|
| 通过 | 自动检查没有问题，人工项全部为 `true` |
| 未通过 | 自动检查有问题，或有人工项为 `false` |
| 未测 | 没有成品，或自动检查通过但人工项没评完。不算通过 |

## 验收线

`node qa/eval/score.mjs compare <旧版目录> <新版目录>` 先判断能不能比较。题目、评分程序、模型、推理强度、工具环境、浏览器和页面日期都要相同，缺少记录、题目重复或轮数不是 0 和正整数时不比较。

可以比较时，下面三条都满足才算达标：

- 十题都测完。
- 新版一次通过至少 8 题，并且不少于旧版。
- 平均修正轮数比旧版少 20% 以上。旧版已经是 0 时，新版保持 0。

## 外观、任务和截图

一次通过率只说明能不能用。外观、真人操作和截图差异各出一份报告，分开看，不求平均：任何一份有阻断问题都不能宣布达标。

### 匿名盲评

1. `node qa/eval/blind.mjs pack <旧版目录> <新版目录> <输出目录>`。只放两版都通过自动检查的题，甲乙先后随机，验收线同时写死。要比品牌时加 `--reference <参考图>`。
2. 把 `<输出目录>/评审/` 发给产品、设计、业务各至少一人，打开 `index.html` 打分后导出文件。参与过设计的人可以打分，但不能代表所在方面。`key.json` 收齐前不打开、不外发。
3. `node qa/eval/blind.mjs report <输出目录> <评分.json>…`，得到 `blind-report.json`。

七个维度取中位数，按「中位数 ÷ 5 × 权重」相加。新版至少 80 分、比旧版高 5 分以上，每个维度不低于 3，才算外观达标。旧版已有 90 分时，改为不降分，并由人确认改善了至少一个已确认的问题。

### 任务测试

每个场景找至少 5 名对应岗位的人，旧版和新版各做一遍，难度相同、数据不同，一部分人先做旧版，一部分人先做新版。按下面的格式记录，运行 `node qa/eval/usertest.mjs <记录.json>`。

```json
{ "scenes": [ { "scene": "到货处理", "participants": [ {
  "id": "P1", "role": "采购员", "first": "before",
  "before": { "done": true, "hints": 0, "seconds": 95, "misclicks": 2, "critical": 0 },
  "after": { "done": true, "hints": 0, "seconds": 70, "misclicks": 0, "critical": 0, "nextStep": true }
} ] } ] }
```

`hints` 是提示次数，`critical` 是写错数据、丢数据这类关键误操作，`nextStep` 是能不能指出下一步该做什么。新版要有八成的人独立完成、能指出下一步，没有关键误操作，耗时中位数不变慢。

### 截图回归

示例页的外观变化用已有的两个脚本查，旧版放在另一个工作目录：

```bash
node qa/screenshots.mjs --root <旧版的 assets/ui> --out qa-results/before
node qa/screenshots.mjs --out qa-results/after
node qa/compare-shots.mjs qa-results/before qa-results/after
```

先对同一版截三次，量出噪声，再定 `--max-pixels`。每处差异都要有人看过，说明原因。

## 修改评分程序

改完运行 `npm run test:eval`：做对的参考页（[reference.js](reference.js)）要全部通过，故意做坏的要被拦住。参考页只供自测，不是设计样例，做题时不给模型看。
