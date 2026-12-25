import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { arrow, fmt } from "../../ux03gResults/data";
import { extent, fraction, line, views, yTitles, type Series } from "../../ux03gResults/series";
import { shapes, ticks, tick } from "../../ux03gResults/Chart";
import type { Direction, Point } from "./contract";
import { target } from "./contract";
import type { Go } from "./navigation";
import { address, chartKeys, locate, type Model } from "./source";

type Settings = { expanded?: boolean; view: number; repeat: number; zoom: boolean; hidden: string[] };
const defaults: Settings = { view: 1, repeat: 1, zoom: false, hidden: [] };
// A single transient return ticket. No readings, React trees or document data.
// The owning editor supplies the Point, never restore by screen index.
let ticket: { key: string; runId: string; settings: Settings } | undefined;
function ownership(m: Model, owner: string) {
  const s=m.source;
  return JSON.stringify([owner,s.kind==="legacy"?s.snapshot.runKey.trialId:s.trial.trialId,m.runId]);
}
// A different opening can carry identical run and position IDs (restored copy).
export function sameOpening(m: Model, owner: string) {
  return ticket?.runId!==m.runId || ticket.key===ownership(m,owner);
}
function initial(m: Model, back: Point | null, owner: string) {
  if (!back) return defaults;
  const found = locate(m, back);
  if (!found) return defaults;
  const saved = ticket?.key === ownership(m,owner) ? ticket.settings : defaults;
  return { ...saved, view: found.v, repeat: back.repeat ?? saved.repeat,
    hidden: saved.hidden.filter(id => id !== back.series) };
}
const color = (s: Series) => s.mark === "circle" ? "var(--vsz06-down,#175bd9)" :
  s.mark === "square" ? "var(--vsz06-up,#cb511d)" : s.color;
const side = { down:"отрицательное", up:"положительное", both:"оба направления" };
const text = (s: Series) => s.title + (s.direction === "both" ? "" : " · " + side[s.direction]);
type Props = {
  model: Model; index: number; choose: (i:number) => void; owner: string;
  selection: Point | null; go: Go; exact: boolean;
};

export function Plot({model:m, index, choose, owner, selection, go, exact}: Props) {
  const [settings, set] = useState(() => initial(m, selection, owner));
  const { view, repeat, hidden, zoom } = settings;
  const all = m.lines(view,repeat);
  const visible = all.filter(s => !hidden.includes(s.id));
  const rows = visible.length ? visible : all;
  const [active, activate] = useState(selection?.series ?? "");
  const current = rows.find(s => s.id === active) ?? rows[0];
  const raw = current.id.startsWith("raw");
  const point: Point = { runId: m.runId, metric: chartKeys[view], series: current.id,
    positionId: m.stats[index].positionId, direction: current.direction, repeat: raw ? repeat : null };
  const id = useId(), panel = useRef<HTMLDivElement>(null), plot = useRef<HTMLDivElement>(null);
  const [width, size] = useState(550);
  const focus = useRef(!!selection);
  const reading = useRef<HTMLDivElement>(null);
  const [expanded, expand] = useState(settings.expanded ?? false);
  const trigger = useRef<HTMLButtonElement>(null);
  const precision = (v:number) => fmt(v,exact ? "full" : 2);
  const position = (i:number) => "№ " + (i+1) + " · " + m.targets[i] + " " + m.xUnit;
  useEffect(() => {
    const node = plot.current!;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => size(Math.max(220,Math.floor(node.clientWidth))));
    observer.observe(node);
    return () => observer.disconnect();
  },[]);
  useLayoutEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    const marker = plot.current?.querySelector<SVGElement>('[aria-pressed="true"]');
    marker?.focus({preventScroll:true});
    marker?.scrollIntoView?.({block:"nearest",inline:"nearest"});
  });
  function pick(s: Series, i: number, moveFocus = true) {
    focus.current = moveFocus;
    activate(s.id);
    choose(i);
  }
  function keys(e: KeyboardEvent, s: Series, i:number) {
    const k = e.key;
    if (k === " " || k === "Enter") {
      e.preventDefault();
      pick(s, i, false);
      reading.current?.focus();
      return;
    }
    const j = rows.indexOf(s);
    if (k === "Home") i = 0;
    else if (k === "End") i = m.stats.length-1;
    else if (k === "ArrowLeft") i--;
    else if (k === "ArrowRight") i++;
    else if (k === "ArrowDown") s = rows[(j+1) % rows.length];
    else if (k === "ArrowUp") s = rows[(j+rows.length-1) % rows.length];
    else return;
    e.preventDefault();
    pick(s, Math.min(m.stats.length-1,Math.max(0,i)));
  }
  function open(d:Direction, j:number) {
    // The cell is the destination. The active marker always owns the return address.
    ticket = { key: ownership(m,owner), runId:m.runId, settings: {...settings,expanded} };
    go(target("T06",null,{positionId:point.positionId,direction:d,repeat:j}),target("T07",null,null,point));
  }
  // Move focus only on a manual toggle, never after a later Escape or a return.
  const toggling = useRef(false);
  useLayoutEffect(() => {
    if (!toggling.current) return;
    toggling.current = false;
    (expanded ? panel.current : trigger.current)?.focus();
  }, [expanded]);
  function resize() {
    toggling.current = true;
    expand(!expanded);
  }
  const w = zoom ? Math.max(width*1.65, Math.min(7000,m.stats.length*58)) : width;
  const h = expanded ? 410 : width < 420 ? 236 : 270;
  const xs = extent(current.points.map(p=>p.x));
  const ys = extent(rows.flatMap(s=>s.points.flatMap(p=>p.y === null ? [] : [p.y])));
  const yt = ticks(ys,5), xt = ticks(xs,Math.max(1,Math.floor((w-90)/90)));
  const left = Math.max(34,...yt.map(v=>tick(v).length*7+15));
  const x = (v:number) => left + (w-left-31)*fraction(v,xs);
  const y = (v:number) => 16 + (h-48)*(1-fraction(v,ys));
  const stat = m.stats[index];
  const isSingle = m.n===1;
  const overlay = rows.filter(s => {
    const a = s.points[index].y, b = current.points[index].y;
    return a !== null && b !== null && Math.abs(y(a)-y(b)) < 11;
  });
  const dirs: Direction[] = current.direction === "both" ? ["down","up"] : [current.direction,current.direction === "down"?"up":"down"];
  return <div className={"v6-plots" + (expanded ? " v6-wide" : "")} ref={panel} tabIndex={-1}
    onKeyDown={e => { if (e.key==="Escape" && expanded) { e.preventDefault(); resize(); } }}>
    <section className="v6-card v6-chart" aria-label="Графики">
      <div className="v6-row">
        <select aria-label="Вид графика" value={view} onChange={e=>{
          set({...settings,view:+e.target.value,hidden:[]}); activate("");
        }}>{m.views.map(v => <option key={v} value={v}>{views[v]}</option>)}</select>
        <div className="v6-buttons">
          {all.some(s=>s.id.startsWith("raw")) && !isSingle && <select aria-label="Подход" value={repeat}
            onChange={e=>set({...settings,repeat:+e.target.value})}>
            {[1,2,3,4,5].map(j=><option key={j} value={j}>Подход {j}</option>)}</select>}
          <button type="button" aria-pressed={zoom} onClick={()=>set({...settings,zoom:!zoom})}>{zoom?"1∶1":"Увеличить"}</button>
          <button type="button" ref={trigger} aria-expanded={expanded} onClick={resize}>{expanded?"Свернуть":"Шире"}</button>
        </div>
      </div>
      <div className="v6-legend" role="group" aria-label="Видимые ряды">
        {all.map(s => {
          const on = rows.includes(s);
          return <button type="button" key={s.id} aria-pressed={on} disabled={on && rows.length===1}
            onClick={()=> set({...settings,hidden:on?[...hidden,s.id]:hidden.filter(v=>v!==s.id)})}>
            <svg width="25" height="16" aria-hidden="true"><path d="M0 8h25" stroke={color(s)} strokeWidth={2}/>
              <path transform="translate(12 8)" d={shapes[s.mark]} fill={color(s)} /></svg>{text(s)}
          </button>;
        })}
      </div>
      <div className="v6-unit">{yTitles[view]}, {m.unit}</div>
      <div className="v6-scroll" ref={plot}>
        <svg width={w} height={h} role="group" aria-label={views[view]} aria-describedby={id}>
          <rect x={x(current.points[index].x)-8} width={16} y={3} height={h-24} fill="#faeeed" rx={4}/>
          {yt.map(v=><g key={v}><path d={`M${left} ${y(v)}H${w-15}`} stroke={v===0?"#8393a8":"#dae1e9"}/>
            <text x={left-6} y={y(v)+4} textAnchor="end">{tick(v)}</text></g>)}
          {xt.map(v=><text key={v} x={x(v)} y={h-5} textAnchor="middle">{tick(v)}</text>)}
          {rows.map(s=><path key={s.id} data-line={s.id} d={line(s.points,x,y)} fill="none" stroke={color(s)} strokeWidth={2}/>)}
          {rows.map(s=><g key={s.id} data-series={s.id}>{s.points.map((p,i)=>{
            if (p.y===null) return null;
            const selected = current===s && i===index;
            const label = text(s)+" · "+position(i)+" · "+fmt(p.y,"full")+" "+m.unit;
            const overlap = rows.some(other => other !== s && other.points[i].y === p.y);
            return <g key={p.id} transform={`translate(${x(p.x)} ${y(p.y)})`} aria-pressed={selected}
              data-index={i} role="button" tabIndex={selected?0:-1} aria-label={label}
              onClick={()=>pick(s,i)} onKeyDown={e=>keys(e,s,i)}>
              <title>{label}</title>
              <circle r={10} fill="transparent" stroke={selected?"#182536":"none"} strokeWidth={1.7}/>
              <path d={shapes[s.mark]} transform={overlap && s.mark==="circle"?"scale(1.9)":"scale(1.28)"}
                fill={color(s)} stroke="white" strokeWidth={1}/>
            </g>;
          })}</g>)}
        </svg>
      </div>
      <div className="v6-row v6-unit"><span id={id}>← → позиция · ↑ ↓ ряд · Enter к отсчётам</span>Цель, {m.xUnit}</div>
      <details><summary>Таблица точек</summary>
        <div className="v6-scroll" tabIndex={0}><table>
          <caption>Цели в {m.xUnit}, значения в {m.unit}. Выберите число для перехода к точке.</caption>
          <thead><tr><th scope="col">Цель</th>{rows.map(s=><th scope="col" key={s.id}>{text(s)}</th>)}</tr></thead>
          <tbody>{m.stats.map((r,i)=><tr key={r.positionId}><th scope="row">{position(i)}</th>
            {rows.map(s=>{const v=s.points[i].y;return <td key={s.id}>{v===null?"Нет данных":
              <button type="button" onClick={()=>pick(s,i)}>{fmt(v,exact?"full":6)}</button>}</td>;})}</tr>)}</tbody>
        </table></div>
      </details>
      <details><summary>Что видно на графике</summary>
        {rows.map(s=>{
          const range=extent(s.points.flatMap(p=>p.y===null?[]:[p.y]));
          return <p key={s.id}>{text(s)} · от {fmt(range.min,6)} до {fmt(range.max,6)} {m.unit}</p>;
        })}
        <p>Линии соединяют измеренные позиции. Промежутки между ними не измерены. По этой выборке нельзя
          подтвердить или исключить периодичность, установить причину отклонения или назначить коррекцию.</p>
        {!isSingle && <p>Границы μ ± 2s показывают разброс подходов. Оценка U требует отдельного бюджета.</p>}
      </details>
    </section>
    <div className="v6-card v6-read" tabIndex={-1} ref={reading} onKeyDown={e=>{
      if(e.key==="Escape"){e.stopPropagation();plot.current?.querySelector<SVGElement>('[aria-pressed="true"]')?.focus();}
    }}>
      <div className="v6-row"><h3>Позиция {String(index+1).padStart(2,"0")}</h3>
        <div className="v6-buttons">{[-1,1].map(j=><button type="button" key={j}
          aria-label={j<0?"Предыдущая позиция":"Следующая позиция"} disabled={!m.stats[index+j]}
          onClick={()=>pick(current,index+j,false)}>{j<0?"‹":"›"}</button>)}</div>
      </div>
      <div aria-live="polite"><b>{m.targets[index]} {m.xUnit}</b> · цель {index+1} из {m.stats.length}
        <p>{current.title} · <b>{precision(current.points[index].y!)} {m.unit}</b></p></div>
      {overlay.length>1 && <div className="v6-warning">Точки рядом или совпадают
        {overlay.map(s=><button type="button" key={s.id} aria-pressed={s===current} onClick={()=>pick(s,index,false)}>
          {s.title} · {fmt(s.points[index].y!, "full")}</button>)}</div>}
      <small>{m.input==="achieved"?"Достигнутые координаты":"Исходные отклонения"} · выберите направление и подход</small>
      {dirs.map(d=><div key={d} className={"v6-side "+d}>
        <div className="v6-row"><strong>μ{arrow[d]} {side[d]}</strong><b>{precision(stat[d].mean)} {m.unit}</b></div>
        <div className="v6-cells">{Array.from({length:m.n},(_,k)=>{
          const j=k+1, a=address(index,d,j), o=m.reading(index,d,j);
          const chosen=raw && j===repeat && d===point.direction;
          return <button key={j} type="button" aria-pressed={chosen}
            aria-label={`${a} · ${arrow[d]} · подход ${j} · ${o.raw} ${o.unit} · открыть измерение`}
            onClick={()=>open(d,j)}>
            <small>{a}</small>{o.raw?.replace(".",",").replace(/^-/,"−")}<small>{o.unit}</small>
          </button>;
        })}</div>
      </div>)}
      <div className="v6-delta">Разность средних Bᵢ = μ↑ − μ↓<br/>
        {precision(stat.up.mean)} − {stat.down.mean<0?"("+precision(stat.down.mean)+")":precision(stat.down.mean)}
        {" ≈ "}<b>{precision(stat.reversal)} {m.unit}</b></div>
      {raw && point.direction!=="both" && <button type="button" className="v6-link" onClick={()=>open(current.direction as Direction,repeat)}>
        К измерению {address(index,point.direction,repeat)} →</button>}
    </div>
  </div>;
}
