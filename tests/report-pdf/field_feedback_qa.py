"""Exercise the first issuance attempt from fresh trials, including touch and keyboard."""
import argparse
import io
from pathlib import Path

import pymupdf
from PIL import Image
from playwright.sync_api import expect, sync_playwright

from readiness_qa import ACTIONS, DATE, INVENTORY, MODEL, SERIAL, TITLE, basic, bind, button, calculate, report

EDIT = "Заполнить недостающие сведения"
LABELS = ["Название испытания", "Дата испытания", "Модель станка", "Заводской или инвентарный номер"]


def activate(page, target, mode):
    if mode == "touch":
        target.tap()
    elif mode == "keyboard":
        # Prove the button is in the ordinary forward tab sequence.
        target.focus()
        page.keyboard.press("Shift+Tab")
        page.keyboard.press("Tab")
        expect(target).to_be_focused()
        page.keyboard.press("Space")
    else:
        target.click()


def screenshot(page, shots, name):
    Image.open(io.BytesIO(page.screenshot(animations="disabled"))).save(shots / (name + ".webp"), quality=90)


def scenario(browser, url, shots, action, mode, partial):
    width = {"touch": 360 if partial else 320, "keyboard": 390, "mouse": 1440}[mode]
    page = browser.new_page(viewport={"width": width, "height": 800}, has_touch=mode == "touch", is_mobile=mode == "touch")
    downloads = []
    page.on("download", lambda event: downloads.append(event.suggested_filename))
    page.goto(url)
    button(page, "Загрузить пример T06").click()
    expect(page.locator(".basic-fields [aria-invalid=true]")).to_have_count(0)
    if partial:
        basic(page, "date").fill(DATE)
        bind(page, "model", MODEL)
        bind(page, "serial", SERIAL)
    metrics = calculate(page)
    article = report(page)
    run_id = article.get_attribute("data-run")
    raw_cells = article.locator("td:has(.eng-raw)")
    measurements = raw_cells.all_text_contents()
    assert len(measurements) == 50
    feedback = page.locator(".report-errors")
    expect(feedback).to_have_count(0)
    page.evaluate("""() => {
        const print = window.print.bind(window);
        window.qaPrintCalls = 0;
        window.print = () => { window.qaPrintCalls++; print(); };
    }""")
    activate(page, button(page, action), mode)
    expect(feedback.get_by_role("alert")).to_contain_text("Заполните обязательные поля")
    expect(feedback.locator("li")).to_have_text(LABELS[:1] if partial else LABELS)
    expect(feedback).to_be_in_viewport(ratio=1)
    expect(button(feedback, EDIT)).to_be_in_viewport(ratio=1)
    expect(page.locator("object[type='application/pdf']")).to_have_count(0)
    assert page.evaluate("window.qaPrintCalls") == 0 and not downloads
    capture = partial and mode == "touch" and action == ACTIONS[2]
    if capture:
        screenshot(page, shots, "01-after-print-360")
    if mode == "keyboard":
        for _ in range(4):
            page.keyboard.press("Tab")
            if button(feedback, EDIT).evaluate("e => e === document.activeElement"):
                break
        expect(button(feedback, EDIT)).to_be_focused()
        page.keyboard.press("Enter")
    else:
        activate(page, button(feedback, EDIT), mode)
    expect(basic(page, "title")).to_be_focused()
    expect(page.locator("label[for=meta-title]")).to_be_in_viewport(ratio=1)
    expect(basic(page, "title")).to_be_in_viewport(ratio=1)
    expect(basic(page, "title")).to_have_accessible_description("Укажите название испытания")
    expect(basic(page, "title")).to_have_css("border-top-color", "rgb(146, 37, 59)")
    invalid = page.locator(".basic-fields input[aria-invalid=true]")
    assert invalid.evaluate_all("xs => xs.map(x => x.id)") == (
        ["meta-title"] if partial else ["meta-title", "meta-date", "meta-model", "meta-serial", "meta-inventory"]
    )
    if capture:
        screenshot(page, shots, "02-title-focused-360")
    basic(page, "title").fill(TITLE)
    expect(basic(page, "title")).not_to_have_attribute("aria-invalid", "true")
    if not partial:
        report(page)
        expect(feedback.locator("li")).to_have_text(LABELS[1:])
        button(feedback, EDIT).click()
        expect(basic(page, "date")).to_be_focused()
        basic(page, "date").fill(DATE)
        bind(page, "model", MODEL)
        report(page)
        expect(feedback.locator("li")).to_have_text(LABELS[3:])
        button(feedback, EDIT).click()
        expect(basic(page, "serial")).to_be_focused()
        group = page.get_by_role("group", name="Номер станка")
        expect(group).to_have_accessible_description("Укажите заводской или инвентарный номер")
        for key in ("serial", "inventory"):
            expect(basic(page, key)).to_have_attribute("aria-invalid", "true")
            assert "meta-number-error" in basic(page, key).get_attribute("aria-describedby").split()
        identifier, value = ("inventory", INVENTORY) if mode == "touch" else ("serial", SERIAL)
        basic(page, identifier).fill(value)
        expect(group.locator("input[aria-invalid=true]")).to_have_count(2)
        bind(page, identifier, value)
        expect(group.locator(".meta-error")).to_have_count(0)
    expect(invalid).to_have_count(0)
    assert report(page).get_attribute("data-run") == run_id
    assert raw_cells.all_text_contents() == measurements
    assert article.locator("[data-metric]").evaluate_all("xs => Object.fromEntries(xs.map(x => [x.dataset.metric,x.value]))") == metrics
    expect(feedback).to_have_count(0)
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    if action == ACTIONS[0]:
        with page.expect_download() as event:
            activate(page, button(page, action), mode)
        with pymupdf.open(event.value.path()) as pdf:
            text = "".join(sheet.get_text() for sheet in pdf)
            assert TITLE in text and article.get_attribute("data-report-id") in text
    elif action == ACTIONS[1]:
        activate(page, button(page, action), mode)
        obj = page.locator("object[type='application/pdf']")
        expect(obj).to_be_visible()
        assert obj.get_attribute("data").startswith("blob:")
    else:
        activate(page, button(page, action), mode)
        page.wait_for_function("window.qaPrintCalls === 1")
        with pymupdf.open(stream=page.pdf(prefer_css_page_size=True), filetype="pdf") as pdf:
            text = "".join(sheet.get_text() for sheet in pdf)
            assert TITLE in text and "Исходные наблюдения" in text
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument("screenshots", type=Path)
    parser.add_argument("--chromium")
    args = parser.parse_args()
    args.screenshots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chromium)
        for mode in ("touch", "keyboard", "mouse"):
            for partial in (True, False):
                for action in ACTIONS:
                    scenario(browser, args.url, args.screenshots, action, mode, partial)
                    print(mode, "3/4" if partial else "0/4", action, "PASS", flush=True)
        browser.close()
