import { Matrix } from "../ux06/measure/Matrix";
import type { Port, Cell } from "../ux06/measure/contract";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { convert, directions, pair, arrow } from "../../excel/horizontal/plan";
import { fieldId } from "../model";
import { protocolOf, type FormContext } from "../ux03gData";
import { addressKey, planReady } from "./projection";
import "./measurements.css";

const repeats = [1,2,3,4,5];
interface Props {
  port?:Port; selection?:Cell|null;
  context: FormContext;
  setValue(index:number,direction:"up"|"down",repeat:number,raw:string|null): void;
  check(message?:string): void;
  run(): void;
  save(): void;
  migrate(): void;
  busy: boolean;
}

export function Grid({ port, selection, context, setValue, check, run, save, migrate, busy }: Props) {
  const { record, request:{inputs}, planning } = context;
  const p = protocolOf(record), mode = p.entryMode;
  const achieved = mode === "achieved", rows = inputs.positions;
  const [reviewed, review] = useState(false);
  const [focus, setFocus] = useState("");
  const initial = useRef<string|null>(null);
  const ready = planReady(record,inputs,planning);
  const cells = useMemo(() => {
    const coords = new Map(p.coordinates.map(c=>[addressKey(c),c]));
    return repeats.flatMap(repeat => rows.flatMap(({positionId, targetMm, observations},index) =>
      directions.map((direction,d) => {
        const value = achieved ? coords.get(addressKey({positionId,direction,repeat})) :
          observations[direction].find(o=>o.repeat===repeat);
        const raw = value?.raw ?? null;
        const unit = achieved || value?.sourceUnit==="mm" ? "mm" : "um";
        const address = pair(index)[d]+(3+repeat);
        const id = fieldId(positionId,"raw",direction,repeat);
        let problem = "", deviation: string|null = null;
        if (!targetMm.trim()) problem = "Укажите цель на вкладке 5";
        else if (raw === null || raw === "") problem = "Пропуск";
        else try { deviation = convert(mode!,unit,raw,targetMm); }
        catch (e) { problem = e instanceof Error ? e.message : "Проверьте число и цель"; }
        return { index,direction,repeat,address,id,raw,unit:unit==="mm"?"мм":"мкм",deviation,problem,targetMm };
      })));
  },[p.coordinates,rows,achieved,mode]);
  if (!mode) return <p className="panel">Выберите вид ввода для начала измерений.</p>;
  const problems = cells.filter(c=>c.problem), gaps = problems.filter(c=>c.problem==="Пропуск");
  const active = cells.find(c=>c.id===focus);
  const mixed = !achieved && cells.some(c=>c.unit==="мм");
  function visit(index:number) {
    const cell = cells[index];
    if (cell) {
      const input=document.getElementById(cell.id) as HTMLInputElement | null;
      if (input?.disabled && !cell.targetMm.trim()) {
        const target = document.getElementById(fieldId(rows[cell.index].positionId,"targetMm"));
        const section = target?.closest("details");
        if (section) section.open=true;
        target?.focus();
      } else input?.focus();
    }
  }
  function move(e:KeyboardEvent<HTMLInputElement>, i:number) {
    const cell = cells[i];
    if (e.nativeEvent.isComposing) return;
    if (e.key==="Escape") {
      e.preventDefault();
      if (initial.current!==cell.raw) setValue(cell.index,cell.direction,cell.repeat,initial.current);
      return;
    }
    const step = e.key==="Enter" ? (e.shiftKey?-1:1) :
      e.altKey ? ({ ArrowLeft:-1, ArrowRight:1, ArrowUp:-rows.length*2, ArrowDown:rows.length*2 } as Record<string,number>)[e.key] : 0;
    if (step && cells[i+step]) { e.preventDefault(); visit(i+step); }
  }
  function submit(calculate:boolean) {
    review(true);
    if (problems.length) visit(cells.indexOf(problems[0]));
    if (calculate && !problems.length) run();
    else check();
  }
  if (port) return <Matrix port={port} selection={selection} repeats={5} sides={2} targetUnit="мм"
    heading={achieved?"Достигнутые координаты, мм":mixed && cells.every(c=>c.unit==="мм")?"Отклонения, мм":
      mixed?"Отклонения · единицы у полей":"Отклонения, мкм"}
    detail={<><p>Ось {inputs.axis.name} · {planning.frame?.system || "Система не указана"} · плюс {planning.frame?.positiveDirection || "не указан"} · 5+5</p>
      {achieved && ready && !p.projection && p.coordinates.length>0 &&
        <button onClick={migrate}>Проверить и преобразовать сохранённые координаты</button>}</>}
    cells={cells.map(c=>({...c,positionId:rows[c.index].positionId,target:c.targetMm,locked:!c.targetMm.trim() || achieved && !ready}))}
    blocked={achieved && !ready?"Для достигнутых координат примите актуальный план на вкладке 5.":undefined}
    target={c=>visit(cells.findIndex(v=>v.id===c.id))}
    change={(c,raw)=>setValue(c.index,c.direction,c.repeat,raw)} save={save} run={run} check={check}/>;
  return <section className="panel g7">
    <h2 id="positions" tabIndex={-1}>{achieved?"Достигнутые позиции, мм":mixed?"Отклонения · единицы у полей":"Отклонения, мкм"}</h2>
    <p>Синие поля для ввода. Пустая ячейка означает пропуск. Ноль и отрицательные числа допустимы.</p>
    {ready && <p>Ось {inputs.axis.name} · {planning.frame?.system} · положительное направление — {planning.frame?.positiveDirection}.</p>}
    {achieved && !ready && <p role="alert">Примите актуальный план на вкладке 5. Сохраняйте исходные координаты в той же системе отсчёта.</p>}
    {achieved && ready && !p.projection && p.coordinates.length>0 &&
      <button onClick={migrate}>Проверить и преобразовать сохранённые координаты</button>}
    <div className="g7-tools">
      <strong aria-live="polite">Заполнено верно {cells.length-problems.length} из {cells.length}</strong>
      <span>Пропуски {gaps.length} · Ошибки {problems.length-gaps.length}</span>
      {!!rows.length && <label>К позиции
        <select value={active?.index ?? 0} onChange={e=>visit(2*Number(e.target.value))}>
          {rows.map((r,i)=><option key={r.positionId} value={i}>{i+1} · {r.targetMm || "—"} мм</option>)}
        </select></label>}
      {!!problems.length && <button onClick={()=>{
        review(true);
        const current = active ? cells.indexOf(active) : -1;
        const next = cells.find((c,i)=>i>current && c.problem) ?? problems[0];
        visit(cells.indexOf(next));
      }}>К следующей ошибке или пропуску</button>}
    </div>
    <div className="g7-scroll" tabIndex={0} role="region" aria-label="Таблица измерений с горизонтальной прокруткой">
      <table className="g7-grid">
        <thead><tr><th rowSpan={2} scope="col">Подход</th>
          {rows.map((r,i)=><th key={r.positionId} scope="colgroup" colSpan={2} title={r.positionId}>
            № {i+1}<br/>{r.targetMm || "—"} мм</th>)}</tr>
          <tr>{rows.map((r,i)=>directions.map((dir,d)=><th key={r.positionId+dir} scope="col">
            {arrow[dir]} · {pair(i)[d]}</th>))}</tr>
        </thead>
        <tbody>{repeats.map(repeat=><tr key={repeat}><th scope="row">{repeat}</th>
          {cells.slice((repeat-1)*rows.length*2,repeat*rows.length*2).map((v,k)=>{
            const index=(repeat-1)*rows.length*2+k;
            const error = !!v.problem && (reviewed || v.problem!=="Пропуск" && !!v.raw);
            return <td key={v.id}><input id={v.id} data-cell={v.address} type="text" inputMode="decimal"
              value={v.raw ?? ""} disabled={!v.targetMm.trim() || achieved && !ready}
              aria-label={v.address+" · цель "+v.targetMm+" мм "+arrow[v.direction]+" · подход "+repeat+", "+v.unit}
              aria-invalid={error} aria-describedby={active===v?"g7-detail":undefined}
              onFocus={e=>{ initial.current=v.raw; setFocus(v.id); e.target.scrollIntoView?.({block:"nearest",inline:"nearest"}); }}
              onKeyDown={e=>move(e,index)}
              onChange={e=>setValue(v.index,v.direction,repeat,e.target.value)}/>
              {mixed && <small>{v.unit}</small>}</td>;
          })}</tr>)}</tbody>
      </table>
    </div>
    <div className="g7-detail" id="g7-detail" role="status">
      {active ? <><b>{active.address} · № {active.index+1} {arrow[active.direction]} · подход {active.repeat}</b> · {
        active.problem || "Отклонение "+active.deviation+" мкм"}</> :
        "Tab или Enter — следующее поле. Alt и стрелки — по таблице. Escape — отменить правку."}
    </div>
    {reviewed && problems.length>0 && <p className="error">Проверьте {problems[0].address} · {problems[0].problem}. Можно сохранить черновик.</p>}
    <div className="actions">
      <button onClick={()=>submit(false)}>Проверить</button>
      <button onClick={save}>Сохранить {problems.length ? "черновик" : "измерения"}</button>
      <button className="primary" onClick={()=>submit(true)} disabled={busy}>{busy ? "Выполняется расчёт…" : context.stale ? "Пересчитать" : "Рассчитать"}</button>
    </div>
  </section>;
}
