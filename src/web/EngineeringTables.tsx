import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AxisField } from "../core/aggregate";
import type { Series } from "../core/contracts";
import { families, quantity, sources, type ReportSnapshot } from "../reporting/snapshot";
import { metrics } from "./model";

export const symbol = (key: AxisField) => metrics.find(([field]) => field === key)![1];
const direction = { up: "↑", down: "↓", both: "↑↓" };

function Table({
  name,
  headers,
  children,
}: {
  name: string;
  headers: readonly string[];
  children: ReactNode;
}) {
  const region = useRef<HTMLDivElement>(null),
    hintId = useId();
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = region.current;
    if (!el) return;
    const measure = () => setOverflows(el.scrollWidth > el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(el.querySelector("table")!);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="eng-table-block">
      {overflows && (
        <p className="eng-scroll-hint" id={hintId}>
          Прокрутите таблицу вправо для просмотра остальных столбцов.
        </p>
      )}
      <div
        ref={region}
        className="eng-scroll"
        tabIndex={0}
        role="region"
        aria-label={name}
        aria-describedby={overflows ? hintId : undefined}
      >
        <table className="eng-table">
          <caption>
            <span>{name}</span>
          </caption>
          <thead>
            <tr>
              {headers.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}
export function NumberValue({
  value,
  metric,
  squared,
}: {
  value: number;
  metric?: AxisField;
  squared?: boolean;
}) {
  const n = quantity(value, squared ? "мкм²" : "мкм");
  return (
    <data data-metric={metric} value={n.machine} title={n.machine + " " + n.unit}>
      {n.display}
    </data>
  );
}
export function Totals({ snapshot }: { snapshot: ReportSnapshot }) {
  return (
    <section className="panel eng-panel eng-totals">
      <h2>Показатели оси</h2>
      <Table
        name="Итоговые характеристики, мкм"
        headers={["Характеристика", "Двустороннее", "Положительное ↑", "Отрицательное ↓"]}
      >
        {families.map(([name, both, up, down]) => (
          <tr key={both}>
            <th scope="row">
              {name}
              {both === "M" && <small>Размах средних двусторонних отклонений по позициям</small>}
            </th>
            {[both, up, down].map((key, i) => (
              <td key={i}>
                {key ? (
                  <>
                    <b className="eng-symbol">{symbol(key)}</b>{" "}
                    <NumberValue value={snapshot.result.axis[key]} metric={key} />
                  </>
                ) : (
                  <span title="Не применяется">
                    —<span className="sr"> Не применяется</span>
                  </span>
                )}
              </td>
            ))}
          </tr>
        ))}
      </Table>
      <p className="field-note">Прочерк означает, что характеристика для направления не определяется.</p>
    </section>
  );
}

function Extrema({ snapshot }: { snapshot: ReportSnapshot }) {
  return (
    <details>
      <summary>Определяющие позиции и направления</summary>
      <Table name="Источники осевых итогов" headers={["Итог", "Основание", "Все определяющие позиции"]}>
        {metrics.flatMap(([key]) =>
          sources[key].length
            ? sources[key].map((kind) => (
                <tr key={kind}>
                  <th scope="row">{symbol(key)}</th>
                  <td>
                    {kind.startsWith("upper")
                      ? "Максимум верхней границы"
                      : kind.startsWith("lower")
                        ? "Минимум нижней границы"
                        : kind.startsWith("mean")
                          ? kind.includes("_min")
                            ? "Минимум среднего"
                            : "Максимум среднего"
                          : kind === "B_abs_max"
                            ? "Максимум |Bᵢ|"
                            : "Максимум повторяемости"}
                  </td>
                  <td>
                    {snapshot.result.extrema[kind]
                      .map((s) => s.positionId + " " + direction[s.direction])
                      .join(", ")}
                  </td>
                </tr>
              ))
            : [
                <tr key={key}>
                  <th scope="row">{symbol(key)}</th>
                  <td>Среднее знаковых Bᵢ</td>
                  <td>Все позиции</td>
                </tr>,
              ],
        )}
      </Table>
    </details>
  );
}

const directionalColumns: readonly [keyof Series<number>, string][] = [
  ["mean", "Среднее"],
  ["sd", "s"],
  ["twoSd", "2s"],
  ["lower", "Нижняя граница"],
  ["upper", "Верхняя граница"],
  ["repeatability", "Повторяемость"],
];
export function PositionTables({ snapshot }: { snapshot: ReportSnapshot }) {
  const dirs = snapshot.record.presentation.downFirst ? (["down", "up"] as const) : (["up", "down"] as const);
  return (
    <section className="panel eng-panel">
      <h2>Измерения и характеристики позиций</h2>
      <Table
        name="Исходные наблюдения"
        headers={["№", "ID", "Координата, мм", "Подход", ...[1, 2, 3, 4, 5].map((n) => "Повтор " + n)]}
      >
        {snapshot.rows.flatMap((p) =>
          dirs.map((d) => (
            <tr key={p.stats.positionId + d}>
              <td>{p.order}</td>
              <th scope="row">{p.stats.positionId}</th>
              <td>{p.targetRaw}</td>
              <th scope="row">{direction[d]}</th>
              {p[d].map((o) => (
                <td key={o.repeat}>
                  <span className="eng-raw">{o.raw}</span> {o.sourceUnit === "mm" ? "мм" : "мкм"}
                </td>
              ))}
            </tr>
          )),
        )}
      </Table>
      <Table
        name="Направленные характеристики, мкм"
        headers={["ID", "Координата, мм", "Подход", ...directionalColumns.map(([, title]) => title)]}
      >
        {snapshot.rows.flatMap((p) =>
          dirs.map((d) => (
            <tr key={p.stats.positionId + d}>
              <th scope="row">{p.stats.positionId}</th>
              <td>{p.targetRaw}</td>
              <th scope="row">{direction[d]}</th>
              {directionalColumns.map(([k]) => (
                <td key={k}>
                  <NumberValue value={p.stats[d][k]} />
                </td>
              ))}
            </tr>
          )),
        )}
      </Table>
      <Table
        name="Двусторонние характеристики, мкм"
        headers={["ID", "Координата, мм", "Среднее", "Зона Bᵢ", "Повторяемость Rᵢ"]}
      >
        {snapshot.rows.map(({ stats, targetRaw }) => (
          <tr key={stats.positionId}>
            <th scope="row">{stats.positionId}</th>
            <td>{targetRaw}</td>
            {[stats.meanBoth, stats.reversal, stats.repeatabilityBoth].map((v, i) => (
              <td key={i}>
                <NumberValue value={v} />
              </td>
            ))}
          </tr>
        ))}
      </Table>
      <details>
        <summary>Дисперсия, размах и ветви повторяемости</summary>
        <Table
          name="Дополнительные позиционные величины"
          headers={["ID", "Координата, мм", "Подход", "Дисперсия, мкм²", "Размах серии, мкм", "Кандидат Cᵢ, мкм", "Ветви Rᵢ"]}
        >
          {snapshot.rows.flatMap(({ stats, targetRaw }) =>
            dirs.map((d) => (
              <tr key={stats.positionId + d}>
                <th scope="row">{stats.positionId}</th>
                <td>{targetRaw}</td>
                <td>{direction[d]}</td>
                <td>
                  <NumberValue value={stats[d].variance} squared />
                </td>
                <td>
                  <NumberValue value={stats[d].range} />
                </td>
                <td>
                  <NumberValue value={stats.crossCandidate} />
                </td>
                <td>
                  {stats.activeCandidates.map((k) => (k === "cross" ? "Cᵢ" : "Rᵢ" + direction[k])).join(", ")}
                </td>
              </tr>
            )),
          )}
        </Table>
      </details>
      <Extrema snapshot={snapshot} />
    </section>
  );
}

export function PlanCoordinates({ snapshot }: { snapshot: ReportSnapshot }) {
  return <Table name="Фактический план измерений" headers={["№", "ID", "Координата, мм", "Шаг от предыдущей цели, мм"]}>
    {snapshot.rows.map(row => <tr key={row.stats.positionId}><td>{row.order}</td><th scope="row">{row.stats.positionId}</th>
      <td>{row.targetRaw}</td><td>{row.intervalMm ?? "Первая цель"}</td></tr>)}
  </Table>;
}
