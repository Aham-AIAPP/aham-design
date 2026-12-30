#!/usr/bin/env python3
"""跨格式核对：同一份内容产出网页、Word、PPT 和各路 PDF，再从成品里抽出来逐项比对。

用法：
  python compare_formats.py 输出目录 [--content 内容.json] [--without word,powerpoint,libreoffice,chromium] [--strict]
  python compare_formats.py 输出目录 --check-only      不重新生成，只核对目录里已有的成品

产出 report.json 和 report.md，分可编辑性、信息完整性、版式差异三节。
每格是「通过」「有差异（原因）」或「未验证（缺什么）」，缺环境不算通过。
金额、流程、标题或页脚与内容不符时返回 1；--strict 时有未验证的项也返回 1。

网页和 Word 用 aham-word 引擎，PPT 用 aham-ppt 引擎。导出 PDF 时：网页用 Playwright 的 Chromium；
Word 和 PPT 用本机的 Office（仅 Windows）和 LibreOffice，两路分别核对。
依赖：python-docx、lxml；读 PDF 另需 pdfplumber；PPT 和网页 PDF 另需在 aham-ppt 的 assets/html2pptx 里装好 npm 依赖。
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import platform
import re
import shutil
import statistics
import struct
import subprocess
import sys
import tempfile
import unicodedata
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NODE_HELPER = Path(__file__).with_suffix(".cjs")
CONTENT = Path(__file__).with_suffix(".json")
WORD_SCRIPTS = ROOT / "skills/aham-word/scripts"
HTML2PPTX = ROOT / "skills/aham-ppt/assets/html2pptx/html2pptx.js"

OK, DIFF, SKIP = "通过", "有差异", "未验证"

# 键 → （名称，文件名，生成它要用的工具，来源成品）
TARGETS = {
    "html": ("网页 HTML", "web.html", (), None),
    "docx": ("Word DOCX", "word.docx", ("chromium",), None),
    "pptx": ("PPT PPTX", "slides.pptx", ("chromium",), None),
    "pdf_web": ("PDF：网页，Chromium", "web-chromium.pdf", ("chromium",), "html"),
    "pdf_word": ("PDF：Word，Microsoft Word", "word-office.pdf", ("word",), "docx"),
    "pdf_word_lo": ("PDF：Word，LibreOffice", "word-libreoffice.pdf", ("libreoffice",), "docx"),
    "pdf_ppt": ("PDF：PPT，PowerPoint", "slides-office.pdf", ("powerpoint",), "pptx"),
    "pdf_ppt_lo": ("PDF：PPT，LibreOffice", "slides-libreoffice.pdf", ("libreoffice",), "pptx"),
}
TOOL_NAMES = {"chromium": "Node.js 和 Playwright Chromium", "word": "Microsoft Word",
              "powerpoint": "Microsoft PowerPoint", "libreoffice": "LibreOffice", "pdfplumber": "pdfplumber"}


# ---------------------------------------------------------------- 运行环境

def run(args: list[str], env: dict | None = None, timeout: int = 180) -> str:
    done = subprocess.run([str(a) for a in args], capture_output=True, encoding="utf-8", errors="replace",
                          env={**os.environ, **(env or {})}, timeout=timeout)
    if done.returncode:
        raise RuntimeError((done.stderr or done.stdout).strip()[-400:])
    return done.stdout.strip()


def powershell(script: str, **env: str) -> str:
    code = base64.b64encode(("$ProgressPreference='SilentlyContinue';$ErrorActionPreference='Stop';" + script)
                            .encode("utf-16-le")).decode()
    return run(["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", code], env)


def find_soffice() -> str | None:
    fixed = [Path(os.environ.get("ProgramFiles", "")) / "LibreOffice/program/soffice.com",
             Path("/Applications/LibreOffice.app/Contents/MacOS/soffice")]
    return (os.environ.get("SOFFICE") or shutil.which("soffice") or shutil.which("libreoffice")
            or next((str(p) for p in fixed if p.is_file()), None))


def office_registered(prog_id: str) -> bool:
    if sys.platform != "win32":
        return False
    import winreg
    try:
        winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, prog_id + r"\CLSID"))
        return True
    except OSError:
        return False


def sfnt_names(path: Path) -> dict[int, str]:
    """读字体文件的 name 表：1 是字体名，5 是版本。TTC 取第一个字体。"""
    data = path.read_bytes()
    start = struct.unpack(">I", data[12:16])[0] if data[:4] == b"ttcf" else 0
    for i in range(struct.unpack(">H", data[start + 4:start + 6])[0]):
        tag, _, offset, _ = struct.unpack(">4sIII", data[start + 12 + i * 16:start + 28 + i * 16])
        if tag == b"name":
            _, count, strings = struct.unpack(">HHH", data[offset:offset + 6])
            names = {}
            for k in range(count):
                plat, _, _, name, size, at = struct.unpack(">6H", data[offset + 6 + k * 12:offset + 18 + k * 12])
                if plat == 3:
                    raw = data[offset + strings + at:offset + strings + at + size]
                    names.setdefault(name, raw.decode("utf-16-be"))
            return names
    return {}


def font_info(family: str) -> dict:
    """指定字体在本机是否安装、什么版本；没有时写系统会换成哪个。"""
    if sys.platform == "win32" and family == "微软雅黑":
        path = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts/msyh.ttc"
        if path.is_file():
            names = sfnt_names(path)
            return {"requested": family, "installed": True, "actual": names.get(1), "version": names.get(5)}
        return {"requested": family, "installed": False, "actual": None, "version": None}
    if shutil.which("fc-match"):
        actual, version = run(["fc-match", "-f", "%{family}|%{fontversion}", family]).split("|")[:2]
        return {"requested": family, "installed": family in actual, "actual": actual, "version": version}
    return {"requested": family, "installed": None, "actual": None, "version": None}


def detect(without: set[str]) -> dict[str, dict | None]:
    tools: dict[str, dict | None] = dict.fromkeys(TOOL_NAMES)
    if "chromium" not in without and shutil.which("node"):
        try:
            tools["chromium"] = json.loads(run(["node", NODE_HELPER, "info"]))
        except (RuntimeError, ValueError, subprocess.TimeoutExpired):
            pass
    if "word" not in without and office_registered("Word.Application"):
        tools["word"] = {}
    if "powerpoint" not in without and office_registered("PowerPoint.Application"):
        tools["powerpoint"] = {}
    soffice = None if "libreoffice" in without else find_soffice()
    if soffice:
        found = re.search(r"LibreOffice\s+([\d.]+)", run([soffice, "--version"]))
        tools["libreoffice"] = {"version": found[1] if found else None, "path": soffice}
    if "pdfplumber" not in without:
        try:
            import pdfplumber
            tools["pdfplumber"] = {"version": pdfplumber.__version__}
        except ImportError:
            pass
    return tools


# ---------------------------------------------------------------- 生成成品

def flow_svg(flow: dict) -> str:
    """流程图 SVG，只用 web-format.md 第 5 节的类，不写色值和字号。"""
    width, height = flow["size"]
    parts = [f'<svg viewBox="0 0 {width} {height}" role="img" aria-label="{flow["title"]}">']
    for node in flow["nodes"]:
        x, y, w, h = node["box"]
        parts.append(f'<rect class="bx" x="{x}" y="{y}" width="{w}" height="{h}" rx="6"/>'
                     f'<text class="t1" x="{x + w / 2:g}" y="{y + h / 2 + 5:g}" text-anchor="middle">{node["text"]}</text>')
    for edge in flow["edges"]:
        points = edge["points"]
        (x0, y0), (x, y) = points[-2:]
        dx, dy = (x > x0) - (x < x0), (y > y0) - (y < y0)
        parts.append(f'<polyline class="ln" points="{" ".join(f"{a},{b}" for a, b in points)}"/>'
                     f'<polyline class="ah" points="{x - 6 * dx - 4 * dy},{y - 6 * dy - 4 * dx} {x},{y} '
                     f'{x - 6 * dx + 4 * dy},{y - 6 * dy + 4 * dx}"/>')
        if edge.get("label"):
            lx, ly = edge["label_at"]
            parts.append(f'<text class="t2" x="{lx}" y="{ly}" text-anchor="middle">{edge["label"]}</text>')
    return "".join(parts) + "</svg>"


def _engine(content: dict):
    if str(WORD_SCRIPTS) not in sys.path:
        sys.path.insert(0, str(WORD_SCRIPTS))
    from aham_doc.brand import Brand, set_brand
    set_brand(Brand(content["company"], content["short_name"], content["short_name"], "Aham Mark", None))


def build_html(content: dict, target: Path) -> None:
    _engine(content)
    from aham_doc import html
    flow, table = content["flow"], content["table"]
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        (work / "flow.svg").write_text(flow_svg(flow), "utf-8")
        (work / "web.json").write_text(json.dumps({
            "meta": {k: content[k] for k in ("title", "lede", "author", "version", "date")},
            "chapters": [
                {"id": "flow", "title": flow["title"],
                 "blocks": [{"type": "svg", "path": "flow.svg", "caption": flow["title"]}]},
                {"id": "amount", "title": table["title"],
                 "blocks": [{"type": "table", "columns": table["columns"], "rows": table["rows"] + [table["total"]],
                             "amount_cols": [1, 2, 3], "row_header": False}]}],
        }, ensure_ascii=False), "utf-8")
        html.build(work / "web.json", target)


def build_docx(content: dict, target: Path, rasterize) -> None:
    """rasterize(svg 路径, png 路径) 生成 Word 要的 PNG 备用图。"""
    _engine(content)
    from aham_doc.document import build_document
    from aham_doc.webstyle import standalone_svg
    flow, table = content["flow"], content["table"]
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        (work / "flow.svg").write_text(standalone_svg(flow_svg(flow)), "utf-8")
        rasterize(work / "flow.svg", work / "flow.png")
        build_document({
            "cover": False, "toc": False, "meta": {k: content[k] for k in ("title", "lede", "version", "date")},
            "chapters": [
                {"title": flow["title"], "blocks": [{"type": "figure", "svg": "flow.svg", "path": "flow.png",
                                                     "caption": flow["title"], "source": "来源：示例内容"}]},
                {"title": table["title"], "blocks": [{"type": "table", "columns": table["columns"],
                                                      "rows": table["rows"] + [table["total"]],
                                                      "alignments": ["left", "right", "right", "right"]}]}],
        }, target, work)


def build_pptx(content_path: Path, target: Path) -> None:
    with tempfile.TemporaryDirectory() as folder:
        run(["node", NODE_HELPER, "deck", content_path, folder])
        run(["node", HTML2PPTX, folder, target])


WORD_PDF = """$app = New-Object -ComObject Word.Application
try { $app.Visible = $false; $app.DisplayAlerts = 0
  $doc = $app.Documents.Open($env:CF_SRC, $false, $true)
  $doc.ExportAsFixedFormat($env:CF_DST, 17); $doc.Close([ref]0); $app.Build } finally { $app.Quit() }"""
# PowerPoint 只有一个实例：原来就开着，或还有别的文稿时不退出。
POWERPOINT_PDF = """$had = [bool](Get-Process POWERPNT -ErrorAction SilentlyContinue)
$app = New-Object -ComObject PowerPoint.Application
try { $doc = $app.Presentations.Open($env:CF_SRC, -1, 0, 0)
  $doc.SaveAs($env:CF_DST, 32); $doc.Close(); $app.Version + '.' + $app.Build
} finally { if (-not $had -and $app.Presentations.Count -eq 0) { $app.Quit() } }"""


def soffice_pdf(tool: dict, source: Path, target: Path) -> None:
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        work = Path(folder)
        run([tool["path"], f"-env:UserInstallation={(work / 'profile').as_uri()}", "--headless",
             "--convert-to", "pdf", "--outdir", work, source])
        shutil.move(work / (source.stem + ".pdf"), target)


def without_paths(text: str, out: Path) -> str:
    """报错原文写进报告前去掉本机路径。"""
    for path, name in ((out, "输出目录"), (ROOT, "仓库"), (Path(tempfile.gettempdir()), "临时目录"), (Path.home(), "主目录")):
        for form in {str(path), path.as_posix()}:
            text = re.sub(re.escape(form), name, text, flags=re.I)
    return text


def build(content_path: Path, out: Path, tools: dict) -> dict[str, str]:
    """生成全部成品，返回没有生成的成品和原因。"""
    content = json.loads(content_path.read_text("utf-8"))
    files = {key: out / spec[1] for key, spec in TARGETS.items()}
    for path in files.values():
        path.unlink(missing_ok=True)

    def office(tool: str, script: str, source: Path, target: Path) -> None:
        tools[tool]["version"] = powershell(script, CF_SRC=str(source), CF_DST=str(target)).split()[-1]

    steps = {
        "html": lambda: build_html(content, files["html"]),
        "docx": lambda: build_docx(content, files["docx"], lambda svg, png: run(["node", NODE_HELPER, "png", svg, png])),
        "pptx": lambda: build_pptx(content_path, files["pptx"]),
        "pdf_web": lambda: run(["node", NODE_HELPER, "pdf", files["html"], files["pdf_web"]]),
        "pdf_word": lambda: office("word", WORD_PDF, files["docx"], files["pdf_word"]),
        "pdf_word_lo": lambda: soffice_pdf(tools["libreoffice"], files["docx"], files["pdf_word_lo"]),
        "pdf_ppt": lambda: office("powerpoint", POWERPOINT_PDF, files["pptx"], files["pdf_ppt"]),
        "pdf_ppt_lo": lambda: soffice_pdf(tools["libreoffice"], files["pptx"], files["pdf_ppt_lo"]),
    }
    missing: dict[str, str] = {}
    for key, step in steps.items():
        _, _, needs, source = TARGETS[key]
        absent = [TOOL_NAMES[n] for n in needs if tools[n] is None]
        if absent:
            missing[key] = "缺 " + "、".join(absent)
        elif source in missing:
            missing[key] = f"没有 {TARGETS[source][0]}：{missing[source]}"
        else:
            try:
                step()
                if not files[key].is_file():
                    raise RuntimeError("没有得到文件")
            except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
                lines = without_paths(str(error), out).splitlines()
                missing[key] = "生成失败：" + (lines[0][:120] if lines else type(error).__name__)
    return missing


# ---------------------------------------------------------------- 从图形认流程

def _near(a, b, tol: float) -> bool:
    return abs(a[0] - b[0]) <= tol and abs(a[1] - b[1]) <= tol


def _touching(point, boxes, tol: float) -> int | None:
    for i, (x0, y0, x1, y1) in enumerate(boxes):
        if x0 - tol <= point[0] <= x1 + tol and y0 - tol <= point[1] <= y1 + tol:
            return i
    return None


def read_graph(boxes: list, texts: list, segments: list, heads: list = (), tips: list = ()) -> dict:
    """按几何位置认出节点和连线，不看生成时的编号。

    boxes: (x0, y0, x1, y1)；texts: (中心 x, 中心 y, 文字)；segments: ((x, y), (x, y))；
    heads: 画成小图形的箭头，每个是顶点列表；tips: 已知的箭头尖位置。
    """
    if not boxes:
        return {"nodes": [], "edges": [], "boxes": []}
    unit = statistics.median(b[3] - b[1] for b in boxes)
    tol = unit * 0.06
    names = ["".join(t for x, y, t in texts if b[0] <= x <= b[2] and b[1] <= y <= b[3]) for b in boxes]
    loose = [(x, y, t) for x, y, t in texts if _touching((x, y), boxes, 0) is None]

    # 首尾相接的线段并成一条；端点落在方框边上的不再往下接。
    chains = [list(s) for s in segments if not _near(*s, tol)]
    joined = True
    while joined:
        joined = False
        for i, a in enumerate(chains):
            for j, b in enumerate(chains):
                if i < j:
                    for left, right in ((a, b), (a, b[::-1]), (a[::-1], b), (a[::-1], b[::-1])):
                        if _near(left[-1], right[0], tol) and _touching(left[-1], boxes, tol) is None:
                            chains[i], joined = left + right[1:], True
                            del chains[j]
                            break
                if joined:
                    break
            if joined:
                break

    def arrow_end(end, before):
        """端点处有没有箭头。箭头画成单独图形时，把端点延到箭头尖。"""
        if any(_near(end, tip, tol) for tip in tips):
            return end, True
        length = max(((end[0] - before[0]) ** 2 + (end[1] - before[1]) ** 2) ** 0.5, 1e-6)
        dx, dy = (end[0] - before[0]) / length, (end[1] - before[1]) / length
        for head in heads:
            tip = max(head, key=lambda p: p[0] * dx + p[1] * dy)
            ahead = (tip[0] - end[0]) * dx + (tip[1] - end[1]) * dy
            aside = abs((tip[0] - end[0]) * dy - (tip[1] - end[1]) * dx)
            others = [(p[0] - tip[0]) * dx + (p[1] - tip[1]) * dy for p in head if not _near(p, tip, tol / 4)]
            if aside <= tol and -tol <= ahead <= unit * 0.3 and others and max(others) < 0:
                return tip, True
        return end, False

    edges = []
    for chain in chains:
        start, start_arrow = arrow_end(chain[0], chain[1])
        end, end_arrow = arrow_end(chain[-1], chain[-2])
        a, b = _touching(start, boxes, tol), _touching(end, boxes, tol)
        if a is None or b is None or a == b:
            continue
        if start_arrow and not end_arrow:
            a, b, chain = b, a, chain[::-1]
        edges.append({"from": a, "to": b, "directed": start_arrow != end_arrow, "points": chain, "label": ""})

    def distance(point, chain):
        best = float("inf")
        for p, q in zip(chain, chain[1:]):
            x = min(max(point[0], min(p[0], q[0])), max(p[0], q[0]))
            y = min(max(point[1], min(p[1], q[1])), max(p[1], q[1]))
            best = min(best, ((point[0] - x) ** 2 + (point[1] - y) ** 2) ** 0.5)
        return best

    for x, y, text in loose:
        near = min(edges, key=lambda e: distance((x, y), e["points"]), default=None)
        if near and distance((x, y), near["points"]) <= unit:
            near["label"] += text
    return {"nodes": names, "edges": edges, "boxes": boxes}


def name_by_position(graph: dict, flow: dict) -> bool:
    """方框里抽不出文字时，按相对位置对到内容里的节点。"""
    def relative(boxes):
        x0, y0 = min(b[0] for b in boxes), min(b[1] for b in boxes)
        w, h = max(b[2] for b in boxes) - x0, max(b[3] for b in boxes) - y0
        return [((b[0] + b[2] - 2 * x0) / 2 / w, (b[1] + b[3] - 2 * y0) / 2 / h) for b in boxes]

    want = flow["nodes"]
    if len(graph["boxes"]) != len(want):
        return False
    wanted = relative([(x, y, x + w, y + h) for x, y, w, h in (n["box"] for n in want)])
    names = [next((n["text"] for n, p in zip(want, wanted) if _near(p, q, 0.02)), "") for q in relative(graph["boxes"])]
    if len(set(names)) != len(want) or "" in names:
        return False
    graph["nodes"] = names
    return True


# ---------------------------------------------------------------- 从成品抽取

def rows_from_words(words: list, columns: list[str], total: str) -> list[list[str]]:
    """没有表格结构时，把同一行高度上的文字拼成行。words: (x, y, 文字)。"""
    lines: list[list] = []
    for x, y, text in sorted(words, key=lambda w: (w[1], w[0])):
        if lines and abs(lines[-1][0] - y) <= 3:
            lines[-1][1].append((x, text))
        else:
            lines.append([y, [(x, text)]])
    rows = [[t for _, t in sorted(cells)] for _, cells in lines]
    head = next((i for i, row in enumerate(rows) if row == columns), None)
    if head is None:
        return []
    picked = []
    for row in rows[head + 1:]:
        picked.append(row)
        if row[0] == total:
            break
    return picked


def svg_graph(root) -> dict:
    def number(e, key):
        return float(e.get(key, 0))

    def points(e):
        values = [float(v) for v in re.split(r"[\s,]+", e.get("points", "").strip()) if v]
        return list(zip(values[::2], values[1::2]))

    boxes, texts, segments, lines = [], [], [], []
    for e in root.iter():
        tag = e.tag.rsplit("}", 1)[-1] if isinstance(e.tag, str) else ""
        if tag == "rect":
            x, y = number(e, "x"), number(e, "y")
            boxes.append((x, y, x + number(e, "width"), y + number(e, "height")))
        elif tag == "text":
            texts.append((number(e, "x"), number(e, "y") - 5, "".join(e.itertext()).strip()))
        elif tag == "line":
            segments.append(((number(e, "x1"), number(e, "y1")), (number(e, "x2"), number(e, "y2"))))
        elif tag == "polyline":
            lines.append(points(e))
    small = statistics.median(b[3] - b[1] for b in boxes) * 0.3 if boxes else 0
    heads = [p for p in lines if _span(p) <= small]
    segments += [pair for p in lines if _span(p) > small for pair in zip(p, p[1:])]
    return read_graph(boxes, texts, segments, heads)


def _span(points) -> float:
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    return max(max(xs) - min(xs), max(ys) - min(ys))


def extract_html(path: Path, content: dict) -> dict:
    from lxml import html
    root = html.fromstring(path.read_bytes().decode("utf-8"))
    title = root.xpath("string(//main//h1)").strip()
    svg = root.xpath("//figure//*[local-name()='svg']")
    tables = root.xpath("//main//table")
    rows = [[c.text_content().strip() for c in tr.xpath("./td|./th")] for tr in tables[0].xpath(".//tbody/tr")] if tables else []
    css = " ".join(root.xpath("//style/text()"))
    family = re.search(r"--font-stack:\s*([^;]+);", css) or re.search(r"font-family:\s*([^;}]+)", css)
    foot = root.xpath("string(//footer)").strip()
    return {"title": title, "rows": rows, "graph": svg_graph(svg[0]) if svg else read_graph([], [], []),
            "footers": [foot], "fonts": [family[1].split(",")[0].strip("\"' ")] if family else [],
            "native_table": bool(tables)}


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"


def extract_docx(path: Path, content: dict) -> dict:
    from lxml import etree
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        body = etree.fromstring(archive.read("word/document.xml"))
        feet = [etree.fromstring(archive.read(n)) for n in names if re.fullmatch(r"word/footer\d+\.xml", n)]
        svgs = [etree.fromstring(archive.read(n)) for n in names if n.endswith(".svg")]

    def text(node):
        return "".join(t.text or "" for t in node.iter(W + "t")).strip()

    paragraphs = [text(p) for p in body.iter(W + "p")]
    table = next(body.iter(W + "tbl"), None)
    rows = [[text(c) for c in tr.iter(W + "tc")] for tr in table.iter(W + "tr")][1:] if table is not None else []
    fonts = {f.get(W + k) for f in body.iter(W + "rFonts") for k in ("ascii", "eastAsia")} - {None}
    section = next(body.iter(W + "pgSz"))
    return {"title": next((t for t in paragraphs if t), ""), "rows": rows,
            "graph": svg_graph(svgs[0]) if svgs else read_graph([], [], []),
            "footers": [text(f) for f in feet], "fonts": sorted(fonts),
            "fields": sorted({(t.text or "").strip() for f in feet for t in f.iter(W + "instrText")}),
            "size_cm": [round(int(section.get(W + k)) / 567, 1) for k in ("w", "h")],
            "native_table": table is not None}


def _slide_shapes(root) -> dict:
    boxes, texts, words, segments, tips, glued = [], [], [], [], [], 0
    for shape in list(root.iter(P + "sp")) + list(root.iter(P + "cxnSp")):
        frame = shape.find(f"{P}spPr/{A}xfrm")
        if frame is None:
            continue
        off, ext = frame.find(A + "off"), frame.find(A + "ext")
        x, y, w, h = (int(v) / 12700 for v in (off.get("x"), off.get("y"), ext.get("cx"), ext.get("cy")))
        preset = shape.find(f"{P}spPr/{A}prstGeom")
        kind = preset.get("prst") if preset is not None else ""
        if kind == "line" or kind.endswith("Connector1"):
            a = (x + w if frame.get("flipH") == "1" else x, y + h if frame.get("flipV") == "1" else y)
            b = (x if frame.get("flipH") == "1" else x + w, y if frame.get("flipV") == "1" else y + h)
            segments.append((a, b))
            for tag, point in (("headEnd", a), ("tailEnd", b)):
                end = shape.find(f"{P}spPr/{A}ln/{A}{tag}")
                if end is not None and end.get("type", "none") != "none":
                    tips.append(point)
            glued += shape.find(f".//{A}stCxn") is not None and shape.find(f".//{A}endCxn") is not None
            continue
        text = "".join(t.text or "" for t in shape.iter(A + "t")).strip()
        if text:
            size = max(int(r.get("sz", 0)) for r in shape.iter(A + "rPr")) / 100
            texts.append((x + w / 2, y + h / 2, text))
            words.append((x, y + h / 2, text, size))
        elif shape.find(f"{P}spPr/{A}ln/{A}solidFill") is not None:
            boxes.append((x, y, x + w, y + h))
    return {"boxes": boxes, "texts": texts, "words": words, "segments": segments, "tips": tips, "glued": glued}


def extract_pptx(path: Path, content: dict) -> dict:
    from lxml import etree
    with zipfile.ZipFile(path) as archive:
        names = sorted((n for n in archive.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
                       key=lambda n: int(re.search(r"\d+", n)[0]))
        roots = [etree.fromstring(archive.read(n)) for n in names]
        size = etree.fromstring(archive.read("ppt/presentation.xml")).find(P + "sldSz")
    slides = [_slide_shapes(root) for root in roots]
    flow = next((s for s in slides if s["boxes"]), slides[0])
    graph = read_graph(flow["boxes"], _inside(flow["texts"], flow["boxes"]), flow["segments"], tips=flow["tips"])
    height = int(size.get("cy")) / 12700
    rows = [r for s in slides for r in rows_from_words([w[:3] for w in s["words"]], content["table"]["columns"], content["table"]["total"][0])]
    return {"title": max(slides[0]["words"], key=lambda w: w[3], default=("", 0, "", 0))[2], "rows": rows, "graph": graph,
            "footers": ["".join(t for _, y, t, _ in s["words"] if y > height * 0.92) for s in slides],
            "fonts": sorted({f.get("typeface") for r in roots for k in ("latin", "ea") for f in r.iter(A + k)}),
            "pages": len(slides), "size_cm": [round(int(size.get(k)) / 360000, 1) for k in ("cx", "cy")],
            "foot_sizes": sorted({size for s in slides for _, y, _, size in s["words"] if y > height * 0.92}),
            "native_table": any(next(r.iter(A + "tbl"), None) is not None for r in roots),
            "segments": sum(any(_touching(p, flow["boxes"], 3) is not None for p in s) for s in flow["segments"]),
            "glued": flow["glued"]}


def _inside(texts: list, boxes: list) -> list:
    """只留流程图范围内的文字，页眉页脚和标题不参与条件文字的配对。"""
    if not boxes:
        return []
    x0, y0, x1, y1 = (f(b[i] for b in boxes) for i, f in enumerate((min, min, max, max)))
    return [t for t in texts if x0 <= t[0] <= x1 and y0 <= t[1] <= y1]


# 有的字体（例如 Noto CJK）导出 PDF 时，「金」「门」这类字会写成外形相同的部首字符。康熙部首由 NFKC 还原，
# 简体部首补充要自己列。比对时按同一个字算，另外报告有几个字搜索不到。
RADICALS = str.maketrans("⺟⺠⻁⻄⻅⻆⻉⻋⻓⻔⻘⻙⻚⻛⻜⻝⻢⻣⻤⻥⻦⻧⻨⻩⻬⻮⻰⻳", "母民虎西见角贝车长门青韦页风飞食马骨鬼鱼鸟卤麦黄齐齿龙龟")


def plain(text: str) -> str:
    text = re.sub("[\u2f00-\u2fd5]", lambda m: unicodedata.normalize("NFKC", m[0]), text)
    return text.translate(RADICALS)


def extract_pdf(path: Path, content: dict) -> dict:
    import pdfplumber
    pages, graph, rows, fonts = [], read_graph([], [], []), [], set()
    columns, total, variants = content["table"]["columns"], content["table"]["total"][0], 0
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            words = [((w["x0"] + w["x1"]) / 2, (w["top"] + w["bottom"]) / 2, plain(w["text"]), w["x0"]) for w in page.extract_words()]
            variants += sum(plain(c["text"]) != c["text"] for c in page.chars)
            fonts |= {re.sub(r"^[A-Z]{6}\+", "", c["fontname"]) for c in page.chars}
            rows += rows_from_words([(x, y, t) for _, y, t, x in words], columns, total)
            boxes, segments, small = {}, [], []
            for item in page.lines:
                segments.append(tuple(item["pts"][:2]))
            for item in page.rects + page.curves:
                w, h, pts = item["x1"] - item["x0"], item["bottom"] - item["top"], item["pts"]
                if item["stroke"] and w > 30 and h > 15 and w < page.width * 0.9 and len(pts) >= 4:
                    corners = (item["x0"], item["top"], item["x1"], item["bottom"])
                    boxes[tuple(round(v) for v in corners)] = corners
                elif min(w, h) < 2 < max(w, h) and item["fill"]:      # 画成细长矩形的线
                    x, y = (item["x0"] + item["x1"]) / 2, (item["top"] + item["bottom"]) / 2
                    segments.append(((item["x0"], y), (item["x1"], y)) if w > h else ((x, item["top"]), (x, item["bottom"])))
                elif max(w, h) <= 12:
                    small.append(pts)
                elif item["stroke"] and not item["fill"]:             # 折线
                    segments += list(zip(pts, pts[1:]))
            if boxes and not graph["boxes"]:
                found = list(boxes.values())
                graph = read_graph(found, _inside([w[:3] for w in words], found), segments, small)
            large = max((c["size"] for c in page.chars), default=0)
            foot = [c for c in page.chars if c["top"] > page.height * 0.9 and c["text"].strip()]
            pages.append({"text": "".join(w[2] for w in words), "foot": plain("".join(c["text"] for c in foot)),
                          "foot_sizes": sorted({round(c["size"], 1) for c in foot}),
                          "largest": plain("".join(c["text"] for c in page.chars if c["size"] >= large - 0.5)).strip(),
                          "images": len(page.images)})
        size = [round(v / 72 * 2.54, 1) for v in (pdf.pages[0].width, pdf.pages[0].height)]
    return {"title": pages[0]["largest"], "rows": rows, "graph": graph, "footers": [p["foot"] for p in pages],
            "page_texts": [p["text"] for p in pages], "foot_sizes": sorted({s for p in pages for s in p["foot_sizes"]}),
            "fonts": sorted(fonts), "pages": len(pages), "variants": variants, "size_cm": size, "images": sum(p["images"] for p in pages)}


# ---------------------------------------------------------------- 比对

def cell(status: str, note: str = "", error: bool = False) -> dict:
    return {"status": status, "note": note, "error": error}


def money(text: str) -> Decimal | None:
    try:
        return Decimal(text.replace(",", "").replace("−", "-"))
    except InvalidOperation:
        return None


def check_title(found: dict, content: dict) -> dict:
    if found["title"] == content["title"]:
        return cell(OK)
    return cell(DIFF, f"标题应为「{content['title']}」，得到「{found['title'][:40]}」", True)


def check_nodes(found: dict, content: dict) -> dict:
    graph, want = found["graph"], [n["text"] for n in content["flow"]["nodes"]]
    if not graph["boxes"]:
        if found.get("images"):
            return cell(SKIP, "流程图是位图，抽不出节点，需要人看")
        return cell(DIFF, "找不到流程图", True)
    if not any(graph["nodes"]) and name_by_position(graph, content["flow"]):
        graph["text_lost"] = True
        return cell(DIFF, "图里的文字看得见，但 PDF 没有写入对应字符，搜索和复制不到；方框数量和位置一致")
    missing, extra = [n for n in want if n not in graph["nodes"]], [n or "（空）" for n in graph["nodes"] if n not in want]
    if missing or extra or len(graph["nodes"]) != len(want):
        return cell(DIFF, "；".join(filter(None, [missing and "少了：" + "、".join(missing), extra and "多了：" + "、".join(extra)]))
                    or "节点重复", True)
    return cell(OK, f"{len(want)} 个")


def check_edges(found: dict, content: dict) -> dict:
    graph, want = found["graph"], content["flow"]["edges"]
    if not graph["boxes"]:
        return cell(SKIP, "流程图是位图，抽不出连线，需要人看") if found.get("images") else cell(DIFF, "找不到流程图", True)
    names = graph["nodes"]
    have = {(names[e["from"]], names[e["to"]]): e for e in graph["edges"]}
    problems = []
    for edge in want:
        pair = (edge["from"], edge["to"])
        title = " → ".join(pair)
        if pair not in have:
            problems.append(("方向反了：" if pair[::-1] in have and pair[::-1] not in {(e["from"], e["to"]) for e in want} else "少了：") + title)
        elif not have[pair]["directed"]:
            problems.append("没有箭头：" + title)
        elif have[pair]["label"] != edge.get("label", "") and not graph.get("text_lost"):
            problems.append(f"条件文字不同：{title} 应为「{edge.get('label', '')}」，得到「{have[pair]['label']}」")
    wanted = {(e["from"], e["to"]) for e in want}
    problems += ["多了：" + " → ".join(p) for p in have if p not in wanted and p[::-1] not in wanted]
    if len(graph["edges"]) > len(have):
        problems.append("连线重复")
    if problems:
        return cell(DIFF, "；".join(problems), True)
    if graph.get("text_lost"):
        return cell(DIFF, f"{len(want)} 条，连接和方向按位置核对一致；条件文字同样抽不出")
    return cell(OK, f"{len(want)} 条，连接、方向和条件文字一致")


def check_amounts(found: dict, content: dict) -> dict:
    want, got = content["table"]["rows"], {r[0]: r for r in found["rows"] if r}
    columns, problems, count = content["table"]["columns"], [], 0
    for row in want:
        cells = [c for c in got.get(row[0], []) if c != ""]
        if len(cells) != len(row):
            problems.append(f"{row[0]}：行缺失或列数不对")
            continue
        for column, expected, actual in list(zip(columns, row, cells))[1:]:
            count += 1
            if money(actual) != money(expected):
                problems.append(f"{row[0]} {column} 应为 {expected}，得到 {actual}")
    known = {r[0] for r in want} | {content["table"]["total"][0]}
    problems += [f"多出一行：{name}" for name in got if name not in known]
    return cell(DIFF, "；".join(problems), True) if problems else cell(OK, f"{count} 个数逐个一致")


def check_total(found: dict, content: dict) -> dict:
    label, expected = content["table"]["total"][0], content["table"]["total"][-1]
    row = next((r for r in found["rows"] if r and r[0] == label), None)
    if row is None:
        return cell(DIFF, "找不到合计行", True)
    problems, total, amounts = [], money(row[-1]), []
    if total != money(expected):
        problems.append(f"应为 {expected}，得到 {row[-1]}")
    for cells in ([c for c in r if c != ""] for r in found["rows"] if r[0] != label):
        values = [money(c) for c in cells[1:]]
        if len(values) != 3 or None in values:
            problems.append(f"{cells[0]} 不能重算")
            continue
        if values[0] * values[1] != values[2]:
            problems.append(f"{cells[0]} 数量乘单价不等于金额")
        amounts.append(values[2])
    if sum(amounts) != total:
        problems.append(f"明细相加是 {sum(amounts):,}，合计写的是 {row[-1]}")
    return cell(DIFF, "；".join(problems), True) if problems else cell(OK, f"{row[-1]}，按抽出的数重算一致")


def check_footer(key: str, found: dict, content: dict) -> dict:
    needed = (content["company"], content["version"])

    def complete(text: str) -> bool:
        return all(part in text for part in needed)

    if key == "pdf_web":     # 网页的页尾只在文末出现一次，不是逐页页脚
        return cell(OK, "文末一次") if complete(found["page_texts"][-1]) else cell(DIFF, "文末没有公司名和版本", True)
    lacking = [i + 1 for i, text in enumerate(found["footers"]) if not complete(text)]
    if not found["footers"] or lacking:
        where = "第 " + "、".join(map(str, lacking)) + " 页" if len(found["footers"]) > 1 else ""
        return cell(DIFF, where + "没有公司名和版本", True)
    return cell(OK, "每页都有" if "pages" in found else "")


def editable(key: str, found: dict) -> dict:
    if key.startswith("pdf"):
        lost = found["graph"].get("text_lost")
        fixed = cell(DIFF, "PDF 是定稿格式，不直接编辑，改动回到来源文件")
        variants = found.get("variants", 0)
        copy = "；流程图文字不能复制" if lost else f"；{variants} 个字写成了部首字符，搜索不到、复制后编码不同" if variants else "；文字可搜索、可复制"
        return {"文字": cell(DIFF, fixed["note"] + copy),
                "金额表": fixed, "流程图": fixed, "页脚": fixed}
    if key == "html":
        return {"文字": cell(OK, "源码里的文字节点"), "金额表": cell(OK, "表格元素") if found["native_table"] else cell(DIFF, "不是表格元素"),
                "流程图": cell(OK, "内联 SVG，文字和线条都在源码里"), "页脚": cell(OK, "文末一处")}
    if key == "docx":
        fields = "，页码和总页数是域" if {"PAGE", "NUMPAGES"} <= set(found["fields"]) else ""
        return {"文字": cell(OK, "段落和样式"), "金额表": cell(OK, "Word 表格；合计是写好的数，改明细后不会重算") if found["native_table"] else cell(DIFF, "不是 Word 表格"),
                "流程图": cell(DIFF, "引擎的泳道图不支持分支，改用 SVG 图片，在 Word 里要先转换为形状才能改"), "页脚": cell(OK, "节的页脚" + fields)}
    edges = len(found["graph"]["edges"])
    return {"文字": cell(OK, "文字框"), "金额表": cell(OK, "PPT 表格") if found["native_table"] else cell(DIFF, "引擎没有表格组件，用文字框和线拼成，增删行要手动挪"),
            "流程图": cell(DIFF, f"方框和线都能改，但连线没有连到方框上，挪方框时线不跟着动；{edges} 条连线拆成 {found['segments']} 段")
            if not found["glued"] else cell(OK, "形状和连接线"),
            "页脚": cell(DIFF, "每页一个文字框，不是母版页脚，改字要逐页改")}


def layout(key: str, found: dict, all_found: dict, content: dict, font: dict) -> dict:
    result = {}
    # 页数和分页
    if key == "html":
        result["页数和分页"] = cell(DIFF, "网页连续滚动，不分页")
    elif key == "docx":
        counts = [(n, all_found[k]["pages"]) for k, n in (("pdf_word", "Word"), ("pdf_word_lo", "LibreOffice")) if k in all_found]
        text = "，".join(f"{n} 排成 {p} 页" for n, p in counts)
        result["页数和分页"] = (cell(SKIP, "文件里不存页数，缺 Word 或 LibreOffice 排版") if not counts
                            else cell(OK if len({p for _, p in counts}) == 1 else DIFF, text))
    else:
        pages, notes = found["pages"], []
        peer = {"pdf_word": "pdf_word_lo", "pdf_word_lo": "pdf_word", "pdf_ppt": "pptx", "pdf_ppt_lo": "pptx"}.get(key)
        if peer in all_found and all_found[peer]["pages"] != pages:
            notes.append(f"{TARGETS[peer][0]} 是 {all_found[peer]['pages']} 页")
        if key == "pdf_web" and pages > 1 and content["company"] in found["page_texts"][-1] and len(found["page_texts"][-1]) < 40:
            notes.append("最后一页只有页尾")
        result["页数和分页"] = cell(DIFF if notes else OK, "；".join([f"{pages} 页"] + notes))
    # 页面尺寸
    size = found.get("size_cm")
    text = f"{size[0]:g} × {size[1]:g} cm" if size else ""
    source = all_found.get(TARGETS[key][3] or "", {}).get("size_cm")
    if key == "html":
        result["页面尺寸"] = cell(DIFF, "随窗口宽度变化")
    elif source and any(abs(a - b) > 0.2 for a, b in zip(size, source)):
        result["页面尺寸"] = cell(DIFF, f"{text}，来源文件是 {source[0]:g} × {source[1]:g} cm")
    else:
        result["页面尺寸"] = cell(OK, text)
    # 字体
    names = "、".join(found["fonts"])
    if key.startswith("pdf"):
        same = all(f.replace(" ", "").lower().startswith(("microsoftyahei", "微软雅黑")) for f in found["fonts"])
        why = "" if same else "，本机没有微软雅黑，换成了别的字体" if font["installed"] is False else "，和指定的微软雅黑不同"
        result["字体"] = cell(OK if same else DIFF, "嵌入 " + names + why)
    else:
        same = found["fonts"] == ["微软雅黑"] or (key == "html" and found["fonts"] in (["微软雅黑"], ["Microsoft YaHei"]))
        result["字体"] = cell(OK if same else DIFF, "指定 " + names)
    # 页脚字号
    sizes = found.get("foot_sizes")
    printed = [all_found[k]["foot_sizes"] for k in ("pdf_word", "pdf_word_lo") if k in all_found]
    if key in ("html", "pdf_web"):
        result["页脚字号"] = cell(OK, "没有逐页页脚")
    elif key == "docx" and not printed:
        result["页脚字号"] = cell(SKIP, "页码由软件刷新，缺 Word 或 LibreOffice 排版")
    elif key == "docx" and any(s and s[-1] - s[0] > 0.3 for s in printed):
        result["页脚字号"] = cell(DIFF, "页码的域代码没写字号，软件刷新后按正文字号显示")
    elif not sizes or sizes[-1] - sizes[0] <= 0.3:
        result["页脚字号"] = cell(OK, "、".join(f"{s:g} 磅" for s in sizes or []))
    else:
        result["页脚字号"] = cell(DIFF, f"同一行里有 {'、'.join(f'{s:g}' for s in sizes)} 磅，页码和旁边的字不一样大")
    return result


SECTIONS = {"可编辑性": ("文字", "金额表", "流程图", "页脚"),
            "信息完整性": ("标题", "流程节点", "流程连线", "金额", "合计", "页脚"),
            "版式差异": ("页数和分页", "页面尺寸", "字体", "页脚字号")}


def compare(content: dict, out: Path, missing: dict[str, str], font: dict, can_read_pdf: bool = True) -> dict:
    found, cells = {}, {name: {} for name in SECTIONS}
    missing = dict(missing)
    for key, (_, name, _, _) in TARGETS.items():
        if key in missing:
            continue
        if not (out / name).is_file():
            missing[key] = f"目录里没有 {name}"
        elif key.startswith("pdf") and not can_read_pdf:
            missing[key] = "已导出，缺 pdfplumber 读不出内容"
        else:
            extract = extract_pdf if key.startswith("pdf") else globals()["extract_" + key]
            found[key] = extract(out / name, content)
    for key in TARGETS:
        if key in missing:
            for section, items in SECTIONS.items():
                cells[section][key] = {item: cell(SKIP, missing[key]) for item in items}
            continue
        data = found[key]
        cells["信息完整性"][key] = {
            "标题": check_title(data, content), "流程节点": check_nodes(data, content), "流程连线": check_edges(data, content),
            "金额": check_amounts(data, content), "合计": check_total(data, content), "页脚": check_footer(key, data, content)}
        cells["可编辑性"][key] = editable(key, data)
        cells["版式差异"][key] = layout(key, data, found, content, font)
    every = [c for section in cells.values() for row in section.values() for c in row.values()]
    return {"sections": cells, "errors": sum(c["error"] for c in every),
            "counts": {s: sum(c["status"] == s for c in every) for s in (OK, DIFF, SKIP)}}


def markdown(report: dict) -> str:
    env, counts = report["environment"], report["counts"]
    verdict = f"有 {report['errors']} 处与内容不符" if report["errors"] else "验证过的成品与内容一致"
    known = sum(c["status"] == DIFF and not c["error"] for row in report["sections"]["信息完整性"].values() for c in row.values())
    if known:
        verdict += f"；信息完整性有 {known} 项差异，原因见表"
    if counts[SKIP]:
        verdict += f"；{counts[SKIP]} 项未验证，不算通过"
    lines = ["# 跨格式核对报告", "", f"结论：{verdict}。", "",
             f"通过 {counts[OK]}，有差异 {counts[DIFF]}，未验证 {counts[SKIP]}。内容 SHA-256 前 12 位：{report['content_sha256'][:12]}。", "",
             "## 环境", "", "| 项目 | 版本 |", "|---|---|"]
    lines += [f"| {k} | {v} |" for k, v in env.items()]
    for section, items in SECTIONS.items():
        lines += ["", f"## {section}", "", "| 成品 | " + " | ".join(items) + " |", "|---" * (len(items) + 1) + "|"]
        for key, row in report["sections"][section].items():
            texts = []
            for item in items:
                c = row[item]
                note = c["note"].replace("|", "｜").replace("\n", " ")
                texts.append(c["status"] + (f"（{note}）" if note else ""))
            lines.append(f"| {TARGETS[key][0]} | " + " | ".join(texts) + " |")
    return "\n".join(lines) + "\n"


def environment(tools: dict, font: dict) -> dict[str, str]:
    chromium, tokens = tools["chromium"] or {}, json.loads((ROOT / "tokens.json").read_text("utf-8"))
    none = "没有，相关项未验证"
    if font["installed"]:
        shown = f"{font['actual']}，{font['version']}"
    else:
        shown = f"没装，系统换成 {font['actual']}" if font["actual"] else "没装" if font["installed"] is False else "没有读到"
    return {
        "系统": f"{platform.system()} {platform.version() if sys.platform == 'win32' else platform.release()}",
        "aham-design 取值": tokens["$meta"]["version"],
        "Python": platform.python_version(),
        "Node.js": chromium.get("node", none),
        "Playwright": chromium.get("playwright", none), "Chromium": chromium.get("chromium", none),
        "PptxGenJS": chromium.get("pptxgenjs", none),
        "Microsoft Word": none if tools["word"] is None else tools["word"].get("version", "没有读到"),
        "Microsoft PowerPoint": none if tools["powerpoint"] is None else tools["powerpoint"].get("version", "没有读到"),
        "LibreOffice": (tools["libreoffice"] or {}).get("version", none),
        "pdfplumber": (tools["pdfplumber"] or {}).get("version", none),
        "微软雅黑": shown,
    }


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="同一份内容的网页、Word、PPT 和 PDF 逐项核对")
    parser.add_argument("out", type=Path, help="输出目录")
    parser.add_argument("--content", type=Path, default=CONTENT)
    parser.add_argument("--without", default="", help="不使用的工具，逗号分隔：" + "、".join(TOOL_NAMES))
    parser.add_argument("--check-only", action="store_true", help="只核对目录里已有的成品")
    parser.add_argument("--strict", action="store_true", help="有未验证的项也返回 1")
    args = parser.parse_args(argv)
    without = {name.strip() for name in args.without.split(",") if name.strip()}
    if without - set(TOOL_NAMES):
        parser.error("--without 不认识：" + "、".join(sorted(without - set(TOOL_NAMES))))

    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    raw = args.content.read_bytes()
    content = json.loads(raw)
    tools, font = detect(without), font_info("微软雅黑")
    missing = {} if args.check_only else build(args.content.resolve(), out, tools)
    report = {"content_sha256": hashlib.sha256(raw.replace(b"\r\n", b"\n")).hexdigest(), "environment": environment(tools, font),
              **compare(content, out, missing, font, tools["pdfplumber"] is not None)}
    (out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", "utf-8")
    text = markdown(report)
    (out / "report.md").write_text(text, "utf-8")
    print(text)
    return 1 if report["errors"] or (args.strict and report["counts"][SKIP]) else 0


if __name__ == "__main__":
    raise SystemExit(main())
