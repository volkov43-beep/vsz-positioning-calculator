import { isCurrentAxisResult, type AxisRequest, type AxisResult } from "../core/axis";
import type { AxisField, Extremum } from "../core/aggregate";
import { decimalString } from "../planning/decimal";
import { readPosition } from "../core/input";
import { capturePreview, type ReportPreview, type TrialRecord } from "../web/reportRecord";
import type { PlanSession } from "../web/planModel";
import { displayNumber, type Success } from "../web/model";

import { reportOutputVersion, type ReportOutputVersion } from "./outputVersion";

export const families = [
  ["Точность позиционирования", "A", "A_up", "A_down"],
  ["Систематическое позиционное отклонение", "E", "E_up", "E_down"],
  ["Среднее двустороннее позиционное отклонение", "M", null, null],
  ["Повторяемость позиционирования", "R", "R_up", "R_down"],
  ["Зона нечувствительности", "B", null, null],
  ["Средняя зона нечувствительности", "Bbar", null, null],
] as const;

export const sources: Record<AxisField, readonly Extremum[]> = {
  A: ["upper_max", "lower_min"],
  A_up: ["upper_max_up", "lower_min_up"],
  A_down: ["upper_max_down", "lower_min_down"],
  E: ["mean_max", "mean_min"],
  E_up: ["mean_max_up", "mean_min_up"],
  E_down: ["mean_max_down", "mean_min_down"],
  M: ["mean_both_max", "mean_both_min"],
  R: ["R_max"],
  R_up: ["R_up_max"],
  R_down: ["R_down_max"],
  B: ["B_abs_max"],
  Bbar: [],
};

export function quantity(value: number, unit: "мкм" | "мкм²" | "мм" = "мкм") {
  return {
    value,
    machine: String(value),
    display: displayNumber(value),
    unit,
    rule: "demo-1",
    status: "proposed",
  } as const;
}

function reportRows(result: Success) {
  const positions = new Map(result.positions.map((p) => [p.positionId, p]));
  let previous: ReturnType<typeof readPosition>["target"] | undefined;
  const rows = result.inputSnapshot.positions.map((source, index) => {
    const stats = positions.get(source.positionId);
    if (!stats) throw Error("Нарушена связь позиции с расчётом.");
    positions.delete(source.positionId);
    // The core parser verifies and sorts the five named repeats and performs the unit conversion.
    const { traces, target } = readPosition(source);
    const intervalMm = previous ? decimalString(target.d.sub(previous.d)) : null;
    previous = target;
    const observations = (direction: "up" | "down") =>
      traces[direction].map((trace) => ({
        repeat: trace.address.repeat!,
        raw: trace.raw!,
        sourceUnit: trace.sourceUnit,
        um: trace.binary64,
      }));
    return {
      order: index + 1,
      stats,
      targetRaw: source.targetMm,
      intervalMm,
      up: observations("up"),
      down: observations("down"),
    };
  });
  if (positions.size || rows.length !== result.positions.length)
    throw Error("Состав позиций расходится со снимком.");
  return rows;
}

function freezeTree<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeTree(child);
  }
  return value;
}

/** Finalize an owned preview and a copy of its linked run, including the exact raw rows. */
export function materializeReport(preview: ReportPreview, result: Success, outputVersion: ReportOutputVersion = reportOutputVersion) {
  const copy = structuredClone(result);
  return freezeTree({ ...preview, outputVersion, result: copy, rows: reportRows(copy) });
}

/** Check the live document again after the asynchronous digest. A stale attempt publishes nothing. */
export async function prepareReport(
  record: TrialRecord,
  request: AxisRequest,
  result: AxisResult,
  plan: PlanSession,
  stillCurrent: () => boolean,
) {
  if (
    result.state !== "research-computed" ||
    !(await isCurrentAxisResult(result, request)) ||
    !stillCurrent()
  )
    return null;
  return materializeReport(capturePreview(record, request, result, plan), result);
}
export type ReportSnapshot = NonNullable<Awaited<ReturnType<typeof prepareReport>>>;
