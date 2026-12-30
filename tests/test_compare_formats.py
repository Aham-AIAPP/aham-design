"""scripts/compare_formats.py 的自测：改掉一个金额、丢一条连线必须报错，缺环境必须是「未验证」。

网页和 Word 成品由 aham-word 引擎现做；PPT 用同样几何位置的最小文件，本机有 Chromium 时另跑真实引擎。
不启动 Office 和 LibreOffice。
"""

from __future__ import annotations

import io
import json
import platform
import struct
import sys
import tempfile
import unittest
import zipfile
import zlib
from contextlib import redirect_stdout
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import compare_formats as cf  # noqa: E402

CONTENT = json.loads(cf.CONTENT.read_text("utf-8"))
FONT = {"requested": "微软雅黑", "installed": True, "actual": "Microsoft YaHei", "version": "Version 6"}
PDF_KEYS = [k for k in cf.TARGETS if k.startswith("pdf")]
TOOLS = cf.detect({"word", "powerpoint", "libreoffice"})


def blank_png(_svg: Path, target: Path) -> None:
    """测试不需要真的备用图，写一张 1×1 的 PNG。"""
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    target.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
                       + chunk(b"IDAT", zlib.compress(b"\0\xff\xff\xff")) + chunk(b"IEND", b""))


def tiny_pptx(target: Path) -> None:
    """和引擎导出的写法一致：方框、文字框分开，折线拆成多段，箭头只在末段。"""
    def frame(x, y, w, h, flip=""):
        x, y, w, h = (round(v * 12700) for v in (x, y, w, h))
        return f'<a:xfrm{flip}><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>'

    def words(x, y, w, text, size=10):
        return (f'<p:sp><p:spPr>{frame(x, y, w, 16)}<a:prstGeom prst="rect"/></p:spPr><p:txBody><a:p><a:r><a:rPr sz="{size * 100}">'
                f'<a:latin typeface="微软雅黑"/><a:ea typeface="微软雅黑"/></a:rPr><a:t>{escape(text)}</a:t></a:r></a:p></p:txBody></p:sp>')

    flow, body = CONTENT["flow"], []
    for node in flow["nodes"]:
        x, y, w, h = node["box"]
        body.append(f'<p:sp><p:spPr>{frame(x + 100, y + 100, w, h)}<a:prstGeom prst="roundRect"/><a:ln><a:solidFill/></a:ln></p:spPr></p:sp>')
        body.append(words(x + 100, y + 100 + h / 2 - 8, w, node["text"]))
    for edge in flow["edges"]:
        points = [(x + 100, y + 100) for x, y in edge["points"]]
        for i, ((ax, ay), (bx, by)) in enumerate(zip(points, points[1:])):
            flip = (' flipH="1"' if bx < ax else "") + (' flipV="1"' if by < ay else "")
            head = '<a:tailEnd type="triangle"/>' if i == len(points) - 2 else ""
            body.append(f'<p:sp><p:spPr>{frame(min(ax, bx), min(ay, by), abs(bx - ax), abs(by - ay), flip)}'
                        f'<a:prstGeom prst="line"/><a:ln><a:solidFill/>{head}</a:ln></p:spPr></p:sp>')
        if edge.get("label"):
            x, y = edge["label_at"]
            body.append(words(x + 80, y + 87, 40, edge["label"]))
    table = CONTENT["table"]
    amounts = [words(50 + c * 200, 150 + r * 38, 100, value) for r, row in enumerate([table["columns"], *table["rows"], table["total"]])
               for c, value in enumerate(row) if value]
    head = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
    foot = words(48, 515, 300, f"{CONTENT['company']}｜{CONTENT['version']}", 9)
    with zipfile.ZipFile(target, "w") as archive:
        archive.writestr("ppt/presentation.xml", f'<p:presentation {head}><p:sldSz cx="12192000" cy="6858000"/></p:presentation>')
        for i, shapes in enumerate((body, amounts), 1):
            archive.writestr(f"ppt/slides/slide{i}.xml", f'<p:sld {head}>{words(48, 30, 400, CONTENT["title"], 24)}{"".join(shapes)}{foot}</p:sld>')


def edit_zip(path: Path, part: str, change) -> None:
    with zipfile.ZipFile(path) as archive:
        parts = {name: archive.read(name) for name in archive.namelist()}
    names = [n for n in parts if n.endswith(part)]
    before = {n: parts[n] for n in names}
    for name in names:
        parts[name] = change(parts[name].decode("utf-8")).encode("utf-8")
    if all(parts[n] == before[n] for n in names):
        raise AssertionError(f"{part} 没有改到内容")
    with zipfile.ZipFile(path, "w") as archive:
        for name, data in parts.items():
            archive.writestr(name, data)


def edit_text(path: Path, change) -> None:
    text = path.read_text("utf-8")
    new = change(text)
    if new == text:
        raise AssertionError("没有改到内容")
    path.write_text(new, "utf-8")


class CompareFormatsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.good = tempfile.TemporaryDirectory()
        base = Path(cls.good.name)
        cf.build_html(CONTENT, base / "web.html")
        cf.build_docx(CONTENT, base / "word.docx", blank_png)
        tiny_pptx(base / "slides.pptx")
        cls.files = {p.name: p.read_bytes() for p in base.iterdir()}

    @classmethod
    def tearDownClass(cls) -> None:
        from aham_doc.brand import reset_brand
        reset_brand()
        cls.good.cleanup()

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.out = Path(self.tmp.name)
        for name, data in self.files.items():
            (self.out / name).write_bytes(data)

    def report(self, missing: dict | None = None) -> dict:
        return cf.compare(CONTENT, self.out, dict.fromkeys(PDF_KEYS, "缺 工具") if missing is None else missing, FONT)

    def info(self, key: str, item: str) -> dict:
        return self.report()["sections"]["信息完整性"][key][item]

    def assertError(self, key: str, item: str, text: str) -> None:
        found = self.info(key, item)
        self.assertEqual((found["status"], found["error"]), (cf.DIFF, True), found)
        self.assertIn(text, found["note"])

    def test_untouched_files_match(self) -> None:
        report = self.report()
        self.assertEqual(report["errors"], 0)
        for key in ("html", "docx", "pptx"):
            for item, found in report["sections"]["信息完整性"][key].items():
                self.assertEqual(found["status"], cf.OK, (key, item, found))

    def test_changed_amount_is_reported(self) -> None:
        edit_text(self.out / "web.html", lambda t: t.replace("1,035.00", "1,085.00"))
        edit_zip(self.out / "word.docx", "word/document.xml", lambda t: t.replace("86.25", "86.52"))
        edit_zip(self.out / "slides.pptx", "slide2.xml", lambda t: t.replace("25,600.00", "25,600.01"))
        self.assertError("html", "金额", "备用滤芯 金额（元） 应为 1,035.00，得到 1,085.00")
        self.assertError("docx", "金额", "备用滤芯 单价（元） 应为 86.25，得到 86.52")
        self.assertError("pptx", "金额", "得到 25,600.01")
        self.assertError("html", "合计", "明细相加是 28,895.00")
        self.assertGreater(self.report()["errors"], 0)

    def test_lost_minus_sign_and_row_are_reported(self) -> None:
        edit_text(self.out / "web.html", lambda t: t.replace("-1,250.50", "1,250.50"))
        self.assertError("html", "金额", "得到 1,250.50")
        edit_zip(self.out / "slides.pptx", "slide2.xml", lambda t: t.replace("安装调试", "安装"))
        self.assertError("pptx", "金额", "安装调试：行缺失")
        self.assertError("pptx", "金额", "多出一行：安装")

    def test_wrong_total_is_reported(self) -> None:
        edit_zip(self.out / "word.docx", "word/document.xml", lambda t: t.replace("28,845.00", "28,854.00"))
        self.assertError("docx", "合计", "应为 28,845.00，得到 28,854.00")
        self.assertEqual(self.info("docx", "金额")["status"], cf.OK)

    def test_lost_connector_is_reported(self) -> None:
        def drop_svg_line(text: str) -> str:
            return text.replace('<polyline class="ln" points="550,44 620,44"/>', "")

        def drop_slide_line(text: str) -> str:
            start = text.rindex("<p:sp>", 0, text.rindex('prst="line"'))
            return text[:start] + text[text.index("</p:sp>", start) + len("</p:sp>"):]

        edit_text(self.out / "web.html", drop_svg_line)
        edit_zip(self.out / "word.docx", ".svg", drop_svg_line)
        edit_zip(self.out / "slides.pptx", "slide1.xml", drop_slide_line)
        for key in ("html", "docx", "pptx"):
            self.assertError(key, "流程连线", "少了：部门审批 → 下达采购订单")

    def test_half_of_a_bent_connector_is_not_enough(self) -> None:
        edit_text(self.out / "web.html", lambda t: t.replace('points="220,164 75,164 75,68"', 'points="220,164 75,164"'))
        self.assertError("html", "流程连线", "少了：退回修改 → 提交采购申请")

    def test_direction_label_and_node_changes_are_reported(self) -> None:
        edit_zip(self.out / "slides.pptx", "slide1.xml", lambda t: t.replace("<a:tailEnd", "<a:headEnd", 1))
        self.assertError("pptx", "流程连线", "方向反了：提交采购申请 → 核对预算")
        edit_text(self.out / "web.html", lambda t: t.replace("超预算", "预算外"))
        self.assertError("html", "流程连线", "应为「超预算」，得到「预算外」")
        edit_zip(self.out / "word.docx", ".svg", lambda t: t.replace("部门审批", "主管审批"))
        self.assertError("docx", "流程节点", "少了：部门审批；多了：主管审批")

    def test_lost_arrow_is_reported(self) -> None:
        edit_text(self.out / "web.html", lambda t: t.replace('<polyline class="ah" points="614,40 620,44 614,48"/>', ""))
        self.assertError("html", "流程连线", "没有箭头：部门审批 → 下达采购订单")

    def test_lost_footer_and_title_are_reported(self) -> None:
        edit_zip(self.out / "word.docx", "word/footer1.xml", lambda t: t.replace(CONTENT["company"], ""))
        self.assertError("docx", "页脚", "没有公司名和版本")
        edit_zip(self.out / "slides.pptx", "slide2.xml", lambda t: t.replace(CONTENT["company"], ""))
        self.assertError("pptx", "页脚", "第 2 页")
        edit_text(self.out / "web.html", lambda t: t.replace(f"<h1>{CONTENT['title']}", "<h1>核对单"))
        self.assertError("html", "标题", "得到「核对单」")

    def test_unreadable_picture_text_is_a_difference_not_a_pass(self) -> None:
        """Word 导出的 PDF：图里的文字没有对应字符，只能按位置核对。"""
        def graph(edges):
            boxes = [(x * 2, y * 2, (x + w) * 2, (y + h) * 2) for x, y, w, h in (n["box"] for n in CONTENT["flow"]["nodes"])]
            lines = [[(x * 2, y * 2) for x, y in e["points"]] for e in edges]
            return {"graph": cf.read_graph(boxes, [], [s for p in lines for s in zip(p, p[1:])], tips=[p[-1] for p in lines])}

        whole = graph(CONTENT["flow"]["edges"])
        self.assertEqual((cf.check_nodes(whole, CONTENT)["status"], cf.check_edges(whole, CONTENT)["status"]), (cf.DIFF, cf.DIFF))
        self.assertFalse(cf.check_edges(whole, CONTENT)["error"])
        partial = graph(CONTENT["flow"]["edges"][1:])
        cf.check_nodes(partial, CONTENT)
        self.assertIn("少了：提交采购申请 → 核对预算", cf.check_edges(partial, CONTENT)["note"])

    def test_bitmap_flow_is_unverified(self) -> None:
        found = {"graph": cf.read_graph([], [], []), "images": 1}
        self.assertEqual(cf.check_nodes(found, CONTENT)["status"], cf.SKIP)
        self.assertEqual(cf.check_edges(found, CONTENT)["status"], cf.SKIP)

    def test_radical_look_alikes_are_the_same_word(self) -> None:
        self.assertEqual(cf.plain("⽰例设备采购⾦额，部⻔审批"), "示例设备采购金额，部门审批")
        self.assertEqual(cf.plain("Ⅳ ① ２ 部门"), "Ⅳ ① ２ 部门", "只还原部首，不动别的字符")
        graph = {"text_lost": False}
        self.assertIn("3 个字写成了部首字符", cf.editable("pdf_web", {"graph": graph, "variants": 3})["文字"]["note"])
        self.assertIn("可搜索", cf.editable("pdf_web", {"graph": graph, "variants": 0})["文字"]["note"])

    def test_missing_tools_are_unverified(self) -> None:
        report = self.report()
        for section in report["sections"].values():
            for key in PDF_KEYS:
                self.assertEqual({(c["status"], c["note"]) for c in section[key].values()}, {(cf.SKIP, "缺 工具")})
        self.assertEqual(report["sections"]["版式差异"]["docx"]["页数和分页"]["status"], cf.SKIP)
        self.assertEqual(report["errors"], 0)

    def test_command_without_tools(self) -> None:
        out = self.out / "run"

        def command(*extra: str) -> int:
            with redirect_stdout(io.StringIO()):
                return cf.main([str(out), "--without", "chromium,word,powerpoint,libreoffice", *extra])

        self.assertEqual(command(), 0)
        self.assertEqual(command("--strict"), 1)
        report = json.loads((out / "report.json").read_text("utf-8"))
        text = (out / "report.md").read_text("utf-8")
        self.assertEqual(report["sections"]["信息完整性"]["pdf_word"]["金额"], {"status": cf.SKIP, "note": "缺 Microsoft Word", "error": False})
        self.assertIn("未验证（缺 LibreOffice）", text)
        self.assertIn("不算通过", text)
        # 报告可以直接贴到公开的地方：不带本机路径和电脑名
        for private in filter(None, (str(out), str(Path.home()), platform.node())):
            self.assertNotIn(private, text)
            self.assertNotIn(json.dumps(private)[1:-1], json.dumps(report, ensure_ascii=False))

        self.assertEqual(cf.without_paths(f"{cf.ROOT}/a {Path.home().as_posix()}/b", out), "仓库/a 主目录/b")

        edit_text(out / "web.html", lambda t: t.replace("28,845.00", "28,845.10"))
        self.assertEqual(command("--check-only"), 1)

    @unittest.skipIf(TOOLS["chromium"] is None, "没有 Chromium 或没装 PPT 引擎的 npm 依赖")
    def test_real_ppt_engine_and_web_pdf(self) -> None:
        cf.build_pptx(cf.CONTENT, self.out / "slides.pptx")
        for item in cf.SECTIONS["信息完整性"]:
            self.assertEqual(self.info("pptx", item)["status"], cf.OK, item)
        if TOOLS["pdfplumber"] is None:
            self.skipTest("没有 pdfplumber")
        missing = {k: "缺 工具" for k in PDF_KEYS if k != "pdf_web"}

        def printed() -> dict:
            cf.run(["node", cf.NODE_HELPER, "pdf", self.out / "web.html", self.out / "web-chromium.pdf"])
            return self.report(missing)["sections"]["信息完整性"]["pdf_web"]

        self.assertEqual({c["status"] for c in printed().values()}, {cf.OK})
        edit_text(self.out / "web.html", lambda t: t.replace('<polyline class="ln" points="280,68 280,140"/>', "").replace("3,460.50</td></tr>", "3,406.50</td></tr>"))
        after = printed()
        self.assertIn("少了：核对预算 → 退回修改", after["流程连线"]["note"])
        self.assertTrue(after["金额"]["error"])


if __name__ == "__main__":
    unittest.main()
