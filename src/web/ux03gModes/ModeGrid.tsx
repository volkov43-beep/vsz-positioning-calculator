import { Matrix } from "../ux06/measure/Matrix";
import type { Port, Cell } from "../ux06/measure/contract";
import { useState } from "react";
import { pair } from "../../excel/horizontal/plan";
import { validateCell } from "../../core/ux03gModes/math";
import { directions, type ModeTrial } from "../../storage/modeTrial";
import { unitText } from "./ModePlanForm";

export type Side = "down" | "up";
const arrow = {down:"↓",up:"↑"};
const pageSize = 16;
export const address = (i:number,d:Side,j:number) => pair(i)[d==="down" ? 0 : 1]+(4+j);
export function cellProblem(trial:ModeTrial,i:number,raw:string) {
  if (!raw.trim()) return "Введите измерение";
  try { validateCell(trial.plan,trial.plan.positions[i],raw); }
  catch (e) { return e instanceof Error ? e.message : "Проверьте значение"; }
  return "";
}
export function firstProblem(trial:ModeTrial,allowEmpty=false) {
  for (const [i,row] of trial.rows.entries()) for (const d of directions) for (const [j,v] of row[d].entries()) {
    if (!v && allowEmpty) continue;
    const msg = cellProblem(trial,i,v);
    if (msg) return {i,d,j,message:"Позиция "+(i+1)+" · "+arrow[d]+" · подход "+(j+1)+" · "+address(i,d,j)+" — "+msg};
  }
}

type Props = {
  port?:Port; selection?:Cell|null;
  trial: ModeTrial;
  edit: (i:number,d:Side,j:number,v:string) => void;
  save: () => void;
  calculate: () => void;
  notify: (message:string) => void;
};
export function ModeGrid({port,selection,trial,edit,save,calculate,notify}:Props) {
  const [page,setPage] = useState(0);
  const [checked,setChecked] = useState(false);
  const {rows,plan} = trial;
  const {n,spec} = plan;
  const range = plan.positions.slice(page*pageSize,(page+1)*pageSize);
  const sides = directions.filter(d => spec.directions==="both" || spec.directions===d);
  let count=0;
  for (const r of rows) for (const d of sides) for (const v of r[d]) if (v.trim()) count++;
  function check(run:boolean) {
    setChecked(true);
    const error = firstProblem(trial);
    if (error) {
      setPage(Math.floor(error.i/pageSize));
      notify(error.message);
      requestAnimationFrame(() => document.getElementById("g9-"+address(error.i,error.d,error.j))?.focus());
    } else if (run) calculate();
    else notify("Все адреса заполнены. Численная проверка выполняется при расчёте.");
  }
  const unit = unitText[spec.sourceUnit];
  if (port) {
    const cells=Array.from({length:n},(_,j)=>plan.positions.flatMap(({positionId,target},index)=>
      sides.map(direction=>{
        const raw=rows[index][direction][j], at=address(index,direction,j);
        return {positionId,direction,repeat:j+1,index,target,unit,raw,id:"g9-"+at,address:at,problem:cellProblem(trial,index,raw)};
      }))).flat();
    return <Matrix port={port} selection={selection} cells={cells} sides={sides.length} repeats={n}
      targetUnit={unitText[plan.targetUnit]} heading={(spec.entry==="achieved"?"Достигнутые координаты":"Отклонения")+", "+unit}
      detail={<><p>Ось {spec.axisName} · {spec.edition} · {spec.frame} · плюс {spec.positive} · {plan.rangeStart}…{plan.rangeEnd} {unitText[plan.targetUnit]}
        {" · "}{sides.map(d=>arrow[d]+" "+n).join(" · ")}</p>
        {plan.axisKind==="rotary" && <p>Вводите развёрнутый угол в {unit} или со всеми знаками ° ′ ″. Проверьте номер оборота.</p>}</>}
      blocked={plan.blockers.join(" ")} change={(c,v)=>edit(c.index,c.direction,c.repeat-1,v??"")}
      check={message=>notify(message??"Все адреса заполнены. Численная проверка при расчёте.")}
      save={save} run={calculate}/>;
  }
  return <section className="g9-card">
    <h2>{spec.entry==="achieved" ? "Достигнутые координаты" : "Отклонения"}, {unit}</h2>
    <p>Заполнено <strong data-mode="count">{count} из {n*rows.length*sides.length}</strong>.
      Стрелка обозначает последний подход. Знак показания сохраняется. Пропуски оставляйте пустыми.</p>
    {plan.axisKind==="rotary" && <p>Десятичное значение в {unit} или угол со всеми знаками ° ′ ″. Учитывайте номер оборота.</p>}
    {rows.length>pageSize && <div className="g9-actions">
      <button disabled={!page} onClick={()=>setPage(page-1)}>Назад</button>
      <label>Позиции <select value={page} onChange={e=>setPage(Number(e.target.value))}>
        {Array.from({length:Math.ceil(rows.length/pageSize)},(_,p)=><option value={p} key={p}>
          {p*pageSize+1}–{Math.min(rows.length,(p+1)*pageSize)}
        </option>)}</select></label>
      <button disabled={(page+1)*pageSize>=rows.length} onClick={()=>setPage(page+1)}>Далее</button>
    </div>}
    <div className="g9-scroll" tabIndex={0} aria-label="Горизонтальная таблица измерений">
      <table className="g9-grid">
        <thead><tr><th>Цель, {unitText[plan.targetUnit]}</th>
          {range.map((p,k)=><th colSpan={sides.length} key={p.positionId}>
            № {page*pageSize+k+1} · {p.target}</th>)}</tr>
          <tr><th>Подход</th>{range.map(p=>sides.map(d=>
            <th key={p.positionId+d}>{arrow[d]} {unit}</th>))}</tr>
        </thead>
        <tbody>{Array.from({length:n},(_,j)=><tr key={j}><th scope="row">{j+1}</th>
          {range.map((p,k)=>sides.map(d=>{
            const i = page*pageSize+k;
            const a = address(i,d,j), raw = rows[i][d][j];
            const problem = (raw.trim() || checked) && cellProblem(trial,i,raw);
            return <td key={p.positionId+d} data-side={d}>
              <input id={"g9-"+a} data-cell={a} data-target-index={i} maxLength={256} spellCheck={false}
                aria-label={a+" · позиция "+(i+1)+" · "+arrow[d]+" · подход "+(j+1)+", "+unit}
                aria-invalid={!!problem} aria-describedby={problem ? "g9-note-"+a : undefined}
                value={raw} onChange={e=>edit(i,d,j,e.target.value)}/>
              {problem && <small className="g9-issue" id={"g9-note-"+a}>{a} · {problem}</small>}
            </td>;
          }))}</tr>)}</tbody>
      </table>
    </div>
    <div className="g9-actions">
      <button onClick={()=>check(false)}>Проверить ввод</button>
      <button data-mode="save" onClick={save}>Сохранить испытание</button>
      <button className="primary" data-mode="calculate" disabled={!!plan.blockers.length}
        onClick={()=>check(true)}>Рассчитать и перейти к результатам</button>
    </div>
    {plan.blockers.length>0 && <p className="g9-alert">{plan.blockers.join(" ")}</p>}
  </section>;
}
