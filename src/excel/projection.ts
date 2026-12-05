import type { Observation } from "../core/contracts";
import type { StoredTrial } from "../storage/trial";
import { fail, list, object } from "../storage/validation";
import { bound, fieldsV1, limits, matrixStart, measurementAddress, slots, temperatureStart, type Field } from "./schema";

export type TextCell = string | null; // logical cell after decoding the workbook text convention
/** A visible token survives Office rewrites which discard zero-length text cells. */
export const emptyTextMark = "«»";
export function encodeCellText(value: TextCell): TextCell {
  if (value === "") return emptyTextMark;
  if (value === emptyTextMark || value?.startsWith("\\")) return "\\" + value;
  return value;
}
export function decodeCellText(value: TextCell): TextCell {
  if (value === emptyTextMark) return "";
  if (value === "\\" + emptyTextMark || value?.startsWith("\\\\")) return value.slice(1);
  return value;
}
export type Unit = "мм" | "мкм";
export interface VisibleRow { ordinal: number; target: TextCell; values: TextCell[]; units: Unit[] }
export interface Visible {
  fields: Record<string, TextCell>; rows: VisibleRow[];
  temperatures: { location: TextCell; start: TextCell; end: TextCell }[];
}
export function blankProjection(): Visible {
  return { fields: Object.fromEntries(fieldsV1.map(f => [f.key, null])), rows: [], temperatures: [] };
}
export function blankRow(ordinal: number, target: TextCell = null): VisibleRow {
  return { ordinal, target, values: slots.map(() => null), units: slots.map(() => "мкм") };
}

const facts: Record<string, string> = { yes: "Да", no: "Нет", unknown: "Неизвестно", na: "Неприменимо" };
function displayFact(raw: string) {
  return Object.hasOwn(facts, raw) ? facts[raw] : raw === "" ? "" : "Как введено: " + raw;
}
export function storedFact(value: string) {
  if (value === "") return "";
  const option = Object.entries(facts).find(([, label]) => label === value);
  if (option) return option[0];
  if (value.startsWith("Как введено: ")) return value.slice("Как введено: ".length);
  return fail("Условия", "Введите Да, Нет, Неизвестно или Неприменимо.");
}
export function projectField(trial: StoredTrial, f: Field): TextCell {
  const { planning, inputs } = trial;
  if (f.area === "axis") return f.key === "axisName" ? inputs.axis.name : inputs.axis.fullTravelMm;
  if (f.area === "planning") {
    const plan = planning.accepted?.request, form = planning.form;
    switch (f.key) {
      case "start": return plan ? plan.section.startMm : form.start;
      case "end": return plan ? plan.section.endMm : form.end;
      case "left": return plan ? plan.ends.left.rawMm : form.left;
      case "right": return plan ? plan.ends.right.rawMm : form.right;
      case "system": return planning.frame?.system ?? (plan ? null : form.system);
      case "positive": return planning.frame?.positiveDirection ?? (plan ? null : form.positive);
      default: throw Error(f.key);
    }
  }
  const values = f.area === "conditions" ? trial.conditions.fields : trial[f.area];
  const raw = values[f.key];
  return raw === undefined ? null : f.fact ? displayFact(raw) : raw;
}
export function projectTrial(trial: StoredTrial): Visible {
  bound(trial.inputs.positions.length, limits.positions, "Измерения");
  const visible: Visible = {
    fields: Object.fromEntries(fieldsV1.map(f => [f.key, projectField(trial, f)])),
    rows: trial.inputs.positions.map((p, i) => {
      const row = blankRow(i + 1, p.targetMm);
      for (const [k, slot] of slots.entries()) {
        const obs = p.observations[slot.direction].find(o => o.repeat === slot.repeat);
        if (!obs) fail(measurementAddress(i, k), "Нет адресуемого повтора.");
        row.values[k] = obs.raw;
        row.units[k] = obs.sourceUnit === "mm" ? "мм" : "мкм";
      }
      return row;
    }),
    temperatures: trial.conditions.temperatures.map(({ location, start, end }) => ({ location, start, end })),
  };
  return readVisible(visible);
}

function literal(value: unknown, at: string, max: number = limits.text): TextCell {
  if (value === null) return null;
  if (typeof value !== "string")
    return fail(at, "Введите исходную запись как текст. Число, дата Excel, формула и её сохранённый результат здесь недопустимы.");
  bound(value.length, max, at);
  bound(encodeCellText(value)!.length, limits.text, at);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\p{Noncharacter_Code_Point}]/u.test(value))
    fail(at, "Строку нельзя перенести в текстовую ячейку без потерь.");
  bound(value.split("\n").length - 1, 253, at);
  return value;
}
export function readVisible(value: unknown): Visible {
  let bytes = 0;
  const encoder = new TextEncoder();
  function textCell(input: unknown, at: string, max: number = limits.text) {
    const raw = literal(input, at, max);
    if (raw !== null) {
      bytes += encoder.encode(raw).length;
      bound(bytes, limits.visibleBytes, at);
    }
    return raw;
  }
  const v = object(value, "Книга", ["fields", "rows", "temperatures"]);
  const props = object(v.fields, "Реквизиты", fieldsV1.map(f => f.key));
  const fields: Visible["fields"] = {};
  for (const f of fieldsV1) {
    const at = f.sheet + "!C" + f.row;
    const raw = textCell(props[f.key], at, f.area === "axis" && f.key === "fullTravelMm" || ["start", "end", "left", "right"].includes(f.key) ? limits.raw : limits.text);
    if (raw !== null && f.fact) {
      if (raw && !Object.values(facts).includes(raw) && !raw.startsWith("Как введено: "))
        fail(at, "Неизвестный ответ об условиях.");
      if (displayFact(storedFact(raw)) !== raw) fail(at, "Неоднозначная запись ответа об условиях.");
    }
    fields[f.key] = raw;
  }
  const rows = list(v.rows, "Измерения");
  bound(rows.length, limits.positions, "Измерения");
  const seen = new Set<number>();
  const matrix = rows.map((item, i): VisibleRow => {
    const at = "Измерения!B" + (matrixStart + 2 * i);
    const row = object(item, at, ["ordinal", "target", "values", "units"]);
    const n = row.ordinal;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > rows.length || seen.has(n))
      return fail(at, "Номера позиций должны однозначно покрывать все строки от 1 до числа позиций.");
    seen.add(n);
    const values = list(row.values, at), units = list(row.units, at);
    if (values.length !== slots.length || units.length !== slots.length) fail(at, "Требуются пять повторов для каждого направления и единица каждого повтора.");
    return { ordinal: n, target: textCell(row.target, "Измерения!C" + (matrixStart + 2 * i), limits.raw),
      values: values.map((raw, k) => textCell(raw, measurementAddress(i, k), limits.raw)),
      units: units.map((unit, k) => {
        if (unit !== "мм" && unit !== "мкм") return fail(measurementAddress(i, k, true), "Укажите мм или мкм.");
        return unit;
      }) };
  });
  const temps = list(v.temperatures, "Условия");
  bound(temps.length, limits.temperatures, "Условия");
  const temperatures = temps.map((t, i) => {
    const at = "Условия!", row = temperatureStart + i;
    const o = object(t, at + "B" + row, ["location", "start", "end"]);
    return { location: textCell(o.location, at + "B" + row), start: textCell(o.start, at + "C" + row),
      end: textCell(o.end, at + "D" + row) };
  });
  return { fields, rows: matrix, temperatures };
}
export function observations(row: VisibleRow, direction: "up" | "down"): Observation[] {
  return slots.flatMap((s, i) => s.direction === direction ? [{
    repeat: s.repeat, raw: row.values[i], sourceUnit: row.units[i] === "мм" ? "mm" as const : "um" as const,
  }] : []);
}
