import { sources, type ReportSnapshot } from "../../reporting/snapshot";
import type { AxisField, Source } from "../../core/aggregate";
import { exactBinary, fromBits, rationalBits } from "../../core/binary64";
import { Q, zero } from "../../core/rational";
import { displayNumber } from "../model";

export type Row = ReportSnapshot["rows"][number];
export type PanelProps = { uncertainty?:string; snapshot: ReportSnapshot; selected: string; select: (id: string) => void };
export const arrow = { down: "↓", up: "↑", both: "↕" };
export function order(s: ReportSnapshot): ("down" | "up")[] {
  return s.record.presentation.downFirst ? ["down", "up"] : ["up", "down"];
}

const fixed = [2, 6].map(n => new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: n, maximumFractionDigits: n, useGrouping: false,
}));
export function fmt(n: number, digits: 2 | 6 | "full" = 6) {
  if (!Number.isFinite(n)) return "нет данных";
  if (digits === "full") return displayNumber(n);
  const a = Math.abs(n);
  if (a >= 1e10 || (a > 0 && a < (digits === 2 ? 0.005 : 0.0000005))) {
    if (digits === 2 && a >= 0.0000005 && a < 0.005) return fmt(n, 6);
    return n.toExponential(digits).replace(".", ",").replace(/^-/, "−");
  }
  return fixed[digits === 2 ? 0 : 1].format(n || 0).replace(/^-/, "−");
}

export const groups = [
  ["A", "Погрешность позиционирования", "A_down", "A_up"],
  ["R", "Повторяемость", "R_down", "R_up"],
  ["E", "Систематическое отклонение", "E_down", "E_up"],
  ["M", "Размах двусторонних средних"],
  ["B", "Зона нечувствительности"],
  ["Bbar", "Средняя зона со знаком"],
] as const;

export const metrics: Record<AxisField, [string, string, string, string, string]> = {
  B: ["B", "Зона нечувствительности оси", "Наибольшая по модулю разность средних встречных подходов.", "maxᵢ |Bᵢ|", "3.13"],
  Bbar: ["B̄", "Средняя зона нечувствительности", "Среднее по позициям с сохранением знаков. Разности разных знаков могут компенсировать друг друга.", "Σᵢ Bᵢ / m", "3.14"],
  M: ["M", "Размах двусторонних средних", "В каждой позиции сначала объединяют средние двух направлений. Затем сравнивают центры этих пар.", "maxᵢ cᵢ − minᵢ cᵢ", "3.21"],
  E_down: ["E↓", "Систематическое отклонение ↓", "Размах средних при движении в отрицательном направлении.", "maxᵢ μᵢ↓ − minᵢ μᵢ↓", "3.19"],
  E_up: ["E↑", "Систематическое отклонение ↑", "Размах средних при движении в положительном направлении.", "maxᵢ μᵢ↑ − minᵢ μᵢ↑", "3.19"],
  E: ["E", "Двустороннее систематическое отклонение", "Размах всех направленных средних. Каждая позиция даёт два значения.", "maxᵢ,ᵈ μᵢᵈ − minᵢ,ᵈ μᵢᵈ", "3.20"],
  R_down: ["R↓", "Повторяемость позиционирования ↓", "Самая широкая полоса от μ − 2s до μ + 2s в отрицательном направлении.", "maxᵢ Rᵢ↓", "3.18"],
  R_up: ["R↑", "Повторяемость позиционирования ↑", "Самая широкая полоса от μ − 2s до μ + 2s в положительном направлении.", "maxᵢ Rᵢ↑", "3.18"],
  R: ["R", "Двусторонняя повторяемость позиционирования", "В каждой позиции берут максимум трёх кандидатов. Наибольший из этих результатов характеризует ось.", "maxᵢ Rᵢ", "3.18"],
  A_down: ["A↓", "Погрешность позиционирования ↓", "Расстояние между крайними границами с учётом разброса в отрицательном направлении.", "maxᵢ Hᵢ↓ − minᵢ Lᵢ↓", "3.22"],
  A_up: ["A↑", "Погрешность позиционирования ↑", "Расстояние между крайними границами с учётом разброса в положительном направлении.", "maxᵢ Hᵢ↑ − minᵢ Lᵢ↑", "3.22"],
  A: ["A", "Двусторонняя погрешность позиционирования", "Верхнюю и нижнюю границы ищут независимо по всем позициям и обоим направлениям.", "maxᵢ,ᵈ Hᵢᵈ − minᵢ,ᵈ Lᵢᵈ", "3.23"],
};

// Explanatory numerator only. The snapshot has Bbar but no sum. Sum the represented
// observations exactly, dividing once by n. Never derive an axis result from this.
export function signedTotal(rows: Row[]) {
  let sum = zero;
  for (const row of rows) {
    for (const o of row.up) sum = sum.add(exactBinary(o.um));
    for (const o of row.down) sum = sum.sub(exactBinary(o.um));
  }
  return fromBits(rationalBits(sum.div(new Q(5n))));
}

function operand(row: Row, { direction: d, kind }: Pick<Source, "direction" | "kind">) {
  const p = row.stats;
  if (kind === "B_abs_max") return Math.abs(p.reversal);
  if (kind === "R_max") return p.repeatabilityBoth;
  if (d === "both") return p.meanBoth;
  if (kind.startsWith("R_")) return p[d].repeatability;
  if (kind.startsWith("lower")) return p[d].lower;
  if (kind.startsWith("upper")) return p[d].upper;
  return p[d].mean;
}

// The core compares protected expressions. Two distinct expressions may publish
// the same binary64 statistic. Report such addresses separately, never as winners.
export function operands(s: ReportSnapshot, field: AxisField) {
  const rows = new Map(s.rows.map(r => [r.stats.positionId, r]));
  return sources[field].map(kind => {
    const winners = s.result.extrema[kind];
    const addresses = winners.map(w => ({ row: rows.get(w.positionId)!, d: w.direction }));
    const value = operand(addresses[0].row, winners[0]);
    const selected = new Set(winners.map(w => w.direction + ":" + w.positionId));
    const dirs = kind.endsWith("_up") || kind.endsWith("_down") ||
      kind.startsWith("R_") || winners[0].direction === "both" ? [winners[0].direction] : order(s);
    const matches = s.rows.flatMap(row => dirs.flatMap(d =>
      !selected.has(d + ":" + row.stats.positionId) && operand(row, { direction: d, kind }) === value
        ? [{ row, d }] : []));
    return { kind, value, addresses, matches };
  });
}
