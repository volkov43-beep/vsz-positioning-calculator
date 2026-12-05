"""Verify file handling, focus and session transitions using the production UI and independent profiles."""

import argparse
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from acceptance import current_off, independent_rows, save_json
from acceptance_transactions import hold_digest, release
from exchange import SAME, SUFFIX, checked, digest, enter, fix_pdf, issue_download, pick, preview, seal
from scenarios import (
    Browser,
    button,
    calculate,
    db,
    expand,
    historical,
    label,
    library,
    metadata,
    nav,
    new_page,
    open_record,
    raw_field,
    record,
    save,
    snap,
    static_site,
    stores,
)


def files(b, args, tmp, url):
    metadata_rows = []
    example_pdf = {}
    for path in sorted(args.files.glob("[0-9][0-9]-*" + SUFFIX)):
        env = checked(path)
        graph = env["payload"]
        trial = graph["trial"]
        c = b.start(tmp / path.stem)
        p = new_page(c, url)
        version = c.browser.version
        enter(p, path)
        current_off(p)
        independent_rows(p, trial)
        save(p)
        assert db(p, trial["reportMeta"]["title"])["value"] == graph
        identical = issue_download(p, tmp / "again.json")
        assert identical == env and (tmp / "again.json").read_bytes() == path.read_bytes()
        if path.name.startswith("02-"):
            m = calculate(p)
            assert [m[k] for k in ("B", "Bbar", "M")] == ["4", "0.8", "2"]
        if path.name.startswith("04-"):
            calculate(p)
            run, report, pages = fix_pdf(p, args.output / "planned-report.pdf")
            example_pdf = {
                "runId": run,
                "reportId": report,
                "pages": pages,
                "inputDigest": digest(trial["inputs"]),
            }
        rows = trial["inputs"]["positions"]
        obs = [item for row in rows for series in row["observations"].values() for item in series]
        metadata_rows.append(
            {
                "file": path.name,
                "format": env["formatVersion"],
                "positions": len(rows),
                "slots": len(obs),
                "entered": sum(o["raw"] not in (None, "") for o in obs),
                "runs": len(graph["runs"]),
                "reports": len(graph["reports"]),
                "bytes": path.stat().st_size,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                "inputDigest": digest(trial["inputs"]),
                "identicalBytesAfterReopen": True,
            }
        )
        c.close()
    assert len(metadata_rows) == 5
    return {"version": version, "files": metadata_rows, "samplePDF": example_pdf}


def layouts(b, args, tmp, url):
    c = b.start(tmp / "layout")
    p = new_page(c, url)
    source = args.files / ("03-t06-history" + SUFFIX)
    env = checked(source)
    title = env["payload"]["trial"]["reportMeta"]["title"]
    enter(p, source)
    save(p)
    results = {}

    def check(screen):
        measurements = []
        for width, pct in (
            (1920, 100),
            (1440, 100),
            (1024, 100),
            (768, 100),
            (390, 100),
            (360, 100),
            (320, 100),
            (320, 200),
        ):
            p.set_viewport_size({"width": width, "height": 870})
            p.evaluate("scale=>document.documentElement.style.fontSize=scale+'%'", pct)
            data = p.evaluate("""() => {const d=document.querySelector('dialog[open]');
              return {page:document.documentElement.scrollWidth,dialog:d&&d.scrollWidth,inner:d&&d.clientWidth}}""")
            assert data["page"] == width and data["dialog"] == data["inner"], (screen, width, pct, data)
            measurements.append([width, pct, data["page"]])
            if width == 390 and screen == "importConflict":
                snap(p, args.output, "mobile-conflict", p.locator(".file-conflict"))
        results[screen] = measurements
        p.set_viewport_size({"width": 1440, "height": 920})
        p.evaluate("document.documentElement.style.fontSize=''")

    check("saveAndAutosave")
    hist = historical(p)
    expand(hist.locator("[data-run-id]").first)
    button(hist, "Открыть исторический отчёт").first.click()
    check("historicalReport")
    library(p)
    check("catalogue")
    opener = button(record(p, title), "Удалить")
    opener.focus()
    p.keyboard.press("Enter")
    dialog = p.get_by_role("dialog")
    assert dialog.evaluate("d=>d.contains(document.activeElement)")
    if not button(dialog, "Отмена").evaluate("e=>e===document.activeElement"):
        assert not button(dialog, "Удалить испытание").evaluate("e=>e===document.activeElement")
        p.keyboard.press("Tab")
    expect(button(dialog, "Отмена")).to_be_focused()
    p.keyboard.press("Tab")
    expect(button(dialog, "Удалить испытание")).to_be_focused()
    p.keyboard.press("Shift+Tab")
    expect(button(dialog, "Отмена")).to_be_focused()
    check("delete")
    p.keyboard.press("Escape")
    expect(opener).to_be_focused()
    button(record(p, title), "Открыть").click()
    button(p, "Скачать файл испытания").click()
    check("export")
    p.keyboard.press("Escape")
    altered = json.loads(source.read_bytes())
    altered["payload"]["trial"]["inputRevision"] += 1
    altered["payload"]["trial"]["recordRevision"] = "qa-next-version"
    altered["payload"]["trial"]["reportMeta"]["title"] += " · другая редакция"
    path = tmp / "new-version.json"
    path.write_bytes(seal(altered))
    d = preview(p, path)
    expect(d).to_contain_text("Версии испытания расходятся")
    check("importConflict")
    p.keyboard.press("Escape")
    assert db(p, title)["value"] == env["payload"]
    path.write_bytes(b"")
    pick(p, path)
    expect(p.get_by_role("dialog").get_by_role("alert")).to_contain_text("Файл содержит неполные или несовместимые данные")
    check("fileError")
    p.keyboard.press("Escape")
    expect(button(p, "Открыть файл испытания")).to_be_focused()
    c.close()
    return results


def plan(b, args, tmp, url):
    c = b.start(tmp / "plan")
    p = new_page(c, url)
    source = args.files / ("04-planned" + SUFFIX)
    graph = checked(source)["payload"]
    title = graph["trial"]["reportMeta"]["title"]
    enter(p, source)
    save(p)
    p.get_by_label("Автоматически сохранять изменения").check()
    expand(p.locator("details.plan-fold").first)
    p.locator("#plan-right").fill("1410")
    button(p, "Предложить координаты").click()
    expect(button(p, "Применить план")).to_be_disabled()
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    saved = db(p, title)["value"]
    assert saved["trial"]["planning"]["accepted"] == graph["trial"]["planning"]["accepted"]
    assert saved["trial"]["planning"]["form"]["right"] == "1410" and not saved["trial"]["planning"].get(
        "receipt"
    )
    assert saved["trial"]["inputs"] == graph["trial"]["inputs"]
    p.close()
    p = new_page(c, url)
    open_record(p, title)
    assert not p.locator("#plan-preview-title").count()
    independent_rows(p, graph["trial"])
    expand(p.locator("details.plan-fold").first)
    expect(p.locator("#plan-right")).to_have_value("1410")
    button(p, "Предложить координаты").click()
    expect(button(p, "Применить план")).to_be_disabled()
    # Equivalent spelling is allowed on a measured row. Newly added empty rows can be edited and removed.
    first = graph["trial"]["inputs"]["positions"][0]
    target = p.locator("#" + first["positionId"] + "-targetMm")
    target.fill(first["targetMm"] + ".0000")
    target.press("Enter")
    save(p)
    now = db(p, title)["value"]["trial"]
    assert now["inputs"]["positions"][0]["targetMm"] == first["targetMm"] + ".0000"
    assert now["inputs"]["positions"][0]["observations"] == first["observations"]
    button(p, "Добавить позицию").click()
    new_target = p.locator("input[id$='-targetMm']").last
    pid = new_target.get_attribute("id").removesuffix("-targetMm")
    new_target.fill("1490.00")
    button(p, "Удалить " + pid).click()
    button(p.get_by_role("dialog"), "Подтвердить").click()
    save(p)
    assert db(p, title)["value"]["trial"]["inputs"] == now["inputs"]
    c.close()
    return {
        "workingRight": "1410",
        "acceptedRight": graph["trial"]["planning"]["accepted"]["request"]["ends"]["right"]["rawMm"],
        "rows": len(now["inputs"]["positions"]),
        "oldPreviewRestored": False,
        "equivalentSpelling": first["targetMm"] + ".0000",
    }


def races(b, args, tmp, url):
    c = b.start(tmp / "handlers")
    p = new_page(c, url)
    name = "Синтетика 04Г · обработчики"
    button(p, "Загрузить пример T06").click()
    label(p, name)
    save(p)
    original = stores(p)
    raw_field(p, 1, "up", 1).fill("3.7500")
    # Let native IDB complete; fail the subsequent head acknowledgement once.
    p.evaluate("""() => {const tx=IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction=function(names,kind,...opts){
        const db=this;
        if(kind==='readonly' && Array.isArray(names) && names.length===1 && names[0]==='heads' && window.qaCommitted){
          IDBDatabase.prototype.transaction=tx;throw new DOMException('QA lost acknowledgement','UnknownError');
        }
        const result=tx.call(db,names,kind,...opts);
        if(kind==='readwrite')result.addEventListener('complete',()=>{window.qaCommitted=true});
        return result;
      }
    }""")
    button(p, "Сохранить испытание").evaluate("b=>{b.click();b.click()}")
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "error")
    committed = stores(p)
    assert len(committed["receipts"]) == len(original["receipts"]) + 1
    button(p, "Повторить сохранение").click()
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    assert stores(p) == committed
    # The actual leave handler holds a switch until the pending save acknowledges the old trial.
    raw_field(p, 1, "up", 1).fill("7.00")
    hold_digest(p)
    button(p, "Сохранить испытание").click()
    p.wait_for_function("!!window.qaRelease")
    nav(p, "Начало")
    discard = button(p.get_by_role("dialog"), "Отказаться от несохранённых правок")
    expect(discard).to_be_disabled()
    release(p)
    expect(discard).to_be_enabled()
    discard.click()
    button(p, "Новый расчёт").click()
    label(p, "Синтетика 04Г · новый контекст")
    expect(raw_field(p, 1, "up", 1)).to_have_value("")
    assert db(p, name)["value"]["trial"]["inputs"]["positions"][0]["observations"]["up"][0]["raw"] == "7.00"
    # Modal export receives a real input event accepted by the active form after the worker starts.
    metadata(p, "trial")
    p.evaluate("""() => {const post=Worker.prototype.postMessage;Worker.prototype.postMessage=function(m,...rest){
      if(m.action==='write'){Worker.prototype.postMessage=post;window.qaPost=()=>post.call(this,m,...rest)}
      else post.call(this,m,...rest)}}""")
    downloads = []
    p.on("download", lambda item: downloads.append(item.suggested_filename))
    button(p, "Скачать файл испытания").click()
    d = p.get_by_role("dialog")
    button(d, "Скачать файл испытания").click()
    p.wait_for_function("!!window.qaPost")
    p.locator(
        "#meta-organization"
    ).evaluate("""el=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Учебный Б');
      el.dispatchEvent(new Event('input',{bubbles:true}))}""")
    p.evaluate("window.qaPost()")
    expect(d.get_by_role("alert")).to_contain_text("изменилась")
    assert not downloads
    p.keyboard.press("Escape")
    # Cancel an actual file read while the worker's input message is queued.
    p.evaluate("""() => {const post=Worker.prototype.postMessage;Worker.prototype.postMessage=function(m,...rest){
       if(m.action==='read'){Worker.prototype.postMessage=post;window.qaReadWorker=this}
       else post.call(this,m,...rest)}}""")
    pick(p, args.files / ("01-draft" + SUFFIX))
    p.wait_for_function("!!window.qaReadWorker")
    p.keyboard.press("Escape")
    expect(p.get_by_role("dialog")).to_have_count(0)
    save(p)
    local = db(p, "Синтетика 04Г · новый контекст")
    assert local["value"]["trial"]["reportMeta"]["organization"] == "Учебный Б"
    # Delay the read of a different catalogue entry. While the real read is in flight,
    # navigation and another catalogue action must not win a second installation.
    library(p)
    hold_digest(p)
    button(record(p, name), "Открыть").click()
    p.wait_for_function("!!window.qaRelease")
    expect(button(record(p, "Синтетика 04Г · новый контекст"), "Открыть")).to_be_disabled()
    expect(button(p.get_by_role("navigation"), "Начало")).to_be_disabled()
    expect(record(p, name)).to_be_visible()
    release(p)
    expect(raw_field(p, 1, "up", 1)).to_have_value("7.00")
    assert db(p, "Синтетика 04Г · новый контекст") == local
    c.close()
    return {
        "doubleClickReceipts": 1,
        "retryAdditionalReceipts": 0,
        "savedBeforeSwitch": "7.00",
        "metadataWhileExport": "stale download suppressed",
        "lateRead": "overlapping selection locked",
    }


def receiving(b, args, tmp, url):
    source = args.files / ("04-planned" + SUFFIX)
    whole = checked(source)["payload"]
    c = b.start(tmp / "refused-import")
    p = new_page(c, url)
    button(p, "Загрузить пример T06").click()
    label(p, "Синтетика 04Г · соседняя запись")
    save(p)
    before = stores(p)
    enter(p, source)
    p.evaluate("""() => {const proto=IDBObjectStore.prototype, put=proto.put;
      proto.put=function(v,...args){const r=put.call(this,v,...args);
        if(this.name==='snapshots'){proto.put=put;r.addEventListener('success',()=>this.transaction.abort())}
        return r}}""")
    button(p, "Сохранить испытание").click()
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "error")
    assert stores(p) == before
    independent_rows(p, whole["trial"])
    assert issue_download(p, tmp / "recover-current-import.json")["payload"] == whole
    button(p, "Повторить сохранение").click()
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    saved = stores(p)
    enter(p, source, SAME)
    assert stores(p) == saved
    # An older downloaded revision meets the new local revision after a legitimate edit.
    p.locator("input[id$='-raw-up-1']").first.fill("17.000")
    save(p)
    changed = stores(p)
    old = preview(p, source)
    expect(old).to_contain_text("Версии испытания расходятся")
    button(old, "Отмена").click()
    assert stores(p) == changed and len(changed["snapshots"]) == 2
    c.close()
    # A partially measured row retains every original address after both entry routes.
    from acceptance_files import seed

    file = seed(5)
    trial = file["payload"]["trial"]
    for row in trial["inputs"]["positions"]:
        for series in row["observations"].values():
            for obs in series:
                obs["raw"] = ""
    trial["inputs"]["positions"][1]["observations"]["down"][2].update(raw="-0,02000", sourceUnit="mm")
    part = tmp / "one-measurement.json"
    part.write_bytes(seal(file))
    c = b.start(tmp / "partial-series")
    p = new_page(c, url)
    enter(p, part)
    save(p)
    for stage in ("file", "local"):
        if stage == "local":
            p.close()
            p = new_page(c, url)
            open_record(p, trial["reportMeta"]["title"])
        measured = p.locator("#qa002-targetMm")
        previous = measured.input_value()
        measured.fill("98")
        measured.press("Enter")
        expect(measured).to_have_value(previous)
        button(p, "Удалить qa002").click()
        expect(p.locator("#position-block-message")).to_contain_text("Удаление заблокировано")
        measured.fill("5.00" if stage == "file" else "5,0000")
        measured.press("Enter")
        pid = "qa003" if stage == "file" else "qa004"
        p.locator("#" + pid + "-targetMm").fill("133.50")
        button(p, "Удалить " + pid).click()
        button(p.get_by_role("dialog"), "Подтвердить").click()
        save(p)
        result = db(p, trial["reportMeta"]["title"])["value"]["trial"]["inputs"]["positions"]
        kept = next(r for r in result if r["positionId"] == "qa002")
        assert kept["observations"] == trial["inputs"]["positions"][1]["observations"]
        assert pid not in [r["positionId"] for r in result]
    c.close()
    return {
        "importAbortFiveStoresEqual": True,
        "identicalImportAddedReceipts": 0,
        "olderRevision": "conflict",
        "partialSeriesBothRoutes": "qa002/down/3 = -0,02000 mm",
        "remainingPositions": len(result),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--files", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--browser", required=True)
    parser.add_argument("case", choices=("files", "layouts", "plan", "races", "receiving"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as d, static_site(args.site.resolve()) as url, sync_playwright() as pw:
        result = {"files": files, "layouts": layouts, "plan": plan, "races": races, "receiving": receiving}[
            args.case
        ](Browser(pw, args), args, Path(d), url)
        save_json(args.output / (args.case + ".json"), result)
        print("PASS", args.case)


if __name__ == "__main__":
    main()
