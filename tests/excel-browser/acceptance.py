"""Production-browser acceptance. See docs/excel-01b/verification.md for the complete invocation."""

import argparse
import json
import shutil
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from controls import (
    ROOT,
    TEMPLATES,
    FIXTURES,
    EXPORT,
    OPEN,
    button,
    envelope,
    export,
    history,
    install,
    observations,
    project_workbook,
    review,
    static_site,
    template,
)
from office_resave import convert
from verify_print import make_print_copies, verify_pdfs
from read_controls import check_authored_layout
from scenarios import complete_report_fields, nav

BOOKS = ["VSZ_Шаблон_испытания", "VSZ_Шаблон_X_1500", "VSZ_T06", "VSZ_T06_с_историей", "VSZ_Незавершённый_черновик"]


def fixtures(out):
    model = out / "model"
    subprocess.run(["node", "tools/excel-01a/control.mjs", "generate", model], cwd=ROOT, check=True)
    subprocess.run([sys.executable, "tools/excel-01a/verify_edits.py", model, TEMPLATES], cwd=ROOT, check=True)
    convert(list(TEMPLATES.glob("*.xlsx")), out / "calc", "xlsx", out / "profile")
    return json.loads((model / "schema.json").read_text())


def sequence(page, url, out, schema):
    out.mkdir(parents=True, exist_ok=True)
    page.goto(url)
    blank = template(page, out / (BOOKS[0] + ".xlsx"))
    assert project_workbook(blank, schema)["visible"]["rows"] == []
    full = TEMPLATES / (BOOKS[3] + ".xlsx")
    install(page, review(page, full))
    expect(page.locator("#p03-raw-up-5")).to_be_visible()
    expect(page.locator(".trial-history > summary")).to_contain_text("Попыток 2 · Отчётов 3")
    file = export(page, out / full.name)
    raw, payload = envelope(file)
    assert raw == (FIXTURES / "03-t06-history.vsz-trial.json").read_bytes() and len(raw) == 50868
    assert history(payload) == [2, 3, 3]
    sources = export(page, out / (BOOKS[2] + ".xlsx"), True)
    _, src = envelope(sources)
    assert history(src) == [0, 0, 0] and src["trial"] == payload["trial"]
    assert len(observations(src)) == 5 and sum(v is not None for _, vs, _ in observations(src) for v in vs) == 50
    for book in (file, sources):
        assert project_workbook(book, schema)["visible"] == project_workbook(full, schema)["visible"]
    print("T06", len(raw), history(payload), "sources", history(src), flush=True)


def corpus(page, out, schema):
    for directory in [TEMPLATES, out / "calc"]:
        for name in BOOKS:
            path = directory / (name + ".xlsx")
            dialog = review(page, path)
            n = {"VSZ_Шаблон_испытания": 0, "VSZ_Шаблон_X_1500": 8}.get(name, 5)
            expect(dialog.get_by_text("Позиции", exact=True).locator("..")).to_contain_text(str(n))
            install(page, dialog)
            if n:
                assert page.locator('input[id*="-raw-up-1"]').count() == n
            print(directory.name, name, "opened", n, flush=True)

    model = out / "model"
    cases = json.loads((model / "edits/cases.json").read_text())
    assert len(cases) == 33
    for case in cases:
        name = case["name"]
        path = model / "edits" / (name + ".xlsx")
        rejected = bool(case.get("readerRefusal")) or case.get("state") == "rejected"
        dialog = review(page, path, refused=rejected)
        if rejected:
            if name in ("formula-cache", "numeric-paste"):
                expect(dialog.get_by_role("alert")).to_contain_text("Измерения!D8")
                expect(dialog.get_by_role("alert")).to_contain_text(
                    "формул" if name == "formula-cache" else "текст"
                )
            button(dialog, "Отмена").click()
        else:
            if case.get("addresses"):
                assert dialog.locator("tbody th").all_text_contents() == case["addresses"]
            if case.get("group"):
                expect(dialog).to_contain_text(case["group"])
            install(page, dialog, physical=case.get("physical", False))
            result = export(page, out / "edited.xlsx")
            _, payload = envelope(result)
            assert history(payload) == [0, 0, 0]
            if case["state"] == "changed":
                assert (
                    payload["trial"]["trialId"]
                    != json.loads((FIXTURES / "03-t06-history.vsz-trial.json").read_text())["payload"]["trial"][
                        "trialId"
                    ]
                )
            if name.startswith("temperature-"):
                dto = json.loads((model / "edits" / (name + ".json")).read_text())
                expected = dto["visible"]["temperatures"]
                actual = payload["trial"]["conditions"]["temperatures"]
                assert [[p[k] for k in ("location", "start", "end")] for p in actual] == [
                    [p[k] or "" for k in ("location", "start", "end")] for p in expected
                ]
            elif "expectedRows" in case:
                expected = [
                    (r["target"], r["values"], ["mm" if u == "мм" else "um" for u in r["units"]])
                    for r in case["expectedRows"]
                ]
                assert observations(payload) == expected, name
            else:
                dto = json.loads((model / "edits" / (name + ".json")).read_text())
                # Choosing an edited workbook has already switched to editable sources.
                assert observations(payload) == [
                    (r["target"] or "", r["values"], ["mm" if u == "мм" else "um" for u in r["units"]])
                    for r in dto["visible"]["rows"]
                ]
        print("edit", name, "refused" if rejected else "opened", flush=True)


def workflow(page, out, schema):
    path = FIXTURES / "04-planned.vsz-trial.json"
    install(page, review(page, path))
    file = template(page, out / (BOOKS[1] + ".xlsx"), True)
    rows = project_workbook(file, schema)["visible"]["rows"]
    assert [r["target"] for r in rows] == ["40", "182", "395", "679", "821", "1034", "1318", "1460"]
    assert [v for r in rows for v in r["values"]] == [None] * 80
    assert project_workbook(template(page, out / "without-plan.xlsx", False), schema)["visible"]["rows"] == []

    install(page, review(page, file))
    page.get_by_text("Паспорт, система координат и крайние цели", exact=True).click()
    page.locator("#plan-source").fill("Контрольный паспорт")
    page.locator("#plan-confirm").check()
    page.locator("#plan-choice").select_option("free")
    button(page, "Предложить координаты").click()
    assert project_workbook(template(page, out / "unapplied.xlsx"), schema)["visible"]["rows"] == []
    button(page, "Применить план").click()
    expect(page.locator(".plan-preview")).to_have_count(0)
    button(page, "Предложить координаты").click()
    positions = page.locator(".plan-preview input")
    positions.nth(1).fill("183")
    button(page, "Проверить правки").click()
    expect(button(page, "Применить план")).to_be_enabled()
    pending = template(page, out / "pending.xlsx", True)
    assert project_workbook(pending, schema)["visible"]["rows"][1]["target"] == "182"
    button(page, "Применить план").click()
    manual = template(page, out / "manual.xlsx", True)
    assert project_workbook(manual, schema)["visible"]["rows"][1]["target"] == "183"

    install(page, review(page, TEMPLATES / (BOOKS[4] + ".xlsx")))
    draft = export(page, out / (BOOKS[4] + ".xlsx"))
    assert project_workbook(draft, schema)["visible"] == project_workbook(TEMPLATES / draft.name, schema)["visible"]
    # Updated raw data, including a dirty edit after local save.
    button(page, "Сохранить испытание").click()
    expect(page.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    field = page.locator('input[id*="-raw-up-1"]').first
    field.fill("−001,2500")
    assert observations(envelope(export(page, out / "unsaved.xlsx"))[1])[0][1][0] == "−001,2500"
    # A protected coordinate has a separate input buffer.
    target = page.locator("[data-protected] input").first
    accepted = target.input_value()
    target.fill(accepted + "0")
    button(page, EXPORT).click()
    expect(page.get_by_role("alert").filter(has_text="Завершите ввод координаты")).to_be_visible()
    expect(target).to_have_value(accepted + "0")
    target.press("Escape")
    expect(target).to_have_value(accepted)
    button(page, EXPORT).click()
    button(page.get_by_role("dialog"), "Отмена").click()


def calc_and_print(page, out, downloads, schema):
    copies = make_print_copies(downloads / (BOOKS[0] + ".xlsx"), out)
    install(page, review(page, copies[0]))
    result = envelope(export(page, out / "extended.xlsx"))[1]
    assert observations(result)[1][:2] == ("314.159", ["271.828"] + [None] * 9)
    assert result["trial"]["conditions"]["temperatures"][1]["location"] == "Опора шпинделя"
    for name in ["literal-inline", "literal-shared", "exact-text", "all-escape-codes", "plain-calc-space"]:
        path = out / "model/edits" / (name + ".xlsx")
        install(page, review(page, path))
        export(page, downloads / (name + ".xlsx"), True)
    saved = out / "download-calc"
    names = BOOKS + ["literal-inline", "literal-shared", "exact-text", "all-escape-codes", "plain-calc-space"]
    convert([downloads / (name + ".xlsx") for name in names] + copies, saved, "xlsx", out / "profile")
    for name in ["literal-inline", "literal-shared", "exact-text", "all-escape-codes", "plain-calc-space"]:
        file = saved / (name + ".xlsx")
        install(page, review(page, file))
        raw, payload = envelope(export(page, out / "reopened.xlsx"))
        original, expected = envelope(downloads / file.name)
        assert observations(payload) == observations(expected) and raw == original, name
        if name.startswith("literal"):
            first = observations(payload)[0]
            assert first[1][:3] == ["_x0031_", "_x000D_", "A\rB"] and first[2][0] == "mm"
            assert first[1][6] == "_x0020_" and first[1][9] == "_x005F_x0031_"
        print("Calc → browser → editor → Excel", name, flush=True)
    pdfs = out / "print"
    convert(
        [saved / (n + ".xlsx") for n in BOOKS] + [saved / p.name for p in copies],
        pdfs,
        "pdf:calc_pdf_Export",
        out / "profile",
    )
    verify_pdfs(pdfs, schema)
    for name in BOOKS:
        check_authored_layout(downloads / (name + ".xlsx"), schema)


@contextmanager
def pages_site(pages):
    with TemporaryDirectory() as root:
        (Path(root) / "vsz-positioning-calculator").symlink_to(pages.resolve(), target_is_directory=True)
        with static_site(root) as host:
            yield host + "vsz-positioning-calculator/"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser")
    parser.add_argument("--html", required=True, type=Path)
    parser.add_argument("--standard", required=True, type=Path)
    parser.add_argument("--pages", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument(
        "--part", choices=["all", "builds", "corpus", "workflow", "office", "transactions"], default="all"
    )
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(exist_ok=True, parents=True)
    schema = (
        fixtures(out)
        if not (out / "calc" / (BOOKS[-1] + ".xlsx")).exists()
        else json.loads((out / "model/schema.json").read_text())
    )
    downloads = out / "downloads"
    downloads.mkdir(exist_ok=True)
    with sync_playwright() as pw, pw.chromium.launch(
        executable_path=args.browser, args=["--no-sandbox", "--disable-dev-shm-usage"]
    ) as browser:
        with static_site(args.standard) as http, pages_site(args.pages) as pages:
            offline = args.html.resolve().as_uri()
            if args.part in ("builds", "all"):
                for mode, url in [("normal", http), ("pages", pages), ("offline", offline)]:
                    with browser.new_context(offline=mode == "offline") as c:
                        page = c.new_page()
                        network = []
                        page.on(
                            "request",
                            lambda r: network.append(r.url) if r.url.startswith(("https:", "http:")) else None,
                        )
                        sequence(page, url, downloads if mode == "offline" else out / mode, schema)
                        if mode == "offline":
                            assert network == []
                        print(mode, "all three buttons", flush=True)
            with browser.new_context(offline=True, viewport={"width": 1440, "height": 960}) as c:
                page = c.new_page()
                page.goto(offline)
                if args.part in ("corpus", "all"):
                    corpus(page, out, schema)
                if args.part in ("workflow", "all"):
                    workflow(page, downloads, schema)
                if args.part in ("office", "all"):
                    calc_and_print(page, out, downloads, schema)
            if args.part in ("transactions", "all"):
                from transactions import verify

                verify(browser, http, out)
        print("Chromium", browser.version, args.part, "PASS", flush=True)


if __name__ == "__main__":
    main()
