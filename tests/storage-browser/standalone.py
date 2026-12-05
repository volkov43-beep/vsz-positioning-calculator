"""Verify the standalone HTML on file:// with a disposable persistent Chromium profile.

Build with npm run build:demo. Run with Python Playwright and PyMuPDF:
python tests/storage-browser/standalone.py dist/VSZ-calculator-07D3.html /tmp/offline-evidence.json
Use --browser PATH to select a Chromium executable.
"""
import argparse
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf
from playwright.sync_api import sync_playwright
from scenarios import complete_report_fields


def button(page, label):
    return page.get_by_role("button", name=label, exact=True)


def calculate(page):
    button(page, "Рассчитать").click()
    values = {}
    for key in ("B", "Bbar", "M"):
        field = page.locator(f'[data-metric="{key}"]').first
        field.wait_for()
        values[key] = field.get_attribute("value")
    assert values == {"B": "4", "Bbar": "0.8", "M": "2"}
    return values


def download(page, destination):
    with page.expect_download(timeout=60000) as event:
        button(page, "Скачать отчёт PDF").click()
    event.value.save_as(destination)
    with pymupdf.open(destination) as pdf:
        text = "\n".join(sheet.get_text() for sheet in pdf)
        for label in ("Синтетические", "p03", "SHA-256"):
            assert label in text, label
        return {
            "pages": len(pdf),
            "bytes": destination.stat().st_size,
            "sha256": hashlib.sha256(destination.read_bytes()).hexdigest(),
        }


def verify(args, directory, chromium):
    options = {"accept_downloads": True, "viewport": {"width": 1440, "height": 960}}
    if args.browser:
        options["executable_path"] = args.browser
    profile = directory / "profile"
    checked = {"scheme": "file:", "htmlSha256": hashlib.sha256(args.html.read_bytes()).hexdigest()}
    errors, network = [], []

    def open_file(context):
        page = context.pages[0]
        page.set_default_timeout(15000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: network.append(request.url)
                if request.url.startswith(("https:", "http:")) else None)
        page.goto(args.html.resolve().as_uri())
        button(page, "Загрузить пример T06").wait_for()
        return page

    # Closing each persistent context terminates its browser process.
    with chromium.launch_persistent_context(profile, **options) as context:
        page = open_file(context)
        checked["browser"] = page.evaluate("navigator.userAgent")
        checked["secureContext"] = page.evaluate("isSecureContext")
        button(page, "Загрузить пример T06").click()
        complete_report_fields(page)
        checked["initialMetrics"] = calculate(page)
        button(page, "Перейти к отчёту").click()
        button(page, "Зафиксировать снимок отчёта").click()
        checked["pdf"] = download(page, directory / "synthetic.pdf")
        button(page, "Сохранить испытание").click()
        naming = page.get_by_role("dialog", name="Сохранение испытания")
        naming.get_by_role("textbox", name="Название испытания").fill("Автономная проверка T06")
        button(naming, "Сохранить испытание").click()
        page.locator('.local-save-status[data-state="saved"]').wait_for()
        checked["savedAt"] = page.locator(".local-save-status time").get_attribute("datetime")
        assert checked["savedAt"]

    with chromium.launch_persistent_context(profile, **options) as context:
        page = open_file(context)
        button(page, "Продолжить испытание").click()
        checked["rawAfterRestart"] = page.locator("#p03-raw-up-5").input_value()
        assert checked["rawAfterRestart"] == "20"
        page.locator(".trial-history > summary").click()
        page.locator(".history-run > summary").click()
        assert page.locator('[data-history-metric="B"]').get_attribute("value") == "4"
        issued = page.locator(".history-report-entry").filter(has_text="Выдачи (1)")
        button(issued, "Открыть исторический отчёт").click()
        saved = page.locator(".historical-report article")
        saved.wait_for()
        assert page.get_by_text("Выдачи (1)", exact=True).is_visible()
        checked["historicalRun"] = saved.get_attribute("data-run")
        checked["historyLayout"] = []
        for width, font_percent in [(390, 100), (360, 100), (320, 100), (320, 200)]:
            page.set_viewport_size({"width": width, "height": 844})
            page.evaluate("percent => document.documentElement.style.fontSize = percent + '%'", font_percent)
            extent = page.evaluate("document.documentElement.scrollWidth")
            assert extent == width and saved.is_visible()
            checked["historyLayout"].append({"width": width, "textPercent": font_percent, "documentWidth": extent})
        page.set_viewport_size(options["viewport"])
        page.evaluate("document.documentElement.style.fontSize = ''")
        button(page, "Результаты").click()
        assert page.get_by_role("heading", name="Нет актуального результата").is_visible()
        button(page, "К измерениям").click()
        checked["recalculatedMetrics"] = calculate(page)
        button(page, "Перейти к отчёту").click()
        checked["newRun"] = page.locator(".report-output article").get_attribute("data-run")
        assert checked["newRun"] and checked["newRun"] != checked["historicalRun"]

    with chromium.launch_persistent_context(profile, **options) as context:
        context.add_init_script("""Object.defineProperty(window, 'indexedDB', {
          get() { throw new DOMException('Synthetic local storage denial', 'SecurityError'); }
        });""")
        page = open_file(context)
        button(page, "Загрузить пример T06").click()
        complete_report_fields(page)
        checked["deniedMetrics"] = calculate(page)
        button(page, "Сохранить испытание").click()
        naming = page.get_by_role("dialog", name="Сохранение испытания")
        naming.get_by_role("textbox", name="Название испытания").fill("Автономная проверка T06")
        button(naming, "Сохранить испытание").click()
        status = page.locator('.local-save-status[data-state="unavailable"]')
        status.wait_for()
        checked["onDeniedAccess"] = status.inner_text()
        button(page, "Перейти к отчёту").click()
        checked["deniedPdf"] = download(page, directory / "synthetic-without-indexeddb.pdf")

    assert not errors, errors
    assert not network, network
    return {**checked, "pageErrors": errors, "httpRequests": network}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--browser")
    args = parser.parse_args()
    with TemporaryDirectory() as temp, sync_playwright() as playwright:
        data = verify(args, Path(temp), playwright.chromium)
    args.evidence.parent.mkdir(parents=True, exist_ok=True)
    args.evidence.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
