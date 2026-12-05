"""Drive the public buttons and inspect actual downloads independently of the TypeScript reader."""

import base64
import hashlib
import json
import sys
from pathlib import Path

from openpyxl import load_workbook
from playwright.sync_api import expect

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/excel-01a"))
sys.path.insert(0, str(ROOT / "tests/storage-browser"))
from scenarios import button, static_site
from read_controls import project_workbook

TEMPLATES = ROOT / "docs/excel-01a/templates"
FIXTURES = ROOT / "docs/meeting-04/acceptance-examples"
TEMPLATE = "Скачать шаблон Excel"
UPLOAD = "Загрузить испытание из Excel"
EXPORT = "Скачать испытание в Excel"
OPEN = "Открыть для редактирования"
DISCARD = "Отказаться от несохранённых правок и истории, открыть файл"
HISTORY = "Полное испытание с историей"


def pick(page, path):
    with page.expect_file_chooser() as event:
        button(page, UPLOAD).click()
    event.value.set_files(path)
    return page.get_by_role("dialog")


def review(page, path, refused=False):
    dialog = pick(page, path)
    dialog.locator(".local-facts, [role=alert]").first.wait_for(timeout=120000)
    error = dialog.get_by_role("alert")
    if refused:
        assert error.count(), path.name
    elif error.count():
        raise AssertionError(f"{path.name} — {error.inner_text()}")
    return dialog


def install(page, dialog, action=OPEN, physical=False):
    if physical:
        expect(button(dialog, action)).to_be_disabled()
        dialog.get_by_role("checkbox").check()
    button(dialog, action).click()
    page.locator(
        "dialog[open] .local-destructive, body:not(:has(dialog[open])), dialog[open] [role=alert]"
    ).first.wait_for(state="attached", timeout=120000)
    # The old editor may already be mounted behind the modal.
    if dialog.locator(".local-destructive").count():
        button(dialog, DISCARD).click()
    expect(dialog).to_have_count(0, timeout=120000)
    expect(page.locator("#positions")).to_be_visible(timeout=120000)


def export(page, destination, sources=False):
    button(page, EXPORT).click()
    dialog = page.get_by_role("dialog", name=EXPORT)
    expect(dialog.get_by_role("radio", name=HISTORY)).to_be_checked()
    if sources:
        dialog.get_by_role("radio", name="Только исходные данные").check()
    with page.expect_download(timeout=120000) as event:
        button(dialog, "Скачать книгу").click()
    assert event.value.suggested_filename.endswith(".xlsx") and not event.value.failure()
    event.value.save_as(destination)
    return destination


def template(page, destination, planned=None):
    with page.expect_download(timeout=120000) as event:
        button(page, TEMPLATE).click()
        if planned is not None:
            dialog = page.get_by_role("dialog", name=TEMPLATE)
            dialog.get_by_role("radio", name="По применённому плану" if planned else "Пустой бланк").check()
            if planned:
                expect(dialog).to_contain_text("ось X · позиций 8 · будущих измерений 80", ignore_case=True)
            button(dialog, "Скачать книгу").click()
    event.value.save_as(destination)
    return destination


def envelope(path):
    book = load_workbook(path, read_only=True)
    rows = list(book["_Архив"].values)
    book.close()
    raw = b"".join(base64.b64decode(r[2], validate=True) for r in rows[4:])
    assert [len(raw), len(rows[4:]), hashlib.sha256(raw).hexdigest()] == [rows[i][1] for i in range(3)]
    return raw, json.loads(raw)["payload"]


def history(payload):
    return [len(payload["runs"]), len(payload["reports"]), sum(len(r["issuances"]) for r in payload["reports"])]


def observations(payload):
    result = []
    for row in payload["trial"]["inputs"]["positions"]:
        obs = [o for d in ("up", "down") for o in sorted(row["observations"][d], key=lambda o: o["repeat"])]
        result.append((row["targetMm"], [o["raw"] for o in obs], [o["sourceUnit"] for o in obs]))
    return result
