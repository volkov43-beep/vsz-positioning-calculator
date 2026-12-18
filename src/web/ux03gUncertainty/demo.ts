// Stand only. No sample or synthetic approval is part of BudgetForm.
import { calculateAxis,demoProfile } from "../../core/axis";
import { prepareApply,validate,type ActiveTrial } from "../../planning";
import { prepareReport } from "../../reporting/snapshot";
import { newRecord,revise } from "../reportRecord";
import { planRequest,emptyPlanForm } from "../planModel";
import { protocolOf } from "../ux03gData/schema";
import { applyReading } from "../ux03gData/commands";
import { type FormContext,revision } from "../ux03gData/view";
import { fromPrB,prbProfile } from "./adapter";

export async function realSnapshot(mode:"deviation"|"achieved") {
  const trialId=crypto.randomUUID();
  const active:ActiveTrial={trialId,conditionsVersion:"1",inputRevision:1,frame:null,
    inputs:{profile:demoProfile,axis:{name:"X",kind:"linear",fullTravelMm:"1000"},positions:[]}};
  const approach={bothSides:"possible" as const,availableMm:"10",requiredMm:"5",basis:"Синтетическая проверка"};
  const form={...emptyPlanForm(),system:"Стенд",positive:"Вправо",source:"Учебный паспорт X",
    confirmed:true,start:"0",end:"1000",left:"10",right:"990",count:"5",choice:"fixed" as const,
    leftApproach:approach,rightApproach:approach,constraint:"Учебные позиции"};
  const req=await planRequest(active,form);
  const targets=["10","255","500","745","990"];
  const accepted=await validate(req,targets.map((rawMm,i)=>({positionId:"p"+(i+1),rawMm,origin:"manual"})));
  const applied=await prepareApply(active,accepted,accepted.version);
  if (applied.state!=="ready") throw Error("Не принят синтетический план "+applied.state);
  const record=revise(newRecord(trialId),"plan");
  record.protocol={...protocolOf(record),entryMode:mode};
  record.conditions.fields.cycle="Стандартный цикл, 5+5";
  record.conditions.fields.unloaded="yes";
  let owner:FormContext={record,planning:{form,accepted,serial:1,frame:req.passport.frame,receipt:applied.receipt},
    request:{trialId,inputs:applied.inputs,inputRevision:applied.receipt.inputRevision,
      origin:{kind:"synthetic",sourceId:"ux03g10-"+mode},runId:"draft"}};
  for (const [i,{positionId,targetMm}] of applied.inputs.positions.entries()) {
    for (const direction of ["up","down"] as const) for (let repeat=1;repeat<=5;repeat++) {
      const um=(i-2)+(direction==="up"?-1:2)+repeat-3;
      const raw=mode==="deviation"?String(um):((Number(targetMm)*1000+um)/1000).toFixed(3);
      const step=applyReading(owner,{trialId,positionId,targetMm,direction,repeat,raw,revision:revision(owner),
        entryMode:mode,sourceUnit:mode==="achieved"?"mm":"um"});
      if (step.state!=="applied") throw Error(step.message);
      owner=step.next;
    }
  }
  return projectOwner(owner);
}

async function projectOwner(owner:FormContext) {
  const r={...owner.request,runId:crypto.randomUUID()};
  const current=await calculateAxis(r);
  if (current.state!=="research-computed") throw Error("Отказ ядра PR-B.");
  const snapshot=await prepareReport(owner.record,r,current,owner.planning,()=>true);
  if (!snapshot) throw Error("Нет снимка PR-B.");
  // prepareReport has checked this newly computed run against r.
  const host={...owner,request:r,current,snapshot,stale:false};
  const proof={runId:r.runId,basisRevision:owner.record.basisRevision,cycleRecord:"Стандартный цикл, 5+5",
    source:"Синтетическая программа стенда 5+5",standardCycle:true,confirmedFullAxis:true};
  const projected=await fromPrB(host,proof,()=>true);
  if (!projected.ok) throw Error(projected.reason);
  return {context:projected.context,profile:prbProfile,host,proof};
}

// The simulated edit follows the same typed reading path and preserves the trial and the plan.
export async function changeObservation(source:Awaited<ReturnType<typeof realSnapshot>>) {
  const {host}=source, row=host.snapshot.rows[0];
  const entryMode=host.record.protocol!.entryMode!;
  const direct=entryMode==="deviation";
  const um=row.up[0].um===-5 ? -4 : -5;
  const step=applyReading(host,{trialId:host.record.trialId,revision:revision(host),
    positionId:row.stats.positionId,targetMm:row.targetRaw,direction:"up",repeat:1,
    entryMode,sourceUnit:direct?"um":"mm",raw:direct?String(um):((Number(row.targetRaw)*1000+um)/1000).toFixed(3)});
  if (step.state!=="applied") throw Error(step.message);
  return projectOwner(step.next);
}
