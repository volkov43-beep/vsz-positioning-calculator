import { useRef } from "react";
import type { AxisField } from "../../core/aggregate";
import { arrow, fmt, metrics, operands, order, signedTotal, type PanelProps, type Row } from "./data";
import { Position } from "./Chart";

const candidate = { down: "Rᵢ↓", up: "Rᵢ↑", cross: "2s↑ + 2s↓ + |Bᵢ|" };
type ExplainProps = PanelProps & {
  row: Row; field: AxisField; change: (key: AxisField) => void; exact: boolean;
};

export function Explain({ snapshot: s, field, change, row, select, exact }: ExplainProps) {
  const [symbol, title, text, formula, clause] = metrics[field];
  const args = operands(s, field);
  const m = s.rows.length, p = row.stats;
  const f = (n: number) => fmt(n, exact ? "full" : 6);
  const term = (v: number) => v < 0 ? "(" + f(v) + ")" : f(v);
  const total = field === "Bbar" ? signedTotal(s.rows) : null;
  const protocol = s.record.protocol;
  const coordinates = protocol?.entryMode === "achieved"
    ? protocol.coordinates.filter(c => c.positionId === p.positionId && c.targetMm === row.targetRaw) : [];
  const position = useRef<HTMLHeadingElement>(null);
  const addresses = (list: typeof args[number]["addresses"]) =>
    <div className="g8-flex g8-addresses">{list.map(({ row: r, d }) =>
      <button type="button" key={d + ":" + r.stats.positionId}
        onClick={() => { select(r.stats.positionId); position.current?.focus(); }}>
        № {r.order} {arrow[d]} · {r.targetRaw} мм · {r.stats.positionId}
        {field === "R" && " · " + r.stats.activeCandidates.map(c => candidate[c]).join(", ")}
      </button>)}</div>;
  return <div className="g8-stack">
    <div className="g8-grid g8-wide">
      <div className="g8-card">
        <h3>{symbol} · {title}</h3>
        <p>{text}</p>
        <div className="g8-math" data-formula={field}>
          <strong>{symbol} = {formula}</strong>
          <div>{total !== null ? <>
            <div>m = {m} · Сумма Bᵢ со знаками</div>
            <div className="g8-sum">{s.rows.map(r => term(r.stats.reversal)).join(" + ")}</div>
            {Number.isFinite(total) && <div>Σ Bᵢ ≈ {f(total)} мкм</div>}
            <div>{Number.isFinite(total) ? f(total) : "Σ Bᵢ"} / {m}</div>
          </> : args.map((a, i) => i ? term(a.value) : f(a.value)).join(" − ")}
          <strong> ≈ {f(s.result.axis[field])} мкм</strong></div>
        </div>
        {args.map(({ kind, value, addresses: primary, matches }) => <div key={kind} className="g8-stack" data-source={kind}>
          <strong>{kind.includes("min") ? "Минимум" : "Максимум"} · {f(value)} мкм</strong>
          {addresses(primary)}
          {matches.length > 0 && <>
            <p>Такое же значение в статистике снимка. До представления в binary64 ядро различило значения
              и выбрало указанные выше адреса.</p>
            {addresses(matches)}
          </>}
        </div>)}
        <p className="g8-note">ГОСТ 27843-2006, п. {clause}. Индекс i обозначает позицию, d — направление.
          Экстремумы выбраны ядром до форматирования. Числа в подстановке показаны
          {exact ? " с доступной точностью снимка" : " с точностью до шести знаков или в экспоненциальной записи"}.</p>
      </div>
      <div className="g8-card">
        <label>Показатель оси
          <select value={field} onChange={e => change(e.target.value as AxisField)}>
            {(Object.keys(metrics) as AxisField[]).map(k => <option key={k} value={k}>
              {metrics[k][0]} · {metrics[k][1]}</option>)}
          </select>
        </label>
        <h3>Как читать расчёт</h3>
        <p>В каждой позиции сравниваем пять подходов ↓ и пять ↑. Знак отклонения не зависит от стрелки.</p>
        <p>Выберите адрес экстремума, чтобы проверить его по наблюдениям. Смена позиции не меняет итог по оси.</p>
        <p className="g8-note">ГОСТ 27843-2006, пп. 3.10–3.17. Ядро применяет выборочную оценку s с делителем n − 1.</p>
      </div>
    </div>
    <div className="g8-card">
      <div className="g8-row">
        <h3 ref={position} tabIndex={-1}>Позиция № {row.order} · {row.targetRaw} мм · {p.positionId}</h3>
        <Position snapshot={s} row={row} select={select} />
      </div>
      <div className="g8-grid">
        {order(s).map(d => {
          const a = p[d], obs = row[d], sign = arrow[d];
          return <div className="g8-stack" key={d}>
            <h4>{sign} {d === "down" ? "Отрицательное" : "Положительное"} направление · мкм</h4>
            <div className="g8-observations">{obs.map(o => <div key={o.repeat}>
              <span>Подход {o.repeat}</span><b>{f(o.um)}</b>
            </div>)}</div>
            <p>μ{sign} = Σ xⱼ / n ≈ ({obs.map(o => term(o.um)).join(" + ")}) / {obs.length}
              <strong> ≈ {f(a.mean)} мкм</strong></p>
            <details><summary>Исходная запись и дисперсия {sign}</summary>
              {obs.map(o => {
                const original = coordinates.find(c => c.direction === d && c.repeat === o.repeat);
                return <p key={o.repeat}>№ {o.repeat} · {original
                  ? <>({original.raw} мм − {original.targetMm} мм) × 1 000</>
                  : <>{o.raw} {o.sourceUnit === "mm" ? "мм × 1 000" : "мкм"}</>} → {fmt(o.um,"full")} мкм</p>;
              })}
              <p>s² = Σ (xⱼ − μ)² / (n − 1)</p>
              <p>({obs.map(o => "(" + f(o.um) + " − " + term(a.mean) + ")²").join(" + ")}) / ({obs.length} − 1)
                ≈ {f(a.variance)} мкм²</p>
              <p>Вычислительно равносильная запись ядра для пяти подходов — сумма квадратов
                всех попарных разностей, делённая на 20.</p>
            </details>
            <p>s{sign} = √s² ≈ √{f(a.variance)} ≈ {f(a.sd)} мкм</p>
            <p>2s{sign} ≈ 2 × {f(a.sd)} ≈ {f(a.twoSd)} мкм</p>
            <p>L{sign} = μ − 2s ≈ {f(a.mean)} − {f(a.twoSd)} ≈ {f(a.lower)} мкм</p>
            <p>H{sign} = μ + 2s ≈ {f(a.mean)} + {f(a.twoSd)} ≈ {f(a.upper)} мкм</p>
            <p>Rᵢ{sign} = 4s ≈ 4 × {f(a.sd)} ≈ {f(a.repeatability)} мкм</p>
          </div>;
        })}
      </div>
      <div className="g8-math">
        <h4>Оба направления · позиция № {row.order}</h4>
        <p>cᵢ = (μ↑ + μ↓) / 2 ≈ ({f(p.up.mean)} + {term(p.down.mean)}) / 2 ≈ {f(p.meanBoth)} мкм</p>
        <p>Bᵢ = μ↑ − μ↓ ≈ {f(p.up.mean)} − {term(p.down.mean)} ≈ {f(p.reversal)} мкм</p>
        <p>Кандидат для пары · 2s↑ + 2s↓ + |Bᵢ| ≈ {f(p.up.twoSd)} + {f(p.down.twoSd)} + |{f(p.reversal)}| ≈ {f(p.crossCandidate)} мкм</p>
        <p>Rᵢ = max(кандидат для пары, Rᵢ↑, Rᵢ↓) ≈ max({[p.crossCandidate,p.up.repeatability,p.down.repeatability].map(f).join(" · ")})
          ≈ {f(p.repeatabilityBoth)} мкм</p>
        <strong>Выбор ядра · {p.activeCandidates.map(c => candidate[c]).join(", ")}</strong>
      </div>
    </div>
  </div>;
}
