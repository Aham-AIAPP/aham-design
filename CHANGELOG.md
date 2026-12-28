# 变更记录

本文件按 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的格式记录变更，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

本仓库只放 aham-design 插件，2026-11-01 从 Aham-AIAPP/aham-app（原 aham-plugins）拆出，保留了插件目录的提交历史。1.0.1 及以前是 aham-design 和 aham-app 同步发版时的记录，原样保留。

## [Unreleased]

### 变更

- 从 aham-app 仓库拆出为独立仓库，插件放在仓库根目录。插件市场仍在 aham-app 仓库，市场名 aham-plugins 不变。插件内容不变。
- 测试和说明里的路径改为仓库根目录下的路径。
- 公开检查读取中文文件名的测试改为在临时仓库里建一个中文文件名的文件，不再依赖本仓库里的文件。

### 修复

- Windows 上生成 Word 报「拒绝访问」：整理属性顺序时，源文件还开着就被替换。改为关闭后再替换。
- Windows 上克隆后 `npm run check` 报生成文件过期：新增 `.gitattributes`，检出统一用 LF。
- Windows 上产品检查没有跳过 `vendor/` 目录。
- 公开检查按 UTF-8 读 git 的输出，不再随系统编码出错。
- CI 新增 Windows 任务，运行 Python 测试和界面检查。
- 公开检查漏查中文文件名：git 默认把中文路径转义后输出，检查脚本按转义后的名字读不到文件，会静默跳过。改为按原样读取路径后，仓库里 12 个中文文件名的文件纳入检查，现有内容全部通过。新增一项测试覆盖这种情况。插件内容不变。

## [1.3.0] - 2026-12-28

新增界面设计的步骤说明和配套工具，修正触屏点击高度、无障碍和失效链接。

### 新增

- `references/workflow/`：调研、多方案对比、极端数据检查、独立评审、规则学习五篇步骤说明和模板。技能说明按改动范围写明读哪几篇。
- 示例页 `examples/variants.html`：同一任务的三种页面结构，切换方案时已处理的结果保留。
- `qa/variant-bar.mjs`：方案切换条，切换方案和数据，附取舍说明。只用于评审，不进产品。
- `qa/stress.mjs`（`npm run stress`）：三套数据、四档宽度的挤压测试，也能检查产品页面。CI 在 Chromium 和 WebKit 里运行。
- 列表示例页支持 `?data=stress` 和 `?data=empty`。
- `qa/eval/`：10 道固定的评测题、评分脚本和验收线。
- 公开检查核对图片：每张图片要有人看过并登记在 `scripts/reviewed_images.json`，没登记或登记后改过的不通过。

### 修复

- 手机宽度和触屏上，列表里的按钮和复选框点击高度从 43px 改为 44px。触屏上的列表行随之从 44px 变成 44.5px。
- 单选组一项都没选时，不再把每个圆点画成实心。
- 表格里的复选框恢复规范样式。原来被表格输入框的样式盖掉，显示成浏览器默认的样子。
- 单选和复选项在手机宽度和触屏上高 44px，原来是 32px。
- 快捷键列表里的左右方向键显示成 ← →。
- 控件总览的占位加载示例给没有角色的元素写了 `aria-label`，读屏软件会忽略。补上 `role="group"`。
- 规则 9.1 写明 `npm run check` 实际运行的五条命令和 CI 文件名。
- 删去规则 9.4 和第 11 章里指向不存在的调研文件的链接。
- README 的版本号改为当前版本。

## [1.2.0] - 2026-12-02

在 Orchidea 管理后台的原型上照规范做页面时，发现几处规则互相打架或说得不清，这一版改正。

### 新增

- 等宽文字类 `.wb-code`，用于代码、密钥、权限标识和文件路径，字体取 `--wb-mono`。原来规则 2.4 只给了变量，产品要自己写类。契约写进 `components/text.json`。

### 变更

- 产品检查（9.9）放行两种 `style=`：`<col>` 只写列宽，以及只设自定义变量（例如树形表格的 `--wb-level`）。列宽和来自数据的值没有对应的类名，原来照示例页写的表格会被判失败。新增一项测试。
- 示例页里其余的 `style=` 改成页面自己的类名，页面显示不变（逐页比对了元素位置和尺寸）。示例页现在能通过产品检查。
- 8.7 AI 判断：「确认判断」就是这一页的下一步时用主按钮；同一任务层已经有主按钮时（例如单据头的「通过」）改用普通按钮。原来固定写成主按钮，和 3.2「一个任务层一个主按钮」冲突。场景示例页的「驳回」改成规则写的文字按钮。
- 3.12 写明单据的审批级次列在汇总栏、不画阶段条（5.9），记录详情页的审核阶段画成阶段条。
- 4.8 和 5.1 写明两种折叠记录排序不同的原因：动态带评论框，按正序；单据的变更记录没有评论框，按倒序。
- `references/app.md` 和技能说明里「9.5 的十二项」改为十四项，和 9.5 实际条数一致。

## [1.1.0] - 2026-11-26

新增输入框占位文字的颜色。原规则让占位文字和次要文字同色，深色模式下占位文字和已填的值不易分清。

### 新增

- `tokens.json` 新增 `color.gray_dark.placeholder` `#7C838F`，对深色底色 4.79:1。亮色占位文字取灰 13 `#6B7482`，对白底 4.72:1。
- 界面新增变量 `--wb-placeholder`，`.wb-field::placeholder` 改用它。增强对比度时和 `--wb-muted` 一样换成灰 16。
- 对比度检查新增「输入框的占位文字」一对，最低 4.5:1。

### 变更

- 灰 13 的用途加上界面占位文字，灰 14 的用途去掉占位文字。
- 主题生成器给正文、次要文字和占位文字加 4.5:1 的下限：底色较浅时，生成的文字色往深处调到 4.5:1。
- 规则 2-视觉 2.1、9-验收 9.5 和 references/app.md 写明占位文字用 `--wb-placeholder`。示例总览页的颜色表把 `faint` 的用途改为「图标和禁用文字」。
- `tokens.json` 的 `$meta.version`、界面部分和插件版本改为 1.1.0。

## [1.0.1] - 2026-11-01

两个插件的中文显示名配成一对：「Aham 设计规范」和「Aham 应用技能」。插件标识、技能、取值和引擎都不变，已安装的用户更新即可。

### 变更

- aham-design 的显示名由「Aham Design」改为「Aham 设计规范」，插件说明和插件市场说明以「Aham 设计规范」开头。`tokens.json` 的 `$meta.version` 仍是 1.0.0：它是取值的版本，写进 Word 的样式信息，这次取值没有变。
- aham-app 的显示名由「Aham App」改为「Aham 应用技能」。
- aham-app 的说明改为「Aham 应用技能：按 Aham 设计规范（aham-design）把材料做成方案级、汇报级的 PPT（aham-ppt-proposal）」，插件市场里的说明同样以「Aham 应用技能」开头。

## [1.0.0] - 2026-11-01

第一个版本。三个旧仓库的内容并入本仓库，拆成 aham-design 和 aham-app 两个插件。全部视觉取值按取值决议表统一，写进 `plugins/aham-design/tokens.json`。

### 来源

| 旧仓库 | 迁入时的版本 | 迁入位置 |
|---|---|---|
| Aham-AIAPP/aham-word | 0.3.1 之后的 main | aham-design 的 `skills/aham-word`。规范说明和样张内容迁入；排版引擎换成原文档引擎（另一套文档技能里与业务无关的通用部分），改名 `aham_doc` |
| Aham-AIAPP/aham-ppt | 5.0.0 | 排版引擎 html2pptx、视觉检查和范例库迁入 aham-design 的 `skills/aham-ppt`；八阶段方案流程迁入 aham-app 的 `skills/aham-ppt-proposal` |
| Aham-AIAPP/aham-ui | 10.1.1 之后的 main | 样式、脚本、规则、组件契约和示例页迁入 aham-design 的 `skills/aham-design/assets/ui`；给 AI 的读取说明改写成 `references/app.md` |

### 新增

- `tokens.json`：全部取值的唯一来源，分组 color、font、size、line、radius、shadow、layout、role。Word 引擎、网页渲染器、PPT 引擎和界面构建脚本都读它，代码里不写色值和字号。
- `aham-design` 技能：规范入口，五份规范 `document.md`、`table.md`、`ppt.md`、`web.md`、`app.md`。
- Word 引擎 `aham_doc` 的网页渲染器和网页审计，可以把同一份内容排成 Word 和网页预览。
- `scripts/check_public.py` 公开检查，`scripts/compare_outputs.py` 产出比对，`scripts/build_ppt_samples.py` PPT 基准样张。
- GitHub Actions 工作流 `.github/workflows/ci.yml`。

### 变更：按取值决议表统一的取值

- 品牌蓝合成一套蓝阶：蓝 336EE8、悬停 2A62D6、文字 2453C7、加重 1C45AC、浅蓝底 EEF2FC。文档里的蓝字一律用 2453C7。
- 中性灰全部换成冷灰：浅色 19 档（`color.gray.0`–`18`），深色一套（`color.gray_dark`）。换算时明度不变，色相统一为 260°。
- 语义色：成功 1F7A4D、警示 A15C07、错误 B42318、重点 C2410C。
- 分类色定为 6 种，次序改变。界面的标签和头像颜色跟着变。
- 字体：去掉 Inter、JetBrains Mono 和数字用的 Consolas。Word、Excel、PPT 文件统一用微软雅黑，中文、西文和数字同一种；网页和界面用系统字体栈；等宽字体只给代码块。PPT 预览页不再加载网络字体。
- 圆角只留三档：6px、8px 和胶囊。界面原来的 4px 改为 6px，12px 改为 8px。
- 阴影只留界面浮层的两档，卡片、面板、文档和 PPT 不用阴影。
- 对比度不足的颜色按规则改深：PPT 的墨三 7D8695 改为 6B7482；PPT 的橙 D4892A 改为 CE8422，青绿 17998A 保留。
- PPT 的底一 F6F7F9 改为 F6F8FB，浅蓝底 EAF0FD 改为 EEF2FC。
- Aham Word 文档随引擎更换改变：封面标题 32 磅改为 28 磅，图注、表注和页脚 9 磅改为 8.5 磅，正文 10.5 磅不变；文字色改为冷灰；正文行距、段距、首行缩进、页眉页脚距离和表格线改用原文档引擎的规则；表格改为三线表，表头不铺底色。

### 变更：决议表以外

- Word 页脚和表注的颜色是 muted 5D6675。决议表写的是 6B7482；新引擎沿用原文档引擎的颜色角色，没有单独改。
- Word 标题按元素对照：文首标题 22 磅、章标题 16 磅不变，节标题 13 磅改为 14 磅，新增 12 磅的小节标题。
- Word 表格数据字号改为 9 磅。表题、表注、目录、封面、页眉页脚、列表和引语改用原文档引擎的规则；装饰蓝线只留在封面、提示条和引语。
- Word 目录在生成时写入标题文字，页码要在 Word 里更新域，或运行 `update_toc_export.py` 后才有。
- PPT 预览页外框的深色模式颜色改读 `color.gray_dark`，只影响预览网页。
- 界面新增 `color.ui` 和 `layout.ui` 两组取值；高对比深色模式的线色按冷灰重算为 73777D。
- 界面示例页的业务数据换成中性内容：报价改成费用申请，客户和商机改成项目，客户方改成协作方。侧栏跳转字母随对象名称改变。
- 规范和说明里的禁用词按中文写作规则替换，不影响显示。

### 移除

- 报价相关的业务内容不进 aham-design，由使用它的应用技能自己实现。
- aham-ui 的旧截图、AGENTS.md 和单独的许可文件；许可统一为仓库根目录的 MIT。

迁移时逐项比对过新旧产出：Word 样张、PPT 样张和界面样式各有一份差异清单，没有放进本仓库。

[Unreleased]: https://github.com/Aham-AIAPP/aham-design/compare/aham-design--v1.0.1...HEAD
[1.0.1]: https://github.com/Aham-AIAPP/aham-app/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/Aham-AIAPP/aham-app/releases/tag/v1.0.0
