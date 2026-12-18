import { supported } from "../web/ux03gData/schema";
import { demoProfile } from "../core/contracts";
import type { AxisRequest } from "../core/axis";
import { snapshotDigest } from "../core/snapshot";
import { readExchangeFile, type VerifiedFile } from "../storage/exchange";
import { parseJsonBytes } from "../storage/json";
import { serializeTrialFile, validatePayload, type StoredPayload } from "../storage/file";
import { readTrial, type StoredTrial } from "../storage/trial";
import { fail, FileValidationError, object } from "../storage/validation";
import { classify } from "../web/inputValidation";
import { freshSession } from "../web/planModel";
import { newRecord } from "../web/reportRecord";
import { checkHistoryBudget, packArchive, unpackArchive, type Archive } from "./archive";
import { blankProjection, blankRow, observations, projectField, projectTrial, readVisible, storedFact, type Visible } from "./projection";
import { fieldsV1, format, kinds, matrixStart, measurementAddress, sheetList, temperatureStart, version, type Kind } from "./schema";

export interface Workbook {
  format: typeof format; version: typeof version; kind: Kind; caption: string; sheets: string[];
  visible: Visible; archive: Archive | null;
}
function book(kind: Kind, visible: Visible, archive: Archive | null = null): Workbook {
  return { format, version, kind, sheets: sheetList(kind), caption: kinds[kind], visible, archive };
}
export function emptyTemplate() { return book("template", blankProjection()); }

export async function acceptedPlanTemplate(value: StoredTrial) {
  // Own a validated snapshot. readTrial verifies the accepted request, actual coordinates, IDs and receipt.
  const trial = await readTrial(structuredClone(value));
  if (!supported(trial)) fail("План", "Шаблон Excel v1 предназначен для отклонений профиля 2006.", "FILE_VERSION");
  if (!trial.planning.accepted) fail("План", "Сначала примените план или скачайте пустой шаблон.");
  const visible = blankProjection();
  for (const f of fieldsV1.filter(f => f.area === "axis" || f.area === "planning"))
    visible.fields[f.key] = projectField(trial, f);
  visible.rows = trial.inputs.positions.map((p, i) => blankRow(i + 1, p.targetMm));
  return book("template", readVisible(visible));
}

export async function exportWorkbook(payload: StoredPayload, scope: "sources" | "history") {
  if (payload.uncertainty) throw Error("Excel v1 не хранит бюджет U. Скачайте полную резервную копию.");
  const selected = scope === "history" ? payload : { trial: payload.trial, runs: [], reports: [] };
  checkHistoryBudget(selected);
  const bytes = await serializeTrialFile(selected);
  const archive = await packArchive(bytes);
  const file = await readExchangeFile(bytes);
  return book(scope, projectTrial(file.payload.trial), archive);
}

export interface Difference { groups: string[]; addresses: string[]; physicalReview: boolean }
type DisplayValue = string | number | null;
export interface CellChange { group: string; address: string; before: DisplayValue; after: DisplayValue }
export function compareProjection(base: Visible, current: Visible, details?: CellChange[]): Difference {
  const changes = new Set<string>();
  const addresses: string[] = [];
  let physical = false;
  function compare(group: string, address: string, before: DisplayValue, after: DisplayValue, identity = false) {
    if (before === after) return;
    changes.add(group); addresses.push(address); physical ||= identity;
    details?.push({ group, address, before, after });
  }
  for (const f of fieldsV1)
    compare(f.group, f.sheet + "!C" + f.row, base.fields[f.key], current.fields[f.key], f.physical);
  const temperatureColumns = [["location", "B"], ["start", "C"], ["end", "D"]] as const;
  for (let i = 0; i < Math.max(base.temperatures.length, current.temperatures.length); i++) {
    const before = base.temperatures[i], after = current.temperatures[i];
    const row = temperatureStart + i, count = addresses.length;
    for (const [key, column] of temperatureColumns)
      compare("Температурные точки", "Условия!" + column + row, before?.[key] ?? null, after?.[key] ?? null);
    if ((!before || !after) && addresses.length === count)
      compare("Температурные точки", `Условия!B${row}:D${row}`, before ? "Пустая точка" : null, after ? "Пустая точка" : null);
  }
  for (let i = 0; i < Math.max(base.rows.length, current.rows.length); i++) {
    const before = base.rows[i], after = current.rows[i], n = matrixStart + 2 * i;
    compare(before && after ? "Порядок позиций" : "Состав позиций", "Измерения!B" + n,
      before?.ordinal ?? null, after?.ordinal ?? null, true);
    compare("Координаты", "Измерения!C" + n, before?.target ?? null, after?.target ?? null, true);
    for (let k = 0; k < 10; k++) {
      compare("Наблюдения", measurementAddress(i, k), before?.values[k] ?? null, after?.values[k] ?? null);
      compare("Единицы наблюдений", measurementAddress(i, k, true), before?.units[k] ?? null, after?.units[k] ?? null, true);
    }
  }
  const measured = (v: Visible) => v.rows.some(r => r.values.some(raw => raw !== null && raw !== ""));
  return { groups: [...changes], addresses, physicalReview: physical && (measured(base) || measured(current)) };
}

type Reviewed =
  | { state: "template"; visible: Visible; warnings: string[]; token: string }
  | { state: "unchanged" | "changed"; kind: "sources" | "history"; file: VerifiedFile; visible: Visible; warnings: string[]; token: string; difference: Difference };

function dateWarnings(date: string | null, archived?: string | null): string[] {
  if (date === null || date === "") return [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const utc = new Date(date + "T00:00:00Z");
    if (Number.isFinite(utc.getTime()) && utc.toISOString().slice(0, 10) === date) return [];
  }
  if (date === archived)
    return ["В архиве сохранена прежняя текстовая дата. Для нового PDF уточните дату испытания."];
  return fail("Испытание!C7", "Введите существующую дату текстом ГГГГ-ММ-ДД.");
}

async function review(input: unknown, details?: CellChange[]): Promise<Reviewed> {
  const w = object(input, "Книга", ["format", "version", "kind", "sheets", "caption", "visible", "archive"]);
  if (w.format !== format || w.version !== version) fail("_ВСЗ!B2", "Версия книги не поддерживается.", "FILE_VERSION");
  const kind = w.kind;
  if (kind !== "template" && kind !== "sources" && kind !== "history") fail("_ВСЗ!B3", "Тип книги не поддерживается.");
  const expected = sheetList(kind), sheets = w.sheets;
  if (w.caption !== kinds[kind] || !Array.isArray(sheets) || sheets.length !== expected.length ||
      !expected.every((name, i) => sheets[i] === name))
    fail("Книга", "Назначение или структура листов расходятся с паспортом книги.");
  const visible = readVisible(w.visible); // owned copy before any await
  if (kind === "template") {
    if (w.archive !== null) fail("_Архив", "В шаблоне обнаружен архив.");
    return { state: "template", visible, warnings: dateWarnings(visible.fields.date), token: await snapshotDigest([kind, visible]) };
  }
  const bytes = await unpackArchive(w.archive);
  const envelope = object(parseJsonBytes(bytes), "Конверт", ["format", "formatVersion", "payload", "integrity"]);
  checkHistoryBudget(envelope.payload);
  const file = await readExchangeFile(bytes);
  if (kind === "sources" && (file.payload.runs.length || file.payload.reports.length))
    fail("_Архив", "В исходных данных обнаружена история.");
  const baseline = projectTrial(file.payload.trial);
  const difference = compareProjection(baseline, visible, details);
  const warnings = dateWarnings(visible.fields.date, baseline.fields.date);
  return { state: difference.groups.length ? "changed" : "unchanged", kind, difference, file, visible, warnings,
    token: await snapshotDigest([kind, file.digest, visible]) };
}

/** No payload escapes from preview. Only prepareCandidate can produce an importable aggregate. */
export async function previewWorkbook(input: unknown) {
  try {
    const changes: CellChange[] = [];
    const r = await review(input, changes);
    const difference = r.state === "template" ? { groups: [], addresses: [], physicalReview: false } : r.difference;
    const { fields, rows } = r.visible;
    const file = r.state === "template" ? null : r.file;
    let entered = 0, errors = 0;
    for (const row of rows) for (const [i, raw] of row.values.entries()) {
      if (raw === "" || raw === null) continue;
      entered++;
      if (classify(raw, row.units[i] === "мм" ? "mm" : "um", false, "um").state !== "valid-numeric") errors++;
    }
    return { state: r.state, token: r.token, warnings: r.warnings, ...difference, changes,
      kind: r.state === "template" ? "template" as const : r.kind, title: fields.title, axis: fields.axisName,
      positions: rows.length, entered, errors,
      runs: file?.payload.runs.length ?? 0, reports: file?.payload.reports.length ?? 0,
      issuances: file?.payload.reports.reduce((n, report) => n + report.issuances.length, 0) ?? 0,
      identity: r.state === "unchanged" ? { digest: r.file.digest, payload: { trial: { trialId: r.file.payload.trial.trialId } } } : null };
  } catch (e) {
    return { state: "rejected" as const, code: e instanceof FileValidationError ? e.code : "CHECK_FAILED",
      address: e instanceof FileValidationError ? e.path : undefined, message: e instanceof Error ? e.message : "Не удалось проверить книгу." };
  }
}

async function draftFromVisible(v: Visible, origin: AxisRequest["origin"]) {
  const record = newRecord(crypto.randomUUID()), planning = freshSession();
  for (const f of fieldsV1) {
    const value = v.fields[f.key];
    if (value === null || f.area === "axis") continue;
    if (f.area === "planning") {
      const k = f.key as "start" | "end" | "left" | "right" | "system" | "positive";
      planning.form[k] = value;
    } else {
      const values = f.area === "conditions" ? record.conditions.fields : record[f.area];
      values[f.key] = f.fact ? storedFact(value) : value;
    }
  }
  if (planning.form.system || planning.form.positive)
    planning.frame = { system: planning.form.system, positiveDirection: planning.form.positive };
  record.conditions.temperatures = v.temperatures.map(t => ({
    id: crypto.randomUUID(), location: t.location ?? "", start: t.start ?? "", end: t.end ?? "",
  }));
  const inputs = { profile: demoProfile,
    axis: { kind: "linear" as const, name: v.fields.axisName ?? "", fullTravelMm: v.fields.fullTravelMm },
    positions: v.rows.map(row => ({ positionId: crypto.randomUUID(), targetMm: row.target ?? "",
      observations: { up: observations(row, "up"), down: observations(row, "down") } })) };
  return validatePayload({ trial: { ...record, inputs, planning, inputRevision: 1, entryStatus: "draft", origin }, runs: [], reports: [] });
}
export type ImportDecision =
  | { action: "restore"; token: string }
  | { action: "new-draft"; token: string; observationsBelongHere?: true };

/** Preview-bound, detached candidate only. Conflict checks and storage transactions belong to the caller. */
export async function prepareCandidate(input: unknown, decision: ImportDecision): Promise<StoredPayload> {
  const { action, token } = decision;
  const confirmed = action === "new-draft" && decision.observationsBelongHere === true;
  const r = await review(input);
  if (token !== r.token) fail("Предпросмотр", "Книга изменилась после просмотра. Проверьте её заново.");
  if (r.state === "unchanged" && action === "restore") return r.file.payload;
  if (action !== "new-draft" || r.state === "unchanged") fail("Предпросмотр", "Для этих исходных данных выберите соответствующее действие.");
  if (r.state === "changed" && r.difference.physicalReview && !confirmed)
    fail("Принадлежность измерений", "Подтвердите принадлежность измерений указанному оборудованию, координатам, единицам и направлениям.");
  return draftFromVisible(r.visible, r.state === "template" ? { kind: "measurement" } : r.file.payload.trial.origin);
}

export type ExcelPreview = Exclude<Awaited<ReturnType<typeof previewWorkbook>>, { state: "rejected" }>;
