"""Read-only browser and PDF acceptance for the synthetic cases in this directory.

Start Vite locally, then run with a loopback URL ending in tests/report-pdf/index.html
and a destination directory. Requires Playwright Chromium and PyMuPDF.
"""
import argparse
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
    with pymupdf.open(pdf) as document:
        for page in document:
            assert abs(page.rect.width - 841.89) < 0.1 and abs(page.rect.height - 595.28) < 0.1
            text = page.get_text()
            assert expected["id"] in text and "Демонстрационный расчёт" in text
            bands = defaultdict(list)
            for drawing in page.get_drawings():
                shapes = drawing["items"]
                if drawing["type"] == "f" and len(shapes) == 1 and shapes[0][0] == "re":
                    rect = shapes[0][1]
                    if rect.width > 20 and rect.height > 6:
                        bands[round(rect.y0, 1)].append(rect)
            table, header = None, False
            text_page = page.get_textpage()
            for _, rectangles in sorted(bands.items()):
                cells = [page.get_textbox(rect, textpage=text_page) for rect in sorted(rectangles, key=lambda r: r.x0)]
                if len(cells) == 1 and cells[0] in tables:
                    table, header = cells[0], True
                elif table and len(cells) == len(tables[table][0]):
                    row = 0 if header else offsets[table] + 1
                    assert list(map(compact, cells)) == list(map(compact, tables[table][row])), (pdf, page.number + 1, table, row)
                    if not header:
                        offsets[table] = row
                    header = False
        assert all(offsets[name] == len(rows) - 1 for name, rows in tables.items())
        print(pdf.name, len(document), "pages", sum(offsets.values()), "verified rows")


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
        for name in ["uneven", "full", "missing", "negativeB", "precision", "negativeX", "matrix64", "matrix100"]:
            page = browser.new_page(accept_downloads=True)
            page.goto(args.url + "#" + name, wait_until="networkidle")
            reference = page.locator("article.eng-report").evaluate("""article => ({
              id: article.dataset.reportId, tables: Array.from(article.querySelectorAll('table'), t => ({
                name: t.caption.textContent, rows: Array.from(t.rows, r => Array.from(r.cells,c => c.textContent))
              }))
            })""")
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
