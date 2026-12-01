"""Read-only browser and PDF acceptance for the synthetic cases in this directory.

Start Vite locally, then run with a loopback URL ending in tests/report-pdf/index.html
and a destination directory. Requires Playwright Chromium and PyMuPDF.
"""
import argparse
import re
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlparse

import pymupdf
from playwright.sync_api import sync_playwright


def compact(value):
    return "".join(value.split())


def compare(pdf, expected):
    tables = {item["name"]: item["rows"] for item in expected["tables"]}
    offsets = Counter()
    pending = {}
    with pymupdf.open(pdf) as document:
        for page in document:
            assert abs(page.rect.width - 841.89) < 0.1 and abs(page.rect.height - 595.28) < 0.1
            text = page.get_text()
            assert expected["id"] in text and "Демонстрационный расчёт" in text
            words = page.get_text("words", clip=pymupdf.INFINITE_RECT())
            assert all(page.rect.contains(pymupdf.Rect(w[:4])) for w in words), (pdf, page.number, "page bounds")
            bands = defaultdict(list)
            for drawing in page.get_drawings():
                shapes = drawing["items"]
                if drawing["type"] == "f" and len(shapes) == 1 and shapes[0][0] == "re":
                    rect = shapes[0][1]
                    if rect.width > 20 and rect.height > 6:
                        bands[round(rect.y0, 1)].append(rect)
            centers = [((w[0] + w[2]) / 2, (w[1] + w[3]) / 2, w[4]) for w in words]
            table, header = None, False
            for _, rectangles in sorted(bands.items()):
                cells = []
                for rect in sorted(rectangles, key=lambda r: r.x0):
                    cells.append("".join(word for x, y, word in centers if rect.x0 <= x <= rect.x1 and rect.y0 <= y <= rect.y1))
                cells = list(map(compact, cells))
                if len(cells) == 1:
                    table = next(t for t in tables if compact(t) == cells[0])
                    assert not pending or table in pending, (pdf, table, "unfinished row")
                    header = True
                    continue
                assert table and len(cells) == len(tables[table][0]), (pdf, page.number, "missing header or column")
                if header:
                    assert cells == list(map(compact, tables[table][0])), (pdf, table, "headings")
                    header = False
                    continue
                row = offsets[table] + 1
                target = list(map(compact, tables[table][row]))
                # A single source cell may span several physical pages. Reassemble per column.
                fragments = pending.get(table, [""] * len(cells))
                merged = [a + b for a, b in zip(fragments, cells, strict=True)]
                assert all(t.startswith(m) for t, m in zip(target, merged, strict=True)), (pdf, page.number + 1, table, row)
                if merged == target:
                    offsets[table] = row
                    pending.pop(table, None)
                else:
                    pending[table] = merged
        assert not pending and all(offsets[name] == len(rows) - 1 for name, rows in tables.items())
        if expected.get("longText"):
            # Exclude running headers/footers before looking for each original line in order.
            body = "\n".join(page.get_text(clip=pymupdf.Rect(36, 39, 808, 554)) for page in document)
            assert re.findall(r"(?m)^Строка (\d{3})", body) == re.findall(r"(?m)^Строка (\d{3})", expected["longText"])
            text = compact(body)
            for line in expected["longText"].splitlines():
                token = compact(line)
                assert text.count(token) == 1, (pdf, line)
                text = text.split(token, 1)[1]
        print(pdf.name, len(document), "pages", sum(offsets.values()), "verified rows")



def check_ties(tables, count):
    sources = next(t["rows"][1:] for t in tables if t["name"] == "Источники осевых итогов")
    raw = next(t["rows"][1:] for t in tables if t["name"] == "Исходные наблюдения")
    assert len(raw) == count * 2 and all(row[4:] == ["0 мкм"] * 5 for row in raw)
    totals = Counter(row[0] for row in sources)
    assert totals == {"A": 2, "A↑": 2, "A↓": 2, "E": 2, "E↑": 2, "E↓": 2,
                      "M": 2, "R": 1, "R↑": 1, "R↓": 1, "B": 1, "B̄": 1}
    for metric, _, ids in sources:
        if metric == "B̄":
            assert ids.startswith("Все позиции")
            continue
        if metric in ("A", "E"):
            directions = ("↑", "↓")
        elif metric[-1] in ("↑", "↓"):
            directions = (metric[-1],)
        else:
            directions = ("↑↓",)
        expected = [f"p{i:03} {direction}" for i in range(1, count + 1) for direction in directions]
        assert ids.split(", ") == expected, metric


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument("directory", type=Path)
    parser.add_argument("--chromium", help="Optional path to an installed Chromium")
    args = parser.parse_args()
    if urlparse(args.url).hostname not in {"127.0.0.1", "localhost", "::1"}:
        parser.error("Use a local test build")
    args.directory.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium)
        for name in ["uneven", "full", "missing", "negativeB", "precision", "negativeX", "matrix64", "matrix100",
                     "raw1000", "raw4096", "multilineNotes", "multilineComponents", "ties100", "ties256"]:
            page = browser.new_page(accept_downloads=True)
            page.goto(args.url + "#" + name, wait_until="networkidle")
            reference = page.locator("article.eng-report").evaluate("""article => ({
              id: article.dataset.reportId, tables: Array.from(article.querySelectorAll('table'), t => ({
                name: t.caption.textContent, rows: Array.from(t.rows, r => Array.from(r.cells,c => c.textContent))
              }))
            })""")
            if name in ("ties100", "ties256"):
                check_ties(reference["tables"], int(name.removeprefix("ties")))
            if name in ("raw1000", "raw4096"):
                size = int(name.removeprefix("raw"))
                assert page.locator(".eng-raw").all_text_contents().count("12.5".ljust(size, "0")) == 1
            if name in ("multilineNotes", "multilineComponents"):
                key = "notes" if name == "multilineNotes" else "components"
                reference["longText"] = "\n".join(f"Строка {i:03} · синтетическое описание {key}" for i in range(1, 241))
            outbound = []
            page.on("request", lambda req: outbound.append(req.url))
            with page.expect_download(timeout=90000) as download:
                page.get_by_role("button", name="Скачать отчёт PDF").click()
            output = args.directory / (name + ".pdf")
            download.value.save_as(output)
            assert not outbound, outbound
            compare(output, reference)
            page.close()
        browser.close()


if __name__ == "__main__":
    main()
