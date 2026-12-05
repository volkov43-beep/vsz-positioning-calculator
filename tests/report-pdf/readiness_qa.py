"""Exercise UX-02 through the running application. All files and equipment are synthetic."""
import argparse
import hashlib
import io
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf
from PIL import Image
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
TITLE = "Контроль оси X · T06"
DATE = "2024-02-29"
MODEL = "СФ676-УЧ"
SERIAL = "00-А/017"
INVENTORY = "ИНВ-0004"
LEGACY = ROOT / "docs/meeting-04/acceptance-examples/03-t06-history.vsz-trial.json"
ACTIONS = ["Скачать отчёт PDF", "Предпросмотр PDF", "Распечатать отчёт"]


def button(page, text):
    return page.get_by_role("button", name=text, exact=True)


def nav(page, name):
    button(page.get_by_role("navigation"), name).click()


def basic(page, key):
    return page.locator("#meta-" + key)


def bind(page, key, value):
    field = basic(page, key)
    field.fill(value)
    button(field.locator(".."), "Записать для этого же объекта").click()
    expect(field).to_have_attribute("readonly", "")
    expect(field).to_have_value(value)


def calculate(page):
    page.get_by_role("button", name=re.compile("^(Рассчитать|Пересчитать)$")).click()
    metrics = page.locator("[data-metric]")
    expect(metrics).to_have_count(12)
    return metrics.evaluate_all("xs => Object.fromEntries(xs.map(x => [x.dataset.metric,x.value]))")


def report(page):
    nav(page, "Отчёт")
    article = page.locator(".report-output article")
    expect(article).to_be_visible()
    return article


def check_state(page, count):
    expect(page.locator(".report-readiness")).to_contain_text(f"Заполнено {count} из 4")
    for label in ACTIONS:
        expect(button(page, label)).to_be_enabled()
    if count < 4:
        expect(page.locator("object[type='application/pdf']")).to_have_count(0)


def focus_missing(page, key):
    action = button(page, "Заполнить недостающие сведения")
    action.focus()
    page.keyboard.press("Enter")
    expect(basic(page, key)).to_be_focused()


def capture(page, directory, name):
    page.locator(".report-readiness").evaluate("e => e.scrollIntoView({block:'start'})")
    Image.open(io.BytesIO(page.screenshot(animations="disabled"))).save(directory / (name + ".webp"), quality=86)


def document(path, report_id, identifiers, title=TITLE):
    with pymupdf.open(path) as pdf:
        text = "\n".join(p.get_text() for p in pdf)
        for value in (title, DATE, MODEL, report_id, *identifiers, "Не использовать для приёмки станков"):
            assert value in text, (path.name, value)
        assert not re.search(r"исполнител", text, re.I)
        return len(pdf)


def download(page, path, identifiers, title=TITLE):
    article = page.locator(".report-output article")
    with page.expect_download() as event:
        button(page, ACTIONS[0]).click()
    event.value.save_as(path)
    return document(path, article.get_attribute("data-report-id"), identifiers, title)


def hold_final_digest(page):
    # Pause the real digest used by exportGate after pdfMake has completed rendering its Blob.
    page.evaluate("""() => {
      const digest = SubtleCrypto.prototype.digest;
      let count = 0;
      SubtleCrypto.prototype.digest = async function(...args) {
        const value = await digest.apply(this, args);
        if (++count === 2) {
          SubtleCrypto.prototype.digest = digest;
          await new Promise(resolve => window.releaseHandoff = resolve);
        }
        return value;
      };
    }""")


def run(browser, url, out, tmp):
    shots = out / "screenshots"
    shots.mkdir(parents=True, exist_ok=True)
    errors = []
    def open_page():
        page = browser.new_page(viewport={"width": 1440, "height": 980}, accept_downloads=True)
        page.set_default_timeout(10000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        return page

    page = open_page()
    button(page, "Загрузить пример T06").click()
    values = calculate(page)
    assert [values[k] for k in ("B", "Bbar", "M")] == ["4", "0.8", "2"]
    article = report(page)
    run_id, old_report = (article.get_attribute(k) for k in ("data-run", "data-report-id"))
    check_state(page, 0)
    expect(article.locator("[data-metric]")).to_have_count(12)
    expect(article).to_contain_text("Требует инженерного подтверждения")
    button(page, "Зафиксировать снимок отчёта").click()
    expect(button(page, "Снимок в истории испытания")).to_be_disabled()
    with pymupdf.open(stream=page.pdf(prefer_css_page_size=True), filetype="pdf") as blocked:
        text = "".join(p.get_text() for p in blocked)
        assert "заполните обязательные сведения" in text and "Исходные наблюдения" not in text

    for width in (1440, 390, 360, 320):
        page.set_viewport_size({"width": width, "height": 900})
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth"), width
        focus_missing(page, "title")
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth"), width
        expect(basic(page, "date")).to_have_value("")
        expect(basic(page, "operator")).to_have_count(0)
        report(page)
    page.set_viewport_size({"width": 1440, "height": 980})
    focus_missing(page, "title")
    basic(page, "title").fill(TITLE)
    report(page)
    focus_missing(page, "date")
    basic(page, "date").fill(DATE)
    report(page)
    check_state(page, 2)
    capture(page, shots, "incomplete-desktop")
    page.set_viewport_size({"width": 360, "height": 880})
    capture(page, shots, "incomplete-360")
    page.set_viewport_size({"width": 1440, "height": 980})
    focus_missing(page, "model")
    bind(page, "model", MODEL)
    report(page)
    check_state(page, 3)
    focus_missing(page, "serial")
    bind(page, "serial", SERIAL)
    article = report(page)
    check_state(page, 4)
    assert article.get_attribute("data-run") == run_id and article.get_attribute("data-report-id") != old_report
    download(page, tmp / "serial.pdf", [SERIAL])
    nav(page, "Испытание")
    bind(page, "inventory", INVENTORY)
    article = report(page)
    check_state(page, 4)
    capture(page, shots, "ready-desktop")
    for width in (390, 360, 320):
        page.set_viewport_size({"width": width, "height": 880})
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth"), width
        expect(button(page, ACTIONS[0])).to_be_enabled()
        if width == 320:
            capture(page, shots, "ready-320")
    page.set_viewport_size({"width": 1440, "height": 980})
    sample = out / "T06-report.pdf"
    pages = download(page, sample, [SERIAL, INVENTORY])
    button(page, ACTIONS[1]).click()
    obj = page.locator("object[type='application/pdf']")
    expect(obj).to_be_visible()
    # Headless Shell has no PDF viewer. Verify the real new-tab action and its Blob target.
    page.evaluate("""() => {
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function() {
        if (this.target === '_blank') window.qaTabTarget = this.href;
        return click.call(this);
      };
    }""")
    with page.expect_popup() as popup:
        button(page, "Открыть PDF в отдельной вкладке").click()
    assert page.evaluate("window.qaTabTarget") == obj.get_attribute("data")
    assert page.evaluate("async () => (await (await fetch(window.qaTabTarget)).text()).startsWith('%PDF-')")
    popup.value.close()
    button(page, "Закрыть предпросмотр").click()
    expect(obj).to_have_count(0)
    page.evaluate("""() => {
        const print = window.print.bind(window);
        window.print = () => { window.qaPrinted = true; print(); };
    }""")
    button(page, ACTIONS[2]).click()
    page.wait_for_function("window.qaPrinted")
    print_path = tmp / "print.pdf"
    page.pdf(path=print_path, prefer_css_page_size=True)
    print_pages = document(print_path, article.get_attribute("data-report-id"), [SERIAL, INVENTORY])
    with pymupdf.open(print_path) as pdf:
        printed = "".join(p.get_text() for p in pdf)
        assert "Исходные наблюдения" in printed and "Заполните обязательные поля" not in printed

    handed = []
    page.on("download", lambda item: handed.append(item.suggested_filename))
    hold_final_digest(page)
    button(page, ACTIONS[0]).click()
    page.wait_for_function("!!window.releaseHandoff")
    nav(page, "Испытание")
    basic(page, "title").fill("")
    page.evaluate("window.releaseHandoff()")
    report(page)
    check_state(page, 3)
    focus_missing(page, "title")
    basic(page, "title").fill(TITLE)
    basic(page, "model").focus()
    expect(basic(page, "model")).to_have_attribute("readonly", "")
    page.locator("#p03-raw-up-5").fill("0")
    nav(page, "Отчёт")
    expect(button(page, ACTIONS[0])).to_have_count(0)
    nav(page, "Испытание")
    assert list(calculate(page).values()) == ["0"] * 12
    assert not handed
    page.close()

    # The original archive contains a non-empty operator and three old report snapshots.
    page = open_page()
    page.locator("input[type=file]").set_input_files(LEGACY)
    button(page, "Открыть для редактирования").click()
    expect(basic(page, "operator")).to_have_count(0)
    page.locator(".trial-history > summary").click()
    page.locator(".history-run > summary").last.click()
    button(page, "Открыть исторический отчёт").first.click()
    expect(page.locator(".historical-report article")).to_contain_text("Учебный исполнитель А")
    assert page.locator(".historical-report [data-metric=B]").get_attribute("value") == "4"
    nav(page, "Отчёт")
    expect(button(page, ACTIONS[0])).to_have_count(0)
    nav(page, "Испытание")
    title = basic(page, "title").input_value()
    basic(page, "date").fill(DATE)
    bind(page, "model", MODEL)
    bind(page, "inventory", INVENTORY)
    calculate(page)
    article = report(page)
    check_state(page, 4)
    expect(article).not_to_contain_text("исполнитель")
    download(page, tmp / "inventory.pdf", [INVENTORY], title)
    page.pdf(path=print_path, prefer_css_page_size=True)
    document(print_path, article.get_attribute("data-report-id"), [INVENTORY], title)
    page.close()
    for area, key, invalid, target in [
        ("reportMeta", "title", "  ", "title"), ("reportMeta", "date", "", "date"),
        ("reportMeta", "date", "2023-02-29", "date"), ("machine", "model", " ", "model"),
        ("machine", "serial", "", "serial"),
    ]:
        # A synthetic envelope with a recomputed checksum exercises the normal importer with unparseable date text.
        envelope = json.loads(LEGACY.read_bytes())
        payload = envelope["payload"]
        payload["reports"], payload["runs"] = [], []
        trial = payload["trial"]
        trial["reportMeta"].update(title=TITLE, date=DATE)
        trial["machine"].update(model=MODEL, serial=SERIAL, inventory="")
        trial[area][key] = invalid
        del envelope["integrity"]
        canonical = json.dumps(envelope, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
        envelope["integrity"] = {"algorithm": "SHA-256", "digest": hashlib.sha256(canonical).hexdigest()}
        source = tmp / "incomplete.vsz-trial.json"
        source.write_text(json.dumps(envelope, ensure_ascii=False))
        page = open_page()
        page.locator("input[type=file]").set_input_files(source)
        button(page, "Открыть для редактирования").click()
        calculate(page)
        report(page)
        check_state(page, 3)
        button(page, ACTIONS[2]).click()
        expect(page.locator(".report-errors li")).to_have_count(1)
        if invalid == "2023-02-29":
            expect(page.locator(".report-errors li")).to_contain_text("проверьте дату")
            expect(page.locator(".report-readiness")).to_contain_text("Проверьте дату")
        focus_missing(page, target)
        if invalid == "2023-02-29":
            expect(basic(page, "date")).to_have_attribute("aria-invalid", "true")
            expect(page.locator("#meta-date-error")).to_contain_text(invalid)
        page.close()
    assert not errors, errors
    print(json.dumps({"browser": browser.version, "widths": [1440, 390, 360, 320], "samplePages": pages,
                      "printPages": print_pages, "sampleBytes": sample.stat().st_size, "sampleSHA256": hashlib.sha256(sample.read_bytes()).hexdigest(),
                      "sampleRun": run_id, "lateDownloads": handed, "pageErrors": errors}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument("output", type=Path)
    parser.add_argument("--chromium")
    args = parser.parse_args()
    with sync_playwright() as pw, TemporaryDirectory() as tmp:
        browser = pw.chromium.launch(executable_path=args.chromium)
        run(browser, args.url, args.output, Path(tmp))
        browser.close()
