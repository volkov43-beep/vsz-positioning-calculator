import { demoProfile } from "../../../src/core/contracts";
import { prepareApply, validate, type ActiveTrial } from "../../../src/planning";
import { readTrial } from "../../../src/storage/trial";
import { emptyPlanForm, planRequest } from "../../../src/web/planModel";
import { newRecord } from "../../../src/web/reportRecord";
import { protocolOf } from "../../../src/web/ux03gData/schema";
import type { Mode } from "../../../src/excel/horizontal/plan";

export const synthetic = ["0", "190", "460", "640", "995"];
export async function saved(mode: Mode, targets = synthetic, axis = "X", id = "g2-check") {
  const travel = String(Math.min(2000, 200 * targets.length));
  const active: ActiveTrial = { inputs: { axis: { name: axis, kind: "linear", fullTravelMm: travel },
    profile: demoProfile, positions: [] }, trialId: id, conditionsVersion: "1", inputRevision: 1, frame: null };
  const form = { ...emptyPlanForm(), system: "Стенд", positive: "Вправо", source: "Тест",
    confirmed: true, start: "0", end: travel, left: targets[0], right: targets.at(-1)!,
    count: String(targets.length), choice: "fixed" as const, constraint: "Заданные позиции" };
  const request = await planRequest(active, form);
  const accepted = await validate(request, targets.map((rawMm, i) =>
    ({ positionId: "id-" + (i + 1), rawMm, origin: "manual" })));
  const applied = await prepareApply(active, accepted, accepted.version);
  if (applied.state !== "ready") throw Error(JSON.stringify([accepted.findings, accepted.rules]));
  const base = newRecord(id);
  return readTrial({ ...base, basisRevision: "b1", recordRevision: "r1", planBasisRevision: "b1",
    planning: { form, serial: 1, accepted, receipt: applied.receipt, frame: request.passport.frame },
    inputs: applied.inputs, origin: { kind: "synthetic", sourceId: "control" }, entryStatus: "draft",
    protocol: { ...protocolOf(base), entryMode: mode }, inputRevision: applied.receipt.inputRevision });
}
