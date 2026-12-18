import { preservesU } from "./uncertainty";
import { projectionReady } from "../web/ux03gMeasurements/projection";
import { changesBinding, readingsChanged, recorded } from "./protocol";
import { supported } from "../web/ux03gData/schema";
import { canonicalSnapshot, digestCanonical } from "../core/snapshot";
import type { ReportSnapshot } from "../reporting/snapshot";
import { inputConflict } from "../web/ux03gData/bindings";
import { fields } from "../web/reportFields";
import { fieldValue } from "../web/reportRecord";
import { rememberPositionIds } from "./positionHistory";
import { validatePayload, type StoredPayload } from "./file";
import { freezeReport, type Issuance, type StoredReport } from "./reports";

export type SaveState = "disabled" | "dirty" | "saving" | "saved" | "conflict" | "error" | "unavailable";

export interface StorageKey {
  readonly trialId: string;
  /** Replaced on clear-all, including when the catalogue was empty. */
  readonly generation: string;
  readonly operationId: string;
}

export interface ReadVersion {
  readonly trialId: string;
  readonly storageVersion: string;
}

type NewRecord = { expectedStorageVersion: null; kind: "create" }
  | { expectedStorageVersion: null; kind: "copy"; source: ReadVersion };
type UpdateRecord = {
  expectedStorageVersion: string;
  kind: "save" | "append-run" | "fix-report" | "record-issuance" | "checkpoint";
};
type DeleteRecord = { expectedStorageVersion: string; kind: "delete" };

type WriteIntent = StorageKey & (
  | ((NewRecord | UpdateRecord) & { candidate: StoredPayload })
  | DeleteRecord
);

type PreparedIntent = Readonly<StorageKey & (NewRecord | UpdateRecord | DeleteRecord)>;

const prepared = Symbol("validated storage candidate");

export interface PreparedWrite {
  readonly [prepared]: true;
  readonly intent: PreparedIntent;
  /** Validated, detached wire data. A pending write cannot observe later UI edits. */
  readonly payloadJson: string | null;
  readonly fingerprint: string;
  /** Logical transitions of one atomic save of an existing trial, in acceptance order. */
  readonly transitions?: readonly PreparedWrite[];
}

/** Called before opening the IndexedDB transaction. */
export async function prepareWrite(op: WriteIntent): Promise<PreparedWrite> {
  if (!op.trialId.trim() || !op.operationId.trim() || !op.generation.trim() ||
      (op.expectedStorageVersion !== null && !op.expectedStorageVersion.trim()))
    throw new TypeError("Пустой ключ операции хранения.");
  const newRecord = op.kind === "create" || op.kind === "copy";
  if (newRecord !== (op.expectedStorageVersion === null) ||
      (op.kind === "copy" && (!op.source.trialId.trim() || !op.source.storageVersion.trim())))
    throw new TypeError("Неверный токен операции хранения.");
  const key = { trialId: op.trialId, operationId: op.operationId, generation: op.generation };
  const intent: PreparedIntent = op.kind === "copy"
    ? { ...key, kind: op.kind, expectedStorageVersion: null, source: Object.freeze({ ...op.source }) }
    : op.kind === "create" ? { ...key, kind: op.kind, expectedStorageVersion: null }
      : { ...key, kind: op.kind, expectedStorageVersion: op.expectedStorageVersion };
  let payloadJson: string | null = null;
  if (op.kind !== "delete") {
    // validatePayload captures a bounded detached tree synchronously, before Web Crypto.
    const payload = await validatePayload(op.candidate);
    payloadJson = canonicalSnapshot(payload);
    if (payload.trial.trialId !== key.trialId) throw new TypeError("Кандидат относится к другому испытанию.");
  }
  const payloadDigest = payloadJson === null ? null : await digestCanonical(payloadJson);
  const fingerprint = await digestCanonical(canonicalSnapshot({ intent, payloadDigest }));
  return Object.freeze({ [prepared]: true as const, intent: Object.freeze(intent), payloadJson, fingerprint });
}

// A completed local action can precede manual persistence by many edits. Only an
// in-memory receipt captured while the actual preview was live can archive that event.
const acceptedActions = new WeakSet<ReportActionReceipt>();
const archivalWrites = new WeakMap<PreparedWrite, ReportActionReceipt>();

export interface ReportActionReceipt {
  readonly snapshot: string;
  readonly event: string | null;
}

export function captureReportAction(preview: ReportSnapshot, current: ReadCurrentReport,
    event?: Issuance): ReportActionReceipt | null {
  if (current() !== preview || event && event.source !== "current") return null;
  const receipt = Object.freeze({
    snapshot: canonicalSnapshot(freezeReport(preview)),
    event: event ? canonicalSnapshot(event) : null,
  });
  acceptedActions.add(receipt);
  return receipt;
}

export async function prepareArchivedReportWrite(op: WriteIntent, evidence: ReportActionReceipt) {
  if (!acceptedActions.has(evidence) || op.kind !== (evidence.event === null ? "fix-report" : "record-issuance"))
    throw new TypeError("Отсутствует подтверждение действия с отчётом в этой сессии.");
  const prepared = await prepareWrite(op);
  archivalWrites.set(prepared, evidence);
  return prepared;
}

/** Only the final aggregate is persisted. Keep intermediate transitions to check the same
 * measurement and history rules against the version actually held by the write transaction. */
export async function groupUpdates(updates: readonly PreparedWrite[]): Promise<PreparedWrite> {
  const last = updates.at(-1);
  if (!last) throw new TypeError("Пустая очередь записи.");
  if (updates.length === 1) return last;
  const { trialId, operationId, generation, expectedStorageVersion } = last.intent;
  if (!expectedStorageVersion || updates.some(step => !step[prepared] || step.transitions ||
      !["save", "append-run", "fix-report", "record-issuance"].includes(step.intent.kind) ||
      step.intent.trialId !== trialId || step.intent.operationId !== operationId ||
      step.intent.generation !== generation || step.intent.expectedStorageVersion !== expectedStorageVersion))
    throw new TypeError("Шаги записи относятся к разным операциям или редакциям.");
  const transitions = Object.freeze([...updates]);
  const fingerprint = await digestCanonical(canonicalSnapshot(transitions.map(step => step.fingerprint)));
  return Object.freeze({ ...last, transitions, fingerprint });
}

function archivedActionMatches(op: PreparedWrite, report: StoredReport, payload: StoredPayload) {
  const proof = archivalWrites.get(op);
  const latest = payload.runs.at(-1);
  if (!proof || !latest || latest.state !== "research-computed" || latest.runId !== report.runId ||
      latest.inputRevision !== payload.trial.inputRevision || report.recordRevision !== payload.trial.recordRevision)
    return false;
  return proof.snapshot === canonicalSnapshot({ ...report, issuances: [] }) &&
    proof.event === (op.intent.kind === "record-issuance" ? canonicalSnapshot(report.issuances.at(-1)) : null);
}

/** Distinct identity, same physical objects. Proofs bound to the parent and its history stay with it. */
export function separateCopy(source: StoredPayload, id: {
  trialId: string; recordRevision: string; createdAt: string;
}, name?: { title: string; notes: string }): StoredPayload {
  if (source.trial.trialId === id.trialId || source.trial.recordRevision === id.recordRevision ||
      source.trial.basisRevision === id.recordRevision)
    throw new TypeError("Для копии требуются новые trialId и recordRevision.");
  const trial = structuredClone(source.trial);
  if (name) {
    if (trial.reportMeta.title?.trim() || !name.title.trim())
      throw new TypeError("Название можно задать при создании копии безымянного испытания.");
    trial.reportMeta = { ...trial.reportMeta, title: name.title, notes: name.notes };
  }
  const { accepted, receipt, ...planning } = trial.planning;
  return {
    trial: { ...trial, trialId: id.trialId, recordRevision: id.recordRevision, createdAt: id.createdAt, updatedAt: id.createdAt, inputRevision: 1, basisRevision: id.recordRevision,
      entryStatus: "draft", planBasisRevision: null, planning: { ...planning, serial: 1 } },
    runs: [], reports: [],
  };
}

export interface StoredHead extends ReadVersion {
  readonly deleted: boolean;
}

export interface CommitReceipt extends ReadVersion {
  readonly generation: string;
  readonly operationId: string;
  readonly fingerprint: string;
}

export type WriteDecision =
  | { state: "apply" }
  | { state: "replayed"; receipt: CommitReceipt }
  | { state: "refused"; code: "SAVE_CONFLICT" | "INVALID_TRANSITION" };

const conflict = { state: "refused", code: "SAVE_CONFLICT" } as const;
const invalid = { state: "refused", code: "INVALID_TRANSITION" } as const;
const apply = { state: "apply" } as const;

interface CurrentEntry {
  head: StoredHead;
  /** Populated from this very storageVersion. Tombstones carry no trial data. */
  payload: StoredPayload | null;
}

/** Read the application’s active, locally calculated preview synchronously at the decision boundary.
 * After restore the coordinator supplies null until prepareReport succeeds for a new accepted run. */
export type ReadCurrentReport = () => ReportSnapshot | null;

export interface TransactionView {
  generation: string;
  target: CurrentEntry | null;
  priorReceipt: CommitReceipt | null;
  /** Trial-scoped bindings from verified checkpoints or earlier steps of this atomic write. */
  historicalPositionIds?: Iterable<string>;
  /** Required only to create a copy. Read inside the same transaction as its target. */
  source?: CurrentEntry | null;
  /** Volatile session evidence, supplied independently of the stored or importable bytes. */
  readCurrentReport?: ReadCurrentReport;
}

function equalWire(a: unknown, b: unknown) {
  return canonicalSnapshot(a) === canonicalSnapshot(b);
}

function currentReportMatches(report: StoredPayload["reports"][number], payload: StoredPayload, view: TransactionView) {
  const latest = payload.runs.at(-1);
  const live = view.readCurrentReport?.();
  if (!live || !latest || latest.state !== "research-computed") return false;
  return latest.runId === report.runId && latest.inputRevision === payload.trial.inputRevision &&
    report.recordRevision === payload.trial.recordRevision && live.reportId === report.reportId &&
    live.record.recordRevision === report.recordRevision && live.generatedAt === report.generatedAt &&
    equalWire(live.runKey, report.reportSnapshot.runKey);
}

/** Pure gate over a coherent transaction view. Only an IDB transaction's complete event acknowledges an apply. */
export function decideWrite(op: PreparedWrite, view: TransactionView): WriteDecision {
  if (op[prepared] !== true) return invalid;
  const { intent } = op;
  const { target, priorReceipt } = view;
  if (intent.generation !== view.generation || (target && target.head.trialId !== intent.trialId)) return conflict;
  if (priorReceipt) {
    if (priorReceipt.operationId !== intent.operationId || priorReceipt.trialId !== intent.trialId ||
        priorReceipt.generation !== intent.generation || priorReceipt.fingerprint !== op.fingerprint ||
        !target || (target.head.deleted && intent.kind !== "delete")) return conflict;
    return { state: "replayed", receipt: priorReceipt };
  }
  if (target?.head.deleted || (target?.head.storageVersion ?? null) !== intent.expectedStorageVersion) return conflict;
  if (intent.kind === "delete") return target ? apply : conflict;
  if (op.payloadJson === null) return invalid;
  if (op.transitions) {
    if (!target?.payload) return conflict;
    let current = target;
    const historicalIds = new Set(view.historicalPositionIds);
    for (const step of op.transitions) {
      rememberPositionIds(historicalIds, current.payload!, "history");
      const decision = decideWrite(step, { ...view, target: current, priorReceipt: null, historicalPositionIds: historicalIds });
      if (decision.state !== "apply") return decision;
      current = { head: target.head, payload: JSON.parse(step.payloadJson!) };
    }
    return apply;
  }
  const next: StoredPayload = JSON.parse(op.payloadJson);
  if (intent.kind === "create") return target === null ? apply : conflict;
  if (intent.kind === "copy") {
    const source = view.source;
    if (!source?.payload || source.head.deleted || source.head.trialId !== intent.source.trialId ||
        source.head.trialId === intent.trialId || source.head.storageVersion !== intent.source.storageVersion) return conflict;
    if (next.trial.recordRevision === source.payload.trial.recordRevision ||
        next.trial.recordRevision === source.payload.trial.basisRevision) return invalid;
    const meta = next.trial.reportMeta;
    const name = !source.payload.trial.reportMeta.title?.trim() && meta.title?.trim()
      ? { title: meta.title, notes: meta.notes ?? "" } : undefined;
    return equalWire(next, separateCopy(source.payload, next.trial, name)) ? apply : invalid;
  }
  const previous = target?.payload;
  if (!previous) return conflict;
  if (!preservesU(previous.uncertainty,next.uncertainty)) return invalid;
  if (intent.kind!=="save" && intent.kind!=="append-run" &&
      !equalWire(previous.uncertainty ?? null,next.uncertainty ?? null)) return invalid;
  const sameRuns = equalWire(previous.runs, next.runs);
  const sameReports = equalWire(previous.reports, next.reports);
  // A save can include many local edits since the previous confirmed version.
  if (intent.kind === "save") {
    const before = previous.trial, after = next.trial;
    if (after.createdAt !== before.createdAt || !equalWire(before.origin, after.origin) ||
        after.inputRevision < before.inputRevision ||
        (after.inputRevision === before.inputRevision && !equalWire(after.inputs, before.inputs))) return invalid;
    const oldPlan = before.planning, newPlan = after.planning;
    if (newPlan.serial < oldPlan.serial || (newPlan.serial === oldPlan.serial &&
        (!equalWire(oldPlan.form, newPlan.form) || !equalWire(oldPlan.manualForm ?? null, newPlan.manualForm ?? null))))
      return invalid;
    const historicalIds = new Set(view.historicalPositionIds);
    rememberPositionIds(historicalIds, previous, "history");
    if (inputConflict(before, before.inputs, oldPlan.frame, after.inputs, newPlan.frame, historicalIds)) return invalid;
    const sources = before.protocol?.imports ?? [];
    if (sources.length && !equalWire(sources, after.protocol?.imports?.slice(0,sources.length) ?? [])) return invalid;
    if (before.protocol && !after.protocol && (Object.keys(before.protocol.fields).length ||
        Object.keys(before.protocol.rows).length || before.protocol.coordinates.length)) return invalid;
    if (after.inputRevision === before.inputRevision && readingsChanged(before,after)) return invalid;
    if (recorded(before,before.inputs)) {
      if (changesBinding(before,after)) return invalid;
      for (const f of fields) {
        if (!f.identity) continue;
        const old = fieldValue(before, f);
        if (old.trim() && old !== fieldValue(after, f)) return invalid;
      }
    }
    if (after.recordRevision === before.recordRevision) {
      // The form has a separate conditions serial and can change on its own.
      const { planning: priorPlan, ...priorRecord } = before;
      const { planning: nextPlan, ...nextRecord } = after;
      if (!equalWire(priorRecord, nextRecord) || !equalWire(priorPlan.accepted ?? null, nextPlan.accepted ?? null) ||
          !equalWire(priorPlan.receipt ?? null, nextPlan.receipt ?? null) ||
          !equalWire(priorPlan.frame, nextPlan.frame)) return invalid;
    }
    return sameRuns && sameReports ? apply : invalid;
  }
  if (!equalWire(previous.trial, next.trial)) return invalid;
  if (intent.kind === "checkpoint") return sameRuns && sameReports ? apply : invalid;
  if (intent.kind === "append-run") {
    return supported(next.trial) && projectionReady(next.trial,next.trial.inputs,next.trial.planning) && sameReports && next.runs.length === previous.runs.length + 1 &&
      next.runs[next.runs.length - 1].inputRevision === next.trial.inputRevision &&
      equalWire(previous.runs, next.runs.slice(0, -1)) ? apply : invalid;
  }
  if (intent.kind === "record-issuance") {
    if (!sameRuns || previous.reports.length !== next.reports.length) return invalid;
    let issued = 0;
    for (const [i, old] of previous.reports.entries()) {
      const report = next.reports[i];
      if (equalWire(old, report)) continue;
      if (report.issuances.length !== old.issuances.length + 1 ||
          !equalWire(old, { ...report, issuances: report.issuances.slice(0, -1) })) return invalid;
      if (report.issuances.at(-1)!.source === "current" && !currentReportMatches(report, next, view) && !archivedActionMatches(op, report, next)) return invalid;
      issued++;
    }
    return issued === 1 ? apply : invalid;
  }
  if (!sameRuns || next.reports.length !== previous.reports.length + 1 ||
      !equalWire(previous.reports, next.reports.slice(0, -1))) return invalid;
  const report = next.reports[next.reports.length - 1];
  return report.issuances.length === 0 && (currentReportMatches(report, next, view) || archivedActionMatches(op, report, next)) ? apply : invalid;
}

export interface CatalogueStamp {
  generation: string;
  /** A fresh token on every committed mutation in this generation. */
  catalogueVersion: string;
}
export interface ClearRequest {
  operationId: string;
  expected: CatalogueStamp;
}
export interface ClearReceipt extends ClearRequest {
  committed: CatalogueStamp;
}

export function decideClear(request: ClearRequest, live: CatalogueStamp, previous: ClearReceipt | null): WriteDecision["state"] {
  if (!request.operationId.trim() || !request.expected.generation.trim() || !request.expected.catalogueVersion.trim())
    return "refused";
  if (previous?.operationId === request.operationId)
    return equalWire(request.expected, previous.expected) && previous.committed.generation === live.generation
      ? "replayed" : "refused";
  return equalWire(request.expected, live) ? "apply" : "refused";
}

export type StorageFailure = { ok: false; code: "SAVE_CONFLICT" | "INVALID_TRANSITION" | "SAVE_FAILED" | "STORAGE_UNAVAILABLE" };
export type StorageReply<T> = { ok: true; value: T } | StorageFailure;

/** An acknowledgement for an older candidate may advance the known token, never mark newer work saved. */
export function stateAfterWrite(
  pending: PreparedWrite, activeOperationId: string, liveMatchesCandidate: boolean,
  reply: StorageReply<CommitReceipt>, latest: StoredHead | null,
): SaveState | null {
  if (activeOperationId !== pending.intent.operationId) return null;
  if (!reply.ok) {
    if (reply.code === "SAVE_CONFLICT") return "conflict";
    return reply.code === "STORAGE_UNAVAILABLE" ? "unavailable" : "error";
  }
  const receipt = reply.value;
  if (receipt.operationId !== activeOperationId || receipt.trialId !== pending.intent.trialId ||
      receipt.generation !== pending.intent.generation || receipt.fingerprint !== pending.fingerprint)
    return "error";
  if (!latest || latest.trialId !== receipt.trialId || latest.storageVersion !== receipt.storageVersion ||
      latest.deleted !== (pending.intent.kind === "delete")) return "conflict";
  return liveMatchesCandidate ? "saved" : "dirty";
}

export interface TrialHistory {
  uncertainty?: StoredPayload["uncertainty"];
  runs: StoredPayload["runs"];
  reports: StoredPayload["reports"];
}
export interface ConfirmedTrial extends ReadVersion {
  payload: StoredPayload;
}
export interface TrialRepository {
  list(): Promise<StorageReply<{ stamp: CatalogueStamp; entries: ReadVersion[] }>>;
  read(trialId: string): Promise<StorageReply<ConfirmedTrial | null>>;
  readHistory(trialId: string): Promise<StorageReply<TrialHistory | null>>;
  /** create / copy / save / append-run / fix-report / record-issuance / checkpoint / delete */
  commit(op: PreparedWrite, readCurrentReport?: ReadCurrentReport): Promise<StorageReply<CommitReceipt>>;
  readCheckpoint(trialId: string, operationId: string): Promise<StorageReply<ConfirmedTrial | null>>;
  lookupReceipt(key: StorageKey): Promise<StorageReply<CommitReceipt | null>>;
  clearAll(op: ClearRequest): Promise<StorageReply<ClearReceipt>>;
}
