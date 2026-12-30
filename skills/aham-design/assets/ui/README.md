# Aham Design · 界面部分

本目录是 Aham Design 的界面部分，给电脑浏览器里的业务管理系统用。它包括设计理念、规则、样式、脚本、组件契约和示例页。当前版本 1.4.0。

总体标准是：界面退到业务对象后面，让人看清现在的状态和下一步，再用最少的操作做完。16 条原则和冲突时的取舍次序见 [设计理念.md](设计理念.md)，先读这一篇。

给 AI 的读取顺序和硬约束见技能目录的 [references/app.md](../../references/app.md)。

## 取值

全部取值来自插件根目录的 [tokens.json](../../../../tokens.json)，本目录不另存取值。

- [scripts/tokens.mjs](scripts/tokens.mjs) 写明每个 `--wb-*` 变量对应 tokens.json 的哪个键。
- [scripts/build.mjs](scripts/build.mjs) 读 tokens.json，生成 aham.css 的变量。它也改写规则里的色值表和对比度表。
- 构建脚本向上查找插件根目录的 tokens.json。也可以用环境变量 `AHAM_DESIGN_TOKENS` 指定文件。

## 目录

| 位置 | 内容 |
|---|---|
| [设计理念.md](设计理念.md) | 总体标准、16 条原则、冲突时的取舍次序 |
| [rules/](rules/) | 规则正文，十一个文件：总则、视觉、控件、页面、单据、反馈、键盘与命令、AI 协作、验收、数据格式、交互 |
| [components/](components/) | 组件契约，写明每个控件和组合的结构、类名、状态和键盘；[schema.json](components/schema.json) 规定契约的字段 |
| [src/](src/)、[js/](js/) | 样式和行为的源文件，按编号拼接 |
| [aham.css](aham.css)、[aham.js](aham.js) | 由构建脚本生成，页面只引这两个文件，不手改 |
| [aham.d.ts](aham.d.ts) | aham.js 的类型声明 |
| [examples/](examples/) | 示例页，数据全部虚构；侧栏写在 `_rail.html`，构建时复制进各页 |
| [assets/icons/](assets/icons/) | Lucide 图标（ISC 许可） |
| [docs/react.md](docs/react.md) | React 里的接入写法 |
| [scripts/](scripts/)、[tests/](tests/)、[qa/](qa/) | 构建、检查、测试和截图脚本；`qa/stress.mjs` 是挤压测试，`qa/variant-bar.mjs` 是方案切换条，`qa/scenes.mjs` 是场景用例，`qa/rule-checks.mjs` 是带编号的规则检查，[qa/studio/](qa/studio/index.html) 是设计实验室，`scripts/manifest.mjs` 生成版本清单，[qa/eval/](qa/eval/README.md) 是 10 道评测题 |

## 示例页

| 页面 | 演示内容 |
|---|---|
| [单据页](examples/document.html) | 费用申请单的关键信息、锚点栏、显示态、编辑态、页脚保存、草稿、校验、提交、审批、退回、作废、删除 |
| [打印预览](examples/print.html) | A4 版式、未生效标记、金额大写 |
| [列表页](examples/list.html) | 项目列表的筛选、视图、显示选项、分组、批量编辑、批量删除的结果、导出 |
| [工作清单](examples/worklist.html) | 待审批的费用申请，行内通过和退回，批量通过 |
| [记录详情页](examples/record.html) | 属性栏、折叠的动态、带附件的评论、AI 摘要 |
| [对外填报页](examples/form.html) | 单栏居中、分段进度、附件跟随问题 |
| [设置页](examples/settings.html) | 分区设置、立即生效、危险操作 |
| [三方案对比](examples/variants.html) | 同一任务的分组列表、时间轴和逐条处理，底部切换方案和数据，附取舍说明 |
| [到货处理](examples/arrivals.html) | 按延误排序、详情抽屉、批量催交、只重试失败的、只读和无权限 |
| [采购申请](examples/requisition.html) | 主子表录入，定位高于标准价的行，提交失败后内容还在 |
| [Pad 点检](examples/inspection.html) | 逐项填写、异常处置、撤销、按单号暂存 |
| [PDA 连续扫码](examples/scan.html) | 事件编号去重，断网续传，撤销 |
| [生产看板](examples/board.html) | 最后更新时间、数据过期、无数据 |
| [控件总览](examples/controls.html) | 按钮、输入框、选择控件、状态、标签、提示条、阶段条、时间线 |

## 检查

```bash
npm run build   # 由 tokens.json、src/、js/ 生成 aham.css 和 aham.js
npm run check   # 构建核对、lint、契约、主题生成和 node 测试
```

下面这些要用 Playwright 的 Chromium 和 WebKit，本机没有时跳过：

```bash
npm run test:browser   # 组件回归
npm run test:scenes    # 十个场景用例
npm run test:studio    # 设计实验室和规则反例
npm run stress         # 挤压测试
npm run shots          # 示例页截图
```

## 版本清单

使用方锁定一份版本，升级前先比较：

```bash
node <规范>/assets/ui/scripts/manifest.mjs --out aham-manifest.json --consumer 项目名   # 生成
node <规范>/assets/ui/scripts/manifest.mjs --verify aham-manifest.json --dir static/aham # 核对自己那份文件
node <规范>/assets/ui/scripts/manifest.mjs --diff 上一份.json                            # 列出不兼容和改动
```

在使用方项目里运行，路径按当前目录算。提交号只有在本规范的仓库里生成时才有；从装好的插件或副本生成时是 `null`，用版本号和文件摘要辨认。核对时只需要 `manifest.mjs` 这一个文件。回退时换回上一份文件和清单，再核对一遍。
