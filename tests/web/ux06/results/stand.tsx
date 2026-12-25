import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { modeUContext } from "../../../../src/core/ux03gModes/context";
import { legacyUContext } from "../../../../src/core/ux03gModes/legacy";
import { archiveU, legacyBasis, type ULedger } from "../../../../src/storage/uncertainty";
import { backupBytes } from "../../../../src/storage/modeTrial";
import { documentReadiness } from "../../../../src/reporting/readiness";
import { Report, ViewSettings } from "../../../../src/web/Results";
import { revise } from "../../../../src/web/reportRecord";
import { prepareReport } from "../../../../src/reporting/snapshot";
import { tabs } from "../../../../src/web/ux03gUi/shared";
import { useUncertainty, UHistory } from "../../../../src/web/ux03gUncertainty/Integration";
import { ResultsPane, BudgetPane, projectResults, type Command, type Issue, type Port,
  type Source, type Target } from "../../../../src/web/ux06/results";
import { address, locate } from "../../../../src/web/ux06/results/source";
import { target } from "../../../../src/web/ux06/results/contract";
import { approved, examplePort, linear, restored, status } from "./fixtures";
import logo from "../../../../src/web/assets/vsz-round.webp?inline";
import "./stand.css";

type Data = { kind:"legacy"; owner:Awaited<ReturnType<typeof linear>> } |
  { kind:"mode"; owner:Awaited<ReturnType<typeof restored>> };
type Case = {name:string; id:number; data:Data};
const root=createRoot(document.getElementById("root")!);
function Stand() {
  const [test,setTest]=useState<Case>(), [error,warn]=useState("");
  const seq=useRef(0);
  async function load(name:string,file?:File) {
    const id=++seq.current;
    warn("");
    try {
      const data:Data = file && file.name!=="UI_DATA.json" ?
        {kind:"mode",owner:await restored(new Uint8Array(await file.arrayBuffer()))} :
        {kind:"legacy",owner:name==="Координаты" ? await approved() :
          await linear(file ? JSON.parse(await file.text()) : undefined,name==="3/4"?3:name==="4/4"?4:0,name==="Совпадения")};
      if(seq.current===id) setTest({name,id,data});
    } catch(e) { if(seq.current===id)warn(String(e)); }
  }
  useLayoutEffect(()=>{void load("Синтетика");},[]);
  return <div className="v6-stand vsz06">
    <header><div><img src={logo} alt="ВСЗ" width={60} height={60}/>Вятский<br/>станкостроительный<br/>завод</div>
      <b>Калькулятор точности позиционирования</b>
      <nav>{Object.entries(tabs).map(([key,t],i)=><span key={key} data-tab={key}>{i+1}. {t}</span>)}</nav>
      <footer>ВСЗ　/　Стенд UX-06.4</footer>
    </header>
    <main><details className="v6-tools"><summary>Стенд　/　{test?.name}　·　выбрать данные</summary>
      {["Синтетика","Совпадения","Координаты","3/4","4/4"].map(x=>
        <button key={x} onClick={()=>void load(x)}>{x}</button>)}
      <label> Открыть UI_DATA.json или example-N.json <input type="file" accept=".json" onChange={e=>{
        const f=e.target.files?.[0]; if(f)void load(f.name,f); e.target.value="";
      }}/></label>
      <p>Только учебные данные в памяти. Рамка, соседние экраны и отклики хранилища служат для проверки переходов.</p>
    </details>
    {error && <p role="alert">{error}</p>}
    {test && <Host key={test.id} {...test}/>}</main>
  </div>;
}

function Host({data,id,name}:Case) {
  const l=data.kind==="legacy"?data.owner:null, mode=data.kind==="mode"?data.owner:null;
  const [owner,setOwner]=useState(l);
  const [ledger,put]=useState<ULedger|undefined>(mode?.trial.uncertainty);
  const [to,jump]=useState<Target>(target("T07")), back=useRef<Target|null>(null);
  const [sel,select]=useState(l?.snapshot.rows[0].stats.positionId??"");
  const [stale,expire]=useState(false),[conflict,hold]=useState(false),[bad,invalid]=useState(false);
  const [note,tell]=useState(""),[event,log]=useState<Command>();
  const rev=useRef(10), live=useRef(true), tab=to.tab;
  useLayoutEffect(()=>()=>{live.current=false;},[]);
  const source:Source|null=stale ? null : owner ? {kind:"legacy",snapshot:owner.snapshot,selected:sel,select} :
    {kind:"mode",trial:mode!.trial,math:mode!.result.math,runId:mode!.result.run.runId};
  const model=source && projectResults(source);
  function route(next:Target) {
    tell("");
    if (next.point && (!model || !locate(model,next.point))) {
      jump(target("T07"));
      tell("Запуск изменился. Пересчитайте ось.");
    } else jump(next);
  }
  useLayoutEffect(()=>{
    if(to.fieldId==="uncertainty"){
      const el=document.querySelector<HTMLDetailsElement>("[data-area=uncertainty]");
      if(el){el.open=true;el.focus();}
    }
  },[to]);
  const stamp="s"+rev.current;
  const key=(mode?"mode/test-b/":"legacy/test-a/")+"open-"+id;
  const valid=()=>live.current && stamp==="s"+rev.current;
  const snapshot=owner?.snapshot??mode?.result??null;
  const u=useUncertainty({
    tab,ledger,version:null,snapshot:stale?null:snapshot,busy:false,
    hold:conflict?"Другая вкладка сохранила запись.":"",blocked:stale?"Пересчитайте ось.":"",
    live:valid,cycle:owner?.record.conditions.fields.cycle,
    fence:async check=>{if(conflict || !check())throw Error("Проверьте сохранённую версию.");},
    project:async(proof,reason,check)=> owner ? legacyBasis(owner,proof,reason,check) :
      {context:await modeUContext(mode!.trial,mode!.result.run,check),legacy:null},
    commit:next=>{if(valid()){rev.current++;put(next);}},
    go:(t,f)=>route(target(t,t==="T07"?"uncertainty":f??null)),
    save:()=>tell("Стенд работает в памяти. Запись в хранилище не выполняется.")
  });
  const problem:Issue={code:"F01",reason:"Коэффициент расширения шкалы",fix:"Проверьте запись 0,,5",target:target("T04","expansion")};
  const issues=bad?[problem]:conflict?[{code:"head",reason:"Конфликт версий",fix:"Сверьте запись",target:target("T01","trials")}]:[];
  const port:Port={...examplePort,branch:data.kind,key,stamp,label:name,blocks:{preview:issues},
    pendingCount:+bad,drafts:bad?[{fieldId:"expansion",raw:"0,,5",issue:problem}]:[],
    statuses:{
      ...examplePort.statuses,calculation:status(stale?"Изменён":"Актуален",stale?["Показание изменилось. Повторите расчёт."]:[]),
      method:status(mode?"Проверить условия":"Не подтверждена",mode?.trial.plan.warnings),
      uncertainty:status(u.label),document:status(issues.length?"Закрыт":owner?documentReadiness(owner.record).filled+"/4 группы":"Профиль без PDF")
    },
    send:async command=>{
      log(command);
      if(!valid() || command.key!==key || command.stamp!==stamp)return {status:"stale",stamp,issues:[]};
      if(command.type==="go"){back.current=command.payload.back;route(command.payload.target);}
      else if(command.type==="return")route(back.current??target("T07"));
      else if(issues.length||stale||command.type==="legacyReport"&&!owner)return {status:"blocked",stamp,issues};
      return {status:"applied",stamp,issues:[]};
    }
  };
  async function changeView(option:keyof NonNullable<typeof l>["record"]["presentation"],value:boolean) {
    if(!owner)return;
    const record=revise(owner.record,"description");
    Object.assign(record.presentation,{[option]:value});
    const s=await prepareReport(record,owner.request,owner.current,owner.planning,valid);
    if(valid()&&s){rev.current++;setOwner({...owner,record,snapshot:s});put(archiveU(ledger));}
  }
  async function download() {
    try {
      const context=owner?await legacyUContext(owner,valid):await modeUContext(mode!.trial,mode!.result.run,valid);
      if(!valid()||issues.length || stale)throw Error("Состояние изменилось");
      const a=document.createElement("a");
      a.download="UContext.json";
      a.href=URL.createObjectURL(new Blob([JSON.stringify(context)],{type:"application/json"}));
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
    } catch(e){if(valid())tell(String(e));}
  }
  const cell=to.cell, i=model?.stats.findIndex(x=>x.positionId===cell?.positionId)??-1;
  const raw=cell && model && i>=0 ? model.reading(i,cell.direction,cell.repeat):null;
  return <div className="v6-body" data-active={tab} data-case={name}>
    {note && <p role="status">{note}</p>}
    {tab==="T07" ? <>
      <ResultsPane port={port} source={source} selection={to.point} assessment={u.output}
        history={<><UHistory ledger={ledger}/>{mode && <div>
          <p>Запуски · {mode.trial.runs.length} · Импорты · {mode.trial.imports.length}</p>
          {mode.trial.runs.map(r=><details key={r.runId}><summary>Только чтение · {r.createdAt}</summary>
            <pre>{JSON.stringify(r,null,2)}</pre></details>)}</div>}</>}
        legacyReport={owner?<div className="v6-scroll"><Report snapshot={owner.snapshot}/></div>:null}/>
      {source && <details className="v6-tools"><summary>Параметры представления и расчётный снимок</summary>
        {owner && <ViewSettings record={owner.record} change={(k,v)=>void changeView(k,v)}/>}
        {!mode?.trial.plan.spec.unlimited && <button disabled={!!issues.length} onClick={()=>void download()}>Скачать расчётный снимок</button>}
      </details>}
    </> : tab==="T04" && (to.fieldId?.startsWith("u/") || !to.fieldId) ?
      <><h1>Сведения для протокола</h1><BudgetPane port={port} form={u.form} field={to.fieldId}/></> :
      <section className="v6-tools"><h2>{tabs[tab]} · проверка адреса</h2>
        {raw && cell && <label>{address(i,cell.direction,cell.repeat)} · страница {Math.floor(i/16)+1}
          <input data-address={address(i,cell.direction,cell.repeat)} autoFocus readOnly value={raw.raw??""}/> {raw.unit}</label>}
        {to.fieldId && <p>{to.fieldId}</p>}
        {bad && <button onClick={()=>{rev.current++;invalid(false);}}>Отменить ошибочный ввод</button>}
        <button data-return onClick={()=>void port.send({type:"return",payload:null,key,stamp})}>Вернуться к результатам</button>
      </section>}
    <details className="v6-tools" data-tools><summary>Испытания стенда · события и отказы</summary>
      <button onClick={()=>{rev.current++;invalid(!bad);}}>F01</button>
      <button onClick={()=>{rev.current++;hold(!conflict);}}>Конфликт</button>
      <button onClick={()=>{rev.current++;expire(true);put(archiveU(ledger));}}>Отозвать запуск</button>
      {mode && <button onClick={async()=>{
        const t={...mode.trial,uncertainty:ledger};
        try {
          const {trial}=await restored(await backupBytes(t));
          tell("Проверено восстановление · "+trial.runs.length+" запуска");
        } catch(e){tell(String(e));}
      }}>Проверить резерв</button>}
      <pre>{JSON.stringify(event,null,2)}</pre>
    </details>
  </div>;
}
root.render(<Stand/>);
