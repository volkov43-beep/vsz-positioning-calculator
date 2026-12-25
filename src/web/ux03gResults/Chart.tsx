import { useEffect, useId, useMemo, useRef, useState } from "react";
import { arrow, fmt, order, type PanelProps, type Row } from "./data";
import { extent, fraction, line, series, views, yTitles, type Series } from "./series";

const shapes = {
  circle: "M-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0",
  square: "M-4 -4h8v8h-8Z", diamond: "M0 -5L5 0 0 5 -5 0Z",
  up: "M0 -5L5 4H-5Z", down: "M0 5L5 -4H-5Z",
  plus: "M-1.6 -5h3.2v3.4H5v3.2H1.6V5h-3.2V1.6H-5v-3.2h3.4Z",
  cross: "M-5 -3L-3 -5 0 -2 3 -5 5 -3 2 0 5 3 3 5 0 2 -3 5 -5 3 -2 0Z",
  hex: "M-5 0L-2.5 -4H2.5L5 0 2.5 4H-2.5Z",
  star: "M0 -6L1.7 -2 6 -2 2.5 1 4 5 0 3 -4 5 -2.5 1 -6 -2 -1.7 -2Z",
};
function Legend({ item }: { item: Series }) {
  return <span className="g8-key"><svg width="30" height="16" aria-hidden="true">
    <path d="M0 8H30" stroke={item.color} strokeWidth="1.6" />
    <path transform="translate(15 8)" d={shapes[item.mark]} fill={item.color} stroke="white" />
  </svg>{item.title}</span>;
}

function tick(n: number) {
  const short = Number(n.toPrecision(4));
  const label = Number.isFinite(short) ? fmt(short, "full") : fmt(n, "full");
  return label.length <= 8 ? label : n.toExponential(1).replace(".", ",").replace(/^-/, "−");
}
function ticks({ min, max }: ReturnType<typeof extent>, count: number) {
  if (min === max) return [min];
  const values = Array.from({ length: count + 1 }, (_, i) =>
    i === count ? max : i === 0 ? min : (1 - i / count) * min + (i / count) * max);
  if (min < 0 && max > 0) {
    const j = Math.round(fraction(0, { min, max }) * count);
    if (j && j < count) values[j] = 0;
  }
  return new Set(values.map(tick)).size === values.length ? values : [];
}

type PlotProps = { items: Series[]; row: Row; choose: (id: string) => void; view: number; compact?: boolean };
function Plot({ items, row, choose, view, compact }: PlotProps) {
  const area = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(500);
  const prefix = useId();
  useEffect(() => {
    const box = area.current!;
    const sync = () => resize(Math.max(1, box.clientWidth));
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const values = items.flatMap(item => item.points.flatMap(p => p.y === null ? [] : [p.y]));
  const xs = extent(items[0].points.map(p => p.x)), ys = extent(values);
  const height = compact ? 222 : width < 480 ? 252 : 322;
  const yt = ticks(ys, 4), xt = ticks(xs, width < 320 ? 1 : Math.min(6, Math.floor(width / 112)));
  const short = width < 185 || !yt.length || !xt.length;
  const left = short ? 14 : Math.min(width / 3, Math.max(25, ...yt.map(t => tick(t).length * 7.8 + 12)));
  const right = Math.max(left + 1, width - 14);
  const x = (v: number) => left + fraction(v, xs) * (right - left);
  const y = (v: number) => height - 34 - fraction(v, ys) * (height - 52);
  const cursor = x(row.stats.targetMm);
  const details = "Позиция " + row.order + ", " + fmt(row.stats.targetMm, "full") + " мм";
  const points = items[0].points;
  const index = points.findIndex(p => p.id === row.stats.positionId);
  // A single focusable control covers all overlaid markers, including identical series.
  return <div ref={area} className="g8-canvas">
    <div className="g8-subtitle">{yTitles[view]}, мкм</div>
    <svg className="g8-plot" role="slider" tabIndex={0} aria-label={views[view] + ". Выбор позиции"}
      aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={index + 1}
      aria-valuetext={details} width="100%" height={height}
      onKeyDown={e => {
        const next: Record<string, number> = { Home: 0, End: points.length - 1,
          ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, ArrowDown: index - 1 };
        if (Object.hasOwn(next, e.key)) {
          e.preventDefault();
          choose(points[Math.max(0, Math.min(points.length - 1, next[e.key]))].id);
        }
      }}
      onClick={e => {
        const local = e.clientX - e.currentTarget.getBoundingClientRect().left;
        const px = local * width / e.currentTarget.getBoundingClientRect().width;
        const closest = points.reduce((a, b) => Math.abs(x(a.x) - px) <= Math.abs(x(b.x) - px) ? a : b);
        choose(closest.id);
      }}>
      <defs>{items.map(it => <path key={it.id} id={prefix + it.id} d={shapes[it.mark]} />)}</defs>
      {!short && xt.map(t => <g key={t}>
        <path stroke="#d7e2ef" d={"M" + x(t) + " 12V" + (height - 28)} />
        <text x={x(t)} y={height - 6} textAnchor={xs.min === xs.max ? "middle" :
          t === xs.min ? "start" : t === xs.max ? "end" : "middle"}>{tick(t)}</text>
      </g>)}
      {!short && yt.map(t => <g key={t}>
        <path stroke={t === 0 ? "#819ab8" : "#d7e2ef"} d={"M" + (left - 5) + " " + y(t) + "H" + (right + 4)} />
        <text x={left - 9} y={y(t) + 4} textAnchor="end">{tick(t)}</text>
      </g>)}
      <path d={"M" + cursor + " 9V" + (height - 23)} stroke="#8fabc9" />
      {items.map(it => <path key={it.id} data-line={it.id} stroke={it.color} strokeWidth="1.6"
        fill="none" strokeLinejoin="round" d={line(it.points, x, y)} />)}
      {items.map(it => <g key={it.id} data-markers={it.id} fill={it.color} stroke="white" strokeWidth="0.85">
        {it.points.map(p => p.y === null ? null : <use key={p.id} href={"#" + prefix + it.id}
          data-id={p.id} x={x(p.x)} y={y(p.y)} />)}
      </g>)}
      {items.map(it => {
        const p = it.points[index];
        return p.y === null ? null : <circle key={it.id} cx={cursor} cy={y(p.y)} r="8"
          stroke={it.color} strokeWidth="1.4" fill="none" />;
      })}
    </svg>
    <div className="g8-x">Целевая позиция, мм</div>
    {short && <p>Диапазон X от {fmt(xs.min,"full")} до {fmt(xs.max,"full")} мм.
      Y от {fmt(ys.min,"full")} до {fmt(ys.max,"full")} мкм.</p>}
    {!compact && <p className="g8-note">Выберите точку касанием или стрелками. Home и End ведут к краям списка.
      {points.length > 40 && " Точки могут перекрываться. Для точного выбора используйте номер позиции."}</p>}
  </div>;
}

export function Position({ snapshot, row, select }: Omit<PanelProps,"selected"> & { row: Row }) {
  const i = row.order - 1;
  return <div className="g8-pick">
    <button type="button" aria-label="Предыдущая позиция" disabled={!i}
      onClick={() => select(snapshot.rows[i - 1].stats.positionId)}>←</button>
    <label>Позиция
      <select value={row.stats.positionId} onChange={e => select(e.target.value)}>
        {snapshot.rows.map(r => <option key={r.stats.positionId} value={r.stats.positionId}>
          № {r.order} · {r.targetRaw} мм</option>)}
      </select>
    </label>
    <button type="button" aria-label="Следующая позиция" disabled={i + 1 === snapshot.rows.length}
      onClick={() => select(snapshot.rows[i + 1].stats.positionId)}>→</button>
  </div>;
}

type ChartProps = PanelProps & {
  row: Row; compact?: boolean; expand: () => void; explain: () => void;
  repeat: number; changeRepeat: (j: number) => void;
};
export function Chart({ snapshot: s, row, select, compact, expand, explain, repeat, changeRepeat }: ChartProps) {
  const [view, set] = useState(0);
  const [hidden, hide] = useState<string[]>([]);
  const [direction, filter] = useState("all");
  const [detail, zoom] = useState(false);
  const [exact, precision] = useState(false);
  const items = useMemo(() => series(s, view, repeat), [s, view, repeat]);
  const start = detail ? Math.max(0, Math.min(s.rows.length - 11, row.order - 6)) : 0;
  const matches = (it: Series) => direction === "all" || direction === it.direction;
  const active = items.filter(it => matches(it) && !hidden.includes(it.id));
  const shown = detail ? active.map(it => ({ ...it, points: it.points.slice(start, start + 11) })) : active;
  const selected = active.map(it => it.points[row.order - 1].y);
  const equal = new Set(selected).size < selected.length;
  const unit = (n: number | null) => n === null ? "пропуск" : fmt(n, exact ? "full" : 6) + " мкм";
  return <div className={compact ? "g8-card" : "g8-grid g8-wide"}>
    <div className={compact ? "g8-stack" : "g8-card"}>
      <div className="g8-row">
        <h3>{views[view]}</h3>
        {compact ? <span>Подход {repeat} из 5</span> :
          <label>Вид графика<select value={view} onChange={e => {
            set(Number(e.target.value)); hide([]); filter("all");
          }}>{views.map((v, i) => <option key={i} value={i}>{v}</option>)}</select></label>}
      </div>
      <div className="g8-flex" aria-label="Ряды графика" role="group">
        {items.map(it => compact ? <Legend key={it.id} item={it} /> :
          <button type="button" key={it.id} disabled={!matches(it)} aria-pressed={matches(it) && !hidden.includes(it.id)}
            className="g8-series" onClick={() => hide(hidden.includes(it.id) ?
              hidden.filter(k => k !== it.id) : [...hidden, it.id])}><Legend item={it} /></button>)}
      </div>
      {active.length ? <Plot view={view} items={shown} compact={compact} row={row} choose={select} /> :
        <p role="status">Нет видимых рядов. Включите ряд в легенде или выберите другое направление.</p>}
      {compact && <>
        <div className="g8-row"><span>№ {row.order} · {fmt(row.stats.targetMm, "full")} мм</span>
          <button type="button" className="g8-link" onClick={expand}>Развернуть график →</button></div>
        <div aria-live="polite" className="g8-flex">{items.map((it, i) =>
          <b key={it.id}>{arrow[it.direction]} {unit(selected[i])}</b>)}</div>
        <p className="g8-note">Размах отдельных отсчётов сам по себе не определяет точность.</p>
      </>}
    </div>
    {!compact && <div className="g8-card">
      <h3>Настройки графика</h3>
      {items.some(it => it.id.startsWith("raw")) && <label>Номер подхода
        <select value={repeat} onChange={e => changeRepeat(+e.target.value)}>
          {[1,2,3,4,5].map(n => <option key={n} value={n}>{n} из 5</option>)}
        </select></label>}
      {items.length > 1 && <label>Направление
        <select value={direction} onChange={e => filter(e.target.value)}>
          <option value="all">Все ряды</option>
          {order(s).map(d => <option key={d} value={d}>{d === "down" ? "↓ Отрицательное" : "↑ Положительное"}</option>)}
          {items.some(it => it.direction === "both") && <option value="both">↕ Только двусторонний ряд</option>}
        </select></label>}
      {s.rows.length > 11 && <button type="button" aria-pressed={detail} onClick={() => zoom(!detail)}>
        {detail ? "Показать весь ход" : "Увеличить участок"}</button>}
      {detail && <p>Показаны позиции {start + 1}–{start + 11} из {s.rows.length}. Шкалы участка меняются.</p>}
      <Position snapshot={s} row={row} select={select} />
      <div className="g8-stack" aria-live="polite" aria-atomic="true">
        <strong>№ {row.order} · {row.targetRaw} мм · {row.stats.positionId}</strong>
        {active.map((it, i) => <div key={it.id} className="g8-row">
          <Legend item={it} /><b data-point={it.id}>{unit(selected[i])}</b>
        </div>)}
        {equal && <p className="g8-note">Точки совпадают. Координаты общие, значения перечислены по рядам.</p>}
      </div>
      <button type="button" aria-pressed={exact} onClick={() => precision(!exact)}>Полная точность</button>
      <button type="button" className="g8-action" onClick={explain}>Разобрать позицию →</button>
    </div>}
    {!compact && active.length > 0 && <details className="g8-card g8-span">
      <summary>Таблица видимых рядов · мкм</summary>
      <div className="g8-scroll" tabIndex={0} role="region" aria-label="Таблица значений графика">
        <table><thead><tr><th>Позиция</th><th>Цель, мм</th>
          {active.map(it => <th key={it.id}>{it.title}, мкм</th>)}</tr></thead>
          <tbody>{shown[0].points.map((p, i) => <tr key={p.id} aria-current={p.id === row.stats.positionId}>
            <th scope="row"><button type="button" onClick={() => select(p.id)}>№ {start + i + 1} · {p.id}</button></th>
            <td>{s.rows[start + i].targetRaw}</td>
            {shown.map(it => <td key={it.id}>{unit(it.points[i].y)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>}
  </div>;
}

export { shapes, ticks, tick };
