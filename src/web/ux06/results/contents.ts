import { documentReadiness } from "../../../reporting/readiness";
import { modeView } from "../../ux03gModes/passport";
import { metrics } from "../../ux03gResults/data";
import type { Model } from "./source";
import type { Port } from "./contract";

// Only a read model for the contents screen. This is not an issue token.
// Work 11.2 still needs the active FormContext, verified ledger and channel gate.
export function describeContents(m: Model, port: Port) {
  const s = m.source;
  const t = s.kind === "mode" ? s.trial : null;
  const snapshot = s.kind === "legacy" ? s.snapshot : null;
  const run = snapshot?.runKey ?? t!.runs.find(x => x.runId === m.runId)!;
  const missing = snapshot ? documentReadiness(snapshot.record).missing.map(x => ({fieldId:x.field,message:x.hint})) :
    modeView(t!.passport, t!.plan.spec, t, true, "").missing;
  const meta = snapshot?.record.reportMeta ?? t!.passport;
  const machine = snapshot?.record.machine ?? t!.passport;
  const plan = t?.plan;
  return {
    branch: s.kind, trialId: run.trialId, runId: run.runId, inputRevision: run.inputRevision,
    recordRevision: snapshot?.record.recordRevision ?? t!.recordRevision,
    basisRevision: snapshot?.record.basisRevision ?? t!.basisRevision,
    inputDigest: run.inputDigest, profile: plan?.profileId ?? snapshot!.runKey.profileId,
    policy: snapshot?.runKey.numericalPolicyVersion ?? t!.runs.find(x=>x.runId===m.runId)!.policy,
    travel: plan?.fullTravel ?? snapshot?.result.inputSnapshot.axis.fullTravelMm,
    positive: plan?.spec.positive ?? snapshot?.acceptedPlan?.request.passport.frame?.positiveDirection,
    cycle: plan ? "Стандартный" : snapshot?.record.conditions.fields.cycle,
    limitations: snapshot?.assessment.reasons ?? plan!.warnings,
    profileVersion: plan?.profileVersion ?? snapshot!.runKey.profileVersion, planDigest: t?.planDigest,
    outputVersion: snapshot?.outputVersion, reportId: snapshot?.reportId,
    passport: [meta.title, meta.date, machine.model, machine.serial || machine.inventory],
    missing, statuses: port.statuses, axis: m.axis, unit: m.unit, targetUnit: m.xUnit,
    origin: snapshot?.origin.kind ?? (t!.imports.length ? "Есть история импорта" : "Запись испытания"),
    count: m.stats.length * m.n * 2, symbols: m.fields.map(k=>metrics[k][0]),
    targets: m.targets, series: m.views.map(v=>m.lines(v,1).map(l=>l.id)),
    coverage: plan ? (m.section ? "Согласованный участок" : "Полный ход") +
      " · " + plan.rangeStart + "…" + plan.rangeEnd + " " + m.xUnit :
      snapshot?.acceptedPlan ? "По принятому плану" : "Основание охвата не подтверждено",
  };
}
