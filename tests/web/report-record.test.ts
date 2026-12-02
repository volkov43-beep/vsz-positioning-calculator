import { describe, expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { snapshotDigest } from "../../src/core/snapshot";
import { exampleRows, validate } from "../../src/planning";
import { draft, editorPosition } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { fields } from "../../src/web/reportFields";
import { acceptedFor, assessRecord, capturePreview, fieldValue, newRecord, revise, updateRecord, missingAtRun } from "../../src/web/reportRecord";
import { request } from "../planning/sample";

it("opens a distinct, empty record for each trial without inventing factual dates or a passport", () => {
  for (const synthetic of [false,true]) {
    const req = draft(synthetic), record = newRecord(req.trialId);
    expect(record.trialId).toBe(req.trialId);
    expect(record.createdAt).toBe(record.updatedAt);
    expect(record.reportMeta).toEqual({});
    expect(record.machine).toEqual({});
    expect(record.conditions.temperatures).toEqual([]);
    expect(fieldValue(record, fields.find(f=>f.key==="corrections")!)).toBe("unknown");
    expect(newRecord(draft(false).trialId).recordRevision).not.toBe(record.recordRevision);
  }
});
it("keeps current arithmetic and historical qualification immutable after editing report metadata", async () => {
  const req = draft(true); req.runId = "metadata-test";
  const r = newRecord(req.trialId), plan = freshSession();
  const first = assessRecord(r,req.inputs,plan);
  req.missingReportFields = missingAtRun(first,r);
  const result = await calculateAxis(req);
  if (result.state !== "research-computed") throw Error(result.state);
  const previous = capturePreview(r,req,result,plan);
  expect(previous.record.reportMeta.date).toBeUndefined();
  expect(result.report.missingFields).toContain("temperature");
  expect(result.axis.B).toBe(4); expect(result.axis.Bbar).toBe(0.8);
  const next = updateRecord(r,req.inputs,{key:"operator",value:"Учебный оператор"});
  const dated = updateRecord(next,req.inputs,{key:"date",value:"2001-02-03"});
  const now = capturePreview(dated,req,result,plan);
  expect(now.runKey).toEqual(previous.runKey);
  expect(now.runKey.inputDigest).toBe(await snapshotDigest(req.inputs));
  expect(now.record.recordRevision).not.toBe(previous.record.recordRevision);
  expect(now.record.basisRevision).toBe(previous.record.basisRevision);
  expect(now.reportId).not.toBe(previous.reportId);
  expect(now.record.reportMeta.date).toBe("2001-02-03");
  expect(now.generatedAt).not.toContain("2001-02-03");
  expect(result.report.missingFields).toContain("operator");
  expect(now.assessment.missing.some(m=>m.key==="operator")).toBe(false);
  expect(previous.record.reportMeta.operator).toBeUndefined();
  expect(now.origin).toEqual({kind:"synthetic",sourceId:req.origin.kind==="synthetic" ? req.origin.sourceId : ""});
  expect(now.productionEligible).toBe(false);
  for (const stale of [{...req,runId:"another"},{...req,trialId:"another"},{...req,inputRevision:2},
    {...req,origin:{kind:"measurement" as const}},{...req,inputs:{...req.inputs,positions:[]}}])
    expect(()=>capturePreview(dated,stale,result,plan)).toThrow("актуальный");
});
it.each(["serial","inventory","model","source","sign","scale","maker","instrument","instrumentId","components"])("requires an explicit first binding and prevents replacing or erasing measured identity %s", key => {
  const req = draft(false), r = newRecord(req.trialId);
  req.inputs.positions[0].observations.up[0].raw = "abc";
  expect(()=>updateRecord(r,req.inputs,{key,value:"Источник А"})).toThrow();
  const bound = updateRecord(r,req.inputs,{key,value:"Источник А",sameObject:true});
  expect(()=>updateRecord(bound,req.inputs,{key,value:"Источник Б",sameObject:true})).toThrow();
  expect(()=>updateRecord(bound,req.inputs,{key,value:"",sameObject:true})).toThrow();
  expect(updateRecord(bound,req.inputs,{key,value:"Источник А"})).toBe(bound);
  expect(req.inputs.positions[0].observations.up[0].raw).toBe("abc");
});
it("allows an unmeasured passport to be corrected and resets the next trial independently", () => {
  const req=draft(false), blank=newRecord(req.trialId);
  const record=updateRecord(blank,req.inputs,{key:"serial",value:"И-01"});
  expect(updateRecord(record,req.inputs,{key:"serial",value:"И-02"}).machine.serial).toBe("И-02");
  expect(newRecord(draft(false).trialId).machine.serial).toBeUndefined();
});
it("uses only the accepted plan for this trial and exact live geometry, and retires its conditions basis", async () => {
  const q=request(), p=await validate(q,exampleRows), req=draft(false);
  req.trialId = q.base.trialId;
  req.inputs.axis.fullTravelMm=q.passport.fullTravelMm;
  req.inputs.positions=p.positions.map(row=>editorPosition(row.positionId,row.executableMm ?? row.rawMm));
  const s=freshSession(), record=revise(newRecord(req.trialId),"plan");
  expect(acceptedFor(record,req.inputs,s)).toBeUndefined();
  s.accepted=p; s.form.system="Неприменённый черновик";
  expect(acceptedFor(record,req.inputs,s)?.request.passport.frame?.system).toBe(q.passport.frame?.system);
  expect(acceptedFor(newRecord("another"),req.inputs,s)).toBeUndefined();
  expect(acceptedFor(record,{...req.inputs,positions:[...req.inputs.positions].reverse()},s)).toBeUndefined();
  const change=updateRecord(record,req.inputs,{key:"speed",value:"2,500"});
  expect(assessRecord(change,req.inputs,s).planStatus).toContain("повторная проверка");
  expect(assessRecord(revise(change,"plan"),req.inputs,s).planStatus).toBe("Принятый план");
});
it("validates only applicable condition fields and preserves arbitrary temperature locations and decimal strings", () => {
  const req=draft(false), s=freshSession();
  let r=newRecord(req.trialId);
  function missing() { return assessRecord(r,req.inputs,s).missing.map(m=>m.key); }
  expect(missing()).toContain("pressure"); expect(missing()).not.toContain("pressureStart");
  r=updateRecord(r,req.inputs,{key:"pressure",value:"yes"}); expect(missing()).toContain("pressureStart");
  r=updateRecord(r,req.inputs,{key:"pressureStart",value:"101,2300"});
  expect(r.conditions.fields.pressureStart).toBe("101,2300");
  r=updateRecord(r,req.inputs,{key:"pressure",value:"na"});
  expect(missing()).toContain("pressureNote"); expect(missing()).not.toContain("pressureEnd");
  const points=Array.from({length:7},(_,i)=>({id:String(i),location:"Точка "+i,start:"-0,00100",end:"0"}));
  r=updateRecord(r,req.inputs,{temperatures:points});
  expect(r.conditions.temperatures).toEqual(points); expect(missing()).not.toContain("6-start");
  points[0].start="abc";expect(r.conditions.temperatures[0].start).toBe("-0,00100");
});
it("complete report fields do not certify the procedure or override travel limits", () => {
  const req=draft(false), session=freshSession();
  let r=newRecord(req.trialId);
  for(const f of fields) {
    const kind = f.kind;
    const value = kind==="fact" ? "no" : kind==="date" ? "2026-01-06" : kind==="time" ? "12:00" :
      kind==="unit" ? "мм/мин" : kind==="year" ? "2025" : kind==="percent" ? "45" : "1";
    r=updateRecord(r,req.inputs,{key:f.key,value});
  }
  r=updateRecord(r,req.inputs,{temperatures:[{id:"a",location:"Зона А",start:"20,00",end:"20,01"}]});
  const assessment=assessRecord(r,req.inputs,session);
  expect(assessment.missing).toEqual([]);
  expect(assessment.applicability).toBe("Нарушены условия испытания");
  expect(assessment.reasons).toContain("Указана работа с нагрузкой.");
  const short = assessRecord(r, { ...req.inputs, positions: req.inputs.positions.slice(0, 4) }, session);
  expect(short.missing).toEqual([]);
  expect(short.applicability).toBe("Вне поддерживаемого профиля");
  expect(short.reasons).toContain("Указана работа с нагрузкой.");
  expect(assessRecord(r,{...req.inputs,axis:{...req.inputs.axis,fullTravelMm:"2000,0001"}},session).applicability).toContain("Вне");
});


it("checks the humidity bound in exact decimal text and retains the original unit and spelling", () => {
  const req=draft(false); const s=freshSession();
  let r=updateRecord(newRecord(req.trialId),req.inputs,{key:"humidity",value:"yes"});
  for (const raw of ["100,00000000000000001","-0,001","abc"]) {
    r=updateRecord(r,req.inputs,{key:"humidityStart",value:raw});
    expect(assessRecord(r,req.inputs,s).missing.some(m=>m.key==="humidityStart")).toBe(true);
  }
  r=updateRecord(r,req.inputs,{key:"humidityStart",value:"0100,0000"});
  expect(assessRecord(r,req.inputs,s).missing.some(m=>m.key==="humidityStart")).toBe(false);
  expect(r.conditions.fields.humidityStart).toBe("0100,0000");
});

describe("applicability of a preliminary report", () => {
  const outside = "Вне поддерживаемого профиля";
  const unconfirmed = "Требует инженерного подтверждения";
  it.each([
    [4, "1000", "outOfScope", "PLAN_TOO_SHORT", outside],
    [5, "1000", "unconfirmed", null, unconfirmed],
    [5, null, "unconfirmed", "TRAVEL_UNCONFIRMED", unconfirmed],
    [5, "abc", "unconfirmed", "TRAVEL_UNCONFIRMED", "Некорректный параметр полного хода"],
    [5, "0", "outOfScope", "OUTSIDE_TRAVEL_PROFILE", outside],
    [5, "-1", "outOfScope", "OUTSIDE_TRAVEL_PROFILE", outside],
    [5, "2000", "unconfirmed", null, unconfirmed],
    [5, "2000,0001", "outOfScope", "OUTSIDE_TRAVEL_PROFILE", outside],
    [5, "2000.00000000000000001", "outOfScope", "OUTSIDE_TRAVEL_PROFILE", outside],
  ] as const)("matches the core for %i positions and travel %s", async (count, travel, core, issue, display) => {
    const request = draft(true);
    request.inputs.positions = request.inputs.positions.slice(0, count);
    request.inputs.axis.fullTravelMm = travel;
    const record = newRecord(request.trialId), planning = freshSession();
    const result = await calculateAxis(request);
    if (result.state !== "research-computed") throw Error(result.state);
    expect(result.applicability.state).toBe(core);
    if (issue) expect(result.applicability.issues).toContain(issue);
    expect(Object.keys(result.axis)).toHaveLength(12);
    expect(assessRecord(record, request.inputs, planning).applicability).toBe(display);
    expect(capturePreview(record, request, result, planning).assessment.applicability).toBe(display);
  });

  it("retains both established violations even when the travel entry is unreadable", () => {
    const request = draft(true);
    request.inputs.positions = request.inputs.positions.slice(0, 4);
    request.inputs.axis.fullTravelMm = "abc";
    const record = updateRecord(newRecord(request.trialId), request.inputs, { key: "unloaded", value: "no" });
    const review = assessRecord(record, request.inputs, freshSession());
    expect(review.applicability).toBe(outside);
    expect(review.reasons).toEqual(expect.arrayContaining([
      "В матрице менее пяти позиций.", "Указана работа с нагрузкой.", expect.stringContaining("Проверьте числовую запись"),
    ]));
  });
});
