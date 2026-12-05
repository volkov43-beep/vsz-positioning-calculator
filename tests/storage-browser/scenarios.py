"""MEETING-04Б. Run against a production build using disposable Chromium profiles."""
import argparse
import contextlib
import functools
import io
import json
import os
import re
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import fitz
from PIL import Image
from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextlib.contextmanager
def static_site(directory):
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=directory))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield "http://127.0.0.1:%d/" % server.server_port
    finally:
        server.shutdown()
        server.server_close()


def button(scope, label):
    return scope.get_by_role("button", name=label, exact=True)


def nav(p, name):
    button(p.get_by_role("navigation"), name).click()


def new_page(c, url):
    p = c.new_page()
    p.goto(url, wait_until="networkidle")
    return p


def save(p):
    button(p, "Сохранить испытание").click()
    expect(p.locator(".local-save-status")).to_contain_text("Сохранено в этом браузере")


def library(p):
    nav(p, "Мои испытания")


def record(p, name):
    return p.locator("article.local-trial").filter(has=p.get_by_role("heading", name=name, exact=True))


def open_record(p, name):
    library(p)
    button(record(p, name), "Открыть").click()
    expect(p.locator("#positions")).to_be_visible()


def expand(details):
    if details.get_attribute("open") is None:
        details.locator(":scope > summary").click()


def metadata(p, group):
    expand(p.locator("details.metadata"))
    expand(p.locator("#meta-group-" + group))


def complete_report_fields(page):
    """Enter synthetic issue details through the same controls as an engineer."""
    for key, value in (("title", "Учебная проверка оси"), ("date", "2024-02-29"),
                       ("model", "СИН-04"), ("serial", "УЧ-0004")):
        field = page.locator("#meta-" + key)
        if field.input_value().strip() or key == "serial" and page.locator("#meta-inventory").input_value().strip():
            continue
        field.fill(value)
        confirmation = button(field.locator(".."), "Записать для этого же объекта")
        if confirmation.count():
            confirmation.click()


def label(p, name):
    metadata(p, "trial")
    p.locator("#meta-title").fill(name)


def snap(p, output, name, element=None):
    if element is not None:
        element.evaluate("e => e.scrollIntoView({block:'center'})")
    data = p.screenshot(animations="disabled")
    Image.open(io.BytesIO(data)).save(output / (name + ".webp"), "WEBP", quality=86, method=5)


def db(p, title):
    # Observations here are read-only and independent of application-level restore/serialization.
    return p.evaluate("""async title => {
      const r = indexedDB.open('vsz-positioning-calculator.trials');
      const conn = await new Promise((resolve,reject) => {r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error)});
      try {
        const req = conn.transaction('snapshots').objectStore('snapshots').getAll();
        const rows = await new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
        const entries = rows.map(row=>({value:JSON.parse(row.payloadJson), token:row.storageVersion}));
        return entries.find(row=>row.value.trial.reportMeta.title === title) ?? null;
      } finally { conn.close(); }
    }""", title)


def stores(p):
    return p.evaluate("""async () => {
      const open=indexedDB.open('vsz-positioning-calculator.trials');
      const db=await new Promise((ok,no)=>{open.onsuccess=()=>ok(open.result);open.onerror=()=>no(open.error)});
      try {
        const names=Array.from(db.objectStoreNames), tx=db.transaction(names,'readonly');
        const all=await Promise.all(names.map(n=>new Promise((ok,no)=>{
          const request=tx.objectStore(n).getAll();request.onsuccess=()=>ok(request.result);request.onerror=()=>no(request.error);
        })));
        return Object.fromEntries(names.map((n,i)=>[n,all[i]]));
      } finally {db.close()}
    }""")


class Browser:
    def __init__(self, playwright, args):
        self.pw = playwright
        self.args = args
        self.requests = []
        self.errors = []

    def start(self, profile, size=(1440, 920)):
        options = dict(headless=True, viewport={"width": size[0], "height": size[1]},
                       locale="ru-RU", args=["--no-sandbox", "--disable-dev-shm-usage"])
        if self.args.browser:
            options["executable_path"] = self.args.browser
        c = self.pw.chromium.launch_persistent_context(str(profile), **options)
        c.set_default_timeout(6500)
        c.on("request", lambda r: self.requests.append((r.method, r.url, r.resource_type)))
        c.on("page", lambda p: p.on("pageerror", lambda e: self.errors.append(str(e))))
        return c


def raw_field(p, i, direction, repeat):
    return p.locator(f"#p{i:02}-raw-{direction}-{repeat}")


def saved_values(row):
    return {f"{r['positionId']}/{d}/{o['repeat']}": o["raw"] for r in row["inputs"]["positions"]
            for d, series in r["observations"].items() for o in series}


def drafts(b, args, root, url):
    title = "Учебный черновик А"
    coords = ["0.000", "20,0", "40.000", "60", "80"]
    raws = ["-0", "abc", "1e-", "−0,00100", " ", "1e-12", "0,"]
    profile = root / "draft"
    c = b.start(profile)
    p = new_page(c, url)
    button(p, "Новый расчёт").click()
    label(p, title)
    for i, target in enumerate(coords, 1):
        p.locator(f"#p{i:02}-targetMm").fill(target)
    for j, raw in enumerate(raws):
        raw_field(p, j % 5 + 1, "down" if j >= 5 else "up", j % 5 + 1).fill(raw)
    save(p)
    snap(p, args.output, "saved", p.locator(".local-save-status"))
    initial = db(p, title)
    assert initial is not None
    p.reload(wait_until="networkidle")
    open_record(p, title)
    for i, target in enumerate(coords, 1):
        expect(p.locator(f"#p{i:02}-targetMm")).to_have_value(target)
    for j, raw in enumerate(raws):
        expect(raw_field(p, j % 5 + 1, "down" if j >= 5 else "up", j % 5 + 1)).to_have_value(raw)
    snap(p, args.output, "restored-draft", p.locator("#p03-targetMm"))
    # Close the browser process, not just its document, then use the same profile and origin.
    c.close()
    c = b.start(profile)
    p = new_page(c, url)
    open_record(p, title)
    assert db(p, title) == initial
    for j, raw in enumerate(raws):
        expect(raw_field(p, j % 5 + 1, "down" if j >= 5 else "up", j % 5 + 1)).to_have_value(raw)
    library(p)
    snap(p, args.output, "catalog", record(p, title))
    widths = []
    for width, zoom in [(390, 100), (360, 100), (320, 100), (320, 200)]:
        p.set_viewport_size({"width": width, "height": 850})
        p.evaluate("pct=>document.documentElement.style.fontSize = pct+'%'", zoom)
        width_result = p.evaluate("""()=>({ viewport:innerWidth, document:document.documentElement.scrollWidth,
                                         rootPx: getComputedStyle(document.documentElement).fontSize })""")
        assert width_result["viewport"] == width_result["document"] == width, width_result
        expect(button(record(p, title), "Открыть")).to_be_visible()
        widths.append(width_result)
        if width == 390:
            snap(p, args.output, "mobile-390", record(p, title).get_by_role("heading"))
        if width == 320 and zoom == 200:
            snap(p, args.output, "mobile-320-text200", record(p, title).get_by_role("heading"))
        button(record(p, title), "Открыть").click()
        field = raw_field(p, 1, "up", 1)
        expect(field).to_have_value("-0")
        assert p.evaluate("document.documentElement.scrollWidth === innerWidth"), (width, zoom, "editor overflow")
        field.focus()
        expect(field).to_be_focused()
        if width == 320 and zoom == 200:
            snap(p, args.output, "mobile-editor", field)
        library(p)
    c.close()
    return {"coordinates": coords, "raw": raws, "restoredAcrossProcess": True, "responsive": widths}


def current_metrics(p):
    p.locator("data[data-metric]").first.wait_for(state="attached")
    values = p.locator("data[data-metric]").evaluate_all("els=>Object.fromEntries(els.map(e=>[e.dataset.metric,e.value]))")
    assert len(values) == 12
    return values


def calculate(p):
    p.get_by_role("button", name=re.compile("^(Рассчитать|Пересчитать)$")).click()
    return current_metrics(p)


def save_report(p):
    nav(p, "Отчёт")
    report = p.locator("article[data-report-id]")
    expect(report).to_be_visible()
    ids = {k: report.get_attribute(k) for k in ["data-report-id", "data-run", "data-record-revision"]}
    button(p, "Зафиксировать снимок отчёта").click()
    save(p)
    return ids


def historical(p):
    history = p.locator("details.trial-history")
    expand(history)
    return history


def measurement_trial(b, args, root, url):
    title = "Учебное испытание T06"
    c = b.start(root / "t06")
    p = new_page(c, url)
    button(p, "Загрузить пример T06").click()
    label(p, title)
    p.locator("#meta-number").fill("М04Б-01")
    # Set the identity through the existing explicit same-object confirmation.
    metadata(p, "instrument")
    instrument = p.locator("#meta-instrumentId")
    instrument.fill("УЧ-07")
    button(instrument.locator(".."), "Записать для этого же объекта").click()
    expect(instrument).to_have_attribute("readonly", "")
    orig = calculate(p)
    assert [orig[k] for k in ["B", "Bbar", "M"]] == ["4", "0.8", "2"]
    complete_report_fields(p)
    first = save_report(p)
    with p.expect_download() as pending:
        button(p, "Скачать отчёт PDF").click()
    pdf = root / "t06.pdf"
    pending.value.save_as(pdf)
    with fitz.open(pdf) as doc:
        pdftext = "\n".join(page.get_text() for page in doc)
        assert first["data-report-id"] in pdftext and "М04Б-01" in pdftext and "УЧ-07" in pdftext
        pdf_pages = len(doc)
    save(p)
    before = db(p, title)["value"]
    assert len(before["runs"]) == 1 and len(before["reports"]) == 1
    assert before["reports"][0]["issuances"][-1]["action"] == "pdf-handed-to-browser"
    p.close()
    p = new_page(c, url)
    open_record(p, title)
    nav(p, "Отчёт")
    assert not p.locator("article[data-report-id]").count() and not button(p, "Скачать отчёт PDF").count()
    nav(p, "Испытание")
    history = historical(p)
    entry = history.locator(f"[data-run-id='{first['data-run']}']")
    expand(entry)
    for k in ["B", "Bbar", "M"]:
        expect(entry.locator(f"[data-history-metric='{k}']")).to_have_attribute("value", orig[k])
    snap(p, args.output, "history", entry.locator("summary").first)
    current = calculate(p)
    assert current == orig
    nav(p, "Испытание")
    raw_field(p, 3, "up", 5).fill("0")
    nav(p, "Отчёт")
    assert not p.locator("article[data-report-id]").count() and not button(p, "Скачать отчёт PDF").count()
    nav(p, "Испытание")
    zeros = calculate(p)
    assert list(zeros.values()) == ["0"] * 12
    second = save_report(p)
    assert second["data-run"] != first["data-run"] and second["data-report-id"] != first["data-report-id"]
    after = db(p, title)["value"]
    assert len(after["runs"]) == 3 and after["runs"][0] == before["runs"][0]
    assert len(after["reports"]) == 2 and after["reports"][0] == before["reports"][0]
    assert after["trial"]["inputRevision"] > before["trial"]["inputRevision"]
    nav(p, "Испытание")
    metadata(p, "trial")
    p.locator("#meta-number").fill("М04Б-02")
    save(p)
    last = db(p, title)["value"]
    assert last["trial"]["inputRevision"] == after["trial"]["inputRevision"]
    assert last["trial"]["recordRevision"] != after["trial"]["recordRevision"]
    assert last["reports"] == after["reports"]
    history = historical(p)
    entry = history.locator(f"[data-run-id='{first['data-run']}']")
    expand(entry)
    button(entry, "Открыть исторический отчёт").click()
    old = p.locator(f"article[data-report-id='{first['data-report-id']}']")
    expect(old).to_contain_text("М04Б-01")
    assert "М04Б-02" not in old.inner_text()
    assert not button(old, "Скачать отчёт PDF").count()
    target = p.locator("#p03-targetMm")
    target.fill("777")
    target.press("Enter")
    expect(target).to_have_value("500")
    button(p, "Удалить p03").click()
    expect(p.locator("#position-block-message")).to_contain_text("Удаление заблокировано")
    expect(raw_field(p, 3, "up", 5)).to_have_value("0")
    c.close()
    return {"original": orig, "new": zeros, "runs": len(last["runs"]), "reports": len(last["reports"]),
            "historicalNumber": "М04Б-01", "currentNumber": "М04Б-02", "pdfPages": pdf_pages}


def concurrency(b, args, root, url):
    title = "Учебная запись двух вкладок"
    c = b.start(root / "tabs")
    a = new_page(c, url)
    button(a, "Новый расчёт").click()
    label(a, title)
    save(a)
    btab = new_page(c, url)
    open_record(btab, title)
    s1 = db(a, title)
    acell, bcell = raw_field(a, 1, "up", 1), raw_field(btab, 1, "up", 1)
    acell.fill("11,00")
    save(a)
    s2 = db(a, title)
    assert s1["token"] != s2["token"]
    bcell.fill("22,00")
    button(btab, "Сохранить испытание").click()
    expect(btab.locator(".local-save-status")).to_contain_text("Конфликт редакций")
    expect(bcell).to_have_value("22,00")
    assert db(btab, title) == s2
    button(btab, "Остаться с моими правками").click()
    button(btab, "Разрешить конфликт").click()
    snap(btab, args.output, "conflict", button(btab, "Создать копию моих правок"))
    button(btab, "Создать копию моих правок").click()
    expect(btab.locator(".local-save-status")).to_contain_text("Сохранено в этом браузере")
    expect(bcell).to_have_value("22,00")
    label(btab, title + " — копия")
    save(btab)
    fork = db(btab, title + " — копия")["value"]
    assert saved_values(fork["trial"])["p01/up/1"] == "22,00"
    assert not fork["runs"] and not fork["reports"]
    assert fork["trial"]["trialId"] != s2["value"]["trial"]["trialId"]
    assert db(a, title) == s2

    # Abort an actual readwrite transaction *after* the snapshot put succeeded.
    # All store writes are rolled back by the browser. The network and read path are left intact.
    a.evaluate("""() => {
        const put = IDBObjectStore.prototype.put;
        window.__qaAborted = false;
        IDBObjectStore.prototype.put = function(...args) {
          const request = put.apply(this,args);
          if (this.name === 'snapshots') {
            IDBObjectStore.prototype.put = put;
            const tx = this.transaction;
            request.addEventListener('success', () => { tx.abort(); window.__qaAborted=true; }, {once:true});
          }
          return request;
        }
    }""")
    acell.fill("−12,500")
    nav(a, "Начало")
    button(a.get_by_role("dialog"), "Сохранить и продолжить").click()
    expect(a.locator(".local-save-status")).to_contain_text("Не удалось сохранить")
    cancel = button(a.get_by_role("dialog"), "Остаться в испытании")
    if cancel.is_visible():
        cancel.click()
    expect(acell).to_be_visible()
    expect(acell).to_have_value("−12,500")
    assert a.evaluate("window.__qaAborted") and db(a, title) == s2
    snap(a, args.output, "failure", a.locator(".local-save-status"))
    button(a, "Повторить сохранение").click()
    expect(a.locator(".local-save-status")).to_contain_text("Сохранено в этом браузере")
    checkpoint = db(a, title)
    assert saved_values(checkpoint["value"]["trial"])["p01/up/1"] == "−12,500"
    # Rapid edits under opt-in autosave, then reopen in another tab.
    a.get_by_label("Автоматически сохранять изменения").check()
    for raw in ["1", "1e", "1e-", "1e-7"]:
        acell.fill(raw)
    expect(a.locator(".local-save-status")).to_contain_text("Сохранено в этом браузере")
    last = db(a, title)
    assert saved_values(last["value"]["trial"])["p01/up/1"] == "1e-7"

    # A different connection holds the native lock until the user has already typed past the capture.
    btab.evaluate("""async () => {
      const open = indexedDB.open('vsz-positioning-calculator.trials');
      const db = await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)});
      const tx = db.transaction('heads','readwrite'), store=tx.objectStore('heads');
      const end=performance.now()+12000;
      tx.oncomplete=()=>db.close(); tx.onabort=()=>db.close(); window.__qaRelease=false;
      await new Promise(resolve=>{
        function hold(){const get=store.get('qa-lock');
          get.onsuccess=()=>{resolve(); if (!window.__qaRelease && performance.now()<end) hold()};}
        hold();
      });
    }""")
    a.evaluate("""() => {
      window.__qaCommitted=[];
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value,...rest) {
        const req=put.call(this,value,...rest);
        if(this.name==='snapshots') {
          const x=JSON.parse(value.payloadJson).trial;
          const record={rev:x.inputRevision,raw:x.inputs.positions[0].observations.up[0].raw};
          this.transaction.addEventListener('complete',()=>window.__qaCommitted.push(record),{once:true});
        }
        return req;
      }
    }""")
    acell.fill("4,2500")
    expect(a.locator(".local-save-status")).to_contain_text("Сохранение", timeout=9000)
    acell.fill("4,25001")
    btab.evaluate("window.__qaRelease = true")
    expect(a.locator(".local-save-status")).to_contain_text("Сохранено в этом браузере", timeout=10000)
    ack = a.evaluate("window.__qaCommitted")
    assert [r["raw"] for r in ack] == ["4,2500", "4,25001"] and ack[0]["rev"] < ack[1]["rev"], ack
    assert saved_values(db(a, title)["value"]["trial"])["p01/up/1"] == "4,25001"

    # Delete the original from a different tab; old autosave must observe the tombstone.
    library(btab)
    button(record(btab, title), "Удалить").click()
    dialog = btab.get_by_role("dialog")
    expect(dialog).to_contain_text(title)
    button(dialog, "Удалить испытание").click()
    expect(record(btab, title)).to_have_count(0)
    assert db(a, title) is None
    acell.fill("33")
    expect(a.locator(".local-save-status")).to_contain_text("Конфликт редакций", timeout=10000)
    assert db(a, title) is None
    expect(acell).to_have_value("33")
    assert db(btab, title + " — копия")["value"] == fork
    # The scope of clear-all is this catalogue, foreign IndexedDB databases survive.
    btab.evaluate("""() => new Promise((resolve,reject)=>{const req=indexedDB.open('unrelated-qa');
      req.onsuccess=()=>{req.result.close(); resolve()}; req.onerror=()=>reject(req.error)})""")
    button(btab, "Очистить локальное хранилище калькулятора").click()
    button(btab.get_by_role("dialog"), "Очистить хранилище").click()
    expect(btab.locator("article.local-trial")).to_have_count(0)
    assert db(btab, title + " — копия") is None
    assert "unrelated-qa" in btab.evaluate("async()=> (await indexedDB.databases()).map(d=>d.name)")
    c.close()
    return {"initialRaw": "", "winnerRaw": "11,00", "conflictingCopyRaw": "22,00", "failedSaveKeptRaw": "−12,500",
            "afterAutosave": "1e-7", "twoQueuedCommits": ack, "deletedRecordRevived": False, "unrelatedDbSurvivedClear": True}


def accepted_plan(b, args, root, url):
    title = "Учебный план 04Б"
    c = b.start(root / "plan")
    p = new_page(c, url)
    button(p, "Новый расчёт").click()
    label(p, title)
    button(p, "Учебный план 40–960 мм").click()
    button(p, "Применить план").click()
    expect(p.get_by_role("status").filter(has_text="План применён")).to_be_visible()
    metadata(p, "environment")
    button(p, "Добавить точку температуры").click()
    temp = p.locator(".meta-temperatures input")
    for idx, val in enumerate(["учебная точка", "20,50", "21.00"]):
        temp.nth(idx).fill(val)
    p.locator("input[id$='-raw-up-1']").first.fill("−0,00400")
    save(p)
    opening = db(p, title)["value"]["trial"]
    assert opening["planning"]["accepted"] and opening["conditions"]["temperatures"][0]["start"] == "20,50"
    accepted = opening["planning"]["accepted"]
    expand(p.locator("details.plan-fold").first)
    p.locator("#plan-constraint").fill("учебная черновая правка")
    save(p)
    saved = db(p, title)["value"]["trial"]
    assert saved["planning"]["accepted"] == accepted
    assert saved["planning"]["form"]["constraint"] == "учебная черновая правка"
    assert saved["inputRevision"] == opening["inputRevision"]
    p.reload(wait_until="networkidle")
    open_record(p, title)
    expect(p.locator("input[id$='-raw-up-1']").first).to_have_value("−0,00400")
    metadata(p, "environment")
    expect(p.locator(".meta-temperatures input").nth(1)).to_have_value("20,50")
    expand(p.locator("details.plan-fold").first)
    expect(p.locator("#plan-constraint")).to_have_value("учебная черновая правка")
    target = p.locator("input[id$='-targetMm']").first
    original = target.input_value()
    target.fill("100000")
    save(p)
    expect(target).to_have_value(original)
    assert db(p, title)["value"]["trial"] == saved
    c.close()
    return {"targets": [row["targetMm"] for row in saved["inputs"]["positions"]],
            "draftConstraint": saved["planning"]["form"]["constraint"], "protectedRaw": "−0,00400",
            "temperatureStart": "20,50", "inputRevision": saved["inputRevision"]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", type=Path, required=True, help="production build (npm run build)")
    parser.add_argument("--output", type=Path, required=True, help="destination for screenshots and QA log")
    parser.add_argument("--browser", default=os.environ.get("CHROMIUM"), help="Chromium binary, default Playwright installation")
    parser.add_argument("--only", choices=["drafts", "numeric", "concurrency", "plan"])
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with static_site(args.site.resolve()) as url, tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        runner = Browser(pw, args)
        results = {}
        for name, scenario in [("drafts", drafts), ("numeric", measurement_trial), ("concurrency", concurrency), ("plan", accepted_plan)]:
            if args.only and name != args.only:
                continue
            results[name] = scenario(runner, args, Path(tmp), url)
            print(name, "PASS", flush=True)
        # All user activity uses local data. Reopens may download the same static application again.
        unexpected = [(m, urlparse(u).path, t) for m, u, t in runner.requests
                      if u.startswith(("http:", "https:")) and
                      (not u.startswith(url) or m != "GET" or urlparse(u).query or t not in ("document", "script", "stylesheet"))]
        assert not unexpected, unexpected
        assert not runner.errors, runner.errors
        results["http"] = sorted({(m, urlparse(u).path, t) for m, u, t in runner.requests if u.startswith(url)})
        results["pageErrors"] = runner.errors
        version_browser = pw.chromium.launch(executable_path=args.browser, args=["--no-sandbox"])
        results["chromium"] = version_browser.version
        version_browser.close()
        result_name = "ui-scenarios" + (("-" + args.only) if args.only else "") + ".json"
        (args.output / result_name).write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
