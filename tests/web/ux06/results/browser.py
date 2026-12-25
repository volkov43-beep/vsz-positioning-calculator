"""Run only on the offline stand in a fresh profile. Arguments: HTML INPUT SHOTS [chromium]."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import sys, json, math
html, inp, shots = map(Path, sys.argv[1:4])
shots.mkdir(exist_ok=True, parents=True)
refs = inp/'20_REFERENCES'
control = refs/'04_EXAMPLE/UI_DATA.json'
ui = json.loads(control.read_text())
if not __debug__: raise SystemExit("Run without -O")

with sync_playwright() as pw:
    opts = {'executable_path':str(Path(sys.argv[4]).resolve())} if len(sys.argv)>4 else {}
    b=pw.chromium.launch(args=['--disable-gpu','--disable-dev-shm-usage'], **opts)
    ctx=b.new_context(offline=True,viewport={'width':1292,'height':900})
    p=ctx.new_page()
    p.set_default_timeout(4500)
    errors=[]; requests=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.on("console",lambda m:errors.append(m.text[:200]) if m.type=="error" else None)
    ctx.on("request",lambda r:requests.append(r.url[:60]) if r.url.startswith("http") else None)
    p.goto(html.resolve().as_uri())
    L=p.locator
    def button(t):return p.get_by_role("button",name=t,exact=True)
    def wait():p.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
    def width(w):
        p.set_viewport_size(dict(width=w,height=900))
        wait()
    def layout(tag):
        wait()
        m=p.evaluate('''()=>[innerWidth,document.documentElement.scrollWidth,document.body.scrollWidth]''')
        assert max(m)==m[0],(tag,m)
        print("layout",tag,m,"OK")
    def snap(name,full=False):
        layout(name)
        p.screenshot(path=shots/(name+".png"),full_page=full)
    def tools():
        if not L('[data-tools]').evaluate('x=>x.open'): L('[data-tools]>summary').click()
    def choose(name):
        main=L('main>.v6-tools')
        if not main.evaluate('x=>x.open'):main.locator('summary').click()
        button(name).click()
        L('[data-case="'+name+'"]').wait_for()
        main.locator('summary').click()
        wait()
    def load(k):
        f=control if k==0 else refs/f"05_PRC/qa-modes/final/example-{k}.json"
        p.set_input_files('input[type=file]',f)
        L('[data-case="'+f.name+'"]').wait_for()
        if k: L('[data-count]').wait_for()
        p.evaluate('window.scrollTo(0,0)');wait()
    def selected(series,i):
        selector=f'[data-series="{series}"] [data-index="{i}"]'
        expect(L(selector)).to_have_attribute("aria-pressed","true")
        expect(L(selector)).to_be_focused()
    def event():return json.loads(L('[data-tools] pre').text_content())
    def rtn():
        L('[data-return]').press("Enter")
        L('[data-active=T07]').wait_for()
    def cell(a):
        el=L('[data-address="'+a+'"]')
        expect(el).to_be_focused()
        return el.input_value()
    def view(n):L('[aria-label="Вид графика"]').select_option(str(n))
    print("Chromium",b.version,"offline file://")
    L('[data-total=A]').wait_for()
    load(0)
    assert L('[data-line]').count()==2
    assert L('[data-index]').count()==22
    for w in [1440,1292,1024,768,390,320]:
        width(w);snap(f"EX-{w}",True)
        p.get_by_text("Таблица точек",exact=True).click()
        layout(f"points-{w}")
        p.get_by_text("Таблица точек",exact=True).click()
        L('[data-total=A]').press("Enter");layout(f"formula-{w}")
        p.get_by_text("Формулы и промежуточные вычисления",exact=True).click()
        p.evaluate("window.scrollTo(0,0)")
    width(1292)
    data=L('[data-line]').evaluate_all("xs=>xs.map(x=>[getComputedStyle(x).stroke,getComputedStyle(x).strokeWidth,getComputedStyle(x).strokeDasharray])")
    assert data==[['rgb(23, 91, 217)','2px','none'],['rgb(203, 81, 29)','2px','none']],data
    print("Mean strokes",data)
    for series,letter,expected in [("meanDown","down","a4"),("meanUp","up","h8")]:
        marks=L(f'[data-series="{series}"] [data-index]')
        assert expected in marks.first.locator('path').get_attribute('d')
        xy=marks.evaluate_all('xs=>xs.map(e=>{let t=e.transform.baseVal[0].matrix;return [t.e,t.f]})')
        points=next(s["points"] for s in ui["series"] if s["id"]==series)
        for axis,key in enumerate(["x","y"]):
            a,bp=points[0][key],points[-1][key]
            for n,row in enumerate(points):
                v=xy[0][axis]+(xy[-1][axis]-xy[0][axis])*(row[key]-a)/(bp-a)
                assert abs(v-xy[n][axis])<0.001
        for i,row in enumerate(ui["observations"]):
            L(f'[data-series="{series}"] [data-index="{i}"]').click()
            selected(series,i)
            side=L('.v6-side.'+letter+' .v6-cells button')
            assert side.count()==5
            for j,v in enumerate(row[letter]):
                assert str(v).removesuffix(".0")+" мкм" in side.nth(j).get_attribute("aria-label")
            side.nth(2).click()
            addr=chr(67+i*2+int(letter=="up"))+"6"
            assert float(cell(addr))==row[letter][2]
            go=event()["payload"]
            assert go["back"]["point"]["series"]==series and go["back"]["point"]["repeat"] is None
            assert go["target"]["cell"]==dict(positionId=f"sample-{i+1:02}",direction=letter,repeat=3)
            rtn();selected(series,i)
        print("geometry / source / restore",series,11,55,"OK")
    view(0)
    L('[aria-label=Подход]').select_option("3")
    button("Увеличить").click()
    L('.v6-legend button').last.click()
    el=L('[data-series=rawDown] [aria-pressed=true]')
    el.press('Home')
    for _ in range(3):p.keyboard.press('ArrowRight')
    selected("rawDown",3)
    p.keyboard.press('Enter')
    expect(L('.v6-read')).to_be_focused()
    for _ in range(5):p.keyboard.press('Tab')
    assert "I6" in p.evaluate("document.activeElement.getAttribute('aria-label')"),p.evaluate('document.activeElement.outerHTML')[:220]
    p.keyboard.press('Enter')
    cell("I6")
    print("V1",event())
    width(390);rtn();selected("rawDown",3)
    assert L('[data-line]').count()==1 and button("1∶1").count()==1
    print("V2",event())
    snap("return-I6-390")
    width(1292);button("1∶1").press('Enter')
    button("Шире").click()
    p.keyboard.press("Escape")
    expect(button("Шире")).to_be_focused()
    view(3)
    L('.v6-side.up .v6-cells button').first.click()
    cell("J4");assert event()["payload"]["back"]["point"]["direction"]=="both"
    rtn();selected("meanBoth",3)
    view(2)
    assert L('[data-line]').count()==6
    L('[data-total=E]').click()
    L('[data-field-key=E_down]').click()
    assert L('[data-source=mean_max_down] button').count()==2
    snap("maxima-1292")
    for k in L('[data-field-key]').evaluate_all('xs=>xs.map(x=>x.dataset.fieldKey)'):
        L(f'[data-field-key="{k}"]').click()
        assert "мкм" in L(f'[data-formula="{k}"]').inner_text()
    L('[data-field-key=R]').click()
    snap("R-formula")
    button("Проверить состав протокола").click()
    expect(L('[data-preview]')).to_contain_text("0/4")
    snap("contents-0")
    button("Открыть отчёт PR-C").click()
    expect(L('article.eng-report')).to_be_visible()
    print("EX-DIR 12 substitutions, both maxima, 0/4, Report PR-C HTML OK")
    choose("Совпадения")
    L('[data-series=meanDown] [data-index="0"]').focus()
    p.keyboard.press("End");p.keyboard.press("ArrowDown")
    selected("meanUp",10)
    p.keyboard.press("ArrowUp")
    selected("meanDown",10)
    expect(L('.v6-read .v6-warning button')).to_have_count(2)
    snap("ties")
    p.emulate_media(forced_colors="active");snap("contrast");p.emulate_media(forced_colors="none")
    for n in [3,4]:
        choose(f"{n}/4")
        button("Проверить состав протокола").click()
        expect(L('[data-preview]')).to_contain_text(f"{n}/4")
    tools();button("F01").click()
    expect(button("Проверить состав протокола")).to_be_disabled()
    expect(button("Открыть отчёт PR-C")).to_be_disabled()
    assert L('[data-preview]').count()==0
    L('.v6-warning button').first.click()
    expect(L('[data-active=T04]')).to_contain_text("expansion")
    button("Отменить ошибочный ввод").click();rtn()
    expect(button("Проверить состав протокола")).to_be_enabled()
    print("V10 4/4 F01 blocked, corrected OK")
    for k,n,h in [(3,11,12),(10,11,12),(17,0,6),(6,4,6)]:
        load(k)
        expect(L("[data-count]")).to_have_text(f"{n} из {h}")
        assert L('[data-field-key]').count()==L('[data-metric]').count()==h
        assert button("Открыть отчёт PR-C").count()==0
        assert L('[aria-label="Вид графика"] option').count()==(6 if h==12 else 4)
        if h==6:
            assert not L('[data-field-key^=A],[data-field-key^=R],[data-metric^=A],[data-metric^=R]').count()
            assert "±2s" not in L('[data-u-section]').text_content()
        if k==17:
            expect(L('[data-external=valid]')).to_be_visible()
            L('[data-external=valid]').scroll_into_view_if_needed();snap("angular-17")
        for w in [1292,390,320]:
            width(w);layout(f"mode-{k}-{w}")
        width(1292)
        tools();button("Проверить резерв").click()
        expect(L('[data-active] > [role=status]')).to_contain_text("Проверено восстановление")
        print("reopen",k,n,h,"OK")
    p.evaluate("window.scrollTo(0,0)");snap("mode-6",True)
    L('[data-metric=M] summary').click()
    L('[data-count]').evaluate("x=>x.scrollIntoView({block:'start'})")
    snap("mode-6-U")
    view(0); L('[data-series=raw-up] [data-index="16"]').click()
    L('.v6-side.up .v6-cells button').click()
    cell("AJ4");print("V9",event());assert "страница 2" in L('[data-active=T06]').inner_text()
    rtn();selected("raw-up",16)
    before=L('[data-total]').all_inner_texts()
    button("К выбору метода · раздел 4").press("Enter")
    expect(L('[data-group=method] select')).to_be_focused()
    assert L('.u-form').count()==1
    print("V3",event())
    snap("budget-1292")
    for w in [390,320,768,1024,1440]:
        width(w);layout("budget-"+str(w))
        if w==320:snap("budget-320",True)
    width(1292)
    L('[data-group=device] summary').click()
    length=L('[data-entry=L] input').first
    old=length.input_value();length.fill("")
    button("← К оценке U в разделе 7").press("Enter")
    expect(L('[data-area=uncertainty]')).to_be_focused()
    assert before==L('[data-total]').all_inner_texts() and L('[data-count]').count()==0
    expect(L('[data-u=status]')).to_have_text("Устарело")
    L('[data-u=evaluate]').click()
    L('.u-warning button').first.wait_for()
    print("missing",L('.u-warning button').all_inner_texts())
    L('.u-warning button').first.click()
    expect(L('[data-entry=L] input').first).to_be_focused()
    length.fill(old)
    L('[data-u=evaluate]').click()
    expect(L('[data-count]')).to_have_text("4 из 6")
    assert before==L('[data-total]').all_inner_texts()
    tools();button("Конфликт").click();assert not L('[data-count]').count()
    expect(button("Проверить состав протокола")).to_be_disabled()
    button("Конфликт").click()
    expect(L('[data-count]')).to_have_text("4 из 6")
    print("U edit, stale, correction, conflict, re-evaluation OK")
    L('[data-series=mean-down] [data-index="3"]').click()
    L('.v6-side.down .v6-cells button').first.click()
    tools();button("Отозвать запуск").click();rtn()
    assert L('[data-line],[data-count],[data-total],[data-preview]').count()==0
    expect(L('[data-active]')).to_contain_text("Запуск изменился")
    snap("stale")
    choose("Координаты")
    button("К выбору метода · раздел 4").click()
    L('[data-u=proof]').fill("Учебное подтверждение процедуры")
    L('[data-u=confirm]').click()
    L('[data-group=method] select').wait_for()
    L('[data-u=evaluate]').click()
    expect(L('[data-u-section=results]')).to_be_visible()
    expect(L('[data-count]')).to_have_text("0 из 12")
    print("PR-C legacy proof / insufficient budget OK")
    print("errors",errors,"HTTP requests",requests)
    assert not errors and not requests
    print("PASS")
    b.close()
