import { describe, expect, it } from "vitest";
import { snapshotDigest } from "../../src/core/snapshot";
import { modeUContext } from "../../src/core/ux03gModes/context";
import { calculateMode } from "../../src/core/ux03gModes/run";
import type { Edition, ModeKind } from "../../src/core/ux03gModes/types";
import { exportWorkbook } from "../../src/excel/workbook";
import { propose } from "../../src/planning/ux03gModes";
import { readRecovery, writeRecovery } from "../../src/storage/exchange";
import { serializeTrialFile, v1Limitations, validatePayload } from "../../src/storage/file";
import { encodeJsonBytes, fileContentDigest } from "../../src/storage/json";
import { acceptPlan, backupBytes, openBackup, replaceRows } from "../../src/storage/modeTrial";
import { prepareWrite, decideWrite } from "../../src/storage/repository";
import { captureRun } from "../../src/storage/runs";
import { archiveU, checkedResult, legacyBasis, preservesU, profileFor, replaceU, type Proof,
  type UEntry } from "../../src/storage/uncertainty";
import { blankBudget, editBudget, isCurrentUncertainty, type Evaluation } from "../../src/uncertainty";
import { makePassport } from "../../src/web/ux03gModes/passport";
import { fromPrB } from "../../src/web/ux03gUncertainty/adapter";
import { sample } from "../../src/web/ux03gUncertainty/fixtures";
import { legacyFixture } from "../core/ux03gModes/legacyFixture";
import { specimen } from "../planning/ux03gModes/specimen";

const live=()=>true;
const count=(r:Evaluation)=>Object.values(r.metrics).filter(m=>m.status==="ESTIMATED").length;
function proof(o:Awaited<ReturnType<typeof legacyFixture>>):Proof {
  return {basisRevision:o.record.basisRevision,cycleRecord:o.record.conditions.fields.cycle!,
    runId:o.request.runId,confirmedEdition:"2006",standardCycle:true,confirmedFullAxis:true,source:"Стенд Т-07"};
}
async function legacy(mode:"achieved"|"deviation"="deviation") {
  const owner=await legacyFixture(mode);
  const d=proof(owner);
  const basis=await legacyBasis(owner,d,d.source,live);
  const budget=sample(basis.context,"environment");
  const result=await checkedResult(budget,basis.context,live);
  const entry={...basis,budget,result};
  const payload={trial:basis.legacy!.trial,runs:[await captureRun(owner.current)],reports:[],
    uncertainty:replaceU(undefined,entry)};
  return {entry,payload,owner};
}
describe("PR-C • действующий план и подтверждение процедуры",()=>{
  for (const mode of ["deviation","achieved"] as const) {
    it(mode+" • рабочий участок и крайние цели остаются разными величинами",async()=>{
      const {owner,entry}=await legacy(mode);
      const raw=await legacyBasis(owner,null,"",live);
      expect(raw.context.extent).toBe("unknown");
      const other=await fromPrB(owner,proof(owner),live);
      if (!other.ok) throw Error(other.reason);
      expect(other.context).toMatchObject({rangeStart:"20",rangeEnd:"960"});
      expect(entry.context).toMatchObject({rangeStart:"10",rangeEnd:"980",extent:"full",fullTravel:"1000"});
      expect(entry.context.series).toEqual(other.context.series);
      expect(entry.budget.method.choice).toBe("supplement");
      expect(count(entry.result)).toBe(4);
      expect(entry.result.metrics.B).toMatchObject({status:"ESTIMATED",value:0.918,unit:"um",k:2});
    });
    it(mode+" • полная копия, история частичной оценки, повторная приёмка после Worker",async()=>{
      const {payload,entry}=await legacy(mode);
      const budget=sample(entry.context,"complete",entry.budget);
      const result=await checkedResult(budget,entry.context,live);
      expect(count(result)).toBe(11);
      expect(result.metrics.Bbar.status).not.toBe("ESTIMATED");
      const next={...payload,uncertainty:replaceU(payload.uncertainty,{...entry,budget,result})};
      const bytes=await writeRecovery(next);
      const loaded=await readRecovery(bytes);
      const verified=await validatePayload(structuredClone(loaded));
      expect(verified).toEqual(next);
      const u=verified.uncertainty!.current!;
      expect(isCurrentUncertainty(u.result,u.context,u.budget,profileFor(u.context))).toBe(true);
      expect(verified.uncertainty!.history).toEqual([entry]);
      expect(verified.trial.inputRevision).toBe(payload.trial.inputRevision);
      expect(await writeRecovery(verified)).toEqual(bytes);
    });
  }
  it.each(["basisRevision","cycleRecord","source","runId","confirmedEdition","standardCycle","confirmedFullAxis"])(
    "изменённое подтверждение • %s",async key=>{
      const o=await legacyFixture(), d=proof(o);
      await expect(legacyBasis(o,{...d,[key]:false},d.source,live)).rejects.toThrow();
    });
  it("прерванное вычисление не может опубликовать результат",async()=>{
    const {entry}=await legacy();
    let open=true;
    const task=checkedResult(entry.budget,entry.context,()=>open);
    open=false;
    await expect(task).rejects.toThrow();
  });
  it("нет оценки из пустого подтверждения или внешнего бюджета",async()=>{
    const {owner,payload}=await legacy();
    const basis=await legacyBasis(owner,null,"",live);
    const draft={...basis,budget:blankBudget(basis.context,"S-0"),result:null};
    expect((await validatePayload({...payload,uncertainty:replaceU(undefined,draft)})).uncertainty!.current).toEqual(draft);
    draft.budget.method.confirmed=true;
    await expect(validatePayload({...payload,uncertainty:replaceU(undefined,draft)})).rejects.toThrow();
  });
});
describe("PR-C • перенос и условная запись",()=>{
  it("v1 без U открывается, потери текущего бюджета и архива запрещены",async()=>{
    const {payload}=await legacy();
    const {uncertainty,...old}=payload;
    const bytes=await writeRecovery(old);
    expect(await readRecovery(bytes)).toEqual(old);
    for (const u of [uncertainty,archiveU(uncertainty)]) {
      const p={...old,uncertainty:u};
      expect(v1Limitations(p).join()).toContain("бюджет U");
      await expect(serializeTrialFile(p)).rejects.toThrow();
      for (const scope of ["sources","history"] as const) await expect(exportWorkbook(p,scope)).rejects.toThrow();
    }
  });
  it("две вкладки, прежнее поколение и отказ потери истории",async()=>{
    const {entry,payload}=await legacy();
    const trialId=payload.trial.trialId;
    const budget=editBudget(entry.budget,1,b=>{b.readings.eve.basis="Новое измерение";});
    const next={...payload,uncertainty:replaceU(payload.uncertainty,{...entry,budget,result:null})};
    const op={expectedStorageVersion:"a",generation:"g",operationId:"op",trialId,kind:"save" as const};
    const a=await prepareWrite({...op,candidate:next});
    const view={target:{head:{storageVersion:"a",trialId,deleted:false},payload},generation:"g",priorReceipt:null};
    expect(decideWrite(a,view).state).toBe("apply");
    expect(decideWrite(a,{...view,generation:"h"})).toMatchObject({code:"SAVE_CONFLICT"});
    expect(decideWrite(a,{...view,target:{...view.target,head:{...view.target.head,storageVersion:"b"}}}))
      .toMatchObject({code:"SAVE_CONFLICT"});
    const {uncertainty,...stripped}=payload;
    const lost=await prepareWrite({...op,candidate:stripped});
    expect(decideWrite(lost,view)).toMatchObject({code:"INVALID_TRANSITION"});
    expect(preservesU(next.uncertainty,payload.uncertainty)).toBe(false);
  });
  const mutations:Record<string,(u:UEntry)=>void>={
    run:u=>{Object.assign(u.context,{runId:"другой"});}, key:u=>{Object.assign(u.context,{inputDigest:"0".repeat(64)});},
    basis:u=>{Object.assign(u.context,{basisRevision:"2"});}, unit:u=>{Object.assign(u.context,{deviationUnit:"arcsec"});},
    profile:u=>{Object.assign(u.context,{profileId:"other"});}, revision:u=>{Object.assign(u.context,{recordRevision:"2"});},
    source:u=>{u.budget.sourceId="S-new";}, proof:u=>{u.legacy!.source="Новый";},
    calibration:u=>{u.budget.calibration.k="3";}, eve:u=>{u.budget.readings.eve.raw="0";},
    result:u=>{Object.assign(u.result!.metrics.B,{value:123});},
    method:u=>{u.budget.method.confirmed=false;},
    policy:u=>{Object.assign(u.context,{numericalPolicyVersion:"1"});},
  };
  for (const [field,change] of Object.entries(mutations)) it("подмена с новым SHA-256 • "+field,async()=>{
    const {payload}=await legacy();
    const bytes=await writeRecovery(payload);
    const {integrity,...content}=JSON.parse(new TextDecoder().decode(bytes));
    change(content.payload.uncertainty.current);
    const digest=await fileContentDigest(content);
    expect(digest).not.toBe(integrity.digest);
    await expect(readRecovery(encodeJsonBytes({...content,integrity:{...integrity,digest}}))).rejects.toThrow();
  });
});
async function extended(kind:ModeKind,edition:Edition) {
  const passport={...makePassport(),title:"Синтетика Т-07",model:"Стенд"};
  const t=await acceptPlan(propose({...specimen(kind,edition),passportDigest:await snapshotDigest(passport)}),passport);
  t.rows.forEach((r,i)=>{
    r.down=r.down.map((_,j)=>String(i+j+1));
    r.up=r.up.map((_,j)=>String(i+j-1));
  });
  const {run}=await calculateMode(t);
  const trial={...t,runs:[run],activeRunId:run.runId};
  const context=await modeUContext(trial,run,live);
  const budget=sample(context,"complete");
  const result=await checkedResult(budget,context,live);
  return {...trial,uncertainty:replaceU(undefined,{context,budget,result,legacy:null})};
}
describe("PR-C • каталог приложения, единицы, архивирование",()=>{
  const kinds:ModeKind[]=["linear-short","linear-long","linear-section","rotary-short","rotary-multi","rotary-section"];
  for (const edition of ["2006","2016"] as const) for (const kind of kinds) it(edition+" • "+kind,async()=>{
    const t=await extended(kind,edition);
    const {trial}=await openBackup(await backupBytes(t));
    expect(trial).toEqual(t);
    const {context:c,result}=trial.uncertainty!.current!;
    expect(profileFor(c).profileId).toBe("vsz-"+edition+"-"+kind+"-v1");
    expect(()=>profileFor({...c,profileVersion:"other"})).toThrow();
    const angular=kind.startsWith("rotary");
    expect(c.deviationUnit).toBe(angular?"arcsec":"um");
    if (angular || kind==="linear-section") expect(count(result!)).toBe(0);
    if (kind==="linear-short") expect(count(result!)).toBe(11);
    if (kind==="linear-long") {
      expect(Object.keys(c.metrics)).toHaveLength(6);
      if (edition==="2016") expect(count(result!)).toBe(4);
      else {
        expect(count(result!)).toBe(0);
        expect(result!.metrics.B.status).toBe("NEEDS_METROLOGIST");
        expect(result!.problems.some(p=>p.message.includes("2006"))).toBe(true);
      }
      expect(result!.metrics.M.status).not.toBe("ESTIMATED");
    }
    const rows=structuredClone(trial.rows);
    rows[0].up[0]="0";
    const edited=replaceRows(trial,rows);
    expect(edited.activeRunId).toBeNull();
    expect(edited.uncertainty!.current).toBeNull();
    expect((await openBackup(await backupBytes(edited))).trial.uncertainty!.history).toEqual([t.uncertainty.current]);
  });
  it("v2 не принимает пустой журнал даже при совпадении хеша",async()=>{
    const t=await extended("linear-short","2016");
    const content={format:"vsz-mode-trial",formatVersion:2,payload:{...t,uncertainty:null}};
    await expect(openBackup(encodeJsonBytes({...content,sha256:await fileContentDigest(content)}))).rejects.toThrow();
  });
});
