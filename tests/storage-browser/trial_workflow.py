"""UX-01. Test production builds on one origin, with isolated real Chromium profiles."""
import argparse
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from exchange import OPEN, checked, enter, issue_download, pick, preview
from scenarios import (Browser, button, calculate, db, label, metadata, nav, new_page,
                       raw_field, record, save, snap, static_site, stores)

ROOT = Path(__file__).resolve().parents[2]
TITLE = "СФ676 — проверка оси X после обслуживания"
NOTES = "Контроль после регулировки направляющих."
FILE = ROOT / "docs/meeting-04/exchange-examples/partial.vsz-trial.json"
TERMS = re.compile(r"\b(?:JSON|trialId|recordRevision|runId|inputDigest|SHA-256|FILE_[A-Z_]+|SAVE_[A-Z_]+)\b", re.I)


def name_dialog(page):
    return page.get_by_role("dialog", name="Сохранение испытания", exact=True)


def name_trial(page, title, notes=None):
    d = name_dialog(page)
    name = d.get_by_role("textbox", name="Название испытания")
    name.fill(title)
    if notes is not None:
        d.get_by_role("textbox", name=re.compile("Краткое описание")).fill(notes)
    button(d, "Сохранить испытание").click()


def clean_ui(scope):
    visible = scope.aria_snapshot()
    assert not TERMS.search(visible), TERMS.search(visible)


def layout(p):
    assert p.evaluate("document.documentElement.scrollWidth === innerWidth")


def standard(b, args, tmp, url):
    profile = tmp / "normal"
    c = b.start(profile)
    p = new_page(c, url)
    button(p, "Новый расчёт").click()
    metadata(p, "machine")
    for key, value in [("model", "СФ676"), ("serial", "С-676-01"), ("inventory", "И-012")]:
        p.locator("#meta-" + key).fill(value)
    metadata(p, "trial")
    p.locator("#meta-date").fill("2026-12-04")
    raw_field(p, 1, "up", 1).fill("1e-")
    auto = p.get_by_role("checkbox", name="Автоматически сохранять изменения")
    expect(auto).to_be_disabled()
    emergency = issue_download(p, tmp / "draft.vsz-trial.json", screenshot=args.output)["payload"]
    assert not emergency["trial"]["reportMeta"].get("title") and not stores(p)["snapshots"]
    save_button = button(p, "Сохранить испытание")
    for width in (1440, 390, 360, 320):
        p.set_viewport_size({"width": width, "height": 900})
        layout(p)
        save_button.focus()
        save_button.press("Enter")
        d = name_dialog(p)
        name = d.get_by_role("textbox", name="Название испытания")
        expect(name).to_be_focused()
        clean_ui(d)
        for invalid in ("", "   "):
            name.fill(invalid)
            name.press("Enter")
            expect(d.get_by_role("alert")).to_have_text("Введите название испытания.")
            expect(name).to_be_focused()
        name.fill(TITLE)
        name.press("Tab")
        expect(d.locator("textarea")).to_be_focused()
        p.keyboard.press("Tab")
        expect(button(d, "Отмена")).to_be_focused()
        p.keyboard.press("Tab")
        expect(button(d, "Сохранить испытание")).to_be_focused()
        layout(p)
        assert d.evaluate("e=>e.scrollWidth===e.clientWidth")
        if width == 320:
            d.locator("textarea").fill(NOTES)
            snap(p, args.output, "name-320", d)
        p.keyboard.press("Escape")
        expect(d).to_have_count(0)
        expect(save_button).to_be_focused()
        assert not stores(p)["snapshots"]
    p.set_viewport_size({"width": 1440, "height": 900})
    save_button.click()
    name_trial(p, TITLE, NOTES)
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    original = db(p, TITLE)
    assert original["value"]["trial"]["inputs"] == emergency["trial"]["inputs"]
    assert original["value"]["trial"]["reportMeta"]["notes"] == NOTES
    expect(auto).to_be_enabled()
    save(p)
    assert db(p, TITLE) == original
    c.close()
    c = b.start(profile)
    p = new_page(c, url)
    last = p.locator(".last-trial")
    expect(last.get_by_role("heading")).to_have_text(TITLE)
    for text in ["СФ676", "Ось X", "04.12.2026"]:
        expect(last).to_contain_text(text)
    assert last.locator("p time").get_attribute("datetime") == stores(p)["heads"][0]["savedAt"]
    snap(p, args.output, "home", last)
    button(last, "Продолжить испытание").click()
    expect(raw_field(p, 1, "up", 1)).to_have_value("1e-")
    expect(p.locator("h1")).to_have_text(TITLE)
    clean_ui(p.locator("main"))
    nav(p, "Мои испытания")
    row = record(p, TITLE)
    for text in ["СФ676", "С-676-01", "И-012", "04.12.2026", "1 из 50", NOTES]:
        expect(row).to_contain_text(text)
    snap(p, args.output, "catalogue", row)
    for width in (390, 360, 320):
        p.set_viewport_size({"width": width, "height": 900})
        layout(p)
        if width == 390:
            snap(p, args.output, "catalogue-390", row)
        button(row, "Открыть").focus()
        button(row, "Открыть").press("Enter")
        expect(p.locator("h1")).to_have_text(TITLE)
        layout(p)
        nav(p, "Мои испытания")
    c.close()


def report_and_conflict(b, args, tmp, url):
    c = b.start(tmp / "reports")
    p = new_page(c, url)
    button(p, "Загрузить пример T06").click()
    values = calculate(p)
    assert [values[k] for k in ("B", "Bbar", "M")] == ["4", "0.8", "2"]
    button(p, "Сохранить испытание").click()
    expect(name_dialog(p)).to_be_visible()
    name_dialog(p).press("Escape")
    clean_ui(p.locator("main"))
    for width in (390, 360, 320, 1440):
        p.set_viewport_size({"width": width, "height": 900})
        layout(p)
        report_button = button(p, "Перейти к отчёту")
        report_button.focus()
        report_button.press("Enter")
        expect(p.locator(".report-output article")).to_be_visible()
        layout(p)
        if width != 1440:
            nav(p, "Результаты")
    expect(p.locator(".report-output article")).to_be_visible()
    clean_ui(p.locator("main"))
    p.emulate_media(media="print")
    expect(p.get_by_text("Редакция / SHA-256", exact=True)).to_be_visible()
    expect(p.locator(".trial-workflow .local-save")).to_be_hidden()
    expect(p.locator(".trial-workflow .file-exchange")).to_be_hidden()
    p.emulate_media(media="screen")
    p.get_by_role("checkbox", name="Показать служебные идентификаторы и версии").check()
    expect(p.get_by_text("Редакция / SHA-256", exact=True)).to_be_visible()
    button(p, "Сохранить испытание").click()
    name_trial(p, TITLE, NOTES)
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    snap(p, args.output, "report-actions", p.locator(".report-output .paper-controls").first)
    old = db(p, TITLE)["value"]
    assert len(old["runs"]) == len(old["reports"]) == 1
    assert old["reports"][0]["reportSnapshot"]["record"]["reportMeta"]["title"] == TITLE
    nav(p, "Испытание")
    renamed = TITLE + " · контроль"
    label(p, renamed)
    save(p)
    after = db(p, renamed)["value"]
    for field in ["trialId", "inputRevision", "inputs"]:
        assert after["trial"][field] == old["trial"][field]
    assert after["trial"]["recordRevision"] != old["trial"]["recordRevision"]
    assert after["runs"] == old["runs"] and after["reports"] == old["reports"]
    nav(p, "Результаты")
    expect(p.locator("h1")).to_contain_text(renamed)
    expect(p.locator(".output-current")).to_be_visible()
    snap(p, args.output, "results-actions", p.locator(".trial-workflow"))
    second = new_page(c, url)
    button(second, "Продолжить испытание").click()
    nav(p, "Испытание")
    raw_field(p, 3, "up", 5).fill("0")
    zeros = calculate(p)
    assert len(zeros) == 12 and all(v == "0" for v in zeros.values())
    save(p)
    winner = db(p, renamed)
    raw_field(second, 3, "up", 5).fill("16")
    button(second, "Сохранить испытание").click()
    expect(second.locator(".local-save-status")).to_have_attribute("data-state", "conflict")
    assert db(second, renamed) == winner
    expect(raw_field(second, 3, "up", 5)).to_have_value("16")
    emergency = issue_download(second, tmp / "conflict.vsz-trial.json")["payload"]
    assert emergency["trial"]["inputs"]["positions"][2]["observations"]["up"][4]["raw"] == "16"
    label(second, " ")
    button(second, "Создать копию моих правок").click()
    name_trial(second, "Копия конфликтной вкладки")
    expect(second.get_by_text(re.compile("Копия исходных данных сохранена"))).to_be_visible()
    copy = db(second, "Копия конфликтной вкладки")["value"]
    assert copy["trial"]["inputs"] == emergency["trial"]["inputs"] and not copy["runs"]
    assert db(second, renamed) == winner
    c.close()


def transitions(b, args, tmp, url):
    c = b.start(tmp / "transitions")
    p = new_page(c, url)
    button(p, "Новый расчёт").click()
    raw_field(p, 1, "up", 1).fill("7,5")
    for cancel in (True, False):
        nav(p, "Начало")
        button(p.get_by_role("dialog"), "Сохранить и продолжить").click()
        if cancel:
            button(name_dialog(p), "Отмена").click()
            expect(p.locator("dialog[open]")).to_have_count(0)
            expect(raw_field(p, 1, "up", 1)).to_have_value("7,5")
            assert not stores(p)["snapshots"]
        else:
            name_trial(p, "Перед переходом")
            expect(p.locator("#home-title")).to_be_visible()
            assert db(p, "Перед переходом")
    button(p, "Новый расчёт").click()
    raw_field(p, 2, "up", 2).fill("9,5")
    for cancel in (True, False):
        d = preview(p, FILE)
        clean_ui(d)
        button(d, OPEN).click()
        button(p.get_by_role("dialog"), "Сохранить локально и продолжить").click()
        if cancel:
            name_dialog(p).press("Escape")
            expect(p.locator("dialog[open]")).to_have_count(0)
            expect(raw_field(p, 2, "up", 2)).to_have_value("9,5")
        else:
            name_trial(p, "Перед открытием файла")
            expect(p.locator("dialog[open]")).to_have_count(0)
            assert db(p, "Перед открытием файла")["value"]["trial"]["inputs"]["positions"][1]["observations"]["up"][1]["raw"] == "9,5"
            exported = issue_download(p, tmp / "imported.vsz-trial.json")["payload"]
            assert exported == checked(FILE)["payload"]
    label(p, "Проверка контрольной суммы")
    broken = ROOT / "docs/meeting-04/exchange-examples/negative/changed-raw-old-hash.vsz-trial.json"
    pick(p, broken)
    expect(p.get_by_role("alert")).to_contain_text("Контрольная сумма не совпадает")
    clean_ui(p.get_by_role("dialog"))
    snap(p, args.output, "file-integrity", p.get_by_role("dialog"))
    c.close()


def file_to_results(b, tmp, url):
    c = b.start(tmp / "file-to-results")
    p = new_page(c, url)
    button(p, "Загрузить пример T06").click()
    path = tmp / "unnamed.vsz-trial.json"
    data = issue_download(p, path)["payload"]
    assert not data["trial"]["reportMeta"].get("title") and not stores(p)["snapshots"]
    c.close()
    c = b.start(tmp / "receiver")
    p = new_page(c, url)
    enter(p, path)
    calculate(p)
    clean_ui(p.locator("main"))
    button(p, "Сохранить испытание").click()
    name_trial(p, "Именование в результатах")
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    result = db(p, "Именование в результатах")["value"]
    assert result["trial"]["trialId"] == data["trial"]["trialId"] and result["trial"]["inputs"] == data["trial"]["inputs"]
    assert len(result["runs"]) == 1
    c.close()


def failed_write(b, tmp, url):
    c = b.start(tmp / "abort")
    p = new_page(c, url)
    button(p, "Новый расчёт").click()
    raw_field(p, 1, "up", 1).fill("-0,5")
    before = stores(p)
    p.evaluate("""() => {const orig=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args){const r=orig.apply(this,args);
      if(this.name==='snapshots'){IDBObjectStore.prototype.put=orig;
      r.addEventListener('success',()=>this.transaction.abort())}return r}}""")
    button(p, "Сохранить испытание").click()
    name_trial(p, "После отказа записи")
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "error")
    assert not p.locator(".local-save-status time").count() and stores(p) == before
    expect(raw_field(p, 1, "up", 1)).to_have_value("-0,5")
    button(p, "Повторить сохранение").click()
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    assert db(p, "После отказа записи")
    c.close()


def legacy(b, tmp, url, old_url):
    c = b.start(tmp / "legacy")
    p = new_page(c, old_url)
    button(p, "Загрузить пример T06").click()
    metadata(p, "trial")
    p.locator("#meta-number").fill("Протокол 117")
    p.locator("#meta-notes").fill("Старая запись")
    calculate(p)
    nav(p, "Отчёт")
    expect(p.locator(".report-output article")).to_be_visible()
    save(p)
    original = stores(p)
    old_title = original["heads"][0]["title"]
    assert old_title == "Протокол 117" and "notes" not in original["heads"][0]
    p.goto(url)
    nav(p, "Мои испытания")
    row = record(p, "Испытание без названия")
    expect(row).to_contain_text("Старая запись")
    assert stores(p) == original
    button(row, "Создать копию").click()
    name_dialog(p).press("Escape")
    assert stores(p) == original
    button(row, "Создать копию").click()
    name_trial(p, "Копия архивного испытания")
    expect(record(p, "Копия архивного испытания")).to_be_visible()
    button(row, "Открыть").click()
    expect(p.locator(".trial-history summary").first).to_contain_text("Отчётов 1")
    button(p, "Сохранить испытание").click()
    name_trial(p, "Архивное испытание")
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    old = json.loads(original["snapshots"][0]["payloadJson"])
    new = db(p, "Архивное испытание")["value"]
    for key in ["trialId", "inputs", "inputRevision"]:
        assert new["trial"][key] == old["trial"][key]
    assert new["runs"] == old["runs"] and new["reports"] == old["reports"]
    assert new["trial"]["reportMeta"]["notes"] == "Старая запись"
    c.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", default="/usr/bin/chromium")
    parser.add_argument("--build", type=Path, default=ROOT / "dist")
    parser.add_argument("--baseline-build", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "docs/ux-01/screenshots")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as temp, sync_playwright() as pw:
        tmp = Path(temp)
        site = tmp / "site"
        site.mkdir()
        for directory, target in [("current", args.build), ("baseline", args.baseline_build)]:
            assert (target / "index.html").is_file(), target
            (site / directory).symlink_to(target.resolve(), target_is_directory=True)
        browser = Browser(pw, args)
        with static_site(site) as base:
            url = base + "current/"
            for scenario in [standard, report_and_conflict, transitions]:
                scenario(browser, args, tmp, url)
                print(scenario.__name__, "PASS", flush=True)
            file_to_results(browser, tmp, url)
            failed_write(browser, tmp, url)
            legacy(browser, tmp, url, base + "baseline/")
            assert not browser.errors, browser.errors
            print("file_to_results, failed_write, legacy PASS; no page errors", flush=True)
