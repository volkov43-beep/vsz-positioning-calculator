import type { Proposal } from "../planning";
import type { StoredPayload } from "./file";

/** Only call with a validated aggregate for the trial being resumed. A previousTargets row
 * is evidence that an ID was used, not a candidate for matching a current coordinate. */
export function rememberPositionIds(ids: Set<string>, payload: StoredPayload) {
  function collect(rows: readonly { positionId: string }[]) {
    for (const row of rows) ids.add(row.positionId);
  }
  function collectPlan(plan?: Proposal | null) {
    if (!plan || plan.request.base.trialId !== payload.trial.trialId) return;
    collect(plan.positions);
    if (plan.request.previousTargets) collect(plan.request.previousTargets.positions);
  }
  collect(payload.trial.inputs.positions);
  collectPlan(payload.trial.planning.accepted);
  for (const run of payload.runs) collect(run.inputSnapshot.positions);
  for (const report of payload.reports) collectPlan(report.reportSnapshot.acceptedPlan);
}
