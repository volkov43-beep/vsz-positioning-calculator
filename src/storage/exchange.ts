import { wireU } from "./uncertainty";
import { calculateAxis, type AxisInputs } from "../core/axis";
import { canonicalSnapshot, snapshotDigest } from "../core/snapshot";
import { maxPositions } from "../planning/types";
import { inspectInputs } from "../web/inputValidation";
import type { LocalSources } from "../web/localSession";
import { assessRecord } from "../web/reportRecord";
import { deserializeTrialFile, serializeTrialFile, validatePayload, type StoredPayload } from "./file";
import { captureRun } from "./runs";
import { captureTrial, countEntered, restoreTrial } from "./trial";
import { fail, object } from "./validation";
import { encodeJsonBytes, fileContentDigest, parseJsonBytes } from "./json";

export type ExportScope = "sources" | "history";
export type FileSources = Pick<StoredPayload, "runs" | "reports" | "uncertainty"> & { sources: LocalSources };

function checkMatrixSize(inputs: AxisInputs, path: string) {
  if (inputs.positions.length > maxPositions)
    fail(path, "Для открытия в редакторе поддерживается до " + maxPositions + " позиций в одной матрице.", "FILE_RESOURCE_LIMIT");
}

function checkMatrices(payload: StoredPayload) {
  checkMatrixSize(payload.trial.inputs, "trial.inputs.positions");
  for (const [i, run] of payload.runs.entries()) checkMatrixSize(run.inputSnapshot, "runs[" + i + "].inputSnapshot.positions");
}

/** Replay does not append an attempt. It compares the entire supported wire result, including diagnostics and ties. */
async function verifyHistory(payload: StoredPayload) {
  for (const [i, stored] of payload.runs.entries()) {
    const { trialId, runId, inputRevision, inputSnapshot: inputs, origin, report } = stored;
    const replay = await calculateAxis({ trialId, runId, inputRevision, inputs, origin, missingReportFields: report.missingFields });
    const verified = await captureRun(replay);
    if (canonicalSnapshot(verified) !== canonicalSnapshot(stored))
      fail("payload.runs[" + i + "]", "Историческая попытка расходится с расчётом ядра по её собственному входному снимку.");
  }
}

// Isolated local recovery only. This envelope never enters the public JSON or Excel v1 readers.
const backup = { format: "vsz-local-recovery", formatVersion: "1.0" } as const;
async function verifiedCopy(value: unknown) {
  const payload = await validatePayload(value);
  checkMatrices(payload);
  await verifyHistory(payload);
  return payload;
}

export async function writeRecovery(value: StoredPayload) {
  const payload=await verifiedCopy(value);
  const content = { ...backup, formatVersion:payload.uncertainty?"2.0":"1.0", payload:wireU(payload) };
  return encodeJsonBytes({ ...content, integrity: { algorithm: "SHA-256", digest: await fileContentDigest(content) } });
}

export async function readRecovery(bytes: Uint8Array) {
  const r = object(parseJsonBytes(bytes), "$", ["format","formatVersion","payload","integrity"]);
  if (r.format !== backup.format || (r.formatVersion !== backup.formatVersion && r.formatVersion !== "2.0"))
    fail("$.formatVersion","Неизвестная версия локальной резервной копии.","FILE_VERSION");
  const check = object(r.integrity, "$.integrity", ["algorithm","digest"]);
  if (check.algorithm !== "SHA-256" || check.digest !== await fileContentDigest({ ...backup, formatVersion:r.formatVersion, payload: r.payload }))
    fail("$.integrity","Не совпадает контрольная сумма резервной копии.","FILE_INTEGRITY");
  const payload=await verifiedCopy(r.payload);
  if ((r.formatVersion==="2.0")!==!!payload.uncertainty) fail("formatVersion","Состав бюджета не соответствует версии копии.");
  return payload;
}

export async function writeExchangeFile({ sources, runs, reports, uncertainty }: FileSources) {
  if (uncertainty) fail("U","Используйте полную резервную копию с историей U.","FILE_VERSION");
  const { request, record, planning, entryStatus } = sources;
  checkMatrixSize(request.inputs, "trial.inputs.positions");
  const payload = { trial: await captureTrial(request, record, planning, entryStatus), runs, reports };
  checkMatrices(payload);
  await verifyHistory(payload);
  return serializeTrialFile(payload);
}

export async function readExchangeFile(bytes: Uint8Array) {
  const payload = await deserializeTrialFile(bytes);
  checkMatrices(payload);
  await verifyHistory(payload);
  return describeFile(payload);
}

export async function describeFile(payload: StoredPayload) {
  const { trial } = payload;
  const form = inspectInputs(trial.inputs);
  const { record } = restoreTrial(trial);
  const assessment = assessRecord(record, trial.inputs, trial.planning);
  return { payload, digest: await snapshotDigest(wireU(payload)),
    counts: { entered: countEntered(trial.inputs), valid: form.counts.valid, coordinates: form.coordinates },
    applicability: assessment.applicability, reasons: assessment.reasons };
}

export type VerifiedFile = Awaited<ReturnType<typeof readExchangeFile>>;

export function trialFilename(axis: string, revision: number, now = new Date()) {
  const clean = axis.trim().normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "");
  const part = Array.from(clean).slice(0, 24).join("") || "axis";
  const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  return "VSZ_Trial_" + part + "_" + date + "_rev-" + revision + ".vsz-trial.json";
}
