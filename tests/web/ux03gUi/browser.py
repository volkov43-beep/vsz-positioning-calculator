"""Exercise the standalone synthetic harness, never main.tsx. Start Vite first."""
import json
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

OUT = Path(sys.argv[1])
OUT.mkdir(exist_ok=True, parents=True)
URL = "http://127.0.0.1:5175/tests/web/ux03gUi/index.html"
# 2x reflow: halve the CSS viewport and double the device scale factor.
SIZES = [(1292, 790), (390, 792), (320, 712)]
LAYOUT = """() => {
  const shown = e => e.checkVisibility() && !e.closest("details:not([open]) > :not(summary)") && e.getClientRects().length && e.getBoundingClientRect().width > 0;
  const controls = [...document.querySelectorAll('button,input,select,textarea,summary')].filter(shown);
  const bounds = controls.map(e => e.getBoundingClientRect());
  const issues = [];
  bounds.forEach((a,i) => {
    const name = e => e.dataset.uxTarget || e.textContent.trim().slice(0,36);
    if (a.left < -1 || a.right > innerWidth+1) issues.push(['outside',name(controls[i])]);
    for (const [j,b] of bounds.entries()) {
      if (i<j && Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 &&
          Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)
        issues.push(['overlap',name(controls[i]),name(controls[j])]);
    }
  });
  for (const e of document.querySelectorAll('button,summary,label,h1,h2,h3,legend,.g5-note,.g5-context,td,th')) {
    if (shown(e) && e.clientWidth && (e.scrollWidth>e.clientWidth+2 || e.scrollHeight>e.clientHeight+2))
      issues.push(['clip',e.textContent.slice(0,45)]);
  }
  return {width:innerWidth, pageWidth:document.documentElement.scrollWidth, controls:controls.length, issues};
}"""


def run(browser, width, height, scale):
    touch = width < 1000
    page = browser.new_page(viewport={"width": width // scale, "height": height // scale},
                            device_scale_factor=scale, has_touch=touch, is_mobile=touch, locale="ru-RU")
    page.set_default_timeout(4000)
    errors, external, states, shots = [], [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type in ("warning", "error") else None)
    page.on("request", lambda r: external.append(r.url.split("/")[2]) if r.url.startswith("http") and
            not r.url.startswith("http://127.0.0.1:5175/") else None)
    loc = page.locator

    def open_page(query=""):
        page.goto(URL + query, wait_until="load")
        loc(".g5").wait_for()
        page.evaluate("document.fonts.ready")
        assert page.evaluate("""document.fonts.check('16px "VSZ G5"') && document.querySelector('.g5-brand img').naturalWidth>0""")

    def check(name, capture=False, full=False):
        report = page.evaluate(LAYOUT)
        assert report["width"] == width // scale and report["pageWidth"] == report["width"] and not report["issues"], (width, scale, name, report)
        states.append(dict(state=name, **report))
        if capture and (scale == 1 or name in ("intro", "number", "expanded")):
            filename = f"{width}-{scale*100}-{name}.png"
            page.screenshot(path=str(OUT / filename), full_page=full and scale == 1, animations="disabled")
            shots.append(filename)

    def press(target):
        target.tap() if touch else target.click()

    def navigate(n):
        if loc(".g5-current").is_visible():
            press(loc(".g5-current"))
        press(loc(f'[data-tab="T0{n}"]:visible'))
        assert loc(".g5-tabs [aria-current]").get_attribute("data-tab") == "T0" + str(n)
        page.evaluate("scrollTo(0,0)")

    def focus(key):
        assert page.evaluate("""key => {
          const e=document.activeElement, b=e.getBoundingClientRect();
          return e.dataset.uxTarget===key && b.top>=-1 && b.bottom<=innerHeight+1 &&
            e.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
        }""", key), (width, scale, key, page.evaluate("document.activeElement.outerHTML.slice(0,200)"))

    def target(key):
        return loc(f'[data-ux-target="{key}"]')

    open_page()
    check("intro", True)
    compact = loc(".g5-current").is_visible()
    opener = loc(".g5-current" if compact else ".g5-tools > button")
    opener.focus()
    page.keyboard.press("Enter")
    check("menu", True, True)
    page.keyboard.press("Escape")
    assert opener.evaluate("e=>e===document.activeElement && e.getAttribute('aria-expanded')==='false'")
    if not compact:
        loc(".g5-tabs button").first.focus()
        page.keyboard.press("ArrowRight")
        assert page.evaluate("document.activeElement.dataset.tab === 'T02'")
        page.keyboard.press("Space")
        assert loc(".g5-table").is_visible()
        navigate(1)
    for i in [2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1]:
        navigate(i)
        check(f"nav-{i}")
    navigate(2)
    if compact:
        for i in range(5):
            loc(".g5-topics select").select_option(str(i))
            check("topic-" + str(i))
        loc(".g5-topics select").select_option("1")
    check("standards", True, True)
    navigate(3)
    check("conditions", True, True)
    for fact, key in [("travel", "axis"), ("climate", "temperature"), ("device", "first.cert")]:
        press(target("fact:" + fact))
        focus(key)
        check(key, key == "first.cert")
        if key == "temperature":
            target(key).fill("20,")
            focus(key)
        press(loc(".g5-back"))
        focus("fact:" + fact)
    navigate(4)
    assert "0/4" in loc(".g5-heading").inner_text() and not loc(".g5-alert").count()
    check("blank", True, True)
    navigate(7)
    for i, label in enumerate(["Скачать отчёт PDF", "Предпросмотр PDF", "Распечатать отчёт"]):
        if i == 1:
            target(label).focus()
            page.keyboard.press("Enter")
        else:
            press(target(label))
        assert loc(".g5-alert li").count() == 4
        check("empty-output-" + str(i), i == 0, True)
        press(loc(".g5-alert button").first)
        focus("title")
        assert loc('[aria-invalid="true"]').count() == 5
        press(loc(".g5-back"))
        focus(label)
    navigate(4)
    for key, value in [("title", "Испытание продольной оси"), ("date", "2026-01-15"), ("model", "УЧ-02")]:
        target(key).fill(value)
    assert "3/4" in loc(".g5-heading").inner_text()
    navigate(7)
    action = "Распечатать отчёт"
    press(target(action))
    assert "Заполните обязательные поля" in loc(".g5-alert").inner_text()
    check("issue", True, True)
    press(loc(".g5-alert button"))
    focus("serial")
    assert loc('.g5-pair [aria-invalid="true"]').count() == 2
    assert target("title").input_value() == "Испытание продольной оси"
    check("number", True)
    page.keyboard.press("Tab")
    focus("inventory")
    page.keyboard.type("00-7")
    assert "4/4" in loc(".g5-heading").inner_text() and not loc(".g5-alert").count()
    press(loc(".g5-actions .g5-primary"))
    focus(action)
    check("return", True, True)
    navigate(4)
    for summary in loc(".g5-block > summary").all():
        press(summary)
    for summary in loc(".g5-extra > summary").all():
        press(summary)
    press(page.get_by_text("+ Добавить прибор", exact=True))
    loc('.g5-row').last.locator('input').first.fill("Синтетический образец")
    press(loc(".g5-row").last.locator("button.g5-link"))
    check("confirm-delete")
    press(page.get_by_text("Отмена", exact=True))
    assert loc(".g5-row").last.locator("button.g5-link").evaluate("e=>e===document.activeElement")
    assert loc(".g5-row").last.locator("input").first.input_value() == "Синтетический образец"
    target("corrections").select_option("yes")
    target("correctionDetail").fill("Проверка условия")
    target("speed").fill("-")
    press(loc(".g5-alert button"))
    focus("speed")
    check("field-error", True)
    target("speed").fill("120,0")
    press(loc(".g5-status summary"))
    page.evaluate("scrollTo(0,0)")
    check("expanded", True, True)
    press(loc(".g5-row").last.locator("button.g5-link"))
    press(page.get_by_text("Подтвердить удаление", exact=True))
    assert loc(".g5-row").count() == 1
    check("removed")
    open_page("?long&example")
    check("long", True, True)
    navigate(4)
    check("long-form")
    assert not errors and not external, (errors, external)
    page.close()
    return dict(width=width, height=height, scale=scale, touch=touch, states=states, shots=shots,
                console_and_page_errors=errors, external=external)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_EXECUTABLE"))
    rows = []
    for scale in (1, 2):
        for w, h in SIZES:
            rows.append(run(browser, w, h, scale))
            print(w, h, scale, len(rows[-1]["states"]), "PASS", flush=True)
    (OUT / "browser.json").write_text(json.dumps({"chromium": browser.version, "runs": rows}, indent=2))
    browser.close()
