import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { FieldView, FormEdit, GroupId, RepeaterView } from "../../ux03gData/boundary";
import { groupOrder } from "../../ux03gData/schema";
import { focusTarget } from "../../ux03gUi/shared";
import { activeFields, passportGate } from "./passport";
import { go, send, type TrialShellProps, type Port } from "./port";

const groups = {
  general:["Станок","Испытание и станок"], instruments:["Приборы","Измерительная установка"],
  corrections:["Коррекции","Коррекции и компенсации"], regime:["Режим","Режим испытания"],
  environment:["Среда","Условия среды"],
};
function Field({f,port}: {f: FieldView; port: Port}) {
  const uid = useId();
  const draft = port.drafts.find(d => d.fieldId === f.id);
  const text = draft?.raw ?? f.raw;
  const issue = draft?.issue;
  const error = issue?.fix ?? (!draft && f.error);
  const pick = useRef<string|null>(null);
  function commit() {
    if (draft && !f.readOnly && !port.busy)
      void send(port,{type:"commitField",payload:{fieldId:f.id,raw:text}});
  }
  // Commit choices after the host has installed the current revision in its layout effect.
  useEffect(() => {
    if (pick.current !== null && draft?.raw === pick.current) {
      pick.current = null;
      commit();
    }
  });
  function cancel() { void send(port,{type:"cancelField",payload:{fieldId:f.id}}); }
  if (f.kind === "link") return <div className="s6-field" data-ux-target={f.id} tabIndex={-1}>
    {f.label}<button className="s6-link" onClick={() => go(port,f.target ?? "T05")}>{text || "К плану"} →</button>
  </div>;
  const common = {
    id:uid, value:text, "data-ux-target":f.id, disabled:port.busy,
    "aria-invalid":!!error,"aria-describedby":error ? uid+"-error" : undefined,
    onChange:(e:React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      const raw = e.currentTarget.value;
      if (f.kind === "choice") pick.current = raw;
      void send(port,{type:"draftField",payload:{fieldId:f.id,raw}});
    },
    onBlur:(e:React.FocusEvent<HTMLElement>) => {
      if (e.relatedTarget?.getAttribute("data-cancel") !== f.id && f.kind !== "choice" && !draft?.issue) commit();
    },
    onKeyDown:(e:React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape" && draft) { e.preventDefault(); e.stopPropagation(); cancel(); }
      if (e.key === "Enter" && f.kind !== "long" && f.kind !== "choice") { e.preventDefault(); commit(); }
    },
  };
  const placeholder = f.kind === "date" ? "ГГГГ-ММ-ДД" : f.kind === "time" ? "ЧЧ:ММ" : f.id === "year" ? "2020" : undefined;
  return <div className={"s6-field"+(f.id === "title" || f.kind === "long" ? " wide" : "")}>
    <label htmlFor={uid}>{f.label}{f.unit && !f.label.includes(f.unit) ? ", "+f.unit : ""}{f.readOnly && " · закреплено"}</label>
    {f.kind === "choice" && !f.readOnly ? <select {...common}>
      {!f.options?.some(o => o.value === text) && <option value={text}>{text || "Не указано"}</option>}
      {f.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select> : f.kind === "long" ? <textarea {...common} rows={2} readOnly={f.readOnly}/> :
      <input {...common} readOnly={f.readOnly} value={f.kind === "choice" ? f.options?.find(o => o.value === text)?.label ?? text : text}
        inputMode={f.kind === "decimal" ? "decimal" : f.id === "year" ? "numeric" : "text"} placeholder={placeholder}/>}
    {f.hint && <small>{f.hint}</small>}
    {error && <span id={uid+"-error"} className="s6-error">{error}{f.readOnly && " Создайте отдельную запись."}</span>}
    {draft?.issue && <div className="s6-row">
      {draft.issue && <button className="s6-link" onClick={commit}>Проверить снова</button>}
      <button className="s6-link" data-cancel={f.id} onMouseDown={e => e.preventDefault()} onClick={cancel}>Отменить правку</button>
    </div>}
  </div>;
}

function Table({t,port,form}: {t:RepeaterView;port:Port;form:(edit:FormEdit)=>void}) {
  const extra = t.id.startsWith("custom-");
  const add = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const id = t.rows.at(-1)?.fields[0]?.id;
    if (add.current && id && root.current) focusTarget(root.current,id);
    add.current = false;
  },[t.rows.length]);
  return <div className="s6-table" ref={root} data-ux-target={t.id} tabIndex={-1}>
    <h3>{t.label}</h3>
    {t.rows.map((row,i) => {
      const move = (beforeId:string|null) => send(port,{type:"moveRow",payload:{repeaterId:t.id,rowId:row.id,beforeId}});
      const dirty = row.fields.some(f => port.drafts.some(d => d.fieldId === f.id));
      return <fieldset key={row.id}><legend>{row.label}</legend>
        <div className="s6-fields">{row.fields.map(f => <Field key={f.id} f={f} port={port}/>)}</div>
        <div className="s6-row">
          {extra && <>
            <button className="s6-link" disabled={port.busy || !i} onClick={() => move(t.rows[i-1].id)}>↑ Выше</button>
            <button className="s6-link" disabled={port.busy || i === t.rows.length-1}
              onClick={() => move(t.rows[i+2]?.id ?? null)}>↓ Ниже</button>
          </>}
          <button className="s6-link" disabled={dirty || port.busy || row.fields.some(f => f.readOnly)}
            onClick={() => form({type:"removeRow",repeaterId:t.id,rowId:row.id})}>Удалить строку</button>
          {dirty && <small>Перед удалением завершите ввод или отмените правку.</small>}
        </div>
      </fieldset>;
    })}
    <button className="s6-btn" disabled={port.busy} onClick={() => {
      add.current = true; form({type:"addRow",repeaterId:t.id});
    }}>+ {t.addLabel}</button>
  </div>;
}

// The owner increments only on explicit requests. Draft, stamp and timer
// changes must never steal focus. No change to Port, Command or ShellProps.
export const PassportFocusAttempt = createContext<number | null>(null);

export function Passport({ui,localAttempt=0}:{ui:TrialShellProps;localAttempt?:number}) {
  const attempt = useContext(PassportFocusAttempt) ?? localAttempt;
  const {view,port,focusId,onAction,supplement} = ui;
  const {errors,missing} = passportGate(view,port.drafts);
  const root = useRef<HTMLDivElement>(null);
  const [group,setGroup] = useState<GroupId>("general");
  const [jump,setJump] = useState<{id:string}|null>(null);
  const [absent,setAbsent] = useState(false);
  function show(id:string) {
    const g = view.fields.find(f => f.id === id && f.visible)?.groupId ??
      view.repeaters.find(t => t.id === id || t.rows.some(r => r.fields.some(f => f.id === id)))?.groupId;
    if (g) setGroup(g);
    setJump({id});
  }
  useLayoutEffect(() => { if (focusId) show(focusId); },[focusId,attempt]);
  useLayoutEffect(() => {
    if (!jump || !root.current) return;
    const ok = focusTarget(root.current,jump.id);
    setAbsent(!ok);
    if (!ok && jump.id.startsWith("u/")) focusTarget(root.current,"budget");
    setJump(null);
  },[jump]);
  const fields = view.fields.filter(f => f.visible && f.groupId === group);
  const form = (edit:FormEdit) => onAction({type:"form",command:{trialId:view.trialId,revision:view.revision,edit}});
  const render = (items:FieldView[]) => <div className="s6-fields">{items.map(f => <Field f={f} port={port} key={f.id}/>)}</div>;
  const lists = view.repeaters.filter(t => t.groupId === group);
  const fixed = port.branch === "mode" && activeFields(view).every(f => f.readOnly);
  const protectedObject = activeFields(view).some(f => f.readOnly);
  const extra = lists.find(t => t.id.startsWith("custom-"));
  const hidden = port.drafts.filter(d => !activeFields(view).some(f => f.id === d.fieldId));
  const issues = errors.filter(e => e.code !== "pending");
  return <div ref={root} className="s6-stack">
    <section className="s6-card s6-row">
      <strong className="s6-score">{4-missing.length}/4</strong>
      <div><h2>Реквизиты документа</h2>
        <p>{missing.length ? "Для предварительного отчёта дополните сведения. Расчёт доступен независимо от оформления." :
          "Основные реквизиты заполнены. Методика и неопределённость проверяются отдельно."}</p>
        {!!missing.length && !fixed && <div className="s6-row">{missing.map(m =>
          <button className="s6-link" key={m.group} onClick={() => show(m.fieldId)}>{view.fields.find(f=>f.id===m.fieldId)?.label ?? m.message}</button>)}</div>}
        {ui.documentNote && <p>{ui.documentNote}</p>}
        {ui.attemptedTrialId === view.trialId && !!missing.length && <p role="alert">{missing.map(m => m.message).join(" · ")}</p>}
      </div>
    </section>
    {!!issues.length && <section className="s6-card s6-warning" role="alert">
      <b>Исправьте данные перед сохранением и просмотром документа</b>
      {issues.map(i => <div key={i.target.fieldId}><button className="s6-link" onClick={() => show(i.target.fieldId!)}>
        {i.reason}. {i.fix}</button></div>)}
    </section>}
    {absent && <p role="alert">Адрес недоступен в текущей записи. Сверьте условие или выберите другую строку.</p>}
    {!!hidden.length && <p>В памяти остались правки скрытых полей ({hidden.length}). Они не войдут в запись. Включите условие, чтобы проверить их.</p>}
    <section className="s6-card">
      <div className="s6-groups" role="group" aria-label="Группы сведений">{groupOrder.map(g =>
        <button key={g} aria-pressed={group === g} onClick={() => setGroup(g)}>{groups[g][0]}</button>)}</div>
      {(protectedObject || port.branch === "mode") && <div className="s6-note s6-between">
        <span>{fixed ? "Паспорт закреплён за планом. Изменения возможны в новом испытании." :
          port.branch === "mode" ? "Проверьте паспорт до принятия плана. После принятия все 15 полей будут закреплены." :
          "Станок, измерительная цепь и коррекции закреплены. Дополнение пустых полей требует подтверждения того же объекта."}</span>
        <button className="s6-link" onClick={() => onAction({type:"tool",name:"new"})}>Новая запись</button>
      </div>}
      <div className="s6-between"><h2>{groups[group][1]}</h2>{group==="general" && <small>Из двух номеров достаточно одного</small>}</div>
      <div key={group}>
        {group==="general" ? <>
          {render(fields.filter(f => f.requiredGroup))}
          {["Оборудование и контролёр","Оформление и время"].map((title,i) => {
            const subset = fields.filter(f => !f.requiredGroup && Number(!!f.secondary || f.id === "notes") === i);
            return !!subset.length && <details key={title}><summary>{title}</summary>{render(subset)}</details>;
          })}
        </> : render(fields)}
        {lists.filter(t => t!==extra).map(t => <Table key={t.id} t={t} port={port} form={form}/>)}
        {extra && <details><summary>Дополнительные поля</summary><Table t={extra} port={port} form={form}/></details>}
      </div>
    </section>
    <details className="s6-card"><summary data-ux-target="budget">Бюджет неопределённости U · {port.statuses.uncertainty.label}</summary>
      {!port.blocks.budget?.length && port.statuses.uncertainty.reasons.map((text,i) => <p key={i}>{text}</p>)}
      {port.blocks.budget?.map((i,j) => <p key={j}>{i.reason}. {i.fix}</p>)}
      <div className="s6-external">{supplement ?? <p>Для бюджета нужен действующий расчёт и доступный метод.</p>}</div>
    </details>
    <section className="s6-card s6-between"><div><b>Ось {view.axis || "—"} · {view.editionLabel}</b>
      <p>ФИО контролёра в четыре группы не входит.</p></div>
      <button className="s6-btn primary" onClick={() => go(port,"T05")}>К целевым позициям</button>
    </section>
  </div>;
}
