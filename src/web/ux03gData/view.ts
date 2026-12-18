import { projectionReady } from "../ux03gMeasurements/projection";
import { checkAxisInputs, isCurrentAxisResult } from "../../core/axis";
import { canonicalSnapshot } from "../../core/snapshot";
import { dateStatus, documentReadiness } from "../../reporting/readiness";
import { reportOutputVersion } from "../../reporting/outputVersion";
import type { ReportSnapshot } from "../../reporting/snapshot";
import type { LocalSources, LocalSaveView } from "../localSession";
import type { Success } from "../model";
import { acceptedFor, assessRecord, fieldValue } from "../reportRecord";
import type { FactView, FieldView, FormView, GroupId, RepeaterView, RequiredGroup } from "./boundary";
import { active, groupOrder, hasInvalidLabels, invalidLabel, protocolOf, rowsFor, scalars, supported, tables, type Spec } from "./schema";

export interface FormContext extends LocalSources {
  current?: Success | null;
  stale?: boolean;
  snapshot?: ReportSnapshot | null;
  save?: Pick<LocalSaveView,"state"|"dirty"|"savedAt">;
  referenceEdition?: "2006" | "2016";
}
export function revision(c: FormContext) {
  return JSON.stringify([c.record.recordRevision,c.request.inputRevision,c.planning.serial]);
}
export function rowFieldId(table: string, rowId: string, column: string) {
  return table + "/" + rowId + "/" + column;
}
function problem(s: Spec, raw: string) {
  if (s.rule === "label" && invalidLabel(raw)) return "Укажите непустое собственное название поля";
  if (!raw.trim()) {
    const reading = s.when?.[1].includes("yes") && s.kind === "decimal";
    if (reading || ["start","end","positionId","seconds"].includes(s.key)) return "Не указано значение";
    return;
  }
  if (s.options && !s.options.some(o => o.value === raw)) return "Выберите вариант из списка";
  if (s.rule === "year" && !/^\d{4}$/.test(raw)) return "Укажите четырёхзначный год";
  if (s.rule === "time" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) return "Проверьте время";
  if (s.rule === "date" && dateStatus(raw) !== "present") return "Выберите существующую календарную дату";
  if (s.kind !== "decimal") return;
  const value = raw.trim().replace("−","-").replace(",",".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return "Проверьте число и единицу";
  const zero = !/[1-9]/.test(value);
  const [whole, fraction] = value.replace(/^[+-]/,"").split(".");
  const digits = whole.replace(/^0+/,"");
  if (s.rule !== "signed" && value.startsWith("-") && !zero) return "Отрицательное значение недопустимо";
  if (s.rule === "positive" && zero) return "Значение должно быть больше нуля";
  if (s.rule === "percent" && (digits.length > 3 || +digits > 100 || +digits === 100 && /[1-9]/.test(fraction ?? "")))
    return "Укажите влажность от 0 до 100 %";
}
function field(s: Spec, groupId: GroupId, id: string, raw: string, visible = true): FieldView {
  return { id, key: s.key, label: s.label, groupId, kind: s.kind, visible, raw: visible ? raw : "",
    unit: s.unit || undefined, options: s.options, error: visible ? problem(s,raw) : undefined };
}
const required = new Map<string,RequiredGroup>([["title","title"],["date","date"],["model","model"],
  ["serial","serial"],["inventory","serial"]]);

function repeaters({ record, request }: FormContext): RepeaterView[] {
  const targets = [{ value: "", label: "Не указано" }, ...request.inputs.positions.map((row,i) =>
    ({ value: row.positionId, label: (i+1)+" · "+(row.targetMm.trim() ? row.targetMm+" мм" : "цель не задана") }))];
  return groupOrder.flatMap(groupId => tables.filter(t => t.groupId === groupId && active(record,t)).map(t => ({
    id: t.id, groupId, label: t.label, addLabel: t.addLabel,
    rows: rowsFor(record,t.id).map((row,i) => ({
      id: row.id, label: t.label+" · "+(i+1),
      fields: t.columns.map(col => field(col.key === "positionId" ? { ...col, options: targets } : col,
        groupId,rowFieldId(t.id,row.id,col.key),row.values[col.key])),
    })),
  })));
}

function planFields(c: FormContext): FieldView[] {
  const { inputs } = c.request;
  const plan = acceptedFor(c.record,inputs,c.planning);
  const link = (id: string, label: string, raw: string): FieldView =>
    ({ id, key: id, label, raw, kind: "link", groupId: "regime", visible: true, readOnly: true, target: "T05" });
  const sides = plan?.request.ends;
  return [
    link("axis","Ось",inputs.axis.name),
    link("travel","Полный ход, мм",inputs.axis.fullTravelMm ?? ""),
    link("targets","Целевые позиции, мм",inputs.positions.map(p => p.targetMm || "—").join(" · ")),
    link("ends","Крайние позиции, мм",sides ? [sides.left.rawMm,sides.right.rawMm].map(x => x ?? "—").join(" / ") : ""),
    link("approaches","Подходов на направление по профилю",String(inputs.positions[0]?.observations.down.length ?? "")),
  ];
}

function facts(c: FormContext): FactView[] {
  const v = c.record.conditions.fields;
  const plan = acceptedFor(c.record,c.request.inputs,c.planning);
  const result: FactView[] = scalars.filter(s => s.options?.some(o => o.value === "yes") && active(c.record,s)).map(s => {
    const answer = s.original ? v[s.key] : c.record.protocol?.fields[s.key];
    const reason = s.key === "ndr" ? c.record.protocol?.fields.ndrReason :
      v[({ unloaded: "unloadedNote", corrections: "correctionDetail", pressure: "pressureNote",
        humidity: "humidityNote", air: "airDetail" } as Record<string,string>)[s.key]];
    const na = answer === "na";
    return { id: s.key, label: s.label, tab: "T04", fieldId: s.key,
      status: na && reason?.trim() ? "na" : answer === "no" && ["unloaded","sufficient"].includes(s.key)
        ? "deviation" : answer === "yes" || answer === "no" ? "confirmed" : "unknown",
      note: na ? reason?.trim() || "Укажите основание" : s.options?.find(o => o.value === answer)?.label };
  });
  for (const key of ["warmup","geometry","otherAxes","history","line","speed","dwell","cycle"]) {
    const spec = scalars.find(s => s.key === key)!;
    result.push({ id: key, label: spec.label, fieldId: key, tab: "T04", status: "unknown",
      note: v[key]?.trim() ? "Сведения внесены, требуется проверка" : "Не указано" });
  }
  result.push({ id: "plan", label: "Принятие плана", tab: "T05",
    status: plan && c.record.planBasisRevision === c.record.basisRevision ? "confirmed" : "unknown" });
  result.push({ id: "reversalSpace", label: "Место для реверса", tab: "T05",
    status: plan && c.record.planBasisRevision === c.record.basisRevision &&
      plan.reversal.left.state === "geometry-checked" && plan.reversal.right.state === "geometry-checked" ? "confirmed" : "unknown" });
  return result;
}

export function calculationBlock(c: FormContext): string | undefined {
  const p = protocolOf(c.record);
  if (p.entryMode === null) return "Выберите вид ввода в целевых позициях";
  if (!projectionReady(c.record,c.request.inputs,c.planning))
    return "Сверьте принятый план, систему координат и преобразование исходных значений";
  if (p.edition !== "2006") return "Выберите поддерживаемый профиль расчёта 2006";
  const check = checkAxisInputs(c.request.inputs);
  return check.valid ? undefined : check.issue.message;
}
export function hasCurrent(c: FormContext) {
  const { current, request } = c;
  return !!current && projectionReady(c.record,request.inputs,c.planning) && supported(c.record) && request.runId !== "draft" && current.key.trialId === request.trialId &&
    request.trialId === c.record.trialId && current.key.runId === request.runId && current.key.inputRevision === request.inputRevision &&
    canonicalSnapshot(current.origin) === canonicalSnapshot(request.origin) &&
    canonicalSnapshot(current.inputSnapshot) === canonicalSnapshot(request.inputs);
}
function liveReport(c: FormContext) {
  const s = c.snapshot;
  return !!s && !!c.current && hasCurrent(c) && s.outputVersion === reportOutputVersion &&
    canonicalSnapshot(s.runKey) === canonicalSnapshot(c.current.key) &&
    canonicalSnapshot(s.result.axis) === canonicalSnapshot(c.current.axis) &&
    canonicalSnapshot(s.record) === canonicalSnapshot(c.record) &&
    canonicalSnapshot(s.acceptedPlan) === canonicalSnapshot(acceptedFor(c.record,c.request.inputs,c.planning) ?? null);
}

/** Extra preflight only. The existing output gate must recheck liveness before delivery. */
export async function canIssue(c: FormContext, live: () => boolean) {
  return !!c.current && live() && !hasInvalidLabels(c.record) && documentReadiness(c.record).ready && liveReport(c) &&
    await isCurrentAxisResult(c.current,c.request) && live() && liveReport(c);
}

export function buildFormView(c: FormContext): FormView {
  const { record, request, planning, save } = c;
  if (record.trialId !== request.trialId) throw Error("Запись и входы относятся к разным испытаниям.");
  const p = protocolOf(record);
  const info = documentReadiness(record);
  const missing = info.missing.map(m => ({ group: m.field, fieldId: m.field, message: m.hint }));
  const fields = groupOrder.flatMap(groupId => [
    ...(groupId === "regime" ? planFields(c) : []),
    ...scalars.filter(s => s.groupId === groupId).map(s => {
      const value = s.original ? fieldValue(record,s.original) : p.fields[s.key] ?? (s.options?.[0]?.value ?? "");
      const view = field(s,groupId,s.key,value,active(record,s));
      return { ...view, secondary: s.secondary, requiredGroup: required.get(s.key),
        unit: s.key === "speed" ? record.conditions.fields.speedUnit : s.key === "warmupSpeed" ? p.fields.warmupUnit : view.unit };
    }),
  ]);
  const lists = repeaters(c);
  const review = assessRecord(record,request.inputs,planning);
  const block = calculationBlock(c);
  const current = hasCurrent(c);
  const stale = !current && (c.stale || !!c.current);
  const reasons = [...review.reasons];
  if (p.edition !== "2006") reasons.push("Редакция не обеспечена действующим профилем");
  if (!p.fields.ndr || p.fields.ndr === "unknown") reasons.push("Не указано применение НДР");
  if (p.fields.ndr === "yes" && (!p.fields.algorithm?.trim() || !p.rows.sensors?.length))
    reasons.push("Уточните алгоритм и датчики НДР");
  for (const t of lists) for (const row of t.rows) for (const f of row.fields)
    if (f.error) reasons.push(row.label+" · "+f.label+" — "+f.error);
  const errors = fields.filter(f => f.visible && f.error);
  for (const f of errors) if (!f.requiredGroup) reasons.push(f.label+" — "+f.error);
  const labels = { saved:"Сохранено", dirty:"Есть изменения", disabled:"Не сохранено", saving:"Сохранение…",
    unavailable:"Хранилище недоступно", conflict:"Конфликт редакций", error:"Ошибка сохранения" };
  return {
    trialId: record.trialId, revision: revision(c), title: record.reportMeta.title ?? "", axis: request.inputs.axis.name,
    training: request.origin.kind === "synthetic", entryMode: p.entryMode,
    editionLabel: p.edition === "2006" ? "ГОСТ 27843-2006 · демонстрационный профиль" :
      p.edition === "2016" ? "ГОСТ ISO 230-2-2016 · расчёт недоступен" : "Редакция не выбрана",
    saveLabel: labels[save?.state ?? "disabled"], fields, repeaters: lists, facts: facts(c), missing,
    statuses: {
      calculation: { label: block ? "Расчёт недоступен" : current ? "Актуальный результат" : "Можно рассчитать",
        reasons: [...(stale ? ["Данные изменены. Пересчитайте результаты"] : []), ...(block ? [block] : [])] },
      method: { label: review.applicability, reasons },
      uncertainty: { label: "Не оценена", reasons: ["Бюджет неопределённости не рассчитан"] },
      document: { label: info.summary, reasons: [...missing.map(m => m.message),
        ...(!current ? ["Нужен актуальный расчёт"] : !liveReport(c) ? ["Обновите снимок отчёта"] : []),
        ...(hasInvalidLabels(record) ? ["Исправьте название дополнительного поля"] : []),
        ...(record.protocol ? ["Демонстрационный PDF не выводит расширенные поля"] : [])] },
    },
  };
}

/** Projection for a future full report. Raw inactive values remain in the stored record only. */
export function activeReportFields(c: FormContext) {
  const view = buildFormView(c);
  return {
    fields: view.fields.filter(f => f.visible && f.kind !== "link"),
    repeaters: view.repeaters,
  };
}
