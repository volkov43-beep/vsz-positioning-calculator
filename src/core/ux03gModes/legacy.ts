import { axisFields } from "../aggregate";
import { calculateAxis, isCurrentAxisResult } from "../axis";
import { normalize } from "../input";
import { canonicalSnapshot } from "../snapshot";
import { materializeReport } from "../../reporting/snapshot";
import { captureTrial, readInstant } from "../../storage/trial";
import { id } from "../../storage/validation";
import { activeTrial, planRequest } from "../../web/planModel";
import { acceptedFor, assessRecord } from "../../web/reportRecord";
import { hasInvalidLabels, protocolOf } from "../../web/ux03gData/schema";
import { hasCurrent, type FormContext } from "../../web/ux03gData/view";
import { planReady } from "../../web/ux03gMeasurements/projection";
import type { UContext } from "./context";

function mm(raw: string | null, field: string) {
  return normalize(raw, "mm", { field }, "mm").normalized;
}

// Live receipt and form are absent from ReportSnapshot. The owning App must also
// guard pending edits (including a change followed by an undo) and trial switches.
function fingerprint(c: FormContext) {
  const { request, record, planning, current, snapshot } = c;
  const { form, serial, frame, accepted, receipt } = planning;
  return canonicalSnapshot({ request, record, current, snapshot, planning: { form, serial, frame, accepted, receipt } });
}

/** Project only a current PR-B result. A diagnostic rejects the Promise without a fallback context. */
export async function legacyUContext(active: FormContext, live: () => boolean): Promise<UContext> {
  const available = () => live() && !active.stale && active.save?.state !== "conflict" &&
    (active.referenceEdition === undefined || active.referenceEdition === "2006");
  if (!available() || !active.snapshot || !active.current || !hasCurrent(active))
    throw Error("Нет актуального расчёта 2006 и его снимка для открытого испытания.");
  const { snapshot, current, planning, record, request } = active;
  const plan = acceptedFor(record, request.inputs, planning);
  if (!plan || !planReady(record, request.inputs, planning) || !planning.receipt)
    throw Error("Нужен действующий принятый план с подтверждённым ходом и квитанцией.");
  if (protocolOf(record).edition !== "2006" || hasInvalidLabels(record))
    throw Error("Проверьте редакцию 2006 и поля протокола.");
  // PR-B stores a free-text cycle. The 5+5 shape alone does not identify a cycle.
  const cycle = record.conditions.fields.cycle?.trim().toLowerCase();
  if (!cycle || !["стандартный", "стандартный цикл", "стандартный 5+5", "standard"].includes(cycle))
    throw Error("Для передачи данных укажите стандартный цикл в поле «Цикл измерений».");
  const initial = fingerprint(active);
  const trial = await captureTrial(request, record, planning);
  const settings = await planRequest(activeTrial(request, planning), planning.form);
  // The previous targets and the base predate the application of this plan.
  const { base, previousTargets: previous, ...original } = plan.request;
  const { base: now, previousTargets: targets, ...present } = settings;
  if (canonicalSnapshot(original) !== canonicalSnapshot(present))
    throw Error("Настройки отличаются от принятых. Проверьте план повторно.");
  if (!current.key.inputDigest || !(await isCurrentAxisResult(current, request)))
    throw Error("Изменились входные данные, профиль или версия расчёта.");

  // Validate the numbers in the report separately from the input digest.
  const checked = await calculateAxis(request);
  if (checked.state !== "research-computed" || canonicalSnapshot(checked) !== canonicalSnapshot(current))
    throw Error("Расчёт не воспроизводится по текущим измерениям.");
  id(snapshot.reportId, "reportId");
  const expected = materializeReport(structuredClone({
    reportId: snapshot.reportId, generatedAt: readInstant(snapshot.generatedAt, "generatedAt"),
    runKey: checked.key, origin: checked.origin, record, acceptedPlan: plan,
    assessment: assessRecord(record, request.inputs, planning), executionPurpose: checked.executionPurpose,
    methodStatus: checked.methodStatus, budgetStatus: checked.budgetStatus, productionEligible: checked.productionEligible,
  }), checked);
  if (canonicalSnapshot(snapshot) !== canonicalSnapshot(expected))
    throw Error("Снимок не соответствует текущему запуску, плану или редакции записи.");
  if (!available() || initial !== fingerprint(active))
    throw Error("Состояние испытания изменилось во время проверки.");

  const { runId, inputRevision, profileId, profileVersion, numericalPolicyVersion } = snapshot.runKey;
  const { axis } = trial.inputs;
  const { section } = plan.request;
  const [row] = expected.rows;
  return Object.freeze({
    schema: "vsz-uncertainty-context-1", trialId: trial.trialId, runId, inputRevision,
    inputDigest: current.key.inputDigest, recordRevision: trial.recordRevision, basisRevision: trial.basisRevision,
    profileId, profileVersion, numericalPolicyVersion, edition: "2006", axisKind: axis.kind, axisName: axis.name,
    targetUnit: "mm", deviationUnit: "um", fullTravel: mm(axis.fullTravelMm, "fullTravelMm"),
    // PR-B does not encode a structured attestation of full or agreed coverage.
    extent: "unknown", rangeStart: mm(section.startMm, "startMm"), rangeEnd: mm(section.endMm, "endMm"),
    cycle: "standard", repeats: Object.freeze({ up: row.up.length, down: row.down.length }),
    applicability: checked.applicability.state,
    metrics: Object.freeze(Object.fromEntries(axisFields.map(k => [k, String(checked.axis[k])]))),
    series: Object.freeze(checked.positions.map(p => Object.freeze({
      positionId: p.positionId, upSd: String(p.up.sd), downSd: String(p.down.sd), reversal: String(p.reversal),
    }))),
  });
}

/** Verify a previously projected context before consuming it with this live legacy trial. */
export async function verifyLegacyUContext(candidate: unknown, active: FormContext, live: () => boolean) {
  const reference = await legacyUContext(active, live);
  if (!live() || canonicalSnapshot(candidate) !== canonicalSnapshot(reference))
    throw Error("Снимок не соответствует текущему расчёту 2006 и его единицам.");
  return reference;
}
