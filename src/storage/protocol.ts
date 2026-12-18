import { consistent } from "../web/ux03gMeasurements/projection";
import { readSource } from "./measurementSource";
import type { AxisInputs } from "../core/axis";
import { canonicalSnapshot } from "../core/snapshot";
import { hasEnteredObservations } from "../planning/changes";
import type { TrialRecord } from "../web/reportRecord";
import { invalidLabel, protocolOf, scalars, tables, type Coordinate, type Protocol, type Row, type Spec } from "../web/ux03gData/schema";
import { counter, fail, id, list, object, oneOf, string } from "./validation";

function values(value: unknown, path: string, specs: Spec[], complete: boolean) {
  const keys = specs.map(s => s.key);
  const v = object(value, path, complete ? keys : [], keys);
  return Object.fromEntries(Object.entries(v).map(([key, item]) => {
    const spec = specs.find(s => s.key === key)!;
    const raw = string(item, path+"."+key);
    if (spec.options?.length && !spec.options.some(o => o.value === raw)) fail(path+"."+key, "Неизвестный вариант.");
    if (spec.rule === "label" && invalidLabel(raw)) fail(path+"."+key, "Нужно собственное непустое название.");
    return [key,raw];
  }));
}

export function readProtocol(value: unknown, path: string): Protocol {
  const p = object(value,path,["version","entryMode","edition","fields","rows","coordinates"],["projection","imports"]);
  if (p.version !== 1) fail(path+".version","Версия дополнений не поддерживается.","FILE_VERSION");
  const entryMode = p.entryMode === null ? null : oneOf(p.entryMode,path+".entryMode",["deviation","achieved"]);
  const edition = p.edition === null ? null : oneOf(p.edition,path+".edition",["2006","2016"]);
  const definitions = tables.filter(t => t.id !== "temperatures");
  const rows = object(p.rows,path+".rows",[],definitions.map(t => t.id));
  const groups: Protocol["rows"] = {};
  const ids = new Set<string>();
  for (const [key, items] of Object.entries(rows)) {
    const columns = definitions.find(t => t.id === key)!.columns;
    groups[key] = list(items,path+".rows."+key).map((item,i): Row => {
      const at = path+".rows."+key+"["+i+"]";
      const row = object(item,at,["id","values"]);
      const rowId = id(row.id,at+".id");
      if (ids.has(rowId)) fail(at,"Повтор ID строки.");
      ids.add(rowId);
      return { id: rowId, values: values(row.values,at+".values",columns,true) };
    });
  }
  const addresses = new Set<string>();
  const coordinates = list(p.coordinates,path+".coordinates").map((item,i): Coordinate => {
    const at = path+".coordinates["+i+"]";
    const o = object(item,at,["positionId","targetMm","direction","repeat","sourceUnit","raw"]);
    const positionId = id(o.positionId,at+".positionId");
    const repeat = counter(o.repeat,at+".repeat");
    const direction = oneOf(o.direction,at+".direction",["up","down"]);
    const address = JSON.stringify([positionId,direction,repeat]);
    if (entryMode !== "achieved" || repeat < 1 || repeat > 5 || addresses.has(address))
      fail(at,"Неверный вид ввода или неоднозначный адрес координаты.");
    addresses.add(address);
    return { positionId, repeat, direction, targetMm: string(o.targetMm,at+".targetMm"),
      raw: o.raw === null ? null : string(o.raw,at+".raw"), sourceUnit: oneOf(o.sourceUnit,at+".sourceUnit",["mm"]) };
  });
  const imports = Object.hasOwn(p,"imports") ? list(p.imports,path+".imports").map(readSource) : undefined;
  if (imports && (!imports.length || imports.some(s => s.mode !== entryMode))) fail(path,"Несовместимый источник.");
  return { version: 1, entryMode, edition, ...(imports && { imports }),
    ...(Object.hasOwn(p,"projection") && { projection: oneOf(p.projection,path+".projection",["decimal-g2-1"]) }),
    fields: values(p.fields,path+".fields",scalars.filter(s => !s.original),false),
    rows: groups, coordinates };
}

export function checkBindings(record: TrialRecord, inputs: AxisInputs, path: string) {
  const p = record.protocol;
  if (!p) return;
  if (p.projection && !consistent(p, inputs)) fail(path,"Проекция не соответствует первичным координатам и целям.");
  if (!p.projection && p.entryMode !== "deviation" && inputs.positions.some(hasEnteredObservations))
    fail(path, "Нельзя использовать отклонения без выбранного режима отклонений.");
  const targets = new Map(inputs.positions.map(pos => [pos.positionId,pos.targetMm]));
  for (const reading of p.coordinates)
    if (targets.get(reading.positionId) !== reading.targetMm)
      fail(path+".coordinates","Координата относится к другой позиции или цели.");
  const seen = new Set<string>();
  for (const row of p.rows.exceptions ?? []) {
    const key = row.values.positionId;
    if (!key) continue;
    if (!targets.has(key) || seen.has(key)) fail(path+".rows.exceptions","Неизвестная или повторная позиция выдержки.");
    seen.add(key);
  }
}

export function recorded(record: TrialRecord, inputs: AxisInputs) {
  return inputs.positions.some(hasEnteredObservations) ||
    !!record.protocol?.coordinates.some(c => c.raw !== null && c.raw !== "");
}

export function changedMode(before: TrialRecord, after: TrialRecord) {
  const left = protocolOf(before), right = protocolOf(after);
  return left.entryMode !== right.entryMode || left.edition !== right.edition;
}

// The transaction must also defend the binding if a caller bypassed the form.
export function changesBinding(before: TrialRecord, after: TrialRecord) {
  const left = protocolOf(before), right = protocolOf(after);
  if (left.entryMode !== right.entryMode) return true;
  const replaced = (old: string | undefined, next: string | undefined) =>
    !!old?.trim() && old !== "unknown" && old !== next;
  for (const f of scalars) {
    if (f.impact !== "identity" && f.impact !== "correction") continue;
    const map = (r: TrialRecord) => !f.original ? r.protocol?.fields :
      f.original.area === "conditions" ? r.conditions.fields : r[f.original.area];
    const old = map(before)?.[f.key];
    if (replaced(old,map(after)?.[f.key]) ||
        (old === "unknown" && f.kind !== "choice" && old !== map(after)?.[f.key])) return true;
  }
  for (const key of ["devices","sensors"]) {
    const byId = new Map((right.rows[key] ?? []).map(row => [row.id,row.values]));
    for (const row of left.rows[key] ?? []) {
      const next = byId.get(row.id);
      if (Object.entries(row.values).some(([name,raw]) => raw.trim() && next?.[name] !== raw)) return true;
    }
  }
  return false;
}

export function readingsChanged(before: TrialRecord, after: TrialRecord) {
  return changedMode(before,after) ||
    canonicalSnapshot(before.protocol?.coordinates ?? []) !== canonicalSnapshot(after.protocol?.coordinates ?? []);
}
