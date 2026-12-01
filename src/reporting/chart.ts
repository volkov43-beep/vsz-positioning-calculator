import type { Direction } from "../core/diagnostics";
import type { ReportSnapshot } from "./snapshot";

export const curves = [
  ["up", "mean", "Среднее ↑", "#00656a", ""],
  ["down", "mean", "Среднее ↓", "#a34b19", "8 4"],
  ["up", "upper", "Верхняя граница ↑", "#00656a", "4 3"],
  ["up", "lower", "Нижняя граница ↑", "#00656a", "1 3"],
  ["down", "upper", "Верхняя граница ↓", "#a34b19", "11 3 2 3"],
  ["down", "lower", "Нижняя граница ↓", "#a34b19", "6 3 1 3"],
] as const;
export type Mode = Direction | "both";
export function fraction(v: number, lo: number, hi: number) {
  if (lo === hi) return 0.5;
  return Number.isFinite(hi - lo) ? (v - lo) / (hi - lo) : (v / 2 - lo / 2) / (hi / 2 - lo / 2);
}

export function chartData(snapshot: ReportSnapshot, mode: Mode) {
  const rows = [...snapshot.rows].sort((a, b) => a.stats.targetMm - b.stats.targetMm);
  const series = curves.filter(([d]) => mode === "both" || d === mode);
  const { showObservations, showMeanBoth } = snapshot.record.presentation;
  const meanBoth = mode === "both" && showMeanBoth;
  const dots = showObservations
    ? rows.flatMap((row) =>
        (["up", "down"] as const)
          .filter((d) => mode === "both" || d === mode)
          .flatMap((direction) =>
            row[direction].map((o) => ({
              id: row.stats.positionId,
              mm: row.stats.targetMm,
              direction,
              ...o,
            })),
          ),
      )
    : [];
  let min = 0,
    max = 0;
  function include(v: number) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  for (const { stats } of rows) {
    for (const [d, k] of series) include(stats[d][k]);
    if (meanBoth) include(stats.meanBoth);
  }
  for (const dot of dots) include(dot.um);
  if (min === max) {
    min = -1;
    max = 1;
  }
  const coincident = rows.every(({ stats }) =>
    series.every(([d, k]) => stats[d][k] === stats[series[0][0]].mean),
  );
  const zero = coincident && rows.every(({ stats }) => stats[series[0][0]].mean === 0);
  return { rows, series, dots, meanBoth, min, max, coincident, zero };
}
