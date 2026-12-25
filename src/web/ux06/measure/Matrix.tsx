import { useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CellSelection } from "./Panes";
import { blockedBy, type Cell, type Port } from "./contract";

export type Reading = Cell & {id:string; address:string; index:number; target:string;
  raw:string|null; unit:string; problem:string; locked?:boolean};
type Props = {
  port:Port; selection?:Cell|null; cells:Reading[]; repeats:number; sides:number; targetUnit:string;
  heading:string; detail:ReactNode; blocked?:string;
  change:(cell:Reading,raw:string|null)=>void; save:()=>void; run:()=>void; check:(message?:string)=>void;
  target?:(cell:Reading)=>void;
};
const arrows = {down:"↓",up:"↑"};
const pageSize = 16;
const pageOf = (cell:Reading)=>Math.floor(cell.index/pageSize);
const label = (c:Reading)=>c.address+" · № "+(c.index+1)+" "+arrows[c.direction]+" · подход "+c.repeat;

// cells are a projection of the current editor in physical row order. Only the
// cursor and the pre-edit spelling of the focused value belong to this view.
export function Matrix({port,selection,cells,repeats,sides,targetUnit,heading,detail,
  blocked,change,save,run,check,target}:Props) {
  const inherited = useContext(CellSelection);
  const selected = selection===undefined ? inherited : selection;
  const columns = cells.length/repeats, width = sides*pageSize;
  const [page,setPage] = useState(0);
  const [active,activate] = useState("");
  const [checked,review] = useState(false);
  const [reported,report] = useState("");
  const [miss,missing] = useState(false);
  const [ticket,focus] = useState<{id:string}|null>(null);
  const input = useRef(new Map<string,HTMLInputElement>());
  const initial = useRef<{id:string;raw:string|null}|null>(null);
  const pages = Math.max(1,Math.ceil(columns/width));
  const current = Math.min(page,pages-1);
  const start = current*width, end = Math.min(columns,start+width);
  const firstRow = cells.slice(start,end);
  const errors = cells.filter(c=>c.problem);
  const linked = errors.find(c=>c.id===reported) ?? errors[0];
  const blank = cells.filter(c=>c.raw===null || c.raw==="").length;
  const here = cells.find(c=>c.id===active);
  const visible = here && pageOf(here)===current ? here : firstRow[0];
  const reason = blocked || blockedBy(port,"run");
  function visit(c:Reading|undefined) {
    if (!c) return;
    if (c.locked) { if (target) target(c); else missing(true); return; }
    missing(false); setPage(pageOf(c)); focus({id:c.id});
  }
  const requested = selected && cells.find(c=>c.positionId===selected.positionId &&
    c.direction===selected.direction && c.repeat===selected.repeat);
  useLayoutEffect(()=>{
    if (selected && requested) visit(requested);
    else missing(!!selected);
  },[port.key,selected?.positionId,selected?.direction,selected?.repeat,requested?.id,requested?.locked]);
  useLayoutEffect(()=>{
    if (!ticket) return;
    const node = input.current.get(ticket.id);
    if (node && !node.disabled) node.focus();
    else missing(true);
    focus(null);
  },[ticket]);
  function move(e:KeyboardEvent<HTMLInputElement>,i:number) {
    if (e.nativeEvent.isComposing) return;
    const c = cells[i], sign = e.shiftKey ? -1 : 1;
    let next:number;
    if (e.key==="Escape") {
      e.preventDefault();
      if (initial.current?.id===c.id && initial.current.raw!==c.raw) change(c,initial.current.raw);
      return;
    }
    if (e.key==="Enter") {
      const serial = i%columns*repeats+Math.floor(i/columns)+sign;
      if (serial<0 || serial>=cells.length) return;
      next = serial%repeats*columns+Math.floor(serial/repeats);
    } else if (e.key==="Tab") next = i+sign;
    else if (e.ctrlKey && (e.key==="Home" || e.key==="End")) next=e.key==="Home"?0:cells.length-1;
    else if (e.altKey && e.key.startsWith("Arrow")) {
      next=i+({ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns} as Record<string,number>)[e.key];
    } else return;
    if (cells[next]) { e.preventDefault(); visit(cells[next]); }
  }
  // One physical row walk for validate, run and next. Never rescan by position
  // for the banner: it must identify the very reading that receives focus.
  function showProblem(c:Reading) {
    review(true);
    report(c.id);
    check("Позиция "+(c.index+1)+" · "+arrows[c.direction]+" · подход "+c.repeat+" · "+c.address+" — "+c.problem);
    visit(c);
  }
  function verify(calculate:boolean) {
    review(true);
    if (errors.length) showProblem(errors[0]);
    else if (calculate && !reason) run();
    else check();
  }
  const maxChars = cells.reduce((m,c)=>Math.max(m,c.raw?.length??0),0);
  const mixed = cells.some(c=>c.unit!==cells[0].unit);
  return <section className="m-card">
    <h2 id="positions" tabIndex={-1}>{heading}</h2>
    {detail}
    <div className="m-line" role="status">
      <b>{cells.length-errors.length} из {cells.length}</b>
      <progress value={cells.length-errors.length} max={Math.max(1,cells.length)} aria-label="Проверенные показания"/>
      {errors.length ? <button className="m-link" onClick={()=>{
        const from=here?cells.indexOf(here):-1;
        showProblem(cells.find((c,i)=>i>from && c.problem)??errors[0]);
      }}>Пропуски {blank} · Ошибки {errors.length-blank} →</button> : cells.length?"Ввод завершён":"Введите цели на вкладке 5"}
    </div>
    <div className="m-line">
      <span><b data-side="down">↓</b> Отрицательное　<b data-side="up">↑</b> Положительное направление</span>
      {pages>1 && <label>Страница <select aria-label="Страница" value={current} onChange={e=>visit(cells[Number(e.target.value)*width])}>
        {Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} из {pages}</option>)}</select></label>}
      {!!columns && <label>Позиция <select aria-label="Позиция" value={visible?.index} onChange={e=>visit(cells[Number(e.target.value)*sides])}>
        {cells.slice(0,columns).filter((_,i)=>i%sides===0).map(c=>
          <option key={c.id} value={c.index}>№ {c.index+1} · {c.target||"—"} {targetUnit}</option>)}</select></label>}
    </div>
    {miss && <p role="alert">Запрошенный адрес недоступен. Сверьте план и источник измерения.</p>}
    {!!columns && <div className="m-scroll" tabIndex={0} role="region" aria-label="Таблица измерений">
      <table style={{minWidth:64+(end-start)*Math.max(39,Math.min(165,maxChars*7+10))}}>
        <thead><tr><th rowSpan={2} scope="col">Подход</th>
          {firstRow.filter((_,i)=>i%sides===0).map(c=>
            <th key={c.id} colSpan={sides} scope="colgroup" data-here={c.index===visible?.index}>
              <small>№ {c.index+1}</small>{c.target||"—"} {targetUnit}</th>)}</tr>
          <tr>{firstRow.map(c=><th scope="col" key={c.id} data-side={c.direction}
            data-here={visible?.index===c.index && c.direction===visible.direction}>{arrows[c.direction]}</th>)}</tr></thead>
        <tbody>{Array.from({length:repeats},(_,r)=><tr key={r}><th scope="row">{r+1}</th>
          {cells.slice(start+r*columns,end+r*columns).map((c,k)=>{
            const error=!!c.problem && (checked || !!c.raw || c.id===here?.id);
            return <td key={c.id} data-side={c.direction}>
              <input ref={node=>{ if (node) input.current.set(c.id,node); else input.current.delete(c.id); }}
                id={c.id} data-cell={c.address} data-target-index={c.index} disabled={c.locked}
                autoComplete="off" spellCheck={false} type="text" inputMode={targetUnit==="°"?"text":"decimal"}
                maxLength={port.branch==="mode"?256:undefined}
                aria-label={label(c)+" · цель "+c.target+" "+targetUnit+", ввод в "+c.unit}
                aria-invalid={error} aria-describedby={here===c?"m-address":undefined}
                title={c.problem||c.raw||""} value={c.raw??""}
                onFocus={e=>{
                  initial.current={id:c.id,raw:c.raw}; activate(c.id);
                  e.currentTarget.scrollIntoView?.({block:"nearest",inline:"nearest"});
                }}
                onKeyDown={e=>move(e,start+r*columns+k)} onChange={e=>change(c,e.currentTarget.value)}/>
              {mixed && <small>{c.unit}</small>}
            </td>;
          })}</tr>)}</tbody>
      </table>
    </div>}
    <div className="m-line" id="m-address" role="status">
      {visible && <span><b>{label(visible)}</b> · {visible.problem || visible.raw} · {visible.unit}</span>}
      {visible && !visible.locked && <button aria-label="Изменить знак" onClick={()=>{
        const raw=visible.raw??"";
        if (raw) change(visible,/^[−-]/.test(raw)?raw.slice(1):"-"+raw.replace(/^\+/,""));
        visit(visible);
      }}>±</button>}
    </div>
    <details><summary>Как вводить показания</summary>
      <p>Заполняйте синие поля. Ноль и отрицательные значения допустимы. Пустое поле означает пропуск.</p>
      <p>Enter — вниз по подходам, затем в следующий столбец. Tab — по строке. Shift меняет направление.
        Alt со стрелками — по таблице. Ctrl+Home и Ctrl+End — к краям. Escape отменяет ввод в текущем поле.</p>
    </details>
    {reason && <p className="m-warning">{reason}</p>}
    {checked && linked && <button className="m-link" data-problem={linked.address} onClick={()=>showProblem(linked)}>
      {label(linked)} · {linked.problem}</button>}
    <div className="m-bar">
      <button onClick={()=>verify(false)}>Проверить ввод</button>
      <button disabled={port.busy || !!blockedBy(port,"save")} onClick={save}>Сохранить {errors.length?"черновик":"измерения"}</button>
      <button className="primary" disabled={port.busy || !!reason || !columns}
        onClick={()=>verify(true)}>Рассчитать и перейти к результатам</button>
    </div>
  </section>;
}
