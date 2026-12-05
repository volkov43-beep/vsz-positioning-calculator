"""Real IndexedDB transactions in two tabs, plus deterministic failure/slow-delivery controls."""

import json
import re
import shutil

import pymupdf
from playwright.sync_api import expect

from controls import (
    DISCARD,
    EXPORT,
    FIXTURES,
    OPEN,
    TEMPLATES,
    button,
    envelope,
    export,
    history,
    install,
    pick,
    review,
)
from scenarios import complete_report_fields, db, nav, save, stores

FULL = TEMPLATES / "VSZ_T06_с_историей.xlsx"
DRAFT = TEMPLATES / "VSZ_Незавершённый_черновик.xlsx"
COPY = "Открыть отдельную копию исходников"


def hold_reply(page, action):
    page.evaluate(
        """action => {
      delete document.body.dataset.workerHeld;
      const proto = Worker.prototype, post = proto.postMessage;
      proto.postMessage = function(cmd,...rest) {
        if (cmd.action === action) {
          proto.postMessage = post;
          const deliver = this.onmessage;
          this.onmessage = event => {
            document.body.dataset.workerHeld = 'yes';
            window.releaseReply = () => deliver.call(this,event);
          };
        }
        return post.call(this,cmd,...rest);
      };
    }""",
        action,
    )


def mounts(page):
    page.evaluate(
        """() => {
      let previous = document.querySelector('#positions');
      window.editorMounts = 0;
      new MutationObserver(() => {
        const next = document.querySelector('#positions');
        if(next && next !== previous) window.editorMounts++;
        previous = next;
      }).observe(document.body,{subtree:true,childList:true});
    }"""
    )


def replace_raw(page, value):
    page.locator('input[id*="-raw-up-1"]').first.evaluate(
        """(f,v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f,v);
      f.dispatchEvent(new Event('input',{bubbles:true}));
    }""",
        value,
    )


def verify(browser, url, out):
    with browser.new_context() as context:
        page, other = context.new_page(), context.new_page()
        page.goto(url)
        other.goto(url)
        # Same recordRevision and trialId, fewer history entries at the destination.
        install(other, review(other, FULL))
        source_only = export(other, out / "same-id-no-history.xlsx", sources=True)
        install(other, review(other, source_only))
        dialog = review(page, FULL)
        mounts(page)
        hold_reply(page, "prepare")
        button(dialog, OPEN).click()
        page.locator("body[data-worker-held]").wait_for()
        save(other)
        original = stores(other)
        page.evaluate("window.releaseReply()")
        expect(dialog).to_contain_text("Версии испытания расходятся")
        assert page.evaluate("window.editorMounts") == 0
        install(page, dialog, action=COPY)
        assert page.evaluate("window.editorMounts") == 1
        copy = envelope(export(page, out / "copy.xlsx"))[1]
        assert copy["trial"]["trialId"] != envelope(source_only)[1]["trial"]["trialId"] and history(copy) == [
            0,
            0,
            0,
        ]
        assert stores(other) == original
        # Opening an identical local version reuses its saved head and exact identity.
        dialog = review(other, source_only)
        install(other, dialog, action="Открыть существующую запись")
        expect(other.locator(".local-save-status")).to_have_attribute("data-state", "saved")
        print("two tabs: new → different during prepare; independent copy; identical reopen", flush=True)

        raw = page.locator('input[id*="-raw-up-1"]').first
        raw.fill("-001.25000")
        dialog = review(page, DRAFT)
        button(dialog, OPEN).click()
        button(dialog, "Остаться в испытании").click()
        expect(raw).to_have_value("-001.25000")
        assert page.evaluate("window.editorMounts") == 1 and stores(other) == original

        # Cancelled worker, failed worker, retry on the same file.
        hold_reply(page, "read")
        dialog = pick(page, DRAFT)
        page.locator("body[data-worker-held]").wait_for()
        button(dialog, "Отмена").click()
        page.evaluate("window.releaseReply()")
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(raw).to_have_value("-001.25000")
        page.evaluate(
            """() => {
          const original = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function() {
            Worker.prototype.postMessage = original;
            setTimeout(() => this.dispatchEvent(new Event('error')),0);
          };
        }"""
        )
        dialog = review(page, DRAFT, refused=True)
        button(dialog, "Повторить проверку").click()
        button(dialog, OPEN).click()
        page.evaluate(
            """() => {
          const proto = IDBObjectStore.prototype, put = proto.put;
          proto.put = function(...args) {
            const r = put.apply(this,args);
            if (this.name === 'snapshots') {
              proto.put = put;
              r.addEventListener('success',()=>this.transaction.abort());
            }
            return r;
          };
        }"""
        )
        button(dialog, "Сохранить локально и продолжить").click()
        expect(dialog.get_by_role("alert")).to_be_visible()
        expect(raw).to_have_value("-001.25000")
        assert page.evaluate("window.editorMounts") == 1 and stores(other) == original
        button(dialog, "Сохранить локально и продолжить").click()
        expect(dialog).to_have_count(0)
        assert page.evaluate("window.editorMounts") == 2
        saved = [json.loads(s["payloadJson"]) for s in stores(other)["snapshots"]]
        assert any(
            p["trial"]["inputs"]["positions"][0]["observations"]["up"][0]["raw"] == "-001.25000" for p in saved
        )
        print("cancel, worker failure, transaction abort and successful save/retry", flush=True)

        # Change the real editor while the worker's completed export is awaiting delivery.
        hold_reply(page, "write")
        downloads = []
        page.on("download", lambda d: downloads.append(d))
        button(page, EXPORT).click()
        d = page.get_by_role("dialog")
        d.get_by_role("radio", name="Только исходные данные").check()
        button(d, "Скачать книгу").click()
        page.locator("body[data-worker-held]").wait_for()
        replace_raw(page, "001.500")
        page.evaluate("window.releaseReply()")
        expect(d.get_by_role("alert")).to_contain_text("Обновите предпросмотр")
        assert not downloads
        button(d, "Обновить предпросмотр").click()
        expect(d.get_by_role("radio", name="Только исходные данные")).to_be_checked()
        with page.expect_download() as event:
            button(d, "Скачать книгу").click()
        event.value.save_as(out / "refreshed.xlsx")
        payload = envelope(out / "refreshed.xlsx")[1]
        assert payload["trial"]["inputs"]["positions"][0]["observations"]["up"][0]["raw"] == "001.500"
        # A current edit during import similarly requires a fresh confirmation.
        dialog = review(page, FULL)
        replace_raw(page, "001.750")
        button(dialog, COPY).click()
        expect(dialog).to_contain_text("Проверьте обновлённый предпросмотр")
        button(dialog, "Отмена").click()
        expect(raw).to_have_value("001.750")

    with browser.new_context() as context:
        page = context.new_page()
        page.goto(url)
        # Detect format by actual bytes, in both directions.
        relabelled = out / "legacy.xlsx"
        shutil.copy(FIXTURES / "03-t06-history.vsz-trial.json", relabelled)
        install(page, review(page, relabelled))
        other = out / "book.vsz-trial.json"
        shutil.copy(DRAFT, other)
        install(page, review(page, other))
        # Fresh report from a fully measured workbook whose issue details are incomplete.
        page.close()
        page = context.new_page()
        page.goto(url)
        button(page, "Загрузить пример T06").click()
        source_file = export(page, out / "report-gate.xlsx", sources=True)
        install(page, review(page, source_file))
        button(page, "Рассчитать").click()
        expect(page.locator("[data-metric]")).to_have_count(12)
        nav(page, "Отчёт")
        expect(page.locator(".report-readiness")).to_contain_text("0 из 4")
        for text in ["Скачать отчёт PDF", "Предпросмотр PDF", "Распечатать отчёт"]:
            button(page, text).click()
            expect(page.locator(".report-errors li")).to_have_count(4)
        nav(page, "Испытание")
        complete_report_fields(page)
        nav(page, "Отчёт")
        expect(page.locator(".report-readiness")).to_contain_text("4 из 4")
        with page.expect_download(timeout=60000) as pdf:
            button(page, "Скачать отчёт PDF").click()
        pdf.value.save_as(out / "issued.pdf")
        with pymupdf.open(out / "issued.pdf") as doc:
            text = "".join(p.get_text() for p in doc)
            assert "Учебная проверка оси" in text and "СИН-04" in text
        page.close()
        page = context.new_page()
        page.goto(url)
        install(page, review(page, source_file))
        button(page, "Рассчитать").click()
        nav(page, "Испытание")
        page.locator("#meta-title").fill("Проверка инвентарного номера")
        page.locator("#meta-date").fill("2024-02-29")
        model = page.locator("#meta-model")
        model.fill("СИН-04")
        button(model.locator(".."), "Записать для этого же объекта").click()
        nav(page, "Отчёт")
        expect(page.locator(".report-readiness")).to_contain_text("3 из 4")
        button(page, "Скачать отчёт PDF").click()
        expect(page.locator(".report-errors li")).to_have_text(["Заводской или инвентарный номер"])
        nav(page, "Испытание")
        expect(page.locator("#meta-serial")).to_have_value("")
        inventory = page.locator("#meta-inventory")
        inventory.fill("ИНВ-0248")
        button(inventory.locator(".."), "Записать для этого же объекта").click()
        nav(page, "Отчёт")
        expect(page.locator(".report-readiness")).to_contain_text("4 из 4")
        with page.expect_download(timeout=60000) as pdf:
            button(page, "Скачать отчёт PDF").click()
        pdf.value.save_as(out / "inventory-only.pdf")
        with pymupdf.open(out / "inventory-only.pdf") as doc:
            assert "ИНВ-0248" in "".join(p.get_text() for p in doc)
        print("content signatures; PDF blocked at 0/4 and 3/4; serial-only and inventory-only PDFs issued", flush=True)
