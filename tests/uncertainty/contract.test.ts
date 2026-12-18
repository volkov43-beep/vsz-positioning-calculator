import {expect,it} from "vitest";
import { acceptUncertainty,assertContext,blankBudget,editBudget,evaluateUncertainty,externalBlank,isCurrentUncertainty,
  restoreBudget,serializeBudget,validateBudget, type Budget,type UContext } from "../../src/uncertainty";
import { angularDeviation,fixture,sample } from "../../src/web/ux03gUncertainty/fixtures";
import { realSnapshot } from "../../src/web/ux03gUncertainty/demo";

it.each(["rotary","multi","stepped","other","unknown"] as const)("no invented U for %s",async key=>{
  const {context:c,profile:p}=await fixture(key);
  const r=await evaluateUncertainty(c,sample(c,"complete"),p);
  expect(r.complete).toBe(false);
  expect(r.contributions).toEqual({});
  expect(r.metrics.B.status).toBe(key==="unknown"?"NEEDS_METROLOGIST":"NO_METHOD");
  expect(JSON.stringify(r.metrics)).not.toMatch(/мкм|"um"|"value"/);
  if (c.axisKind==="rotary") {
    expect(angularDeviation("1080.001","1080")).toBe(3.6);
    expect(c.metrics.Bbar).toBe("-1.8"); expect(c.deviationUnit).toBe("arcsec");
  }
});
it("long, no R/A or s; A.18 blocked even if Kp excluded or zero",async()=>{
  const {context:c,profile:p}=await fixture("long");
  expect(c.series![0]).not.toHaveProperty("upSd"); expect(c.metrics).not.toHaveProperty("A");
  for(const sampleName of ["table","complete"] as const) {
    const b=sample(c,sampleName);
    if (sampleName==="complete") Object.assign(b.readings.tempP,{raw:"20",normalized:"20"});
    const r=await evaluateUncertainty(c,b,p);
    expect(r.metrics.M.status).toBe("NEEDS_METROLOGIST");expect(r.metrics.M).not.toHaveProperty("value");
    expect(r.metrics.Bbar.status).toBe("NO_METHOD");
    expect(Object.values(r.metrics).filter(x=>x.status==="ESTIMATED")).toHaveLength(4);
  }
  expect(()=>assertContext({...c,metrics:{...c.metrics,R:"0"}},p)).toThrow();
  expect(()=>assertContext({...c,series:[{positionId:"p1",upSd:"0"}]},p)).toThrow();
});
it("short section requires separate agreement, travel and span do not supply L",async()=>{
  const {context:c,profile:p}=await fixture("section");
  const b=sample(c,"complete");
  expect(new Set([4000,1000,Number(c.rangeEnd)-Number(c.rangeStart),Number(b.readings.L.raw)*1000]).size).toBe(4);
  expect((await evaluateUncertainty(c,b,p)).metrics.A.status).toBe("NEEDS_METROLOGIST");
  const next=editBudget(b,1,a=>Object.assign(a.method,{sectionBasis:"соглашение У-1",sectionConfirmed:true}));
  expect((await evaluateUncertainty(c,next,p)).metrics.A.status).toBe("ESTIMATED");
  next.readings.L=blankBudget(c,"X").readings.L;
  expect((await evaluateUncertainty(c,next,p)).metrics.A).not.toHaveProperty("value");
});
it("explicit 2006 supplement or diagnostics only",async()=>{
  const {context:c,profile:p}=await realSnapshot("deviation");
  const a=sample(c,"complete");
  for (const choice of ["none","annex"] as const) {
    const b=editBudget(a,1,d=>d.method.choice=choice);
    expect((await evaluateUncertainty(c,b,p)).metrics.B.status).toBe("NEEDS_METROLOGIST");
  }
  expect((await evaluateUncertainty(c,a,p)).metrics.B.status).toBe("ESTIMATED");
});
it.each([["2000",true],["2000.000000000000000001",false],["2001",false]] as const)("exact travel %s",async (fullTravel,complete)=>{
  const {context,profile:p}=await fixture("short");
  const c={...context,fullTravel};
  expect(validateBudget(c,sample(c,"complete"),p).complete).toBe(complete);
});
it.each([{extent:"unknown"},{applicability:"outOfScope"},{repeats:{up:4,down:5}},{repeats:{up:10,down:10}}] as const)
("other procedures require review %j",async change=>{
  const {context,profile:p}=await fixture("short");
  const c={...context,...change};
  const r=await evaluateUncertainty(c,sample(c,"complete"),p);
  expect(r.metrics.B.status).toBe("NEEDS_METROLOGIST");
});
it.each([{schema:"v2"},{trialId:""},{runId:""},{inputRevision:-1},{inputDigest:" "},{recordRevision:""},{basisRevision:""},
  {profileId:"other"},{profileVersion:"other"},{numericalPolicyVersion:"wrong"},{axisKind:"rotary"},{targetUnit:"deg"},
  {deviationUnit:"arcsec"},{metrics:{}},{metrics:{B:"-1"}},{metrics:{notAMetric:"1"}},{metrics:{E:"1e9999"}},
  {rangeStart:"5000"},{series:[{positionId:"x"},{positionId:"x"}]}])
("invalid context rejected %j",async change=>{
  const {context,profile:p}=await fixture("short");
  expect(()=>assertContext({...context,...change} as UContext,p)).toThrow();
});
it("absence is distinct from a real zero",async()=>{
  const {context,profile:p}=await fixture("short");
  const c={...context,metrics:{E:"0",Bbar:"-0.01"}};
  const r=await evaluateUncertainty(c,sample(c,"complete"),p);
  expect(r.metrics.B.status).toBe("UNAVAILABLE");expect(r.metrics.E.status).toBe("ESTIMATED");
});
it("external evaluation has separate identity, k, unit, author and domain",async()=>{
  const {context:c,profile:p}=await fixture("multi"),b=blankBudget(c,"SYN");
  const x={...externalBlank(c,"Bbar"),raw:"0.27",k:"2.5",document:"U-01",method:"Внешний",scope:"ось C",author:"SYN",date:"2026-12-18"};
  b.external.push(x,{...x,unit:"um"},{...x,k:"0"},{...x,author:""},{...x,metric:"R"},{...x,context:{...c,runId:"other"}});
  const r=await evaluateUncertainty(c,b,p);
  expect(r.external.map(x=>x.valid)).toEqual([true,false,false,false,false,false]);
  expect(r.metrics.Bbar.status).toBe("NO_METHOD");
  expect((await restoreBudget(await serializeBudget(b,p),c,p)).external).toEqual(b.external);
});
it.each(["trialId","runId","inputRevision","inputDigest","basisRevision","recordRevision","axisName","rangeEnd","fullTravel","metrics","series"] as const)
("stale protected field %s",async key=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"complete");
  const r=await evaluateUncertainty(c,b,p);
  const changed={...c,[key]:key==="inputRevision"?2:key==="rangeEnd"?"999":key==="fullTravel"?"1100":
    key==="metrics"?{B:"0"}:key==="series"?[]:"changed"};
  expect(isCurrentUncertainty(r,changed,b,p)).toBe(false);
  const stale=await evaluateUncertainty(changed,b,p);
  expect(Object.values(stale.metrics).every(v=>v.status==="STALE")).toBe(true);
  expect(isCurrentUncertainty(stale,changed,b,p)).toBe(false);
  await expect(restoreBudget(await serializeBudget(b,p),changed,p)).rejects.toThrow();
});
it("cancel, revision guard, digest, reload, changed method, asynchronous conflict",async()=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"complete");
  const r=await evaluateUncertainty(c,b,p),original=await serializeBudget(b,p);
  const copy=await restoreBudget(original,c,p);
  expect(await evaluateUncertainty(c,copy,p)).toEqual(r);
  const edit=editBudget(copy,1,d=>d.method.scope="Изменено");
  expect(edit.history.length).toBe(2);expect(isCurrentUncertainty(r,c,edit,p)).toBe(false);
  expect(isCurrentUncertainty(r,c,copy,p)).toBe(true);
  expect(()=>editBudget(edit,1,()=>{})).toThrow(/Конфликт/);
  expect(()=>editBudget(edit,2,d=>d.context={...c,trialId:"foreign"})).toThrow();
  const other=structuredClone(b);other.readings.eve.basis="changed";
  expect(isCurrentUncertainty(r,c,other,p)).toBe(false);
  expect((await evaluateUncertainty(c,other,p)).budgetDigest).not.toBe(r.budgetDigest);
  expect(isCurrentUncertainty(r,c,b,{...p,profileId:"wrong"})).toBe(false);
  let live={context:c,profile:p,budget:b};
  expect(await acceptUncertainty(r,()=>live)).toEqual(r);
  const late=acceptUncertainty(r,()=>live);
  live={...live,budget:edit};
  await expect(late).rejects.toThrow();
  expect(Object.isFrozen(r.budget.readings.L)).toBe(true);
  expect(Object.isFrozen(r.metrics.E)).toBe(true);
  const developing=evaluateUncertainty(c,b,p);
  b.thermal.trace="modified";
  expect(isCurrentUncertainty(await developing,c,b,p)).toBe(false);
});
it.each(["schema","version","digest","typed","history","normalized","mixed","nonjson","malformed"])
("reject corrupted input %s",async k=>{
  const {context:c,profile:p}=await fixture("short");
  const container=JSON.parse(await serializeBudget(sample(c,"complete"),p));
  const b=container.budget as Budget;
  if(k==="schema") container.schema="v2";
  if(k==="version") container.budget.methodVersion="1.1";
  if(k==="digest") container.digest="x";
  if(k==="typed") container.budget.method.confirmed="yes";
  if(k==="history") b.history=[];
  if(k==="normalized") b.readings.q.normalized="2";
  if(k==="mixed") container.budget.calibration.absolute="1";
  if(k==="malformed") delete container.budget.thermal;
  if(k==="nonjson") {
    for (const bad of [NaN,Infinity,123n,()=>0]) {
      await expect(evaluateUncertainty(c,{...b,extra:bad} as Budget,p)).rejects.toThrow();
    }
    return;
  }
  await expect(restoreBudget(JSON.stringify(container),c,p)).rejects.toThrow();
  if(!["schema","digest"].includes(k)) expect(()=>validateBudget(c,b,p)).toThrow();
});
it("over 4 m, an additional agreement is needed, no rounding down to 4000",async()=>{
  const {context,profile:p}=await fixture("long");
  const c={...context,fullTravel:"4000.00000000000001"};
  const b=sample(c,"complete");
  expect((await evaluateUncertainty(c,b,p)).metrics.B.status).toBe("NEEDS_METROLOGIST");
  const a=editBudget(b,1,x=>Object.assign(x.method,{sectionBasis:"SYN",sectionConfirmed:true}));
  expect((await evaluateUncertainty(c,a,p)).metrics.B.status).toBe("ESTIMATED");
});
