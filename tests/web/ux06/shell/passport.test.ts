import { describe, expect, it, vi } from "vitest";
import { calculateAxis } from "../../../../src/core/axis";
import { snapshotDigest } from "../../../../src/core/snapshot";
import { propose } from "../../../../src/planning/ux03gModes";
import { acceptPlan, backupBytes, openBackup, passportKeys } from "../../../../src/storage/modeTrial";
import { captureTrial, restoreTrial } from "../../../../src/storage/trial";
import { readRecovery, writeRecovery } from "../../../../src/storage/exchange";
import { makePassport, modeView } from "../../../../src/web/ux03gModes/passport";
import { activeReportFields, applyFormCommand, buildFormView, hasCurrent, newForm, revision,
  type FormContext, type FormEdit, type Outcome } from "../../../../src/web/ux03gData";
import { groupOrder, scalars, tables } from "../../../../src/web/ux03gData/schema";
import { activeFields, checkedEdit, checkPassport, displayName, legacyView, livePassport, moveExtra,
  PassportDrafts, passportGate, problemAt, target } from "../../../../src/web/ux06/shell";
import { profileKinds,uRule } from "../../../../src/web/ux06/shell/Guide";
import { specimen } from "../../../planning/ux03gModes/specimen";
import { sample } from "./bench";

const command=(c:FormContext,edit:FormEdit)=>({trialId:c.record.trialId,revision:revision(c),edit});
const update=(fieldId:string,raw:string):FormEdit=>({type:"edit",fieldId,raw});
function applied(result:Outcome) {
  if(result.state!=="applied") throw Error(result.message);
  return result.next;
}
const put=(c:FormContext,edit:FormEdit)=>applied(applyFormCommand(c,command(c,edit)));
const set=(c:FormContext,key:string,value:string)=>put(c,update(key,value));
const check=(c:FormContext)=>checkPassport({view:buildFormView(c),pending:[]}).errors;
const safe=(c:FormContext,edit:FormEdit,answer=()=>true)=>checkedEdit(c,command(c,edit),answer,()=>c);
const read=(c:FormContext,id:string)=>buildFormView(c).repeaters.find(t=>t.id===id)!.rows;
const save=async(c:FormContext)=>restoreTrial(await captureTrial(c.request,c.record,c.planning));
const table=(c:FormContext,id:string)=>put(c,{type:"addRow",repeaterId:id});
function enable() {
  let c=newForm();
  for (const k of ["unloaded","pressure","humidity","air","corrections","ndr"]) c=set(c,k,k==="unloaded"?"no":"yes");
  return c;
}
it("S06 · 95 descriptions, 93 linear keys over all conditions, eight repeaters",()=>{
  const c=enable();
  const alt=["pressure","humidity","ndr","air","corrections"].reduce((c,k)=>set(c,k,"na"),c);
  expect(groupOrder.map(g=>scalars.filter(s=>s.groupId===g).length)).toEqual([21,21,15,25,13]);
  const keys=new Set([c,alt].flatMap(ctx=>activeReportFields(ctx).fields.map(f=>f.key)));
  expect(keys.size).toBe(93);
  expect(scalars.filter(s=>!keys.has(s.key)).map(s=>s.key)).toEqual(["nominalAngle","orientation"]);
  expect(activeReportFields(c).repeaters).toHaveLength(8);
  expect(activeFields(buildFormView(c))).toEqual(activeReportFields(c).fields);
});
it("0/4, 3/4, 4/4, no injected date, both numbers and roles stay distinct",async()=>{
  let c=newForm();
  expect(check(c)).toEqual([]);
  expect(buildFormView(c).missing).toHaveLength(4);
  expect(c.record.reportMeta.date).toBeUndefined();
  c.record.reportMeta.operator="Архив";
  for(const [k,v] of Object.entries({title:"X",date:"2024-02-29",model:"V",reviewer:"Проверка",controller:"Контроль"})) c=set(c,k,v);
  expect(buildFormView(c).missing.map(m=>m.group)).toEqual(["serial"]);
  const reopened=await save(set(c,"inventory","И01"));
  expect(buildFormView(reopened).missing).toHaveLength(0);
  expect(reopened.record.reportMeta).toMatchObject({date:"2024-02-29",operator:"Архив",reviewer:"Проверка"});
  expect(reopened.record.protocol?.fields.controller).toBe("Контроль");
});
it.each(scalars.filter(s=>s.rule || s.options).map(s=>[s.key,s.rule ?? "choice"] as const))(
  "reject active %s (%s) without installing raw", (id,rule)=>{
    const c=enable();
    const raw=rule==="date"?"2025-02-29":rule==="time"?"25:93":rule==="year"?"20хх":rule==="positive"?"0":
      rule==="percent"?"100,01":rule==="nonnegative"?"−1":"0,,5";
    const before=structuredClone(c);
    expect(["blocked","rejected"]).toContain(safe(c,update(id,raw)).state);
    expect(c).toEqual(before);
  });
it.each(["0000","0999","2020","9999",""])("no invented year bounds %s",v=>{
  expect(safe(sample(),update("year",v)).state).toBe("applied");
});
it.each(["-2","−2","-0","0","0,0","1e5","NaN","0,,5"])("F04 · reject %s",raw=>{
  expect(safe(sample(),update("speed",raw))).toMatchObject({state:"blocked",issue:{code:"F04",target:target("T04","speed")}});
});
it.each(["","0,001",".5","12","100000000000000000"])("F04 · optional speed %s",raw=>{
  expect(safe(sample(),update("speed",raw)).state).toBe("applied");
});
it("S12 · year leaves arithmetic and basis, speed follows conditions and removes receipt",async()=>{
  const c=sample();
  c.request={...c.request,runId:crypto.randomUUID()};
  const current=await calculateAxis(c.request);
  if (current.state!=="research-computed") throw Error(current.state);
  c.current=current;
  for (const [key,raw] of [["year","20хх"],["speed","-2"],["speed","0"]]) {
    expect(safe(c,update(key,raw)).state).toBe("blocked");
    expect(hasCurrent(c)).toBe(true);
    expect(c.current).toBe(current);
  }
  const next=set(c,"year","2021");
  expect(next.record.basisRevision).toBe(c.record.basisRevision);
  expect(hasCurrent(next)).toBe(true);
  const after=safe(next,update("speed","2,5"));
  if(after.state!=="applied") throw Error(after.state);
  expect(after.effect).toBe("conditions");
  expect(after.next.record.basisRevision).not.toBe(c.record.basisRevision);
  expect(after.next.planning.serial).toBeGreaterThan(c.planning.serial);
  expect(after.next.planning.receipt).toBeUndefined();
  expect(after.next.snapshot).toBeNull();
  expect(set(after.next,"speedUnit","м/мин").record.conditions.fields.speedUnit).toBe("м/мин");
});
it("F01 · confirm exact command once, return and cancel, stable readings",async()=>{
  const c=sample(),before=structuredClone(c.request.inputs);
  const ask=vi.fn(()=>true);
  const bad=safe(c,update("expansion","0,,5"),ask);
  expect(bad).toMatchObject({state:"blocked",issue:{code:"F01"}});
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("0,,5"));
  expect(legacyView(c).fields.find(f=>f.id==="expansion")?.readOnly).toBeFalsy();
  expect(safe(c,update("expansion","0,5"),()=>false).state).toBe("cancelled");
  expect(checkedEdit(c,command(c,update("expansion","0,5")),ask,()=>null)).toMatchObject({code:"stale"});
  for(const value of ["0","0,5"]) {
    const r=safe(c,update("expansion",value),ask);
    if (r.state!=="applied") throw Error(r.state);
    expect((await save(r.next)).request.inputs).toEqual(before);
    expect(legacyView(r.next).fields.find(f=>f.id==="expansion")?.readOnly).toBe(true);
    expect(safe(r.next,update("expansion","9")).state).toBe("new-trial");
    expect(safe(r.next,update("model","Z")).state).toBe("new-trial");
    expect(safe(r.next,update("serial","Z")).state).toBe("new-trial");
  }
});
it("F01 · measured sensor cells are confirmed separately, zero and comma survive",async()=>{
  const c=sample();
  const result=safe(c,update("ndr","yes"));
  if(result.state!=="applied") throw Error(result.state);
  let context=table(table(result.next,"sensors"),"sensors");
  for(const row of read(context,"sensors")) {
    for (const f of row.fields.filter(f=>f.kind==="decimal")) {
      expect(safe(context,update(f.id,"0,,5"))).toMatchObject({state:"blocked",issue:{code:"F01"}});
      const ok=safe(context,update(f.id,f.key==="start"?"0":"0,5"));
      if(ok.state!=="applied") throw Error(ok.state);
      context=ok.next;
      expect(safe(context,update(f.id,"42")).state).toBe("new-trial");
    }
  }
  expect(read(await save(context),"sensors")).toEqual(read(context,"sensors"));
  expect(safe(context,update("ndr","no")).state).toBe("new-trial");
  expect(context.request.inputs).toEqual(c.request.inputs);
});
it.each(tables.map(t=>t.id))("second row of %s · every column, stable address and required values",id=>{
  const c=table(table(enable(),id),id),row=read(c,id)[1];
  for (const f of row.fields) {
    const raw=f.kind==="decimal"?"0,,5":f.kind==="choice"?"not-a-choice":f.key==="label"?"Ось":"Собственная запись";
    const result=safe(c,update(f.id,raw));
    if (f.kind==="text" && f.key!=="label") expect(result.state).toBe("applied");
    else if(f.kind==="choice") expect(result.state).toBe("rejected");
    else expect(result).toMatchObject({state:"blocked",issue:{target:target("T04",id+"/"+row.id+"/"+f.key)}});
    if(["label","start","end","seconds","positionId"].includes(f.key)) expect(check(c).some(x=>x.target.fieldId===f.id)).toBe(true);
  }
});
it.each(["general","instruments","corrections","regime"])("reorder custom-%s by ID, cancel, delete once, reopen",async group=>{
  const id="custom-"+group;
  let c=table(table(newForm(),id),id);
  const [a,b]=read(c,id);
  for (const [i,r] of [a,b].entries()) {
    for(const f of r.fields) c=set(c,f.id,f.key==="label"?"Проба "+i:f.key==="unit"?"мм":String(i));
  }
  const before=c;
  c=applied(moveExtra(c,buildFormView(c),id,b.id,a.id));
  expect(read(await save(c),id).map(r=>r.id)).toEqual([b.id,a.id]);
  expect(moveExtra(c,buildFormView(before),id,a.id,null).state).toBe("rejected");
  expect(moveExtra(c,buildFormView(c),id,a.id,"missing").state).toBe("rejected");
  const del=command(c,{type:"removeRow",repeaterId:id,rowId:a.id});
  expect(checkedEdit(c,del,()=>false,()=>c).state).toBe("cancelled");
  const ask=vi.fn(()=>true);
  const ok=checkedEdit(c,del,ask,()=>c);
  if(ok.state!=="applied") throw Error(ok.state);
  expect(read(ok.next,id).map(r=>r.id)).toEqual([b.id]);
  expect(checkedEdit(ok.next,del,ask,()=>ok.next).state).toBe("rejected");
  expect(ask).toHaveBeenCalledOnce();
});
it("hidden conditions retain data but not errors, pending deduplicates, reactivation validates",()=>{
  let c=set(set(newForm(),"humidity","yes"),"humidityEnd","101");
  const i=problemAt("humidityEnd","Влажность","Исправить");
  const errors=checkPassport({view:buildFormView(c),pending:[i,i]}).errors;
  expect(errors.map(e=>e.target.fieldId)).toEqual(["humidityStart","humidityEnd"]);
  c=set(c,"humidity","no");
  expect(checkPassport({view:buildFormView(c),pending:[i]}).errors).toEqual([]);
  expect(activeReportFields(c).fields.some(f=>f.id==="humidityEnd")).toBe(false);
  expect(check(set(c,"humidity","yes"))).toHaveLength(2);
  const s=table(set(c,"ndr","yes"),"sensors");
  const hidden=set(s,"ndr","no");
  expect(check(hidden)).toEqual([]);
  expect(activeReportFields(hidden).repeaters.some(t=>t.id==="sensors")).toBe(false);
  expect(check(set(hidden,"ndr","yes")).map(x=>x.target.fieldId)).toEqual(["machineCoefficient","deviceCoefficient",...read(s,"sensors")[0].fields.slice(-2).map(f=>f.id)]);
});
it("F02 · no lookup across branch, id, version, opening, or tombstone",()=>{
  const a=new PassportDrafts("open-a"),b=new PassportDrafts("open-b");
  a.rename("Смена «А» & X");b.rename("Б");
  expect(a.nameDraft).toBe("Смена «А» & X");
  const id={branch:"legacy" as const,trialId:"A",version:"v1"};
  const row={...id,token:"a",label:a.nameDraft};
  expect(displayName(id,row,"X")).toBe(a.nameDraft);
  for (const other of [{...row,branch:"mode" as const},{...row,trialId:"B"},{...row,version:"v2"},{...row,label:null}])
    expect(displayName(id,other,"X")).toBe("X");
});
it("V4/V5/V6 · stale stamp, independent edits, same text after Escape cannot revive write",()=>{
  const view=legacyView(sample()),b=new PassportDrafts("a");
  let stamp="s10";
  const read=()=>({view,port:{key:b.key,stamp,drafts:b.fields}});
  const live=livePassport(read);
  expect(live()).toBe(true);
  b.edit(view,"year","20хх"); b.edit(view,"speed","-2");
  b.reject("year",problemAt("year","Год","Четыре цифры","F03"));
  b.reject("speed",problemAt("speed","Скорость","Больше нуля","F04"));
  expect(passportGate(view,b.fields).errors.map(i=>i.code)).toEqual(["F03","F04"]);
  expect(live()).toBe(false);
  b.cancel("speed");expect(b.fields.map(f=>f.raw)).toEqual(["20хх"]);
  b.cancel("year");stamp="s12";expect(live()).toBe(false);
  expect(b.edit(view,"model","В")).toBe(false);
});
it("old error opens for repair, original stays intact, corrupted recovery rejected",async()=>{
  const c=set(sample(),"year","20хх");
  const bytes=await writeRecovery({trial:await captureTrial(c.request,c.record,c.planning),runs:[],reports:[]});
  const old=restoreTrial((await readRecovery(bytes)).trial);
  expect(check(old)[0].code).toBe("F03");
  expect(check(set(old,"year","2020"))).toEqual([]);
  expect(old.record.machine.year).toBe("20хх");
  bytes[80]^=1;
  await expect(readRecovery(bytes)).rejects.toThrow();
});
it("six offsets, two roles, two devices, exception bound to positionId",async()=>{
  let c=newForm();
  const values={toolX:"-1",partX:"0",toolY:"1",partY:"2",toolZ:"3",partZ:"4"};
  for (const [k,v] of Object.entries(values)) c=set(c,k,v);
  c=table(table(table(c,"devices"),"devices"),"exceptions");
  for (const [i,row] of read(c,"devices").entries()) for(const f of row.fields) c=set(c,f.id,f.key==="serial"?"S"+i:"A");
  const [position,seconds]=read(c,"exceptions")[0].fields;
  c=set(set(c,position.id,"p02"),seconds.id,"0");
  const saved=await save(c);
  expect(saved.record.protocol?.fields).toMatchObject(values);
  expect(read(saved,"devices").map(r=>r.fields[4].raw)).toEqual(["S0","S1"]);
  expect(safe(saved,update(position.id,"p03")).state).toBe("rejected");
  const reordered={...saved,request:{...saved.request,inputs:{...saved.request.inputs,positions:[...saved.request.inputs.positions].reverse()}}};
  expect(read(reordered,"exceptions")[0].fields[0].raw).toBe("p02");
});
describe.each(profileKinds)("M02 %s",kind=>{
  for(const edition of ["2006","2016"] as const) for(const entry of ["achieved","deviation"] as const) {
    it(edition+" "+entry+" · 15 fields and real accepted plan",async()=>{
      const s=specimen(kind,edition);
      s.entry=entry;
      if (entry==="achieved") s.sourceUnit=kind.startsWith("rotary")?"deg":"mm";
      const pass={...makePassport(),line:"Установка и ориентация",program:"Программа А",date:"2026-02-29"};
      const view=()=>modeView(pass,s,null,false,"");
      expect(activeFields(view()).map(f=>f.key).sort()).toEqual([...passportKeys].sort());
      expect(passportGate(view(),[]).errors[0].target.fieldId).toBe("date");
      pass.date="2024-02-29";
      expect(passportGate(view(),[]).errors).toHaveLength(0);
      const plan=propose({...s,passportDigest:await snapshotDigest(pass)});
      const accepted=await acceptPlan(plan,pass);
      const restored=(await openBackup(await backupBytes(accepted))).trial;
      const locked=modeView(restored.passport,s,restored,false,"");
      expect(activeFields(locked).filter(f=>f.readOnly)).toHaveLength(15);
      expect(locked.fields.filter(f=>f.kind==="link")).toMatchObject([{id:"axis",target:"T05"}]);
      expect(locked.repeaters).toHaveLength(0);
      expect(restored.passport).toEqual(pass);
      expect(uRule(kind,edition)).toBeTruthy();
      expect(plan.n).toBe(["linear-long","rotary-multi"].includes(kind)?1:5);
    });
  }
});
it.each([["year","20хх"],["speed","-2"],["speed","0"]])("F03/F04 · candidate %s %s blocked even with a clean owner",async (key,bad)=>{
  const {Bench}=await import("./bench");
  const b=new Bench();
  b.o.c=sample();
  const old=b.o.c, candidate=set(old,key,bad);
  expect(b.gate).toHaveLength(0);
  for (const path of ["saveAndLeave","applyImport","history","issue"] as const) {
    const r=await b.probe(path,candidate);
    expect(r.status).toBe("blocked");
    expect(r.issues[0].target).toEqual(target("T04",key));
    expect(b.o.c).toBe(old);
    expect(b.o.version).toBeNull();
  }
});
it("F01 · two sensor drafts survive hiding, reactivation, cancel of only one, and correction",()=>{
  let c=table(table(set(newForm(),"ndr","yes"),"sensors"),"sensors");
  const drafts=new PassportDrafts("T04");
  const keys=read(c,"sensors").map(r=>r.fields.find(f=>f.key==="end")!.id);
  for(const id of keys) {
    expect(drafts.edit(legacyView(c),id,"0,,5")).toBe(true);
    const r=safe(c,update(id,"0,,5"));
    if(r.state!=="blocked") throw Error(r.state);
    drafts.reject(id,r.issue);
  }
  for(const raw of ["no","yes"]) {
    const next=set(c,"ndr",raw);
    drafts.advance(legacyView(c),legacyView(next));
    c=next;
    const errors=passportGate(legacyView(c),drafts.fields).errors;
    expect(errors.filter(e=>keys.includes(e.target.fieldId!))).toHaveLength(raw==="no"?0:2);
  }
  drafts.cancel(keys[0]);
  expect(drafts.fields.map(d=>d.fieldId)).toEqual([keys[1]]);
  expect(drafts.edit(legacyView(c),keys[1],"0,5")).toBe(true);
  expect(drafts.matches(legacyView(c),keys[1],"0,5")).toBe(true);
  const result=safe(c,update(keys[1],"0,5"));
  if(result.state!=="applied") throw Error(result.state);
  expect(read(result.next,"sensors").map(r=>r.fields.find(f=>f.key==="end")?.raw)).toEqual(["","0,5"]);
});
