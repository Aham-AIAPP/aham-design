"""aham-ppt 引擎的行为检查：页面文件写错、文字里有控制字符、元素导不出去时，不生成缺内容或打不开的文件。

读页面和清理文字只要 Node.js。导出要在 assets/html2pptx 运行 npm install，并装好 Playwright 的 Chromium，否则跳过。
用法：python3 -m unittest discover -s tests
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path
from xml.dom import minidom

ENGINE = Path(__file__).resolve().parents[1] / "skills/aham-ppt/assets/html2pptx"
# 在引擎目录的副本里测试时，用环境变量指到装了依赖的那一份。
ENGINE = Path(os.environ.get("AHAM_PPT_ENGINE") or ENGINE)
PAGE = ('<section style="background:#FFFFFF"><p style="position:absolute;left:160px;top:300px;font-size:32px">{}</p>{}'
        "<aside>{}</aside></section>")


def node(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["node", *args], cwd=ENGINE, capture_output=True, text=True, encoding="utf-8")


def has_browser() -> bool:
    if not shutil.which("node") or not (ENGINE / "node_modules/pptxgenjs").exists():
        return False
    return node("-e", "process.exit(require('fs').existsSync(require('playwright').chromium.executablePath()) ? 0 : 1)").returncode == 0


@unittest.skipUnless(shutil.which("node"), "没有 Node.js")
class DeckTest(unittest.TestCase):
    def load(self, pages: dict[str, str]) -> subprocess.CompletedProcess:
        with tempfile.TemporaryDirectory() as tmp:
            for name, html in pages.items():
                (Path(tmp) / f"{name}.html").write_text(html, "utf-8")
            return node("-e", "const {loadDeck} = require('./deck'); console.log(loadDeck(process.argv[1]).length)", tmp)

    def test_every_file_holds_exactly_one_slide(self):
        good = PAGE.format("第一页", "", "")
        self.assertEqual(self.load({"p1": good, "p2": f"<!-- <section> 写在注释里不算 -->{good}"}).stdout.strip(), "2")
        for name, bad in {"p2": "<p>漏写了 section</p>", "p3": good + good}.items():
            result = self.load({"p1": good, name: bad})
            self.assertNotEqual(result.returncode, 0, name)
            self.assertIn(f"{name}.html", result.stderr)
            self.assertIn("<section>", result.stderr)

    def test_control_characters_never_reach_the_file(self):
        script = ("globalThis.window = {}; require('./extract.js');"
                  "console.log(JSON.stringify(JSON.parse(process.argv[1]).map(window.xmlText)))")
        texts = ["正文\x08后半", "讲稿一\x0b换行", "a\x00b\x1fc\ufffe", "留下\t制表\n换行 😀"]
        self.assertEqual(json.loads(node("-e", script, json.dumps(texts)).stdout),
                         ["正文后半", "讲稿一\n换行", "abc", "留下\t制表\n换行 😀"])


@unittest.skipUnless(has_browser(), "没有 Chromium 或没有在 assets/html2pptx 运行 npm install")
class ExportTest(unittest.TestCase):
    def export(self, *pages: str):
        tmp = Path(tempfile.mkdtemp(prefix="aham-ppt-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        (tmp / "deck").mkdir()
        for index, html in enumerate(pages, start=1):
            (tmp / "deck" / f"p{index}.html").write_text(html, "utf-8")
        result = node("html2pptx.js", str(tmp / "deck"), str(tmp / "o.pptx"))
        return result, tmp / "o.pptx"

    def test_control_characters_do_not_break_the_file(self):
        result, path = self.export(PAGE.format("正文\x08后半", "", "讲稿一\x0b换行"))
        self.assertEqual(result.returncode, 0, result.stderr)
        with zipfile.ZipFile(path) as archive:
            for name in archive.namelist():
                if name.endswith((".xml", ".rels")):
                    minidom.parseString(archive.read(name))
            self.assertIn("正文后半", archive.read("ppt/slides/slide1.xml").decode("utf-8"))

    def test_lost_elements_make_the_export_fail(self):
        result, path = self.export(PAGE.format("正文", "<table><tr><td>表格里的字</td></tr></table>", ""))
        self.assertEqual(result.returncode, 1)
        self.assertIn("<table>", result.stderr)
        self.assertTrue(path.exists(), "文件照常写出，供查看")
        self.assertEqual(self.export(PAGE.format("正文", "", ""))[0].returncode, 0)


if __name__ == "__main__":
    unittest.main()
