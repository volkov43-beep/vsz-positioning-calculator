import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { blankBudget, editBudget, isCurrentUncertainty, type Budget, type Evaluation } from "../../uncertainty";
import { ensure, same } from "../../uncertainty/context";
import { checkedResult, expired, profileFor, replaceU, type Basis, type Live, type Proof,
  type UEntry, type ULedger } from "../../storage/uncertainty";
import type { TabId } from "../ux03gData";
import { BudgetForm } from "./BudgetForm";
import { UncertaintyPanel } from "./UncertaintyPanel";
import "./integration.css";

type Host = {
  tab:TabId; snapshot:object|null; ledger?:ULedger; version:string|null; blocked:string; hold?:string;
  live:Live; fence:(live:Live)=>Promise<void>;
  project:(proof:Proof|null,source:string,live:Live)=>Promise<Basis>;
  commit:(ledger:ULedger)=>void; go:(tab:TabId,focus?:string)=>void;
  cycle?:string; save:()=>void; busy:boolean;
};
const describe=(e:unknown)=>e instanceof Error?e.message:expired;
const empty=(basis:Basis):UEntry=>({...basis,budget:blankBudget(basis.context,crypto.randomUUID()),result:null});
function status(result:Evaluation|null, stale:boolean) {
  if (!result) return stale?"Устарело":"Не оценена";
  const metrics=Object.values(result.metrics);
  const count=metrics.filter(m=>m.status==="ESTIMATED").length;
  if (count) return (result.complete?"Оценено":"Оценено частично")+" · "+count;
  if (result.external.some(e=>e.valid)) return "Внешнее заключение";
  if (metrics.some(m=>m.status==="NEEDS_METROLOGIST")) return "Требуется решение метролога";
  return metrics.some(m=>m.status==="INSUFFICIENT_DATA")?"Недостаточно данных":"Метод не предусмотрен";
}

export function UHistory({ledger}:{ledger?:ULedger}) {
  if (!ledger) return null;
  const entries=ledger.current?[...ledger.history,ledger.current]:ledger.history;
  return <details className="u-history"><summary>Версии бюджета и оценок U · {entries.length}</summary>
    <p>Архив для сверки. Для текущего расчёта используйте вкладку 7.</p>
    {entries.map(({context:c,budget:b,legacy,result},i)=><details key={i}>
      <summary>{c.profileId} · версия {b.budgetRevision} · {status(result,false)}</summary>
      <p>Запуск {c.runId} · источник {b.sourceId}</p>
      {legacy && <p>Подтверждение процедуры · {legacy.source || "нет"}</p>}
      {result && <p>SHA-256 бюджета · {result.budgetDigest}</p>}
      <details><summary>Исходные строки, основания и результаты</summary>
        <pre>{JSON.stringify({budget:b,result},null,2)}</pre></details>
    </details>)}
  </details>;
}

function focusU(field:string) {
  const root=document.querySelector<HTMLElement>("[data-u-section]");
  if (!root) return;
  const containers=Array.from(root.querySelectorAll<HTMLElement>("[data-entry],[data-group]"));
  const key=field.split(".").at(-1);
  const match=containers.find(x=>x.dataset.entry===key || x.dataset.group===key) ??
    containers.find(x=>x.dataset.group===({calibration:"device",setup:"device",thermal:"temperature",
      correction:"environment"} as Record<string,string>)[field]);
  const target=(field==="result"?null:(match??root).querySelector<HTMLElement>(
    "[data-u=proof],.u-form select,.u-form input,[data-u=cycle],[data-u=measure],.u-form button")) ?? root;
  for (let node=target.parentElement; node && node!==root; node=node.parentElement)
    if (node instanceof HTMLDetailsElement) node.open=true;
  target.focus({preventScroll:true});
  target.scrollIntoView?.({block:"center"});
}

function canReuse(previous:UEntry|undefined,entry:UEntry) {
  if (!previous || entry.budget.budgetRevision || entry.result || !entry.legacy?.proof && entry.legacy) return false;
  const a=previous.context,b=entry.context;
  const old=previous.legacy?.trial,now=entry.legacy?.trial;
  return !!previous.budget.budgetRevision && a.trialId===b.trialId && a.basisRevision===b.basisRevision &&
    a.inputRevision===b.inputRevision && a.inputDigest===b.inputDigest && a.profileId===b.profileId &&
    a.profileVersion===b.profileVersion && a.numericalPolicyVersion===b.numericalPolicyVersion &&
    a.targetUnit===b.targetUnit && a.deviationUnit===b.deviationUnit &&
    (!old && !now || !!old && !!now && same([old.planning,old.machine,old.conditions,old.protocol??null],
      [now.planning,now.machine,now.conditions,now.protocol??null]));
}

export function useUncertainty(host:Host) {
  const {snapshot,ledger,version,blocked,tab}=host;
  const [loaded,setLoaded]=useState<{key:object; draft?:UEntry; reason?:string}>();
  const [problem,warn]=useState("");
  const [fenceError,stop]=useState("");
  const conflict=host.hold || fenceError;
  const [working,wait]=useState(false);
  const token=useRef(0);
  const focus=useRef("");
  const saved=ledger?.current;
  useLayoutEffect(()=>{
    token.current++;
    wait(false); warn(""); stop("");
    return ()=>{token.current++;};
  },[snapshot,version,blocked]);
  useEffect(()=>{
    if (!snapshot || blocked) { setLoaded(undefined); return; }
    let cancelled=false;
    const live=()=>!cancelled && host.live();
    const d=saved?.legacy;
    host.project(d?.proof??null,d?.source??"",live).then(basis=>{
      if (!live()) return;
      profileFor(basis.context);
      if (saved) ensure(same(saved.context,basis.context),expired);
      setLoaded({key:snapshot,draft:empty(basis)});
    }).catch(e=>{ if (live()) setLoaded({key:snapshot,reason:describe(e)}); });
    return ()=>{cancelled=true;};
  },[snapshot,blocked,version]);
  useEffect(()=>{
    if (!snapshot || !version || blocked || !saved) return;
    let cancelled=false;
    const live=()=>!cancelled && host.live();
    const check=()=>host.fence(live).catch(e=>{if(live()) stop(describe(e));});
    void check();
    window.addEventListener("focus",check);
    return ()=>{cancelled=true; window.removeEventListener("focus",check);};
  },[snapshot,version,blocked,saved]);
  const ready=loaded?.key===snapshot ? loaded : undefined;
  const entry=!blocked && snapshot && ready?.draft ? saved??ready.draft : null;
  const c=entry?.context;
  const b=entry?.budget;
  const p=c && profileFor(c);
  const pending=!!entry?.legacy && !entry.legacy.proof;
  const result=!conflict && entry && c && b && p && isCurrentUncertainty(entry.result,c,b,p) ? entry.result : null;
  const last=ledger?.history.slice().reverse().find(e=>e.result || e.budget.budgetRevision);
  const label=status(result,!!last?.result || !!saved?.result);
  const reason=blocked || conflict || ready?.reason || (snapshot?"Проверяем расчётный снимок…":"Сначала выполните расчёт оси на вкладке 6.");
  const busy=working || host.busy;
  function jump(to:TabId,field:string) {
    if (field==="result") {host.go(to,"uncertainty");return;}
    if (to==="T04") {host.go(to,"u/"+field);return;}
    focus.current=field;
    host.go(to);
  }
  useLayoutEffect(()=>{
    if (!focus.current || (snapshot && !ready && !blocked)) return;
    const field=focus.current;
    focus.current="";
    queueMicrotask(()=>focusU(field));
  },[tab,ready,blocked]);
  function commit(next:UEntry) {
    if (!host.live()) return warn(expired);
    token.current++; wait(false); warn("");
    host.commit(replaceU(ledger,next));
  }
  async function run(confirm:boolean) {
    if (busy || conflict || !entry || !host.live()) return;
    const id=++token.current;
    const live=()=>id===token.current && host.live();
    wait(true); warn("");
    try {
      await host.fence(live);
      ensure(live(),expired);
      const source=entry.legacy?.source??"";
      const proof:Proof|null=confirm?{source,standardCycle:true,confirmedFullAxis:true,confirmedEdition:"2006",
        cycleRecord:host.cycle??"",runId:entry.context.runId,basisRevision:entry.context.basisRevision}:entry.legacy?.proof??null;
      const basis=await host.project(proof,source,live);
      ensure(live(),expired);
      if (confirm) {
        const draft=empty(basis);
        await host.fence(live);
        ensure(live(),expired);
        setLoaded({key:snapshot!,draft});
        commit(draft);
        return;
      }
      ensure(same(basis.context,entry.context) && (!basis.legacy || proof),expired);
      const accepted=await checkedResult(entry.budget,basis.context,live);
      await host.fence(live);
      ensure(live(),expired);
      commit({...entry,result:accepted});
      jump("T07","result");
    } catch (error) {
      if (live()) { warn(describe(error)); if (saved?.result || /вкладке|сохранённая версия/.test(describe(error))) stop(describe(error)); }
    } finally { if (id===token.current) wait(false); }
  }
  async function withdraw() {
    const id=++token.current;
    const live=()=>id===token.current && host.live();
    try {
      const basis=await host.project(null,"",live);
      if (live()) commit(empty(basis));
    } catch (e) { if (live()) warn(describe(e)); }
  }
  function update(next:Budget,revision:number) {
    if (!entry || revision!==entry.budget.budgetRevision || next.budgetRevision!==revision+1 ||
        !same(next.context,entry.context) || next.sourceId!==entry.budget.sourceId) return warn(expired);
    commit({...entry,budget:next,result:null});
  }
  function reuse() {
    if (!entry || !last || !canReuse(last,entry)) return;
    const {readings,calibration,thermal,environment,method,setup,correction}=last.budget;
    update(editBudget(entry.budget,0,draft=>Object.assign(draft,structuredClone({
      readings,calibration,thermal,environment,setup,correction,
      method:{...method,confirmed:false,sectionConfirmed:false},
    }))),0);
  }
  const header=<div className="u-row"><h2>{tab==="T04"?"Бюджет неопределённости":"Расширенная неопределённость U"}</h2>
    <strong data-u="status">{label}</strong></div>;
  const diagnostic=<><p>{reason}</p>
    {conflict ? <p>Скачайте полную резервную копию и откройте актуальную запись.</p> :
      <div className="u-actions">
        {host.cycle!==undefined && <button data-u="cycle" onClick={()=>host.go("T04","cycle")}>К полю «Цикл измерений»</button>}
        <button onClick={()=>host.go("T05")}>Проверить план</button>
        <button data-u="measure" onClick={()=>host.go("T06")}>К измерениям</button>
      </div>}</>;
  const note=<p className="u-note">Оценка относится к этому расчёту. Она не разрешает приёмку станка.
    Горизонтальный XLSX передаёт измерения. Для бюджета и истории используйте полную резервную копию.</p>;
  const alert=problem && <p role="alert" className="u-alert">{problem}</p>;
  const form=<section className="u10 u-work" data-u-section="budget" tabIndex={-1}>
    {header}{note}
    {conflict && entry && diagnostic}
    {entry && c && b ? <>
      <p>Ось {c.axisName} · {c.edition} · участок {c.rangeStart}…{c.rangeEnd} {c.targetUnit==="mm"?"мм":"°"} · {c.repeats.up}+{c.repeats.down}</p>
      {entry.legacy && (pending ? <>
        <p>Запись цикла — «{host.cycle}». Проверьте, что программа испытания подтверждает стандартный цикл 5+5 и охват всей оси.</p>
        <label>Основание подтверждения процедуры
          <input data-u="proof" value={entry.legacy.source} maxLength={4096} onChange={e=>
            commit({...entry,legacy:{...entry.legacy!,source:e.target.value}})}/></label>
        <button data-u="confirm" disabled={busy || !!conflict || !entry.legacy.source.trim()} onClick={()=>void run(true)}>
          Подтверждаю редакцию 2006, стандартный цикл и полный охват оси</button>
      </> : <p>Основание процедуры 2006 · {entry.legacy.source}
        <button data-u="withdraw" onClick={()=>void withdraw()} disabled={busy || !!conflict}>Отозвать подтверждение</button></p>)}
      {!pending && <>
        {canReuse(last,entry) && <button data-u="reuse" onClick={reuse}>Перенести прежние сведения после сверки оснований.
          Подтвердить метод заново, без внешних заключений</button>}
        <BudgetForm context={c} budget={b} onChange={update}/>
        <div className="u-actions">
          <button className="u-blue" data-u="evaluate" disabled={busy || !!conflict} onClick={()=>void run(false)}>
            {working?"Проверяем бюджет…":"Оценить U и перейти к результатам"}</button>
          <button data-u="save" disabled={busy} onClick={host.save}>Сохранить испытание с бюджетом</button>
        </div>
      </>}
    </> : diagnostic}
    {alert}
    <button data-u="return" onClick={()=>jump("T07","result")}>Вернуться к результатам</button>
  </section>;
  const output=<section className="u10 u-work" data-u-section="results" tabIndex={-1}>
    {header}
    {(!entry || conflict) && diagnostic}
    <div className="u-actions">
      <button data-u="edit" className="u-blue" onClick={()=>jump("T04",c?.axisKind==="rotary"?"external":"method")}>
        {entry && !pending?"Изменить бюджет на вкладке 4":"К сведениям и бюджету на вкладке 4"}</button>
      {entry && !pending && !result && !conflict && <button disabled={busy} data-u="evaluate" onClick={()=>void run(false)}>Оценить U</button>}
    </div>
    {pending && <p>Укажите основание и подтвердите редакцию, цикл и полный охват оси на вкладке 4.</p>}
    {alert}
    {c && b && p && !pending && !conflict && <UncertaintyPanel context={c} budget={b} result={result}
      profile={p} onEdit={field=>jump("T04",field)}/>}
    {note}
  </section>;
  return {form,output,label};
}
