import type { Direction } from "../core/diagnostics";
import { chartData, fraction, type Mode } from "../reporting/chart";
import type { ReportSnapshot } from "../reporting/snapshot";
import { displayNumber as fmt } from "./model";

const arrow = { up: "↑", down: "↓" };
const titles = {
  both: "Двусторонний график",
  up: "Положительное направление ↑",
  down: "Отрицательное направление ↓",
};
const compact = (v: number) => fmt(Number(v.toPrecision(5)));

export function Plot({
  snapshot,
  mode,
  selected,
  select,
}: {
  snapshot: ReportSnapshot;
  mode: Mode;
  selected?: string;
  select?: (id: string) => void;
}) {
  const { rows, series, dots, meanBoth, min, max, coincident, zero } = chartData(snapshot, mode);
  const left = rows[0].stats.targetMm,
    right = rows[rows.length - 1].stats.targetMm;
  const x = (mm: number) => 92 + fraction(mm, left, right) * 526;
  const y = (um: number) => 168 - fraction(um, min, max) * 132;
  const selectedRow = rows.find((p) => p.stats.positionId === selected) ?? rows[0];
  const middle = rows.find((p) => Math.abs(fraction(p.stats.targetMm, left, right) - 0.5) < 0.17);
  const labels = [...new Set([rows[0], ...(middle ? [middle] : []), rows[rows.length - 1]])];
  const yTicks = [
    ...new Set([min, ...(min < 0 && max > 0 && y(0) - y(max) > 17 && y(min) - y(0) > 17 ? [0] : []), max]),
  ];
  const caption = mode === "both" ? "Все шесть рядов" : "Три ряда направления";
  return (
    <section className="panel eng-panel eng-chart">
      <h2>{titles[mode]}</h2>
      {mode !== "both" && (
        <p className="eng-axis-values">
          {(["A", "E", "R"] as const).map((k) => (
            <span key={k}>
              <b>
                {k}
                {arrow[mode]}
              </b>{" "}
              {fmt(snapshot.result.axis[`${k}_${mode}`])} мкм
            </span>
          ))}
        </p>
      )}
      <div
        className="plot-window"
        tabIndex={0}
        role="region"
        aria-label={titles[mode] + ", область прокрутки"}
      >
        <svg
          className="plot"
          viewBox="0 0 720 231"
          role="img"
          aria-label={titles[mode] + ". Значения доступны в таблицах наблюдений и характеристик."}
        >
          <text x="12" y="18">
            Отклонение, мкм
          </text>
          {yTicks.map((v) => (
            <g key={v}>
              <line x1="92" x2="618" y1={y(v)} y2={y(v)} className="gridline" />
              <text x="85" y={y(v) + 4} textAnchor="end">
                {compact(v)}
              </text>
            </g>
          ))}
          {select && (
            <line
              x1={x(selectedRow.stats.targetMm)}
              x2={x(selectedRow.stats.targetMm)}
              y1="30"
              y2="172"
              className="guide"
            />
          )}
          {series.map(([d, k, name, color, dash]) => (
            <g key={name}>
              <title>{name}</title>
              <polyline
                data-curve={d + "-" + k}
                fill="none"
                stroke={color}
                strokeWidth={k === "mean" ? 2.5 : 1.5}
                strokeDasharray={dash}
                points={rows.map(({ stats: p }) => x(p.targetMm) + "," + y(p[d][k])).join(" ")}
              />
              {k === "mean" &&
                rows.map(({ stats: p }) =>
                  d === "up" ? (
                    <circle
                      key={p.positionId}
                      cx={x(p.targetMm)}
                      cy={y(p[d][k])}
                      r="3.6"
                      fill="white"
                      stroke={color}
                    />
                  ) : (
                    <rect
                      key={p.positionId}
                      x={x(p.targetMm) - 2.4}
                      y={y(p[d][k]) - 2.4}
                      width="4.8"
                      height="4.8"
                      fill={color}
                    />
                  ),
                )}
            </g>
          ))}
          {meanBoth && (
            <polyline
              data-curve="mean-both"
              fill="none"
              stroke="#40326b"
              strokeWidth="2"
              strokeDasharray="9 2 2 2"
              points={rows.map(({ stats: p }) => x(p.targetMm) + "," + y(p.meanBoth)).join(" ")}
            />
          )}
          {dots.map((o) => (
            <g
              key={o.id + o.direction + o.repeat}
              data-observation={o.direction}
              transform={`translate(${x(o.mm)} ${y(o.um)})`}
            >
              <title>
                {o.id} {arrow[o.direction]} №{o.repeat} · {fmt(o.um)} мкм
              </title>
              <path
                d={o.direction === "up" ? "M-3 3L0 -3L3 3Z" : "M-3 -3L0 3L3 -3Z"}
                fill="none"
                stroke={o.direction === "up" ? "#00565b" : "#913a14"}
              />
            </g>
          ))}
          {labels.map((p) => (
            <text key={p.stats.positionId} x={x(p.stats.targetMm)} y="195" textAnchor="middle">
              {new Set(labels.map((r) => compact(r.stats.targetMm))).size === labels.length
                ? compact(p.stats.targetMm)
                : fmt(p.stats.targetMm)}
            </text>
          ))}
          <text x="355" y="222" textAnchor="middle">
            Заданная координата, мм
          </text>
        </svg>
      </div>
      <ul className="legend">
        {series.map(([d, k, name, color, dash]) => (
          <li key={name}>
            <svg width="30" height="12" aria-hidden="true">
              <line x1="0" x2="30" y1="6" y2="6" stroke={color} strokeDasharray={dash} strokeWidth="2" />
              {k === "mean" &&
                (d === "up" ? (
                  <circle cx="15" cy="6" r="3" fill="white" stroke={color} />
                ) : (
                  <rect x="12" y="3" width="6" height="6" fill={color} />
                ))}
            </svg>
            {name}
          </li>
        ))}
        {meanBoth && (
          <li>
            <svg width="30" height="12" aria-hidden="true">
              <line x1="0" x2="30" y1="6" y2="6" stroke="#40326b" strokeWidth="2" strokeDasharray="9 2 2 2" />
            </svg>
            Двустороннее среднее
          </li>
        )}
        {snapshot.record.presentation.showObservations && (
          <li>
            {mode !== "down" && "△ ↑ "}
            {mode !== "up" && "▽ ↓ "}Исходные наблюдения
          </li>
        )}
      </ul>
      {coincident && (
        <p className="plot-note">
          {caption + (zero ? " совпадают на 0 мкм." : " совпадают в каждой позиции.")}
        </p>
      )}
      {select && (
        <label>
          Позиция на графике
          <select value={selectedRow.stats.positionId} onChange={(e) => select(e.target.value)}>
            {rows.map((p) => (
              <option key={p.stats.positionId} value={p.stats.positionId}>
                {p.stats.positionId} · {p.targetRaw} мм
              </option>
            ))}
          </select>
        </label>
      )}
    </section>
  );
}
export function SingleDirection({
  snapshot,
  mode,
  setMode,
}: {
  snapshot: ReportSnapshot;
  mode: Direction;
  setMode: (mode: Direction) => void;
}) {
  return (
    <>
      <label className="eng-direction">
        Односторонний график
        <select
          aria-label="Односторонний график"
          value={mode}
          onChange={(e) => setMode(e.target.value === "down" ? "down" : "up")}
        >
          <option value="up">{titles.up}</option>
          <option value="down">{titles.down}</option>
        </select>
      </label>
      <Plot snapshot={snapshot} mode={mode} />
    </>
  );
}
