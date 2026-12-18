import { calculateAxis } from "../core/axis";
import { modeUContext } from "../core/ux03gModes/context";
import { legacyUContext } from "../core/ux03gModes/legacy";
import { policy } from "../core/ux03gModes/run";
import type { ModeKind } from "../core/ux03gModes/types";
import { prepareReport } from "../reporting/snapshot";
import { acceptUncertainty, assertContext, blankBudget, evaluateUncertainty, isCurrentUncertainty, restoreBudget,
  serializeBudget, type Budget, type Evaluation, type Profile, type UContext } from "../uncertainty";
import { ensure, freeze, same } from "../uncertainty/context";
import { fromPrB, prbProfile, type ProcedureProof } from "../web/ux03gUncertainty/adapter";
import type { FormContext } from "../web/ux03gData/view";
import type { ModeTrial } from "./modeTrial";
import { captureRun, type StoredRun } from "./runs";
import { captureTrial, readTrial, restoreTrial, type StoredTrial } from "./trial";
import { list, object } from "./validation";

const procedures: Record<ModeKind,Profile["procedure"]> = {
  "linear-short":"short", "linear-long":"long", "linear-section":"section",
  "rotary-short":"unsupported", "rotary-multi":"unsupported", "rotary-section":"unsupported",
};
const catalog: Profile[] = [prbProfile];
for (const edition of ["2006","2016"] as const) {
  for (const [name,procedure] of Object.entries(procedures)) {
    catalog.push(Object.freeze({profileId:"vsz-"+edition+"-"+name+"-v1", profileVersion:"1",
      numericalPolicyVersion:policy, edition, cycle:"standard", procedure,
      axisKind:name.startsWith("rotary") ? "rotary" : "linear"}));
  }
}

export function profileFor(c: UContext): Profile {
  const p = catalog.find(row=>row.profileId===c.profileId);
  ensure(p,"Профиль отсутствует в каталоге приложения.");
  assertContext(c,p);
  return p;
}

export type Proof = ProcedureProof & {confirmedEdition:"2006"};
export type Basis = {context:UContext; legacy:{trial:StoredTrial; proof:Proof|null; source:string}|null};
export type UEntry = Basis & {budget:Budget; result:Evaluation|null};
export type ULedger = {schema:"vsz-u-ledger-1"; history:UEntry[]; current:UEntry|null};
export type Live = ()=>boolean;
export const expired = "Изменился снимок, бюджет или сохранённая версия. Повторите проверку.";
export function withU(uncertainty?:ULedger) { return uncertainty ? {uncertainty} : {}; }

export function archiveU(old?:ULedger):ULedger|undefined {
  return old?.current ? {...old,history:[...old.history,old.current],current:null} : old;
}
export function replaceU(old:ULedger|undefined, next:UEntry): ULedger {
  const c=old?.current;
  const boundary=c && (c.budget.sourceId!==next.budget.sourceId ||
    (c.result && !same(c.budget,next.budget)));
  return {schema:"vsz-u-ledger-1",history:(boundary?archiveU(old):old)?.history ?? [],current:next};
}

// An existing evaluation may move to history but never disappear or change its evidence.
export function preservesU(old?:ULedger,next?:ULedger) {
  if (!old) return true;
  if (!next || !same(old.history,next.history.slice(0,old.history.length))) return false;
  const a=old.current;
  if (!a) return true;
  const first=next.history[old.history.length] ?? next.current;
  if (!first || first.budget.sourceId!==a.budget.sourceId) return false;
  if (a.result) return same(a,first);
  return same(a.context,first.context) && first.budget.budgetRevision>=a.budget.budgetRevision &&
    same(a.budget.history,first.budget.history.slice(0,a.budget.history.length)) &&
    (first.budget.budgetRevision!==a.budget.budgetRevision || same(first.budget,a.budget));
}

export async function legacyBasis(owner:FormContext, proof:Proof|null, source:string, live:Live):Promise<Basis> {
  const base=await legacyUContext(owner,live);
  ensure(live(),expired);
  const trial=await captureTrial(owner.request,owner.record,owner.planning);
  ensure(live() && typeof source==="string",expired);
  if (!proof) return {context:base,legacy:{trial,proof,source}};
  object(proof,"proof",["basisRevision","runId","source","cycleRecord","standardCycle","confirmedFullAxis","confirmedEdition"]);
  ensure(proof.confirmedEdition==="2006" && proof.source===source &&
    proof.standardCycle===true && proof.confirmedFullAxis===true,"Подтвердите редакцию, цикл и охват оси.");
  const attested=await fromPrB(owner,proof,live);
  if (!attested.ok) throw Error(attested.reason);
  const {extent, applicability, rangeStart, rangeEnd, fullTravel, ...common}=attested.context;
  // The agreed measurement interval is kept, even if the first/last targets lie inside it.
  // The exact target lexemes stay in trial.inputs and the plan stays in trial.planning.
  const context={...base,extent,applicability};
  ensure(live() && same({...common,extent,applicability,fullTravel:base.fullTravel,
    rangeStart:base.rangeStart,rangeEnd:base.rangeEnd},context),expired);
  profileFor(context);
  return {context:freeze(context), legacy:{trial,proof,source}};
}

export async function replayOwner(trial:StoredTrial, run:StoredRun, live:Live) {
  const {record,planning,request:draft}=restoreTrial(trial);
  const request={...draft,runId:run.runId,missingReportFields:run.report.missingFields};
  const current=await calculateAxis(request);
  ensure(live() && current.state==="research-computed" && same(await captureRun(current),run),expired);
  const snapshot=await prepareReport(record,request,current,planning,live);
  ensure(live() && snapshot,expired);
  return {request,record,planning,current,snapshot};
}

type Parent = {trial:StoredTrial; runs:StoredRun[]}|ModeTrial;
async function projectEntry(e:UEntry, parent:Parent, active:boolean, live:Live):Promise<UContext> {
  const c=e.context;
  if ("trial" in parent) {
    ensure(e.legacy,"Отсутствует основание PR-B.");
    object(e.legacy,"legacy",["trial","proof","source"]);
    const trial=await readTrial(e.legacy.trial);
    const run=parent.runs.find(r=>r.runId===c.runId);
    ensure(run && trial.createdAt===parent.trial.createdAt && trial.trialId===parent.trial.trialId &&
      (!active || (run===parent.runs.at(-1) && same(trial,{...parent.trial,entryStatus:"draft"}))),expired);
    ensure(e.legacy.proof || (e.legacy.proof===null && e.result===null &&
      same(e.budget,blankBudget(c,e.budget.sourceId))),"Нет подтверждения процедуры.");
    const owner=await replayOwner(trial,run,live);
    return (await legacyBasis(owner,e.legacy.proof,e.legacy.source,live)).context;
  }
  const run=parent.runs.find(r=>r.runId===c.runId);
  ensure(e.legacy===null && run && (!active || run.runId===parent.activeRunId),expired);
  return modeUContext(active ? parent : {...parent,activeRunId:run.runId,rows:run.rows,
    recordRevision:run.recordRevision,inputRevision:run.inputRevision},run,live);
}

// Storage v1 only admits safe integers. Encode non-integer binary64 outputs under
// evaluation.result, never in raw input, budget counters or legacy records. The
// reader compares this representation to a replay without interpreting a tag as input.
function wireResult(value:unknown, depth=0):unknown {
  ensure(depth<64,"Слишком глубокая вложенность результата.");
  if (typeof value==="number" && Number.isFinite(value) && !Number.isSafeInteger(value))
    return {rn64:String(value)};
  if (Array.isArray(value)) return value.map(v=>wireResult(v,depth+1));
  if (value && typeof value==="object") {
    ensure(Object.getPrototypeOf(value)===Object.prototype,"Некорректный результат U.");
    return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,wireResult(v,depth+1)]));
  }
  return value;
}
export function wireU(payload:unknown):unknown {
  if (!payload || typeof payload!=="object" || !Object.hasOwn(payload,"uncertainty")) return payload;
  const u=(payload as {uncertainty:ULedger}).uncertainty;
  function wire(e:UEntry) { return {...e,result:wireResult(e.result)}; }
  return {...payload,uncertainty:{...u,history:u.history.map(wire),current:u.current===null?null:wire(u.current)}};
}

export async function checkedResult(budget:Budget, context:UContext, live:Live, previous?:Evaluation) {
  const profile=profileFor(context);
  const read=()=>{
    ensure(live() && same(context,budget.context),expired);
    return {budget,context,profile};
  };
  read();
  const computed=await evaluateUncertainty(context,budget,profile);
  ensure(live() && (!previous || same(wireResult(previous),wireResult(computed))), "Результат U изменён или устарел.");
  const accepted=await acceptUncertainty(computed,read);
  ensure(live() && isCurrentUncertainty(accepted,context,budget,profile),expired);
  return accepted;
}

// Called on every write and on every file/database read. Never display a decoded result directly.
export async function reviewU(value:unknown, parent:Parent,live:Live=()=>true):Promise<ULedger> {
  const raw=object(value,"uncertainty",["schema","history","current"]);
  const entries=list(raw.history,"uncertainty.history") as UEntry[];
  ensure(raw.schema==="vsz-u-ledger-1" && entries.length<=256 && (entries.length || raw.current!==null),
    "Неверная версия или превышен объём истории U.");
  const history:UEntry[]=[];
  const previous=new Map<string,UEntry>();
  async function review(entry:UEntry,active:boolean) {
    object(entry,"U",["budget","result","legacy","context"]);
    const context=await projectEntry(entry,parent,active,live);
    ensure(live() && same(entry.context,context),expired);
    const p=profileFor(context);
    const budget=await restoreBudget(await serializeBudget(entry.budget,p),context,p);
    const prior=previous.get(budget.sourceId);
    ensure(!prior || (same(prior.context,context) && budget.budgetRevision>prior.budget.budgetRevision &&
      same(prior.budget.history,budget.history.slice(0,prior.budget.history.length))),"Нарушен порядок версий бюджета.");
    ensure(budget.external.every(x=>same(x.context,context) && x.unit===context.deviationUnit),
      "Чужое заключение или единица.");
    ensure(entry.result===null || !!entry.result,expired);
    const result=entry.result===null ? null : await checkedResult(budget,context,live,entry.result);
    ensure(live(),expired);
    previous.set(budget.sourceId,entry);
    return freeze({context,budget,result,legacy:entry.legacy});
  }
  for (const entry of entries) history.push(await review(entry,false));
  const current=raw.current===null ? null : await review(raw.current as UEntry,true);
  return {schema:"vsz-u-ledger-1",history,current};
}
