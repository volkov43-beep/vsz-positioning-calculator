import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import type { FieldView, FormEdit, GroupId, RepeaterView, UiProps } from "../ux03gData/boundary";
import { focusTarget, Go, Readiness, tabs } from "./shared";

export type ProtocolProps = UiProps & {
  /** Set by the owner after an attempted document action. Clear when replacing a trial. */
  attemptedTrialId?: string;
  documentNote?: string;
};

const names: Record<GroupId, string> = {
  general: "Испытание и станок", instruments: "Измерительная установка",
  corrections: "Коррекции и компенсации", regime: "Режим испытания", environment: "Условия среды",
};
const groups = Object.keys(names) as GroupId[];

function send({ view, onAction }: UiProps, edit: FormEdit) {
  onAction({ type: "form", command: { trialId: view.trialId, revision: view.revision, edit } });
}
function attempted(ui: ProtocolProps) {
  return ui.attemptedTrialId === ui.view.trialId;
}
function errorFor(ui: ProtocolProps, field: FieldView) {
  if (field.requiredGroup && !attempted(ui) && !field.raw) return undefined;
  return field.error || (attempted(ui)
    ? ui.view.missing.find(item => item.group === field.requiredGroup)?.message
    : undefined);
}

export function MissingFields({ jump, ...ui }: ProtocolProps & { jump?: (id: string) => void }) {
  if (!attempted(ui) || !ui.view.missing.length) return null;
  return <div role="alert" className="g5-alert">
    <strong>Заполните обязательные поля</strong>
    <ul>{ui.view.missing.map(({ group, fieldId, message }) => <li key={group}>
      <button type="button" className="g5-link" onClick={() => jump
        ? jump(fieldId) : ui.onAction({ type: "go", tab: "T04", fieldId })}>{message}</button>
    </li>)}</ul>
  </div>;
}

type FieldProps = { ui: ProtocolProps; field: FieldView; pairErrorId?: string };

function Field({ ui, field: f, pairErrorId }: FieldProps) {
  const uid = useId();
  const message = errorFor(ui, f);
  const choice = f.options?.find(o => o.value === f.raw);
  const hint = f.hint || (f.kind === "date" ? "ГГГГ-ММ-ДД" : f.kind === "time" ? "ЧЧ:ММ" : "");
  const label = <>{f.label}{f.unit && ", " + f.unit}
    {f.requiredGroup && f.requiredGroup !== "serial" && " *"}
  </>;
  const common = {
    id: uid, "data-ux-target": f.id, "aria-invalid": message ? true : undefined,
    "aria-describedby": [hint && uid + "-hint", message && (pairErrorId || uid + "-error")]
      .filter(Boolean).join(" ") || undefined,
  };
  const control = {
    ...common, value: f.readOnly && choice ? choice.label : f.raw,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      if (!f.readOnly) send(ui, { type: "edit", fieldId: f.id, raw: event.target.value });
    },
  };
  return <div className="g5-field" data-kind={f.kind}>
    {f.kind === "link" && f.target
      ? <button type="button" className="g5-link" {...common}
          onClick={() => ui.onAction({ type: "go", tab: f.target!, fieldId: f.id })}>
          {label}{f.raw && " · " + f.raw} → {tabs[f.target]}
        </button>
      : <>
        <label htmlFor={uid}>{label}</label>
        {f.kind === "long" ? <textarea {...control} readOnly={f.readOnly} rows={3} />
          : f.kind === "choice" && !f.readOnly ? <select {...control}>
            {!choice && <option value={f.raw}>{f.raw || "Выберите"}</option>}
            {f.options?.map(o => <option value={o.value} key={o.value}>{o.label}</option>)}
          </select>
          : <input {...control} type="text" readOnly={f.readOnly || f.kind === "link"}
              inputMode={f.kind === "decimal" ? "decimal" : "text"} />}
      </>}
    {hint && <span id={uid + "-hint"} className="g5-note">{hint}</span>}
    {message && !pairErrorId && <span id={uid + "-error"} className="g5-error">{message}</span>}
  </div>;
}

type FieldsProps = { ui: ProtocolProps; fields: readonly FieldView[] };

function FieldGrid({ ui, fields }: FieldsProps) {
  const id = useId();
  const pair = fields.filter(f => f.requiredGroup === "serial");
  const adjacent = pair.length < 2 || fields.indexOf(pair[1]) === fields.indexOf(pair[0]) + 1;
  const caption = <>Заводской или инвентарный номер * <span>Достаточно одного</span></>;
  const shared = attempted(ui) && ui.view.missing.find(m => m.group === "serial");
  return <div className="g5-fields">
    {fields.map(f => {
      if (f.requiredGroup !== "serial") return <Field ui={ui} field={f} key={f.id} />;
      // Keep the order of the model even if it puts another field between the two numbers.
      if (!adjacent) return <Fragment key={f.id}>
        {f === pair[0] && <div className="g5-pair-caption">{caption}</div>}
        <Field ui={ui} field={f} pairErrorId={shared && !f.error ? id : undefined} />
        {f === pair.at(-1) && shared && <div className="g5-error g5-pair-caption" id={id}>{shared.message}</div>}
      </Fragment>;
      if (f !== pair[0]) return null;
      return <fieldset key={f.id} className="g5-pair">
        <legend>{caption}</legend>
        <div className="g5-fields">{pair.map(item => <Field key={item.id} field={item} ui={ui}
          pairErrorId={shared && !item.error ? id : undefined} />)}</div>
        {shared && <div className="g5-error" id={id}>{shared.message}</div>}
      </fieldset>;
    })}
  </div>;
}

function Fields({ ui, fields }: FieldsProps) {
  const primary = fields.filter(f => f.visible && (!f.secondary || f.requiredGroup));
  const extra = fields.filter(f => f.visible && f.secondary && !f.requiredGroup);
  return <>
    {!!primary.length && <FieldGrid ui={ui} fields={primary} />}
    {!!extra.length && <details className="g5-extra">
      <summary>Дополнительные поля</summary>
      <FieldGrid ui={ui} fields={extra} />
    </details>}
  </>;
}

function Repeater({ ui, list }: { ui: ProtocolProps; list: RepeaterView }) {
  const [confirm, setConfirm] = useState<string>();
  const cancelTarget = useRef<string | undefined>(undefined);
  const add = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const prior = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    if (!confirm && cancelTarget.current) {
      focusTarget(root.current!, cancelTarget.current);
      cancelTarget.current = undefined;
    }
    if (!prior.current) return;
    const row = list.rows.find(r => !prior.current!.has(r.id));
    if (!row) return;
    prior.current = null;
    const first = row.fields.find(f => f.visible && !f.readOnly);
    if (first) focusTarget(root.current!, first.id);
  }, [list.rows, confirm]);

  function remove(rowId: string) {
    setConfirm(undefined);
    add.current?.focus();
    send(ui, { type: "removeRow", repeaterId: list.id, rowId });
  }
  return <div ref={root} className="g5-repeat">
    <h3>{list.label}</h3>
    {list.rows.map(row => <fieldset className="g5-row" key={row.id}>
      <legend>{row.label}</legend>
      <Fields fields={row.fields} ui={ui} />
      {confirm === row.id ? <div className="g5-confirm">
        <strong>Удалить строку с введёнными данными?</strong>
        <button type="button" autoFocus onClick={() => {
          cancelTarget.current = "remove:" + row.id;
          setConfirm(undefined);
        }}>Отмена</button>
        <button type="button" onClick={() => remove(row.id)}>Подтвердить удаление</button>
      </div> : <button type="button" className="g5-link" data-ux-target={"remove:" + row.id}
        aria-label={"Удалить строку · " + row.label}
        onClick={() => row.fields.some(f => f.raw !== "") ? setConfirm(row.id) : remove(row.id)}>
        Удалить строку
      </button>}
    </fieldset>)}
    <button type="button" data-ux-target={"add:" + list.id} ref={add} onClick={() => {
      prior.current = new Set(list.rows.map(r => r.id));
      send(ui, { type: "addRow", repeaterId: list.id });
    }}>+ {list.addLabel}</button>
  </div>;
}

function Group({ ui, group }: { ui: ProtocolProps; group: GroupId }) {
  const fields = ui.view.fields.filter(f => f.groupId === group);
  const lists = ui.view.repeaters.filter(r => r.groupId === group);
  const body = <>
    <Fields ui={ui} fields={fields} />
    {lists.map(list => <Repeater ui={ui} list={list} key={list.id} />)}
    {!fields.some(f => f.visible) && !lists.length && <p>Для этой группы нет доступных полей.</p>}
  </>;
  const label = <><b>0{groups.indexOf(group) + 1}</b> {names[group]}</>;
  return group === "general"
    ? <section className="g5-card g5-block"><h2>{label}</h2>{body}</section>
    : <details className="g5-card g5-block"><summary>{label}</summary>{body}</details>;
}

export function ProtocolFields(ui: ProtocolProps) {
  const { view } = ui;
  const root = useRef<HTMLDivElement>(null);
  const jump = (id: string) => { focusTarget(root.current!, id); };
  const issues = [...view.fields, ...view.repeaters.flatMap(r => r.rows.flatMap(row => row.fields))]
    .filter(f => f.visible && f.error && errorFor(ui, f) && !(attempted(ui) &&
      view.missing.some(m => m.group === f.requiredGroup)));
  return <div ref={root}>
    <div className="g5-heading">
      <h1>Сведения для протокола</h1>
      <span className="g5-badge" data-status={!view.missing.length ? "confirmed" : "unknown"}
        role="status">Заполнено {4 - view.missing.length}/4 групп</span>
    </div>
    <p className="g5-lead">{ui.documentNote ?? "Для расчёта сведения можно пропустить. Для PDF и печати заполните группы со звёздочкой."}</p>
    <MissingFields {...ui} jump={jump} />
    {!!issues.length && <div className="g5-alert" aria-live="polite">
      <strong>Проверьте значения</strong>
      <ul>{issues.map(f => <li key={f.id}>
        <button type="button" className="g5-link" onClick={() => jump(f.id)}>{f.label} — {f.error}</button>
      </li>)}</ul>
    </div>}
    <div className="g5-columns g5-form">
      <Group group="general" ui={ui} />
      <div className="g5-more">
        <h2>Дополнительные сведения</h2>
        {groups.slice(1).map(group => <Group group={group} ui={ui} key={group} />)}
      </div>
    </div>
    <div className="g5-actions">
      {view.missing.length > 0 && <button type="button" className="g5-link"
        onClick={() => jump(view.missing[0].fieldId)}>К первому пропуску</button>}
      <button type="button" onClick={() => ui.onAction({ type: "tool", name: "save" })}>Сохранить</button>
      <Go ui={ui} to="T06">К измерениям</Go>
      {ui.canReturn
        ? <button type="button" className="g5-primary" onClick={() => ui.onAction({ type: "return" })}>
            Вернуться после исправления</button>
        : <Go ui={ui} to="T05" primary>К целевым позициям</Go>}
    </div>
    <details className="g5-card g5-status">
      <summary>Расчёт, методика, неопределённость и документ</summary>
      <Readiness view={view} />
    </details>
  </div>;
}
