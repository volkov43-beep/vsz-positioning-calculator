import { archiveU, wireU, reviewU, withU, type ULedger } from "./uncertainty";
import { canonicalSnapshot, snapshotDigest } from "../core/snapshot";
import type { LiveMode } from "../core/ux03gModes/context";
import { calculateMode, verifyBinding, type ModeRun } from "../core/ux03gModes/run";
import type { ModePlan, ModeRow } from "../core/ux03gModes/types";
import { verifyModeSource, type ModeBookSource } from "../excel/horizontal/modes";
import { encodeJsonBytes, fileContentDigest, parseJsonBytes } from "./json";
import { list, object, string, fail, counter, oneOf } from "./validation";

export const passportKeys = ["title","date","model","serial","inventory","controller","type","setup",
  "instrument","line","corrections","program","warmup","environment","notes"] as const;
export type Passport = Record<typeof passportKeys[number], string>;
export type ImportStrategy = "replace" | "preserve";
export interface ImportEntry {
  revision: number;
  source: ModeBookSource;
  strategy: ImportStrategy;
  before: ModeRow[];
}
export interface ModeTrial extends LiveMode {
  uncertainty?: ULedger;
  passport: Passport;
  runs: ModeRun[];
  imports: ImportEntry[];
}
export const directions = ["down","up"] as const;
export function blankRows(plan: ModePlan) {
  const empty = (d: typeof directions[number]) =>
    Array<string>(plan.spec.directions === "both" || plan.spec.directions === d ? plan.n : 0).fill("");
  return plan.positions.map(p => ({positionId:p.positionId, down:empty("down"), up:empty("up")}));
}
export async function acceptPlan(plan: ModePlan, passport: Passport): Promise<ModeTrial> {
  const data = structuredClone({plan,passport});
  if (data.plan.spec.passportDigest !== await snapshotDigest(data.passport)) throw Error("Паспорт изменился.");
  const trial: ModeTrial = {...data, trialId:crypto.randomUUID(), planDigest:await snapshotDigest(data.plan),
    inputRevision:1, basisRevision:1, recordRevision:1, rows:blankRows(data.plan), activeRunId:null, runs:[], imports:[]};
  await verifyBinding(trial);
  return trial;
}
export function replaceRows(t: ModeTrial, rows: ModeRow[]): ModeTrial {
  if (t.recordRevision >= Number.MAX_SAFE_INTEGER) throw Error("Исчерпан счётчик редакций.");
  return {...t, ...withU(archiveU(t.uncertainty)), rows, inputRevision:t.inputRevision+1, recordRevision:t.recordRevision+1, activeRunId:null};
}
export function mergeBook(t: ModeTrial, rows: ModeRow[], source: ModeBookSource, strategy: ImportStrategy) {
  checkRows(rows,t.plan);
  const next = structuredClone(t.rows);
  let additions = 0, replacements = 0;
  const changes: {positionId:string; direction:string; repeat:number; old:string; fresh:string}[] = [];
  for (const [i, r] of next.entries()) for (const d of directions) for (const [j,old] of r[d].entries()) {
    const fresh = rows[i][d][j];
    if (!fresh.trim() || old === fresh) continue;
    changes.push({positionId:r.positionId, direction:d, repeat:j+1, old, fresh});
    if (old.trim()) {
      replacements++;
      if (strategy === "preserve") continue;
    } else additions++;
    r[d][j] = fresh;
  }
  const candidate = replaceRows(t,next);
  const changed = additions + (strategy === "preserve" ? 0 : replacements);
  if (changed) candidate.imports = [...t.imports, {revision:candidate.inputRevision, source, strategy, before:t.rows}];
  return {trial: changed ? candidate : t, changes, additions, replacements, changed};
}

function checkRows(value: unknown, plan: ModePlan) {
  const rows = list(value,"rows");
  if (rows.length !== plan.positions.length) fail("rows","изменено число позиций");
  for (const [i, sample] of blankRows(plan).entries()) {
    const row = object(rows[i],"row",["positionId","down","up"]);
    if (row.positionId !== sample.positionId) fail("row","перепутаны позиции");
    for (const d of directions) {
      const values = list(row[d],d);
      if (values.length !== sample[d].length) fail(d,"изменено количество подходов");
      for (const x of values) if (string(x,d).length > 256) fail(d,"слишком длинное показание");
    }
  }
}
function checkImport(entry: ImportEntry, trial: ModeTrial, previous: number) {
  object(entry,"import",["revision","strategy","source","before"]);
  oneOf(entry.strategy,"strategy",["replace","preserve"]);
  checkRows(entry.before,trial.plan);
  if (counter(entry.revision,"revision") <= previous || entry.revision > trial.inputRevision) fail("import","неверная редакция");
  const src = object(entry.source,"source",["sha256","templateId","readings"]);
  if (!/^[a-f0-9]{64}$/.test(string(src.sha256,"sha256")) || !string(src.templateId,"templateId").trim())
    fail("source","неверный источник XLSX");
  const seen = new Set<string>(), ids = new Set(trial.plan.positions.map(p=>p.positionId));
  for (const value of list(src.readings,"readings")) {
    const r = object(value,"reading",["address","positionId","direction","repeat","lexeme","type","raw"]);
    const dir = oneOf(r.direction,"direction",directions);
    const key = canonicalSnapshot([r.positionId,dir,r.repeat]);
    if (seen.has(key) || !ids.has(string(r.positionId,"positionId")) ||
      !counter(r.repeat,"repeat") || Number(r.repeat) > trial.plan.n) fail("source","повтор или чужой адрес");
    seen.add(key);
    for (const k of ["address","lexeme","type","raw"]) string(r[k],k);
  }
}

export function historyLimit(trial: ModeTrial) {
  if (list(trial.runs,"runs").length > 256 || list(trial.imports,"imports").length > 256 ||
      (trial.runs.length+trial.imports.length)*trial.rows.length > 32768)
    fail("history","лимит истории. Сохраните резервную копию и продолжите в новом испытании");
}
/** Replay every stored run from primary rows. Do not trust numbers from a portable file. */
async function reviewAxis(trial: ModeTrial) {
  object(trial,"trial",["passport","trialId","plan","planDigest","inputRevision","basisRevision","recordRevision",
    "rows","runs","imports","activeRunId"],["uncertainty"]);
  object(trial.passport,"passport",passportKeys);
  for (const key of passportKeys) if (string(trial.passport[key],key).length > 4096) fail(key,"слишком длинное поле");
  if (!/^[a-f0-9-]{36}$/.test(string(trial.trialId,"trialId")) || trial.basisRevision !== 1 ||
      trial.inputRevision !== trial.recordRevision || trial.plan.spec.passportDigest !== await snapshotDigest(trial.passport))
    fail("trial","паспорт или основание не соответствуют плану");
  await verifyBinding(trial);
  checkRows(trial.rows,trial.plan);
  historyLimit(trial);
  let last = 1;
  for (const entry of list(trial.imports,"imports") as ImportEntry[]) {
    checkImport(entry,trial,last);
    await verifyModeSource({...trial,inputRevision:entry.revision-1,recordRevision:entry.revision-1},entry.source);
    last = entry.revision;
  }
  const ids = new Set<string>();
  let result: Awaited<ReturnType<typeof calculateMode>> | null = null;
  let previous = 1;
  for (const run of list(trial.runs,"runs") as ModeRun[]) {
    if (ids.has(run.runId) || run.inputRevision < previous || run.inputRevision > trial.inputRevision ||
      run.inputRevision !== run.recordRevision) fail("runs","нарушен порядок или идентификатор");
    ids.add(run.runId);
    previous = run.inputRevision;
    checkRows(run.rows,trial.plan);
    const replay = await calculateMode({...trial, rows:run.rows, inputRevision:run.inputRevision,
      recordRevision:run.recordRevision},run.runId,run.createdAt);
    if (canonicalSnapshot(run) !== canonicalSnapshot(replay.run)) fail("runs","исторический расчёт не воспроизводится");
    if (run.inputRevision === trial.inputRevision && canonicalSnapshot(run.rows) !== canonicalSnapshot(trial.rows))
      fail("runs","текущая редакция имеет другие показания");
    if (trial.activeRunId === run.runId) result = replay;
  }
  const latest = trial.runs.at(-1);
  const expected = latest?.inputRevision === trial.inputRevision ? latest.runId : null;
  if (expected !== trial.activeRunId) fail("activeRunId","текущий результат не подтверждён");
  return result;
}
export async function reviewTrial(trial: ModeTrial) {
  const result=await reviewAxis(trial);
  if (Object.hasOwn(trial,"uncertainty")) await reviewU(trial.uncertainty,trial);
  return result;
}
export const format = "vsz-mode-trial";
export async function backupBytes(trial: ModeTrial) {
  const content = {format, formatVersion:trial.uncertainty?2:1, payload:wireU(structuredClone(trial))};
  const sha256 = await fileContentDigest(content);
  return encodeJsonBytes({...content,sha256});
}
export async function openBackup(bytes: Uint8Array) {
  const {format:tag,formatVersion,payload,sha256} = object(parseJsonBytes(bytes),"$",["format","formatVersion","payload","sha256"]);
  if (tag !== format || (formatVersion !== 1 && formatVersion !== 2)) fail("format","нужна копия расширенного испытания v1 или v2");
  if (sha256 !== await fileContentDigest({format,formatVersion,payload})) fail("sha256","контрольная сумма не совпадает");
  const trial = payload as ModeTrial;
  if (!trial || (formatVersion===2)!==Object.hasOwn(trial,"uncertainty")) fail("format","Бюджет не соответствует версии копии.");
  const result = await reviewAxis(trial);
  if (formatVersion===2) trial.uncertainty=await reviewU(trial.uncertainty,trial);
  return {trial,result};
}
