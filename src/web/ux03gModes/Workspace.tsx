import { archiveU, withU } from "../../storage/uncertainty";
import { useUncertainty, UHistory } from "../ux03gUncertainty/Integration";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { canonicalSnapshot, snapshotDigest } from "../../core/snapshot";
import { calculateMode } from "../../core/ux03gModes/run";
import { modeUContext } from "../../core/ux03gModes/context";
import type { ModePlan, ModeSpec } from "../../core/ux03gModes/types";
import { defaults, propose } from "../../planning/ux03gModes";
import { acceptPlan, backupBytes, historyLimit, openBackup, passportKeys, replaceRows, type ModeTrial } from "../../storage/modeTrial";
import { checkFileSize } from "../../storage/json";
import { checkVersion, listModes, loadMode, saveMode } from "../../storage/modeStore";
import type { TabId, UiAction } from "../ux03gData";
import { CalculatorShell, Readiness } from "../ux03gUi";
import { warning } from "../model";
import { ModePlanForm, PlanSummary, unitText } from "./ModePlanForm";
import { makePassport, modeView, waiting } from "./passport";
import { ModeGrid, type Side } from "./ModeGrid";
import { ModeExcel, download } from "./ModeExcel";
import { ModeResults } from "./ModeResults";
import "./modes.css";

type Result = Awaited<ReturnType<typeof calculateMode>>;
type Live = () => boolean;
type Opened = {trial:ModeTrial; result:Result|null; version:string|null};
const begin = () => defaults("linear-short","2016");
const jsonType = "application/json";
const messageOf = (error:unknown) => error instanceof Error ? error.message : "Операция прервана. Проверьте данные.";
const formatChoice = "Книги и JSON прежнего формата v1 для этого профиля недоступны. Скачайте полную резервную копию.";
const guard = "Сначала сохраните испытание или скачайте резервную копию. Исходные данные оставлены открытыми.";

export function ModeWorkspace({back}:{back:()=>void}) {
  const [tab,setTab] = useState<TabId>("T05");
  const [spec,setSpec] = useState(begin);
  const [passport,setPassport] = useState(makePassport);
  const refocus = useRef(false);
  useLayoutEffect(()=>{
    if (refocus.current) {
      refocus.current=false;
      document.querySelector<HTMLElement>('.g9 select[data-field="kind"]')?.focus();
    }
  });
  const [proposal,preview] = useState<ModePlan|null>(null);
  const [trial,setTrial] = useState<ModeTrial|null>(null);
  const [result,setResult] = useState<Result|null>(null);
  const [version,setVersion] = useState<string|null>(null);
  const [dirty,mark] = useState(false);
  const [edited,markDraft] = useState(false);
  const [copied,setCopied] = useState(false);
  const [message,notify] = useState("");
  const [busy,wait] = useState(false);
  const [hold,holdU] = useState("");
  const [panel,setPanel] = useState<"files"|"history"|null>(null);
  const [items,setItems] = useState<Awaited<ReturnType<typeof listModes>>>([]);
  const generation = useRef(0);
  const operation = useRef(false);
  const top = useRef<HTMLDivElement>(null);
  const unsaved = dirty || edited || !!proposal;
  const active = trial && result && result.run.runId===trial.activeRunId &&
    result.run.inputRevision===trial.inputRevision && result.run.trialId===trial.trialId ? result : null;
  const view = modeView(passport,spec,trial,!!active,busy?"Выполняется…":dirty?"Есть изменения":version?"Сохранено":"План не сохранён");
  useEffect(()=>()=>{generation.current++;},[]);
  useEffect(()=>{
    if (!unsaved && !busy) return;
    function leave(e:BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ""; }
    window.addEventListener("beforeunload",leave);
    return ()=>window.removeEventListener("beforeunload",leave);
  },[unsaved,busy]);
  function go(next:TabId) {
    setPanel(null); setTab(next); notify("");
    window.scrollTo(0,0);
  }
  function attention(v:string) {
    notify(v);
    requestAnimationFrame(()=>top.current?.scrollIntoView?.({block:"center"}));
  }
  async function perform(fn:(live:Live)=>Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    const ticket = generation.current;
    const live = () => generation.current===ticket;
    wait(true); notify("");
    try { await fn(live); }
    catch (e) { if (live()) attention(messageOf(e)); }
    finally { operation.current=false; wait(false); }
  }
  function maySwitch() {
    if (operation.current) return false;
    if (!unsaved) return true;
    if (trial && !copied) { attention(guard); return false; }
    return window.confirm(trial ? "Закрыть несохранённую запись после скачивания копии?" :
      "Закрыть заготовку без применения? В ней ещё нет измерений.");
  }
  function touch() {
    generation.current++; setCopied(false); notify("");
  }
  function change(next:ModeSpec) {
    if (trial || operation.current) return;
    touch(); preview(null); markDraft(true); setSpec(next);
  }
  function review() {
    void perform(async live=>{
      const plan = propose({...spec,passportDigest:await snapshotDigest(passport)});
      if (live()) { preview(plan); go("T05"); }
    });
  }
  function apply(plan:ModePlan) {
    void perform(async live=>{
      if (trial || plan!==proposal) throw Error("Предложение устарело.");
      const accepted = await acceptPlan(plan,passport);
      if (live()) install({trial:accepted,result:null,version:null},"T05");
    });
  }
  function install(data:Opened, next:TabId) {
    touch();
    holdU(""); setTrial(data.trial); setSpec(data.trial.plan.spec); setPassport(data.trial.passport);
    setResult(data.result); setVersion(data.version); mark(!data.version);
    preview(null); markDraft(false); go(next);
  }
  function fresh(keepPlan=false) {
    if (!maySwitch()) return;
    touch();
    const {passportDigest:_,...previous} = spec;
    holdU(""); setTrial(null); setResult(null); setVersion(null); mark(false); markDraft(keepPlan);
    preview(null); setSpec(keepPlan?previous:begin()); setPassport(keepPlan?passport:makePassport());
    go("T05");
  }
  function edit(i:number,d:Side,j:number,v:string) {
    if (!trial) return;
    // Invalidate delayed work even when the user types a value and immediately restores it.
    touch();
    const rows = trial.rows.slice(), r = rows[i], side = r[d].slice();
    side[j] = v; rows[i] = {...r,[d]:side};
    setTrial(replaceRows(trial,rows)); setResult(null); mark(true);
  }
  function save() {
    if (!trial) return attention("Для сохранения примите проверенный план на вкладке 5.");
    void perform(async live=>{
      const saved = await saveMode(trial,version,live).catch(error=>{
        if (live()) holdU(messageOf(error));
        throw error;
      });
      if (live()) { holdU(""); setVersion(saved); mark(false); notify("Сохранено в этом браузере."); }
    });
  }
  function run() {
    if (!trial) return;
    void perform(async live=>{
      if (version) await checkVersion(trial.trialId,version,live);
      const res = await calculateMode(trial);
      const next = {...trial,...withU(archiveU(trial.uncertainty)),runs:[...trial.runs,res.run],activeRunId:res.run.runId};
      historyLimit(next);
      await backupBytes(next);
      if (version) await checkVersion(trial.trialId,version,live);
      if (live()) {
        touch(); setResult(res); setTrial(next); mark(true); go("T07");
        notify("Расчёт выполнен в памяти. Сохраните испытание вместе с результатом.");
      }
    });
  }
  function project() {
    if (!trial || !active) return;
    void perform(async live=>{
      const context = await modeUContext(trial,active.run,live);
      if (version) await checkVersion(trial.trialId,version,live);
      if (live()) download("UContext-"+context.runId+".json",new TextEncoder().encode(JSON.stringify(context,null,2)),jsonType);
    });
  }
  function backup() {
    if (!trial) return;
    void perform(async live=>{
      const bytes = await backupBytes(trial);
      await openBackup(bytes);
      if (!live()) return;
      download("VSZ-mode-"+trial.trialId+"-r"+trial.inputRevision+".json",bytes,jsonType);
      setCopied(true); notify("Копия проверена и передана браузеру. Убедитесь, что файл скачан.");
    });
  }
  function open(id:string) {
    if (!maySwitch()) return;
    void perform(async live=>{
      const data = await loadMode(id);
      if (live()) install(data,data.result?"T07":"T06");
    });
  }
  function restore(file:File) {
    if (!maySwitch()) return;
    void perform(async live=>{
      checkFileSize(file.size);
      const data = await openBackup(new Uint8Array(await file.arrayBuffer()));
      let saved:string|null = null;
      try {
        if ((await listModes()).some(x=>x.id===data.trial.trialId)) {
          const prior = await loadMode(data.trial.trialId);
          if (canonicalSnapshot(prior.trial)===canonicalSnapshot(data.trial)) saved=prior.version;
        }
      } catch { /* Offline recovery remains readable. A save must still pass the compare-and-swap. */ }
      if (!live()) return;
      install({...data,version:saved},data.result?"T07":"T06");
      notify(saved?"Копия совпала с сохранённым испытанием.":"Открыта резервная копия. Другая местная версия не перезаписывается.");
    });
  }
  function files() {
    setPanel("files"); setItems([]);
    void perform(async live=>{ const list = await listModes(); if (live()) setItems(list); });
  }
  function onAction(action:UiAction) {
    if (operation.current) return;
    if (action.type==="go") return go(action.tab);
    if (action.type==="form") {
      const {edit,trialId,revision} = action.command;
      if (trial || trialId!==view.trialId || revision!==view.revision || edit.type!=="edit" ||
          !passportKeys.some(k=>k===edit.fieldId)) return;
      if (edit.raw.length>4096) return attention("Не более 4 096 знаков в одном поле.");
      touch(); setPassport({...passport,[edit.fieldId]:edit.raw}); preview(null); markDraft(true); return;
    }
    if (action.type!=="tool") return;
    switch(action.name) {
      case "continue": return go(trial?"T06":"T05");
      case "example": return attention("Учебный пример T06 доступен в исходном калькуляторе. Вернитесь кнопкой «К базовому профилю».");
      case "new": return fresh();
      case "history": return setPanel("history");
      case "save": return save();
      default: return files();
    }
  }
  const ticket=generation.current;
  const u=useUncertainty({
    tab, snapshot:active, ledger:trial?.uncertainty, version, busy, go, save, hold,
    blocked:!active && trial?.runs.length?"Данные изменены. Пересчитайте ось на вкладке 6.":"",
    live:()=>generation.current===ticket,
    async fence(live) { if (version && trial) await checkVersion(trial.trialId,version,live); },
    async project(_proof,_source,live) {
      if (!trial || !active) throw Error("Сначала рассчитайте ось.");
      return {context:await modeUContext(trial,active.run,live),legacy:null};
    },
    commit(uncertainty) {
      if (!trial || !active) return;
      touch(); setTrial({...trial,uncertainty}); mark(true);
    }
  });
  const shown={...view,statuses:{...view.statuses,uncertainty:{label:u.label,reasons:[]}}};
  const common = <div className="g9-actions">
    <button onClick={files} disabled={busy}>Испытания и резерв</button>
    {trial && <>
      <button onClick={()=>setPanel("history")} disabled={busy}>История ({trial.runs.length})</button>
      <button onClick={()=>fresh(true)} disabled={busy}>Новое по этому плану</button>
    </>}
    <button disabled={busy} onClick={()=>{ if (maySwitch()) back(); }}>К базовому профилю</button>
  </div>;
  const savedButton = <button data-mode="save" onClick={save} disabled={busy}>Сохранить испытание</button>;
  const exchange = trial && <ModeExcel key={trial.trialId+":"+trial.inputRevision+":"+version}
    trial={trial} version={version} dirty={dirty} busy={busy} perform={perform} notify={notify}
    installed={(t,v)=>install({trial:t,version:v,result:null},"T06")}/>;
  const drawers = panel && <section className="g9-card g9-drawer" aria-label="Управление испытанием">
    <button onClick={()=>setPanel(null)}>Закрыть</button>
    {panel==="files" ? <>
      <h2>Расширенные испытания</h2>
      <p>{formatChoice}</p>
      <div className="g9-actions">
        {trial && <button data-mode="backup" disabled={busy} onClick={backup}>Скачать резервную копию JSON</button>}
        <label>Восстановить JSON <input type="file" data-mode="restore" accept=".json" disabled={busy}
          onChange={e=>{const f=e.target.files?.[0]; e.target.value=""; if(f) restore(f);}}/></label>
      </div>
      <h3>В этом браузере</h3>
      {!busy && !items.length && <p>Нет сохранённых расширенных испытаний.</p>}
      {items.map(t=><p key={t.id}><button data-open={t.id} onClick={()=>open(t.id)}>{t.title} · {new Date(t.savedAt).toLocaleString("ru-RU")}</button></p>)}
    </> : <>
      <h2>История расчётов</h2>
      <UHistory ledger={trial?.uncertainty}/>
      {!trial?.runs.length && <p>Нет расчётов.</p>}
      {trial?.runs.map(r=><details key={r.runId}>
        <summary>{r.runId===trial.activeRunId?"Текущий":"Архив"} · редакция {r.inputRevision} · {new Date(r.createdAt).toLocaleString("ru-RU")}</summary>
        <p>{trial.plan.profileId} · {unitText[trial.plan.deviationUnit]} · {r.runId}</p>
        <p>SHA-256 входа · {r.inputDigest}</p>
        {Object.entries(r.metrics).map(([name,value])=><span key={name}>{name} = {value} · </span>)}
        <details><summary>Первичные значения, {unitText[trial.plan.spec.sourceUnit]}</summary>
          {r.rows.map(row=><p key={row.positionId}>{row.positionId} · ↓ {row.down.join(" / ")} · ↑ {row.up.join(" / ")}</p>)}
        </details>
      </details>)}
      {trial?.imports.map(v=><p key={v.revision}>Импорт в редакцию {v.revision} · SHA-256 {v.source.sha256}</p>)}
    </>}
  </section>;
  const missing = <section className="g9-card"><h1>Нужен принятый план</h1>
    <button onClick={()=>go("T05")}>К целевым позициям</button></section>;
  const plan = <div className="g9">
    <h1>Целевые позиции</h1>
    {trial ? <>
      <PlanSummary plan={trial.plan}/>
      <p>Паспорт и цели закреплены. Для смены оси, условий или метода создайте новое испытание.</p>
      <div className="g9-actions">{savedButton}<button className="primary" data-mode="measure" onClick={()=>go("T06")}>К измерениям</button></div>
      {exchange}
    </> : proposal ? <>
      <PlanSummary plan={proposal} expanded/>
      <div className="g9-actions">
        <button onClick={()=>{refocus.current=true;preview(null);}}>Вернуться к настройкам</button>
        <button className="primary" data-mode="accept" disabled={busy} onClick={()=>apply(proposal)}>Применить план</button>
      </div>
    </> : <>
      <p>Для новой записи заполните сведения на вкладке 4 перед применением плана.</p>
      <ModePlanForm spec={spec} change={change} review={review} draft={edited}/>
    </>}
  </div>;
  const grid = <div className="g9">{trial ? <>
      <h1>Измерения · ось {spec.axisName}</h1>
      <ModeGrid key={trial.trialId} trial={trial} edit={edit} save={save} calculate={run} notify={notify}/>
      {exchange}
      <PlanSummary plan={trial.plan}/>
    </>:missing}</div>;
  const results = <div className="g9">{trial ? <>
    <h1>Оценка результатов · ось {spec.axisName}</h1>
    {trial.plan.warnings.length>0 && <p className="g9-alert">Методика не подтверждена. Проверьте замечания к плану перед использованием результатов.</p>}
    <div className="g9-actions">{savedButton}
      <button onClick={()=>go("T06")}>К измерениям</button>
      {active && !spec.unlimited && <button data-mode="context" disabled={busy} onClick={project}>Скачать расчётный снимок</button>}
    </div>
    {active ? <ModeResults key={active.run.runId} math={active.math} rows={trial.rows} plan={trial.plan}/> :
      <p className="g9-alert">{trial.runs.length?"Данные изменены. Пересчитайте результаты.":"Нет актуального результата."}</p>}
    {u.output}
    <Readiness view={shown}/>
  </> : missing}</div>;
  return <><a className="skip" href="#main">К содержанию</a><main id="main" className="integrated">
    <CalculatorShell documentNote={waiting+"."} active={tab} view={shown} supplement={tab==="T04"?u.form:null} onAction={onAction} canReturn={false} slots={{T05:plan,T06:grid,T07:results}}
      notice={<div className="g9" ref={top}>
        <p className="demo-limit">{warning}</p>
        <div className="g9-bar"><strong>Расширенные профили · {spec.edition}</strong>{common}</div>
        {busy && <p role="status">Проверяем данные…</p>}
        {message && <p className="g9-message" role="alert">{message}</p>}
        {drawers}
        {tab==="T04" && trial && <p>Паспорт закреплён за принятым планом.</p>}
      </div>}/>
  </main></>;
}
