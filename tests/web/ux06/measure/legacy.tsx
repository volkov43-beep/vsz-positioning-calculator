import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { calculateAxis, isCurrentAxisResult, type AxisInputs } from "../../../../src/core/axis";
import { prepareApply } from "../../../../src/planning";
import { nextRevision } from "../../../../src/planning/revision";
import { IndexedTrialRepository, type LocalTrial } from "../../../../src/storage/indexedDb";
import { restoreTrial, type StoredTrial } from "../../../../src/storage/trial";
import { rememberPositionIds, rememberPlanTargets } from "../../../../src/storage/positionHistory";
import { LocalSession } from "../../../../src/web/localSession";
import { editorPosition, fieldId } from "../../../../src/web/model";
import { assessRecord, missingAtRun, revise } from "../../../../src/web/reportRecord";
import { guardCurrent, teachingAxisMismatch, type CommitPlan, type PlanSession } from "../../../../src/web/planModel";
import { PlanEdits } from "../../../../src/web/ux03gPlan/edits";
import { applyReading, calculationBlock, inputConflict, protocolOf, revision, selectBasis,
  type FormContext, type Outcome } from "../../../../src/web/ux03gData";
import { commitReadings } from "../../../../src/web/ux03gData/commands";
import { Basis } from "../../../../src/web/Integration";
import { Planner } from "../../../../src/web/Planner";
import { Editor } from "../../../../src/web/Editor";
import { Grid } from "../../../../src/web/ux03gMeasurements/Grid";
import { Workbook } from "../../../../src/web/ux03gMeasurements/Workbook";
import { planReady } from "../../../../src/web/ux03gMeasurements/projection";
import { MeasurementPane, PlanPane, type Issue } from "../../../../src/web/ux06/measure";
import { Frame, entry } from "./stand";
import { fixture } from "./fixture";

const db=new IndexedTrialRepository({name:"ux063-synthetic"});
export function Legacy() {
  const [start,open]=useState<LocalTrial>();
  const [error,fail]=useState("");
  useEffect(()=>{ void (async()=>{
    const params=new URLSearchParams(location.search);
    const id=params.get("id")||crypto.randomUUID();
    // Optional test coordinates only. No results, passport or measurements from the URL.
    const targets=params.getAll("target");
    if (targets.length>32 || targets.some(v=>!/^\d{1,4}([.,]\d{1,6})?$/.test(v))) throw Error("Проверьте учебные цели.");
    const original=await db.read(id);
    if (!original.ok) throw Error(original.message);
    if (original.value) return open(original.value);
    const session=new LocalSession(db,()=>null);
    session.start(restoreTrial(await fixture(entry,targets.length?targets:undefined,id)));
    if (!await session.save()) throw Error(session.getSnapshot().error);
    const saved=await db.read(id);
    if (!saved.ok || !saved.value) throw Error("Не удалось прочитать план");
    open(saved.value);
  })().catch(e=>fail(String(e))); },[]);
  return start?<Work initial={start}/>:<p>{error||"Открываем план…"}</p>;
}

function Work({initial}:{initial:LocalTrial}) {
  const [local]=useState(()=>{const s=new LocalSession(db,()=>null);s.open(initial);return s;});
  const saved=useSyncExternalStore(local.subscribe,local.getSnapshot);
  const [history]=useState(()=>new Set(initial.checkpointTargetIds));
  const [reserved]=useState(()=>new Set(initial.checkpointPositionIds));
  const [data,set]=useState<FormContext>(()=>restoreTrial(initial.payload.trial));
  const [edits,reset]=useState(()=>new PlanEdits(data.request.trialId));
  const [key,rekey]=useState(()=>crypto.randomUUID());
  useState(()=>{rememberPositionIds(history,initial.payload,"history");rememberPositionIds(reserved,initial.payload);return null;});
  const version=useSyncExternalStore(edits.subscribe,edits.version);
  const [message,tell]=useState(""), [busy,wait]=useState(false);
  const latest=useRef(data);
  const [selected,select]=useState("");
  const {request:req,record,planning}=data;
  const context={...data,save:saved};
  const reason=()=>edits.reason(latest.current.request,latest.current.planning);
  const pending=reason();
  const count=req.inputs.positions.filter(r=>edits.raw(r.positionId)!==undefined).length+Number(!!edits.proposal);
  const issue:Issue={code:"plan",reason:pending,fix:"К незавершённой правке",
    target:{tab:"T05",fieldId:edits.firstPosition?"target/"+edits.firstPosition:"propose",cell:null,point:null}};
  const stamp={trialId:req.trialId,revision:revision(data)};
  function install(next:FormContext) {
    latest.current=next;set(next);local.changed(next);tell("");
  }
  function outcome(r:Outcome) {
    if (r.state==="applied") { if (r.effect!=="none") install(r.next); }
    else if (r.state==="confirm" && window.confirm(r.message)) outcome(r.confirm(latest.current));
    else tell(r.message);
  }
  function change(inputs:AxisInputs,accepted?:PlanSession) {
    if (latest.current!==data || inputConflict(record,req.inputs,planning.frame,inputs,accepted?accepted.frame:planning.frame,history)) {
      tell("Замена закреплённых данных отклонена. Исходная запись сохранена.");return false;
    }
    const inputRevision=nextRevision(req.inputRevision);
    if (!inputRevision) return false;
    const next=accepted??{...planning,accepted:undefined,receipt:undefined,serial:planning.serial+1};
    install({request:{...req,inputs,inputRevision,runId:"draft"},record:revise(record,accepted?"plan":"engineering"),planning:next});
    return true;
  }
  const commit:CommitPlan=async(base,plan,wanted)=>{
    const op=await prepareApply({...base,reservedPositionIds:reserved},plan,plan.version);
    const live=latest.current;
    if (!wanted() || !guardCurrent(live.request,live.planning,base,op.guard)) return "conflict";
    if (edits.firstPosition!==undefined || teachingAxisMismatch(base.inputs.axis,plan,planning.form.example)) return "blocked";
    if (op.state==="requires-preservation") return "protected";
    if (op.state==="already-applied") return "already";
    if (op.state!=="ready" && op.state!=="unchanged-inputs") return "blocked";
    const accepted={...planning,accepted:plan,receipt:op.receipt,frame:plan.request.passport.frame};
    if (inputConflict(record,req.inputs,planning.frame,op.inputs,accepted.frame,history)) return "protected";
    if (op.invalidateArithmetic) {
      if (!change(op.inputs,accepted)) return "protected";
      rememberPlanTargets(history,base.trialId,plan);
      rememberPlanTargets(reserved,base.trialId,plan,false);
      return "applied";
    }
    install({...data,planning:accepted,record:revise(record,"plan")}); return "conditions";
  };
  async function save() {
    if (reason()) return tell(reason());
    const ok=await local.save();
    if (latest.current===data && version===edits.version()) tell(ok?"Сохранено в этом браузере.":local.getSnapshot().error);
  }
  function installed(trial:StoredTrial,stored?:LocalTrial) {
    const next=restoreTrial(trial);
    if (stored) local.open(stored); else local.start(next);
    history.clear();reserved.clear();
    const payload=stored?.payload??{trial,runs:[],reports:[]};
    rememberPositionIds(history,payload,"history");rememberPositionIds(reserved,payload);
    latest.current=next;set(next);reset(new PlanEdits(trial.trialId));rekey(crypto.randomUUID());
    tell(stored?"Измерения сохранены.":"Создан отдельный черновик. Сохраните его отдельно.");
  }
  async function run(done:()=>void) {
    const stop=reason()||calculationBlock(data);
    if (stop) return tell(stop);
    const request={...req,runId:crypto.randomUUID(),missingReportFields:missingAtRun(assessRecord(record,req.inputs,planning),record)};
    wait(true);
    try {
      const result=await calculateAxis(request);
      if (result.state!=="research-computed" || !await isCurrentAxisResult(result,request)) return tell("Проверьте исходные данные.");
      if (latest.current!==data || version!==edits.version()) return tell("Расчёт устарел.");
      if (!local.completed(result)) return tell("Не удалось добавить запуск.");
      tell("Расчёт PR-C выполнен в памяти."); done();
    } finally { wait(false); }
  }
  const check=(message?:string)=>tell(message??calculationBlock(data)??"Показания проверены.");
  const basis=planReady(record,req.inputs,planning);
  const p=protocolOf(record);
  return <Frame message={message} state={{key,branch:"legacy",label:"Стенд · ось "+req.inputs.axis.name,
    stamp:JSON.stringify([version,revision(data),saved.storageVersion,local.fileVersion]),
    busy:busy||saved.state==="saving",pendingCount:count,blocks:pending?{blank:[issue],compare:[issue],save:[issue],run:[issue]}:{},
    plan:edits.proposal?"proposed":!basis?"stale":saved.state==="saved"&&!saved.dirty?"saved":"accepted"}}
    cellAt={()=>req.inputs.positions[3]?{positionId:req.inputs.positions[3].positionId,direction:"down",repeat:3}:null}>
    {({port,tab,cell,result})=>{
      const plan=tab==="T05";
      const choice=<Basis context={context} stamp={stamp} choose={v=>outcome(selectBasis(data,v))}/>;
      const transfer=<Workbook port={port} context={context} local={local} db={db} exportOnly={plan} edits={edits}
        pendingEdit={pending} blocked={reason} save={save} installed={installed}/>;
      const planner=<Planner reservedIds={reserved} port={port} edits={edits} req={req} session={planning} commit={commit} change={form=>{
        const next={...planning,form,serial:planning.serial+1};install({...data,planning:next});return next;
      }}/>;
      const grid=<Grid port={port} selection={cell} context={context} check={check} run={()=>void run(result)}
        save={save} busy={busy} migrate={()=>outcome(commitReadings(data,p,req.inputs))}
        setValue={(i,direction,repeat,raw)=>{
          const row=req.inputs.positions[i];
          outcome(applyReading(data,{...stamp,positionId:row.positionId,targetMm:row.targetMm,direction,repeat,raw,
            entryMode:p.entryMode!,sourceUnit:p.entryMode==="achieved"?"mm":row.observations[direction][repeat-1].sourceUnit}));
        }}/>;
      const editor=<Editor historicalIds={history} port={port} planOnly={plan} edits={edits} planner={plan?planner:null} observations={plan?null:grid}
        selected={selected} select={select} mobile={false} inputs={req.inputs} change={change} busy={busy} stale={false}
        add={()=>change({...req.inputs,positions:[...req.inputs.positions,editorPosition(crypto.randomUUID())]})}
        remove={id=>{if (window.confirm("Удалить пустую позицию?")) change({...req.inputs,positions:req.inputs.positions.filter(v=>v.positionId!==id)});}}
        focusInput={a=>document.getElementById(fieldId(a.positionId??"",a.field,a.direction,a.repeat))?.focus()}
        blocked={()=>tell("Проверьте цели.")} check={check} run={()=>void run(result)}/>;
      return plan?<PlanPane port={port} basis={choice} planner={null} editor={editor} exchange={transfer}
        controls={port.plan!=="saved" && <button className={port.plan==="accepted"?"primary":""} disabled={!!pending||port.busy} onClick={save}>Сохранить испытание</button>}/>:
        <MeasurementPane port={port} controls={choice} grid={editor} exchange={transfer} selection={cell}/>;
    }}
  </Frame>;
}
