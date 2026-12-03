"""Native transactions and concurrent UI operations. Run only on the temporary profile created here."""

import argparse
import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from acceptance import save_json
from exchange import fix_pdf, issue_download
from scenarios import (
    Browser,
    button,
    calculate,
    db,
    label,
    library,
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


def hold_digest(p):
    p.evaluate("""() => {
      const proto=Object.getPrototypeOf(crypto.subtle), original=proto.digest;
      delete window.qaRelease;
      proto.digest=function(...args){
        proto.digest=original;
        return new Promise((ok,no)=>{window.qaRelease=()=>original.apply(this,args).then(ok,no)});
      }
    }""")


def release(p):
    p.evaluate("() => window.qaRelease()")


def fault(b, args, tmp, url):
    c = b.start(tmp / "faults")
    p = new_page(c, url)
    title = "Синтетика 04Г · атомарная запись"
    button(p, "Загрузить пример T06").click()
    label(p, title)
    calculate(p)
    fix_pdf(p, tmp / "old.pdf")
    save(p)
    before = stores(p)
    original = db(p, title)
    nav(p, "Испытание")
    raw_field(p, 3, "up", 5).fill("0")
    calculate(p)
    _, wanted, _ = fix_pdf(p, tmp / "new.pdf")
    # Use the real IDB API and abort only when the new report reaches the DB request.
    p.evaluate(
        """wanted => {const proto=IDBObjectStore.prototype,put=proto.put;
      proto.put=function(value,...args){
        const result=put.call(this,value,...args);
        if(this.name==='snapshots' && JSON.parse(value.payloadJson).reports.some(r=>r.reportId===wanted)){
          proto.put=put; result.addEventListener('success',()=>{this.transaction.abort();window.qaAborted=true});
        }
        return result;
      }
    }""",
        wanted,
    )
    button(p, "Сохранить испытание").click()
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "error")
    assert p.evaluate("window.qaAborted")
    after = stores(p)
    actual = db(p, title)
    summary = {
        "oldToken": original["token"],
        "afterAbortToken": actual["token"],
        "oldRaw": original["value"]["trial"]["inputs"]["positions"][2]["observations"]["up"][4]["raw"],
        "afterAbortRaw": actual["value"]["trial"]["inputs"]["positions"][2]["observations"]["up"][4]["raw"],
        "oldHistory": [len(original["value"][key]) for key in ("runs", "reports")],
        "afterAbortHistory": [len(actual["value"][key]) for key in ("runs", "reports")],
        "allStoresIdentical": before == after,
    }
    save_json(args.output / "batch-abort.json", summary)
    assert before == after, summary
    snap(p, args.output, "atomic-refusal", p.locator(".local-save-status"))
    expect(p.locator("article[data-report-id]")).to_have_attribute("data-report-id", wanted)
    button(p, "Повторить сохранение").click()
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    updated = db(p, title)
    assert [len(updated["value"][k]) for k in ("runs", "reports")] == [2, 2]
    assert updated["value"]["reports"][-1]["reportId"] == wanted
    # Fail the transaction constructor, then a real request (unique primary key already exists).
    codes = {}
    for mode in ("constructor", "request"):
        nav(p, "Испытание")
        raw_field(p, 1, "up", 1).fill("0.00" if mode == "constructor" else "-0.0")
        previous = stores(p)
        p.evaluate(
            """mode=>{
          if(mode==='constructor'){
            const proto=IDBDatabase.prototype, orig=proto.transaction;
            proto.transaction=function(names,kind,...other){
              if(kind==='readwrite'){proto.transaction=orig;throw new DOMException('QA transaction','InvalidStateError')}
              return orig.call(this,names,kind,...other)
            }
          } else {
            const proto=IDBObjectStore.prototype,put=proto.put;
            proto.put=function(value,...args){
              if(this.name==='heads'){proto.put=put;return this.add(value,...args)}
              return put.call(this,value,...args)
            }
          }
        }""",
            mode,
        )
        button(p, "Сохранить испытание").click()
        state = "unavailable" if mode == "constructor" else "error"
        expect(p.locator(".local-save-status")).to_have_attribute("data-state", state)
        assert stores(p) == previous
        codes[mode] = state
        button(p, "Повторить сохранение").click()
        expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved")
    # Check cancellation, failing delete, version conflict and successful cascade with actual stores.
    backup = tmp / "backup.json"
    issue_download(p, backup)
    backup_hash = hashlib.sha256(backup.read_bytes()).hexdigest()
    library(p)
    previous = stores(p)

    def ask_delete():
        button(record(p, title), "Удалить").click()
        return p.get_by_role("dialog")

    button(ask_delete(), "Отмена").click()
    assert stores(p) == previous
    d = ask_delete()
    p.evaluate("""() => {const proto=IDBObjectStore.prototype,del=proto.delete;
      proto.delete=function(...args){const result=del.apply(this,args);
        if(this.name==='snapshots'){proto.delete=del;result.addEventListener('success',()=>this.transaction.abort())}
        return result}}""")
    button(d, "Удалить испытание").click()
    expect(p.get_by_text("Транзакция прервана.", exact=False).first).to_be_visible()
    assert stores(p) == previous
    d = ask_delete()
    other = new_page(c, url)
    open_record(other, title)
    raw_field(other, 2, "down", 1).fill("1,7500")
    save(other)
    winner = stores(other)
    button(d, "Удалить испытание").click()
    expect(p.get_by_role("alert").filter(has_text="изменилась")).to_be_visible()
    assert stores(other) == winner
    button(p, "Обновить список").click()
    button(ask_delete(), "Удалить испытание").click()
    expect(record(p, title)).to_have_count(0)
    left = stores(p)
    assert (
        not left["snapshots"]
        and not left["checkpoints"]
        and len(left["heads"]) == 1
        and left["heads"][0]["deleted"]
    )
    assert len(left["receipts"]) == 1
    assert hashlib.sha256(backup.read_bytes()).hexdigest() == backup_hash
    assert not button(p, "Скачать файл испытания").count()
    c.close()
    return {
        "batch": summary,
        "errors": codes,
        "deleteCancelled": True,
        "deleteAborted": True,
        "deleteConflictPreservedWinner": True,
        "downloadSha256AfterDelete": backup_hash,
    }


def concurrent(b, args, tmp, url):
    c = b.start(tmp / "concurrent")
    a = new_page(c, url)
    title = "Синтетика 04Г · конкуренция"
    button(a, "Загрузить пример T06").click()
    label(a, title)
    save(a)
    p = new_page(c, url)
    open_record(p, title)
    raw_field(a, 1, "up", 1).fill("11,00")
    raw_field(p, 2, "down", 1).fill("22.00")
    stamp = stores(a)
    # Both pages receive native button clicks on the same wall-clock deadline.
    target = a.evaluate("Date.now()+650")
    for page in (a, p):
        button(page, "Сохранить испытание").evaluate(
            "(el,t)=>setTimeout(()=>el.click(), Math.max(0,t-Date.now()))", target
        )
    for page in (a, p):
        page.wait_for_function(
            "['saved','conflict'].includes(document.querySelector('.local-save-status').dataset.state)"
        )
    states = [page.locator(".local-save-status").get_attribute("data-state") for page in (a, p)]
    assert sorted(states) == ["conflict", "saved"], states
    win, lose = (a, p) if states[0] == "saved" else (p, a)
    confirmed = db(win, title)
    assert len(stores(win)["receipts"]) == len(stamp["receipts"]) + 1
    lost = issue_download(lose, tmp / "loser.json")["payload"]["trial"]["inputs"]["positions"]
    stored = confirmed["value"]["trial"]["inputs"]["positions"]

    def changed(rows):
        return rows[0]["observations"]["up"][0]["raw"], rows[1]["observations"]["down"][0]["raw"]

    assert {changed(lost), changed(stored)} == {("11,00", "0"), ("0", "22.00")}
    # An old tab with no new run attempts to write after the winner saves a newly calculated report.
    lose.close()
    stale = new_page(c, url)
    open_record(stale, title)
    calculate(win)
    run, report, _ = fix_pdf(win, tmp / "winner.pdf")
    save(win)
    full = db(win, title)
    raw_field(stale, 2, "up", 3).fill("-2,000")
    button(stale, "Сохранить испытание").click()
    expect(stale.locator(".local-save-status")).to_have_attribute("data-state", "conflict")
    assert (
        db(stale, title) == full
        and full["value"]["runs"][-1]["runId"] == run
        and full["value"]["reports"][-1]["reportId"] == report
    )
    c.close()
    return {
        "outcomes": states,
        "winningPair": changed(stored),
        "exportedLosingPair": changed(lost),
        "historyWinner": [run, report],
    }


def crash(b, args, tmp, url):
    profile = tmp / "crash-only"
    c = b.start(profile)
    p = new_page(c, url)
    title = "Синтетика 04Г · аварийное завершение"
    button(p, "Новый расчёт").click()
    label(p, title)
    raw_field(p, 1, "up", 1).fill("13,000")
    save(p)
    before = stores(p)
    # Browser-controlled close while the next autosave is pending.
    p.get_by_label("Автоматически сохранять изменения").check()
    hold_digest(p)
    raw_field(p, 1, "up", 1).fill("14,000")
    p.wait_for_function("!!window.qaRelease")
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saving")
    p.close()
    p = new_page(c, url)
    open_record(p, title)
    assert stores(p) == before and raw_field(p, 1, "up", 1).input_value() == "13,000"
    # Kill only this test browser's own process, identified via its own CDP session and private profile path.
    p.get_by_label("Автоматически сохранять изменения").check()
    hold_digest(p)
    raw_field(p, 1, "up", 1).fill("15,000")
    p.wait_for_function("!!window.qaRelease")
    expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saving")
    browser_cdp = c.browser.new_browser_cdp_session()
    processes = browser_cdp.send("SystemInfo.getProcessInfo")["processInfo"]
    pid = next(int(r["id"]) for r in processes if r["type"] == "browser")
    cmdline = (Path("/proc") / str(pid) / "cmdline").read_bytes().split(b"\0")
    assert ("--user-data-dir=" + str(profile)).encode() in cmdline
    with c.expect_event("close"):
        os.kill(pid, 9)
    resumed = b.start(profile)
    p = new_page(resumed, url)
    open_record(p, title)
    assert stores(p) == before and raw_field(p, 1, "up", 1).input_value() == "13,000"
    resumed.close()
    return {
        "closedDuring": "saving",
        "processTerminatedDuring": "saving",
        "lastConfirmed": "13,000",
        "allStoresUnchanged": True,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("case", choices=("fault", "concurrent", "crash"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as d, static_site(args.site.resolve()) as url, sync_playwright() as pw:
        result = {"fault": fault, "concurrent": concurrent, "crash": crash}[args.case](
            Browser(pw, args), args, Path(d), url
        )
        save_json(args.output / (args.case + ".json"), result)
        print("PASS", args.case)


if __name__ == "__main__":
    main()
