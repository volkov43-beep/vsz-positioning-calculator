import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { snapshotDigest } from "../../../src/core/snapshot";
import { editCoordinate, prepareApply, propose, proposeRows, recommendCount, sourceRow, type Proposal } from "../../../src/planning";
import { draft } from "../../../src/web/model";
import { activeTrial, freshSession, guardCurrent, passport, planRequest, type PlanForm } from "../../../src/web/planModel";
import { Planner } from "../../../src/web/Planner";
import { PlanPreview } from "../../../src/web/PlanPreview";
import { countValue, describe, manualRows, matchingPlan, orderByTarget, outdated, placement, reopen, unsupported } from "../../../src/web/ux03gPlan/review";
import { applyReading, calculationBlock, inputConflict, newForm, revision, selectBasis } from "../../../src/web/ux03gData";

function setup(length: string | null = "2000", patch: Partial<PlanForm> = {}) {
  const req = draft(false), session = freshSession();
  req.inputs.axis.fullTravelMm = length;
  session.form = { ...session.form, source: "Учебный паспорт", confirmed: true, system: "X", positive: "Вправо",
    start:"10", end:"1990", left:"10", right:"1990", choice:"free", gridOrigin:"0", gridStep:"0.01", ...patch };
  return { req, session, active: activeTrial(req,session), form: session.form };
}

it.each([
  ["1",5], ["800",5], ["1000",5], ["1000,00000000000001",6], ["1001",6], ["1200",6],
  ["1200.0001",7], ["1500",8], ["1800",9], ["1999.999",10], ["2000",10],
  ["2000.00000000000001",null], ["4001",null], ["0",null], ["-0,01",null], ["1 mm",null], ["",null], [null,null],
] as const)("shows the exact minimum and auto count for %s mm", (length,expected) => {
  const {req,session,form}=setup(length);
  const result=recommendCount(passport(req.inputs.axis,form));
  expect(result.minimum).toBe(expected);
  const html=renderToStaticMarkup(<Planner req={req} session={session} change={()=>null} commit={async()=>"blocked"}/>);
  expect(html).toContain("<dt>Минимум</dt><dd>"+(expected ?? "—")+"</dd>");
  expect(html).toContain("<dt>Рекомендуем</dt><dd>"+(expected ?? "—")+"</dd>");
  if (expected) expect(html).toContain(expected + " × 10 = " + expected*10);
});

it.each([{confirmed:false},{source:"  "}])("never substitutes span for undocumented travel %j", async patch=>{
  const {active,form}=setup("2000", patch);
  const p=await propose(await planRequest(active,form));
  expect(p.recommendation.minimum).toBeNull();
  expect(p.state).toBe("needs-input");
  expect(p.positions).toHaveLength(0);
});

it.each([["",10],["2",2],["09",9],[" 11 ",11],["2048",2048],["1",null],["2049",null],["2e1",null],["4.5",null],["-3",null]] as const)(
  "bounds the manual table size for %s", (s,n)=>expect(countValue(s,10)).toBe(n));

it.each([["1","0.01","0.99",5],["1000","10","990",5],["1500","10","1490",8],["1999.999","10","1990",10],
  ["2000","10","1990",10],["2000","10","1990",11],["1000","10","990",14]] as const)(
  "generates reproducible executable targets for travel %s and %s…%s at %i rows",async (length,left,right,n)=>{
    const {active,form}=setup(length,{left,right,start:left,end:right,count:String(n)});
    const before=structuredClone(active);
    const request=await planRequest(active,form);
    const plan=await propose(request);
    expect(plan.state).toBe("draft");
    expect((await propose(request)).version).toBe(plan.version);
    expect(plan.count).toBe(n);
    expect(plan.reversal.left.state).toBe("unconfirmed");
    expect(plan.engineering.state).toBe("pending");
    const op=await prepareApply(active,plan,plan.version);
    if (op.state!=="ready") throw Error(op.state);
    expect(op.inputs.positions.map(row=>[row.positionId,row.targetMm])).toEqual(plan.positions.map(row=>[row.positionId,row.executableMm]));
    expect(op.inputs.positions.flatMap(r=>[...r.observations.up,...r.observations.down])).toHaveLength(n*10);
    expect(active).toEqual(before);
  });

it("explains the actual weighted layout on the machine grid without treating it as a 2016 check",async()=>{
  const {active,form}=setup();
  const plan=await propose(await planRequest(active,form));
  const info=placement(plan)!;
  expect(info.pitch).toBe("220");
  expect(info.points[1].offset).toBe("-73.33");
  expect(info.points[0].percent).toBe(0);
  expect(info.points.at(-1)?.percent).toBe(100);
  expect(placement(await propose(await planRequest(active,{...form,count:"14"})))?.pitch).toBe("1980/13");
});

it("retains raw strings, applies edited grid values and preserves the original proposal, receipt and IDs",async()=>{
  const {req,active,form,session}=setup();
  const request=await planRequest(active,form);
  const generated=await propose(request);
  const rows=generated.positions.map(sourceRow);
  rows[1]=editCoordinate(rows[1],"100,00400");
  const p=await proposeRows(request,rows,new Set(["plan-2"]));
  expect(p.positions[1].positionId).not.toBe("plan-2");
  expect(p.positions[1].originalProposalMm).toBe(generated.positions[1].rawMm);
  const op=await prepareApply(active,p,p.version);
  if (op.state!=="ready") throw Error(op.state);
  expect(op.inputs.positions[1].targetMm).toBe("100");
  expect(p.positions[1].rawMm).toBe("100,00400");
  expect(op.receipt.inputDigest).toBe(await snapshotDigest(op.inputs));
  const saved={...session,accepted:p,receipt:op.receipt,frame:p.request.passport.frame};
  const live={...req,inputs:op.inputs,inputRevision:op.receipt.inputRevision};
  expect(matchingPlan(live,saved)).toBe(p);
  expect(matchingPlan({...live,trialId:"other"},saved)).toBeUndefined();
  expect(matchingPlan(req,saved)).toBeUndefined();
  const applied=activeTrial(live,saved,new Set(p.positions.map(x=>x.positionId)));
  expect((await prepareApply(applied,p,p.version)).state).toBe("already-applied");
  const rechecked=await proposeRows(await planRequest(applied,reopen(p)),p.positions,applied.reservedPositionIds!);
  expect(rechecked.positions).toEqual(p.positions);
  expect((await prepareApply(applied,rechecked,rechecked.version)).state).toBe("unchanged-inputs");
});

it("sorts exact values stably without converting long decimal coordinates to binary64",()=>{
  const {form}=setup();
  const rows=manualRows(5,form);
  expect(rows.map(r=>r.rawMm)).toEqual(["10","","","","1990"]);
  expect(orderByTarget(rows)).toBeNull();
  [rows[1].rawMm,rows[2].rawMm,rows[3].rawMm]=["20.00000000000000001","20","20,0"];
  expect(orderByTarget(rows)).toEqual([0,2,3,1,4]);
  expect(rows[1].rawMm).toBe("20.00000000000000001");
});

it.each([
  [1,"10","COORD_DUP"],[1,"10.004","GRID_DUP"],[1,"2000","SECTION_BOUND"],[1,"500","COORD_ORDER"],
  [0,"11","END_MISMATCH"],[1,"","MISSING_MM"],[1,"12°","OBS_MALFORMED"],[1,"10.00000000000000001","COORD_COLLISION"],
] as const)("does not apply row %i = %s (%s)",async(i,rawMm,code)=>{
  const {active,form}=setup();
  const r=await planRequest(active,form);
  const rows=(await propose(r)).positions.map(sourceRow);
  rows[i]=editCoordinate(rows[i],rawMm);
  const p=await proposeRows(r,rows,new Set());
  expect(p.findings.some(f=>f.code===code)).toBe(true);
  expect(placement(p)).toBeNull();
  expect((await prepareApply(active,p,p.version)).state).toBe("blocked");
  if(code==="GRID_DUP") expect(describe(code,"")).toContain("узел сетки");
});

it("distinguishes a reversal contradiction from missing evidence and from mechanical space",async()=>{
  const {form,active}=setup();
  form.min="0";form.max="2000";
  form.leftApproach={bothSides:"possible",availableMm:"3",requiredMm:"5",basis:"Проверка"};
  const p=await propose(await planRequest(active,form));
  expect(p.reversal.left).toMatchObject({state:"contradiction",availableMm:"3",mechanicalSpaceMm:"10"});
  expect(p.reversal.right.state).toBe("unconfirmed");
  expect(p.state).toBe("refused");
});

it("invalidates in-flight work when the record, input object, serial or revision changes",async()=>{
  const {active,form,req,session}=setup();
  const p=await propose(await planRequest(active,form));
  expect(guardCurrent(req,session,active,p.request.base)).toBe(true);
  expect(guardCurrent(req,{...session,serial:2},active,p.request.base)).toBe(false);
  for(const candidate of [{...active,trialId:"new"},{...active,inputRevision:2},structuredClone(active)]) {
    expect(outdated(candidate,p,active.inputs)).toBe(true);
  }
  expect((await prepareApply({...active,conditionsVersion:"2"},p,p.version)).state).toBe("conflict");
  expect((await prepareApply(active,p,"different")).state).toBe("conflict");
});

it.each(["axis","profile","unit","cycle"])("rejects unsupported %s at the planner boundary",key=>{
  const {req}=setup();
  const x=structuredClone(req.inputs);
  if (key==="axis") Object.assign(x.axis,{kind:"angular"});
  if (key==="profile") Object.assign(x.profile,{profileId:"2016"});
  if (key==="unit") Object.assign(x.positions[0].observations.up[0],{sourceUnit:"deg"});
  if (key==="cycle") x.positions[0].observations.up=x.positions[0].observations.up.slice(1);
  expect(unsupported(x)).not.toBe("");
  expect(unsupported(req.inputs)).toBe("");
});

it("keeps 2016 informational and expires the old proposal through the existing basis command",async()=>{
  const c=newForm();
  const change=selectBasis(c,{trialId:c.request.trialId,revision:revision(c),entryMode:"deviation"});
  if(change.state!=="applied") throw Error(change.message);
  const next=selectBasis(change.next,{trialId:c.request.trialId,revision:revision(change.next),edition:"2016"});
  if(next.state!=="applied") throw Error(next.message);
  expect(calculationBlock(next.next)).toContain("2006");
  expect(next.next.planning.serial).toBeGreaterThan(change.next.planning.serial);
  expect(next.next.planning.receipt).toBeUndefined();
});

it("protects an achieved coordinate under the application binding contract",()=>{
  const c=newForm();
  c.request.inputs.positions[0].targetMm="10";
  const next=selectBasis(c,{trialId:c.request.trialId,revision:revision(c),entryMode:"achieved"});
  if(next.state!=="applied") throw Error(next.message);
  const a=applyReading(next.next,{trialId:c.request.trialId,revision:revision(next.next),entryMode:"achieved",
    positionId:"p01",targetMm:"10",direction:"up",repeat:1,sourceUnit:"mm",raw:"10,00020"});
  if(a.state!=="applied") throw Error(a.message);
  const inputs=a.next.request.inputs;
  const changed=structuredClone(inputs);changed.positions[0].targetMm="11";
  expect(inputConflict(a.next.record,inputs,null,changed,null)).toBe("target");
  expect(a.next.record.protocol?.coordinates[0].raw).toBe("10,00020");
});

it("checks 2048 rows with one visible page and rejects 2049",async()=>{
  const {active,form}=setup("2000",{count:"2048"});
  const plan: Proposal=await propose(await planRequest(active,form));
  expect(plan.count).toBe(2048);
  expect(plan.state).toBe("draft");
  const noop=()=>{};
  const html=renderToStaticMarkup(<PlanPreview plan={plan} teaching={false} active={active} rows={plan.positions}
    initial={plan.positions} edits={false} stale={false} pending={false} edit={noop} resize={noop} sort={noop} check={noop} apply={noop} cancel={noop}/>);
  expect(html.match(/id="plan-row-/g)).toHaveLength(24);
  expect(html).toContain("1–24 из 2048");
  expect((await propose(await planRequest(active,{...form,count:"2049"}))).state).toBe("refused");
});
