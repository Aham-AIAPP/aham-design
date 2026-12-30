# 跨格式核对

改了 `tokens.json`、aham-word 或 aham-ppt 引擎后，用 `scripts/compare_formats.py` 确认同一份内容在网页、Word、PPT 和 PDF 里的金额、流程、标题和页脚一致。

```bash
python scripts/compare_formats.py 输出目录            # 生成全部成品并核对
python scripts/compare_formats.py 输出目录 --strict   # 有未验证的项也返回 1
python scripts/compare_formats.py 输出目录 --check-only
```

输出目录里有成品、`report.json` 和 `report.md`。内容与成品不符时返回 1。

## 依赖

| 用途 | 需要 |
|---|---|
| 网页 | python-docx、lxml |
| Word、PPT、网页 PDF | 另需 Node.js，并在 `skills/aham-ppt/assets/html2pptx` 装好 npm 依赖和 Chromium |
| Word、PPT 转 PDF | Windows 上的 Microsoft Office，或 LibreOffice（不在 PATH 时用环境变量 `SOFFICE` 指定） |
| 读 PDF | pdfplumber |

缺哪样，相关的格写「未验证（缺……）」，不算通过。`--without word,powerpoint` 可以跳过不想启动的软件。

## 核对办法

- 内容在 `scripts/compare_formats.json`：标题、带分支和退回的流程、含小数和负数的金额表、合计、页脚。公司和人名都是虚构的。
- 从成品里重新抽取，不看生成时的编号。流程按方框、线段和箭头的位置认连接和方向；金额逐个比，合计用抽出的数重算。
- 「有差异」分两种：与内容不符的计入错误；格式本身的限制写明原因，不计入错误。

## 各格式怎样表达

| 内容 | 网页 | Word | PPT |
|---|---|---|---|
| 流程图 | 内联 SVG | SVG 图片加 PNG 备用图。引擎的泳道图只支持顺序步骤 | 方框、文字框和线段 |
| 金额表 | 表格 | Word 表格 | 文字框和线。引擎没有表格组件 |
| 页脚 | 文末一处 | 节的页脚，页码是域 | 每页一个文字框 |

## 已知差异

2026-12-28 实测。Windows 10.0.26300，Office 16.0.20625，LibreOffice 26.2.4.2，Chromium 141.0.7390.37，微软雅黑 6.31。八种成品的金额、合计、标题、页脚和流程连接都与内容一致，PDF 都嵌入微软雅黑。差异如下：

| 成品 | 差异 | 影响和处理 |
|---|---|---|
| Microsoft Word 导出的 PDF | 流程图里的文字看得见，但搜索和复制不到 | 要能搜索时改用 LibreOffice 导出 |
| 网页打印的 PDF | 第 2 页只有页尾 | 内容长度刚好占满一页，换内容会变 |
| PPTX | 连线没有连到方框上，折线拆成多段 | 挪方框时手动调线 |

Linux 的 CI 也跑一遍，没有 Office 的两路写「未验证」。那里没有微软雅黑，换成 Noto 字体，网页打印的 PDF 会把「金」「门」这类字写成外形相同的部首字符，看着一样，但搜索不到。交付 PDF 用装了微软雅黑的电脑导出。

没有验证：macOS 和 WPS。
