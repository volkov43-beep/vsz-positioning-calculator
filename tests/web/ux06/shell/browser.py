"""Run with python browser.py /path/to/bench.html /new/evidence [/path/to/chromium].
Playwright launches a disposable profile, serving only the specified HTML on a random loopback port.
"""
import http.server, threading, json, sys, pathlib, re, time
from playwright.sync_api import sync_playwright
html=pathlib.Path(sys.argv[1]).resolve()
out=pathlib.Path(sys.argv[2])
out.mkdir(parents=True,exist_ok=True)
shots=out/'shots'
shots.mkdir(exist_ok=True)
class Page(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  if self.path.split('?')[0]!='/bench.html':
   self.send_error(404);return
  self.send_response(200);self.send_header("Content-Type","text/html; charset=utf-8");self.end_headers()
  self.wfile.write(html.read_bytes())
 def log_message(self,*args): pass
srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),Page)
threading.Thread(target=srv.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{srv.server_port}/bench.html?isolated'
events=[]
errors=[]
def log(case,**data):
 events.append(dict(case=case,**data)); print(case,data,flush=True)
 (out/'results.json').write_text(json.dumps(events,indent=2,ensure_ascii=False))
def shot(p,name):
 p.evaluate("document.fonts.ready")
 p.screenshot(path=shots/(name+".png"),full_page=True,animations='disabled')
def tab(p,n):
 btn=p.locator(f'[data-tab="T0{n}"]:visible')
 if not btn.count(): p.locator('.s6-mobile').click()
 btn.first.click()
 assert p.evaluate('ux062.page.tab')=='T0'+str(n)
def field(p,key):
 return p.locator('[data-ux-target="'+key+'"]')
def jump(p,key):
 p.evaluate("""id=>ux062.send({type:'go',key:ux062.o.key,stamp:ux062.stamp,
 payload:{target:{tab:'T04',fieldId:id,cell:null,point:null},back:null}})""",key)
 f=field(p,key);f.wait_for(state="visible")
 return f
def txt(p,label): return p.get_by_text(label,exact=True).first
def active(p): return p.evaluate('document.activeElement.dataset.uxTarget')
def submit(p,kind,payload=None):
 return p.evaluate("([type,payload])=>ux062.send({type,payload,key:ux062.o.key,stamp:ux062.stamp})",[kind,payload])
def edit(p,key,raw):
 assert submit(p,"draftField",{"fieldId":key,"raw":raw})['status']=='applied'
 return submit(p,"commitField",{"fieldId":key,"raw":raw})
def confirm(p,value=True):
 p.once("dialog",lambda d:d.accept() if value else d.dismiss())
def launch(b,w=1292,ctx=None):
 if not ctx: ctx=b.new_context(viewport={"width":w,"height":850},locale='ru-RU')
 p=ctx.new_page();p.set_default_timeout(4000)
 p.on("pageerror",lambda e: errors.append(str(e)))
 p.goto(url);p.wait_for_selector('.s6-hero')
 return p
def sample(p,alias="Проба"):
 txt(p,"Открыть пример").click()
 assert submit(p,"name",{"raw":alias})["status"]=="applied"
 r=submit(p,"save")
 assert r['status']=="applied",r
 return p.evaluate("ux062.o.version")
def narrow(p):
 return p.evaluate("document.documentElement.scrollWidth-innerWidth")
def audit(b):
 for w in [1440,1292,1024,768,390,320]:
  p=launch(b,w);measures={}
  for n in range(1,8):
   if n>1:tab(p,n)
   assert narrow(p)==0,(w,n,narrow(p))
   if n<5:shot(p,f'{w}-{n}')
   if n==1:
    measures=p.evaluate("""()=>Object.fromEntries(['.s6-top','.s6-side','.s6-hero','.s6-steps','h1'].map(k=>{
     const {x,y,width,height}=document.querySelector(k).getBoundingClientRect();return [k,[x,y,width,height]]}))""")
    assert p.evaluate("[...document.images].every(i=>i.complete&&i.naturalWidth>0)")
    assert p.evaluate("document.fonts.check('14px VSZ06')")
   if n==4:
    for i in range(5):
     p.locator(".s6-groups button").nth(i).click()
     assert narrow(p)==0,(w,i)
  if w in (320,390,1292):
   tab(p,1);txt(p,'Открыть пример').click()
   f=jump(p,'year');assert active(p)=='year'
   f.fill('20хх');p.keyboard.press('Tab')
   p.wait_for_function("ux062.gate[0]?.code==='F03'");tab(p,3)
   txt(p,"Исправить →").click();assert active(p)=='year'
   assert f.input_value()=='20хх'
   assert narrow(p)==0
   shot(p,f"{w}-F03")
   p.keyboard.press('Escape');assert f.input_value()=='2020'
   f.fill("2021");p.keyboard.press("Enter");assert p.evaluate("ux062.o.view.fields.find(f=>f.id==='year').raw")=='2021'
   assert submit(p,"name",{"raw":"СверхдлинноеНазвание"*15})["status"]=="applied"
   assert submit(p,"save")["status"]=="applied"
   assert narrow(p)==0
   p.locator(".s6-foot button").first.click()
   p.wait_for_selector(".s6-records")
   assert p.evaluate("document.querySelector('dialog[open]').scrollWidth <= document.querySelector('dialog[open]').clientWidth")
   p.keyboard.press("Escape")
  if w in (320,1292):
   for n in range(1,8):
    if w==320:
     p.locator('.s6-mobile').focus();p.keyboard.press('Enter')
     p.locator('dialog[open] [data-tab]').first.focus()
    else:p.locator('.s6-side [data-tab]').first.focus()
    p.keyboard.press("End");assert p.evaluate("document.activeElement.dataset.tab")=="T07"
    p.keyboard.press("Home");assert p.evaluate("document.activeElement.dataset.tab")=="T01"
    for _ in range(n-1):p.keyboard.press('ArrowDown')
    assert p.evaluate("getComputedStyle(document.activeElement).outlineStyle")!="none"
    p.keyboard.press("Enter")
    assert p.evaluate("ux062.page.tab")=="T0"+str(n)
   p.locator(".s6-title").focus();p.keyboard.press("Enter");p.keyboard.press("Escape")
   assert p.evaluate("document.activeElement.matches('.s6-title')")
  log("S15",width=w,sections=7,groups=5,overflow=0,geometry=measures,keyboard=w in (320,1292),correction=w in (320,390,1292))
  p.context.close()
def regression(b):
 for key,bad,value,code in [('year','20хх','2021','F03'),('speed','-2','2,5','F04'),('speed','0','15','F04'),('speed','−2','12,5','F04')]:
  p=launch(b);version=sample(p)
  original=p.evaluate('ux062.readBack()')
  p.evaluate('ux062.setAuto(true)')
  f=jump(p,key)
  f.fill(bad);p.keyboard.press('Tab')
  p.wait_for_function("ux062.lastAuto==='blocked'")
  tab(p,5);p.wait_for_timeout(420)
  assert submit(p,"preview")['status']=='blocked' and submit(p,"legacyReport")['status']=='blocked'
  manual=submit(p,"save");assert manual["status"]=='blocked',manual
  assert manual['issues'][0]['code']==code and manual['issues'][0]['target']['fieldId']==key
  assert f.input_value()==bad and active(p)==key
  assert p.evaluate('ux062.readBack()')==original
  f.press("Escape");assert f.input_value()==('2020' if key=='year' else '12')
  f.fill(bad);f.press('Enter')
  f.fill(value);f.press("Enter")
  p.wait_for_function("ux062.lastAuto==='applied'")
  after=p.evaluate('ux062.readBack()')
  assert after['version']!=version
  trial=after['trial']
  assert trial['inputs']==original['trial']['inputs']
  assert (trial['machine']['year'] if key=='year' else trial['conditions']['fields']['speed'])==value
  log(code,raw=bad,field=key,auto='blocked',manual=manual,priorVersion=version,retained={"year":original["trial"]["machine"]["year"],"speed":original["trial"]["conditions"]["fields"]["speed"]},unit=trial['conditions']['fields']['speedUnit'],corrected=value,newVersion=after['version'])
  f.fill('');f.press("Enter");p.wait_for_function("ux062.lastAuto==='applied'")
  assert f.input_value()==''
  p.context.close()
 p=launch(b);version=sample(p)
 p.evaluate("ux062.setAuto(true);ux062.faults.delay=900")
 assert edit(p,"reviewer","Правка перед таймером")['status']=='applied'
 p.wait_for_timeout(480);assert edit(p,'year','20хх')['status']=='blocked'
 p.wait_for_timeout(1100)
 assert p.evaluate("ux062.readBack()")["version"]==version
 log('auto-in-flight',delay=900,changeAt=480,oldVersionIntact=version)
 p.context.close()
def expansion(b):
 p=launch(b)
 v=sample(p)
 original=p.evaluate("ux062.readBack()")
 f=jump(p,"expansion");f.fill("0,,5");confirm(p);f.press("Tab")
 tab(p,6)
 assert submit(p,"save")['issues'][0]['code']=='F01'
 assert f.input_value()=="0,,5" and active(p)=='expansion'
 assert submit(p,"preview")['status']=='blocked'
 assert p.evaluate("ux062.readBack()")==original
 shot(p,"1292-F01")
 f.press("Escape");assert f.input_value()==""
 f.fill("0,5");confirm(p,False);f.press("Enter")
 assert not f.get_attribute('readonly') and p.evaluate("ux062.o.buffer.fields[0].raw")=="0,5"
 confirm(p);f.press("Enter");assert f.evaluate("el=>el.readOnly")
 assert submit(p,"save")["status"]=='applied'
 r=p.evaluate("ux062.readBack()")
 assert r["trial"]["protocol"]["fields"]["expansion"]=="0,5"
 assert r["trial"]["inputs"]==original["trial"]["inputs"]
 assert r["trial"]["machine"]==original["trial"]["machine"]
 log('F01',originalVersion=v,correctedVersion=r['version'],readings="identical",singleConfirmation=True)
 p.context.close()
def navigation(b):
 p=launch(b)
 txt(p,'У меня есть заполненный бланк').click();p.wait_for_selector('.s6-records')
 assert txt(p,'Открыть резервную копию').is_visible()
 p.keyboard.press("Escape")
 p.locator('.s6-hero .primary').click();assert p.evaluate('ux062.page.tab')=='T05'
 txt(p,'Проверить условия').click();txt(p,"Прогрев").click()
 p.locator('[data-ux-target="topic-2-warmup"]').click()
 f=field(p,'warmup');assert active(p)=='warmup'
 f.fill("Три цикла");f.press("Enter");txt(p,"← Вернуться к источнику").click()
 assert active(p)=='topic-2-warmup'
 txt(p,"← Вернуться к источнику").click();assert active(p)=='conditions'
 tab(p,7);field(p,'uncertainty').click()
 assert active(p)=='u/method' and field(p,'u/method').count()==1
 txt(p,"← Вернуться к источнику").click();assert active(p)=='uncertainty'
 tab(p,4);txt(p,'Среда').click()
 field(p,'humidity').select_option("yes")
 f=field(p,'humidityEnd');f.fill("101");f.press("Enter")
 field(p,'humidityStart').fill("30");field(p,'humidityStart').press("Enter")
 field(p,'humidity').select_option("no")
 assert p.evaluate("ux062.gate.length")==0
 field(p,'humidity').select_option("yes")
 assert f.input_value()=="101" and p.evaluate("ux062.gate.length")==1
 log('M03/V3 + S06',returnFocus=['warmup','topic-2-warmup','conditions','u/method','uncertainty'],hidden="101 retained and revalidated")
 p.context.close()
def names(b):
 p=launch(b);txt(p,"Мои испытания").click();p.wait_for_selector('.s6-records')
 name=p.locator(".s6-records input").first;alias='Смена «А» & X'
 name.fill(alias);p.keyboard.press("Escape")
 txt(p,"Мои испытания").click();p.wait_for_selector('.s6-records')
 txt(p,"К плану").click();assert p.evaluate("ux062.page.tab")=="T05"
 txt(p,"Назвать и сохранить").click();p.wait_for_selector('.s6-records');assert name.input_value()==alias
 assert p.evaluate("ux062.o.view.missing.length")==4
 p.evaluate("ux062.faults.write=true");assert submit(p,'save')['status']=='failed'
 assert name.input_value()==alias and p.evaluate("ux062.o.version")==None
 p.evaluate("ux062.faults.write=false;ux062.faults.label=true")
 assert submit(p,'save')['status']=='failed'
 assert name.input_value()==alias and p.evaluate("ux062.o.retry")
 v=p.evaluate("ux062.o.version");assert v
 shot(p,"F02-retry")
 p.evaluate("ux062.faults.label=false")
 assert edit(p,"year","2024")["status"]=="applied"
 txt(p,'Повторить запись имени').click()
 p.wait_for_function("ux062.o.label && !ux062.o.retry")
 assert p.evaluate("ux062.o.version")==v
 assert not p.evaluate("ux062.o.view.title")
 assert p.evaluate("ux062.o.dirty") and p.evaluate("ux062.readBack()")['trial']['machine'].get('year')!='2024'
 p.evaluate("ux062.setAuto(true)");assert not p.evaluate('ux062.o.auto')
 submit(p,'name',{'raw':'А-черновик'})
 confirm(p);p.evaluate("ux062.action({type:'tool',name:'new'})")
 assert p.evaluate("ux062.o.buffer.nameDraft")==None
 submit(p,'name',{'raw':'Б'})
 assert submit(p,"save")['status']=='applied'
 awaitB=p.evaluate("ux062.o.version")
 p.evaluate('ux062.resume(ux062.parked[0])')
 assert p.evaluate("ux062.o.buffer.nameDraft")=="А-черновик"
 confirm(p);assert submit(p,'discard')['status']=="applied"
 assert p.evaluate("ux062.o.label")==alias
 p.evaluate("ux062.copy()")
 assert not p.evaluate("ux062.o.label") and not p.evaluate("ux062.o.version")
 p.reload();p.evaluate("ux062.catalogue()");entries=p.evaluate('ux062.entries')
 assert len(entries)==2 and {x["label"] for x in entries}=={alias,"Б"}
 log("F02/V7",entries=2,versionRetry=v,second=awaitB,noTitle=True)
 a=next(x for x in entries if x['label']==alias)
 assert submit(p,"open",a)["status"]=="applied"
 q=launch(b,ctx=p.context);assert submit(q,"open",a)['status']=='applied'
 assert edit(p,"year","2020")['status']=='applied'
 assert submit(p,"save")['status']=='applied'
 submit(q,'name',{'raw':'Осталось в Б'})
 edit(q,"speed","-2")
 assert submit(q,"save")['status']=='blocked'
 assert edit(q,"speed","12")['status']=='applied'
 result=submit(q,"save")
 assert result['status']=='conflict',result
 assert q.evaluate("ux062.o.buffer.nameDraft")=='Осталось в Б'
 assert q.evaluate("ux062.readBack()")==p.evaluate("ux062.readBack()")
 assert q.evaluate("ux062.o.version")==v
 assert submit(q,'open',a)['status'] in ("cancelled","conflict")
 shot(q,"F02-conflict")
 log("F02/V8",twoTabs=result,retainedVersion=v)
 p.context.close()
def modes(b):
 p=launch(b);v=sample(p,"Общее имя");original=p.evaluate("ux062.readBack()")
 tab(p,2);p.locator(".s6-field select").nth(1).select_option("deviation")
 confirm(p,False);txt(p,"Расширенная запись · 2016").click()
 assert p.evaluate('ux062.readBack()')==original
 confirm(p);txt(p,"Расширенная запись · 2016").click()
 assert p.evaluate("ux062.o.branch")=="mode"
 tab(p,4);shot(p,"mode-before")
 f=field(p,"title");f.fill("Тестовая ось");f.press("Enter")
 tab(p,5);confirm(p,False);txt(p,"Принять учебный план").click();assert p.evaluate("!ux062.o.mode")
 confirm(p);txt(p,"Принять учебный план").click()
 p.wait_for_function("!!ux062.o.mode")
 tab(p,4);assert f.evaluate('e=>e.readOnly')
 shot(p,"mode-fixed")
 submit(p,"name",{"raw":"Общее имя"})
 r=submit(p,"save");assert r["status"]=="applied",r
 p.reload();txt(p,"У меня есть заполненный бланк").click()
 p.wait_for_selector('.s6-record');entries=p.evaluate('ux062.entries')
 assert len(entries)==2 and all(x['label']=='Общее имя' for x in entries)
 for branch in ['mode','legacy']:
  e=next(x for x in entries if x['branch']==branch)
  assert submit(p,'open',e)['status']=='applied'
  assert p.evaluate("ux062.page.tab")=="T06"
  assert p.evaluate("ux062.o.id")==e["trialId"]
 assert p.evaluate('ux062.readBack()')==original
 log("M01/M02/S03",sameName=True,reopen=[i["branch"] for i in entries],legacyVersion=v,mode="accepted/locked",book="slot only")
 p.context.close()
def offline(b):
 ctx=b.new_context(offline=True);p=ctx.new_page()
 requests=[];p.on("request",lambda r:requests.append(r.url.split(':')[0]))
 p.goto(html.as_uri());p.wait_for_selector(".s6-hero")
 tab(p,4);assert p.evaluate("document.fonts.check('14px VSZ06') && document.images[0].naturalWidth>0")
 assert not any(k in ['http','https'] for k in requests)
 txt(p,"Мои испытания").click();p.wait_for_selector('.s6-records')
 p.keyboard.press("Escape")
 tab(p,1);txt(p,'Открыть пример').click()
 with p.expect_download() as event: p.evaluate("ux062.download()")
 data=event.value.path().read_bytes()
 assert len(data)>100
 before=p.evaluate('ux062.o.id')
 p.evaluate("ux062.action({type:'tool',name:'new'})")
 assert p.evaluate("ux062.o.id")!=before
 p.evaluate("ux062.catalogue()")
 p.locator('input[type=file]').set_input_files({"name":"reserve.json","mimeType":"application/json","buffer":data})
 p.wait_for_function("id=>ux062.o.id===id",arg=before,timeout=5000)
 assert p.evaluate("ux062.o.version===null && ux062.o.dirty && !ux062.o.label")
 assert jump(p,'year').input_value()=='2020'
 assert jump(p,'speed').input_value()=='12'
 assert not any(k in ['http','https'] for k in requests)
 log("S16-local",offline=True,requests=requests,reserveBytes=len(data),restored=True)
 ctx.close()
def faults(b):
 p=launch(b);v=sample(p);original=p.evaluate('ux062.readBack()')
 assert edit(p,"year","2028")["status"]=="applied"
 for fail in ["abort","quota"]:
  p.evaluate("""mode=>{
    window.injected=false
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(...args){
     if(this.name!=='snapshots')return put.apply(this,args)
     IDBObjectStore.prototype.put=put
     window.injected=true
     if(mode==='quota')throw new DOMException('test quota','QuotaExceededError')
     const req=put.apply(this,args),tx=this.transaction
     req.addEventListener('success',()=>{window.injected='success';tx.abort()},{once:true})
     return req
    }
  }""",fail)
  r=submit(p,'save')
  assert r['status']=='failed',r
  assert p.evaluate("injected")==('success' if fail=='abort' else True)
  assert p.evaluate("ux062.o.dirty") and p.evaluate('ux062.readBack()')==original
  log("F02-storage",injection=fail,unchanged=v,response=r)
 assert submit(p,'save')['status']=='applied'
 p.evaluate('ux062.catalogue()');e=p.evaluate('ux062.entries[0]')
 q=launch(b,ctx=p.context);assert submit(q,'open',e)['status']=='applied'
 submit(p,'name',{'raw':'Победитель'});submit(q,'name',{'raw':'Только в памяти'})
 assert submit(p,'save')['status']=='applied'
 r=submit(q,'save')
 assert r['status']=='failed' and q.evaluate('ux062.o.retry')
 assert q.evaluate("ux062.o.buffer.nameDraft")=="Только в памяти"
 q.evaluate("ux062.catalogue()")
 assert q.evaluate("ux062.entries[0].label")=="Победитель"
 assert q.evaluate("ux062.entries[0].version")==e['version']
 log("F02-label-CAS",version=e['version'],second=r,retained='Победитель')
 p.evaluate("""async ()=>{
  const db=await new Promise(resolve=>{const r=indexedDB.open('ux062-stand-only');r.onsuccess=()=>resolve(r.result)})
  const tx=db.transaction('snapshots','readwrite')
  tx.objectStore('snapshots').delete(ux062.o.id)
  await new Promise(resolve=>tx.oncomplete=resolve);db.close()
 }""")
 p.evaluate('ux062.catalogue()')
 assert p.evaluate('ux062.entries[0].unavailableReason')
 assert submit(p,'open',e)['status']=='conflict'
 shot(p,"unreadable")
 log("catalogue-damaged",disabled=True)
 p.context.close()
 ctx=b.new_context()
 ctx.add_init_script("Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Denied','SecurityError')}})")
 p=launch(b,ctx=ctx)
 p.evaluate('ux062.catalogue()')
 assert p.evaluate('ux062.unavailable')
 assert txt(p,"Открыть резервную копию").is_visible()
 shot(p,"storage-denied")
 log("catalogue-denied",reason=p.evaluate('ux062.unavailable'))
 ctx.close()
def switches(b):
 for key,bad,good in [('year','20хх','2020'),('speed','-2','12'),('speed','0','12')]:
  p=launch(b);v=sample(p);orig=p.evaluate('ux062.readBack()')
  stamp=p.evaluate('ux062.stamp')
  assert edit(p,key,bad)['status']=='blocked'
  assert p.evaluate('ux062.o.view.missing.length')==0
  for path in ["saveAndLeave","history","applyImport","issue"]:
   result=p.evaluate("path=>ux062.probe(path,ux062.o.c)",path)
   assert result['status']=='blocked' and result['issues'][0]['target']['fieldId']==key
  p.evaluate('ux062.copy()')
  assert p.evaluate("ux062.readBack()")==orig
  confirm(p)
  result=submit(p,"requestProfile",dict(branch="mode",kind="linear-short",edition="2016",entry="deviation"))
  assert result["status"]=="applied" and p.evaluate("ux062.o.buffer.fields.length")==0
  p.evaluate("ux062.resume(ux062.parked[0])")
  assert p.evaluate("ux062.o.buffer.fields[0].raw")==bad and p.evaluate('ux062.readBack()')==orig
  assert submit(p,'cancelField',dict(fieldId=key))['status']=='applied'
  assert p.evaluate("stamp=>ux062.send({type:'save',key:ux062.o.key,stamp,payload:null})",stamp)['status']=='stale'
  assert edit(p,key,bad)['status']=='blocked'
  assert edit(p,key,good)['status']=='applied'
  if key=="speed":assert edit(p,'speedUnit','м/мин')['status']=='applied'
  assert submit(p,"save")["status"]=="applied"
  final=p.evaluate("ux062.readBack()")
  assert final["trial"]["machine"]["year"]=="2020" and final["trial"]["conditions"]["fields"]["speed"]=="12"
  if key=="speed":assert final["trial"]["conditions"]["fields"]["speedUnit"]=="м/мин"
  assert final["trial"]["inputs"]==orig["trial"]["inputs"]
  log("V6/V10-switch",raw=bad,prior=v,final=final["version"],model="4/4",parked=True,copy="blocked",testOnly=["saveAndLeave","history","applyImport","issue"])
  p.context.close()
def locked(b):
 p=launch(b)
 confirm(p);assert submit(p,"requestProfile",dict(branch="mode",kind="linear-short",edition="2016",entry="deviation"))["status"]=="applied"
 f=jump(p,"warmup");f.fill("Три цикла");f.press("Enter")
 tab(p,5);confirm(p);txt(p,"Принять учебный план").click()
 p.wait_for_function("!!ux062.o.mode")
 txt(p,'Проверить условия').click();txt(p,"Прогрев").click();field(p,"topic-2-warmup").click()
 f=field(p,"warmup");assert active(p)=="warmup" and f.evaluate("el=>el.readOnly") and f.input_value()=="Три цикла"
 txt(p,"← Вернуться к источнику").click();assert active(p)=='topic-2-warmup'
 txt(p,"← Вернуться к источнику").click();assert active(p)=='conditions'
 log("M03-mode",locked=True,value="Три цикла")
 p.context.close()
def run(tests):
 if not __debug__: raise RuntimeError("Assertions must be enabled")
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=sys.argv[3] if len(sys.argv)>3 else None)
  log("browser",version=browser.version)
  try:
   for test in tests:
    test(browser)
   assert not errors,errors
   log("PASS",pageErrors=errors)
  finally:
   if errors: print(errors)
   browser.close()
if __name__=="__main__":
 run([audit,regression,expansion,navigation,names,modes,offline,faults,switches,locked])
