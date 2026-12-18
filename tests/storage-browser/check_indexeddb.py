"""Run the IndexedDB contract against native Chromium. Requires Playwright for Python and Chromium."""
import argparse
from contextlib import contextmanager
from pathlib import Path
import socket
import subprocess
import time
import tempfile
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
MODULE = "/tests/storage-browser/indexedDb.ts"


@contextmanager
def server():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    with subprocess.Popen(["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", str(port),
                           "--strictPort"], cwd=ROOT, stdout=subprocess.DEVNULL) as proc:
        try:
            for _ in range(100):
                try:
                    with urlopen(url, timeout=1):
                        break
                except OSError:
                    if proc.poll() is not None:
                        raise RuntimeError("Vite exited")
                    time.sleep(0.1)
            else:
                raise RuntimeError("Vite unavailable")
            yield url
        finally:
            proc.terminate()


def restored_editor(page):
    opened = page.evaluate("async path => (await import(path)).restoredMatrix()", MODULE)
    position = opened["positionId"]

    def persisted():
        return page.evaluate("async ([p, id]) => (await import(p)).readRestoredMatrix(id)", [MODULE, opened["trialId"]])

    page.reload()
    page.get_by_role("button", name="Продолжить испытание", exact=True).click()
    field = page.get_by_role("textbox", name=f"{position} up повтор 3, мм", exact=True)
    assert field.input_value() == "−0,00100"
    repeats = page.locator(f'tr:has([id="{position}-targetMm"]) input[id*="-raw-up-"]')
    assert repeats.evaluate_all("xs => xs.map(x => x.id.split('-').at(-1))") == ["1", "2", "3", "4", "5"]
    empty = page.get_by_role("textbox", name=f"{position} up повтор 1, мкм", exact=True)
    empty.focus()
    empty.press("Tab")
    assert persisted()["up"][-1]["raw"] is None
    field.fill("−0,002000")
    target = page.get_by_role("textbox", name=f"{position} координата, мм", exact=True)
    target.fill("300")
    page.get_by_role("button", name="Сохранить испытание", exact=True).click()
    page.locator(".g5-context [role=status]", has_text="Сохранено").wait_for()
    result = persisted()
    assert result["revision"] == opened["revision"] + 1 and result["coords"] == opened["target"]
    assert [o["repeat"] for o in result["up"]] == [5, 4, 3, 2, 1]
    assert result["up"][-1]["raw"] is None
    assert result["up"][2] == {"repeat": 3, "sourceUnit": "mm", "raw": "−0,002000"}
    page.reload()
    page.get_by_role("button", name="Продолжить испытание", exact=True).click()
    assert field.input_value() == "−0,002000"
    page.set_viewport_size({"width": 320, "height": 760})
    mobile_row = page.locator(".mobile-pos")
    assert mobile_row.get_by_role("textbox", name=f"{position} up повтор 3, мм", exact=True).input_value() == "−0,002000"
    print("PASS editor restores original unit, repeat address and null; editing one raw preserves wire order; save excludes measured coordinate buffer")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--chromium", help="path to a Chromium or Chrome for Testing executable")
    args = parser.parse_args()
    with server() as url, tempfile.TemporaryDirectory() as profile, sync_playwright() as playwright:
        browser = playwright.chromium.launch_persistent_context(profile, executable_path=args.chromium)
        try:
            page = browser.new_page()
            page.goto(url)
            for check in ("verifyNativeRepository", "verifyOpening", "verifyCheckpointReservations"):
                messages = page.evaluate("async ([path, name]) => (await import(path))[name]()", [MODULE, check])
                for message in messages:
                    print("PASS", message)
            restored_editor(page)
            baseline = page.evaluate("async path => (await import(path)).quotaBaseline()", MODULE)
            browser.close()
            browser = playwright.chromium.launch_persistent_context(profile, executable_path=args.chromium)
            page = browser.new_page()
            session = page.context.new_cdp_session(page)
            session.send("Storage.overrideQuotaForOrigin", {"origin": url, "quotaSize": 32768})
            page.goto(url)
            print("PASS real Chromium quota refusal:", page.evaluate(
                "async ([path, baseline]) => (await import(path)).quotaProbe(baseline)", [MODULE, baseline]))
            print("Chromium", browser.browser.version)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
