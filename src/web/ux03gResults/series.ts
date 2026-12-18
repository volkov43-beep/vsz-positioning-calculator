import type { ReportSnapshot } from "../../reporting/snapshot";
import { order, type Row } from "./data";

export const views = [
  "Исходные измерения", "Средние по направлениям", "Средние и границы ±2s",
  "Двунаправленные средние", "Зона нечувствительности по позициям", "Повторяемость позиционирования",
];
export const yTitles = ["Отклонение", "Среднее отклонение", "Отклонение", "Среднее отклонение", "Разность Bᵢ", "Повторяемость"];
type Mark = "circle" | "square" | "diamond" | "up" | "down" | "plus" | "cross" | "hex" | "star";
export type Series = {
  id: string; title: string; color: string; mark: Mark; direction: "up" | "down" | "both";
  points: { id: string; x: number; y: number | null }[];
};

export function series(s: ReportSnapshot, view: number, repeat: number): Series[] {
  const all: Series[] = [];
  function add(id: string, title: string, color: string, mark: Mark, direction: Series["direction"],
               get: (row: Row) => number | undefined) {
    all.push({ id, title, color, mark, direction, points: s.rows.map(row => {
      const y = get(row);
      return { id: row.stats.positionId, x: row.stats.targetMm,
        y: y !== undefined && Number.isFinite(y) ? y : null };
    }) });
  }
  const prefs = s.record.presentation;
  for (const d of order(s)) {
    const down = d === "down";
    const end = down ? "Down" : "Up", arrow = down ? "↓" : "↑";
    const color = down ? "#174FA5" : "#C33C06", mark = down ? "circle" : "square";
    if (view === 0 || ((view === 1 || view === 2) && prefs.showObservations))
      add("raw" + end, "Подход " + repeat + " " + arrow, view === 0 ? color : down ? "#075767" : "#A53151",
        view === 0 ? mark : down ? "hex" : "star", d, row => row[d].find(o => o.repeat === repeat)?.um);
    if (view === 1 || view === 2) add("mean" + end, "Среднее " + arrow, color, mark, d, row => row.stats[d].mean);
    if (view === 2) {
      add("upper" + end, "μ + 2s " + arrow, down ? "#5946B0" : "#A45604",
        down ? "up" : "plus", d, row => row.stats[d].upper);
      add("lower" + end, "μ − 2s " + arrow, down ? "#087F99" : "#A42374",
        down ? "down" : "cross", d, row => row.stats[d].lower);
    }
    if (view === 5) add("r" + end, "Rᵢ" + arrow, color, mark, d, row => row.stats[d].repeatability);
  }
  if (view === 3 || ((view === 1 || view === 2) && prefs.showMeanBoth))
    add("meanBoth", "Среднее cᵢ", "#075D49", "diamond", "both", row => row.stats.meanBoth);
  if (view === 4) add("Bi", "Разность Bᵢ", "#633BAD", "diamond", "both", row => row.stats.reversal);
  if (view === 5) add("Ri", "Оба направления Rᵢ", "#075D49", "diamond", "both", row => row.stats.repeatabilityBoth);
  return all;
}

export function extent(values: number[]) {
  let min = Infinity, max = -Infinity;
  for (const v of values) if (Number.isFinite(v)) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return min > max ? { min: 0, max: 0 } : { min, max };
}
export function fraction(value: number, { min, max }: ReturnType<typeof extent>) {
  if (min === max) return 0.5;
  if (Number.isFinite(max - min)) return (value - min) / (max - min);
  return (value / 2 - min / 2) / (max / 2 - min / 2);
}
export function line(points: Series["points"], x: (v: number) => number, y: (v: number) => number) {
  let move = true, path = "";
  for (const p of points) {
    if (p.y === null || !Number.isFinite(p.y) || !Number.isFinite(p.x)) { move = true; continue; }
    path += (move ? "M" : "L") + x(p.x) + " " + y(p.y);
    move = false;
  }
  return path;
}
