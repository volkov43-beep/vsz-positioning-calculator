import {describe,it,expect} from "vitest";
import {snapshotDigest} from "../../../src/core/snapshot";
import {modeUContext,verifyUContext} from "../../../src/core/ux03gModes/context";
import {calculateMode} from "../../../src/core/ux03gModes/run";
import type { Edition, ModeKind, ModeSpec } from "../../../src/core/ux03gModes/types";
import {propose} from "../../../src/planning/ux03gModes";
import {acceptPlan,replaceRows,backupBytes,openBackup,reviewTrial} from "../../../src/storage/modeTrial";
import {makePassport} from "../../../src/web/ux03gModes/passport";
import {specimen} from "../../planning/ux03gModes/specimen";

const kinds:ModeKind[]=["linear-short","linear-long","linear-section","rotary-short","rotary-multi","rotary-section"];
const live=()=>true;
async function begin(kind:ModeKind="linear-short",edition:Edition="2016",patch:Partial<ModeSpec>={}) {
  const passport={...makePassport(),title:"Синтетическая проверка",model:"Стенд"};
  const plan=propose({...specimen(kind,edition),...patch,passportDigest:await snapshotDigest(passport)});
  const t=await acceptPlan(plan,passport);
  for (const [i,row] of t.rows.entries()) {
    row.down=row.down.map((_,j)=>String(i+j+1));
    row.up=row.up.map((_,j)=>String(i+j-1));
  }
  return t;
}
async function complete(kind:ModeKind="linear-short",edition:Edition="2016",patch:Partial<ModeSpec>={}) {
  const t=await begin(kind,edition,patch);
  const result=await calculateMode(t);
  return {...t,runs:[result.run],activeRunId:result.run.runId};
}
describe("UContext v1 — рабочие снимки и хранение",()=>{
  for (const edition of ["2006","2016"] as const) for (const kind of kinds)
    it(edition+" · "+kind+" · неизменный расчёт, история и резерв",async()=>{
      const t=await complete(kind,edition);
      const ctx=await modeUContext(t,t.runs[0],live);
      const n=kind==="rotary-multi"||kind==="linear-long"?1:5;
      const angular=kind.startsWith("rotary");
      expect(ctx).toMatchObject({schema:"vsz-uncertainty-context-1",trialId:t.trialId,
        fullTravel:t.plan.spec.fullTravel,edition,profileId:t.plan.profileId,inputRevision:1,
        basisRevision:"1",recordRevision:"1",numericalPolicyVersion:"vsz-num-0.2",
        axisKind:angular?"rotary":"linear",targetUnit:angular?"deg":"mm",deviationUnit:angular?"arcsec":"um",
        repeats:{up:n,down:n},cycle:"standard",applicability:"confirmed",metrics:{Bbar:"-2",B:"2"}});
      expect(Object.keys(ctx.metrics)).toHaveLength(n===1?6:12);
      expect(ctx.metrics.R!==undefined).toBe(n===5);
      expect(ctx.metrics.A!==undefined).toBe(n===5);
      expect(Object.isFrozen(ctx) && Object.isFrozen(ctx.series![0]) && Object.isFrozen(ctx.metrics)).toBe(true);
      for (const series of ctx.series!) expect(Object.hasOwn(series,"upSd")).toBe(n===5);
      if (kind.endsWith("section")) {
        expect(ctx.extent).toBe("agreed-section");
        const interval=Number(ctx.rangeEnd)-Number(ctx.rangeStart);
        expect(interval).not.toBe(Number(ctx.fullTravel));
        expect(interval).not.toBe(Number(t.plan.positions.at(-1)!.target)-Number(t.plan.positions[0].target));
      }
      expect(ctx).not.toHaveProperty("L");
      expect(ctx).not.toHaveProperty("uncertainty");
      const opened=await openBackup(await backupBytes(t));
      expect(opened.trial).toEqual(t);
      expect(await verifyUContext(JSON.parse(JSON.stringify(ctx)),opened.trial,opened.result!.run,live)).toEqual(ctx);
    });
  for(const [k,v] of Object.entries({schema:"other",axisKind:"rotary",targetUnit:"deg",deviationUnit:"arcsec",
    trialId:"x",runId:"x",inputRevision:2,recordRevision:"2",basisRevision:"2",inputDigest:"0".repeat(64),
    profileId:"other",profileVersion:"2",numericalPolicyVersion:"other",metrics:{B:"0"},cycle:"stepped",series:[]}))
    it("отклонено изменение "+k,async()=>{
      const t=await complete(),run=t.runs[0];
      const c=await modeUContext(t,run,live);
      await expect(verifyUContext({...c,[k]:v},t,run,live)).rejects.toThrow();
    });
  it("история после исправления, пересчёта и повторного чтения",async()=>{
    const t=await complete(), rows=structuredClone(t.rows);
    rows[0].up[0]="-4,0";
    const next=replaceRows(t,rows);
    await expect(modeUContext(next,t.runs[0],live)).rejects.toThrow();
    expect((await openBackup(await backupBytes(next))).result).toBeNull();
    const {run}=await calculateMode(next);
    const opened=await openBackup(await backupBytes({...next,activeRunId:run.runId,runs:[...t.runs,run]}));
    expect(opened.trial.runs).toHaveLength(2);
    expect(opened.trial.runs[0].rows[0].up[0]).toBe("-1");
    expect(opened.result!.run.rows[0].up[0]).toBe("-4,0");
  });
  it("изменение во время SHA-256 отозвало выдачу",async()=>{
    const t=await complete();
    const pending=modeUContext(t,t.runs[0],live);
    t.rows[0].down[0]="23";
    await expect(pending).rejects.toThrow();
    await expect(modeUContext(t,t.runs[0],live)).rejects.toThrow();
  });
  it("смена фактического станка отзывает снимок",async()=>{
    const t=await complete();
    t.passport.model="Иная машина";
    await expect(modeUContext(t,t.runs[0],live)).rejects.toThrow(/Паспорт/);
  });
  it("закрытый экран запрещает выдачу",async()=>{
    const t=await complete();
    let active=true;
    const pending=modeUContext(t,t.runs[0],()=>active);
    active=false;
    await expect(pending).rejects.toThrow();
  });
  it("неполный ввод — черновик без снимка",async()=>{
    const t=await begin();
    t.rows[0].down[1]="";
    await expect(calculateMode(t)).rejects.toThrow();
    expect((await openBackup(await backupBytes(t))).result).toBeNull();
  });
  it("неподтверждённая процедура остаётся такой в JSON",async()=>{
    const t=await complete("linear-section","2016",{agreement:"",purpose:"acceptance",correction:"unknown"});
    expect((await modeUContext(t,t.runs[0],live)).applicability).toBe("unconfirmed");
  });
  it("нет вымышленного полного хода у неограниченного вращения",async()=>{
    const t=await complete("rotary-multi","2016",{unlimited:true,fullTravel:""});
    await expect(modeUContext(t,t.runs[0],live)).rejects.toThrow(/конечный/);
  });
  for (const patch of [{method:"range"},{cycle:"stepped"},{cycle:"other"},{directions:"down"},
    {directions:"up"},{repeats:1},{repeats:2},{repeats:3},{repeats:4},{repeats:6},{repeats:10}] as const)
    it("без обрезки и расчёта "+JSON.stringify(patch),async()=>{
      const t=await begin("linear-short","2016",patch);
      expect(t.plan.blockers.length).toBeGreaterThan(0);
      await expect(calculateMode(t)).rejects.toThrow();
      expect((await openBackup(await backupBytes(t))).trial.rows).toEqual(t.rows);
    });
  for(const key of ["trialId","passport","rows","metrics","runId","profileId","activeRunId","target","sha","sourceUnit"])
    it("восстановление отвергает повреждение "+key,async()=>{
      const t=structuredClone(await complete());
      switch(key) {
        case "trialId": t.trialId=crypto.randomUUID(); break;
        case "passport": t.passport.model+="!"; break;
        case "rows": t.rows[0].up.pop();break;
        case "metrics": t.runs[0].metrics.Bbar="99";break;
        case "runId": t.runs[0].runId="changed";t.activeRunId="changed";break;
        case "profileId": t.plan.profileId+="-changed";break;
        case "activeRunId": t.activeRunId="other";break;
        case "target": t.plan.positions[0].target="99";break;
        case "sha": t.planDigest="a".repeat(64);break;
        case "sourceUnit": t.plan.spec.sourceUnit="arcsec";break;
      }
      await expect(reviewTrial(t)).rejects.toThrow();
      await expect(openBackup(await backupBytes(t))).rejects.toThrow();
    });
  it("чужой формат и дубликаты ключей",async()=>{
    const load=(s:string)=>openBackup(new TextEncoder().encode(s));
    await expect(load('{"format":"vsz","formatVersion":1,"payload":{},"sha256":"a"}')).rejects.toThrow();
    await expect(load('{"format":"x","format":"y"}')).rejects.toThrow();
  });
});
