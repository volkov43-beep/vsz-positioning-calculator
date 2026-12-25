import { useEffect, useRef, useState } from "react";
import { snapshotDigest } from "../../../../src/core/snapshot";
import { calculateMode } from "../../../../src/core/ux03gModes/run";
import type { ModeKind, ModePlan, ModeSpec } from "../../../../src/core/ux03gModes/types";
import { propose } from "../../../../src/planning/ux03gModes";
import { acceptPlan, backupBytes, replaceRows, type ModeTrial } from "../../../../src/storage/modeTrial";
import { checkVersion, loadMode, saveMode } from "../../../../src/storage/modeStore";
import { archiveU, withU } from "../../../../src/storage/uncertainty";
import { ModePlanForm, PlanSummary } from "../../../../src/web/ux03gModes/ModePlanForm";
import { ModeGrid } from "../../../../src/web/ux03gModes/ModeGrid";
import { ModeExcel } from "../../../../src/web/ux03gModes/ModeExcel";
import { makePassport } from "../../../../src/web/ux03gModes/passport";
import { MeasurementPane, PlanPane } from "../../../../src/web/ux06/measure";
import { specimen } from "../../../planning/ux03gModes/specimen";
import { Frame, entry, profile } from "./stand";

export function Extended() {
  const [passport]=useState(makePassport);
  const [spec,change]=useState<ModeSpec>(()=>{
    const edition=new URLSearchParams(location.search).get("edition")==="2006"?"2006":"2016";
    const s=specimen(profile as ModeKind,edition);
    if (profile==="linear-long" && edition==="2016") {s.fullTravel=s.rangeEnd=s.reverseHigh="4600";s.count=19;}
    return {...s,entry,sourceUnit:entry==="achieved"?(s.kind.startsWith("rotary")?"deg":"mm"):s.sourceUnit};
  });
  // A proposal can be revoked by a keystroke. Track unsaved fields independently.
  const [edited,markDraft]=useState(false);
  const [proposal,preview]=useState<ModePlan|null>(null);
  const [trial,set]=useState<ModeTrial|null>(null);
  const [version,store]=useState<string|null>(null);
  const [dirty,mark]=useState(false);
  const [busy,wait]=useState(false);
  const [message,tell]=useState("");
  const [key]=useState(()=>crypto.randomUUID());
  const ticket=useRef(0), running=useRef(false);
  function touch() { ticket.current++; tell(""); }
  async function perform(fn:(live:()=>boolean)=>Promise<void>) {
    if (running.current) return;
    running.current=true; wait(true);tell("");
    const generation=ticket.current;
    const live=()=>generation===ticket.current;
    try { await fn(live); }
    catch (e) { if (live()) tell(String(e)); }
    finally { running.current=false;wait(false); }
  }
  function editSpec(next:ModeSpec) {
    if (trial) return;
    touch();
    // A change of kind here is already confirmed by ModePlanForm and loads fresh defaults.
    markDraft(next.kind===spec.kind);
    change(next);
    preview(null);
  }
  function install(next:ModeTrial,v:string|null) {
    markDraft(false);
    touch(); set(next);store(v);mark(!v);preview(null);
    if (v) tell("Сохранено в этом браузере.");
  }
  useEffect(()=>{
    const id=new URLSearchParams(location.search).get("id");
    if (id) void perform(async live=>{const r=await loadMode(id);if (live()) install(r.trial,r.version);});
    return ()=>{ticket.current++;};
  },[]);
  function review() {
    void perform(async live=>{
      const plan=propose({...spec,passportDigest:await snapshotDigest(passport)});
      if (live()) { touch();preview(plan); }
    });
  }
  function apply() {
    if (!proposal || trial) return;
    void perform(async live=>{const t=await acceptPlan(proposal,passport); if (live()) install(t,null);});
  }
  function save() {
    if (trial) void perform(async live=>{const v=await saveMode(trial,version,live);if(live()) install(trial,v);});
  }
  function run(done:()=>void) {
    if (trial) void perform(async live=>{
      if (version) await checkVersion(trial.trialId,version,live);
      const {run}=await calculateMode(trial);
      const next={...trial,...withU(archiveU(trial.uncertainty)),runs:[...trial.runs,run],activeRunId:run.runId};
      await backupBytes(next);
      if (version) await checkVersion(trial.trialId,version,live);
      if(live()) {touch();set(next);mark(true);tell("Расчёт PR-C выполнен в памяти.");done();}
    });
  }
  return <Frame state={{key,branch:"mode",label:"Стенд · "+(trial?.plan.spec.axisName??spec.axisName),
    stamp:String(ticket.current),plan:trial?dirty?"accepted":"saved":proposal?"proposed":"empty",
    pendingCount:Number(edited || !!proposal),busy,blocks:{}}} message={message}
    cellAt={()=>trial?.rows[16]?{positionId:trial.rows[16].positionId,direction:"up",repeat:1}:null}>
    {({port,tab,cell,result})=>{
      const exchange=trial && <ModeExcel port={port} trial={trial} version={version} dirty={dirty} busy={busy} perform={perform}
        installed={install} notify={tell}/>;
      const planner=trial?<PlanSummary port={port} plan={trial.plan}/>:<>
        <ModePlanForm port={port} spec={spec} change={editSpec} review={review} draft={edited}/>
        {proposal && <PlanSummary port={port} plan={proposal} expanded/>}</>;
      const controls=trial?<button disabled={busy} className={dirty?"primary":""} onClick={save}>Сохранить испытание</button>:
        proposal?<><button onClick={()=>{touch();preview(null);}}>Отмена</button>
          <button disabled={busy} className="primary" onClick={apply}>Принять план</button></>:null;
      return tab==="T05"?<PlanPane port={port} basis={null} editor={null} planner={planner} controls={controls} exchange={exchange}/>:
        <MeasurementPane port={port} selection={cell} controls={null} exchange={exchange}
          grid={trial && <ModeGrid port={port} selection={cell} trial={trial} notify={tell} save={save} calculate={()=>run(result)}
            edit={(i,d,j,raw)=>{
              touch();const rows=trial.rows.slice(),row=rows[i],seq=row[d].slice();
              seq[j]=raw;rows[i]={...row,[d]:seq};set(replaceRows(trial,rows));mark(true);
            }}/>}/>;
    }}
  </Frame>;
}
