import type { AxisInputs } from "../../core/axis";
import { canonicalSnapshot } from "../../core/snapshot";
import { recorded } from "../../storage/protocol";
import { blockedPositionEdit, type PlanSession } from "../planModel";
import type { TrialRecord } from "../reportRecord";

/** Run before installing a proposed axis, plan or matrix, and again in the transaction.
 * The planner retains ownership of proposal validation, reservations and receipts. */
export function inputConflict(
  record: TrialRecord, before: AxisInputs, frame: PlanSession["frame"],
  after: AxisInputs, nextFrame: PlanSession["frame"], history?: ReadonlySet<string>,
) {
  if (blockedPositionEdit(before,after,history)) return "target";
  const next = new Map(after.positions.map(r => [r.positionId,r]));
  const bound = new Set(record.protocol?.rows.exceptions?.map(r => r.values.positionId).filter(Boolean));
  for (const old of before.positions) {
    const row = next.get(old.positionId);
    if (bound.has(old.positionId) && row?.targetMm !== old.targetMm) return "dwell";
    if (!row) continue;
    for (const dir of ["down","up"] as const) for (const value of old.observations[dir]) {
      if (value.raw === null || value.raw === "") continue;
      const cell = row.observations[dir].find(o => o.repeat === value.repeat);
      if (cell?.sourceUnit !== value.sourceUnit) return "unit";
    }
  }
  for (const c of record.protocol?.coordinates ?? [])
    if (next.get(c.positionId)?.targetMm !== c.targetMm) return "target";
  if (recorded(record,before)) {
    if (before.axis.name.trim() && before.axis.name !== after.axis.name) return "axis";
    if (canonicalSnapshot(frame) !== canonicalSnapshot(nextFrame)) return "frame";
  }
  return null;
}
