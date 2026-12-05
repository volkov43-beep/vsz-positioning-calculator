"""Measure a complete local Excel exchange on a fixed synthetic workload in Chromium."""

import argparse
import copy
import json
import os
import platform
import re
import threading
import time
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory

import psutil
from playwright.sync_api import expect, sync_playwright

from controls import (
    EXPORT,
    FIXTURES,
    HISTORY,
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
from exchange import seal


def uid(n):
    return str(uuid.UUID(int=n + 1000))


def source(path, runs=128, positions=2048):
    file = json.loads((FIXTURES / "03-t06-history.vsz-trial.json").read_text())
    payload = file["payload"]
    trial = payload["trial"]
    trial.update(inputRevision=3, recordRevision=uid(3))
    trial["reportMeta"]["title"] = "Синтетическая матрица · EXCEL-01Б"
    geom = trial["inputs"]
    geom["axis"]["fullTravelMm"] = "1500"
    sample = geom["positions"][0]
    geom["positions"] = []
    lengths = []
    for i in range(positions):
        row = copy.deepcopy(sample)
        row.update(positionId=f"q{i+1}", targetMm=f"{i/2:.3f}")
        for k, obs in enumerate(row["observations"]["up"] + row["observations"]["down"]):
            serial = 10 * i + k
            length = 4096 if serial % 997 == 0 else 128
            prefix = f"+{serial:05}."
            obs["raw"] = prefix + "0" * (length - len(prefix) - 1) + "1"
            lengths.append(length)
        geom["positions"].append(row)
    run, report = payload["runs"][0], payload["reports"][0]
    payload.update(runs=[], reports=[])
    for i in range(runs):
        attempt = copy.deepcopy(run)
        attempt["runId"] = uid(10000 + i)
        payload["runs"].append(attempt)
        if i >= 128:
            continue
        snap = copy.deepcopy(report)
        snap["reportId"] = uid(20000 + i)
        snap["runId"] = snap["reportSnapshot"]["runKey"]["runId"] = attempt["runId"]
        snap["issuances"] = [dict(report["issuances"][0], eventId=uid(30000 + i * 4 + k)) for k in range(4)]
        payload["reports"].append(snap)
    path.write_bytes(seal(file))
    return {
        "positions": positions,
        "uniqueReadings": len(lengths),
        "length128": lengths.count(128),
        "length4096": lengths.count(4096),
        "history": history(payload),
        "canonicalBytes": path.stat().st_size,
    }


class Memory:
    """Sample total resident bytes of Chromium and its descendants, including renderer/worker."""

    def __init__(self, pid):
        self.root = psutil.Process(pid)
        self.stop = threading.Event()
        self.peak = self.samples = 0

    def rss(self):
        total = 0
        for p in [self.root, *self.root.children(recursive=True)]:
            try:
                total += p.memory_info().rss
            except psutil.NoSuchProcess:
                pass
        return total

    def sample(self):
        while not self.stop.wait(0.05):
            self.peak = max(self.peak, self.rss())
            self.samples += 1

    def __enter__(self):
        self.base = self.peak = self.rss()
        self.thread = threading.Thread(target=self.sample, daemon=True)
        self.thread.start()
        self.start = time.perf_counter()
        return self

    def __exit__(self, *exc):
        self.seconds = time.perf_counter() - self.start
        self.stop.set()
        self.thread.join()
        self.peak = max(self.peak, self.rss())

    def result(self):
        return {
            "seconds": round(self.seconds, 3),
            "baseRssMiB": round(self.base / 2**20, 1),
            "peakRssMiB": round(self.peak / 2**20, 1),
            "samples": self.samples,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser")
    parser.add_argument("--html", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        temp = Path(tmp)
        legacy = temp / "scale.vsz-trial.json"
        data = source(legacy)
        result = {
            "fixture": data,
            "os": platform.platform(),
            "logicalCpu": len(os.sched_getaffinity(0)),
            "memoryMiB": round(psutil.virtual_memory().total / 2**20),
            "viewport": [1440, 960],
            "processor": re.search(r"model name\s*:\s*(.*)", Path("/proc/cpuinfo").read_text())[1],
            "sampler": "Chromium process tree, sum RSS every 50 ms; shared pages counted per process",
        }
        full = args.output / "scale.xlsx"

        def launch():
            return pw.chromium.launch(
                executable_path=args.browser, args=["--no-sandbox", "--disable-dev-shm-usage"]
            )

        url = args.html.resolve().as_uri()
        with launch() as browser, browser.new_context(offline=True, viewport={"width": 1440, "height": 960}) as c:
            page = c.new_page()
            page.set_default_timeout(120000)
            page.goto(url)
            result["browser"] = browser.version
            pid = next(
                p["id"]
                for p in browser.new_browser_cdp_session().send("SystemInfo.getProcessInfo")["processInfo"]
                if p["type"] == "browser"
            )
            install(page, review(page, legacy))
            # Finish first paint/layout before starting the export measurement.
            expect(page.locator("#positions")).to_be_visible()
            with Memory(pid) as measurement:
                export(page, full)
            result["export"] = measurement.result()
            result["xlsxBytes"] = full.stat().st_size
            assert history(envelope(full)[1]) == data["history"]
            downloads = []
            page.on("download", lambda d: downloads.append(d))
            button(page, EXPORT).click()
            dialog = page.get_by_role("dialog")
            button(dialog, "Скачать книгу").click()
            expect(dialog).to_contain_text("Формирование книги")
            start = time.perf_counter()
            button(dialog, "Отмена").click()
            expect(dialog).to_have_count(0)
            result["cancelExportSeconds"] = round(time.perf_counter() - start, 3)
            assert not downloads
        with launch() as browser, browser.new_context(offline=True, viewport={"width": 1440, "height": 960}) as c:
            page = c.new_page()
            page.set_default_timeout(120000)
            page.goto(url)
            pid = next(
                p["id"]
                for p in browser.new_browser_cdp_session().send("SystemInfo.getProcessInfo")["processInfo"]
                if p["type"] == "browser"
            )
            with Memory(pid) as measurement:
                start = time.perf_counter()
                dialog = review(page, full)
                result["previewSeconds"] = round(time.perf_counter() - start, 3)
                install(page, dialog)
            result["openIncludingPreview"] = measurement.result()
            assert page.locator('input[id*="-raw-up-1"]').count() == 256
            page.locator(".tools select").first.select_option("q2048")
            expect(page.locator("#q2048-raw-down-5")).to_have_value("+20479." + "0" * 120 + "1")
            page.locator(".tools select").first.select_option("q256")
            page.locator("#q256-raw-down-5").press("Tab")
            expect(page.locator("#q257-targetMm")).to_be_focused()
            page.locator("#q257-targetMm").press("Shift+Tab")
            expect(page.locator("#q256-raw-down-5")).to_be_focused()
            # Real cancellation in an active reader, while the existing editor stays open.
            dialog = pick(page, full)
            expect(dialog).to_contain_text("Проверка файла")
            start = time.perf_counter()
            button(dialog, "Отмена").click()
            expect(dialog).to_have_count(0)
            result["cancelOpenSeconds"] = round(time.perf_counter() - start, 3)
            expect(page.locator("#positions")).to_be_visible()
        with launch() as browser, browser.new_context(offline=True) as c:
            page = c.new_page()
            page.goto(url)
            excessive = temp / "257.vsz-trial.json"
            source(excessive, 257, 1)
            install(page, review(page, excessive))
            button(page, EXPORT).click()
            dialog = page.get_by_role("dialog")
            button(dialog, "Скачать книгу").click()
            expect(dialog.get_by_role("alert")).to_contain_text("256", timeout=120000)
            expect(dialog.get_by_role("radio", name=HISTORY)).to_be_checked()
            dialog.get_by_role("radio", name="Только исходные данные").check()
            with page.expect_download() as downloaded:
                button(dialog, "Скачать книгу").click()
            downloaded.value.save_as(temp / "sources.xlsx")
            assert history(envelope(temp / "sources.xlsx")[1]) == [0, 0, 0]
            result["257Runs"] = "explicit refusal, selection retained; explicit sources download verified"
        (args.output / "performance.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
