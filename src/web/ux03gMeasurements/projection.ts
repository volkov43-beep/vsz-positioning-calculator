import type { AxisInputs } from "../../core/axis";
import { canonicalSnapshot } from "../../core/snapshot";
import { convert, conversionVersion, directions } from "../../excel/horizontal/plan";
import type { Coordinate, Protocol } from "../ux03gData/schema";
import type { PlanSession } from "../planModel";
import type { TrialRecord } from "../reportRecord";

export const addressKey = (v: Pick<Coordinate, "positionId" | "direction" | "repeat">) =>
  JSON.stringify([v.positionId, v.direction, v.repeat]);

/** A half-entered number stays editable, but never keeps a previous calculable value. */
export function project(raw: string | null, target: string) {
  if (raw == null || raw === "") return null;
  try { return convert("achieved", "mm", raw, target); }
  catch { return null; }
}
export function projectInputs(inputs: AxisInputs, coordinates: Coordinate[]): AxisInputs {
  const map = new Map(coordinates.map(c => [addressKey(c), c]));
  return { ...inputs, positions: inputs.positions.map(row => {
    const series = (direction: Coordinate["direction"]) => row.observations[direction].map(({ repeat }) => {
      const c = map.get(addressKey({ positionId: row.positionId, direction, repeat }));
      if (c && c.targetMm !== row.targetMm) throw Error("Изменена цель для достигнутой координаты.");
      return { repeat, raw: project(c?.raw ?? null, row.targetMm), sourceUnit: "um" as const };
    });
    return { ...row, observations: { down: series("down"), up: series("up") } };
  }) };
}
export function consistent(p: Protocol, inputs: AxisInputs) {
  if (p.entryMode !== "achieved" || p.projection !== conversionVersion) return false;
  const rows = new Map(inputs.positions.map(row => [row.positionId, row.targetMm]));
  if (p.coordinates.some(c => rows.get(c.positionId) !== c.targetMm || c.sourceUnit !== "mm") ||
      new Set(p.coordinates.map(addressKey)).size !== p.coordinates.length) return false;
  const expected = projectInputs(inputs, p.coordinates);
  return inputs.positions.every((row,i) => directions.every(d =>
    row.observations[d].every((v,j) => v.sourceUnit === "um" &&
      (v.raw === "" ? null : v.raw) === expected.positions[i].observations[d][j].raw)));
}

// A preview and edited planner settings are never evidence of an accepted plan.
export function planReady(r: TrialRecord, inputs: AxisInputs, s: PlanSession) {
  const { accepted: plan, receipt, frame } = s;
  return !!(plan && receipt && r.planBasisRevision && r.planBasisRevision === r.basisRevision &&
    plan.state === "draft" && plan.profile.state === "short" && plan.request.passport.travelConfirmed &&
    inputs.axis.kind === "linear" && inputs.axis.name.trim() && inputs.positions.length >= 5 &&
    plan.request.passport.name === inputs.axis.name && plan.request.passport.fullTravelMm === inputs.axis.fullTravelMm &&
    frame?.system.trim() && frame.positiveDirection.trim() && canonicalSnapshot(frame) === canonicalSnapshot(plan.request.passport.frame) &&
    receipt.trialId === r.trialId && plan.request.base.trialId === r.trialId && receipt.proposalVersion === plan.version &&
    receipt.conditionsVersion === String(s.serial) && receipt.conditionsVersion === plan.request.base.conditionsVersion &&
    plan.positions.length === inputs.positions.length && plan.positions.every((v,i) =>
      v.positionId === inputs.positions[i].positionId && (v.executableMm ?? v.rawMm) === inputs.positions[i].targetMm));
}
export function projectionReady(record: TrialRecord, inputs: AxisInputs, session: PlanSession) {
  const p = record.protocol;
  return p?.entryMode !== "achieved" || (p.edition === "2006" && planReady(record, inputs, session) && consistent(p,inputs));
}
