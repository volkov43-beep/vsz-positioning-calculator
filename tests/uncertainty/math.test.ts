import { expect,it } from "vitest";
import { evaluateUncertainty,editBudget,inputs,metrics,reading,type Field,type Budget,type Component,type Evaluation,type MetricKey } from "../../src/uncertainty";
import { fixture,sample } from "../../src/web/ux03gUncertainty/fixtures";
import oracle from "./reference.json";

function put(b:Budget,k:Field,value:string,kind:"full"|"value"|"half"="value",unit:string=inputs[k][1]) {
  b.readings[k]=reading(value,unit,kind,"SYN","Контроль");
}
function compare(r:Evaluation,ref:{parts:Record<string,string>;U:Record<string,string>}) {
  expect(r.complete).toBe(true);
  const check=(v:number|undefined,s:string)=>expect(Math.abs(v!-Number(s))).toBeLessThan(1e-9);
  for (const [k,v] of Object.entries(ref.parts)) {
    const x=r.contributions[k as Component];
    check(k==="S"?r.S:x?.status==="known"?x.signed:undefined,v);
  }
  for (const k of metrics) {
    const x=r.metrics[k];
    if (!(k in ref.U)) {expect(x).not.toHaveProperty("value"); continue;}
    if (x.status!=="ESTIMATED") throw Error(k);
    check(x.value,ref.U[k]); expect(x).toMatchObject({unit:"um",k:2,precision:"RN64"});
    expect(x.formula && x.substitution && x.sources.length).toBeTruthy();
  }
  expect(JSON.parse(JSON.stringify(r))).toEqual(r);
}
it.each(["W2-A5","W1","stand","long"] as const)("Decimal oracle %s",async id=>{
  const {context:c,profile:p}=await fixture(id==="long"?"long":"short");
  const b=sample(c,id==="W2-A5"?"table":"complete");
  if (id==="W1") put(b,"L","2");
  const r=await evaluateUncertainty(c,b,p);
  compare(r,oracle.cases[id]);
  expect(r.metrics.Bbar.status).toBe("NO_METHOD");
  if (id==="W2-A5") {
    expect(r.contributions.Tp?.status).toBe("excluded");
    expect(r.contributions.Kp?.status).toBe("excluded");
  }
});
it.each(oracle.gridCalibration.map((x,i)=>[x,i] as const))("Decimal grid Ucal %s, index %i",async(x,i)=>{
  const {context:c,profile:p}=await fixture(i%2?"long":"short");
  const b=sample(c,"complete");
  const a=i+1;
  b.calibration.branch=(["absolute","specific","manufacturer"] as const)[i%3];
  if (i%3===2) Object.assign(b.calibration,{k:"",certificate:"no"});
  put(b,"cal",x,i%3===2?"full":"value",i%3?"мкм/м":"мкм");
  put(b,"L",String((a+5)/10));put(b,"q",String(a/10));
  put(b,"tempM","18.7");put(b,"alphaM","11");put(b,"rtM",".45","full");put(b,"raM",".1","full");
  put(b,"tempP","23");put(b,"alphaP","5.2");put(b,"rtP",".11","full");put(b,"raP",".3","full");
  b.thermal.machineSeries="18.6;18.7";b.thermal.deviceSeries="23;23";
  put(b,"eve",String(a/10));b.environment.samples="0;"+a/10;
  compare(await evaluateUncertainty(c,b,p),oracle.cases[("grid-"+i) as keyof typeof oracle.cases]);
});
it.each(["absolute","specific","manufacturer"] as const)("G1-X21 %s",async branch=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"complete");
  put(b,"L","2");b.calibration.branch=branch;
  if (branch==="absolute") put(b,"cal","1","value","мкм");
  if (branch==="manufacturer") {
    Object.assign(b.calibration,{k:"",certificate:"no"});put(b,"cal","0,5","half");
  }
  const r=await evaluateUncertainty(c,b,p);
  expect(r.contributions.D).toMatchObject({signed:{absolute:1,specific:2,manufacturer:1.2}[branch]});
  expect(r.contributions.Q).toMatchObject({signed:0.15});
});
it.each([["15",-6],["20",0],["25",6]] as const)("G1-X22/X23 · signed ΔT %s",async (tempK,signed)=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"complete");
  put(b,"L","1");put(b,"tempM",tempK);put(b,"rtM","0,35","half");
  b.thermal.machineSeries=tempK+";"+tempK;
  const r=await evaluateUncertainty(c,b,p);
  expect(r.contributions.Km).toMatchObject({signed,magnitude:Math.abs(signed)});
  expect(r.contributions.Kp).toMatchObject({signed:.24});
  expect(r.contributions.Tm).toMatchObject({signed:5.04});
  put(b,"rtM","0.7","full");
  expect((await evaluateUncertainty(c,b,p)).metrics).toEqual(r.metrics);
});
it("G1-X23 · Tp and Kp are independently excluded",async()=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"complete"),t=sample(c,"table");
  b.thermal.Tp="inD";b.thermal.tpBasis=t.thermal.tpBasis;
  b.readings.alphaP=t.readings.alphaP;b.readings.rtP=t.readings.rtP;
  const r=await evaluateUncertainty(c,b,p);
  expect(r.contributions.Tp?.status).toBe("excluded");expect(r.contributions.Kp?.status).toBe("known");
  b.thermal.tpBasis="";expect((await evaluateUncertainty(c,b,p)).complete).toBe(false);
});
it("G1-X24 · V alone, no S or final E",async()=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"environment");
  const r=await evaluateUncertainty(c,b,p);
  expect(r.complete).toBe(false);expect(r.S).toBeUndefined();
  expect(r.metrics).toMatchObject({R:{value:2.244},R_up:{value:2.04},R_down:{value:2.04},B:{value:.918}});
  expect(r.metrics.E).not.toHaveProperty("value");
  expect(r.metrics.E.status).toBe("INSUFFICIENT_DATA");
  expect(r.metrics.E).toMatchObject({missing:expect.arrayContaining(["cal","L"])});
});
it.each(["long","short"] as const)("G1-X25 · S=9, V≈2 · %s",async key=>{
  const {context:c,profile:p}=await fixture(key),b=sample(c,"table");
  put(b,"L","1");put(b,"q","0");put(b,"cal","3");put(b,"rtM","0","full");put(b,"raM","0","full");
  put(b,"eve","3.3333333333333333333333333333333333333333");
  const r=await evaluateUncertainty(c,b,p);
  expect(r.S).toBe(9);
  if (key==="long") {
    expect(r.metrics.E).toMatchObject({value:Math.sqrt(13)});
    expect(r.metrics.B).toMatchObject({value:4});
    expect(r.metrics.M.status).toBe("NEEDS_METROLOGIST");
    for (const k of metrics.filter(k=>/^[RA]/.test(k))) expect(r.metrics[k].status).toBe("UNAVAILABLE");
  } else {
    for(const [k,v] of Object.entries({E:9.8,M:9.4,A:25.8})) {
      const x=r.metrics[k as MetricKey];
      expect(x.status==="ESTIMATED" && x.value).toBeCloseTo(Math.sqrt(v),12);
    }
  }
});
it.each(["0.4","0.51","0.6"] as const)("A.10 exact sign · %s",async sd=>{
  const {context,profile:p}=await fixture("short");
  const c={...context,series:context.series!.map(x=>({...x,upSd:sd,downSd:sd}))};
  const b=sample(c,"complete"), r=await evaluateUncertainty(c,b,p);
  const a=await evaluateUncertainty(c,editBudget(b,1,x=>x.correction={requested:true,basis:"SYN"}),p);
  expect(r.metrics).toEqual(a.metrics);
  if (sd==="0.4") expect(a.correction).toMatchObject({status:"BLOCKED",reasons:expect.arrayContaining(["p1 ↑ · s² − (V/2)² < 0"])});
  else if (a.correction.status==="CORRECTED") {
    const v=sd==="0.51"?0:Number(oracle.correction.sd);
    expect(a.correction.R_up).toBeCloseTo(4*v,13);expect(a.correction.R).toBeCloseTo(2+4*v,13);
    expect(a.correction.rows[0].reversal).toBe("-2");
  } else throw Error("A.10");
});
it("A.10 does not publish partial results",async()=>{
  const {context,profile:p}=await fixture("short");
  const c={...context,series:[...context.series!,{positionId:"missing"}]},b=sample(c,"complete");
  b.correction={requested:true,basis:"SYN"};
  const r=await evaluateUncertainty(c,b,p);
  expect(r.correction).toMatchObject({status:"BLOCKED"});expect(r.correction).not.toHaveProperty("rows");
});
it.each(["long","short"] as const)("A.10 requires actual environmental series · %s",async key=>{
  const {context:c,profile:p}=await fixture(key),b=sample(c,"table");
  b.correction={requested:true,basis:"SYN"};
  expect((await evaluateUncertainty(c,b,p)).correction.status).toBe("BLOCKED");
});
it.each(["","1","1.96","3","2.00000000000000000000001"] as const)("k=%s is not k=2",async k=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"complete");
  b.calibration.k=k;
  const r=await evaluateUncertainty(c,b,p);
  expect(r.metrics.A.status).toBe("NEEDS_METROLOGIST");expect(r.contributions.D).not.toHaveProperty("signed");
});
const invalid:[string,(b:Budget)=>void][]=[
  ["incorrect unit",b=>b.readings.cal.unit="мкм"],["ambiguous",b=>b.calibration.branch="ambiguous"],
  ["no certificate",b=>b.calibration.certificate="no"],["no source",b=>b.readings.q.sourceId=""],
  ["unsupported exclusion",b=>b.readings.q={...b.readings.q,state:"excluded",raw:"",normalized:null}],
  ["zero L",b=>put(b,"L","0")],["negative q",b=>put(b,"q","-1")],
  ["negative range",b=>put(b,"rtM","-0.2","full")],["negative Ucal",b=>put(b,"cal","-1")],
  ["zero no proof",b=>{put(b,"q","0");b.readings.q.basis="";}],
  ["resolution",b=>b.setup.resolutionChecked=false],["placement",b=>b.setup.within10=false],
  ["temperature as range",b=>put(b,"tempP","21","half")],
  ["double",b=>b.thermal.mode="duplicate"],["in D twice",b=>b.thermal.Tp="inD"],
  ["unconfirmed NDR",b=>b.thermal.mode="none"],["single reading",b=>b.thermal.machineSeries="19"],
  ["huge",b=>put(b,"L","1e9000")],["overflow",b=>put(b,"q","1e280")],
  ["nonzero to zero",b=>put(b,"q","1e-220")],["subnormal",b=>put(b,"cal","1e-314")],
  ["invalid date",b=>b.calibration.date="2026-02-29"],["not finite",b=>put(b,"q","Infinity")],
  ["NaN",b=>put(b,"q","NaN")],["numeric sum limit",b=>put(b,"cal","1e170")],
];
it.each(invalid)("refuse %s",async(_,alter)=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"complete");
  alter(b);const r=await evaluateUncertainty(c,b,p);
  expect(r.metrics.A).not.toHaveProperty("value"); expect(r.complete).toBe(false);
  expect(r.problems.length).toBeGreaterThan(0); expect(JSON.parse(JSON.stringify(r))).toEqual(r);
});
it.each(["temperature","working","duration","layout","mismatch","confirmation","missing"] as const)("reject false E_VE · %s",async k=>{
  const {context:c,profile:p}=await fixture("short"),b=sample(c,"complete");
  if(k==="temperature"||k==="working") b.environment.mode=k;
  if(k==="duration") b.environment.minutes="-1";
  if(k==="layout") b.environment.layout="";
  if(k==="mismatch") b.environment.samples="1;2";
  if(k==="confirmation") b.environment.confirmed=false;
  if(k==="missing") put(b,"eve","");
  const r=await evaluateUncertainty(c,b,p);
  expect(r.contributions.V?.status).toBe("missing");
  expect(Object.values(r.metrics).some(m=>m.status==="ESTIMATED")).toBe(false);
});
