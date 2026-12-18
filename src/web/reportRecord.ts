import { projectionReady } from "./ux03gMeasurements/projection";
import { impactOf, supported, type Protocol } from "./ux03gData/schema";
import type { AxisInputs, AxisRequest } from "../core/axis";
import { canonicalSnapshot } from "../core/snapshot";
import { hasEnteredObservations } from "../planning/changes";
import { fields, type FieldDefinition, type Group } from "./reportFields";
import type { PlanSession } from "./planModel";
import { travelEntry, type Success } from "./model";

type Values = Partial<Record<string, string>>;
export interface Temperature { id: string; location: string; start: string; end: string }
export interface ViewOptions {
  downFirst: boolean; showObservations: boolean; showMeanBoth: boolean;
}
export interface TrialRecord {
  protocol?: Protocol;
  trialId: string;
  recordRevision: string;
  createdAt: string;
  updatedAt: string;
  basisRevision: string;
  planBasisRevision: string | null;
  machine: Values;
  conditions: { fields: Values; temperatures: Temperature[] };
  reportMeta: Values;
  presentation: ViewOptions & { locale: "ru-RU"; coordinateUnit: "mm"; deviationUnit: "um"; formatterVersion: "demo-1"; displayStep: null };
}
export function newRecord(trialId: string): TrialRecord {
  const now = new Date().toISOString(), revision = crypto.randomUUID();
  return { trialId, createdAt: now, updatedAt: now, recordRevision: revision, basisRevision: revision,
    planBasisRevision: null, machine: {}, conditions: { fields: {}, temperatures: [] }, reportMeta: {},
    presentation: { downFirst: true, showObservations: false, showMeanBoth: false, locale: "ru-RU", coordinateUnit: "mm", deviationUnit: "um", formatterVersion: "demo-1", displayStep: null } };
}

export function revise(record: TrialRecord, mode: "description" | "engineering" | "plan"): TrialRecord {
  const revision = crypto.randomUUID();
  return { ...record, updatedAt: new Date().toISOString(), recordRevision: revision,
    basisRevision: mode === "description" ? record.basisRevision : revision,
    planBasisRevision: mode === "plan" ? revision : record.planBasisRevision };
}
export function fieldValue(record: TrialRecord, f: FieldDefinition) {
  const values = f.area === "conditions" ? record.conditions.fields : record[f.area];
  return values[f.key] ?? (f.kind === "fact" ? "unknown" : "");
}
export function relevant(record: TrialRecord, f: FieldDefinition) {
  return !f.when || f.when[1].includes(record.conditions.fields[f.when[0]] ?? "unknown");
}
export type MetadataChange =
  | { key: string; value: string; sameObject?: boolean }
  | { temperatures: Temperature[] }
  | { view: keyof ViewOptions; enabled: boolean };
export function updateRecord(record: TrialRecord, inputs: AxisInputs, change: MetadataChange): TrialRecord {
  if ("view" in change) {
    if (record.presentation[change.view] === change.enabled) return record;
    return revise({ ...record, presentation: { ...record.presentation, [change.view]: change.enabled } }, "description");
  }
  if ("temperatures" in change) {
    if (canonicalSnapshot(change.temperatures) === canonicalSnapshot(record.conditions.temperatures)) return record;
    return revise({ ...record, conditions: { ...record.conditions, temperatures: change.temperatures.map(p => ({ ...p })) } }, "engineering");
  }
  const f = fields.find(item => item.key === change.key);
  if (!f) throw Error("Неизвестное поле записи.");
  const old = fieldValue(record, f);
  if (old === change.value) return record;
  const measured = inputs.positions.some(hasEnteredObservations) ||
    record.protocol?.coordinates.some(c => c.raw !== "" && c.raw !== null);
  const physical = impactOf(f) === "identity" || impactOf(f) === "correction";
  const bound = old.trim() && !(f.kind === "fact" && old === "unknown");
  if (measured && physical && (bound || !change.sameObject))
    throw Error("В испытании есть измерения. Идентичность станка, измерительной цепи и знак закреплены за этой записью. Для другого объекта начните новое испытание.");
  if (f.area === "conditions")
    return revise({ ...record, conditions: { ...record.conditions, fields: { ...record.conditions.fields, [f.key]: change.value } } },
      impactOf(f) === "uncertainty" ? "description" : "engineering");
  return revise({ ...record, [f.area]: { ...record[f.area], [f.key]: change.value } }, f.area === "reportMeta" || f.key === "machineNote" || f.key === "year" ? "description" : "engineering");
}

function decimal(raw: string) {
  const text = raw.trim().replace("−", "-").replace(",", ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const [whole, fraction = ""] = text.replace(/^[+-]/, "").split(".");
  const digits = whole.replace(/^0+/, "") || "0";
  const zero = digits === "0" && !/[1-9]/.test(fraction);
  return { zero, negative: !zero && text.startsWith("-"),
    aboveHundred: digits.length > 3 || digits.length === 3 && (digits > "100" || digits === "100" && /[1-9]/.test(fraction)) };
}
function fieldProblem(f: FieldDefinition, value: string) {
  if (!value.trim() || value === "unknown" && f.kind === "fact") return "не указано";
  if (f.kind === "fact" && !["yes","no","na"].includes(value)) return "выберите ответ";
  if (f.kind === "year" && !/^\d{4}$/.test(value)) return "ожидается четырёхзначный год";
  if (f.kind === "date") {
    const d = new Date(value + "T00:00:00Z");
    if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== value) return "проверьте дату";
  }
  if (f.kind === "time" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return "проверьте время";
  if (f.kind === "unit" && !["мм/мин","м/мин"].includes(value)) return "выберите единицу";
  if (["positive","nonnegative","percent"].includes(f.kind ?? "")) {
    const n = decimal(value);
    if (!n || n.negative || f.kind === "positive" && n.zero || f.kind === "percent" && n.aboveHundred)
      return "проверьте значение и единицу";
  }
  return "";
}
export function acceptedFor(record: TrialRecord, inputs: AxisInputs, session: PlanSession) {
  const plan = session.accepted;
  if (!plan || plan.request.base.trialId !== record.trialId ||
      plan.request.passport.name !== inputs.axis.name || plan.request.passport.fullTravelMm !== inputs.axis.fullTravelMm ||
      plan.positions.length !== inputs.positions.length) return undefined;
  return plan.positions.every((p,i) => p.positionId === inputs.positions[i].positionId &&
    (p.executableMm ?? p.rawMm) === inputs.positions[i].targetMm) ? plan : undefined;
}

export function assessRecord(record: TrialRecord, inputs: AxisInputs, planning: PlanSession) {
  const missing: { key: string; group: Group; label: string; reason: string }[] = [];
  let total = 0;
  function assess(key: string, group: Group, label: string, reason: string) {
    total++;
    if (reason) missing.push({ key, group, label, reason });
  }
  for (const f of fields) {
    const raw = fieldValue(record, f);
    const needsZone = f.key === "timeZone" && (record.reportMeta.startTime || record.reportMeta.endTime);
    if (!relevant(record, f) || f.optional && !raw.trim() && !needsZone) continue;
    assess(f.key, f.group, f.label, fieldProblem(f, raw));
  }
  if (!record.conditions.temperatures.length) assess("temperature-add", "environment", "Точка измерения температуры", "добавьте точку");
  for (const [i,t] of record.conditions.temperatures.entries()) {
    for (const key of ["location","start","end"] as const) {
      const label = { location:"место", start:"температура в начале", end:"температура в конце" }[key];
      assess(t.id + "-" + key, "environment", "Точка " + (i + 1) + " · " + label,
        !t[key].trim() ? "не указано" : key !== "location" && !decimal(t[key]) ? "проверьте значение в °C" : "");
    }
  }
  const reasons: string[] = [];
  const travel = travelEntry(inputs.axis.fullTravelMm);
  const count = inputs.positions.length;
  const shortPlan = count > 0 && count < 5;
  const outside = shortPlan || travel.state === "nonpositive" || travel.state === "above-limit";
  const loaded = record.conditions.fields.unloaded === "no";
  if (travel.hint) reasons.push(travel.hint);
  if (shortPlan) reasons.push("В матрице менее пяти позиций.");
  if (!count) reasons.push("Позиции ещё не заданы.");
  if (loaded) reasons.push("Указана работа с нагрузкой.");
  const plan = acceptedFor(record, inputs, planning);
  const planStatus = !plan ? "Принятого плана нет" : record.planBasisRevision !== record.basisRevision
    ? "Условия изменились после принятия плана · требуется повторная проверка" : "Принятый план";
  if (!plan?.request.passport.travelConfirmed) reasons.push("Источник полного хода не подтверждён принятым планом.");
  if (!plan || record.planBasisRevision !== record.basisRevision) reasons.push(planStatus);
  if (plan && (plan.reversal.left.state !== "geometry-checked" || plan.reversal.right.state !== "geometry-checked"))
    reasons.push("Двусторонний подход требует проверки инженером.");
  if (missing.some(m => m.group !== "trial")) reasons.push("Сведения об установке и условиях неполны.");
  return { missing, total, filled: total - missing.length, completeness: missing.length ? "Реквизиты неполные" : "Реквизиты заполнены",
    applicability: outside ? "Вне поддерживаемого профиля"
      : loaded ? "Нарушены условия испытания"
      : travel.state === "invalid" ? "Некорректный параметр полного хода"
      : "Требует инженерного подтверждения",
    reasons, planStatus, basisRevision: record.basisRevision };
}
export type RecordAssessment = ReturnType<typeof assessRecord>;

// Preserve the core's historical condition-category codes along with the exact missing fields.
export function missingAtRun(review: RecordAssessment, record: TrialRecord) {
  const keys = review.missing.map(m => m.key);
  const temperatureMissing = !record.conditions.temperatures.length || record.conditions.temperatures.some(p =>
    ["location", "start", "end"].some(k => keys.includes(p.id + "-" + k)));
  return temperatureMissing ? [...keys, "temperature"] : keys;
}

export function capturePreview(record: TrialRecord, request: AxisRequest, result: Success, planning: PlanSession) {
  const k = result.key;
  if (!supported(record) || !projectionReady(record, request.inputs, planning) || record.trialId !== request.trialId || k.trialId !== request.trialId || k.inputRevision !== request.inputRevision ||
      k.runId !== request.runId || !k.inputDigest || canonicalSnapshot(request.origin) !== canonicalSnapshot(result.origin) || canonicalSnapshot(request.inputs) !== canonicalSnapshot(result.inputSnapshot))
    throw Error("Для предпросмотра нужен актуальный расчёт этого испытания.");
  return structuredClone({ reportId: crypto.randomUUID(), generatedAt: new Date().toISOString(),
    runKey: k, origin: result.origin, record, assessment: assessRecord(record,result.inputSnapshot,planning),
    acceptedPlan: acceptedFor(record,result.inputSnapshot,planning) ?? null, executionPurpose: result.executionPurpose, methodStatus: result.methodStatus,
    budgetStatus: result.budgetStatus, productionEligible: result.productionEligible });
}

export type ReportPreview = ReturnType<typeof capturePreview>;
