import { axisAlgorithmVersion, checkAxisInputs, demoProfile, type AxisInputs, type AxisResult } from "../core/axis";
import { axisFields, type AxisValues, type Extremum } from "../core/aggregate";
import type { Position, PositionInput, Series } from "../core/contracts";
import { normalize } from "../core/input";
import { snapshotDigest } from "../core/snapshot";
import { travelEntry } from "../web/model";
import { readInputs, readOrigin } from "./trial";
import { readDiagnostics } from "./runsDiagnostics";
import { extremaDirections, positionFields, seriesFields } from "./runsFields";
import { counter, fail, id, list, object, oneOf, string } from "./validation";

type Success = Extract<AxisResult, { state: "research-computed" }>;
type Failure = Exclude<AxisResult, Success>;
type StoredPosition<T> = Position<T> & { positionId: string; targetMm: T };
type RunKey = Omit<AxisResult["key"], "inputDigest"> & { inputDigest: string };
type Common = RunKey & Pick<AxisResult, "inputSnapshot" | "origin" | "executionPurpose" | "methodStatus" |
  "productionEligible" | "budgetStatus" | "applicability" | "report">;
type StoredSuccess = Common & Pick<Success, "state" | "inputStatus" | "units" | "positionCount" |
  "observationCount" | "extrema" | "representation"> & { axis: AxisValues<string>; positions: StoredPosition<string>[] };
export type StoredRun = StoredSuccess | (Common & Pick<Failure, "state" | "inputStatus" | "errors">);

const commonKeys = ["trialId", "runId", "inputRevision", "inputDigest", "profileId", "profileVersion", "sdMethod",
  "algorithmVersion", "numericalPolicyVersion", "inputSnapshot", "origin", "executionPurpose", "methodStatus",
  "productionEligible", "budgetStatus", "applicability", "report", "state", "inputStatus"] as const;
const successKeys = ["units", "positionCount", "observationCount", "axis", "positions", "extrema", "representation"] as const;
const branches = ["cross", "up", "down"] as const;

export function encodeBinary64(value: number): string {
  if (!Number.isFinite(value)) fail("quantity", "Требуется конечное значение binary64.");
  return Object.is(value, -0) ? "-0" : String(value);
}

export function decodeBinary64(value: unknown, path = "quantity"): number {
  // Accept only the writer's shortest reversible decimal, including the sign bit of zero.
  if (typeof value !== "string" || value.length > 32) fail(path, "Ожидалась строка binary64.");
  const n = Number(value);
  if (!Number.isFinite(n) || encodeBinary64(n) !== value) fail(path, "Неканоническая запись binary64.");
  return n;
}

function wireQuantity(value: unknown, path: string): string {
  return encodeBinary64(decodeBinary64(value, path));
}

function fields<K extends string, T>(keys: readonly K[], field: (key: K) => T): Record<K, T> {
  return Object.fromEntries(keys.map((k) => [k, field(k)])) as Record<K, T>;
}

function mapPosition<T, U>(p: StoredPosition<T>, convert: (value: T) => U): StoredPosition<U> {
  const series = (s: Series<T>) => fields(seriesFields, (k) => convert(s[k]));
  return { positionId: p.positionId, ...fields(positionFields, (k) => convert(p[k])), up: series(p.up),
    down: series(p.down), activeCandidates: [...p.activeCandidates] };
}

function readPosition(value: unknown, input: PositionInput, path: string): StoredPosition<string> {
  const { positionId } = input;
  const p = object(value, path, ["positionId", "up", "down", "activeCandidates", ...positionFields]);
  if (p.positionId !== positionId) fail(path + ".positionId", "Порядок и ID позиций должны совпадать со снимком.");
  const target = normalize(input.targetMm, "mm", { positionId, field: "targetMm" }, "mm");
  if (p.targetMm !== encodeBinary64(target.binary64))
    fail(path + ".targetMm", "Координата графика расходится с исходной целью в мм.");
  const series = (key: "up" | "down") => {
    const s = object(p[key], path + "." + key, seriesFields);
    return fields(seriesFields, (k) => wireQuantity(s[k], path + "." + key + "." + k));
  };
  const branchPath = path + ".activeCandidates";
  const activeCandidates = list(p.activeCandidates, branchPath).map((b) => oneOf(b, branchPath, branches));
  if (!activeCandidates.length || activeCandidates.some((b, i) => i > 0 && branches.indexOf(b) <= branches.indexOf(activeCandidates[i-1])))
    fail(branchPath, "Ожидались уникальные определяющие ветви в порядке cross, up, down.");
  return { positionId, up: series("up"), down: series("down"), activeCandidates,
    ...fields(positionFields, (k) => wireQuantity(p[k], path + "." + k)) };
}

function readExtrema(value: unknown, inputs: AxisInputs, path: string): StoredSuccess["extrema"] {
  const kinds = Object.keys(extremaDirections) as Extremum[];
  const e = object(value, path, kinds);
  return fields(kinds, (kind) => {
    const p = path + "." + kind;
    const sources = list(e[kind], p);
    if (!sources.length) fail(p, "Требуется хотя бы один источник экстремума.");
    let previous = -1;
    return sources.map((value, i) => {
      const location = p + "[" + i + "]";
      const s = object(value, location, ["kind", "positionId", "direction", "positionOrder"]);
      const positionOrder = counter(s.positionOrder, location + ".positionOrder");
      const positionId = inputs.positions[positionOrder]?.positionId;
      if (s.kind !== kind || positionId === undefined || s.positionId !== positionId)
        fail(location, "Источник экстремума не соответствует позиции снимка или виду экстремума.");
      const direction = oneOf(s.direction, location + ".direction", extremaDirections[kind]);
      const order = 2 * positionOrder + (direction === "down" ? 1 : 0);
      if (order <= previous) fail(location, "Повтор или неверный порядок источников экстремума.");
      previous = order;
      return { kind, positionId, direction, positionOrder };
    });
  });
}

function textList(value: unknown, path: string) {
  return list(value, path).map((entry) => string(entry, path));
}

/** Cross-check the four issue codes emitted by axis-demo-1 against this run's own record. */
function readQualifications(r: Record<string, unknown>, inputs: AxisInputs, path: string): Pick<Common, "applicability" | "report"> {
  const a = object(r.applicability, path + ".applicability", ["state", "issues"]);
  const report = object(r.report, path + ".report", ["state", "missingFields"]);
  const missingFields = textList(report.missingFields, path + ".report.missingFields");
  const reportState = missingFields.length ? "incomplete" : "notAssessed";
  if (report.state !== reportState) fail(path + ".report.state", "Статус расходится с перечнем пропусков при расчёте.");
  const issues = textList(a.issues, path + ".applicability.issues");
  const positionCount = inputs.positions.length;
  const travel = travelEntry(inputs.axis.fullTravelMm).state;
  const shortPlan = positionCount > 0 && positionCount < 5;
  const outsideTravel = travel === "above-limit" || travel === "nonpositive";
  const expected: string[] = [];
  if (shortPlan) expected.push("PLAN_TOO_SHORT");
  if (outsideTravel) expected.push("OUTSIDE_TRAVEL_PROFILE");
  if (travel === "invalid" || travel === "missing") expected.push("TRAVEL_UNCONFIRMED");
  if (missingFields.some(key => ["instrument", "temperature", "warmup"].includes(key)))
    expected.push("CONDITIONS_UNCONFIRMED");
  const state = shortPlan || outsideTravel ? "outOfScope" : "unconfirmed";
  if (a.state !== state || issues.length !== expected.length || expected.some((code, i) => code !== issues[i]))
    fail(path + ".applicability", "Оценка применимости расходится с фактами снимка расчёта.");
  return { applicability: { state, issues }, report: { state: reportState, missingFields } };
}

function readCommon(r: Record<string, unknown>, trialId: string, path: string): Common {
  if (r.trialId !== trialId) fail(path + ".trialId", "Попытка принадлежит другому испытанию.");
  const runId = id(r.runId, path + ".runId");
  const inputRevision = counter(r.inputRevision, path + ".inputRevision");
  if (inputRevision < 1) fail(path + ".inputRevision", "Редакции входов начинаются с 1.");
  const inputDigest = string(r.inputDigest, path + ".inputDigest");
  if (!/^[0-9a-f]{64}$/.test(inputDigest)) fail(path + ".inputDigest", "Требуется SHA-256 снимка входов.");
  const inputSnapshot = readInputs(r.inputSnapshot, path + ".inputSnapshot");
  const { profileId, profileVersion, sdMethod, numericalPolicyVersion } = inputSnapshot.profile;
  if (r.profileId !== profileId || r.profileVersion !== profileVersion || r.sdMethod !== sdMethod ||
      r.numericalPolicyVersion !== numericalPolicyVersion || r.algorithmVersion !== axisAlgorithmVersion)
    fail(path, "Ключ попытки должен содержать поддержанные версии и соответствовать её снимку.");
  if (r.executionPurpose !== demoProfile.executionPurpose || r.methodStatus !== "proposed" ||
      r.budgetStatus !== "budget-not-approved" || r.productionEligible !== false)
    fail(path, "Недопустимая квалификация результата исследовательского профиля.");
  return {
    trialId, runId, inputRevision, inputDigest, profileId, profileVersion, sdMethod, numericalPolicyVersion,
    algorithmVersion: axisAlgorithmVersion, inputSnapshot, origin: readOrigin(r.origin, path + ".origin"), executionPurpose: "research-demo",
    methodStatus: "proposed", budgetStatus: "budget-not-approved", productionEligible: false,
    ...readQualifications(r, inputSnapshot, path),
  };
}

function readSuccess(r: Record<string, unknown>, common: Common, path: string): StoredSuccess {
  const inputs = common.inputSnapshot;
  const positionCount = inputs.positions.length;
  const observationCount = positionCount * 10;
  const storedPositions = list(r.positions, path + ".positions");
  if (r.inputStatus !== "valid" || !positionCount || r.positionCount !== positionCount ||
      storedPositions.length !== positionCount || r.observationCount !== observationCount)
    fail(path, "Размеры успешного расчёта должны совпадать с его входным снимком.");
  if (!checkAxisInputs(inputs).valid) fail(path + ".inputSnapshot", "Входы успешной попытки не проходят проверку ядра.");
  const u = object(r.units, path + ".units", ["coordinate", "deviation", "variance", "axis"]);
  if (u.coordinate !== "mm" || u.deviation !== "um" || u.variance !== "um2" || u.axis !== "um")
    fail(path + ".units", "Указаны неподдерживаемые единицы.");
  const axisObject = object(r.axis, path + ".axis", axisFields);
  const axis = fields(axisFields, (k) => wireQuantity(axisObject[k], path + ".axis." + k));
  const positions = storedPositions.map((item, i) => readPosition(item, inputs.positions[i], path + ".positions[" + i + "]"));
  const extrema = readExtrema(r.extrema, inputs, path + ".extrema");
  const rep = object(r.representation, path + ".representation", ["changedAxisFields", "changedObservations"]);
  const changedObservations = counter(rep.changedObservations, path + ".representation.changedObservations");
  const changedAxisFields = list(rep.changedAxisFields, path).map((field) => oneOf(field, path, axisFields));
  if (changedObservations > observationCount || new Set(changedAxisFields).size !== changedAxisFields.length ||
      (!changedObservations && changedAxisFields.length))
    fail(path + ".representation", "Несогласованный состав сведений о представлении.");
  return { ...common, state: "research-computed", inputStatus: "valid", positionCount, observationCount,
    units: { coordinate: "mm", deviation: "um", variance: "um2", axis: "um" },
    axis, positions, extrema, representation: { changedAxisFields, changedObservations } };
}

/** Verifies the historical input gate and structure; its quantities have no authority on import. */
export async function readRun(value: unknown, trialId: string): Promise<StoredRun> {
  const path = "runs[]";
  const header = object(value, path, commonKeys, [...successKeys, "errors"]);
  const state = oneOf(header.state, path + ".state", ["research-computed", "failed", "notStarted"] as const);
  const r = object(value, path, [...commonKeys, ...(state === "research-computed" ? successKeys : ["errors"])]);
  const common = readCommon(r, trialId, path);
  let run: StoredRun;
  if (state === "research-computed") run = readSuccess(r, common, path);
  else {
    const inputStatus = oneOf(r.inputStatus, path + ".inputStatus", ["valid", "unconfirmed", "invalid", "empty"] as const);
    if ((state === "notStarted") !== (inputStatus === "invalid")) fail(path, "Состояние отказа не соответствует статусу входов.");
    const errors = readDiagnostics(r.errors, common.runId, state, inputStatus, common.inputSnapshot, path + ".errors");
    run = { ...common, state, inputStatus, errors };
  }
  if (run.inputDigest !== await snapshotDigest(run.inputSnapshot))
    fail(path + ".inputDigest", "Хеш сохранённой попытки не совпал с её собственным снимком.");
  return run;
}

/** Call only after the application has accepted the completion for its active attempt. */
export function captureRun(result: AxisResult): Promise<StoredRun> {
  const { key, ...body } = structuredClone(result);
  const common = { ...key, ...body };
  if (body.state !== "research-computed") return readRun(common, key.trialId);
  return readRun({ ...common, axis: fields(axisFields, (k) => encodeBinary64(body.axis[k])),
    positions: body.positions.map((p) => mapPosition(p, encodeBinary64)) }, key.trialId);
}

/** Materialize core-shaped data for historical presentation, never for the active calculation. */
export function restoreRunResult(run: StoredRun): AxisResult {
  const { trialId, runId, inputRevision, inputDigest, profileId, profileVersion, sdMethod, algorithmVersion,
    numericalPolicyVersion, ...body } = structuredClone(run);
  const key = { trialId, runId, inputRevision, inputDigest, profileId, profileVersion, sdMethod, algorithmVersion, numericalPolicyVersion };
  if (body.state !== "research-computed") return { ...body, key };
  return { ...body, key, axis: fields(axisFields, (k) => decodeBinary64(body.axis[k])),
    positions: body.positions.map((p) => mapPosition(p, decodeBinary64)) };
}
