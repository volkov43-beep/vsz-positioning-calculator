import { planReady, projectInputs } from "../ux03gMeasurements/projection";
import type { Observation } from "../../core/contracts";
import { nextRevision, revisionLimitMessage } from "../../planning/revision";
import { recorded } from "../../storage/protocol";
import { draft } from "../model";
import { freshSession } from "../planModel";
import { fieldValue, newRecord, revise, updateRecord, type TrialRecord } from "../reportRecord";
import type { EntryMode, FormCommand, FormEdit } from "./boundary";
import { active, protocolOf, rowsFor, scalars, tables, type Impact, type Protocol, type Row } from "./schema";
import { revision, rowFieldId, type FormContext } from "./view";

type Stamp = Pick<FormCommand,"trialId"|"revision">;
type Decision = "same-object" | "remove" | "method";
export type Outcome =
  | { state: "rejected"; code: "trial" | "stale" | "invalid" | "limit"; message: string }
  | { state: "new-trial"; message: string }
  | { state: "confirm"; reason: Decision; message: string; confirm: (live: FormContext) => Outcome }
  | { state: "applied"; next: FormContext; effect: Impact | "measurement" | "none" };

function invalid(message: string): Outcome { return { state: "rejected", code: "invalid", message }; }
const newTrial = (): Outcome => ({ state: "new-trial",
  message: "Измерения привязаны к этому испытанию. Сохраните исходник и начните другое испытание или отмените правку." });
function check(c: FormContext, stamp: Stamp): Outcome | undefined {
  if (stamp.trialId !== c.record.trialId || c.request.trialId !== stamp.trialId)
    return { state: "rejected", code: "trial", message: "Открыто другое испытание." };
  if (stamp.revision !== revision(c))
    return { state: "rejected", code: "stale", message: "Данные изменились. Обновите форму." };
}
function confirm(reason: Decision, run: (live: FormContext) => Outcome): Outcome {
  const messages = {
    "same-object": "Подтвердите, что дополняете сведения об этом же объекте и тех же условиях.",
    remove: "Удалить заполненную строку?", method: "Сменить редакцию и снять актуальность результата?",
  };
  return { state: "confirm", reason, message: messages[reason], confirm: run };
}

export function newForm(): FormContext {
  const request = draft(false);
  const record = newRecord(request.trialId);
  record.protocol = { ...protocolOf(record), entryMode: null, edition: null };
  return { request, record, planning: freshSession(), current: null, snapshot: null, entryStatus: "draft" };
}

const unchanged = (next: FormContext): Outcome => ({ state: "applied", next, effect: "none" });
function finish(c: FormContext, record: TrialRecord, effect: Impact | "measurement", inputs = c.request.inputs): Outcome {
  const arithmetic = effect === "method" || effect === "measurement";
  const engineering = record.basisRevision !== c.record.basisRevision;
  const serial = engineering ? nextRevision(c.planning.serial) : c.planning.serial;
  const inputRevision = arithmetic ? nextRevision(c.request.inputRevision) : c.request.inputRevision;
  if (!serial || !inputRevision) return { state: "rejected", code: "limit", message: revisionLimitMessage };
  const request = arithmetic ? { ...c.request, inputs, inputRevision, runId: "draft" } : c.request;
  const planning = engineering ? { ...c.planning, serial, receipt: undefined } : c.planning;
  return { state: "applied", effect, next: { ...c, record, request, planning,
    ...(arithmetic && { current: null, stale: !!(c.stale || c.current || c.snapshot), entryStatus: "draft" as const }), snapshot: null,
    save: { state: "dirty", dirty: true, savedAt: c.save?.savedAt ?? null } } };
}
function withProtocol(c: FormContext, p: Protocol, effect: Impact | "measurement") {
  const record: TrialRecord = { ...c.record, protocol: p };
  // The public v1 contract already encodes this exact selection without any extension.
  if (p.entryMode === "deviation" && p.edition === "2006" && !p.coordinates.length && !p.imports &&
      !Object.keys(p.fields).length && !Object.keys(p.rows).length) delete record.protocol;
  return finish(c, revise(record, effect === "description" || effect === "uncertainty" || effect === "measurement"
    ? "description" : "engineering"), effect);
}
function setRows(c: FormContext, key: string, rows: Row[], impact: Impact): Outcome {
  if (key === "temperatures") {
    const temperatures = rows.map(({ id, values: { location,start,end } }) => ({ id,location,start,end }));
    return finish(c,updateRecord(c.record,c.request.inputs,{ temperatures }),impact);
  }
  const p = protocolOf(c.record);
  return withProtocol(c,{ ...p, rows: { ...p.rows, [key]: rows } },impact);
}

function apply(c: FormContext, command: FormCommand, accepted?: Decision): Outcome {
  const error = check(c,command);
  if (error) return error;
  const { record, request } = c, edit: FormEdit = command.edit;
  const p = protocolOf(record);
  const measured = recorded(record,request.inputs);
  const ask = (reason: Decision) => confirm(reason, live => apply(live,command,reason));
  function protection(impact: Impact, old: string, unknownChoice = false) {
    if (!measured || impact !== "identity" && impact !== "correction") return;
    if (old.trim() && !(unknownChoice && old === "unknown")) return newTrial();
    if (accepted !== "same-object") return ask("same-object");
  }
  if (edit.type === "edit") {
    if (typeof edit.raw !== "string") return invalid("Ожидается исходная строка.");
    const f = scalars.find(s => s.key === edit.fieldId);
    if (f) {
      if (!active(record,f) || f.options && !f.options.some(o => o.value === edit.raw))
        return invalid("Поле скрыто или вариант недоступен.");
      const old = f.original ? fieldValue(record,f.original) : p.fields[f.key] ?? f.options?.[0]?.value ?? "";
      if (old === edit.raw) return unchanged(c);
      const gate = protection(f.impact,old,f.kind === "choice");
      if (gate) return gate;
      if (f.original) {
        const next = updateRecord(record,request.inputs,{ key: f.key, value: edit.raw, sameObject: accepted === "same-object" });
        return finish(c,next,f.impact);
      }
      return withProtocol(c,{ ...p, fields: { ...p.fields, [f.key]: edit.raw } },f.impact);
    }
  }
  for (const t of tables) {
    if (!active(record,t) || edit.type !== "edit" && t.id !== edit.repeaterId) continue;
    const rows = rowsFor(record,t.id);
    if (edit.type === "addRow") {
      const values = Object.fromEntries(t.columns.map(s => [s.key,""]));
      return setRows(c,t.id,[...rows,{ id: crypto.randomUUID(),values }],t.impact);
    }
    for (const row of rows) {
      if (edit.type === "removeRow") {
        if (edit.rowId !== row.id) continue;
        const filled = Object.values(row.values).some(raw => raw !== "");
        if (filled && measured && (t.impact === "identity" || t.impact === "correction")) return newTrial();
        if (filled && accepted !== "remove") return ask("remove");
        return setRows(c,t.id,rows.filter(r => r !== row),t.impact);
      }
      const col = t.columns.find(s => rowFieldId(t.id,row.id,s.key) === edit.fieldId);
      if (!col) continue;
      if (row.values[col.key] === edit.raw) return unchanged(c);
      if (col.key === "positionId") {
        if (row.values.positionId && row.values.seconds !== "") return invalid("Сначала очистите выдержку для прежней цели.");
        if (edit.raw && (!request.inputs.positions.some(pos => pos.positionId === edit.raw) ||
            rows.some(other => other !== row && other.values.positionId === edit.raw)))
          return invalid("Выберите существующую позицию без другого исключения.");
      } else if (col.options && !col.options.some(o => o.value === edit.raw)) return invalid("Неизвестный вариант.");
      const gate = protection(t.impact,row.values[col.key]);
      if (gate) return gate;
      return setRows(c,t.id,rows.map(r => r !== row ? r :
        { id: row.id, values: { ...row.values, [col.key]: edit.raw } }),t.impact);
    }
  }
  return invalid("Неизвестная строка, поле скрыто или принадлежит плану.");
}

/** The confirmation captures the exact command, never an unscoped permission for a later edit. */
export function applyFormCommand(c: FormContext, command: FormCommand): Outcome {
  return apply(c,{ ...command, edit: { ...command.edit } });
}

export type Selection = Stamp & ({ entryMode: EntryMode | null } | { edition: Protocol["edition"] });
export function selectBasis(c: FormContext, selection: Selection): Outcome {
  const command = { ...selection };
  function select(live: FormContext, confirmed: boolean): Outcome {
    const error = check(live,command);
    if (error) return error;
    const p = protocolOf(live.record);
    const measured = recorded(live.record,live.request.inputs);
    if ("entryMode" in command) {
      if (![null,"deviation","achieved"].includes(command.entryMode)) return invalid("Неизвестный вид ввода.");
      if (command.entryMode === p.entryMode) return unchanged(live);
      if (measured || p.coordinates.length || p.imports) return newTrial();
      return withProtocol(live,{ ...p, entryMode: command.entryMode },
        p.entryMode === null && live.planning.receipt ? "measurement" : "method");
    }
    if (![null,"2006","2016"].includes(command.edition)) return invalid("Неизвестная редакция.");
    if (command.edition === p.edition) return unchanged(live);
    if (measured && !confirmed) return confirm("method", next => select(next,true));
    return withProtocol(live,{ ...p, edition: command.edition },
      p.edition === null && live.planning.receipt ? "measurement" : "method");
  }
  return select(c,false);
}

export type Reading = Stamp & Observation & {
  entryMode: EntryMode; positionId: string; targetMm: string; direction: "up" | "down";
};

/** Editing and importing share the same single revision boundary. */
export function commitReadings(c: FormContext, p: Protocol, inputs: FormContext["request"]["inputs"]): Outcome {
  if (p.entryMode === "achieved" && (p.projection || planReady(c.record,inputs,c.planning))) {
    p = { ...p, projection: "decimal-g2-1" };
    inputs = projectInputs(inputs,p.coordinates);
  }
  const record = p.entryMode === "deviation" && !c.record.protocol && !p.imports ? c.record : { ...c.record, protocol: p };
  return finish(c,revise(record,"description"),"measurement",inputs);
}

/** Preserve the original, including partial decimal input. */
export function applyReading(c: FormContext, reading: Reading): Outcome {
  const error = check(c,reading);
  if (error) return error;
  const { entryMode, positionId, targetMm, direction, repeat, raw, sourceUnit } = reading;
  const { inputs } = c.request;
  const row = inputs.positions.find(r => r.positionId === positionId);
  const p = protocolOf(c.record);
  if (!row || row.targetMm !== targetMm || !["up","down"].includes(direction) ||
      !Number.isInteger(repeat) || repeat < 1 || repeat > 5 || raw !== null && typeof raw !== "string")
    return invalid("Проверьте позицию, цель, направление и подход.");
  if (!entryMode || entryMode !== p.entryMode || !["mm","um"].includes(sourceUnit))
    return invalid("Несовместимый вид ввода или единица.");
  if (entryMode === "achieved") {
    if (sourceUnit !== "mm") return invalid("Для достигнутой координаты требуются миллиметры.");
    const old = p.coordinates.find(r => r.positionId === positionId && r.direction === direction && r.repeat === repeat);
    if (old?.raw === raw) return unchanged(c);
    const item = { positionId,targetMm,direction,repeat,raw,sourceUnit } as const;
    const coordinates = old ? p.coordinates.map(r => r === old ? item : r) : [...p.coordinates,item];
    return commitReadings(c,{ ...p,coordinates },inputs);
  }
  const old = row.observations[direction].find(r => r.repeat === repeat);
  if (!old) return invalid("Отсутствует адрес подхода.");
  if (old.sourceUnit === sourceUnit && old.raw === raw) return unchanged(c);
  if (old.raw !== "" && old.raw !== null && old.sourceUnit !== sourceUnit) return newTrial();
  const series = row.observations[direction].map(o => o === old ? { repeat,raw,sourceUnit } : o);
  const positions = inputs.positions.map(r => r === row ? { ...row, observations: { ...row.observations,[direction]: series } } : r);
  return commitReadings(c,p,{ ...inputs, positions });
}
