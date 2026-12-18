import { readFile } from "node:fs/promises";
import { beforeAll, expect, it } from "vitest";
import { preview, recheck, template, type Selection } from "../../../src/excel/horizontal";
import { saved } from "./fixture";
import { achieved, direct, first, legacy, number, patch, replace, review, second, setup, text } from "./helpers";

let base: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { base = await setup(); });

const edits: [string, string, string, (xml: string) => string, string?][] = [
  ["G2-swapped", "C3", "G2-DIRECTION", s => text(text(s,"C3","↑"),"D3","↓")],
  ["lower arrows", "D16", "G2-DIRECTION", s => text(s,"D16","↓")],
  ["repeated approach", "B6", "G2-ORDER", s => number(s,"B6","2")],
  ["missing approach", "B8", "G2-ORDER", s => replace(s,"B8","")],
  ["changed order", "E1", "G2-ORDER", s => number(s,"E1","1")],
  ["G2-duplicate", "E2", "G2-ORDER", s => text(s,"E2","0")],
  ["no goal", "C2", "G2-PLAN", s => replace(s,"C2","")],
  ["G2-plan below numerical tolerance", "E2", "G2-PLAN", s => text(s,"E2","190,000000000000000001")],
  ["changed merge", "C1:D1", "G2-STRUCTURE", s => s.replace('ref="C1:D1"', 'ref="C1:E1"')],
  ["G2-formula with cache", "C4", "G2-TYPE", s => replace(s,"C4","<f>1+2</f><v>3</v>")],
  ["G2-overwrite", "C17", "G2-MIXED", s => number(s,"C17","0")],
  ["stale mirror", "C15", "G2-DERIVED", s => replace(s,"C15","<f>E2</f>")],
  ["wrong multiplication", "C17", "G2-DERIVED", s => s.replace("*1000","*100")],
  ["missing computed cell", "D17", "G2-DERIVED", s => replace(s,"D17","")],
  ["G2-mixed", "D9", "G2-MIXED", s => number(s,"D9","1")],
  ["wrong heading", "A4", "G2-UNIT", s => text(s,"A4","Отклонение, мкм")],
  ["wrong target unit", "A2", "G2-STRUCTURE", s => text(s,"A2","Цель, мкм")],
  ["protocol instead of input", "B3", "G2-FORMAT", s => text(s,"B3","protocol"), second],
  ["bad passport version", "B2", "G2-FORMAT", s => text(s,"B2","9"), second],
  ["v1 disguised as horizontal", "B1", "G2-FORMAT", s => text(s,"B1","vsz-workbook"), second],
  ["wrong unit", "B5", "G2-UNIT", s => text(s,"B5","cm"), second],
  ["changed mode", "B4", "G2-MIXED", s => text(s,"B4","deviation"), second],
  ...(["B6","B7","B8","B9","B10","B11","B12","B13","B14","B15","B16","B17","B18","B19",
       "B20","B21","B22","B23","B24","B25","B26","B27","A29","B29"] as string[]).map(at =>
    ["passport " + at, at, "G2-PLAN", (s: string) => text(s,at,"other"), second] as [string,string,string,(s:string)=>string,string]),
];
it.each(edits)("%s rejects at %s with %s", async (_, at, code, edit, path = first) => {
  const file = patch(base.bytes, edit, path);
  const before = new Uint8Array(file), trial = structuredClone(base.context);
  const result = await preview(file, base.context, achieved);
  expect(result.candidate).toBeNull();
  expect(result.errors).toContainEqual(expect.objectContaining({code, at:(path === first?"Ввод!":"Паспорт!") + at}));
  expect(base.context).toEqual(trial);
  expect(Buffer.compare(file,before)).toBe(0);
});
it.each(["=1+2", " ", "", "2 mm", "Infinity", "1e1000", "1e-1000", "NaN", "1,2,3"])(
  "refuses invalid decimal %j", async raw => {
    const result = await preview(patch(base.bytes, s => text(s,"C4",raw)),base.context,achieved);
    expect(result.errors[0]).toMatchObject({at:"Ввод!C4",code:"G2-TYPE"});
  });
it.each([["b","1"],["e","#N/A"],["d","2026-01-01"],["str","123"]])(
  "refuses Excel type %s", async (t,v) => {
    const p = await preview(patch(base.bytes,s => replace(s,"C4","<v>"+v+"</v>",t)),base.context,achieved);
    expect(p.errors[0]).toMatchObject({at:"Ввод!C4", code:"G2-TYPE"});
  });
it.each([
  [{ ...achieved, unit:"um" }, "G2-UNIT"], [{ ...achieved, unit:"cm" }, "G2-UNIT"],
  [{ ...achieved, mode:"mixed" }, "G2-MIXED"], [direct, "G2-MIXED"],
  [{ ...achieved, format:"auto" }, "G2-FORMAT"], [{ ...legacy, axis:"Y" }, "G2-CONFIRM"],
  [{ ...legacy, order:"↑ ↓" }, "G2-CONFIRM"], [{ ...legacy, origin:null }, "G2-CONFIRM"],
  [{ ...legacy, confirmTypeAndUnit:false }, "G2-CONFIRM"],
] as const)("requires an explicit compatible selection %#", async (selection, code) => {
  const p = await preview(base.bytes,base.context,selection as Selection);
  expect(p.errors[0].code).toBe(code);
});
it("refuses a different saved plan, reports multiple differences, never rebinds", async () => {
  const other = await saved("achieved",["1","150","450","700","900"],"Y","other");
  const p = await preview(base.bytes,{...base.context,trial:other},achieved);
  expect(p.candidate).toBeNull();
  expect(p.planDifferences.map(e => e.at)).toEqual(expect.arrayContaining(["Ввод!C2","Ввод!E2",
    "Паспорт!B7","Паспорт!B11","Паспорт!B14"]));
});
it("requires a current receipt and basis, rejects angular and unsupported modes", async () => {
  const t = structuredClone(base.context.trial);
  await expect(template({...t, planning:{ ...t.planning,receipt:undefined }},"achieved")).rejects.toThrow();
  await expect(template({...t, basisRevision:"other"},"achieved")).rejects.toThrow();
  const bad = structuredClone(t);
  bad.planning.receipt!.proposalVersion = "0".repeat(64);
  await expect(template(bad,"achieved")).rejects.toThrow();
  const trial = structuredClone(t);
  Object.assign(trial.inputs.axis,{kind:"rotary"});
  const p = await preview(base.bytes,{...base.context,trial},achieved);
  expect(p.errors[0].code).toBe("G2-UNSUPPORTED");
  trial.inputs.axis.kind = "linear";
  trial.protocol!.edition = "2016";
  await expect(template(trial,"achieved")).rejects.toMatchObject({code:"G2-UNSUPPORTED"});
});
it("G2-concurrent checks live draft, file, storage, record, input and all confirmations", async () => {
  const { bytes, context } = base;
  const p = await review(bytes,context);
  expect(Object.isFrozen(p.candidate.readings[0])).toBe(true);
  expect(Object.isFrozen(context.trial)).toBe(false);
  const decision = { token:p.token, confirmations:p.required };
  for (const key of p.required) {
    const result = await recheck(bytes,context,achieved,{ ...decision,confirmations:p.required.filter(k => k !== key) });
    expect(result.state === "rejected" && result.errors[0].code).toBe("G2-CONFIRM");
  }
  const good = await recheck(bytes,context,achieved,decision);
  expect(good.state).toBe("reviewed");
  const changed = structuredClone(context);
  changed.trial.inputRevision++;
  for (const next of [changed, {...context,storageVersion:"2"}, {...context,draftRevision:"2"},
    {...context, trial:{...context.trial,recordRevision:"new"}}]) {
    const result = await recheck(bytes,next,achieved,decision);
    expect(result.state === "rejected" && result.errors[0].code).toBe("G2-STALE");
  }
  const other = patch(bytes,s => number(s,"C4","12"));
  const stale = await recheck(other,context,achieved,decision);
  expect(stale.state === "rejected" && stale.errors[0].code).toBe("G2-STALE");
});
it("snapshots bytes and trial before yielding and never clears coordinates on a gap", async () => {
  const { context, bytes } = await setup();
  context.trial.protocol!.coordinates.push({ positionId:"id-1",targetMm:"0",direction:"down",repeat:1,raw:"-1",sourceUnit:"mm" });
  const work = review(bytes,context);
  bytes.fill(0);
  context.trial.recordRevision = "changed";
  const p = await work;
  expect(p.candidate.guard.recordRevision).toBe("r1");
  expect(p.changes).toEqual([]);
  expect(context.trial.protocol!.coordinates[0].raw).toBe("-1");
});
it("rejects hidden inputs, duplicate cells, damaged containers and additional sheets", async () => {
  for (const file of [patch(base.bytes,s => s.replace('<row r="4"', '<row hidden="1" r="4"')),
    patch(base.bytes,s => s.replace('<c r="D4"', '<c r="C4"')),
    base.bytes.slice(0, 200), new Uint8Array(5),
    patch(base.bytes,s => s.replace('name="Паспорт"','name="Протокол"'),"xl/workbook.xml")]) {
    const p = await preview(file,base.context,achieved);
    expect(p.state).toBe("rejected");
  }
});
it("v1 and damaged v1 never fall through to old or new horizontal import", async () => {
  const bytes = await readFile("docs/excel-01a/templates/VSZ_Шаблон_испытания.xlsx");
  const broken = patch(bytes,s => s.replace("vsz-workbook","vsz-broken"),"xl/worksheets/sheet5.xml");
  const { context } = await setup("deviation");
  for (const file of [bytes,broken]) for (const choice of [direct,legacy]) {
    const r = await preview(file,context,choice);
    expect(r.errors[0].code).toBe("G2-FORMAT");
    expect(r.errors[0].actual).toContain("Excel v1");
  }
});
it("rejects an additional position or extra approach outside the primary rectangle", async () => {
  for (const [row,at] of [[4,"M4"],[9,"J9"]] as const) {
    const file = patch(base.bytes, s => s.replace(new RegExp('(<row r="' + row + '"[^>]*>.*?)(</row>)'),
      '$1<c r="' + at + '"><v>12</v></c>$2'));
    const p = await preview(file,base.context,achieved);
    expect(p.errors).toContainEqual(expect.objectContaining({ at:"Ввод!"+at,code:"G2-MIXED" }));
  }
});
it("protects a coordinate draft during a proposed overwrite and cancellation", async () => {
  const { context, bytes } = await setup();
  context.trial.protocol!.coordinates.push({ positionId:"id-1",targetMm:"0",direction:"down",repeat:1,raw:"-1",sourceUnit:"mm" });
  const savedCopy = structuredClone(context);
  const p = await review(patch(bytes,s => number(s,"C4","2")),context);
  expect(p.changes[0]).toMatchObject({before:{raw:"-1",unit:"mm"},after:{raw:"2",unit:"mm"},replaces:true});
  expect(p.candidate.readings[0].observation.raw).toBe("2000");
  expect(context).toEqual(savedCopy);
});
it("refuses Excel date serials, including calendar-formatted numeric cells", async () => {
  const data = patch(base.bytes,s => number(s,"C4","45123"));
  const file = patch(data,s => s.replace(/(<cellXfs[^>]*><xf numFmtId=")0"/,
    (_, prefix) => prefix + '14"'),"xl/styles.xml");
  const p = await preview(file,base.context,achieved);
  expect(p.errors[0]).toMatchObject({at:"Ввод!C4",code:"G2-TYPE"});
});
