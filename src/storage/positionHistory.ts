import type { Proposal } from "../planning";
import { readMm } from "../planning/decimal";
import type { StoredPayload } from "./file";

function remember(ids: Set<string>, id: string, mm: string, physicalOnly: boolean) {
  if (!ids.has(id) && (!physicalOnly || (mm.trim() && readMm(mm, "targetMm", [])))) ids.add(id);
}

export function rememberInputTargets(ids: Set<string>, rows: readonly { positionId: string; targetMm: string }[], physicalOnly = true) {
  for (const row of rows) remember(ids, row.positionId, row.targetMm, physicalOnly);
}

export function rememberPlanTargets(ids: Set<string>, trialId: string, plan?: Proposal | null, physicalOnly = true) {
  if (!plan || plan.request.base.trialId !== trialId) return;
  for (const row of plan.positions) remember(ids, row.positionId, row.executableMm ?? row.rawMm, physicalOnly);
  if (plan.request.previousTargets) rememberInputTargets(ids, plan.request.previousTargets.positions, physicalOnly);
}

/** Allocation reserves every ID. A manual edit is physically bound only by an actual
 * historical target. A draft's current rows alone do not establish such a binding. */
export function rememberPositionIds(ids: Set<string>, payload: StoredPayload, scope: "all" | "history" | "checkpoint" = "all") {
  const { trial } = payload;
  const physicalOnly = scope !== "all";
  if (scope !== "history") rememberInputTargets(ids, trial.inputs.positions, physicalOnly);
  rememberPlanTargets(ids, trial.trialId, trial.planning.accepted, physicalOnly);
  for (const run of payload.runs) rememberInputTargets(ids, run.inputSnapshot.positions, physicalOnly);
  for (const report of payload.reports) rememberPlanTargets(ids, trial.trialId, report.reportSnapshot.acceptedPlan, physicalOnly);
}
