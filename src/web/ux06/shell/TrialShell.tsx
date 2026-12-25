import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import logo from "../../assets/vsz-round.webp?inline";
import { tabs, focusTarget } from "../../ux03gUi/shared";
import type { TabId, UiAction } from "../../ux03gData/boundary";
import { Introduction, Conditions, Standards } from "./Guide";
import { Passport } from "./Passport";
import { Icon } from "./Sketch";
import { passportGate } from "./passport";
import { go, send, type TrialShellProps } from "./port";

type Tool = Extract<UiAction,{type:"tool"}>["name"];
const actions = [
  ["trials","Мои испытания"],["new","Новое испытание"],["continue","Продолжить"],
  ["open","Открыть файл или резерв"],["transfer","Скачать копию"],["history","История"],
  ["example","Учебный пример"],
] as const;
const statuses = {calculation:"Расчёт",method:"Методика",uncertainty:"Неопределённость U",document:"Документ",conformity:"Соответствие"};
function arrows(e:KeyboardEvent<HTMLElement>) {
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-tab]"));
  const i = items.indexOf(e.target as HTMLButtonElement);
  const idx:Record<string,number> = {ArrowDown:i+1,ArrowRight:i+1,ArrowUp:i-1,ArrowLeft:i-1,Home:0,End:items.length-1};
  if (i >= 0 && Object.hasOwn(idx,e.key)) {
    e.preventDefault();
    items[(idx[e.key]+items.length)%items.length].focus();
  }
}
export function TrialShell(props:TrialShellProps) {
  return <Shell key={props.port.key} {...props}/>;
}
function Shell(ui:TrialShellProps) {
  const {active,focusId,view,port,slots,onAction} = ui;
  const panel = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [section,setSection] = useState<"tabs"|"tools"|"status">("tabs");
  const id = useId();
  const issues = passportGate(view,port.drafts).errors;
  const first = issues.find(i => i.code !== "pending");
  const dirty = !!port.drafts.length || !!port.pendingCount;
  const state = issues.length ? "Правки не сохранены" : dirty ? "Есть несохранённые правки" : view.saveLabel;
  const [localAttempt,retryFocus] = useState(0);
  function save() {
    // Fallback for a standalone shell without an owner-provided attempt counter.
    if (active==="T04" && focusId && issues[0]?.target.fieldId===focusId) retryFocus(v=>v+1);
    void send(port,{type:"save",payload:null});
  }
  const name = port.label || view.title || "Новое испытание";
  function open(next:typeof section) {
    setSection(next);
    const dialog=menu.current;
    if (dialog && !dialog.open) dialog.showModal();
    if (next==="tabs" && next===section) dialog?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  }
  function close() { if (menu.current?.open) menu.current.close(); }
  function tool(name:Tool) { close(); onAction({type:"tool",name}); }
  useLayoutEffect(() => {
    const el = panel.current!;
    if (focusId && (active === "T04" || focusTarget(el,focusId))) return;
    el.focus({preventScroll:true});
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView?.({block:"start"});
  },[active,focusId]);
  useLayoutEffect(() => {
    const dialog = menu.current;
    if (dialog?.open) (dialog.querySelector<HTMLElement>('[aria-current="page"]') ?? dialog.querySelector("button"))?.focus();
  },[section]);
  const nav = <nav aria-label="Разделы" onKeyDown={arrows}>
    {(Object.keys(tabs) as TabId[]).map((tab,i) =>
      <button key={tab} data-tab={tab} aria-current={active === tab ? "page" : undefined}
        onClick={() => { close(); onAction({type:"go",tab}); }}>
        <Icon tab={tab}/><span>{i+1}. {tabs[tab]}</span>
      </button>)}
  </nav>;
  const result = active === "T01" ? <Introduction {...ui}/> : active === "T02" ? <Standards {...ui}/> :
    active === "T03" ? <Conditions {...ui}/> : active === "T04" ? <Passport ui={ui} localAttempt={localAttempt}/> :
      <div className="g5-slot">{slots[active]}</div>;
  return <div className="vsz06 vsz06-shell">
    <aside className="s6-side g5-menu">
      <div className="s6-brand"><img src={logo} alt="ВСЗ"/>Вятский станкостроительный завод</div>
      <strong>Калькулятор точности позиционирования</strong>{nav}
      <small>ВСЗ　/　Точность<br/>позиционирования</small>
    </aside>
    <div className="s6-body">
      <div className="s6-top g5-top">
        <button className="s6-mobile" aria-label="Показать разделы" onClick={() => open("tabs")}><img src={logo} alt="ВСЗ"/>☰　{Number(active.slice(1))} / 7</button>
        <button className="s6-title" aria-label="Действия с испытанием" onClick={() => open("tools")}>
          <b title={name}>{name}</b><span>Ось {view.axis || "—"} ﹀</span></button>
        <button className="s6-state" onClick={() => open("status")}>{first ? "Не сохранено" : dirty ? "Черновик" : state} <Icon tab="T04"/></button>
        <button className="s6-pill" onClick={() => open("tools")}>{view.training ? "Учебный пример" : port.branch === "mode" ? "Расширенная запись" : "Обычная запись"}　⋯</button>
      </div>
      <div className="g5-panel s6-stack" ref={panel} tabIndex={-1} aria-labelledby={id}>
        <div><div className="s6-kicker">Раздел {active.slice(1)}</div><h1 id={id}>{tabs[active]}</h1>
          {active === "T01" && <p>Проверка точности и повторяемости позиционирования одной оси станка с ЧПУ.</p>}</div>
        {ui.notice}
        {ui.canReturn && <button className="s6-link" onClick={() => send(port,{type:"return",payload:null})}>← Вернуться к источнику</button>}
        {first && active !== "T04" && <div className="s6-card s6-warning">
          <b>Черновик не сохранён. {first.reason}. {first.fix}</b>
          <p>Документ недоступен. Независимый расчёт относится к проверенным данным. Версия — {view.revision}.</p>
          <button className="s6-link" onClick={() => go(port,"T04",first.target.fieldId)}>Исправить →</button>
        </div>}
        {result}
        <div className="s6-foot s6-between"><small>ВСЗ　·　{view.training ? "Учебные данные" : "Демонстрационный расчёт"}　·　{state}</small>
          <div className="s6-row"><button className="s6-link" onClick={() => tool("trials")}>Мои испытания</button>
            <button className="s6-link" onClick={() => open("tools")}>Действия</button>
            <button className="s6-link" disabled={port.busy} onClick={save}>Сохранить</button></div>
        </div>
      </div>
    </div>
    <dialog ref={menu} aria-label="Меню испытания" className="s6-dialog">
      <div className="s6-between"><h2>{section==="tabs" ? "Разделы" : name}</h2>
        <button className="s6-link" onClick={close}>Закрыть</button></div>
      {section==="tabs" ? nav : section==="tools" ? <>
        <p>{view.editionLabel} · {state}</p>
        <button className="s6-btn primary" disabled={port.busy} onClick={() => {close(); save();}}>Сохранить испытание</button>
        {actions.map(([name,title]) => <button className="s6-btn" key={name} onClick={() => tool(name)}>{title}</button>)}
        <button className="s6-btn" onClick={() => open("status")}>Состояние испытания</button>
        <div className="s6-external" onClick={close}>{ui.extraTools}</div>
      </> : <>
        <p>{view.editionLabel} · {state}</p>
        {(Object.keys(statuses) as (keyof typeof statuses)[]).map(k => <div key={k}>
          <h3>{statuses[k]} · {k==="document" && issues.length ? "Исправьте ввод" : port.statuses[k].label}</h3>
          {port.statuses[k].reasons.map((reason,i) => <p key={i}>{reason}</p>)}
          <button className="s6-link" onClick={() => {close(); void go(port,k==="document" || k==="uncertainty" ? "T04" : k==="method" ? "T03" : "T07",
            k==="uncertainty" ? "budget" : k==="document" ? first?.target.fieldId : null);}}>Перейти →</button>
        </div>)}
      </>}
    </dialog>

  </div>;
}
