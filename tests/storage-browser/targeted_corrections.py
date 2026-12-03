"""MEETING-04Д · exercise manual coordinates and numeric revisions on a production build."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from corrections import apply, remove
from exchange import ROOT, checked, digest, enter, fix_pdf, issue_download, seal
from playwright.sync_api import expect, sync_playwright
from scenarios import (
    Browser,
    button,
    calculate,
    db,
    label,
    metadata,
    nav,
    new_page,
    raw_field,
    save,
    static_site,
    stores,
)

MAXIMUM = 2**53 - 1
SAMPLES = ROOT / "docs/meeting-04/targeted-correction"
LIMIT_FILES = {
    "input": SAMPLES / "input-revision-max.vsz-trial.json",
    "planning": SAMPLES / "planning-serial-max.vsz-trial.json",
}


def coord(page, value, position="p03"):
    field = page.locator(f"#{position}-targetMm")
    field.fill(value)
    field.press("Tab")
    return field


def identity(browser, root, url, baseline):
    c = browser.start(root / "live")
    p = new_page(c, url)
    title = "Синтетика 04Д · ручная координата"
    button(p, "Загрузить пример T06").click()
    label(p, title)
    metrics = calculate(p)
    assert [metrics[k] for k in ("B", "Bbar", "M")] == ["4", "0.8", "2"]
    run, report, pages = fix_pdf(p, root / "t06.pdf")
    save(p)
    nav(p, "Испытание")
    expect(coord(p, "600")).to_have_value("500")
    for direction in ("up", "down"):
        for repeat in range(1, 6):
            raw_field(p, 3, direction, repeat).fill("")
    save(p)
    full = root / "cleared.vsz-trial.json"
    original = issue_download(p, full)["payload"]
    history = (original["runs"], original["reports"])
    assert history[0][0]["runId"] == run and history[1][0]["reportId"] == report
    assert history[0][0]["inputSnapshot"]["positions"][2]["targetMm"] == "500"
    output = {
        "t06": metrics,
        "pdfPages": pages,
        "run": run,
        "report": report,
        "paths": {},
    }
    for mode in ("live", "restored", "file"):
        if mode == "restored":
            c.close()
            c = browser.start(root / ("restore-source" if baseline else "live"))
            p = new_page(c, url)
            button(p, "Продолжить испытание").click()
        if mode == "file":
            c.close()
            c = browser.start(root / "import")
            p = new_page(c, url)
            enter(p, full)
            save(p)
        before = stores(p)
        assert db(p, title)["value"] == original
        value = "600" if baseline else "500"
        expect(coord(p, "600")).to_have_value(value)
        if not baseline:
            expect(p.locator("#position-block-message")).to_contain_text("истори")
        save(p)
        after = db(p, title)["value"]
        assert (after["runs"], after["reports"]) == history
        assert after["trial"]["inputs"]["positions"][2]["targetMm"] == value
        assert (before == stores(p)) is (not baseline)
        output["paths"][mode] = {
            "current": value,
            "historical": "500",
            "allStoresUnchanged": not baseline,
        }
        if baseline and mode == "live":
            # Restore the original bytes in another clean profile before the reload scenario.
            c.close()
            c = browser.start(root / "restore-source")
            p = new_page(c, url)
            enter(p, full)
            save(p)
    if not baseline:
        expect(coord(p, "500.0")).to_have_value("500.0")
        expect(coord(p, "500.00")).to_have_value("500.00")
        expect(coord(p, "500.00000000000000001")).to_have_value("500.00")
        save(p)
        p.locator("select").filter(
            has=p.locator('option[value="p03"]')
        ).first.select_option("p03")
        remove(p, "p03")
        button(p, "Добавить позицию").click()
        expect(coord(p, "600", "p06")).to_have_value("600")
        save(p)
        value = db(p, title)["value"]
        assert (value["runs"], value["reports"]) == history
        assert [
            (x["positionId"], x["targetMm"])
            for x in value["trial"]["inputs"]["positions"]
        ][-1] == ("p06", "600")
        output["replacement"] = ["p06", "600"]
    c.close()
    return output


def pending_bindings(browser, root, url):
    c = browser.start(root / "unsaved-run")
    p = new_page(c, url)
    button(p, "Загрузить пример T06").click()
    calculate(p)
    _, report_id, _ = fix_pdf(p, root / "unsaved.pdf")
    nav(p, "Испытание")
    for direction in ("up", "down"):
        for repeat in range(1, 6):
            raw_field(p, 3, direction, repeat).fill("")
    expect(coord(p, "600")).to_have_value("500")
    save(p)
    result = issue_download(p, root / "unsaved.json")["payload"]
    assert result["reports"][0]["reportId"] == report_id
    assert result["runs"][0]["inputSnapshot"]["positions"][2]["targetMm"] == "500"
    c.close()

    c = browser.start(root / "plan-only")
    p = new_page(c, url)
    button(p, "Новый расчёт").click()
    expect(coord(p, "100", "p03")).to_have_value("100")
    expect(coord(p, "101", "p03")).to_have_value("101")
    button(p, "Учебный план 40–960 мм").click()
    apply(p)
    row = p.locator('input[id$="-targetMm"]').nth(1)
    pid = row.get_attribute("id").removesuffix("-targetMm")
    mm = row.input_value()
    expect(coord(p, "311", pid)).to_have_value(mm)
    expect(coord(p, mm + "0", pid)).to_have_value(mm + "0")
    # The reformat retires the current plan but its acceptance still binds this session.
    expect(coord(p, "311", pid)).to_have_value(mm + "0")
    save(p)
    rest = issue_download(p, root / "plan-only.json")["payload"]
    assert (
        not rest["runs"]
        and not rest["reports"]
        and "accepted" not in rest["trial"]["planning"]
    )
    c.close()
    return {
        "pendingRunAndReport": True,
        "acceptedPlanWithoutRun": True,
        "retiredSessionPlan": True,
        "planTarget": [pid, mm],
    }


def change(page, action):
    if action == "observation":
        field = raw_field(page, 3, "up", 5)
        field.fill("21")
    elif action == "coordinate":
        field = coord(page, "500.00")
    elif action == "form":
        field = page.locator("#plan-count")
        field.fill("8")
    else:
        metadata(page, "preparation")
        field = page.locator("#meta-ready")
        field.fill("Учебная проверка")
    return field


def revisions(browser, root, url, baseline):
    output = {}
    required = {
        "observation": {"input"},
        "coordinate": {"input", "planning"},
        "form": {"planning"},
        "basis": {"planning"},
    }
    for axis in ("input", "planning"):
        for action, increments in required.items():
            key = axis + "-" + action
            path = LIMIT_FILES[axis]
            envelope = checked(path)
            assert (
                not envelope["payload"]["runs"] and not envelope["payload"]["reports"]
            )
            c = browser.start(root / key)
            p = new_page(c, url)
            enter(p, path)
            save(p)
            assert (
                issue_download(p, root / "initial.json")["payload"]
                == envelope["payload"]
            )
            calculate(p)
            run_id, report_id, _ = fix_pdf(p, root / "current.pdf")
            save(p)
            nav(p, "Испытание")
            before = stores(p)
            before_file = issue_download(p, root / "before.json")
            field = change(p, action)
            denied = axis in increments
            if denied and baseline:
                visible_revision = p.locator(".revision").inner_text()
                button(p, "Сохранить испытание").click()
                expect(p.locator(".local-save-status")).to_have_attribute(
                    "data-state", "error"
                )
                button(p, "Скачать файл испытания").click()
                dialog = p.get_by_role("dialog", name="Скачать файл испытания")
                button(dialog, "Скачать JSON").click()
                expect(dialog.get_by_role("alert")).to_be_visible()
                output[key] = {
                    "acceptedValue": field.input_value(),
                    "visibleRevision": visible_revision,
                    "save": "error",
                    "exportError": dialog.get_by_role("alert").inner_text(),
                }
                assert before == stores(p)
            else:
                if denied:
                    expect(p.locator("p.error[role=alert]")).to_contain_text("предел")
                save(p)
                after = issue_download(p, root / "after.json")
                assert (before_file == after) is denied
                assert (before == stores(p)) is denied
                if denied:
                    nav(p, "Отчёт")
                    expect(p.locator("article[data-report-id]")).to_have_attribute(
                        "data-report-id", report_id
                    )
                    expect(p.locator("article[data-report-id]")).to_have_attribute(
                        "data-run", run_id
                    )
                output[key] = {
                    "refused": denied,
                    "storesUnchanged": denied,
                    "inputRevision": after["payload"]["trial"]["inputRevision"],
                    "serial": after["payload"]["trial"]["planning"]["serial"],
                    "exportSHA256": digest(after),
                }
            c.close()
    return output


def plan_receipts(browser, root, url):
    result = {}
    for start in (MAXIMUM - 1, MAXIMUM):
        envelope = checked(LIMIT_FILES["input"])
        t = envelope["payload"]["trial"]
        t["inputRevision"] = start
        t["inputs"]["positions"] = []
        path = root / f"plan-{start}.vsz-trial.json"
        path.write_bytes(seal(envelope))
        c = browser.start(root / f"receipt-{start}")
        p = new_page(c, url)
        enter(p, path)
        button(p, "Учебный план 40–960 мм").click()
        expect(p.locator(".plan-preview")).to_be_visible()
        save(p)
        initial = stores(p)
        before = issue_download(p, root / "before-plan.json")
        if start == MAXIMUM:
            button(p, "Применить план").click()
            expect(p.locator("p.error[role=alert]")).to_contain_text("предел")
            save(p)
            after = issue_download(p, root / "after-plan.json")
            assert before == after and stores(p) == initial
            result["exhausted"] = {
                "refusedBeforeReceipt": True,
                "storesUnchanged": True,
            }
        else:
            apply(p)
            save(p)
            trial = issue_download(p, root / "accepted-plan.json")["payload"]["trial"]
            plan = trial["planning"]
            assert plan["accepted"]["request"]["base"]["inputRevision"] == start
            assert trial["inputRevision"] == plan["receipt"]["inputRevision"] == MAXIMUM
            result["lastReceipt"] = {
                "base": start,
                "inputRevision": trial["inputRevision"],
                "receipt": plan["receipt"]["inputRevision"],
            }
        c.close()
    return result


def recovery_copy(browser, root, url):
    c = browser.start(root / "copy")
    p = new_page(c, url)
    enter(p, LIMIT_FILES["input"])
    calculate(p)
    fix_pdf(p, root / "source.pdf")
    save(p)
    original = stores(p)["snapshots"][0]
    nav(p, "Мои испытания")
    button(p, "Создать копию").click()
    cards = p.locator("article.local-trial")
    expect(cards).to_have_count(2)
    button(cards.filter(has_text="Расчётов 0, отчётов 0"), "Открыть").click()
    fresh = issue_download(p, root / "copy.json")["payload"]
    parent = json.loads(original["payloadJson"])
    assert fresh["trial"]["trialId"] != parent["trial"]["trialId"]
    assert fresh["trial"]["inputs"] == parent["trial"]["inputs"]
    assert fresh["trial"]["inputRevision"] == fresh["trial"]["planning"]["serial"] == 1
    assert not fresh["runs"] and not fresh["reports"]
    change(p, "observation")
    save(p)
    assert original in stores(p)["snapshots"]
    c.close()
    return {
        "originalToken": original["storageVersion"],
        "originalHistory": [len(parent[k]) for k in ("runs", "reports")],
        "copyHasNewId": True,
        "copyCounters": [1, 1],
        "copyCanSave": True,
    }


def boundaries(browser, root, url):
    results = {}
    for axis in ("input", "planning"):
        envelope = checked(LIMIT_FILES[axis])
        t = envelope["payload"]["trial"]
        field = "inputRevision" if axis == "input" else "serial"
        holder = t if axis == "input" else t["planning"]
        holder[field] = MAXIMUM - 1
        path = root / (axis + "-penultimate.vsz-trial.json")
        path.write_bytes(seal(envelope))
        c = browser.start(root / (axis + "-last"))
        p = new_page(c, url)
        enter(p, path)
        changed = change(p, "observation" if axis == "input" else "form")
        save(p)
        first = issue_download(p, root / "last.json")
        before = stores(p)
        changed.fill("22" if axis == "input" else "9")
        expect(p.locator("p.error[role=alert]")).to_contain_text("предел")
        save(p)
        last = issue_download(p, root / "last-again.json")
        assert first == last and stores(p) == before
        t = last["payload"]["trial"]
        assert (t if axis == "input" else t["planning"])[field] == MAXIMUM
        results[axis] = {"lastAccepted": MAXIMUM, "unchangedAfterNextEdit": True}
        c.close()
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", required=True, type=Path)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--baseline", action="store_true")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "case",
        choices=("identity", "revisions", "boundaries", "pending", "receipts", "copy"),
    )
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with (
        TemporaryDirectory() as directory,
        static_site(args.site.resolve()) as url,
        sync_playwright() as pw,
    ):
        b = Browser(pw, args)
        runner = {
            "identity": identity,
            "revisions": revisions,
            "boundaries": boundaries,
            "pending": pending_bindings,
            "receipts": plan_receipts,
            "copy": recovery_copy,
        }[args.case]
        root = Path(directory)
        result = (
            runner(b, root, url, args.baseline)
            if args.case in ("identity", "revisions")
            else runner(b, root, url)
        )
        assert not b.errors, b.errors
        (args.output / (args.case + ".json")).write_text(
            json.dumps(result, ensure_ascii=False, indent=2) + "\n"
        )
        print("PASS", args.case)


if __name__ == "__main__":
    main()
