import type { EntryMode, FieldView, GroupId } from "./boundary";
import { fields, type FieldDefinition } from "../reportFields";
import type { TrialRecord } from "../reportRecord";

export type Impact = "description" | "conditions" | "identity" | "correction" | "uncertainty" | "method";
type Rule = "signed" | "positive" | "nonnegative" | "percent" | "year" | "date" | "time" | "label";
export interface Spec {
  key: string;
  label: string;
  kind: FieldView["kind"];
  unit?: string;
  rule?: Rule;
  options?: FieldView["options"];
  when?: FieldDefinition["when"];
}
export type Scalar = Spec & { groupId: GroupId; impact: Impact; original?: FieldDefinition; secondary?: boolean };
export type Repeater = {
  id: string; groupId: GroupId; label: string; addLabel: string; columns: Spec[];
  impact: Impact; when?: FieldDefinition["when"];
};
export interface Row { id: string; values: Record<string, string> }
export interface Coordinate {
  positionId: string; targetMm: string; direction: "up" | "down"; repeat: number;
  sourceUnit: "mm"; raw: string | null;
}
export interface Protocol {
  version: 1;
  entryMode: EntryMode | null;
  edition: "2006" | "2016" | null;
  fields: Record<string, string>;
  rows: Record<string, Row[]>;
  projection?: "decimal-g2-1";
  imports?: import("../../storage/measurementSource").Source[];
  // Sparse raw coordinates. Only a checked, separate deviation projection enters AxisInputs.
  coordinates: Coordinate[];
}

export function protocolOf(record: TrialRecord): Protocol {
  return record.protocol ?? { version: 1, entryMode: "deviation", edition: "2006", fields: {}, rows: {}, coordinates: [] };
}
export function supported(record: TrialRecord) {
  const p = protocolOf(record);
  return p.edition === "2006" && (p.entryMode === "deviation" || p.entryMode === "achieved" && p.projection === "decimal-g2-1");
}
export const groupOrder: GroupId[] = ["general","instruments","corrections","regime","environment"];
const text = (key: string, label: string): Spec => ({ key, label, kind: "text" });
const decimal = (key: string, label: string, unit: string, rule: Rule = "signed"): Spec =>
  ({ key, label, kind: "decimal", unit, rule });
const options = (...pairs: [string,string][]) => pairs.map(([value,label]) => ({ value, label }));
const fact = options(["unknown","Не указано"], ["yes","Да"], ["no","Нет"], ["na","Неприменимо"]);
const choice = (key: string, label: string, values = fact): Spec => ({ key, label, kind: "choice", options: values });
const speedUnits = options(["","Не указано"], ["мм/мин","мм/мин"], ["м/мин","м/мин"]);
const correction: FieldDefinition["when"] = ["corrections", ["yes"]];
const ndr: FieldDefinition["when"] = ["ndr", ["yes"]];
const first = ["title","date","model","serial","inventory","controller","name","type","spindle","travels"];
const correctionKeys = ["corrections","correctionDetail"];
const regimeKeys = ["air","airDetail"];
const instrumentKeys = ["positioner","scale"];
const conditionsOfChain = ["placement","line","setup"];
const budget = ["accuracy","certificate","calibration"];
export function impactOf(f: FieldDefinition): Impact {
  if (correctionKeys.includes(f.key)) return "correction";
  if (f.identity || conditionsOfChain.includes(f.key)) return "identity";
  if (budget.includes(f.key)) return "uncertainty";
  if (f.area === "reportMeta" || f.key === "year" || f.key === "machineNote") return "description";
  return "conditions";
}
function fromRecord(f: FieldDefinition): Scalar {
  const groupId = correctionKeys.includes(f.key) ? "corrections"
    : f.group === "instrument" || instrumentKeys.includes(f.key) ? "instruments"
    : f.group === "environment" && !regimeKeys.includes(f.key) ? "environment"
    : f.area === "conditions" ? "regime" : "general";
  const rule = f.kind === "date" || f.kind === "time" || f.kind === "year" || f.kind === "positive"
    || f.kind === "nonnegative" || f.kind === "percent" ? f.kind : undefined;
  const unit = f.key === "dwell" ? "с" : f.kind === "percent" ? "%" : f.key.startsWith("pressure") && rule ? "кПа" : undefined;
  return { key: f.key, label: f.label, groupId, original: f, impact: impactOf(f), when: f.when, rule, unit,
    secondary: groupId === "general" && !first.includes(f.key) || f.optional && groupId !== "general",
    kind: f.kind === "fact" || f.kind === "unit" ? "choice" : f.kind === "long" || f.kind === "date" || f.kind === "time"
      ? f.kind : rule && rule !== "year" ? "decimal" : "text",
    options: f.kind === "fact" ? fact : f.kind === "unit" ? speedUnits : undefined };
}
const extras: Scalar[] = [];
function add(groupId: GroupId, impact: Impact, specs: Spec[], when?: Spec["when"]) {
  for (const spec of specs) extras.push({ ...spec, groupId, impact, when });
}
add("general", "description", [text("controller","ФИО контролёра")]);
add("instruments", "identity", [
  text("reference","Эталон и его положение"), text("drive","Привод оси"),
  text("alignment","Выверка установки"), decimal("expansion","Коэффициент расширения шкалы","мкм/(м·°C)"),
  text("expansionSource","Источник коэффициента расширения"),
]);
// Reserved for the future rotary profile. A linear form must not print rotary details.
add("instruments", "identity", [text("nominalAngle","Номинальное положение с единицей угла"),
  text("orientation","Ориентация оси вращения")], ["axisKind",["rotary"]]);
add("corrections", "correction", [
  choice("pitch","Шаг винта"), choice("reversal","Реверсирование"), choice("backlash","Люфт"),
  text("program","Другие программы"), text("correctionTable","Таблица коррекции и её версия"),
], correction);
add("corrections", "correction", [choice("ndr","Тепловая коррекция НДР")]);
add("corrections", "correction", [text("ndrReason","Основание неприменимости НДР")], ["ndr",["na"]]);
add("corrections", "correction", [
  text("procedure","Способ компенсации"), text("algorithm","Алгоритм НДР"), text("frequency","Частота обновления и единица"),
  decimal("machineCoefficient","Коэффициент станка","мкм/(м·°C)"),
  decimal("deviceCoefficient","Коэффициент прибора","мкм/(м·°C)"),
], ndr);
add("corrections", "uncertainty", [choice("included","Учтена в характеристике прибора")], ndr);
add("regime", "conditions", [
  ...["X","Y","Z"].flatMap(axis => [
    decimal("tool"+axis,"Смещение инструмента "+axis,"мм"), decimal("part"+axis,"Смещение детали "+axis,"мм"),
  ]),
  choice("sufficient","Достаточность выдержки подтверждена"), text("durationUnit","Единица длительности прогрева или циклы"),
  decimal("warmupSpeed","Подача прогрева","","positive"), choice("warmupUnit","Единица подачи прогрева",speedUnits),
  text("departure","Отклонения от программы"),
]);
add("environment", "conditions", [text("limits","Пределы среды и единицы"), text("stability","Стабилизация и климат за 12 часов")]);
add("environment", "uncertainty", [text("eve","Запись испытания влияния среды E_VE")]);
const priority = (s: Scalar) => first.includes(s.key) ? first.indexOf(s.key) : first.length;
export const scalars = [...fields.filter(f => f.key !== "operator").map(fromRecord), ...extras].sort((a,b) =>
  groupOrder.indexOf(a.groupId) - groupOrder.indexOf(b.groupId) || priority(a) - priority(b));

const temperatures = [decimal("start","В начале","°C"), decimal("end","В конце","°C")];
export const tables: Repeater[] = [
  { id: "devices", groupId: "instruments", label: "Компоненты установки", addLabel: "Добавить прибор",
    impact: "identity", columns: [text("maker","Изготовитель"),text("name","Название"),text("type","Тип"),
      text("model","Модель"),text("serial","Серийный номер"),text("location","Положение")] },
  { id: "sensors", groupId: "corrections", label: "Датчики НДР", addLabel: "Добавить датчик",
    impact: "correction", when: ndr, columns: [
      choice("side","Объект",options(["","Не указано"],["machine","Станок"],["device","Прибор"])),
      text("sensor","Датчик"),text("location","Компонент и расположение"),...temperatures] },
  { id: "exceptions", groupId: "regime", label: "Индивидуальная выдержка", addLabel: "Добавить исключение",
    impact: "conditions", columns: [choice("positionId","Целевая позиция",[]),decimal("seconds","Выдержка","с","nonnegative")] },
  { id: "temperatures", groupId: "environment", label: "Температура среды", addLabel: "Добавить точку",
    impact: "conditions", columns: [text("location","Точка измерения"),...temperatures] },
  ...groupOrder.slice(0,4).map((groupId): Repeater => ({
    id: "custom-"+groupId, groupId, label: "Дополнительные поля", addLabel: "Добавить поле", impact: "description",
    columns: [{ ...text("label","Название"), rule: "label" },text("value","Значение"),text("unit","Единица")],
  })),
];
const systemNames = new Set([...fields, ...scalars, ...tables.flatMap(t => t.columns)]
  .flatMap(f => [f.key, f.label]).concat(["entryMode","edition","axis","plan","Ось","Целевые позиции","Название испытания","Дата испытания","Заводской номер","Проверяемая ось"])
  .map(s => s.toLocaleLowerCase("ru")));
export function invalidLabel(raw: string) {
  const label = raw.trim().normalize("NFKC").toLocaleLowerCase("ru");
  return !label || systemNames.has(label);
}
export function hasInvalidLabels(record: TrialRecord) {
  return Object.entries(record.protocol?.rows ?? {}).some(([key, rows]) =>
    key.startsWith("custom-") && rows.some(row => invalidLabel(row.values.label)));
}
export function active(record: TrialRecord, spec: Pick<Spec, "when">) {
  const w = spec.when;
  if (!w) return true;
  if (w[0] === "axisKind") return false; // AxisInputs currently permits linear axes only.
  return w[1].includes((w[0] === "ndr" ? record.protocol?.fields.ndr : record.conditions.fields[w[0]]) ?? "unknown");
}
export function rowsFor(record: TrialRecord, id: string): Row[] {
  if (id === "temperatures") return record.conditions.temperatures.map(({ id, ...values }) => ({ id, values }));
  return record.protocol?.rows[id] ?? [];
}
