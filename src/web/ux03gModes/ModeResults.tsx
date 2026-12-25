import { useEffect, useId, useMemo, useRef, useState } from "react";
import { axisFields, type AxisField, type Source } from "../../core/aggregate";
import { exactBinary, fromBits, rationalBits } from "../../core/binary64";
import { Q, zero } from "../../core/rational";
import { deviation } from "../../core/ux03gModes/math";
import type { ModeMath, ModePlan, ModePosition, ModeRow } from "../../core/ux03gModes/types";
import { sources } from "../../reporting/snapshot";
import { arrow, fmt, groups, metrics } from "../ux03gResults/data";
import { extent, fraction, line, views, yTitles, type Series } from "../ux03gResults/series";
import "./results.css";

type Props = { plan: ModePlan; rows: ModeRow[]; math: ModeMath };
type Selection = { index: number; select: (index: number) => void };
const directions = ["down", "up"] as const;
const units = { mm: "мм", um: "мкм", deg: "°", arcsec: "″" };
const cycles = { standard: "Стандартный цикл", stepped: "Ступенчатый цикл", other: "Другой цикл" };
const formulas2016: Record<AxisField, number> = {
  B: 6, Bbar: 7, M: 19, E: 18, E_up: 16, E_down: 17, R: 15, R_up: 13, R_down: 14, A: 22, A_up: 20, A_down: 21,
};
const candidates = { up: "Rᵢ↑", down: "Rᵢ↓", cross: "2s↑ + 2s↓ + |Bᵢ|" };
const full = (x: number) => fmt(x, "full");
const term = (x: number) => x < 0 ? "(" + full(x) + ")" : full(x);

function position(plan: ModePlan, index: number) {
  const p = plan.positions[index];
  return "№ " + (index + 1) + " · " + p.target + "\u00a0" + units[plan.targetUnit]
    + (plan.axisKind === "rotary" ? " · оборот " + p.turn : "");
}

function operand(math: ModeMath, source: Source) {
  const { kind, direction, positionOrder } = source;
  const p = math.positions[positionOrder];
  if (kind === "B_abs_max") return Math.abs(p.reversal);
  if (kind === "R_max") return p.repeatabilityBoth!;
  if (direction === "both") return p.meanBoth;
  if (kind.startsWith("R_")) return p[direction].repeatability!;
  if (kind.startsWith("upper")) return p[direction].upper!;
  if (kind.startsWith("lower")) return p[direction].lower!;
  return p[direction].mean;
}

// Only for explaining the numerator. The result displayed for Bbar always comes from the core.
function signedSum({ plan, rows }: Props) {
  let sum = zero;
  for (const [i, row] of rows.entries()) {
    for (const d of directions) for (const raw of row[d]) {
      const x = exactBinary(Number(deviation(plan, plan.positions[i], raw)));
      sum = d === "up" ? sum.add(x) : sum.sub(x);
    }
  }
  return fromBits(rationalBits(sum.div(new Q(BigInt(plan.n)))));
}

function Formula({ field, select, ...props }: Props & Pick<Selection, "select"> & { field: AxisField }) {
  const { math, plan } = props, unit = units[plan.deviationUnit];
  const [symbol, name, description, formula, clause] = metrics[field];
  const args = sources[field].map(kind => math.extrema[kind]!);
  const sum = useMemo(() => field === "Bbar" ? signedSum(props) : null, [field, props.plan, props.rows]);
  return <div className="g9r-stack" data-formula={field}>
    <h3>{symbol} · {name}</h3>
    <p>{description}</p>
    <div className="g9r-equation">
      <strong>{symbol} = {formula}</strong>
      {sum !== null ? <>
        <div className="g9r-flow" tabIndex={0}>({math.positions.map(p => term(p.reversal)).join(" + ")}) / {math.positions.length}</div>
        <div>{Number.isFinite(sum) ? "≈ " + full(sum) : "Σ Bᵢ"} / {math.positions.length} ≈ {full(math.metrics[field]!)} {unit}</div>
      </> : args.length === 1 ? <div>
        {field === "B" && <>|{full(math.positions[args[0][0].positionOrder].reversal)}| ≈ </>}
        {field !== "B" && <>Максимум в позиции № {args[0][0].positionOrder + 1} · </>}
        {full(math.metrics[field]!)} {unit}
      </div> : <div>{args.map(list => term(operand(math, list[0]))).join(" − ")} ≈ {full(math.metrics[field]!)} {unit}</div>}
    </div>
    {args.map(list => <div key={list[0].kind} data-source={list[0].kind}>
      <b>{list[0].kind.includes("min") ? "Минимум" : "Максимум"} · {full(operand(math, list[0]))} {unit}</b>
      <div className="g9r-row g9r-flow">
        {list.map(s => <button type="button" key={s.positionId + s.direction} onClick={() => select(s.positionOrder)}>
          {arrow[s.direction]} {position(plan, s.positionOrder)}
          {field === "R" && " · " + math.positions[s.positionOrder].activeCandidates!.map(c => candidates[c]).join(", ")}
        </button>)}
      </div>
    </div>)}
    <p className="g9r-note">{plan.spec.edition === "2006" ? "ГОСТ 27843-2006, п. " + clause :
      "ГОСТ ISO 230-2-2016, формула (" + formulas2016[field] + ")"}. В подстановке показана доступная точность снимка.
      Ядро выбирает экстремумы до округления. Совпадение отображаемых чисел не доказывает равенство исходных выражений.</p>
  </div>;
}

function Observations({ plan, math, rows, index }: Props & Pick<Selection, "index">) {
  const p = math.positions[index], t = plan.positions[index], unit = units[plan.deviationUnit];
  const { entry, sourceUnit } = plan.spec;
  const scale = sourceUnit === "mm" ? "1 000" : sourceUnit === "deg" ? "3 600" : null;
  function original(raw: string) {
    const source = /[°″"]/.test(raw) ? raw : raw + " " + units[sourceUnit];
    return entry === "achieved" ? "(" + source + " − " + t.target + " " + units[plan.targetUnit] + ")" : source;
  }
  return <div className="g9r-stack">
    <h3>Позиция {position(plan, index)}</h3>
    <p className="g9r-note">Код {p.positionId} · Система отсчёта · {plan.spec.frame}. Положительное направление · {plan.spec.positive}.
      {plan.axisKind === "rotary" && " Оборот 0 начинается при 0°, оборот 1 при 360°."}</p>
    <div className="g9r-pair">
      {directions.map(d => {
        const series = p[d], sign = arrow[d];
        const values = rows[index][d].map(raw => deviation(plan, t, raw));
        return <div className="g9r-stack" key={d}>
          <b>{sign} {d === "down" ? "Отрицательное" : "Положительное"} направление</b>
          {rows[index][d].map((raw, j) =>
            <div key={j} className="g9r-reading" data-direction={d} data-repeat={j + 1}>
              <span>j = {j + 1}</span>
              <span>{(scale || raw !== values[j]) && <>{original(raw)}{scale && " × " + scale} → </>}
                <b>{values[j]} {unit}</b></span>
            </div>)}
          <p>μ{sign} ≈ ({values.map(v => term(Number(v))).join(" + ")}) / {plan.n} ≈ <b>{full(series.mean)} {unit}</b></p>
          {plan.n === 5 && <>
            <p>s² = Σ(xⱼ − μ)² / (n − 1) ≈ {full(series.variance!)} {unit}²</p>
            <p>s{sign} ≈ {full(series.sd!)} {unit} · 2s{sign} ≈ {full(series.twoSd!)} {unit}</p>
            <p>μ − 2s ≈ {full(series.lower!)} {unit}<br />μ + 2s ≈ {full(series.upper!)} {unit}</p>
            <p>Rᵢ{sign} = 4s{sign} ≈ {full(series.repeatability!)} {unit}</p>
          </>}
        </div>;
      })}
    </div>
    <div className="g9r-equation">
      <p>cᵢ = (μ↑ + μ↓) / 2 ≈ ({full(p.up.mean)} + {term(p.down.mean)}) / 2 ≈ {full(p.meanBoth)} {unit}</p>
      <p>Bᵢ = μ↑ − μ↓ ≈ {full(p.up.mean)} − {term(p.down.mean)} ≈ {full(p.reversal)} {unit}</p>
      {plan.n === 5 && <>
        <p>2s↑ + 2s↓ + |Bᵢ| ≈ {full(p.up.twoSd!)} + {full(p.down.twoSd!)} + |{full(p.reversal)}| ≈ {full(p.crossCandidate!)} {unit}</p>
        <p>Rᵢ = max(2s↑ + 2s↓ + |Bᵢ|, Rᵢ↑, Rᵢ↓) ≈ max({[p.crossCandidate!, p.up.repeatability!, p.down.repeatability!].map(full).join(" · ")}) ≈ {full(p.repeatabilityBoth!)} {unit}</p>
        <b>Максимум · {p.activeCandidates!.map(c => candidates[c]).join(", ")}</b>
      </>}
    </div>
  </div>;
}

function seriesFor({ plan, rows, math }: Props, view: number, repeat: number) {
  const result: Series[] = [];
  function add(id: string, title: string, direction: Series["direction"], color: string, mark: Series["mark"],
               value: (p: ModePosition, i: number) => number) {
    result.push({ id, title, color, mark, direction, points: math.positions.map((p, i) =>
      ({ id: p.positionId, x: Number(plan.positions[i].target), y: value(p, i) })) });
  }
  for (const d of directions) {
    const down = d === "down", color = down ? "#1456a3" : "#b83807", mark = down ? "circle" : "square";
    if (view === 0) add("raw-" + d, "Подход " + repeat + " " + arrow[d], d, color, mark,
      (_, i) => Number(deviation(plan, plan.positions[i], rows[i][d][repeat - 1])));
    if (view === 1 || view === 2) add("mean-" + d, "μ " + arrow[d], d, color, mark, p => p[d].mean);
    if (view === 2) {
      add("upper-" + d, "μ + 2s " + arrow[d], d, down ? "#6543b0" : "#995303", down ? "up" : "plus", p => p[d].upper!);
      add("lower-" + d, "μ − 2s " + arrow[d], d, down ? "#097285" : "#a42172", down ? "down" : "cross", p => p[d].lower!);
    }
    if (view === 5) add("r-" + d, "Rᵢ " + arrow[d], d, color, mark, p => p[d].repeatability!);
  }
  if (view === 3) add("meanBoth", "Среднее cᵢ", "both", "#05684a", "diamond", p => p.meanBoth);
  if (view === 4) add("reversal", "Разность Bᵢ", "both", "#633bad", "diamond", p => p.reversal);
  if (view === 5) add("repeatability", "Оба направления Rᵢ", "both", "#05684a", "diamond", p => p.repeatabilityBoth!);
  return result;
}

const marks: Partial<Record<Series["mark"], string>> = {
  circle: "M-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0", square: "M-4 -4h8v8h-8Z",
  up: "M0 -5L5 4H-5Z", down: "M0 5L5 -4H-5Z", diamond: "M0 -5L5 0 0 5 -5 0Z",
  plus: "M-1.6 -5h3.2v3.4H5v3.2H1.6V5h-3.2V1.6H-5v-3.2h3.4Z",
  cross: "M-5 -3L-3 -5 0 -2 3 -5 5 -3 2 0 5 3 3 5 0 2 -3 5 -5 3 -2 0Z",
};
function scaleLabel(value: number) {
  const n = Number(value.toPrecision(4));
  return Number.isFinite(n) && full(n).length <= 8 ? full(n) : value.toExponential(1).replace(".", ",").replace(/^-/, "−");
}
function ticks({ min, max }: ReturnType<typeof extent>, count: number) {
  if (max === min) return [min];
  const numbers = Array.from({ length: count + 1 }, (_, i) =>
    i === 0 ? min : i === count ? max : (1 - i / count) * min + (i / count) * max);
  if (min < 0 && max > 0) {
    const zeroIndex = Math.round(fraction(0, { min, max }) * count);
    if (zeroIndex > 0 && zeroIndex < count) numbers[zeroIndex] = 0;
  }
  return new Set(numbers.map(scaleLabel)).size === numbers.length ? numbers : [];
}

type PlotProps = Selection & { items: Series[]; plan: ModePlan; view: number; start: number };
function Plot({ items, plan, view, index, start, select }: PlotProps) {
  const host = useRef<HTMLDivElement>(null), id = useId();
  const [width, resize] = useState(480);
  useEffect(() => {
    const area = host.current!;
    const sync = () => { if (area.clientWidth > 0) resize(area.clientWidth); };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);
  const points = items[0].points;
  const xs = extent(points.map(p => p.x)), ys = extent(items.flatMap(item => item.points.map(p => p.y!)));
  const short = width < 245, height = width < 460 ? 232 : 292;
  const xt = ticks(xs, Math.max(1, Math.min(6, Math.floor((width - 160) / 120)))), yt = ticks(ys, 4);
  const left = short || !yt.length ? 14 : Math.max(...yt.map(v => scaleLabel(v).length * 7.8 + 15));
  const right = Math.max(left + 1, width - 12);
  const x = (v: number) => left + fraction(v, xs) * (right - left);
  const y = (v: number) => height - 31 - fraction(v, ys) * (height - 46);
  const cursor = x(points[index - start].x);
  return <div ref={host}>
    <b className="g9r-note">{yTitles[view]}, {units[plan.deviationUnit]}</b>
    <svg className="g9r-plot" role="slider" tabIndex={0} aria-label={views[view] + ". Выбрать позицию"}
      aria-valuemin={start + 1} aria-valuemax={start + points.length} aria-valuenow={index + 1}
      aria-valuetext={position(plan, index)} width="100%" height={height}
      onClick={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        const px = (e.clientX - rect.left) * width / rect.width;
        const i = points.reduce((a, p, j) => Math.abs(x(p.x) - px) < Math.abs(x(points[a].x) - px) ? j : a, 0);
        select(start + i);
      }}
      onKeyDown={e => {
        const targets: Record<string, number> = { ArrowLeft: index - 1, ArrowDown: index - 1,
          ArrowRight: index + 1, ArrowUp: index + 1, Home: start, End: start + points.length - 1 };
        if (Object.hasOwn(targets, e.key)) {
          e.preventDefault();
          select(Math.max(start, Math.min(start + points.length - 1, targets[e.key])));
        }
      }}>
      <defs>{items.map(item => <path key={item.id} id={id + item.id} d={marks[item.mark]} />)}</defs>
      {xt.map(v => <g key={v}>
        <path stroke="#dae4ef" d={"M" + x(v) + " 10V" + (height - 24)} />
        {!short && <text x={x(v)} y={height - 5} textAnchor={xs.min === xs.max ? "middle" :
          v === xs.min ? "start" : v === xs.max ? "end" : "middle"}>{scaleLabel(v)}</text>}
      </g>)}
      {yt.map(v => <g key={v}>
        <path stroke={v === 0 ? "#7f99b6" : "#dae4ef"} d={"M" + (left - 3) + " " + y(v) + "H" + (right + 3)} />
        {!short && <text x={left - 9} y={y(v) + 4} textAnchor="end">{scaleLabel(v)}</text>}
      </g>)}
      <path d={"M" + cursor + " 9V" + (height - 23)} stroke="#7996b6" />
      {items.map(s => <path key={s.id} data-line={s.id} stroke={s.color} strokeWidth="1.6"
        fill="none" strokeLinejoin="round" d={line(s.points, x, y)} />)}
      {items.map(s => <g key={s.id} data-markers={s.id} fill={s.color} stroke="#fff" strokeWidth=".9">
        {s.points.map(p => <use key={p.id} href={"#" + id + s.id} data-id={p.id} x={x(p.x)} y={y(p.y!)} />)}
      </g>)}
      {items.map(s => <circle key={s.id} cx={cursor} cy={y(s.points[index - start].y!)}
        r="8" stroke={s.color} strokeWidth="1.5" fill="none" />)}
    </svg>
    <p className="g9r-axis">Целевая позиция, {units[plan.targetUnit]}</p>
    {(short || !xt.length || !yt.length) && <p className="g9r-note">X от {full(xs.min)} до {full(xs.max)} {units[plan.targetUnit]}.
      Y от {full(ys.min)} до {full(ys.max)} {units[plan.deviationUnit]}.</p>}
  </div>;
}

function Chart({ index, select, explain, ...props }: Props & Selection & { explain: () => void }) {
  const { plan, math, rows } = props, unit = units[plan.deviationUnit], count = plan.positions.length;
  const [view, setView] = useState(1), [repeat, setRepeat] = useState(1);
  const [hidden, hide] = useState<string[]>([]), [zoom, setZoom] = useState(false);
  const [table, setTable] = useState(false);
  const all = useMemo(() => seriesFor({ plan, rows, math }, view, repeat), [plan, rows, math, view, repeat]);
  const active = all.filter(item => !hidden.includes(item.id));
  const start = zoom ? Math.min(count - 11, Math.max(0, index - 5)) : 0;
  const shown = zoom ? active.map(item => ({ ...item, points: item.points.slice(start, start + 11) })) : active;
  const overlap = new Set(active.map(item => item.points[index].y)).size < active.length;
  return <div className="g9r-card g9r-stack">
    <div className="g9r-head">
      <h3>Графики</h3>
      {count > 11 && <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
        {zoom ? "Показать весь ход" : "Увеличить участок"}</button>}
    </div>
    <div className="g9r-row">
      <label>Вид графика
        <select value={view} onChange={e => { setView(+e.target.value); hide([]); }}>
          {views.map((title, i) => plan.n === 1 && (i === 2 || i === 5) ? null :
            <option key={i} value={i}>{title}</option>)}
        </select>
      </label>
      {view === 0 && plan.n > 1 && <label>Подход<select value={repeat} onChange={e => setRepeat(+e.target.value)}>
        {Array.from({ length: plan.n }, (_, i) => <option key={i} value={i + 1}>{i + 1} из {plan.n}</option>)}
      </select></label>}
    </div>
    {zoom && <p className="g9r-note">Участок {start + 1}–{start + 11} из {count}. Масштаб осей меняется.</p>}
    <div role="group" aria-label="Ряды графика" className="g9r-row">
      {all.map(s => <button type="button" key={s.id} className="g9r-key" aria-pressed={!hidden.includes(s.id)}
        onClick={() => hide(hidden.includes(s.id) ? hidden.filter(id => id !== s.id) : [...hidden, s.id])}>
        <svg width="26" height="16" aria-hidden="true">
          <path d="M0 8H26" stroke={s.color} strokeWidth="1.6" />
          <path d={marks[s.mark]} transform="translate(13 8)" fill={s.color} stroke="white" />
        </svg>{s.title}
      </button>)}
    </div>
    {shown.length ? <Plot items={shown} plan={plan} view={view} index={index} start={start} select={select} /> :
      <p role="status">Все ряды скрыты. Выберите ряд в легенде.</p>}
    <div className="g9r-cursor" aria-live="polite" aria-atomic="true">
      <b>{position(plan, index)}</b>
      <div className="g9r-row">
        {active.map(s => <span key={s.id}>{s.title} · <b data-point={s.id}>{full(s.points[index].y!)} {unit}</b></span>)}
      </div>
      {overlap && <p>Значения совпадают. Для проверки каждой линии выключите остальные в легенде.</p>}
    </div>
    <p className="g9r-note">Касание графика или стрелки выбирают цель. Клавиши Home и End ведут к краям участка.
      {count > 40 && " При плотном расположении точек используйте выбор по номеру."}</p>
    <button type="button" onClick={explain}>Исходные данные позиции № {index + 1}</button>
    {shown.length > 0 && <>
      <button type="button" aria-expanded={table} onClick={() => setTable(!table)}>
        {table ? "Скрыть таблицу" : "Таблица значений графика"}</button>
      {table && <div className="g9r-scroll" tabIndex={0} role="region" aria-label="Таблица значений графика">
        <table>
          <thead><tr><th>№</th><th>Цель, {units[plan.targetUnit]}</th>
            {shown.map(s => <th key={s.id}>{s.title}, {unit}</th>)}</tr></thead>
          <tbody>{shown[0].points.map((p, i) => <tr key={p.id} aria-current={start + i === index}>
            <th scope="row"><button type="button" onClick={() => select(start + i)}>{start + i + 1}</button></th>
            <td>{plan.positions[start + i].target}</td>
            {shown.map(s => <td key={s.id}>{full(s.points[i].y!)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
    </>}
  </div>;
}

function Results(props: Props) {
  const { plan, math } = props, unit = units[plan.deviationUnit];
  const fields = (Object.keys(metrics) as AxisField[]).filter(key => math.metrics[key] !== undefined);
  const [field, choose] = useState<AxisField>(plan.n === 1 ? "E" : "A");
  const [index, select] = useState(0), [exact, precision] = useState(false);
  const formula = useRef<HTMLDivElement>(null), observations = useRef<HTMLDivElement>(null);
  const chart = useRef<HTMLDivElement>(null);
  function focus(target: HTMLDivElement | null) {
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "start" });
  }
  function metric(key: AxisField) {
    const value = math.metrics[key]!;
    const label = fmt(value, exact ? "full" : 2);
    return <button type="button" className="g9r-metric" data-metric={key} data-value={value}
      aria-label={metrics[key][0] + " · " + metrics[key][1] + " · " + label + " " + unit + ". Показать расчёт"}
      aria-pressed={key === field} onClick={() => { choose(key); focus(formula.current); }}>
      <span>{metrics[key][0]}</span><strong>{label}</strong>
    </button>;
  }
  return <section className="g9r-panel" aria-label="Результаты расчёта">
    <div className="g9r-grid">
      <div className="g9r-card g9r-stack">
        <div className="g9r-head">
          <h3>Ось {plan.spec.axisName} · {fields.length} показателей</h3>
          <div className="g9r-row">
            <button type="button" aria-pressed={exact} onClick={() => precision(!exact)}>Полная точность</button>
            <button type="button" className="g9r-jump" onClick={() => focus(chart.current)}>К графику</button>
          </div>
        </div>
        <p>{plan.spec.edition} · {cycles[plan.spec.cycle]} · {plan.n}+{plan.n} · Позиций — {plan.positions.length}</p>
        <p>{plan.extent === "agreed-section" ? (plan.spec.agreement.trim() ? "Только согласованный участок" : "Участок без подтверждения") : "Диапазон испытания"} · {plan.rangeStart}…{plan.rangeEnd}&nbsp;{units[plan.targetUnit]}.
          {" "}Полный ход {plan.spec.unlimited ? "не ограничен" : plan.fullTravel + " " + units[plan.targetUnit]}.</p>
        <p className="g9r-note">Единица отклонения · {unit}. Выберите число для разбора расчёта.</p>
        <div className={exact ? "g9r-summary g9r-exact" : "g9r-summary"}>
          {groups.map(([both, name, down, up]) => math.metrics[both] === undefined ? null :
            <div key={both}>
              <span>{name}</span>
              <div className="g9r-values">
                {down && metric(down)}{up && metric(up)}{metric(both)}
              </div>
            </div>)}
        </div>
        {plan.n === 1 && <p className="g9r-limit"><strong>Недоступно для 1+1</strong> · s, границы ±2s,
          R↓, R↑, R, A↓, A↑ и A. Для каждого направления есть только один подход.</p>}
        <p className="g9r-note">↓ движение в отрицательном направлении · ↑ в положительном. Стрелка показывает последний подход.
          Знак отклонения определяется разностью координат.</p>
        <p className="g9r-note">Размах исходных отсчётов сам по себе не определяет погрешность позиционирования.
          Для решения о допуске нужна отдельная оценка.</p>
      </div>
      <div ref={chart} tabIndex={-1} className="g9r-anchor">
        <Chart {...props} index={index} select={select} explain={() => focus(observations.current)} />
      </div>
    </div>
    <div className="g9r-stack g9r-card" tabIndex={-1} ref={formula}>
      <div className="g9r-head">
        <h3>Разбор расчёта</h3>
        <label>Показатель оси
          <select value={field} onChange={e => choose(e.target.value as AxisField)}>
            {fields.map(k => <option key={k} value={k}>{metrics[k][0]} · {metrics[k][1]}</option>)}
          </select>
        </label>
      </div>
      <Formula {...props} field={field} select={i => { select(i); focus(observations.current); }} />
    </div>
    <div className="g9r-stack g9r-card" ref={observations} tabIndex={-1}>
      <div className="g9r-pick">
        <button type="button" aria-label="Предыдущая позиция" disabled={!index} onClick={() => select(index - 1)}>←</button>
        <label>Позиция
          <select value={index} onChange={e => select(+e.target.value)}>
            {plan.positions.map((p, i) => <option key={p.positionId} value={i}>{position(plan, i)}</option>)}
          </select>
        </label>
        <button type="button" aria-label="Следующая позиция" disabled={index + 1 === plan.positions.length}
          onClick={() => select(index + 1)}>→</button>
      </div>
      <Observations {...props} index={index} />
    </div>
    <details className="g9r-card">
      <summary>Как учитывается представление чисел</summary>
      <p>Политика vsz-num-0.2 · исходные строки сохраняются. Число отклонений, изменившихся при переходе
        к binary64, — {math.changedObservations}. Влияние на точное выражение обнаружено
        у {math.changedAxisFields.length} из {fields.length} показателей
        {math.changedAxisFields.length > 0 && " (" + math.changedAxisFields.map(k => metrics[k][0]).join(", ") + ")"}.
        Бюджет влияния этих изменений не утверждён. Оценка U по бюджету показана отдельно.</p>
    </details>
  </section>;
}

export function ModeResults(props: Props) {
  // Only render a matching pair of input and result sets. The owner verifies revision, run and digest.
  const { plan, math, rows } = props;
  if (plan.blockers.length || (plan.n !== 1 && plan.n !== 5) || !plan.positions.length ||
      axisFields.some(k => plan.n === 1 && /^[AR]/.test(k) ? Object.hasOwn(math.metrics, k) :
        !Number.isFinite(math.metrics[k]) || sources[k].some(kind => !math.extrema[kind]?.length)) ||
      plan.positions.length !== math.positions.length || rows.length !== plan.positions.length ||
      plan.positions.some(({ positionId }, i) => positionId !== rows[i].positionId || positionId !== math.positions[i].positionId ||
        directions.some(d => rows[i][d].length !== plan.n)))
    return <p role="alert">Состав измерений изменился. Проверьте план и повторите расчёт.</p>;
  return <Results {...props} key={plan.profileId + "/" + plan.n + "/" + rows.length} />;
}

// Reuse the PR-C projection and worked examples in the isolated results view.
export { Formula as ModeFormula, Observations as ModeObservations, seriesFor };
