import { calculateAxis, demoProfile, type AxisRequest } from "../../../src/core/axis";
import { prepareApply, validate, type ActiveTrial } from "../../../src/planning";
import { prepareReport } from "../../../src/reporting/snapshot";
import { emptyPlanForm, planRequest } from "../../../src/web/planModel";
import { newRecord } from "../../../src/web/reportRecord";
import { commitReadings } from "../../../src/web/ux03gData/commands";
import { protocolOf } from "../../../src/web/ux03gData/schema";
import type { FormContext } from "../../../src/web/ux03gData/view";

/** Synthetic only. Same PR-B planner, coordinates, projection, core and report as the App. */
export async function legacyFixture(entry: "achieved" | "deviation" = "deviation") {
  const trialId = "synthetic-legacy-2006";
  const active: ActiveTrial = { trialId, inputRevision: 1, conditionsVersion: "1", frame: null,
    inputs: { profile: demoProfile, axis: { kind: "linear", name: "Y2", fullTravelMm: "1000" }, positions: [] } };
  const form = { ...emptyPlanForm(), confirmed: true, source: "Синтетический паспорт",
    system: "Стенд", positive: "Возрастание Y2", start: "10,000", end: "980", left: "20", right: "960",
    count: "5", choice: "fixed" as const, constraint: "Синтетические цели" };
  const plan = await planRequest(active, form);
  const accepted = await validate(plan, ["20", "195", "423", "680", "960"].map((rawMm,i) =>
    ({ positionId: "synthetic-" + (i+1), rawMm, origin: "manual" })));
  const apply = await prepareApply(active, accepted, accepted.version);
  if (apply.state !== "ready") throw Error("Синтетический план недействителен.");
  const planning = { form, serial: 1, frame: plan.passport.frame, accepted, receipt: apply.receipt };
  const record = newRecord(trialId);
  record.conditions.fields.cycle = "Стандартный цикл";
  record.basisRevision = record.planBasisRevision = "synthetic-b1";
  const request: AxisRequest = { trialId, inputs: apply.inputs, inputRevision: apply.receipt.inputRevision,
    origin: { kind: "synthetic", sourceId: "synthetic-" + entry }, runId: "draft" };
  const p = { ...protocolOf(record), entryMode: entry };
  const inputs = structuredClone(request.inputs);
  for (const row of inputs.positions) for (const direction of ["up", "down"] as const) {
    for (const o of row.observations[direction]) {
      const microns = o.repeat + (direction === "up" ? 0 : 3);
      const delta = "00" + microns;
      if (entry === "achieved") {
        p.coordinates.push({ positionId: row.positionId, targetMm: row.targetMm, direction, repeat: o.repeat,
          raw: row.targetMm + "." + delta, sourceUnit: "mm" });
      } else {
        o.raw = "0." + delta;
        o.sourceUnit = "mm";
      }
    }
  }
  const save = commitReadings({ request, record, planning }, p, inputs);
  if (save.state !== "applied") throw Error(save.message);
  const c = save.next;
  c.record.recordRevision = "synthetic-r1";
  c.request.runId = "synthetic-run-" + entry;
  const current = await calculateAxis(c.request);
  if (current.state !== "research-computed") throw Error("Нет результата.");
  const snapshot = await prepareReport(c.record, c.request, current, c.planning, () => true);
  if (!snapshot) throw Error("Нет снимка.");
  return { ...c, stale: false, current, snapshot } satisfies FormContext;
}
