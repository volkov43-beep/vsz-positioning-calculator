import { wireU, reviewU, type ULedger } from "./uncertainty";
import { supported } from "../web/ux03gData/schema";
import type { AxisResult } from "../core/axis";
import { canonicalSnapshot, snapshotDigest } from "../core/snapshot";
import { canonicalFileJson, encodeJsonBytes, fileContentDigest, parseJsonBytes } from "./json";
import { readReport, type StoredReport } from "./reports";
import { readRun, restoreRunResult, type StoredRun } from "./runs";
import { readTrial, restoreTrial, type StoredTrial } from "./trial";
import { fail, id, list, object } from "./validation";

export interface StoredPayload {
  uncertainty?: ULedger;
  trial: StoredTrial;
  runs: StoredRun[];
  reports: StoredReport[];
}

const format = "vsz-trial", formatVersion = "1.0";

function linkInputs(digests: Map<number, string>, ref: { inputRevision: number; inputDigest: string }, path: string) {
  const other = digests.get(ref.inputRevision);
  if (other !== undefined && other !== ref.inputDigest)
    fail(path, "Одна редакция содержит разные арифметические входы.");
  digests.set(ref.inputRevision, ref.inputDigest);
}

/** The caller owns this tree exclusively during validation, including across async digests. */
async function readPayload(value: unknown): Promise<StoredPayload> {
  const p = object(value, "payload", ["trial", "runs", "reports"], ["uncertainty"]);
  const trial = await readTrial(p.trial);
  const runs: StoredRun[] = [];
  const reports: StoredReport[] = [];
  const byRun = new Map<string, StoredRun>();
  const digests = new Map([[trial.inputRevision, await snapshotDigest(trial.inputs)]]);
  const origin = canonicalSnapshot(trial.origin);

  if (trial.planning.accepted) linkInputs(digests, trial.planning.accepted.request.base, "trial.planning.accepted");
  if (trial.planning.receipt) linkInputs(digests, trial.planning.receipt, "trial.planning.receipt");
  for (const entry of list(p.runs, "payload.runs")) {
    const run = await readRun(entry, trial.trialId);
    if (byRun.has(run.runId)) fail("runs[].runId", "Повторяется идентификатор попытки.");
    if (run.inputRevision > trial.inputRevision || canonicalSnapshot(run.origin) !== origin)
      fail("runs[]", "Попытка относится к другой линии испытания.");
    if (run.inputRevision === trial.inputRevision && !supported(trial))
      fail("runs[].inputRevision", "Нет действующего профиля отклонений для этой попытки.");
    linkInputs(digests, run, "runs[].inputDigest");
    runs.push(run);
    byRun.set(run.runId, run);
  }

  const reportIds = new Set<string>();
  const materialized = new Map<string, AxisResult>();
  const { record } = restoreTrial(trial);
  const recordVersions = new Map([[record.recordRevision, {
    inputRevision: trial.inputRevision, contents: canonicalSnapshot([record, trial.planning.accepted ?? null]),
  }]]);
  for (const entry of list(p.reports, "payload.reports")) {
    if (!entry || typeof entry !== "object" || !("runId" in entry)) fail("reports[].runId", "Нет ссылки на попытку.");
    const runId = id(entry.runId, "reports[].runId");
    const stored = byRun.get(runId);
    if (!stored || stored.state !== "research-computed")
      fail("reports[].runId", "Нет успешной попытки с указанным ID.");
    let result = materialized.get(runId);
    if (!result) {
      result = restoreRunResult(stored);
      materialized.set(runId, result);
    }
    const report = await readReport(entry, result);
    if (reportIds.has(report.reportId)) fail("reports[].reportId", "Повторяется идентификатор отчёта.");
    const snapshot = report.reportSnapshot;
    if (snapshot.record.createdAt !== trial.createdAt)
      fail("reports[].reportSnapshot.record.createdAt", "Разное время создания одного испытания.");
    if (snapshot.acceptedPlan) linkInputs(digests, snapshot.acceptedPlan.request.base, "reports[].reportSnapshot.acceptedPlan");
    const contents = canonicalSnapshot([snapshot.record, snapshot.acceptedPlan]);
    const previous = recordVersions.get(report.recordRevision);
    if (previous && (previous.contents !== contents || previous.inputRevision !== stored.inputRevision))
      fail("reports[].recordRevision", "Одна редакция записи ссылается на разные реквизиты или входы.");
    recordVersions.set(report.recordRevision, { inputRevision: stored.inputRevision, contents });
    reportIds.add(report.reportId);
    reports.push(report);
  }
  if (Object.hasOwn(p,"uncertainty")) return {trial,runs,reports,uncertainty:await reviewU(p.uncertainty,{trial,runs})};
  return { trial, runs, reports };
}

/** Capture a plain, bounded wire candidate synchronously before the first await. */
export function validatePayload(value: unknown): Promise<StoredPayload> {
  return readPayload(JSON.parse(canonicalFileJson(wireU(value))));
}

/** Local extensions are never silently dropped or smuggled into a public v1 archive. */
export function v1Limitations(payload: StoredPayload): string[] {
  const p = payload.trial.protocol;
  const reasons: string[] = [];
  if (payload.uncertainty) reasons.push("бюджет U, его основания и история");
  if (p) {
    reasons.push("выбор редакции и вида ввода");
    if (p.imports) reasons.push("первичные книги и история импорта");
    if (p.coordinates.length) reasons.push("достигнутые координаты");
    reasons.push(...Object.keys(p.fields), ...Object.keys(p.rows));
  }
  if (payload.reports.some(r => r.reportSnapshot.record.protocol)) reasons.push("дополнения в снимках истории");
  return reasons;
}

function requireV1(payload: StoredPayload) {
  const reasons = v1Limitations(payload);
  if (reasons.length) fail("payload", "JSON и Excel v1 не передают следующие данные — " + reasons.join(", ") +
    ". Сохраните полную запись локально.", "FILE_VERSION");
}

/** Produce bytes only. File picking, disk writes and delivery belong to the presentation layer. */
export async function serializeTrialFile(value: StoredPayload): Promise<Uint8Array> {
  const payload = await validatePayload(value);
  requireV1(payload);
  const content = { format, formatVersion, payload };
  const digest = await fileContentDigest(content);
  return encodeJsonBytes({ ...content, integrity: { algorithm: "SHA-256", digest } });
}

/** Parse in isolation. No active trial is supplied or mutated. */
export async function deserializeTrialFile(bytes: Uint8Array): Promise<StoredPayload> {
  const root = object(parseJsonBytes(bytes), "$", ["format", "formatVersion", "payload", "integrity"]);
  if (root.format !== format || root.formatVersion !== formatVersion)
    fail("$.formatVersion", "Для чтения нужен поддерживаемый формат и версия испытания.", "FILE_VERSION");
  const check = object(root.integrity, "$.integrity", ["algorithm", "digest"]);
  if (check.algorithm !== "SHA-256" || typeof check.digest !== "string" || !/^[a-f0-9]{64}$/.test(check.digest))
    fail("$.integrity", "Ожидается SHA-256 в виде 64 строчных шестнадцатеричных цифр.");
  if (await fileContentDigest({ format, formatVersion, payload: root.payload }) !== check.digest)
    fail("$.integrity.digest", "Контрольная сумма файла расходится с содержимым.", "FILE_INTEGRITY");
  const payload = await readPayload(root.payload);
  requireV1(payload);
  return payload;
}

/** Restore an editable draft. Even an internally consistent historical result requires a fresh calculation. */
export async function openTrialFile(bytes: Uint8Array) {
  const { trial, runs, reports } = await deserializeTrialFile(bytes);
  return {
    ...restoreTrial(trial),
    history: { runs, reports }, currentResult: null, currentReport: null,
  };
}
