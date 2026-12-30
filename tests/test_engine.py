"""排版引擎 aham_doc 的测试：文字规范化、规则读取、块校验、公开接口、依赖方向、品牌参数化和 Word 渲染。

用法：python3 -m unittest discover -s tests
"""

from __future__ import annotations

import ast
import importlib
import json
import re
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

PLUGIN = Path(__file__).resolve().parents[1]
REPO = PLUGIN  # 插件在仓库根目录
SKILL = PLUGIN / "skills/aham-word"
LIB = SKILL / "scripts/aham_doc"
sys.path.insert(0, str(SKILL / "scripts"))
sys.path.insert(0, str(REPO / "scripts"))

import aham_doc  # noqa: E402
from aham_doc import blocks, brand, document, docx_widths, preview, text, tokens  # noqa: E402
from aham_doc import word as W  # noqa: E402
from aham_doc.paths import layout_rule, writing_rules  # noqa: E402

import compare_outputs  # noqa: E402

# 引擎可以导入的顶层模块：标准库以外只有这些。
ALLOWED_THIRD_PARTY = {"docx", "lxml"}


def _imports(path: Path) -> list[tuple[str, tuple[str, ...], int]]:
    tree = ast.parse(path.read_text("utf-8"), filename=str(path))
    found = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found += [(alias.name, (), 0) for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            found.append((node.module or "", tuple(alias.name for alias in node.names), node.level))
    return found


def _document_xml(path: Path, part: str = "word/document.xml") -> str:
    with zipfile.ZipFile(path) as archive:
        return archive.read(part).decode("utf-8")


def _build(content: dict, name: str = "t.docx") -> Path:
    tmp = Path(tempfile.mkdtemp(prefix="aham-test-"))
    return document.build_document(content, tmp / name, tmp)


BASE_META = {"title": "示例文档", "date": "2026-11-01"}


# ---------- 移植自原引擎测试 ----------

class TextTests(unittest.TestCase):
    def test_cjk_punct_in_chinese_context(self):
        self.assertEqual(text.cjk_punct("报价不含硬件,需另购"), "报价不含硬件，需另购")
        self.assertEqual(text.cjk_punct("说明:如下;另见附件"), "说明：如下；另见附件")
        self.assertEqual(text.cjk_punct("金额(元)"), "金额（元）")
        self.assertEqual(text.cjk_punct("ERP (金蝶) 系统"), "ERP（金蝶）系统")

    def test_cjk_punct_leaves_latin_and_numbers(self):
        for value in ("Hello, world", "10:30 开会", "1, 2, 3", "https://a.b/c?x=1", "A (B) C"):
            self.assertEqual(text.cjk_punct(value), value)

    def test_money(self):
        self.assertEqual(text.money(780800), "780,800.00")
        self.assertEqual(text.money("51700.005"), "51,700.01")

    def test_rmb_upper(self):
        cases = {
            51700: "伍万壹仟柒佰元整", 8800: "捌仟捌佰元整", 100500.5: "壹拾万零伍佰元伍角",
            10010: "壹万零壹拾元整", 1000000: "壹佰万元整", 120003.07: "壹拾贰万零叁元零柒分",
            100000000: "壹亿元整", 1001000: "壹佰万壹仟元整", 0.05: "零元零伍分",
        }
        for value, expected in cases.items():
            self.assertEqual(text.rmb_upper(value), expected, value)

    def test_ordered_prefix_follows_gb_t_9704(self):
        self.assertEqual(text.ordered_prefix(3), "3. ")
        self.assertEqual(text.ordered_prefix(2, level=2), "（2）")
        self.assertEqual(writing_rules()["numbering"]["list"], "1.")


class RuleTests(unittest.TestCase):
    def test_layout_rules_have_basis_and_strength(self):
        rules = json.loads((SKILL / "config/layout-rules.json").read_text("utf-8"))
        for rule in rules["rules"]:
            self.assertTrue(rule["basis"], rule["id"])
            self.assertIn(rule["strength"], rules["strength_levels"], rule["id"])

    def test_layout_rule_lookup(self):
        self.assertEqual(layout_rule("keep_small_tables")["max_rows"], 8)
        with self.assertRaises(KeyError):
            layout_rule("no-such-rule")


class BlockTests(unittest.TestCase):
    def test_unknown_block_type(self):
        with self.assertRaises(blocks.BlockError):
            blocks.validate([{"type": "banner", "text": "x"}])

    def test_missing_field(self):
        with self.assertRaises(blocks.BlockError) as ctx:
            blocks.validate([{"type": "callout", "tone": "lead", "text": "x"}], "第 1 章")
        self.assertIn("label", str(ctx.exception))

    def test_paragraph_is_default_type(self):
        blocks.validate([{"text": "正文"}])


class PublicInterfaceTests(unittest.TestCase):
    def test_every_listed_module_has_a_consistent_all(self):
        modules = sorted(p.stem for p in LIB.glob("*.py") if p.stem != "__init__")
        self.assertEqual(sorted(aham_doc.__all__), modules)
        for name in modules:
            module = importlib.import_module(f"aham_doc.{name}")
            self.assertTrue(hasattr(module, "__all__"), f"{name} 缺少 __all__")
            missing = [item for item in module.__all__ if not hasattr(module, item)]
            self.assertEqual(missing, [], f"{name}.__all__ 列了不存在的名字")

    def test_skill_scripts_only_use_public_names(self):
        problems = []
        callers = [*SKILL.glob("scripts/*.py"), *SKILL.glob("examples/*.py")]
        self.assertTrue(callers)
        for path in callers:
            for module, names, _ in _imports(path):
                if module == "aham_doc":
                    problems += [f"{path.name}: {n}" for n in names if n not in aham_doc.__all__]
                elif module.startswith("aham_doc."):
                    public = importlib.import_module(module).__all__
                    problems += [f"{path.name}: {module}.{n}" for n in names if n not in public]
        self.assertEqual(problems, [])


class DependencyDirectionTests(unittest.TestCase):
    def test_engine_imports_only_stdlib_docx_lxml_and_itself(self):
        stdlib = set(sys.stdlib_module_names)
        problems = []
        for path in sorted(LIB.glob("*.py")):
            for module, _, level in _imports(path):
                top = module.split(".")[0]
                if level > 0 or top in stdlib or top in ALLOWED_THIRD_PARTY or top == "__future__":
                    continue
                problems.append(f"{path.name}: {module}")
        self.assertEqual(problems, [])


class BrandTests(unittest.TestCase):
    def tearDown(self):
        brand.reset_brand()

    def test_engine_source_has_no_brand_values(self):
        current = brand.load_brand(SKILL / "config/brand.json", SKILL)
        for path in sorted(LIB.glob("*.py")):
            source = path.read_text("utf-8")
            for value in (current.company, current.mark_style):
                self.assertFalse(value in source, f"{path.name} 写死了品牌取值「{value}」")

    def test_footer_follows_the_brand_passed_in(self):
        brand.set_brand(brand.Brand(company="示例公司", short_name="示例", wordmark="Example", mark_style="Example Mark"))
        path = _build({"meta": BASE_META, "chapters": [{"title": "范围", "blocks": [{"text": "正文"}]}]})
        footers = "".join(_document_xml(path, name) for name in ("word/footer1.xml", "word/footer2.xml"))
        self.assertIn("示例公司 · Example", footers)
        # 页码是域，软件刷新后沿用域代码的字号，域的每个 run 都要和旁边的字一样大。
        runs = [r for r in re.findall(r"<w:r>.*?</w:r>|<w:r .*?</w:r>", footers, re.S) if "fldChar" in r or "instrText" in r]
        self.assertTrue(runs)
        sizes = {tuple(re.findall(r'<w:sz w:val="(\d+)"', r)) for r in runs}
        self.assertEqual(len(sizes), 1)
        self.assertEqual(sizes, {(m,) for m in re.findall(r'<w:sz w:val="(\d+)"', footers)})
        self.assertNotIn("Aham", footers)

    def test_skill_brand_file_is_the_default(self):
        brand.reset_brand()
        self.assertEqual(brand.current_brand().logo, SKILL / "assets/aham-logo.png")
        self.assertTrue(brand.current_brand().logo.is_file())


# ---------- 新增：取值来源、扩展点和产出 ----------

class TokenSourceTests(unittest.TestCase):
    def test_renderer_values_come_from_tokens_json(self):
        resolved = tokens.resolve(tokens.load_tokens())
        role = resolved["role"]["document"]["color"]
        self.assertEqual(W.ACCENT, role["accent"].lstrip("#"))
        self.assertEqual(W.INK, resolved["color"]["gray"]["18"].lstrip("#"))
        self.assertEqual(W.FAINT, resolved["color"]["gray"]["13"].lstrip("#"))
        self.assertEqual(W.WORD_PT, resolved["size"]["word"])
        self.assertEqual(W.FONT_BODY, resolved["font"]["family"]["file"])
        self.assertEqual(W.FONT_LATIN, resolved["font"]["family"]["file"])

    def test_engine_source_has_no_color_or_font_size_literals(self):
        hex_color = re.compile(r"[\"'][0-9A-Fa-f]{6}[\"']")
        size_literal = re.compile(r"(?:set_run_font|_set_style_font)\([^)]*?,\s*\d+(?:\.\d+)?\s*[,)]")
        for path in sorted(LIB.glob("*.py")):
            source = path.read_text("utf-8")
            self.assertEqual(hex_color.findall(source), [], f"{path.name} 写死了色值")
            # 唯一的例外是 1pt 的不可见占位字符（_add_spacer），它不是文字字号。
            literals = [m for m in size_literal.findall(source) if m != "set_run_font(run, FONT_BODY, 1,"]
            self.assertEqual(literals, [], f"{path.name} 写死了字号")

    def test_engine_source_has_no_layout_literals(self):
        """段距、缩进、页边距和单元格内边距都读 tokens.json 的 layout 分组；只允许 0 和 1pt 占位行距。"""
        length = re.compile(r"\b(?:Pt|Cm|Mm|Inches)\(\s*-?(\d+(?:\.\d+)?)\s*\)")
        margin = re.compile(r"set_cell_margins\([^)]*?=\s*([1-9]\d*)")
        border = re.compile(r"space=\s*(\d+)")
        for path in sorted(LIB.glob("*.py")):
            source = path.read_text("utf-8")
            literals = [v for v in length.findall(source) if float(v) not in (0.0, 1.0)]
            self.assertEqual(literals, [], f"{path.name} 写死了长度")
            self.assertEqual(margin.findall(source), [], f"{path.name} 写死了单元格内边距")
            self.assertEqual(border.findall(source), [], f"{path.name} 写死了边线间距")

    def test_layout_values_reach_the_document(self):
        resolved = tokens.resolve(tokens.load_tokens())
        word = resolved["layout"]["word"]
        page = resolved["layout"]["page"]
        xml = _document_xml(_build({"meta": BASE_META, "chapters": [{"title": "范围", "blocks": [
            {"type": "list", "items": ["一"]}]}]}))
        self.assertIn(f'w:left="{round(word["list"]["indent_cm"] / 2.54 * 1440)}"', xml)
        self.assertIn(f'w:top="{round(page["top_margin_mm"] / 25.4 * 1440)}"', xml)
        self.assertIn(f'w:header="{round(page["header_distance_mm"] / 25.4 * 1440)}"', xml)

    def test_missing_token_file_fails_loudly(self):
        with self.assertRaises(tokens.TokenError):
            tokens.load_tokens(Path(tempfile.mkdtemp()) / "none.json")

    def test_style_view_matches_engine_contract(self):
        from aham_doc.docx_typography import load_style

        style = load_style()
        for key in ("fonts", "page", "word_pt", "excel_pt", "colors", "word", "excel", "rules", "categorical"):
            self.assertIn(key, style)
        self.assertTrue(all(not v.startswith("#") for v in style["colors"].values()))


class TableHookTests(unittest.TestCase):
    def tearDown(self):
        W._TABLE_HOOKS.clear()

    def test_quote_fields_have_no_effect_in_the_public_engine(self):
        content = {"meta": BASE_META, "chapters": [{"title": "费用", "blocks": [
            {"type": "table", "style": "T3", "total_row": True, "primary_total": True,
             "columns": ["项目", "金额"],
             "rows": [{"项目": "甲", "金额": "100", "row_type": "group", "vendor_group_key": "A"},
                      {"项目": "合计", "金额": "100"}]}]}]}
        xml = _document_xml(_build(content))
        self.assertNotIn("w:gridSpan", xml)
        self.assertNotIn("w:vMerge", xml)
        self.assertIn("合计", xml)

    def test_render_row_hook_can_add_a_total_row(self):
        def render_row(ctx):
            if not (isinstance(ctx.source, dict) and ctx.source.get("kind") == "total"):
                return None
            merged = ctx.row.cells[0].merge(ctx.row.cells[len(ctx.headers) - 2])
            cells = [(merged, "合计", 0), (ctx.row.cells[-1], ctx.values[-1], len(ctx.headers) - 1)]
            for cell, value, index in cells:
                paragraph = W.prepare_table_cell(ctx, cell, index)
                paragraph.add_run(W.display_money(value) if index else value).bold = True
                W.set_cell_borders(cell, top=(W.INK, W.RULE["total_top"]), bottom=W.table_row_bottom(ctx))
            return cells

        seen = []
        W.register_table_hooks("total", W.TableHooks(
            render_row=render_row,
            after_table=lambda table, headers, rows, density: seen.append(len(table.rows)),
        ))
        content = {"meta": BASE_META, "chapters": [{"title": "费用", "blocks": [
            {"type": "table", "columns": ["项目", "数量", "金额"],
             "rows": [{"项目": "甲", "数量": "1", "金额": "1200"},
                      {"项目": "", "数量": "", "金额": "1200", "kind": "total"}]}]}]}
        xml = _document_xml(_build(content))
        self.assertIn('w:gridSpan w:val="2"', xml)
        self.assertIn("1,200.00", xml)
        self.assertEqual(seen, [3])

    def test_notes_default_title_is_generic(self):
        content = {"meta": BASE_META, "chapters": [{"title": "附录", "blocks": [
            {"type": "notes", "items": ["标签：第一条"]}]}]}
        xml = _document_xml(_build(content))
        self.assertIn(">说明<", xml)


class MoneyTests(unittest.TestCase):
    """金额列只改显示方式，不改数字。"""

    def test_more_than_two_decimals_are_kept(self):
        cases = {"0.0035": "0.0035", 0.125: "0.125", "2.675": "2.675", "-1234.5678": "-1,234.5678",
                 780800: "780,800.00", "1,200.5": "1,200.50", 0: "0.00", "面议": "面议", "": ""}
        for value, shown in cases.items():
            self.assertEqual(W.display_money(value), shown, value)

    def test_float_noise_is_not_shown(self):
        cases = {0.1 + 0.2: "0.30", "38400.000000000004": "38,400.00", 100 / 3: "33.33", 780800 / 1.13 * 0.13: "89,826.55",
                 1 / 81: "0.012346", "0.00000012": "0.00000012"}
        for value, shown in cases.items():
            self.assertEqual(W.display_money(value), shown, value)

    def test_header_unit_is_added_once(self):
        cases = {"单价": "单价（元）", "金额（元）": "金额（元）", "金额（万）": "金额（万）", "单价（USD）": "单价（USD）",
                 "金额(亿)": "金额(亿)", "金额（万，含税）": "金额（万，含税）", "合同金额（万科项目）": "合同金额（万科项目）（元）", "单价（$/kg）": "单价（$/kg）", "金额（含税）": "金额（含税）（元）",
                 "税额（13%）": "税额（13%）（元）", "万达项目金额": "万达项目金额（元）", "数量": "数量"}
        for header, shown in cases.items():
            self.assertEqual(W.money_header(header), shown)


class ContentCheckTests(unittest.TestCase):
    """内容写错时在生成前报错，不生成缺内容的文件。"""

    def content(self, *blocks, **extra):
        return {"meta": BASE_META, "chapters": [{"title": "范围", "blocks": list(blocks)}], **extra}

    def fails(self, content, *words):
        with self.assertRaises(ValueError) as caught:
            _build(content)
        with self.assertRaises(ValueError):
            preview.build_preview(content, Path("."))
        for word in words:
            self.assertIn(word, str(caught.exception))

    def test_misspelled_content_keys(self):
        self.fails(self.content({"text": "正文"}, {"type": "table", "header": ["甲"], "content": [["乙"]]}),
                   "第 1 章「范围」第 2 块（table）", "columns", "rows", "header", "content")
        self.fails(self.content({"type": "paragraph", "content": "正文"}), "text", "content")
        self.fails(self.content({"type": "list", "item": ["甲"]}), "items", "item")
        self.fails(self.content({"type": "callout", "body": "提示"}), "text", "body")
        self.fails(self.content({"type": "figure", "file": "a.png"}), "path", "file")
        self.fails(self.content({"type": "notes", "notes": ["甲"]}), "items")
        self.fails(self.content("正文"), "第 1 块")
        self.fails({"meta": BASE_META, "chapters": [{"title": "范围", "content": [{"text": "正文"}]}]}, "blocks", "content")
        self.fails({"meta": BASE_META, "chapters": [{"title": "范围", "text": "整章正文"}]}, "blocks", "text")
        self.fails({"meta": BASE_META, "sections": []}, "chapters")
        self.fails(self.content({"text": "正文"}, intro={"label": "用途", "content": "提示"}), "intro", "text", "content")
        self.fails(self.content({"type": "list", "items": ["甲", {"content": "乙"}]}), "第 2 项", "text", "content")
        self.fails(self.content({"type": "swimlane", "steps": [{"party": "甲方", "action": "提交"}]}, parties=["甲方"]), "第 1 步", "text", "action")

    def test_nested_chapters_are_checked(self):
        inner = {"title": "下级", "blocks": [{"type": "quote", "content": "引语"}]}
        self.fails({"meta": BASE_META, "chapters": [{"title": "上级", "chapters": [inner]}]}, "「下级」")

    def test_table_cells_that_would_be_blank(self):
        self.fails(self.content({"type": "table", "columns": ["甲", "乙"], "rows": [{"甲": "1", "已": "2"}]}), "「乙」", "已")
        self.fails(self.content({"type": "table", "columns": ["甲"], "rows": [[{"label": "完成"}]]}), "第 1 行", "label")
        for row in (["标签", "值", "第三格"], {"name": "标签", "value": "值"}, ["日期", {"label": "今天"}]):
            self.fails(self.content({"type": "table", "layout": "key_value", "rows": [["头", "行"], row]}), "第 2 行")

    def test_extra_data_for_business_skills_is_accepted(self):
        """业务技能在命名行、章节和单元格里带自己的数据，通用引擎不拦。"""
        content = self.content({"type": "table", "columns": ["甲", "乙"], "rows": [
            {"甲": "1", "乙": "2", "source": {"id": "S1"}}, {"甲": "3", "source": {"id": "S2"}}]})
        content["chapters"].append({"title": "只有标题的章", "source_ids": ["S1"]})
        self.assertIn("只有标题的章", _document_xml(_build(content)))
        preview.build_preview(content, Path("."))
        W.register_table_hooks("merge", W.TableHooks())
        self.addCleanup(W._TABLE_HOOKS.clear)
        _build(self.content({"type": "table", "columns": ["甲", "乙"], "rows": [[{"merge_label": "小计"}, ""]]}))

    def test_unknown_fact(self):
        self.fails(self.content({"text": "共 {{fact:lines}} 条"}, numeric_facts=[{"id": "line", "value": 3}]), "lines")
        xml = _document_xml(_build(self.content({"text": "共 {{fact:lines}} 条"}, numeric_facts=[{"id": "lines", "value": 3}])))
        self.assertIn("共 3 条", xml)
        self.fails(self.content({"text": "共 {{fact:行数}} 条"}), "行数")
        xml = _document_xml(_build(self.content({"text": "共 {{ fact: 行数 }} 条"}, numeric_facts=[{"id": "行数", "value": 5}])))
        self.assertIn("共 5 条", xml)

    def test_swimlane_step_without_a_lane(self):
        parties = [{"name": "甲方"}, {"name": "第三方", "lane": False}]
        self.fails(self.content({"type": "swimlane", "steps": [["甲方", "", "提交"], ["第三方", "", "盖章"]]}, parties=parties),
                   "第 2 步", "第三方", "lane")

    def test_valid_forms_still_build(self):
        blocks = [{"type": "table", "columns": ["甲", "乙"], "rows": []},
                  {"type": "table", "headers": ["甲", "乙"], "rows": [{"甲": "1", "乙": "2"}, ["3", {"tag": "solid", "text": "已完成"}]]},
                  {"type": "table", "columns": ["甲"], "rows": [[{"formula": "=A1"}]]},
                  {"type": "table", "layout": "key_value", "rows": [["标签", "值"], {"label": "日期", "value": {"text": "对象写法"}}, {"label": "待填"}], "note": "键值表的注"},
                  {"type": "svg", "paths": ["没有.png"]},
                  {"type": "text", "text": ""}, {"type": "page_break"}, {"type": "spacer"}]
        content = self.content(*blocks)
        content["chapters"].append({"title": "只有标题的章"})
        xml = _document_xml(_build(content))
        for shown in ("已完成", "键值表的注", "只有标题的章", ">对象写法<"):
            self.assertIn(shown, xml)
        page = preview.build_preview(content, Path("."))
        self.assertIn("已完成", page)
        self.assertIn("键值表的注", page)


class FigureTests(unittest.TestCase):
    PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc0"
                        "00000301010018dd8db00000000049454e44ae426082")

    def test_missing_picture_in_a_row_is_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "a.png").write_bytes(self.PNG)
            content = {"meta": BASE_META, "chapters": [{"title": "范围", "blocks": [
                {"type": "gallery", "paths": ["a.png", "少了的图.png"], "caption": "现场"}]}]}
            xml = _document_xml(document.build_document(content, Path(tmp) / "t.docx", Path(tmp)))
            page = preview.build_preview(content, Path(tmp))
        for shown in (xml, page):
            self.assertIn("［待补充］", shown)
            self.assertIn("少了的图.png", shown)
        self.assertIn("<pic:pic", xml)


class WidthTests(unittest.TestCase):
    def test_table_stays_inside_the_page(self):
        long_id, url = "A" * 60, "https://example.com/" + "abcdef0123456789" * 6
        cases = [(["编号", "网址"], [[long_id, url]]),
                 ([f"编号{i}" for i in range(12)], [[f"REQ-REG-{i:06d}-A" for i in range(12)]]),
                 (["序号", "型号", "说明"], [["1", long_id, "整机含安装和调试，按现场条件分两次进场"]])]
        for headers, rows in cases:
            widths = docx_widths.auto_widths(headers, rows, 16.0)
            self.assertLessEqual(sum(widths), 16.0 + len(headers) * 0.001 + 1e-6, headers)
            self.assertGreater(min(widths), 0.9, headers)
        # 只压缩放不下的长列，短列照常。
        self.assertAlmostEqual(widths[0], docx_widths.auto_widths(["序号", "型号", "说明"], [["1", "TA8218", rows[0][2]]], 16.0)[0], places=2)

    def test_object_cells_are_measured_by_their_text(self):
        def grid(cell):
            xml = _document_xml(_build({"meta": BASE_META, "chapters": [{"title": "范围", "blocks": [
                {"type": "table", "columns": ["状态", "说明"], "rows": [[cell, "整机含安装和调试，按现场条件分两次进场"]]}]}]}))
            return re.findall(r'<w:gridCol w:w="(\d+)"', xml)
        self.assertEqual(grid({"tag": "solid", "text": "完成"}), grid("完成"))

    def test_widths_that_already_fit_do_not_change(self):
        headers = ["编号", "本项目应用说明", "数量"]
        rows = [["REQ-REG-001", "按厂商授权范围安装，现场调试两次，交付后保留记录", "12"]] * 3
        self.assertEqual(docx_widths.auto_widths(headers, rows, 16.0), [2.778, 12.023, 1.2])


class DocumentTests(unittest.TestCase):
    def test_date_is_required(self):
        with self.assertRaises(document.DocumentError):
            _build({"meta": {"title": "示例"}, "chapters": []})

    def test_cover_fields_replace_default_rows(self):
        meta = {**BASE_META, "cover_fields": [["文档类型", "说明"], ["版本", "V2.0"]]}
        xml = _document_xml(_build({"meta": meta, "chapters": [{"title": "范围", "blocks": []}]}))
        self.assertIn("文档类型：", xml)
        self.assertNotIn("客户：", xml)

    def test_without_cover_the_first_page_is_not_blank(self):
        path = _build({"meta": BASE_META, "cover": False, "toc": False,
                       "chapters": [{"title": "范围", "blocks": [{"text": "正文"}]}]})
        xml = _document_xml(path)
        first_paragraph = re.search(r"<w:body><w:p[ >].*?</w:p>", xml).group(0)
        self.assertNotIn("w:pageBreakBefore", first_paragraph)

    def test_risk_callouts_are_limited(self):
        limit = int(tokens.value("layout.limits.risk_callouts_per_document"))
        risk = {"type": "callout", "tone": "risk", "label": "风险", "text": "说明"}
        _build({"meta": BASE_META, "chapters": [{"title": "范围", "blocks": [risk] * limit}]})
        content = {"meta": BASE_META, "chapters": [{"title": "范围", "blocks": [risk] * limit,
                                                     "chapters": [{"title": "下级", "blocks": [risk]}]}]}
        with self.assertRaises(document.DocumentError):
            _build(content)

    def test_demo_builds_identically_twice(self):
        sys.path.insert(0, str(SKILL / "examples"))
        import build_examples

        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            a = build_examples.build(Path(first))
            b = build_examples.build(Path(second))
            self.assertEqual(compare_outputs.file_parts(a), compare_outputs.file_parts(b))


if __name__ == "__main__":
    unittest.main()
