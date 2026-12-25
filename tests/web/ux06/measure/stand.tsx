import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import logo from "../../../../src/web/assets/vsz-round.webp";
import { tabs } from "../../../../src/web/ux03gUi/shared";
import "../../../../src/web/style.css";
import "../../../../src/web/planner.css";
import "../../../../src/web/storage.css";
import "../../../../src/web/ux03gModes/modes.css";
import type { Cell, Command, Port, Target } from "../../../../src/web/ux06/measure";
import { Legacy } from "./legacy";
import { Extended } from "./mode";
import "./stand.css";

const params=new URLSearchParams(location.search);
export const entry=params.get("entry")==="achieved"?"achieved":"deviation";
export const profile=params.get("profile")||"legacy";
type Tab="T05"|"T06"|"T07";
type Local = Pick<Port,"branch"|"plan"|"stamp"|"key"|"blocks"|"pendingCount"|"busy"|"label">;
type Slots={port:Port;tab:Tab;cell:Cell|null;result:()=>void};
export function Frame({state,cellAt,message,children}:{state:Local;cellAt:()=>Cell|null;message:string;children:(s:Slots)=>ReactNode}) {
  const [tab,open]=useState<Tab>(params.has("grid")?"T06":"T05");
  const [cell,select]=useState<Cell|null>(null);
  const back=useRef<Target|null>(null);
  const [focus,setFocus]=useState("");
  const current=useRef(state); current.current=state;
  useLayoutEffect(()=>{
    if (focus) {
      const el=Array.from(document.querySelectorAll<HTMLElement>("[data-ux-target]")).find(e=>e.dataset.uxTarget===focus);
      const box=el?.closest("details"); if (box) box.open=true;
      el?.focus(); setFocus("");
    }
  },[focus,tab]);
  function go(next:Tab) { select(null); open(next); window.scrollTo(0,0); }
  const send:Port["send"]=async(cmd:Command)=>{
    const {key,stamp}=current.current;
    if (key!==cmd.key || stamp!==cmd.stamp) return {status:"stale",stamp,issues:[{code:"revision",reason:"Данные изменились",
      fix:"Сверьте текущую версию",target:{tab:"T05",fieldId:null,cell:null,point:null}}]};
    if (cmd.type==="go") {
      const {target}=cmd.payload;
      if (target.tab!=="T05" && target.tab!=="T06") return {status:"blocked",stamp,issues:[]};
      back.current=cmd.payload.back; go(target.tab); select(target.cell); setFocus(target.fieldId??"");
    } else if (cmd.type==="return" && back.current?.point) {
      go("T07"); setFocus("point");
    } else return {status:"blocked",stamp,issues:[]};
    return {status:"applied",stamp,issues:[]};
  };
  const status={label:"Вне стенда",reasons:[]};
  const port:Port={...state,drafts:[],statuses:{calculation:status,method:status,document:status,uncertainty:status,conformity:status},send};
  const target=cellAt();
  function jump() {
    if (!target) return;
    void send({key:port.key,stamp:port.stamp,type:"go",payload:{
      target:{tab:"T06",cell:target,fieldId:null,point:null},
      back:{tab:"T07",cell:null,fieldId:null,point:{...target,metric:"raw",series:state.branch==="mode"?"raw-up":"rawDown",
        runId:state.branch==="mode"?"run-mode":"run-7"}}}});
  }
  return <div className="stand vsz06">
    <aside><div><img alt="ВСЗ" src={logo}/>Вятский<br/>станкостроительный<br/>завод</div>
      <h2>Калькулятор точности позиционирования</h2>
      <nav>{Object.entries(tabs).map(([id,name],i)=><button key={id} data-tab={id}
        aria-current={tab===id?"page":undefined} disabled={i<4 || state.busy}
        onClick={()=>go(id as Tab)}>{i+1}. {name}</button>)}</nav></aside>
    <main><div className="stand-top">Стенд ВСЗ · Синтетические данные <span>UX-06.3</span></div>
      {message && <p role="status" data-message="">{message}</p>}
      {tab==="T07"?<section><h1>Оценка результатов</h1><p>Заглушка соседнего раздела. Проверка перехода к источнику.</p>
        <button data-ux-target="point" disabled={!target} onClick={jump}>Перейти к отсчёту</button></section>:
        children({port,tab,cell,result:()=>go("T07")})}
      <footer>Разделы 1–4 недоступны на стенде. Раздел 7 проверяет только адрес возврата.</footer>
    </main>
  </div>;
}
createRoot(document.getElementById("root")!).render(profile==="legacy"?<Legacy/>:<Extended/>);
