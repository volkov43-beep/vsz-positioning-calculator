import { demoProfile } from "../../../../src/core/contracts";
import { prepareApply, validate, type ActiveTrial } from "../../../../src/planning";
import { readTrial } from "../../../../src/storage/trial";
import { emptyPlanForm, planRequest } from "../../../../src/web/planModel";
import { newRecord } from "../../../../src/web/reportRecord";
import { protocolOf } from "../../../../src/web/ux03gData";

// An independent synthetic range for a blank, never a claim about EX-DIR travel.
export const synthetic = ["10","165","354","526","710","905","1120","1310","1490","1650","1890"];
export async function fixture(mode:"achieved"|"deviation",targets=synthetic,id=crypto.randomUUID() as string) {
  const active:ActiveTrial={trialId:id,inputRevision:1,conditionsVersion:"1",frame:null,
    inputs:{axis:{kind:"linear",name:"X",fullTravelMm:"1950"},profile:demoProfile,positions:[]}};
  const form={...emptyPlanForm(),source:"Синтетический стенд",confirmed:true,system:"Стенд X",
    positive:"Вправо",start:"0",end:"1950",count:String(targets.length),left:targets[0],right:targets.at(-1)!,
    choice:"free" as const};
  const request=await planRequest(active,form);
  const accepted=await validate(request,targets.map((rawMm,i)=>({rawMm,origin:"manual",positionId:"sample-"+String(i+1).padStart(2,"0")})));
  const op=await prepareApply(active,accepted,accepted.version);
  if (op.state!=="ready") throw Error(JSON.stringify(accepted.findings));
  const record=newRecord(id);
  return readTrial({...record,planBasisRevision:record.basisRevision,planning:{form,serial:1,accepted,receipt:op.receipt,frame:request.passport.frame},
    inputs:op.inputs,origin:{kind:"synthetic",sourceId:"ux06-test"},entryStatus:"draft",
    protocol:{...protocolOf(record),entryMode:mode},inputRevision:op.receipt.inputRevision});
}
