import { checkSources } from "./measurementSource";
import { checkBindings, readProtocol } from "./protocol";
import { nextRevision } from "../planning/revision";
import type { AxisInputs, AxisRequest } from "../core/axis";
import { demoProfile, type Observation } from "../core/contracts";
import { canonicalSnapshot, snapshotDigest } from "../core/snapshot";
import type { PlanSession } from "../web/planModel";
import { fields, type Area } from "../web/reportFields";
import type { TrialRecord } from "../web/reportRecord";
import { readPlanSession } from "./plan";
import { counter, fail, id, list, object, oneOf, string } from "./validation";

export interface StoredTrial extends TrialRecord {
  entryStatus: "draft" | "submitted";
  inputs: AxisInputs;
  origin: AxisRequest["origin"];
  inputRevision: number;
  planning: PlanSession;
}

export function countEntered(inputs: AxisInputs) {
  let count = 0;
  for (const row of inputs.positions) for (const series of [row.observations.up, row.observations.down])
    for (const obs of series) if (obs.raw !== null && obs.raw !== "") count++;
  return count;
}

export function readInstant(value: unknown, path: string) {
  const s = string(value, path);
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?Z$/.exec(s);
  const epoch = Date.parse(s);
  if (
    !match ||
    !Number.isFinite(epoch) ||
    new Date(epoch).toISOString() !== match[1] + "." + (match[2] ?? "").padEnd(3, "0") + "Z"
  )
    fail(path, "Ожидается существующий момент UTC в формате ISO с Z.");
  return s;
}
function positive(value: unknown, path: string) {
  const n = counter(value, path);
  if (!n) fail(path, "Редакции начинаются с 1.");
  return n;
}
function flag(value: unknown, path: string) {
  if (typeof value !== "boolean") fail(path, "Требуется логическое значение.");
  return value;
}

export function readOrigin(value: unknown, path = "origin"): AxisRequest["origin"] {
  const o = object(value, path, ["kind"], ["sourceId"]);
  if (o.kind === "measurement") {
    if (Object.hasOwn(o, "sourceId")) fail(path + ".sourceId", "Измерение не имеет ID синтетического примера.");
    return { kind: "measurement" };
  }
  return {
    kind: oneOf(o.kind, path + ".kind", ["synthetic"] as const),
    sourceId: id(o.sourceId, path + ".sourceId"),
  };
}

export function readInputs(value: unknown, path = "inputs"): AxisInputs {
  const inputs = object(value, path, ["axis", "profile", "positions"]);
  const profile = object(inputs.profile, path + ".profile", Object.keys(demoProfile));
  for (const [k, v] of Object.entries(demoProfile)) {
    if (profile[k] !== v) fail(path + ".profile." + k, "Профиль или версия не поддерживается.");
  }
  const a = object(inputs.axis, path + ".axis", ["kind", "name", "fullTravelMm"]);
  const seen = new Set<string>();
  const positions = list(inputs.positions, path + ".positions").map((v, i) => {
    const p = path + ".positions[" + i + "]",
      row = object(v, p, ["positionId", "targetMm", "observations"]);
    const positionId = id(row.positionId, p + ".positionId");
    if (seen.has(positionId)) fail(p + ".positionId", "Повтор ID позиции.");
    seen.add(positionId);
    const observations = object(row.observations, p + ".observations", ["up", "down"]);
    function series(direction: "up" | "down"): Observation[] {
      const addr = p + ".observations." + direction,
        all = list(observations[direction], addr);
      if (all.length !== 5) fail(addr, "Пять адресуемых повторов обязательны даже у пустой строки.");
      const repeats = new Set<number>();
      return all.map((entry, j) => {
        const at = addr + "[" + j + "]",
          o = object(entry, at, ["repeat", "raw", "sourceUnit"]);
        const repeat = counter(o.repeat, at + ".repeat");
        if (repeat < 1 || repeat > 5 || repeats.has(repeat))
          fail(at + ".repeat", "Неоднозначный или неизвестный адрес повтора.");
        repeats.add(repeat);
        return {
          repeat,
          raw: o.raw === null ? null : string(o.raw, at + ".raw"),
          sourceUnit: oneOf(o.sourceUnit, at + ".sourceUnit", ["mm", "um"] as const),
        };
      });
    }
    return {
      positionId,
      targetMm: string(row.targetMm, p + ".targetMm"),
      observations: { up: series("up"), down: series("down") },
    };
  });
  return {
    profile: { ...demoProfile },
    axis: {
      kind: oneOf(a.kind, path + ".axis.kind", ["linear"] as const),
      name: string(a.name, path + ".axis.name"),
      fullTravelMm: a.fullTravelMm === null ? null : string(a.fullTravelMm, path + ".axis.fullTravelMm"),
    },
    positions,
  };
}

const recordKeys = [
  "trialId",
  "recordRevision",
  "createdAt",
  "updatedAt",
  "basisRevision",
  "planBasisRevision",
  "machine",
  "conditions",
  "reportMeta",
  "presentation",
] as const;
function fieldValues(v: unknown, area: Area, path: string): Record<string, string> {
  const allowed = fields.filter((f) => f.area === area).map((f) => f.key);
  const map = object(v, path, [], allowed);
  return Object.fromEntries(Object.entries(map).map(([k, s]) => [k, string(s, path + "." + k)]));
}

export function readRecord(value: unknown, path = "record"): TrialRecord {
  const r = object(value, path, recordKeys, ["protocol"]);
  const cond = object(r.conditions, path + ".conditions", ["fields", "temperatures"]);
  const seen = new Set<string>();
  const temperatures = list(cond.temperatures, path + ".conditions.temperatures").map((t, i) => {
    const at = path + ".conditions.temperatures[" + i + "]",
      o = object(t, at, ["id", "location", "start", "end"]);
    const key = id(o.id, at + ".id");
    if (seen.has(key)) fail(at + ".id", "Повтор ID температурной точки.");
    seen.add(key);
    return {
      id: key,
      location: string(o.location, at + ".location"),
      start: string(o.start, at + ".start"),
      end: string(o.end, at + ".end"),
    };
  });
  const at = path + ".presentation",
    p = object(r.presentation, at, [
      "downFirst",
      "showObservations",
      "showMeanBoth",
      "locale",
      "coordinateUnit",
      "deviationUnit",
      "formatterVersion",
      "displayStep",
    ]);
  if (p.displayStep !== null) fail(at + ".displayStep", "Шаг отображения текущего профиля должен быть null.");
  return {
    ...(Object.hasOwn(r,"protocol") && { protocol: readProtocol(r.protocol, path+".protocol") }),
    trialId: id(r.trialId, path + ".trialId"),
    recordRevision: id(r.recordRevision, path + ".recordRevision"),
    createdAt: readInstant(r.createdAt, path + ".createdAt"),
    updatedAt: readInstant(r.updatedAt, path + ".updatedAt"),
    basisRevision: id(r.basisRevision, path + ".basisRevision"),
    planBasisRevision: r.planBasisRevision === null ? null : id(r.planBasisRevision, path + ".planBasisRevision"),
    machine: fieldValues(r.machine, "machine", path + ".machine"),
    conditions: { fields: fieldValues(cond.fields, "conditions", path + ".conditions.fields"), temperatures },
    reportMeta: fieldValues(r.reportMeta, "reportMeta", path + ".reportMeta"),
    presentation: {
      downFirst: flag(p.downFirst, at + ".downFirst"),
      showObservations: flag(p.showObservations, at + ".showObservations"),
      showMeanBoth: flag(p.showMeanBoth, at + ".showMeanBoth"),
      locale: oneOf(p.locale, at + ".locale", ["ru-RU"] as const),
      coordinateUnit: oneOf(p.coordinateUnit, at + ".coordinateUnit", ["mm"] as const),
      deviationUnit: oneOf(p.deviationUnit, at + ".deviationUnit", ["um"] as const),
      formatterVersion: oneOf(p.formatterVersion, at + ".formatterVersion", ["demo-1"] as const),
      displayStep: null,
    },
  };
}

async function checkPlan(trial: StoredTrial) {
  const { accepted, receipt, frame, serial } = trial.planning;
  const path = "trial.planning";
  if (!accepted) {
    if (receipt) fail(path + ".receipt", "Квитанция без принятого плана.");
    // A subsequent geometry edit can clear the accepted plan while retaining a frame and the prior basis revision.
    return;
  }
  const { base, passport } = accepted.request;
  const inputs = trial.inputs;
  if (
    !trial.planBasisRevision ||
    base.trialId !== trial.trialId ||
    base.inputRevision > trial.inputRevision ||
    Number(base.conditionsVersion) > serial ||
    passport.name !== inputs.axis.name ||
    passport.fullTravelMm !== inputs.axis.fullTravelMm ||
    canonicalSnapshot(passport.frame) !== canonicalSnapshot(frame)
  )
    fail(path + ".accepted.request", "Принятый план относится к другой оси, системе координат или редакции.");
  if (
    accepted.positions.length !== inputs.positions.length ||
    !accepted.positions.every(
      (row, i) =>
        row.positionId === inputs.positions[i].positionId &&
        (row.executableMm ?? row.rawMm) === inputs.positions[i].targetMm,
    )
  )
    fail(path + ".accepted.positions", "Строки принятого плана расходятся с матрицей.");
  if (base.inputRevision === trial.inputRevision && base.inputDigest !== (await snapshotDigest(inputs)))
    fail(
      path + ".accepted.request.base.inputDigest",
      "SHA исходного основания расходится со снимком той же редакции.",
    );
  if (!receipt) {
    if (trial.planBasisRevision === trial.basisRevision)
      fail(path + ".receipt", "Нет квитанции действующего основания.");
    return; // Engineering edits expire the receipt but retain the accepted proposal as historical evidence.
  }
  const advanced = receipt.inputRevision !== base.inputRevision;
  if (
    receipt.trialId !== trial.trialId ||
    receipt.proposalVersion !== accepted.version ||
    receipt.conditionsVersion !== base.conditionsVersion ||
    receipt.inputRevision > trial.inputRevision ||
    (advanced && receipt.inputRevision !== nextRevision(base.inputRevision)) ||
    (advanced ? receipt.inputDigest === base.inputDigest : receipt.inputDigest !== base.inputDigest) ||
    (receipt.inputRevision === trial.inputRevision && receipt.inputDigest !== (await snapshotDigest(inputs)))
  )
    fail(path + ".receipt", "Квитанция не соответствует принятому плану и редакции его применения.");
}

export async function readTrial(value: unknown): Promise<StoredTrial> {
  const r = object(value, "trial", [
    ...recordKeys,
    "entryStatus",
    "inputs",
    "inputRevision",
    "origin",
    "planning",
  ], ["protocol"]);
  const keys = Object.hasOwn(r,"protocol") ? [...recordKeys,"protocol"] : recordKeys;
  const record = readRecord(Object.fromEntries(keys.map((k) => [k, r[k]])), "trial");
  const trial: StoredTrial = {
    ...record,
    entryStatus: oneOf(r.entryStatus, "trial.entryStatus", ["draft", "submitted"] as const),
    inputs: readInputs(r.inputs, "trial.inputs"),
    inputRevision: positive(r.inputRevision, "trial.inputRevision"),
    origin: readOrigin(r.origin, "trial.origin"),
    planning: await readPlanSession(r.planning, "trial.planning"),
  };
  checkBindings(trial, trial.inputs, "trial.protocol");
  await checkPlan(trial);
  await checkSources(trial.protocol?.imports);
  return trial;
}

/** Capture only committed editor state. In-progress coordinate buffers and active run IDs belong to the live UI. */
export function captureTrial(
  request: AxisRequest,
  record: TrialRecord,
  session: PlanSession,
  entryStatus: StoredTrial["entryStatus"] = "draft",
) {
  if (record.trialId !== request.trialId) fail("trial.trialId", "Запись и запрос относятся к разным испытаниям.");
  // The UI clears optional session keys with undefined. JSON represents their absence by omitting these keys.
  const planning = { ...session };
  for (const k of ["manualForm", "accepted", "receipt"] as const)
    if (planning[k] === undefined) delete planning[k];
  return readTrial(
    structuredClone({
      ...record,
      inputs: request.inputs,
      inputRevision: request.inputRevision,
      origin: request.origin,
      entryStatus,
      planning,
    }),
  );
}

/** For a StoredTrial obtained from captureTrial/readTrial. No imported result is returned as an active calculation. */
export function restoreTrial(snapshot: StoredTrial) {
  const { inputs, inputRevision, origin, planning, entryStatus, ...record } = structuredClone(snapshot);
  const request: AxisRequest = { trialId: record.trialId, inputs, inputRevision, origin, runId: "draft" };
  return { request, record, planning, entryStatus };
}
