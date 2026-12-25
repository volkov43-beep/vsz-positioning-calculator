import { createContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { destination, go, type Cell, type Port } from "./contract";
import "./measure.css";

export const CellSelection = createContext<Cell|null>(null);
const states = {empty:"План не принят",proposed:"Проверьте предложение",accepted:"План принят в памяти",
  saved:"План сохранён",stale:"План требует проверки"};

function Head({port,plan}:{port:Port;plan:boolean}) {
  const blocks = [port.blocks.save,plan?port.blocks.blank:port.blocks.compare,
    ...(plan?[]:[port.blocks.applyImport,port.blocks.run])].flatMap(v=>v??[]);
  const unique = new Map(blocks.map(v=>[JSON.stringify([v.code,v.target]),v]));
  return <>
    <header className="m-head">
      <div><small>РАЗДЕЛ 0{plan?5:6}</small><h1 tabIndex={-1}>{plan?"Целевые позиции":"Измерения"}</h1>
        <div>{port.label} · {port.branch==="mode"?"Расширенный профиль":"Линейная ось · 5+5"}</div></div>
      <div role="status"><b>{states[port.plan]}</b>{!!port.pendingCount && <div>Незавершённых правок — {port.pendingCount}</div>}</div>
    </header>
    {unique.size>0 && <div className="m-warning" role="status">{Array.from(unique,([key,v])=>
      <div key={key}>{v.reason} <button type="button" className="m-link" onClick={()=>void go(port,v.target)}>{v.fix}</button></div>)}</div>}
  </>;
}
type Common = {port:Port; exchange:ReactNode; controls:ReactNode};
export type PlanProps = Common & {basis:ReactNode; planner:ReactNode; editor:ReactNode};
export type MeasurementProps = Common & {grid:ReactNode; selection:Cell|null};

export function PlanPane({port,basis,planner,editor,exchange,controls}:PlanProps) {
  const legacy=port.branch==="legacy";
  const modePlan=!legacy && (port.plan==="accepted" || port.plan==="saved");
  const previous=useRef(port.plan);
  const pane=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    if (modePlan && previous.current==="proposed") {
      pane.current?.querySelector("h1")?.focus();
      pane.current?.scrollIntoView?.({block:"start"});
    }
    previous.current=port.plan;
  },[port.plan,modePlan]);
  const actions=<div className={legacy?"m-actions":"m-bar"}>{controls}
    <button className={port.plan==="saved" && !port.pendingCount?"primary":""}
      onClick={()=>void go(port,destination("T06"))}>К измерениям →</button>
  </div>;
  return <section className="vsz06-measure" ref={pane} data-step="T05" key={port.key}>
    <Head port={port} plan/>
    {legacy && <div className="m-access">{exchange}{actions}</div>}
    {modePlan && <>{actions}{exchange}</>}
    {legacy && basis ?
      <details className="panel m-fold" open={port.plan!=="saved"}>
        <summary>Редакция и вид ввода</summary>{basis}
      </details> : basis}
    {planner}{editor}
    {!legacy && !modePlan && <>{actions}{exchange}</>}
  </section>;
}
export function MeasurementPane({port,grid,exchange,controls,selection}:MeasurementProps) {
  return <section className="vsz06-measure" data-step="T06" key={port.key}>
    <Head port={port} plan={false}/>
    <div className="m-bar">
      <button className="m-link" onClick={()=>void go(port,destination("T05"))}>← К плану</button>
      {selection && <button onClick={()=>void port.send({type:"return",key:port.key,stamp:port.stamp,payload:null})}>Вернуться к источнику</button>}
      {controls}
    </div>
    {exchange}
    <CellSelection.Provider value={selection}>{grid}</CellSelection.Provider>
    {!grid && <p className="m-warning">Проверьте и примите план в разделе 5, чтобы открыть таблицу.</p>}
  </section>;
}
