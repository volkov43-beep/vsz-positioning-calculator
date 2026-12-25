import type { Port } from "./ux06/measure/contract";
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import type { AxisInputs } from "../core/axis";
import type { Address, Direction } from "../core/diagnostics";
import type { PositionInput } from "../core/contracts";
import { diagnosticAddress, directionText, directions, fieldId, travelEntry } from "./model";

import { hasEnteredObservations } from "../planning/changes";
import type { PlanEdits } from "./ux03gPlan/edits";
import type { PositionEditBlock } from "./planModel";
import { classify, inspectInputs, type Diagnostic, type Field } from "./inputValidation";

const desktopPageSize = 256;
const repeats = [1, 2, 3, 4, 5] as const;

type CellProps<T extends string | null> = Omit<ComponentProps<"input">, "value" | "onChange" | "onFocus"> & {
  status: Field;
  reveal: boolean;
  anchored?:boolean;
  bufferCoordinate?: boolean;
  coordinateDraft?: { raw?: string; set(raw: string | null): void };
  setEditing: (id?: string) => void;
  value: T;
  onValueChange: (raw: T | string) => void;
  unitCaption?: string;
};

function MeasurementCell<T extends string | null>({ status, reveal, setEditing, value, onValueChange, onKeyDown, unitCaption, anchored, bufferCoordinate = false, coordinateDraft, ...props }: CellProps<T>) {
  const before = useRef(value);
  const [standalone, setStandalone] = useState<string | null>(null);
  const buffer = coordinateDraft ? coordinateDraft.raw ?? null : standalone;
  const setBuffer = coordinateDraft?.set ?? setStandalone;
  const { id } = status;
  const { state, message } = bufferCoordinate && buffer !== null ? classify(buffer, "mm", true) : status;

  function finishCoordinate(commit = true) {
    if (bufferCoordinate && buffer !== null) {
      if (commit && coordinateDraft && state !== "valid-numeric") return;
      if (commit && buffer !== value) onValueChange(buffer);
      setBuffer(null);
    }
    setEditing(undefined);
  }
  const rejected = state === "numeric-rejected";
  const invalid = state === "invalid-format" || (state === "empty" && reveal);
  const note = invalid || rejected || state === "editing";
  const describedBy = [note && id + "-note", props["aria-describedby"]].filter(Boolean).join(" ");
  return (
    <span className="measurement-cell" data-state={state} data-protected={bufferCoordinate || undefined}>
      <input
        {...props}
        id={id}
        type="text"
        aria-required="true"
        aria-invalid={invalid || rejected}
        data-diagnostic={rejected || undefined}
        aria-describedby={describedBy || undefined}
        value={(bufferCoordinate ? buffer ?? value : value) ?? ""}
        onFocus={() => { before.current = value; }}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (bufferCoordinate && buffer !== null && next instanceof Element && next.closest("[data-excel-action]")) return;
          const trialAction = next instanceof Element && next.closest("[data-trial-action]");
          if (coordinateDraft && trialAction) return;
          finishCoordinate(!trialAction);
        }}
        onChange={(event) => {
          if (bufferCoordinate) setBuffer(event.currentTarget.value !== value ? event.currentTarget.value : null);
          else {
            setEditing(id);
            onValueChange(event.currentTarget.value);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            setEditing(undefined);
            if (bufferCoordinate) { setBuffer(null); }
            else if (before.current !== value) onValueChange(before.current);
          } else {
            if (event.key === "Enter") {
              finishCoordinate();
              before.current = value;
            }
            onKeyDown?.(event);
          }
        }}
      />
      {(anchored ?? bufferCoordinate) && <small className="protected-label">Цель закреплена</small>}
      {unitCaption && <span className="source-unit" aria-hidden="true">{unitCaption}</span>}
      {note && <small id={id + "-note"} className="cell-note">
        {state !== "editing" && <span aria-hidden="true">⚠ </span>}
        {state === "invalid-format" && <span className="short-format">Формат числа</span>}
        <span className="full-reason">{message}</span>
      </small>}
    </span>
  );
}

function ProtectionNotice({ block, go }: { block: PositionEditBlock; go?: () => void }) {
  return <div className="field-note protection-notice">
    <p role="alert" id="position-block-message"><strong>{block.positionId}.</strong>{" "}
      {block.reason === "remove"
        ? "Позиция содержит введённые измерения. Удаление заблокировано, поскольку восстановление исходной версии пока не поддерживается."
        : block.reason === "historical"
          ? "Эта цель уже есть в истории испытания. Для другой координаты удалите пустую строку и добавьте новую позицию. Ей будет присвоен новый ID."
          : "Исходная координата сохранена. При введённых измерениях можно изменить только написание того же значения в мм. Проверьте изменение цели в планировщике."}
    </p>
    {block.reason !== "historical" &&
      <button onClick={go ?? (() => document.getElementById("plan-propose")?.focus())}>К планировщику позиций</button>}
  </div>;
}

const coordinateLabel = { empty: "нет", editing: "ввод", "valid-numeric": "есть", "invalid-format": "ошибка", "numeric-rejected": "отказ" };

interface Props {
  port?:Port;
  planOnly?: boolean;
  observations?: ReactNode;
  lockedTargets?: ReadonlySet<string>;
  goToPlan?: () => void;
  onReading?: (row: PositionInput, direction: Direction, repeat: number, raw: string | null) => void;
  planner?: ReactNode;
  edits?: PlanEdits;
  bindMissingAxis?: (name: string) => void;
  inputs: AxisInputs;
  mobile: boolean;
  selected: string;
  select: (id: string) => void;
  change: (inputs: AxisInputs) => void;
  add: () => void;
  remove: (positionId: string) => void;
  positionBlock?: PositionEditBlock | null;
  historicalIds?: ReadonlySet<string>;
  issue?: Diagnostic | null;
  focusInput: (address: Address) => void;
  blocked: () => void;
  check: () => void;
  run: () => void;
  stale: boolean;
  busy: boolean;
}
export function Editor({
  port, planner, edits, planOnly, observations, lockedTargets, goToPlan, onReading,
  bindMissingAxis,
  inputs,
  mobile,
  selected,
  select,
  change,
  add,
  remove,
  positionBlock,
  historicalIds,
  issue,
  focusInput,
  blocked,
  check,
  run,
  stale,
  busy,
}: Props) {
  const rows = inputs.positions;
  const [unboundName, setUnboundName] = useState("");
  const targetSection = useRef<HTMLDetailsElement>(null);
  const pendingPosition = port && edits?.firstPosition;
  useLayoutEffect(() => {
    // Reveal unfinished edits on return, but keep the cursor visible after Escape.
    if (pendingPosition !== undefined && targetSection.current) targetSection.current.open = true;
  }, [pendingPosition]);
  const axisBound = rows.some(hasEnteredObservations) || !!lockedTargets?.size;
  const [editing, setEditing] = useState<string>();
  const [decimalKeys, setDecimalKeys] = useState(true);
  const [reviewed, setReviewed] = useState(false);
  const lastProblem = useRef("");
  const review = useMemo(() => inspectInputs(inputs, editing, issue), [inputs, editing, issue]);
  const { fields, problems, counts, hasMmObservations } = review;
  const error = issue?.field;

  function visit(field: Field) {
    lastProblem.current = field.id;
    setReviewed(true);
    focusInput(field.address);
  }
  function nextProblem() {
    const index = problems.findIndex((item) => item.id === lastProblem.current);
    visit(problems[(index + 1) % problems.length]);
  }
  function submit(action: () => void) {
    setEditing(undefined);
    setReviewed(true);
    // Commit a trailing separator or an unfinished exponent before checking readiness.
    const settled = editing ? inspectInputs(inputs, undefined, issue) : review;
    if (settled.problems.some((f) => f.state === "empty" || f.state === "invalid-format")) {
      blocked();
      visit(settled.problems[0]);
    } else {
      action();
    }
  }
  const travel = useMemo(() => travelEntry(inputs.axis.fullTravelMm), [inputs.axis.fullTravelMm]);
  const selectedIndex = Math.max(0, rows.findIndex(row => row.positionId === selected));
  const p = rows[selectedIndex];
  const firstVisible = Math.floor(selectedIndex / desktopPageSize) * desktopPageSize;
  const paged = !mobile && rows.length > desktopPageSize;
  const visibleRows = paged ? rows.slice(firstVisible, firstVisible + desktopPageSize) : rows;
  function focusAcrossPage(event: KeyboardEvent<HTMLInputElement>, index: number, field: "raw" | "targetMm") {
    const next = rows[index];
    if (!next) return;
    event.preventDefault();
    select(next.positionId);
    const id = field === "raw" ? fieldId(next.positionId, "raw", "down", 5) : fieldId(next.positionId, "targetMm");
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }
  function edit(id: string, transform: (old: PositionInput) => PositionInput) {
    change({ ...inputs, positions: rows.map((row) => (row.positionId === id ? transform(row) : row)) });
  }
  function coordinateNotice(row: PositionInput) {
    return positionBlock?.positionId === row.positionId && positionBlock.reason !== "remove";
  }
  function coordinate(row: PositionInput) {
    const id = fieldId(row.positionId, "targetMm");
    const protectedTarget = !port && edits?.raw(row.positionId) !== undefined || hasEnteredObservations(row) || lockedTargets?.has(row.positionId) || historicalIds?.has(row.positionId);
    return (
      <MeasurementCell
        inputMode={mobile && decimalKeys ? "decimal" : "text"}
        status={fields.get(id)!}
        reveal={reviewed}
        setEditing={setEditing}
        data-ux-target={port?"target/"+row.positionId:undefined}
        anchored={protectedTarget}
        bufferCoordinate={protectedTarget || !!(port && edits)}
        coordinateDraft={edits && (protectedTarget || !!port) ? {
          raw: edits.raw(row.positionId), set: raw => edits.coordinate(row.positionId,raw),
        } : undefined}
        aria-describedby={coordinateNotice(row) ? "position-block-message coordinate-protection" : protectedTarget ? "coordinate-protection" : undefined}
        aria-label={row.positionId + " координата, мм"}
        value={row.targetMm}
        onKeyDown={e => {
          if (!planOnly && paged && e.shiftKey && e.key === "Tab" && row === visibleRows[0])
            focusAcrossPage(e, firstVisible - 1, "raw");
        }}
        placeholder="мм"
        onValueChange={(targetMm) => edit(row.positionId, (old) => ({ ...old, targetMm }))}
      />
    );
  }
  function move(e: KeyboardEvent<HTMLInputElement>, row: PositionInput, d: Direction, repeat: number) {
    if (paged && e.key === "Tab" && !e.shiftKey && d === "down" && repeat === 5 && row === visibleRows.at(-1)) {
      focusAcrossPage(e, firstVisible + visibleRows.length, "targetMm");
      return;
    }
    const i = rows.findIndex((r) => r.positionId === row.positionId);
    let dest = i,
      col = (d === "up" ? 0 : 5) + repeat - 1;
    if (e.key === "Enter") col += e.shiftKey ? -1 : 1;
    else if (e.altKey && e.key === "ArrowDown") dest++;
    else if (e.altKey && e.key === "ArrowUp") dest--;
    else return;
    if (col === 10) {
      dest++;
      col = 0;
    }
    if (col < 0) {
      dest--;
      col = 9;
    }
    if (!rows[dest]) return;
    e.preventDefault();
    select(rows[dest].positionId);
    const id = fieldId(rows[dest].positionId, "raw", col < 5 ? "up" : "down", (col % 5) + 1);
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }
  function cell(row: PositionInput, d: Direction, repeat: number) {
    const obs = row.observations[d].find((o) => o.repeat === repeat)!;
    const reviewSeries = error?.positionId === row.positionId && error.direction === d && error.repeat === undefined;
    const id = fieldId(row.positionId, "raw", d, repeat);
    return (
      <MeasurementCell
        aria-label={row.positionId + " " + d + " повтор " + repeat + ", " + (obs.sourceUnit === "mm" ? "мм" : "мкм")}
        unitCaption={hasMmObservations ? (obs.sourceUnit === "mm" ? "мм" : "мкм") : undefined}
        inputMode={mobile && decimalKeys ? "decimal" : "text"}
        status={fields.get(id)!}
        reveal={reviewed}
        setEditing={setEditing}
        data-review-series={reviewSeries || undefined}
        aria-describedby={reviewSeries ? "series-note" : undefined}
        autoComplete="off"
        spellCheck={false}
        value={obs.raw}
        placeholder="—"
        onKeyDown={(e) => move(e, row, d, repeat)}
        onValueChange={(raw) => onReading ? onReading(row, d, repeat, raw) :
          edit(row.positionId, (old) => ({
            ...old,
            observations: {
              ...old.observations,
              [d]: old.observations[d].map((o) => (o.repeat === repeat ? { ...o, raw } : o)),
            },
          }))
        }
      />
    );
  }
  const axisSettings = <section className="panel params">
        <div className="section-title">
          <h2>Параметры оси</h2>
          <span>Линейная ось</span>
        </div>
        <div className="form-row">
          <label>
            <span>Ось <b className="required-mark" aria-hidden="true">*</b></span>
            <input
              id="axis" data-ux-target="axis"
              aria-label="Ось"
              readOnly={axisBound && !!inputs.axis.name.trim()}
              aria-required="true"
              aria-invalid={reviewed && fields.has("axis")}
              aria-describedby={axisBound ? "axis-bound" : reviewed && fields.has("axis") ? "axis-note" : undefined}
              value={axisBound && !inputs.axis.name.trim() ? unboundName : inputs.axis.name}
              onChange={(e) => axisBound ? setUnboundName(e.target.value) : change({ ...inputs, axis: { ...inputs.axis, name: e.target.value } })}
            />
            {axisBound && <small id="axis-bound">{inputs.axis.name.trim() ? "Измерения закреплены за этой осью. Для смены оси начните новое испытание." : "Укажите обозначение той оси, на которой сняты эти измерения."}</small>}
            {reviewed && fields.has("axis") && <small id="axis-note">⚠ Укажите обозначение оси.</small>}
          </label>
          {axisBound && !inputs.axis.name.trim() && <button disabled={!unboundName.trim()}
            onClick={() => bindMissingAxis?.(unboundName)}>Связать измерения с этой осью</button>}
          <div className="travel-field">
            <label>
              Полный ход, мм
              <input
                id="fullTravelMm" data-ux-target="travel"
                aria-invalid={travel.state === "invalid" || travel.state === "nonpositive"}
                aria-describedby={travel.hint ? "travel-purpose travel-hint" : "travel-purpose"}
                value={inputs.axis.fullTravelMm ?? ""}
                onChange={(e) => change({ ...inputs, axis: { ...inputs.axis, fullTravelMm: e.target.value } })}
              />
            </label>
            <small id="travel-purpose">Для проверки применимости методики</small>
          </div>
        </div>
        {travel.hint && (
          <p className="hint" id="travel-hint">
            {travel.state !== "missing" && <span aria-hidden="true">⚠ </span>}{travel.hint}{" "}
            Предварительный расчёт доступен при полном наборе наблюдений.
          </p>
        )}
      </section>;
  const foldAxis = port && planOnly;
  const axisProblem = !inputs.axis.name.trim() || travel.state==="invalid" || travel.state==="nonpositive";
  return (
    <>
      {foldAxis ? <details className="panel m-fold" open={port.plan!=="saved" || axisProblem}>
        <summary>Параметры оси · {inputs.axis.name || "укажите ось"} · {inputs.axis.fullTravelMm || "—"} мм</summary>
        {axisSettings}
      </details> : (!port || !inputs.axis.name.trim()) && axisSettings}
      {planner}
      {(planOnly || observations) && <details className="panel" ref={targetSection} open={!!(planOnly && (!port || port.plan!=="saved")) ||
        !rows.length || rows.some(row=>!row.targetMm.trim()) || !!positionBlock}>
        <summary id={planOnly ? "positions" : "edit-targets"} tabIndex={0} data-ux-target="targets">Цели вручную, мм</summary>
        <p id="coordinate-protection">Измеренные цели защищены. Enter завершает ввод числа, Escape отменяет правку этого поля. Незавершённый ввод остаётся в памяти до закрытия окна.</p>
        {port && edits?.firstPosition!==undefined && <button className="m-link" onClick={()=>{
          const id=edits.firstPosition!;
          select(id);
          requestAnimationFrame(()=>document.getElementById(fieldId(id,"targetMm"))?.focus());
        }}>Вернуться к правке · {edits.firstPosition}</button>}
        <div className="target-list">{visibleRows.map(row => <div key={row.positionId}>
          <b>{row.positionId}</b> {coordinate(row)}
          <button disabled={edits?.raw(row.positionId) !== undefined} onClick={() => remove(row.positionId)}>Удалить {row.positionId}</button>
          {positionBlock?.positionId === row.positionId && <ProtectionNotice block={positionBlock} go={planOnly?undefined:goToPlan}/>}
        </div>)}</div>
        <div className="actions">
          {paged && <><button disabled={!firstVisible} onClick={() => select(rows[firstVisible - 1].positionId)}>Назад</button>
            <button disabled={firstVisible + desktopPageSize >= rows.length}
              onClick={() => select(rows[firstVisible + desktopPageSize].positionId)}>Далее</button></>}
          <button onClick={add}>Добавить позицию</button>
        </div>
      </details>}
      {!planOnly && (observations ?? <section className="panel">
        <div className="section-title">
          <h2 id="positions" tabIndex={-1}>Измеренные отклонения</h2>
        </div>
        <div className="entry-counts">
          <strong>Корректно: {counts.valid} из {10 * rows.length} · Ошибки: {counts.format} · Пустые: {counts.empty}</strong>
          {counts.editing > 0 && <span>В процессе ввода: {counts.editing}</span>}
          {counts.rejected > 0 && <span>Численный отказ: {counts.rejected}</span>}
          <span>Координаты: {review.coordinates} из {rows.length} корректных</span>
        </div>
        {problems.length === 0 && !issue && <p className="hint">Все обязательные поля заполнены. Можно проверить данные и запустить расчёт.</p>}
        <p className="entry-guide">Укажите координату каждой позиции в мм и по пять измеренных отклонений для каждого направления {hasMmObservations ? "в единицах, указанных у ячейки" : "в мкм"}.
          Допускаются положительные и отрицательные значения, запятая или точка. Ноль является измерением, пустая ячейка — пропуском.</p>
        <p className="hint">Допустима научная запись, например <code>1e-12</code> (10<sup>−12</sup>).</p>
        <p className="hint" id="coordinate-protection">Сначала укажите координату. Для измеренной или исторической позиции можно исправить написание той же координаты. Enter или переход в другое поле завершает правку. Escape отменяет правку. Сохранение использует последнюю принятую координату. Для замены исторической цели удалите строку после очистки измерений и добавьте новую позицию.</p>
        <ul className="field-key" aria-label="Обозначения полей">
          <li><b className="key-required" aria-hidden="true">*</b> Обязательно для расчёта</li>
          <li><b className="key-service" aria-hidden="true">ID</b> Служебные данные</li>
          <li><b className="key-error" aria-hidden="true">!</b> Ошибка ввода</li>
        </ul>
        <div className="tools">
          <label>
            Позиция
            <select value={p?.positionId ?? ""} onChange={(e) => select(e.target.value)}>
              {rows.map((r) => {
                const stats = review.positions.get(r.positionId)!;
                return <option key={r.positionId} value={r.positionId}>
                  {r.positionId} · {stats.valid}/10 · координата: {coordinateLabel[stats.coordinate]}
                  {stats.errors > 0 && " · ошибок: " + stats.errors}
                  {error?.positionId === r.positionId && !error.repeat && error.direction && " · проверить серию"}
                </option>;
              })}
            </select>
          </label>
          {mobile && <label>Клавиатура
            <select value={decimalKeys ? "decimal" : "text"} onChange={(e) => setDecimalKeys(e.target.value === "decimal")}>
              <option value="decimal">Цифровая</option>
              <option value="text">Полная (± и экспонента)</option>
            </select>
          </label>}
          <button onClick={add}>Добавить позицию</button>
          <button disabled={!p} onClick={() => p && remove(p.positionId)}
            aria-describedby={positionBlock?.reason === "remove" && positionBlock.positionId === p?.positionId
              ? "position-block-message" : p && hasEnteredObservations(p) ? "coordinate-protection" : undefined}>
            Удалить {p?.positionId ?? "позицию"}
          </button>
        </div>
        {positionBlock?.reason === "remove" && <ProtectionNotice block={positionBlock} go={goToPlan} />}
        {problems.length > 0 && <div className="validation-tools">
          <button onClick={nextProblem}>К следующему незаполненному или ошибочному полю</button>
          {reviewed && <details>
            <summary>Замечания ({problems.length})</summary>
            <ul>{problems.map((item) => <li key={item.id}>
              <button onClick={() => visit(item)}>{diagnosticAddress(item.address)} — {item.message}</button>
            </li>)}</ul>
          </details>}
        </div>}
        {error?.direction && error.repeat === undefined && (
          <p id="series-note" className="field-note"><span aria-hidden="true">⚠ </span>Проверьте пять исходных наблюдений серии {diagnosticAddress(error)}.</p>
        )}
        {paged && <div className="local-actions" aria-label="Страницы матрицы">
          <button disabled={!firstVisible} onClick={() => select(rows[firstVisible - desktopPageSize].positionId)}>Предыдущие позиции</button>
          <span>Позиции {firstVisible + 1}–{firstVisible + visibleRows.length} из {rows.length}</span>
          <button disabled={firstVisible + visibleRows.length >= rows.length}
            onClick={() => select(rows[firstVisible + desktopPageSize].positionId)}>Следующие позиции</button>
        </div>}
        {mobile ? (
          p && (
            <div className="mobile-pos" key={p.positionId}>
              {error?.positionId === p.positionId && (
                <p className="error">
                  <span aria-hidden="true">⚠ </span>{diagnosticAddress(error)}{" "}
                  · {issue?.message}
                </p>
              )}
              <label>
                <span><span className="position-id">{p.positionId}</span> Координата, мм <b className="required-mark" aria-hidden="true">*</b></span>
                {coordinate(p)}
              </label>
              {positionBlock && coordinateNotice(p) && <ProtectionNotice block={positionBlock} go={goToPlan} />}
              {directions.map((d) => (
                <fieldset key={d}>
                  <legend>{directionText[d]} · отклонения{hasMmObservations ? "" : ", мкм"} <b className="required-mark" aria-hidden="true">*</b></legend>
                  {repeats.map((repeat) => (
                    <label key={repeat}>
                      Повтор {repeat}
                      {cell(p, d, repeat)}
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          )
        ) : (
          <div className="table-wrap">
            <table className="matrix">
              <caption className="sr">Измерения оси, отклонения {hasMmObservations ? "в исходных единицах" : "в мкм"}</caption>
              <thead>
                <tr>
                  <th rowSpan={2}>ID</th>
                  <th rowSpan={2}>Координата, мм <b className="required-mark" aria-hidden="true">*</b></th>
                  {directions.map((d) => (
                    <th key={d} scope="colgroup" colSpan={5}>
                      {directionText[d]} · {hasMmObservations ? "отклонения" : "мкм"} <b className="required-mark" aria-hidden="true">*</b>
                    </th>
                  ))}
                </tr>
                <tr>
                  {directions.flatMap((d) =>
                    repeats.map((n) => (
                      <th key={d + n} scope="col">
                        {n}
                      </th>
                    )),
                  )}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <Fragment key={row.positionId}>
                    <tr data-selected={row.positionId === selected}
                      onFocusCapture={() => select(row.positionId)}>
                      <th scope="row">
                        <span className="position-id">{row.positionId}</span>
                        <small className="row-count" aria-label="Корректные измерения">{review.positions.get(row.positionId)!.valid}/10</small>
                      </th>
                      <td>{coordinate(row)}</td>
                      {directions.flatMap((d) =>
                        repeats.map((repeat) => <td key={d + repeat}>{cell(row, d, repeat)}</td>),
                      )}
                    </tr>
                    {positionBlock && coordinateNotice(row) && <tr><td colSpan={12}><ProtectionNotice block={positionBlock} go={goToPlan} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint">
          Tab и Enter переходят между полями. Escape отменяет правку ячейки. Alt + ↑ / ↓ меняет позицию в том же столбце.
        </p>
        <div className="actions">
          <button onClick={() => submit(check)}>Проверить</button>
          <button className="primary" onClick={() => submit(run)} disabled={busy}>
            {busy ? "Выполняется расчёт…" : stale ? "Пересчитать" : "Рассчитать"}
          </button>
        </div>
      </section>)}
    </>
  );
}
