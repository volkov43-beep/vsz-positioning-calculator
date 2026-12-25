import { axisFields, type AxisField } from "../../../core/aggregate";
import { pair } from "../../../excel/horizontal/plan";
import { sources } from "../../../reporting/snapshot";
import { series, type Series } from "../../ux03gResults/series";
import { seriesFor } from "../../ux03gModes/ModeResults";
import type { Direction, Point, Source } from "./contract";

const units = { mm: "мм", um: "мкм", deg: "°", arcsec: "″" };
export const address = (i: number, side: Direction, repeat: number) =>
  pair(i)[side === "down" ? 0 : 1] + (3 + repeat);
export const chartKeys = ["raw", "mean", "bounds", "meanBoth", "reversal", "repeatability"];

// PR-C verifies the document, digests and expressions before supplying either object.
// Also reject mixed pairs here. Never fall back to a historical run or recompute an axis.
export function project(source: Source) {
  const legacy = source.kind === "legacy" ? source.snapshot : null;
  const mode = source.kind === "mode" ? source : null;
  const plan = mode?.trial.plan;
  const n = plan?.n ?? 5;
  const fields = axisFields.filter(k => n === 5 || !/^[AR]/.test(k));
  const values: Partial<Record<AxisField, number>> = legacy?.result.axis ?? mode!.math.metrics;
  const stats = legacy?.rows.map(r => r.stats) ?? mode!.math.positions;
  const extrema = legacy?.result.extrema ?? mode!.math.extrema;
  const runId = legacy?.runKey.runId ?? mode!.runId;
  if (!runId || !stats.length || ![1, 5].includes(n) || Object.keys(values).length !== fields.length ||
    fields.some(k => !Number.isFinite(values[k]) || sources[k].some(name => !extrema[name]?.length))) return null;
  if (legacy) {
    const { runKey: key, result, record } = legacy;
    if (record.trialId !== key.trialId || !key.inputDigest || result.key.trialId !== key.trialId ||
      result.key.runId !== runId || result.key.inputDigest !== key.inputDigest ||
      result.key.inputRevision !== key.inputRevision || result.positions.length !== stats.length ||
      legacy.rows.some((r,i) => r.stats.positionId !== result.positions[i].positionId ||
        r.down.length !== n || r.up.length !== n)) return null;
  } else if (mode && plan) {
    const t = mode.trial, run = t.runs.find(r => r.runId === runId);
    if (!run || t.activeRunId !== runId || run.trialId !== t.trialId || !run.inputDigest ||
      run.inputRevision !== t.inputRevision || run.recordRevision !== t.recordRevision ||
      run.basisRevision !== t.basisRevision || fields.some(k => run.metrics[k] !== String(values[k])) ||
      plan.blockers.length || plan.spec.cycle !== "standard" || plan.spec.directions !== "both" ||
      stats.length !== plan.positions.length || t.rows.length !== stats.length || run.rows.length !== stats.length ||
      t.rows.some((r,i) => r.positionId !== plan.positions[i].positionId || r.positionId !== stats[i].positionId ||
        run.rows[i].positionId !== r.positionId || (["down","up"] as const).some(d =>
          r[d].length !== n || r[d].some((v,j) => v !== run.rows[i][d][j])))) return null;
  }
  const unit = units[plan?.deviationUnit ?? "um"], xUnit = units[plan?.targetUnit ?? "mm"];
  function reading(i: number, d: Direction, j: number) {
    if (!legacy) return { raw: mode!.trial.rows[i][d][j-1], unit: units[plan!.spec.sourceUnit] };
    const row = legacy.rows[i], protocol = legacy.record.protocol;
    const coord = protocol?.entryMode === "achieved" && protocol.coordinates.find(c =>
      c.positionId === row.stats.positionId && c.direction === d && c.repeat === j && c.targetMm === row.targetRaw);
    if (coord) return { raw: coord.raw, unit: "мм" };
    const obs = row[d].find(o => o.repeat === j)!;
    return { raw: obs.raw, unit: obs.sourceUnit === "mm" ? "мм" : "мкм" };
  }
  const views = n === 5 ? [0,1,2,3,4,5] : [0,1,3,4];
  function lines(view: number, repeat: number): Series[] {
    if (!views.includes(view) || !Number.isInteger(repeat) || repeat < 1 || repeat > n) return [];
    return legacy ? series(legacy, view, repeat) : seriesFor({
      plan: plan!, rows: mode!.trial.rows, math: mode!.math
    }, view, repeat);
  }
  const targets = legacy?.rows.map(r => r.targetRaw) ?? plan!.positions.map(p => p.target);
  return { source, fields, values, runId, stats, targets, unit, xUnit, n, lines, views, reading,
    axis: legacy?.result.inputSnapshot.axis.name ?? plan!.spec.axisName,
    edition: plan?.spec.edition ?? "2006", section: plan?.extent === "agreed-section",
    input: plan?.spec.entry ?? legacy?.record.protocol?.entryMode ?? "deviation" };
}
export type Model = NonNullable<ReturnType<typeof project>>;
export function locate(m: Model, p: Point) {
  const i = m.stats.findIndex(s => s.positionId === p.positionId), v = chartKeys.indexOf(p.metric);
  if (m.runId !== p.runId || i < 0 || !m.views.includes(v) || p.series.startsWith("raw") !== (p.repeat !== null)) return null;
  const entry = m.lines(v, p.repeat ?? 1).find(s => s.id === p.series && s.direction === p.direction);
  return entry && entry.points[i].y !== null ? { i, v } : null;
}
