import { demoProfile, isCurrentAxisResult } from "../../core/axis";
import { validate } from "../../planning";
import { sourceRow } from "../../planning/types";
import { reportOutputVersion } from "../../reporting/outputVersion";
import { hasCurrent, type FormContext } from "../ux03gData/view";
import { planReady } from "../ux03gMeasurements/projection";
import { assertContext, metrics, type Profile, type UContext } from "../../uncertainty";
import { ensure, freeze, same, text } from "../../uncertainty/context";

export const prbProfile: Profile=Object.freeze({
  profileId:demoProfile.profileId, profileVersion:demoProfile.profileVersion,
  numericalPolicyVersion:demoProfile.numericalPolicyVersion, edition:"2006",
  axisKind:"linear", cycle:"standard", procedure:"short",
});
export type ProcedureProof = {
  basisRevision:string; runId:string; cycleRecord:string; source:string;
  standardCycle:boolean; confirmedFullAxis:boolean; confirmedEdition?:"2006";
};
export type Projection = {ok:true;context:UContext} | {ok:false;reason:string};
export async function fromPrB(owner:FormContext, proof:ProcedureProof, live:()=>boolean):Promise<Projection> {
  try {
    const {request:r,record,planning,snapshot:s,current}=owner;
    ensure(s && current && Object.isFrozen(s) && !owner.stale && live() && hasCurrent(owner),
      "Нужен актуальный неизменяемый снимок PR-B без черновых правок.");
    const plan=planning.accepted, receipt=planning.receipt;
    ensure(plan && receipt && planReady(record,r.inputs,planning) && same(s.acceptedPlan,plan) &&
      receipt.inputRevision<=r.inputRevision && text(receipt.inputDigest),"Проверьте принятие плана и квитанцию.");
    const p=record.protocol;
    ensure((p ? p.version===1 && p.edition==="2006" : proof.confirmedEdition==="2006") && same(r.inputs.profile,demoProfile) &&
      record.presentation.coordinateUnit==="mm" && record.presentation.deviationUnit==="um" &&
      s.result.units.axis==="um" && s.result.units.deviation==="um" && s.result.units.coordinate==="mm" &&
      s.outputVersion===reportOutputVersion,"Неподтверждённая редакция, единицы или версия.");
    ensure(same(s.runKey,current.key) && same(s.result.key,s.runKey) && same(s.record,record) &&
      same(s.result,current) && s.assessment.basisRevision===record.basisRevision,
      "Расхождение ключа, измерений или ревизии.");
    // PR-B stores a free-text cycle and has no confirmed applicability flag.
    // The host must explicitly attest the short procedure for this run.
    ensure(proof.runId===r.runId && proof.basisRevision===record.basisRevision && text(proof.source) &&
      text(proof.cycleRecord) && proof.cycleRecord===record.conditions.fields.cycle &&
      proof.standardCycle && proof.confirmedFullAxis && record.conditions.fields.unloaded!=="no" &&
      current.applicability.state!=="outOfScope","Не хватает подтверждения процедуры 5+5.");
    const validated=await validate(plan.request,plan.positions.map(sourceRow),plan.review ?? undefined);
    ensure(validated.version===plan.version && same(validated.positions,plan.positions) &&
      await isCurrentAxisResult(s.result,r) && live() && !owner.stale && hasCurrent(owner) &&
      owner.request===r && owner.record===record && owner.current===current && owner.snapshot===s &&
      owner.planning===planning && same(plan,s.acceptedPlan) && same(record,s.record),
      "Изменились план, снимок или активная версия.");
    const x=s.result.inputSnapshot, key=s.runKey;
    ensure(text(key.inputDigest),"Отсутствует дайджест исходных данных.");
    ensure(x.axis.fullTravelMm && s.rows.length===x.positions.length && s.rows.every((row,i)=>
      row.targetRaw===x.positions[i].targetMm && same(row.stats,s.result.positions[i]) &&
      row.up.length===5 && row.down.length===5),"Неполные позиции или ход.");
    const context: UContext={schema:"vsz-uncertainty-context-1",trialId:key.trialId,runId:key.runId,
      inputDigest:key.inputDigest,inputRevision:key.inputRevision,recordRevision:s.record.recordRevision,
      basisRevision:s.record.basisRevision,profileId:key.profileId,profileVersion:key.profileVersion,
      numericalPolicyVersion:key.numericalPolicyVersion,edition:"2006",axisKind:x.axis.kind,axisName:x.axis.name,
      targetUnit:"mm",deviationUnit:"um",fullTravel:x.axis.fullTravelMm,extent:"full",
      rangeStart:s.rows[0].targetRaw,rangeEnd:s.rows.at(-1)!.targetRaw,cycle:"standard",
      repeats:{up:5,down:5},applicability:"confirmed",
      metrics:Object.fromEntries(metrics.map(k=>[k,String(s.result.axis[k])])),
      series:s.rows.map(({stats:a})=>({positionId:a.positionId,upSd:String(a.up.sd),downSd:String(a.down.sd),reversal:String(a.reversal)}))};
    ensure(assertContext(context,prbProfile).short,"Вне короткого профиля PR-B.");
    return {ok:true,context:freeze(context)};
  } catch (e) {return {ok:false,reason:e instanceof Error?e.message:"Не удалось проверить снимок."};}
}
