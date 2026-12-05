"""Scale, unsupported profiles and corrupted-file controls for the MEETING-04 acceptance."""

import argparse
import copy
import json
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from acceptance import current_off, independent_rows, save_json
from exchange import OPEN, SUFFIX, canonical, checked, enter, fix_pdf, issue_download, pick, preview, seal
from scenarios import (
    Browser,
    button,
    calculate,
    db,
    label,
    nav,
    new_page,
    open_record,
    save,
    static_site,
    stores,
)

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "docs/meeting-04/exchange-examples/t06-sources.vsz-trial.json"
LONG = "12.5".ljust(4096, "0")


def seed(n, travel="1500", long=False):
    file = checked(BASE)
    trial = file["payload"]["trial"]
    trial["trialId"] = str(uuid4())
    trial["recordRevision"] = str(uuid4())
    title = "Синтетика 04Г · " + str(n) + " позиций · " + travel
    trial["reportMeta"] = {"title": title, "operator": "Учебный исполнитель"}
    trial["origin"] = {"kind": "synthetic", "sourceId": "qa-storage-scale"}
    trial["inputs"]["axis"]["fullTravelMm"] = travel
    template = trial["inputs"]["positions"][0]
    rows = []
    for i in range(n):
        row = copy.deepcopy(template)
        row.update(positionId=f"qa{i + 1:03}", targetMm=str(i * 5) + ".000")
        for direction, series in row["observations"].items():
            for o in series:
                value = (i % 13) + o["repeat"] - (5 if direction == "down" else 0)
                o.update(raw=str(value) + (",00" if o["repeat"] % 2 else ".0"), sourceUnit="um")
        rows.append(row)
    if long:
        rows[-1]["observations"]["down"][-1]["raw"] = LONG
        trial["reportMeta"]["notes"] = "\n".join(
            f"Строка {i:03} · синтетическое описание notes" for i in range(1, 61)
        )
    trial["inputs"]["positions"] = rows
    return json.loads(seal(file))


def scale(b, args, tmp, url):
    measures = []
    for count in (5, 8, 11, 64, 100, 256):
        c = b.start(tmp / ("n" + str(count)))
        p = new_page(c, url)
        p.set_default_timeout(30000)
        f = seed(count, long=count == 256)
        graph = f["payload"]
        title = graph["trial"]["reportMeta"]["title"]
        path = tmp / ("size" + SUFFIX)
        path.write_bytes(seal(f))
        p.evaluate("""() => {let last=performance.now();window.frameGaps=[];
          function tick(t){if(last<t) window.frameGaps.push(t-last);last=t;requestAnimationFrame(tick)} requestAnimationFrame(tick)}""")
        t = time.perf_counter()
        enter(p, path)
        independent_rows(p, graph["trial"])
        opened = round((time.perf_counter() - t) * 1000)
        t = time.perf_counter()
        button(p, "Сохранить испытание").click()
        expect(p.locator(".local-save-status")).to_have_attribute("data-state", "saved", timeout=30000)
        saved = round((time.perf_counter() - t) * 1000)
        assert db(p, title)["value"] == graph
        out = args.output / ("05-large" + SUFFIX) if count == 256 else tmp / ("again" + SUFFIX)
        assert issue_download(p, out) == f
        max_frame_gap = p.evaluate("Math.round(Math.max(0,...window.frameGaps))")
        p.reload()
        t = time.perf_counter()
        open_record(p, title)
        independent_rows(p, graph["trial"])
        reopen = round((time.perf_counter() - t) * 1000)
        p.locator("input[id$='-raw-down-5']").last.focus()
        assert p.evaluate("document.activeElement.id") == f"qa{count:03}-raw-down-5"
        measures.append(
            {
                "positions": count,
                "observations": count * 10,
                "bytes": out.stat().st_size,
                "importAndReadDomMs": opened,
                "saveThroughConfirmationMs": saved,
                "catalogueOpenAndReadDomMs": reopen,
                "maxFrameIntervalMs": max_frame_gap,
                "identical": True,
                "lastFieldFocused": True,
            }
        )
        c.close()
        print("PASS scale", count, flush=True)
    # Reopen a portable file with the long observation, then compare every report table cell with the physical PDF.
    from sys import path as modules

    modules.insert(0, str(ROOT / "tests/report-pdf"))
    from check_cases import compare

    file = seed(5, long=True)
    path = tmp / "long-source.json"
    path.write_bytes(seal(file))
    c = b.start(tmp / "long-writer")
    p = new_page(c, url)
    enter(p, path)
    assert issue_download(p, tmp / "long-export.json") == file
    c.close()
    c = b.start(tmp / "long-reader")
    p = new_page(c, url)
    enter(p, tmp / "long-export.json")
    assert p.locator("#qa005-raw-down-5").input_value() == LONG
    calculate(p)
    _, report, pages = fix_pdf(p, tmp / "long-after-transfer.pdf")
    tables = p.locator("article.eng-report").evaluate("""a => Array.from(a.querySelectorAll('table'),t=>({
        name:t.caption.textContent,rows:Array.from(t.rows,r=>Array.from(r.cells,c=>c.textContent))}))""")
    compare(
        tmp / "long-after-transfer.pdf",
        {"id": report, "tables": tables, "longText": file["payload"]["trial"]["reportMeta"]["notes"]},
    )
    c.close()
    return {"sizes": measures, "longPdfPages": pages, "longRawUnits": len(LONG)}


def outside(b, args, tmp, url):
    results = []
    for n, travel in ((4, "1500"), (5, "0"), (5, "-12"), (5, "2000.1")):
        c = b.start(tmp / (str(n) + "-" + travel))
        p = new_page(c, url)
        file = seed(n, travel)
        path = tmp / "outside.json"
        path.write_bytes(seal(file))
        dialog = preview(p, path)
        status = "Вне поддерживаемого профиля"
        expect(dialog.get_by_text(status, exact=True)).to_be_visible()
        button(dialog, OPEN).click()
        save(p)
        p.close()
        p = new_page(c, url)
        open_record(p, file["payload"]["trial"]["reportMeta"]["title"])
        expect(p.get_by_text(status, exact=True).first).to_be_visible()
        assert issue_download(p, tmp / "out.json") == file
        c.close()
        results.append([n, travel, status])
    return results


def many(b, args, tmp, url):
    c = b.start(tmp / "many-runs")
    p = new_page(c, url)
    title = "Синтетика 04Г · история"
    button(p, "Загрузить пример T06").click()
    label(p, title)
    pairs = []
    for i in range(8):
        if i:
            nav(p, "Испытание")
            p.locator("#p03-raw-up-5").fill(str(20 + i))
        calculate(p)
        nav(p, "Отчёт")
        article = p.locator("article.eng-report")
        expect(article).to_be_visible()
        pairs.append((article.get_attribute("data-run"), article.get_attribute("data-report-id")))
        button(p, "Зафиксировать снимок отчёта").click()
        save(p)
    assert len({a for a, _ in pairs}) == len({a for _, a in pairs}) == 8
    whole = db(p, title)["value"]
    path = tmp / "many-runs.json"
    assert issue_download(p, path)["payload"] == whole
    c.close()
    c = b.start(tmp / "many-receiver")
    p = new_page(c, url)
    enter(p, path)
    current_off(p)
    save(p)
    last = db(p, title)["value"]
    assert last == whole and [(r["runId"], r["reportId"]) for r in last["reports"]] == pairs
    c.close()
    return {
        "runs": len(last["runs"]),
        "reports": len(last["reports"]),
        "bytes": path.stat().st_size,
        "identical": last == whole,
    }


def corrupt(b, args, tmp, url):
    c = b.start(tmp / "rejects")
    p = new_page(c, url)
    title = "Синтетика 04Г · действующий отчёт"
    button(p, "Загрузить пример T06").click()
    label(p, title)
    calculate(p)
    run, rid, _ = fix_pdf(p, tmp / "before-refusals.pdf")
    save(p)
    original = db(p, title)
    initial_stores = stores(p)
    f = checked(ROOT / "docs/meeting-04/exchange-examples/t06-history.vsz-trial.json")
    http = []
    p.on("request", lambda req: http.append(req.url) if req.url.startswith(("http:", "https:")) else None)
    cases = {}
    paths = {
        "sign": (["trial", "inputs", "positions", 2, "observations", "up", 4, "raw"], "-20"),
        "trailingZero": (["trial", "inputs", "positions", 2, "observations", "up", 4, "raw"], "20.0"),
        "coordinate": (["trial", "inputs", "positions", 0, "targetMm"], "1.2"),
        "sourceUnit": (["trial", "inputs", "positions", 0, "observations", "up", 0, "sourceUnit"], "mm"),
        "repeat": (["trial", "inputs", "positions", 0, "observations", "up", 1, "repeat"], 4),
        "trialId": (["trial", "trialId"], "qa-unrelated"),
        "inputRevision": (["trial", "inputRevision"], 800),
        "reportLink": (["reports", 0, "runId"], "qa-missing"),
        "result": (["runs", 0, "axis", "B"], "9"),
    }
    for key, (path, replacement) in paths.items():
        changed = copy.deepcopy(f)
        obj = changed["payload"]
        for component in path[:-1]:
            obj = obj[component]
        obj[path[-1]] = replacement
        cases[key] = (canonical(changed), "FILE_INTEGRITY")
    cases["empty"] = (b"", "FILE_STRUCTURE")
    cases["unknownFormat"] = (seal({**f, "format": "qa-unrelated"}), "FILE_VERSION")
    missing = copy.deepcopy(f)
    missing["payload"]["runs"].clear()
    cases["missingReferencedRun"] = (seal(missing), "FILE_STRUCTURE")
    cases["changedResultResealed"] = (seal(json.loads(cases["result"][0])), "FILE_STRUCTURE")
    outcomes = {}
    for key, (data, code) in cases.items():
        path = tmp / (key + SUFFIX)
        path.write_bytes(data)
        pick(p, path)
        dialog = p.get_by_role("dialog")
        expect(dialog.get_by_role("alert")).to_be_visible()
        dialog.get_by_text("Служебные сведения", exact=True).click()
        expect(dialog.locator("details[open] code")).to_contain_text(code)
        msg = dialog.locator("details[open] code").inner_text()
        assert len(msg) > len(code) + 10 and not button(dialog, OPEN).count()
        button(dialog, "Отмена").click()
        expect(p.locator("article[data-report-id]")).to_have_attribute("data-report-id", rid)
        assert (
            p.locator("article[data-report-id]").get_attribute("data-run") == run and db(p, title) == original
        )
        assert stores(p) == initial_stores and not http
        outcomes[key] = code
    # First test order and whitespace only. The original integrity envelope is retained.
    reordered = {k: f[k] for k in reversed(f)}
    path = tmp / "pretty.json"
    path.write_text(json.dumps(reordered, ensure_ascii=False, indent=4), encoding="utf-8")
    dialog = preview(p, path)
    button(dialog, "Отмена").click()
    assert db(p, title) == original and not http
    c.close()
    return {"rejected": outcomes, "reformatAccepted": True, "requests": http, "priorReport": rid}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("case", choices=("scale", "outside", "many", "corrupt"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as d, static_site(args.site.resolve()) as url, sync_playwright() as pw:
        result = {"scale": scale, "outside": outside, "many": many, "corrupt": corrupt}[args.case](
            Browser(pw, args), args, Path(d), url
        )
        save_json(args.output / (args.case + ".json"), result)
        print("PASS", args.case, flush=True)


if __name__ == "__main__":
    main()
