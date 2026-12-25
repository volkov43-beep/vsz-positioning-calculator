"""Offline checks beyond the independent FIX1 scripts. HTML INPUT CHROMIUM OUT."""
from pathlib import Path
import json, sys
from playwright.sync_api import expect, sync_playwright

if not __debug__:
    raise SystemExit("Assertions required")
html, inputs, browser, out = (Path(x).resolve() for x in sys.argv[1:])
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=str(browser), args=["--disable-gpu","--disable-dev-shm-usage"])
    c = b.new_context(offline=True, viewport=dict(width=1292,height=850))
    p = c.new_page()
    p.set_default_timeout(7000)
    errors, requests, rows = [], [], []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: errors.append(m.text[:160]) if m.type=="error" else None)
    c.on("request", lambda r: requests.append(r.url[:80]) if r.url.startswith("http") else None)
    L = p.locator
    def btn(t):
        return p.get_by_role("button",name=t,exact=True)
    def wait():
        p.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
    def width(w):
        p.set_viewport_size(dict(width=w,height=800))
        wait()
    def load(n):
        p.goto("about:blank")
        p.goto(html.as_uri())
        f = inputs/"20_REFERENCES"/("04_EXAMPLE/UI_DATA.json" if not n else f"05_PRC/qa-modes/final/example-{n}.json")
        p.set_input_files('input[type="file"]',f)
        L('[data-case="'+f.name+'"]').wait_for()
        if n:
            L("[data-count]").wait_for()
        wait()
    def command():
        cmd=json.loads(L("[data-tools] pre").text_content())
        assert cmd["type"]=="go"
        return cmd["payload"]
    def log(row):
        print(json.dumps(row,ensure_ascii=False),flush=True)
        rows.append(row)
    def input_field(name):
        return L('[data-u-field="'+name+'"] input')
    def back_u():
        btn("← К оценке U в разделе 7").press("Enter")
        expect(L("[data-area=uncertainty]")).to_be_focused()
        assert not L("[data-count]").count()
        assert L("[data-total]").all_inner_texts()==axis
        L("[data-u=evaluate]").click()
    for w in (1292,320):
        width(w)
        load(6)
        expect(L("[data-count]")).to_have_text("4 из 6")
        axis=L("[data-total]").all_inner_texts()
        btn("К выбору метода · раздел 4").press("Enter")
        expect(L("[data-group=method] select")).to_be_focused()
        L("[data-group=device] summary").click()
        raw=input_field("L.raw").input_value()
        old={i:input_field(i).input_value() for i in ("L.source","L.basis")}
        for i in old:
            assert old[i]
            input_field(i).fill("")
        for i in old:
            back_u()
            warn=L(".u-warning")
            warn.wait_for()
            if not warn.evaluate("n=>n.open"):
                warn.locator("summary").click()
            expect(warn.locator("button")).to_have_count(1)
            warn.locator("button").press("Enter")
            expect(input_field(i)).to_be_focused()
            expect(input_field(i)).to_be_in_viewport()
            expect(L(".u-form")).to_have_count(1)
            assert input_field("L.raw").input_value()==raw
            route=command()
            assert route["target"]["fieldId"]=="u/L" and route["back"]["fieldId"]=="uncertainty"
            if i=="L.basis":
                assert input_field("L.source").input_value()==old["L.source"]
            p.screenshot(path=out/(i+"-"+str(w)+".png"))
            input_field(i).fill(old[i])
            expect(input_field(i)).to_be_focused()
            log(dict(width=w,focus=i,route=route,length=raw))
        back_u()
        expect(L("[data-count]")).to_have_text("4 из 6")
        assert L("[data-total]").all_inner_texts()==axis
        log(dict(width=w,budget="4/6",axisPreserved=True))

    def marker():
        return L('[data-series] [aria-pressed="true"]')
    def state():
        el=marker()
        return el.evaluate("""x=>({
            series:x.parentElement.dataset.series, position:+x.dataset.index+1,
            view:document.querySelector('[aria-label="Вид графика"]').value,
            repeat:document.querySelector('[aria-label="Подход"]')?.value||null,
            expanded:document.querySelector(".v6-plots").classList.contains("v6-wide"),
            visible:Array.from(document.querySelectorAll("[data-line]"),s=>s.dataset.line),
            zoom:document.querySelector(".v6-chart .v6-buttons button[aria-pressed]").ariaPressed
        })""")
    def route_to(side,repeat,metric,source_dir,source_repeat,resize):
        before=state()
        assert before["position"]==4
        address=("J" if side=="up" else "I")+str(3+repeat)
        p.keyboard.press("Enter")
        expect(L(".v6-read")).to_be_focused()
        # Natural traversal only, including opposite side and alternative repeats.
        for _ in range(30):
            p.keyboard.press("Tab")
            if (p.evaluate("document.activeElement.getAttribute('aria-label')") or "").startswith(address+" "):
                break
        else:
            raise AssertionError(address)
        p.keyboard.press("Enter")
        expect(L('[data-address="'+address+'"]')).to_be_focused()
        go=command()
        point=go["back"]["point"]
        dest=go["target"]["cell"]
        assert go["back"]["tab"]=="T07" and go["target"]["tab"]=="T06"
        assert point["metric"]==metric and point["series"]==before["series"] and point["runId"]
        assert point["direction"]==source_dir and point["repeat"]==source_repeat
        assert dest==dict(positionId=point["positionId"],direction=side,repeat=repeat)
        width(resize)
        L("[data-return]").press("Enter")
        expect(marker()).to_be_focused()
        wait()
        expect(marker()).to_be_in_viewport()
        assert state()==before,(before,state())
        assert p.evaluate("document.body.scrollWidth <= innerWidth")
        log(dict(widthOnReturn=resize,address=address,marker=before,go=go,focus=True))
    load(0)
    width(1292)
    # Reach the first marker by Tab from the top. No DOM focus or click on a point.
    for _ in range(40):
        p.keyboard.press("Tab")
        if p.evaluate("document.activeElement.hasAttribute('data-index')"):
            break
    expect(marker()).to_be_focused()
    p.keyboard.press("Home")
    for _ in range(3):
        p.keyboard.press("ArrowRight")
    if state()["series"]!="meanDown":
        p.keyboard.press("ArrowDown")
    assert state()["series"]=="meanDown"
    route_to("up",3,"mean","down",None,320)
    # A deferred expand callback must never steal focus after rapid Escape.
    for _ in range(5):
        btn("Шире").click()
        p.keyboard.press("Escape")
        wait()
        expect(btn("Шире")).to_be_focused()
    print("Immediate Escape and focus after layout 5/5")
    btn("Увеличить").click()
    btn("Шире").click()
    L(".v6-legend button").last.click()
    # After the filter only the selected legend button is disabled.
    def tab_marker():
        for _ in range(28):
            if p.evaluate("document.activeElement.hasAttribute('data-index')"):
                break
            p.keyboard.press("Tab")
        expect(marker()).to_be_focused()
    tab_marker()
    assert state()["expanded"] and state()["zoom"]=="true" and len(state()["visible"])==1
    route_to("up",4,"mean","down",None,1292)
    p.screenshot(path=out/"expanded-return.png")
    p.keyboard.press("Escape")
    for v,metric,preferred,d,j in [(0,"raw","rawDown","down",2),(2,"bounds","upperDown","down",None),
                                     (3,"meanBoth","meanBoth","both",None),(4,"reversal","Bi","both",None),
                                     (5,"repeatability","Ri","both",None)]:
        L('[aria-label="Вид графика"]').select_option(str(v))
        if j:
            L('[aria-label="Подход"]').select_option(str(j))
        btn("Шире").click()
        tab_marker()
        for _ in range(7):
            if state()["series"]==preferred:
                break
            p.keyboard.press("ArrowDown")
        assert state()["series"]==preferred
        route_to("up",5,metric,d,j,320 if v%2==0 else 1292)
        p.keyboard.press("Escape")
    load(0)
    L("main>.v6-tools summary").click()
    btn("Совпадения").click()
    L('[data-case="Совпадения"]').wait_for()
    L("main>.v6-tools summary").click()
    tab_marker()
    p.keyboard.press("Home")
    for _ in range(3):
        p.keyboard.press("ArrowRight")
    if state()["series"]!="meanUp":
        p.keyboard.press("ArrowDown")
    route_to("down",2,"mean","up",None,390)
    assert not errors and not requests,(errors,requests)
    (out/"additional.json").write_text(json.dumps(dict(chromium=b.version,cases=rows,errors=errors,
        http=requests),indent=2,ensure_ascii=False))
    print("PASS • sequential corrections, keyboard, directions, filters, zoom, expansion, resized return and ties")
    b.close()
