import { describe, expect, it } from "vitest";
import { calculateAxis } from "../../../src/core/axis";
import { prepareReport } from "../../../src/reporting/snapshot";
import { captureTrial, restoreTrial } from "../../../src/storage/trial";
import { draft } from "../../../src/web/model";
import { freshSession } from "../../../src/web/planModel";
import { newRecord } from "../../../src/web/reportRecord";
import { activeReportFields, applyFormCommand, applyReading, buildFormView, calculationBlock, canIssue,
  hasCurrent, inputConflict, newForm, protocolOf, revision, selectBasis, type FormContext, type FormEdit, type Outcome } from "../../../src/web/ux03gData";

function sample(complete = true): FormContext {
  const request = draft(complete);
  return { request, record: newRecord(request.trialId), planning: freshSession() };
}
const stamp = (c: FormContext) => ({ trialId: c.request.trialId, revision: revision(c) });
const command = (c: FormContext, edit: FormEdit) => applyFormCommand(c,{ ...stamp(c),edit });
const edit = (c: FormContext, fieldId: string, raw: string) => command(c,{ type: "edit",fieldId,raw });
function applied(o: Outcome) {
  if (o.state !== "applied") throw Error(o.message);
  return o.next;
}
const save = async (c: FormContext) => restoreTrial(await captureTrial(c.request,c.record,c.planning));
const table = (c: FormContext, id: string) => buildFormView(c).repeaters.find(r => r.id === id)!;
function ready(c: FormContext) {
  c.record.reportMeta = { title: "Стенд", date: "2024-02-29" };
  c.record.machine = { model: "Демо", inventory: "0001" };
  return c;
}
async function run(c: FormContext): Promise<FormContext> {
  const request = { ...c.request,runId: crypto.randomUUID() };
  const current = await calculateAxis(request);
  if (current.state !== "research-computed") throw Error(current.state);
  return { ...c,request,current,snapshot: await prepareReport(c.record,request,current,c.planning,() => true) };
}

describe("document gates", () => {
  it.each(Array.from({length:32},(_,i) => i))("mask %i", mask => {
    const c = sample(false);
    const keys = ["title","date","model","serial","inventory"];
    const values = ["Название","2024-02-29","Модель","000","И-0"];
    let live = c;
    for (const [i,key] of keys.entries()) if (mask & 1 << i) live = applied(edit(live,key,values[i]));
    const view = buildFormView(live);
    expect(view.missing.map(m => m.group)).toEqual(keys.slice(0,4).filter((_,i) => !(mask & [1,2,4,24][i])));
    expect(view.statuses.document.label).toContain((4-view.missing.length)+" из 4");
    expect(view.fields.filter(f => f.requiredGroup === "serial").map(f => f.key)).toEqual(["serial","inventory"]);
    expect(view.fields.find(f => f.key === "controller")?.requiredGroup).toBeUndefined();
    expect(calculationBlock(live)).toBeTruthy();
    expect(view.statuses.uncertainty.label).toBe("Не оценена");
  });
  it.each([" ","2023-02-29","2026-02-30","0000-01-01","2026-13-01"])("invalid date %s", date => {
    const c = ready(sample());
    c.record.reportMeta.date = date;
    c.record.reportMeta.title = "\t ";
    c.record.machine = { serial:"\u00a0", inventory:" ", model:" " };
    expect(buildFormView(c).missing.map(x => x.fieldId)).toEqual(["title","date","model","serial"]);
  });
  it("calculates at 0/4, requires a live snapshot at 4/4, preserves numbers on description edits", async () => {
    const c = await run(sample());
    expect(hasCurrent(c)).toBe(true);
    expect(c.current?.productionEligible).toBe(false);
    expect(await canIssue(c,() => true)).toBe(false);
    const full = await run(ready(sample()));
    expect(await canIssue(full,() => true)).toBe(true);
    expect(await canIssue(full,() => false)).toBe(false);
    const next = applied(edit(full,"title","Новая строка"));
    expect(next.current).toBe(full.current);
    expect(next.snapshot).toBeNull();
    expect(next.record.basisRevision).toBe(full.record.basisRevision);
    expect(await canIssue({ ...next,snapshot: full.snapshot },() => true)).toBe(false);
    const u = applied(edit(full,"eve","Запись среды"));
    expect(u.current).toBe(full.current);
    expect(u.record.basisRevision).toBe(full.record.basisRevision);
    expect(u.snapshot).toBeNull();
    const stale = applied(applyReading(full,{ ...stamp(full),entryMode:"deviation",positionId:"p01",targetMm:"0",
      direction:"up",repeat:1,raw:"",sourceUnit:"um" }));
    expect(stale.request.inputRevision).toBe(full.request.inputRevision+1);
    expect(stale.current).toBeNull();
    expect(calculationBlock(stale)).toBeTruthy();
    expect(await canIssue({ ...stale,current:full.current,snapshot:full.snapshot },() => true)).toBe(false);
  });
});

it("is read-only and keeps roles distinct, including after a round trip", async () => {
  const c = sample(false);
  c.record.reportMeta = { operator:"Старое имя",reviewer:"Проверка" };
  const before = structuredClone(c);
  const first = buildFormView(c);
  expect(buildFormView(c)).toEqual(first);
  expect(c).toEqual(before);
  expect(first.fields.some(f => f.key === "operator")).toBe(false);
  expect(first.fields.find(f => f.key === "date")?.raw).toBe("");
  expect([...new Set(first.fields.map(f => f.groupId))]).toEqual(["general","instruments","corrections","regime","environment"]);
  const next = await save(applied(edit(c,"controller","Контроль")));
  expect(next.record.reportMeta).toEqual(before.record.reportMeta);
  expect(next.record.protocol?.fields.controller).toBe("Контроль");
  for (const key of ["axis","ends","operator","unknown"]) expect(edit(c,key,"A").state).toBe("rejected");
  expect(buildFormView(next).fields.find(f => f.key === "axis")).toMatchObject({ target:"T05",readOnly:true });
});

it.each(["devices","sensors","exceptions","temperatures","custom-general","custom-instruments","custom-corrections","custom-regime"])(
  "edits and deletes the middle row of %s without re-indexing neighbours", async id => {
    let c = sample(false);
    if (id === "sensors") c = applied(edit(c,"ndr","yes"));
    for (let i=0; i<3; i++) {
      c = applied(command(c,{ type:"addRow",repeaterId:id }));
      const row = table(c,id).rows[i];
      const field = row.fields.find(f => f.kind === "text" || f.kind === "decimal")!;
      c = applied(edit(c,field.id,field.kind === "decimal" ? String(i) : "Ряд "+i));
    }
    const rows = table(c,id).rows;
    const mid = rows[1].fields.find(f => f.kind === "text" || f.kind === "decimal")!;
    c = applied(edit(c,mid.id,mid.kind === "decimal" ? "0,000" : "Середина"));
    const before = await save(c);
    const remove = command(before,{ type:"removeRow",repeaterId:id,rowId:rows[1].id });
    if (remove.state !== "confirm") throw Error("Confirmation required");
    expect(table(before,id).rows).toHaveLength(3);
    const next = applied(remove.confirm(before));
    expect(table(await save(next),id).rows).toEqual([rows[0],{ ...rows[2],label:rows[1].label }]);
    expect(remove.confirm(next)).toMatchObject({ state:"rejected",code:"stale" });
    expect(edit(next,mid.id,"другое").state).toBe("rejected");
  });
it("rejects empty labels, reserved names and a fifth custom section", async () => {
  const c = applied(command(sample(false),{ type:"addRow",repeaterId:"custom-general" }));
  const label = table(c,"custom-general").rows[0].fields[0];
  expect(label.error).toBeTruthy();
  for (const name of [" ","title","Модель станка","  SERIAL "]) {
    await expect(save(applied(edit(c,label.id,name)))).rejects.toThrow("название");
  }
  expect(command(c,{type:"addRow",repeaterId:"custom-environment"}).state).toBe("rejected");
});
it("preserves hidden data without counting it or exposing it in the active projection", async () => {
  let c = sample(false);
  for (const [k,v] of [["humidity","yes"],["humidityStart","100,001"],["pressure","yes"],["pressureStart","0"],
      ["ndr","yes"],["algorithm","Архив"],["dwell","0"],["speed","0"]]) c = applied(edit(c,k,v));
  const errors = (live: FormContext) => buildFormView(live).fields.filter(f => f.error).map(f => f.key);
  expect(errors(c)).toEqual(expect.arrayContaining(["humidityStart","pressureStart","speed"]));
  expect(errors(c)).not.toContain("dwell");
  c = applied(command(c,{ type:"addRow",repeaterId:"sensors" }));
  for (const key of ["humidity","pressure","ndr"]) c = applied(edit(c,key,"no"));
  const reopened = await save(c);
  expect(errors(reopened)).toEqual(["speed"]);
  expect(JSON.stringify(activeReportFields(reopened))).not.toContain("Архив");
  expect(table(reopened,"sensors")).toBeUndefined();
  expect(edit(reopened,"algorithm","утрата").state).toBe("rejected");
  expect(reopened.record.conditions.fields.humidityStart).toBe("100,001");
  const visible = applied(edit(reopened,"ndr","yes"));
  expect(table(visible,"sensors").rows).toHaveLength(1);
  expect(visible.record.protocol?.fields.algorithm).toBe("Архив");
});
it("refuses stale and foreign edits, and binds approval to the same command and version", async () => {
  const c = await run(sample());
  const cmd = { ...stamp(c), edit:{ type:"edit" as const, fieldId:"model",raw:"A" } };
  const decision = applyFormCommand(c,cmd);
  if (decision.state !== "confirm") throw Error("Confirmation required");
  cmd.edit.raw = "B";
  expect(c.record.machine.model).toBeUndefined();
  const next = applied(decision.confirm(c));
  expect(next.record.machine.model).toBe("A");
  expect(next.current).toBe(c.current);
  expect(edit(next,"model","B").state).toBe("new-trial");
  expect(decision.confirm(next)).toMatchObject({ code:"stale" });
  expect(applyFormCommand(sample(),cmd)).toMatchObject({ code:"trial" });
  expect(applyFormCommand({ ...c,planning:{ ...c.planning,serial:2 } },cmd)).toMatchObject({ code:"stale" });
  expect(selectBasis(c,{ ...stamp(c),entryMode:"achieved" }).state).toBe("new-trial");
  const method = selectBasis(c,{ ...stamp(c),edition:"2016" });
  if (method.state !== "confirm") throw Error("Confirmation required");
  const switched = applied(method.confirm(c));
  expect(switched.current).toBeNull();
  expect(calculationBlock(switched)).toBeTruthy();
  expect(buildFormView({ ...c,referenceEdition:"2016" }).editionLabel).toContain("2006");
  expect(edit({ ...c,planning:{ ...c.planning,serial:Number.MAX_SAFE_INTEGER } },"warmup","A")).toMatchObject({ code:"limit" });
});
it.each(["sign","line","instrumentId","components","corrections","ndr","reference"])("protects %s", key => {
  const c = sample();
  const decision = edit(c,key,"yes");
  if (decision.state !== "confirm") throw Error("Confirmation required");
  const next = applied(decision.confirm(c));
  expect(edit(next,key,"no").state).toBe("new-trial");
});
it("stores unconverted achieved coordinates exclusively at the matching target and repeat", async () => {
  let c = newForm();
  expect(buildFormView(c).entryMode).toBeNull();
  expect(protocolOf(c.record).edition).toBeNull();
  c.request.inputs.positions[0].targetMm = "3,010";
  c = applied(selectBasis(c,{ ...stamp(c),entryMode:"achieved" }));
  const reading = { ...stamp(c), positionId:"p01",targetMm:"3,010",repeat:3,direction:"down",entryMode:"achieved",
    raw:"−0,000",sourceUnit:"mm" } as const;
  for (const change of [{sourceUnit:"um" as const},{targetMm:"3.011"},{entryMode:"deviation" as const},{repeat:6}])
    expect(applyReading(c,{ ...reading,...change }).state).toBe("rejected");
  const next = applied(applyReading(c,reading));
  const reopened = await save(await save(next));
  expect(reopened.record.protocol?.coordinates[0]).toMatchObject({ raw:"−0,000",repeat:3,direction:"down",sourceUnit:"mm" });
  expect(reopened.request.inputs.positions[0].observations.down[2].raw).toBe("");
  expect(calculationBlock(reopened)).toBeTruthy();
  expect(selectBasis(reopened,{ ...stamp(reopened),entryMode:"deviation" }).state).toBe("new-trial");
  reopened.request.inputs.positions[0].targetMm = "3.011";
  await expect(save(reopened)).rejects.toThrow("цели");
});

it("preserves separate XYZ offsets, corrections, source and warmup without inventing rotary facts", async () => {
  let c = sample(false);
  const values = {
    type:"Наклонная станина",travels:"X 800 мм, Z 400 мм",inventory:"010",
    drive:"ШВП",scale:"Линейная шкала",expansion:"11,50",expansionSource:"Паспорт",
    corrections:"yes",pitch:"yes",reversal:"no",backlash:"unknown",correctionTable:"Т-2",
    toolX:"0",toolY:"0",toolZ:"120",partX:"0",partY:"0",partZ:"30",
    otherAxes:"Y=300 мм, Z=350 мм",warmupDuration:"3",durationUnit:"цикла",warmupSpeed:"500",warmupUnit:"мм/мин",
    speed:"25",speedUnit:"м/мин",controller:"А",
  };
  for (const [key,value] of Object.entries(values)) c = applied(edit(c,key,value));
  const out = activeReportFields(await save(c)).fields;
  for (const [key,raw] of Object.entries(values)) expect(out.find(f => f.key === key)?.raw).toBe(raw);
  expect(out.find(f => f.key === "nominalAngle")).toBeUndefined();
  expect(out.filter(f => f.key === "axis")).toHaveLength(0);
  expect(out.find(f => f.key === "speed")?.unit).toBe("м/мин");
  expect(out.find(f => f.key === "warmupSpeed")?.unit).toBe("мм/мин");
  expect(out.find(f => f.key === "serial")?.raw).toBe("");
  expect(edit(c,"approaches","1")).toMatchObject({code:"invalid"});
});
it("addresses missing sensor and humidity end values and keeps zero distinct", async () => {
  let c = sample(false);
  for (const [k,v] of [["ndr","yes"],["humidity","yes"],["humidityStart","105"]]) c = applied(edit(c,k,v));
  for (const side of ["machine","device"]) {
    c = applied(command(c,{type:"addRow",repeaterId:"sensors"}));
    const row = table(c,"sensors").rows.at(-1)!;
    c = applied(edit(c,row.fields.find(f => f.key === "side")!.id,side));
    c = applied(edit(c,row.fields.find(f => f.key === "start")!.id,"0"));
  }
  const reopened = await save(c);
  const errors = buildFormView(reopened).fields.filter(f => f.error).map(f => f.id);
  expect(errors).toEqual(expect.arrayContaining(["humidityStart","humidityEnd"]));
  for (const row of table(reopened,"sensors").rows) {
    expect(row.fields.find(f => f.key === "start")).toMatchObject({raw:"0",unit:"°C",error:undefined});
    expect(row.fields.find(f => f.key === "end")?.error).toBeTruthy();
  }
  const reasons = buildFormView(reopened).statuses.method.reasons;
  expect(reasons.some(r => r.includes("Датчики НДР · 2 · В конце"))).toBe(true);
});
it("ties dwell exceptions to distinct targets, rejects duplicates and prevents silent moves", async () => {
  let c = sample(false);
  for (const i of [0,1]) {
    const pos = c.request.inputs.positions[i];
    pos.targetMm = String(1+i);
    c = applied(command(c,{type:"addRow",repeaterId:"exceptions"}));
    const row = table(c,"exceptions").rows[i];
    if (i) expect(edit(c,row.fields[0].id,"p01").state).toBe("rejected");
    c = applied(edit(c,row.fields[0].id,pos.positionId));
    c = applied(edit(c,row.fields[1].id,String(i)));
    expect(edit(c,row.fields[0].id,"p03").state).toBe("rejected");
  }
  const restored = await save(c);
  expect(table(restored,"exceptions").rows.map(r => r.fields.map(f => f.raw))).toEqual([["p01","0"],["p02","1"]]);
  const inputs = structuredClone(restored.request.inputs);
  inputs.positions[0].targetMm = "100";
  expect(inputConflict(restored.record,restored.request.inputs,null,inputs,null)).toBe("dwell");
});
it("prevents a change of frame, axis or target even for achieved readings outside AxisInputs", () => {
  let c = newForm();
  c.request.inputs.positions[0].targetMm = "1";
  c = applied(selectBasis(c,{...stamp(c),entryMode:"achieved"}));
  c = applied(applyReading(c,{...stamp(c),entryMode:"achieved",targetMm:"1",positionId:"p01",direction:"down",
    repeat:2,sourceUnit:"mm",raw:"0"}));
  const old = c.request.inputs;
  const proposed = structuredClone(old);
  expect(inputConflict(c.record,old,null,proposed,{system:"А",positiveDirection:"+"})).toBe("frame");
  proposed.axis.name = "Z";
  expect(inputConflict(c.record,old,null,proposed,null)).toBe("axis");
  proposed.positions[0].targetMm = "2";
  expect(inputConflict(c.record,old,null,proposed,null)).toBe("target");
  expect(old.positions[0].targetMm).toBe("1");
});
it("warns after a changed reading and keeps the reason separate from document completeness", async () => {
  const c = await run(ready(sample()));
  const next = applied(applyReading(c,{ ...stamp(c),entryMode:"deviation",direction:"down",repeat:1,
    positionId:"p01",targetMm:"0",raw:"−3,00",sourceUnit:"um" }));
  const view = buildFormView(next);
  expect(view.missing).toHaveLength(0);
  expect(view.statuses.calculation.reasons.join(" ")).toContain("Пересчитайте");
  expect(view.statuses.document.reasons.join(" ")).toContain("актуальный расчёт");
});
