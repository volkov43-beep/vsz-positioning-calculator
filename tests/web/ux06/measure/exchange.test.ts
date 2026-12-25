import { expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { achievedMm, template, type Mode } from "../../../../src/excel/horizontal";
import { sourceBytes } from "../../../../src/storage/measurementSource";
import { readRecovery, writeRecovery } from "../../../../src/storage/exchange";
import { backupBytes, openBackup } from "../../../../src/storage/modeTrial";
import { restoreTrial } from "../../../../src/storage/trial";
import { calculateAxis } from "../../../../src/core/axis";
import { patch, text } from "../../../excel/horizontal/helpers";
import { contextFor, inspect, selectionFor, stage } from "../../../../src/web/ux03gMeasurements/transfer";
import { inputConflict, revision, selectBasis } from "../../../../src/web/ux03gData";
import { fixture, synthetic } from "./fixture";

const input=process.env.UX06_INPUT, out=process.env.UX06_EVIDENCE;
const file=(...parts:string[])=>readFileSync(join(input!,"20_REFERENCES",...parts));
type Sample={targets:{display:string}[];observations:Record<"down"|"up",number[]>[]};
const example:Sample|undefined=input?JSON.parse(file("04_EXAMPLE","UI_DATA.json").toString()):undefined;
const targets=example?.targets.map(r=>r.display)??synthetic;
const digest=(b:Uint8Array)=>createHash("sha256").update(b).digest("hex");
function prepare(mode:Mode) {
  return targets.flatMap((target,i)=>(["down","up"] as const).flatMap((direction,d)=>
    Array.from({length:5},(_,j)=>{
      const value=example?.observations[i][direction][j]??(10*i+j)*(d?-1:1)/10;
      const raw=mode==="achieved"?achievedMm(target,String(value)):value.toFixed(1);
      const address=String.fromCharCode(67+i*2+d)+(4+j);
      return {index:i,direction,repeat:j+1,raw,target,value,address};
    })));
}

for (const mode of ["deviation","achieved"] as const) {
  it(mode+" · 110 адресов, строки, единицы, знак, полная копия и повтор",async()=>{
    const trial=await fixture(mode,targets);
    const choice=selectionFor(mode), ctx=contextFor(trial,"gen","v1",1);
    const blank=await template(trial,mode);
    const book=new ExcelJS.Workbook();
    await book.xlsx.load(new Uint8Array(blank).buffer);
    const sheet=book.worksheets[0];
    expect(book.worksheets.map(s=>s.name)).toEqual(["Ввод","Паспорт"]);
    const sample=prepare(mode);
    for(const {direction,address} of sample){
      const c=sheet.getCell(address);
      expect(c.value).toBeNull();
      expect(c.protection.locked).toBe(false);
      expect(c.fill).toMatchObject({fgColor:{argb:"FFD2E9FF"}});
      expect(sheet.getRow(3).getCell(c.col).value).toBe(direction==="down"?"↓":"↑");
    }
    const bytes=patch(blank,xml=>sample.reduce((s,c)=>text(s,c.address,c.raw),xml));
    const review=await inspect(bytes,ctx,choice);
    if(review.state!=="preview") throw Error(JSON.stringify(review.errors.slice(0,2)));
    expect(review.changes.length).toBe(110);
    const decision={token:review.token,strategy:"preserve" as const,confirmations:[...review.required]};
    const result=await stage(bytes,ctx,choice,decision);
    const payload=await readRecovery(await writeRecovery({trial:result,runs:[],reports:[]}));
    const after=payload.trial;
    expect(sourceBytes(after.protocol!.imports![0])).toEqual(bytes);
    const lines=["address,positionId,target_mm,direction,repeat,mode,source_unit,raw,observed_raw,expected_um,actual_um,result"];
    for(const {index,direction,repeat,raw,target,value,address} of sample){
      const row=after.inputs.positions[index],positionId=row.positionId;
      const reading=review.candidate.readings.find(r=>r.address===address)!;
      expect(reading).toMatchObject({direction,repeat,positionId,mode,unit:choice.unit,lexeme:raw});
      const observed=row.observations[direction][repeat-1];
      const source=mode==="achieved"?after.protocol!.coordinates.find(c=>c.positionId===positionId &&
        c.direction===direction && c.repeat===repeat)!:observed;
      expect(source.raw).toBe(raw);
      expect(source.sourceUnit).toBe(choice.unit);
      expect(observed.sourceUnit).toBe("um");
      expect(observed.raw).not.toBeNull();
      expect(Number(observed.raw)).toBe(value===0?0:value);
      lines.push([address,positionId,target,direction,repeat,mode,choice.unit,raw,source.raw,value,observed.raw,"PASS"].map(x=>JSON.stringify(x)).join(","));
    }
    const repeat=await inspect(bytes,contextFor(after,"gen","v2",2),choice);
    expect(repeat).toMatchObject({state:"preview",changes:[]});
    const current=restoreTrial(after);
    expect(selectBasis(current,{trialId:trial.trialId,revision:revision(current),
      entryMode:mode==="deviation"?"achieved":"deviation"}).state).toBe("new-trial");
    const other=structuredClone(after.inputs);other.positions[0].targetMm="2";
    expect(inputConflict(after,after.inputs,after.planning.frame,other,after.planning.frame)).toBe("target");
    const r=await calculateAxis({...current.request,runId:"address-check"});
    expect(r.state).toBe("research-computed");
    if(out) writeFileSync(join(out,mode+".csv"),lines.join("\n")+"\n");
    console.log(mode,example?"EX-DIR":"synthetic","110/110",digest(bytes));
  },20000);
  it.runIf(input)(mode+" · однолистовый образец без паспорта",async()=>{
    const original=file("04_EXAMPLE","corrected",mode==="deviation"?"ПРИМЕР.xlsx":"измерения.xlsx");
    const trial=await fixture(mode,targets),ctx=contextFor(trial,"gen","v1",1);
    const source=mode==="achieved"?patch(original,xml=>text(xml,"C4",prepare(mode)[0].raw)):original;
    const choice=selectionFor(mode,{axis:"X",origin:"example"});
    const r=await inspect(source,ctx,choice);
    if(r.state!=="preview")throw Error(JSON.stringify(r.errors.slice(0,2)));
    expect(r.required).toContain("legacy-source");
    const args={token:r.token,confirmations:[...r.required]};
    await expect(stage(source,ctx,choice,{...args,strategy:"replace"})).rejects.toThrow();
    const copy=await stage(source,ctx,choice,{...args,strategy:"separate"});
    expect(copy.trialId).not.toBe(trial.trialId);
    expect(copy.planning.receipt).toBeUndefined();
    expect(digest(sourceBytes(copy.protocol!.imports![0]))).toBe(digest(source));
  },20000);
}
for(const n of [3,6,10,17]) it.runIf(input)("восстановление профиля "+n+" · обе версии запуска и импорт",async()=>{
  const b=file("05_PRC","qa-modes","final","example-"+n+".json");
  const {trial,result}=await openBackup(b);
  expect(trial.runs).toHaveLength(2);
  expect(trial.imports).toHaveLength(1);
  expect(trial.activeRunId).toBe(result?.run.runId);
  expect(trial.uncertainty).toBeTruthy();
  const again=await openBackup(await backupBytes(trial));
  expect(again.trial).toEqual(trial);
},20000);
