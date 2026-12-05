import { useState } from "react";
import { dateStatus, documentReadiness } from "../reporting/readiness";
import type { AxisInputs } from "../core/axis";
import { hasEnteredObservations } from "../planning/changes";
import { fields, groups, type FieldDefinition, type Group } from "./reportFields";
import { acceptedFor, fieldValue, relevant, type MetadataChange, type RecordAssessment, type TrialRecord } from "./reportRecord";
import type { PlanSession } from "./planModel";

const basicLabels = {
  title: "Название испытания", date: "Дата испытания", model: "Модель станка",
  serial: "Заводской номер", inventory: "Инвентарный номер", notes: "Краткое описание",
};

const answers = { unknown:"Неизвестно", yes:"Да", no:"Нет", na:"Не применяется" };
type Save = (change: MetadataChange) => void;

function MetadataField({ f, record, measured, save, hint, sharedHintId }: {
  f: FieldDefinition; record: TrialRecord; measured: boolean; save: Save; hint?: string; sharedHintId?: string;
}) {
  const raw = fieldValue(record,f), id = "meta-" + f.key;
  const [pending, setPending] = useState("");
  // A native date control displays an empty value for an invalid imported string.
  const invalidDate = f.kind === "date" && dateStatus(raw) === "invalid";
  const localHint = invalidDate ? `В записи указано «${raw}». Выберите существующую календарную дату.` : hint;
  const hintId = localHint ? id + "-error" : sharedHintId;
  const hintText = localHint && <small className="meta-error" id={hintId}>{localHint}</small>;
  const bind = { id, value: raw, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    save({ key:f.key, value:e.target.value }) };
  if (f.identity && measured) {
    const bound = !!raw.trim();
    const identityField = {
      id, value: bound ? raw : pending, readOnly: bound,
      "aria-invalid": hintId ? true : undefined,
      "aria-describedby": hintId ? hintId + " meta-identity-note" : "meta-identity-note",
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setPending(e.target.value),
    };
    return <div className="meta-field">
      <label htmlFor={id}>{f.label}</label>
      {f.kind === "long" ? <textarea {...identityField} rows={2} /> : <input {...identityField} />}
      {hintText}
      {!bound && <button disabled={!pending.trim()} onClick={() => save({key:f.key, value:pending, sameObject:true})}>Записать для этого же объекта</button>}
    </div>;
  }
  return <div className="meta-field">
    <label htmlFor={id}>{f.label}{f.optional && <small> · при наличии</small>}</label>
    {f.kind === "fact" ? <select {...bind}>{Object.entries(answers).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select>
      : f.kind === "unit" ? <select {...bind}><option value="">Выберите единицу</option><option>мм/мин</option><option>м/мин</option></select>
      : f.kind === "long" ? <textarea {...bind} rows={2}/>
      : <input {...bind} aria-invalid={hintId ? true : undefined} aria-describedby={hintId}
          type={f.kind === "time" || f.kind === "date" ? f.kind : "text"}
          inputMode={f.kind === "year" ? "numeric" : ["positive","nonnegative","percent"].includes(f.kind ?? "") ? "decimal" : undefined} />}
    {hintText}
  </div>;
}

export function PlanRecordInfo({ plan, status }: { plan: PlanSession["accepted"]; status: string }) {
  if (!plan) return <p>Принятого плана нет. Действующие координаты берутся из матрицы. Предложение можно проверить и применить в планировщике.</p>;
  const { passport, section, ends, grid, algorithmVersion } = plan.request;
  return <div className="meta-plan">
    <strong>{status}</strong>
    <p>Ход {passport.fullTravelMm} мм · {passport.travelSource || "Источник не указан"} · {passport.travelConfirmed ? "сверен с источником" : "не подтверждён"}.</p>
    <p>Система {passport.frame?.system || "не указана"} · положительное направление {passport.frame?.positiveDirection || "не указано"}.</p>
    <p>Измерительный участок {section.startMm}…{section.endMm} мм. Крайние цели {ends.left.rawMm} и {ends.right.rawMm} мм. Основания — {ends.left.basis || "не указано"} / {ends.right.basis || "не указано"}.</p>
    <p>{grid ? "Сетка · начало " + grid.originMm + " мм, шаг " + grid.stepMm + " мм" : "Сетка станка не указана"}. Алгоритм {algorithmVersion}, условия версии {plan.request.base.conditionsVersion}.</p>
    <p>Реверс слева — {plan.reversal.left.message} Справа — {plan.reversal.right.message}</p>
    <details><summary>Позиции и происхождение ({plan.count})</summary><ul>{plan.positions.map(p =>
      <li key={p.positionId}>{p.positionId} · {p.executableMm ?? p.rawMm} мм · {{manual:"из матрицы",proposed:"предложена", "edited-proposal":"правка инженера"}[p.origin]}</li>)}</ul></details>
  </div>;
}
export function ReportMetadata({ inputs, record, assessment, planning, save, showErrors }: {
  inputs: AxisInputs; record: TrialRecord; assessment: RecordAssessment; planning: PlanSession; save: Save; showErrors: boolean;
}) {
  const plan = acceptedFor(record,inputs,planning);
  const measured = inputs.positions.some(hasEnteredObservations);
  const points = record.conditions.temperatures;
  const missing = showErrors ? documentReadiness(record).missing : [];
  const numberHint = missing.find(group => group.field === "serial")?.hint;
  const numberHintId = numberHint ? "meta-number-error" : undefined;
  function basicField(key: keyof typeof basicLabels) {
    const field = { ...fields.find(f => f.key === key)!, label: basicLabels[key], optional: key === "notes" };
    const number = key === "serial" || key === "inventory";
    return <MetadataField f={field} measured={measured} record={record} save={save}
      hint={number ? undefined : missing.find(group => group.field === key)?.hint}
      sharedHintId={number ? numberHintId : undefined}/>;
  }
  function focusMissing(group: Group, key: string) {
    const section = document.getElementById("meta-group-" + group) as HTMLDetailsElement;
    section.open = true;
    document.getElementById("meta-" + key)?.focus();
  }
  const additional = assessment.missing.filter(m => m.key !== "operator" && !Object.hasOwn(basicLabels, m.key));
  return <><section className="panel metadata" aria-labelledby="basic-metadata">
    <h2 id="basic-metadata">Основные сведения об испытании</h2>
    <p>Для выдачи отчёта укажите название, дату, модель станка и хотя бы один из двух номеров.</p>
    {measured && <p className="field-note" id="meta-identity-note">Есть измерения. Недостающие идентификаторы можно привязать к этому же объекту. Для замены станка, оси, прибора, компонентов системы, источника или знака начните новое испытание.</p>}
    <div className="meta-grid basic-fields">
      {basicField("title")}
      {basicField("date")}
      {basicField("model")}
      <div className="meta-number-group" role="group" aria-label="Номер станка" aria-describedby={numberHintId}>
        {numberHint && <small className="meta-error" id={numberHintId}>{numberHint}</small>}
        {basicField("serial")}
        {basicField("inventory")}
      </div>
      {basicField("notes")}
    </div>
  </section>
  <details className="panel metadata"><summary><strong>Дополнительные реквизиты и условия испытания</strong></summary>
    {!!additional.length && <details className="meta-missing"><summary>Что заполнить или уточнить ({additional.length})</summary>
      <ul>{additional.map(m => <li key={m.key}><button className="plan-link" onClick={() => focusMissing(m.group,m.key)}>{m.label} — {m.reason}</button></li>)}</ul></details>}
    {Object.entries(groups).map(([group,title]) => <details id={"meta-group-" + group} className="meta-group" key={group}>
      <summary>{title}</summary>
      {group === "machine" && <><p>Проверяемая ось <b>{inputs.axis.name || "не указана"}</b> · полный ход {inputs.axis.fullTravelMm || "не указан"}{inputs.axis.fullTravelMm && " мм"}.</p>
        <details><summary>Основания принятого плана</summary><PlanRecordInfo plan={plan} status={assessment.planStatus}/></details>
        {plan && String(planning.serial) !== plan.request.base.conditionsVersion && <p className="hint">Параметры менялись после принятия. В отчёт входит только принятая версия плана.</p>}</>}
      <div className="meta-grid">{fields.filter(f => f.group === group && f.key !== "operator" && !Object.hasOwn(basicLabels, f.key) && relevant(record,f)).map(f =>
        <MetadataField key={f.key} f={f} measured={measured} record={record} save={save}/>)}</div>
      {group === "environment" && <div className="meta-temperatures"><h3>Точки измерения температуры</h3>
        {points.map((p,i) => <fieldset key={p.id}><legend>Точка {i+1}</legend><div className="meta-grid">
          {(["location","start","end"] as const).map(k => <label key={k}>{ {location:"Место измерения",start:"В начале, °C",end:"В конце, °C"}[k] }
            <input id={"meta-"+p.id+"-"+k} inputMode={k === "location" ? "text" : "decimal"} value={p[k]}
              onChange={e => save({ temperatures: points.map(t => t.id === p.id ? {...t,[k]:e.target.value} : t) })} /></label>)}
        </div><button onClick={() => save({temperatures: points.filter(t => t.id !== p.id)})}>Удалить точку {i+1}</button></fieldset>)}
        <button id="meta-temperature-add" onClick={() => {
          const id = crypto.randomUUID();
          save({temperatures:[...points,{id,location:"",start:"",end:""}]});
          requestAnimationFrame(() => document.getElementById("meta-"+id+"-location")?.focus());
        }}>Добавить точку температуры</button></div>}
    </details>)}
  </details></>;
}
