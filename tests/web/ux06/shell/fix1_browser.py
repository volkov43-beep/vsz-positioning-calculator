"""Additional FIX1 probes. Run with the same arguments as browser.py."""
import hashlib
import json
from browser import launch, submit, edit, shot, log, txt, field, active, tab, jump, confirm, run, events

NAME="Смена А • станок 17"

def digest(obj):
 return hashlib.sha256(json.dumps(obj,ensure_ascii=False,sort_keys=True).encode("utf8")).hexdigest()

def open_saved(ctx,entry):
 p=launch(None,ctx=ctx)
 assert submit(p,"open",entry)["status"]=="applied"
 return p

def catalog(p):
 p.evaluate("ux062.catalogue()")
 p.wait_for_selector(".s6-records")
 a=p.evaluate("ux062.entries")
 assert len(a)==1 and a[0]["unavailableReason"] is None
 assert p.locator(".s6-record strong").all_inner_texts()==[a[0]["label"]]
 p.keyboard.press("Escape")
 return a[0]

def source(b,initial):
 a=launch(b)
 txt(a,"Открыть пример").click()
 if initial is not None: assert submit(a,"name",{"raw":initial})["status"]=="applied"
 a.evaluate("ux062.catalogue()")
 assert submit(a,"save")["status"]=="applied"
 base=a.evaluate("ux062.readBack()")
 e=catalog(a)
 assert e["label"]==(initial or "Проба X")
 return a,open_saved(a.context,e),base

def verify_record(a,base,year,alias):
 c=launch(None,ctx=a.context)
 e=catalog(c)
 assert e["label"]==alias,e
 assert submit(c,'open',e)['status']=='applied'
 x=c.evaluate("ux062.readBack()")
 assert x["version"]==e["version"] and x['trial']['trialId']==base['trial']['trialId']
 assert x['trial']['machine']['year']==year
 assert x["trial"]["reportMeta"]["title"]==base["trial"]["reportMeta"]["title"]=="Проба X"
 assert x['trial']['inputs']==base['trial']['inputs']
 assert c.evaluate("ux062.o.label")==alias
 c.close()
 return dict(version=e["version"],year=year,title=x["trial"]["reportMeta"]["title"],name=alias,
             count=1,inputs_sha256=digest(x['trial']['inputs']),id=e["trialId"])

def renamed(a):
 assert submit(a,"name",{"raw":NAME})["status"]=="applied"
 assert submit(a,"save")["status"]=="applied"
 assert catalog(a)['label']==NAME

def combinations(b):
 for initial in [None,"Прежнее имя"]:
  for auto in [False,True]:
   a,q,base=source(b,initial)
   if auto:q.evaluate("ux062.setAuto(true)")
   renamed(a)
   assert a.evaluate("ux062.readBack()")==base
   f=jump(q,"year");f.fill("2024");f.press("Tab")
   if auto:q.wait_for_function("ux062.lastAuto==='applied'",timeout=8000)
   else:assert submit(q,"save")["status"]=="applied"
   checked=verify_record(a,base,'2024',NAME)
   assert checked['version']!=base['version']
   assert q.evaluate("ux062.o.label===ux062.o.index.label && ux062.o.buffer.nameDraft===null && !ux062.o.retry")
   q.evaluate("ux062.catalogue()")
   shot(q,"R1-"+("old" if initial else "empty")+("-auto" if auto else "-manual"))
   log("R1-reopen",initial=initial,auto=auto,prior=base["version"],original_inputs=digest(base['trial']['inputs']),checked=checked)
   a.context.close()

def conflicts(b):
 a,q,base=source(b,"Прежнее имя")
 renamed(a)
 assert submit(q,"name",{"raw":"Имя Б"})['status']=='applied'
 assert edit(q,"year","2024")["status"]=="applied"
 r=submit(q,"save")
 assert r["status"]=="failed" and r['issues'][0]['code']=='F02',r
 assert q.evaluate("ux062.o.dirty && ux062.o.retry && ux062.o.buffer.nameDraft==='Имя Б'")
 assert q.evaluate("ux062.readBack()")==base
 confirm(q,False)
 assert q.evaluate("ux062.retryName()")['status']=='cancelled'
 checked=verify_record(a,base,'2020',NAME)
 assert checked['version']==base['version']
 confirm(q)
 assert q.evaluate("ux062.retryName()")['status']=='applied'
 only=verify_record(a,base,'2020','Имя Б')
 assert only["version"]==base["version"] and q.evaluate("ux062.o.dirty")
 assert submit(q,'save')['status']=='applied'
 both=verify_record(a,base,'2024','Имя Б')
 log("R1-competing",conflict=r,afterCancel=checked,afterConsentNameOnly=only,afterData=both)
 a.context.close()

def abort_index(b):
 a,q,base=source(b,None)
 renamed(a)
 assert edit(q,'year','2024')['status']=='applied'
 q.evaluate("""()=>{
   const put=IDBObjectStore.prototype.put
   IDBObjectStore.prototype.put=function(...args){
    if(this.name!=='labels')return put.apply(this,args)
    IDBObjectStore.prototype.put=put
    const req=put.apply(this,args),tx=this.transaction
    req.addEventListener('success',()=>{window.indexAborted=true;tx.abort()},{once:true})
    return req
   }
 }""")
 r=submit(q,"save")
 assert r['status']=='failed' and r['issues'][0]['code']=='F02' and q.evaluate("window.indexAborted===true")
 assert q.evaluate("ux062.o.buffer.nameDraft")==NAME
 saved=q.evaluate("ux062.readBack()")
 assert saved["version"]!=base["version"] and saved["trial"]["machine"]["year"]=="2024"
 assert q.evaluate("ux062.retryName()")['status']=="applied"
 checked=verify_record(a,base,'2024',NAME)
 assert checked["version"]==saved["version"]
 log("R1-index-abort",fault=r,versionBeforeRetry=saved["version"],verified=checked)
 a.context.close()

def overlap(b):
 a,q,base=source(b,None)
 assert submit(a,'name',{'raw':NAME})['status']=='applied'
 # Hold a real rename inside its writer lock until the other tab has queued a data save.
 a.evaluate("""()=>{
   // Delay only the second head read; keep the Web Lock while an independent tab queues.
   const real=ux062.readBack.bind(ux062)
   let n=0
   ux062.readBack=async(...args)=>{
    if(++n===2)await new Promise(r=>{window.resumeRead=r})
    return real(...args)
   }
   window.rename=ux062.save()
 }""")
 a.wait_for_function("!!window.resumeRead")
 assert edit(q,"year","2024")["status"]=="applied"
 q.evaluate("()=>{window.saving=ux062.save()}")
 try:
  q.wait_for_function("async()=> (await navigator.locks.query()).pending.some(l=>l.name.startsWith('vsz-ux06-record/'))",timeout=5000)
 finally:
  a.evaluate("resumeRead()")
 assert a.evaluate("window.rename")["status"]=="applied"
 assert q.evaluate("window.saving")["status"]=="applied"
 checked=verify_record(a,base,'2024',NAME)
 log("R1-overlap",queued=True,checked=checked)
 a.context.close()

def key(p,button):
 button.focus()
 p.keyboard.press("Enter")

def invalid(p,id,raw):
 f=field(p,id);f.focus();f.fill(raw);f.press('Tab')
 p.wait_for_function("id=>ux062.gate.some(e=>e.target.fieldId===id && e.code!=='pending')",arg=id)
 assert f.input_value()==raw

def press_save(p):
 key(p,p.locator(".s6-foot button").last)

def expect_error(p,id,raw,base):
 press_save(p)
 p.wait_for_function("id=>document.activeElement.dataset.uxTarget===id",arg=id)
 f=field(p,id)
 assert f.is_visible() and f.input_value()==raw and f.get_attribute("aria-invalid")=="true"
 assert f.evaluate("e=>{const r=e.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight}")
 assert p.locator(".s6-groups [aria-pressed=true]").inner_text()==("Станок" if id=="year" else "Режим")
 assert p.evaluate("ux062.readBack()")==base
 assert "Правки не сохранены" in p.locator(".s6-foot small").inner_text()
 assert p.locator(".s6-state").inner_text().strip()=="Не сохранено"
 assert p.evaluate("ux062.message").startswith("Не сохранено")
 assert base['version'][:8] in p.evaluate("ux062.message")

def focus(b):
 for w in [1292,320]:
  p=launch(b,w)
  txt(p,"Открыть пример").click()
  submit(p,"name",{"raw":"Фокус"})
  assert submit(p,"save")["status"]=="applied"
  base=p.evaluate("ux062.readBack()")
  p.evaluate("ux062.setAuto(true)")
  year=jump(p,"year")
  invalid(p,'year','20хх')
  key(p,txt(p,'Среда'))
  p.wait_for_function("ux062.lastAuto==='blocked'")
  assert p.evaluate("document.activeElement.innerText")=="Среда"
  assert p.evaluate('ux062.focusAttempt')==0
  p.evaluate('ux062.setAuto(false)')
  expect_error(p,'year','20хх',base)
  key(p,year.locator('xpath=ancestor::details[1]/summary'))
  assert not year.is_visible()
  expect_error(p,'year','20хх',base)
  key(p,txt(p,'Режим'))
  invalid(p,'speed','-2')
  key(p,txt(p,'Среда'))
  expect_error(p,'year','20хх',base)
  assert p.evaluate('ux062.gate.map(i=>i.code)')==['F03','F04']
  shot(p,f"R2-{w}-both")
  p.keyboard.press("Escape");assert field(p,'year').input_value()=='2020'
  expect_error(p,'speed','-2',base)
  key(p,txt(p,'Среда'));expect_error(p,'speed','-2',base)
  shot(p,f"R2-{w}-speed")
  p.keyboard.press("Escape");assert field(p,'speed').input_value()=='12'
  invalid(p,"speed","0");key(p,txt(p,"Приборы"));expect_error(p,"speed","0",base)
  field(p,"speed").fill("13,5");p.keyboard.press("Enter")
  key(p,txt(p,'Станок'))
  if not year.is_visible():key(p,year.locator('xpath=ancestor::details[1]/summary'))
  year.focus();year.fill('2024');year.press('Enter')
  press_save(p);p.wait_for_function("!ux062.busy && ux062.message.startsWith('Сохранено')")
  end=p.evaluate("ux062.readBack()")
  assert end["trial"]["machine"]["year"]=="2024" and end["trial"]["conditions"]["fields"]["speed"]=="13,5"
  assert end["version"]!=base["version"] and end["trial"]["inputs"]==base["trial"]["inputs"]
  assert p.evaluate('ux062.focusAttempt')==6
  assert 'Правки не сохранены' not in p.locator('.s6-foot small').inner_text()
  log('R2-keyboard',width=w,attempts=6,passiveFocus="Среда",order=['year']*3+['speed']*3,
      corrected=['2024','13,5'],prior=base['version'],final=end['version'],inputsEqual=True)
  p.context.close()

def coverage(b):
 assert len([r for r in events if r['case']=='R1-reopen'])==4
 assert {r['width'] for r in events if r['case']=='R2-keyboard'}=={320,1292}
 for c in ('R1-index-abort','R1-competing','R1-overlap'):
  assert sum(r["case"]==c for r in events)==1,c

if __name__=="__main__":
 run([focus,combinations,conflicts,abort_index,overlap,coverage])
