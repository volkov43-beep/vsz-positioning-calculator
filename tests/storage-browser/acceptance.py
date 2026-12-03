"""Independent storage acceptance in real browsers. Synthetic data only; no React state access."""

import argparse
from decimal import Decimal
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import fitz
from playwright.sync_api import expect, sync_playwright

from exchange import SUFFIX, active_fields, digest, enter, field_values, fix_pdf, issue_download
from scenarios import (
    Browser,
    button,
    calculate,
    db,
    expand,
    historical,
    label,
    metadata,
    nav,
    new_page,
    open_record,
    raw_field,
    save,
    snap,
    static_site,
)


def save_json(file, data):
    file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def independent_rows(page, trial):
    assert active_fields(page) == field_values(trial)
    rows = page.locator("input[id$='-targetMm']").evaluate_all("rows => rows.map(x=>[x.id,x.value])")
    assert rows == [[r["positionId"] + "-targetMm", r["targetMm"]] for r in trial["inputs"]["positions"]]


def current_off(page):
    nav(page, "Отчёт")
    expect(page.get_by_role("heading", name="Нет актуального результата")).to_be_visible()
    assert button(page, "Скачать отчёт PDF").count() == 0
    nav(page, "Испытание")


def protected(page, trial):
    independent_rows(page, trial)
    expect(page.locator("#axis")).to_have_attribute("readonly", "")
    for group, keys in (
        ("machine", ("serial", "model", "scale")),
        ("instrument", ("instrumentId", "components", "sign")),
    ):
        metadata(page, group)
        for key in keys:
            field = page.locator("#meta-" + key)
            expect(field).to_have_attribute("readonly", "")
            assert field.input_value()
    first = trial["inputs"]["positions"][0]
    target = page.locator("#" + first["positionId"] + "-targetMm")
    target.fill("731.125")
    target.press("Enter")
    expect(target).to_have_value(first["targetMm"])
    button(page, "Удалить " + first["positionId"]).click()
    expect(page.locator("#position-block-message")).to_contain_text("Удаление заблокировано")
    expand(page.locator("details.plan-fold").first)
    page.locator("#plan-system").fill("Другая учебная система")
    button(page, "Предложить координаты").click()
    expect(button(page, "Применить план")).to_be_disabled()
    independent_rows(page, trial)


def watch(page, events):
    page.on(
        "request",
        lambda req: events["http"].append(req.url) if req.url.startswith(("http:", "https:")) else None,
    )
    page.on("console", lambda msg: events["console"].append(msg.text))
    page.on("pageerror", lambda error: events["errors"].append(str(error)))


def inspect_pdf(path, text):
    with fitz.open(path) as document:
        content = "\n".join(page.get_text() for page in document)
        assert text in content
        return len(document)


def engineer(b, pw, args, tmp, url):
    title = "Синтетика 04Г · ось X"
    c = b.start(tmp / "engineer")
    p = new_page(c, url)
    events = {"http": [], "console": [], "errors": []}
    watch(p, events)
    button(p, "Новый расчёт").click()
    label(p, title)
    p.locator("#meta-number").fill("QA-X-1500")
    p.locator("#meta-operator").fill("Учебный исполнитель")
    metadata(p, "machine")
    for key, val in {"model": "Модель учебная", "serial": "QA-SYN-1500", "scale": "Шкала X"}.items():
        p.locator("#meta-" + key).fill(val)
    p.locator("#axis").fill("X")
    p.locator("#fullTravelMm").fill("1500")
    expand(p.locator("details.plan-fold").first)
    for key, val in {
        "source": "Синтетический паспорт QA",
        "system": "Учебная X",
        "positive": "Вправо",
        "start": "0",
        "end": "1500",
        "left": "40",
        "right": "1460",
    }.items():
        p.locator("#plan-" + key).fill(val)
    p.locator("#plan-choice").select_option("free")
    p.locator("#plan-confirm").check()
    expect(p.locator(".plan-recommend")).to_contain_text("не менее 8 позиций")
    button(p, "Предложить координаты").click()
    expect(button(p, "Применить план")).to_be_enabled()
    snap(p, args.output, "plan-1500", p.locator("#plan-preview-title"))
    button(p, "Применить план").click()
    targets = p.locator("input[id$='-targetMm']")
    expect(targets).to_have_count(8)
    coords = targets.evaluate_all("xs=>xs.map(x=>x.value)")
    intervals = [Decimal(r) - Decimal(l) for l, r in zip(coords, coords[1:])]
    assert len(set(intervals)) > 1
    metadata(p, "instrument")
    for key, value in {
        "instrumentId": "QA-I-008",
        "components": "Учебный отражатель №8",
        "sign": "Плюс по X",
    }.items():
        p.locator("#meta-" + key).fill(value)
    metadata(p, "environment")
    button(p, "Добавить точку температуры").click()
    for i, value in enumerate(("Учебный стол", "20,50", "21.00")):
        p.locator(".meta-temperatures input").nth(i).fill(value)
    fields = p.locator("input[id*='-raw-']")
    ids = fields.evaluate_all("xs=>xs.map(x=>x.id)")
    assert len(ids) == len(set(ids)) == 80
    values = {key: str(i - 41) + (",00" if i % 2 else ".0") for i, key in enumerate(ids)}
    for key, val in values.items():
        p.locator("#" + key).fill(val)
    assert active_fields(p) == values
    metrics = calculate(p)
    run1, report1, pages1 = fix_pdf(p, tmp / "engineer-1.pdf")
    assert inspect_pdf(tmp / "engineer-1.pdf", "QA-X-1500") == pages1
    report = p.locator("article[data-report-id]")
    expect(report.locator("svg.plot[role=img]")).to_have_count(3)
    assert report.locator("table caption").count() >= 5
    snap(p, args.output, "report-1500", report)
    save(p)
    first = db(p, title)["value"]
    assert first["runs"][0]["inputDigest"] == digest(first["trial"]["inputs"])
    assert field_values(first["trial"]) == values
    assert url == p.url and not events["http"]
    p.close()
    p = new_page(c, url)
    watch(p, events)
    open_record(p, title)
    current_off(p)
    independent_rows(p, first["trial"])
    hist = historical(p)
    expand(hist.locator("[data-run-id='" + run1 + "']"))
    button(hist, "Открыть исторический отчёт").click()
    expect(p.locator(".historical-report article")).to_have_attribute("data-report-id", report1)
    fresh = calculate(p)
    assert fresh == metrics
    run2, report2, pages2 = fix_pdf(p, tmp / "engineer-2.pdf")
    assert run2 != run1 and report2 != report1
    # Native print entry point and the actual print stylesheet/output are tested separately.
    p.evaluate("() => {window.qaPrintCalls=0; window.print=()=>window.qaPrintCalls++}")
    button(p, "Распечатать отчёт").click()
    p.wait_for_function("window.qaPrintCalls===1")
    p.emulate_media(media="print")
    p.pdf(path=str(tmp / "engineer-print.pdf"), prefer_css_page_size=True)
    print_pages = inspect_pdf(tmp / "engineer-print.pdf", "QA-X-1500")
    p.emulate_media(media="screen")
    save(p)
    archive = args.output / ("04-planned" + SUFFIX)
    full = issue_download(p, archive)["payload"]
    assert full == db(p, title)["value"] and full["trial"] == first["trial"]
    assert full["runs"][0] == first["runs"][0] and full["reports"][0] == first["reports"][0]
    assert all(r["inputDigest"] == digest(full["trial"]["inputs"]) for r in full["runs"])
    nav(p, "Испытание")
    protected(p, full["trial"])
    assert not events["http"] and not events["errors"]
    assert not any("QA-SYN-1500" in line or title in line for line in events["console"])
    c.close()

    # A separate process and profile for the receiving browser.
    if args.firefox:
        other = pw.firefox.launch_persistent_context(
            str(tmp / "receiver"),
            executable_path=args.firefox,
            viewport={"width": 1440, "height": 920},
            locale="ru-RU",
        )
    else:
        other = b.start(tmp / "receiver")
    p = new_page(other, url)
    watch(p, events)
    enter(p, archive)
    current_off(p)
    independent_rows(p, full["trial"])
    save(p)
    assert db(p, title)["value"] == full
    assert issue_download(p, tmp / "receiver.json")["payload"] == full
    assert calculate(p) == metrics
    run3, report3, pages3 = fix_pdf(p, tmp / "receiver.pdf")
    assert len({run1, run2, run3}) == len({report1, report2, report3}) == 3
    nav(p, "Испытание")
    protected(p, full["trial"])
    version = other.browser.version
    other.close()
    assert not events["http"] and not events["errors"]
    assert not any("QA-SYN-1500" in line or title in line for line in events["console"])
    return {
        "positionsMm": coords,
        "observations": len(values),
        "metrics": metrics,
        "inputDigest": digest(full["trial"]["inputs"]),
        "runIds": [run1, run2, run3],
        "reportIds": [report1, report2, report3],
        "pdfPages": [pages1, pages2, pages3],
        "printPages": print_pages,
        "httpAfterLoad": events["http"],
        "pageErrors": events["errors"],
        "browserReceived": ("Firefox " if args.firefox else "Chromium ") + version,
    }


def history(b, pw, args, tmp, url):
    name = "Синтетика 04Г · T06"
    profile = tmp / "history"
    c = b.start(profile)
    p = new_page(c, url)
    button(p, "Загрузить пример T06").click()
    label(p, name)
    p.locator("#meta-operator").fill("Учебный исполнитель А")
    bare = issue_download(p, args.output / ("02-t06" + SUFFIX), sources=True)["payload"]
    m1 = calculate(p)
    assert [m1[k] for k in ("B", "Bbar", "M")] == ["4", "0.8", "2"]
    first_run, first_report, _ = fix_pdf(p, tmp / "history.pdf")
    save(p)
    initial = db(p, name)["value"]
    assert bare["trial"]["inputs"] == initial["trial"]["inputs"]
    nav(p, "Испытание")
    field = raw_field(p, 3, "up", 5)
    expect(field).to_have_value("20")
    field.fill("0")
    m2 = calculate(p)
    assert list(m2.values()) == ["0"] * 12
    second_run, second_report, _ = fix_pdf(p, tmp / "zeros.pdf")
    save(p)
    second = db(p, name)["value"]
    nav(p, "Испытание")
    metadata(p, "trial")
    p.locator("#meta-operator").fill("Учебный исполнитель Б")
    third_run, third_report, _ = fix_pdf(p, tmp / "new-name.pdf")
    save(p)
    last = db(p, name)["value"]
    assert (
        last["trial"]["inputRevision"] == second["trial"]["inputRevision"]
        and last["trial"]["recordRevision"] != second["trial"]["recordRevision"]
    )
    assert first_run != second_run == third_run and len({first_report, second_report, third_report}) == 3
    assert last["runs"] == second["runs"] and last["runs"][0] == initial["runs"][0]
    assert last["reports"][:2] == second["reports"] and last["reports"][0] == initial["reports"][0]
    assert [r["reportSnapshot"]["record"]["reportMeta"]["operator"] for r in last["reports"]] == [
        "Учебный исполнитель А"
    ] * 2 + ["Учебный исполнитель Б"]
    c.close()
    c = b.start(profile)
    p = new_page(c, url)
    open_record(p, name)
    current_off(p)
    assert issue_download(p, args.output / ("03-t06-history" + SUFFIX))["payload"] == last
    snap(p, args.output, "t06-history", historical(p))
    c.close()
    return {
        "first": m1,
        "second": m2,
        "runs": [first_run, second_run],
        "reports": [first_report, second_report, third_report],
        "inputRevisions": [s["trial"]["inputRevision"] for s in (initial, second, last)],
    }


def draft(b, pw, args, tmp, url):
    name = "Синтетика 04Г · незавершённый черновик"
    profile = tmp / "draft"
    c = b.start(profile)
    p = new_page(c, url)
    button(p, "Новый расчёт").click()
    label(p, name)
    p.locator("#p02-targetMm").fill("127,000")
    values = ["0", "-0", "-0,00100", "+2.500", "abc", "1e-", " ", "0." + "0" * 4094]
    ids = []
    for n, val in enumerate(values):
        addr = "p0" + str(n // 5 + 1) + "-raw-" + ("up" if n < 5 else "down") + "-" + str(n % 5 + 1)
        ids.append(addr)
        p.locator("#" + addr).fill(val)
    save(p)
    before = db(p, name)["value"]
    p.close()
    p = new_page(c, url)
    open_record(p, name)

    def verify(page):
        independent_rows(page, before["trial"])
        for key in (ids[4], ids[5]):
            expect(page.locator("#" + key)).to_have_attribute("aria-invalid", "true")
        assert page.locator("#p01-targetMm").input_value() == ""
        assert all(active_fields(page)[key] == value for key, value in zip(ids, values))
        current_off(page)

    verify(p)
    path = args.output / ("01-draft" + SUFFIX)
    assert issue_download(p, path)["payload"] == before
    c.close()
    c = b.start(tmp / "draft-other")
    p = new_page(c, url)
    enter(p, path)
    verify(p)
    save(p)
    assert db(p, name)["value"] == before
    c.close()
    return {
        "addressLengths": dict(zip(ids, map(len, values))),
        "emptyCoordinates": sum(not r["targetMm"] for r in before["trial"]["inputs"]["positions"]),
        "inputDigest": digest(before["trial"]["inputs"]),
        "exact": True,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--firefox")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("case", choices=("engineer", "history", "draft"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as directory, static_site(args.site.resolve()) as url, sync_playwright() as pw:
        data = {"engineer": engineer, "history": history, "draft": draft}[args.case](
            Browser(pw, args), pw, args, Path(directory), url
        )
        save_json(args.output / (args.case + ".json"), data)
        print(args.case, "PASS", flush=True)


if __name__ == "__main__":
    main()
