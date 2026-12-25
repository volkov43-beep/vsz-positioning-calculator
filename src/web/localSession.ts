import { archiveU, withU, type ULedger } from "../storage/uncertainty";
import { projectionReady } from "./ux03gMeasurements/projection";
import { hasInvalidLabels, supported } from "./ux03gData/schema";
import type { AxisRequest, AxisResult } from "../core/axis";
import { hasEnteredObservations } from "../planning/changes";
import type { ReportSnapshot } from "../reporting/snapshot";
import type { ExportScope, FileSources } from "../storage/exchange";
import type { StoredPayload } from "../storage/file";
import type { LocalConfirmedTrial, IndexedTrialRepository } from "../storage/indexedDb";
import { captureReportAction, groupUpdates, prepareArchivedReportWrite, prepareWrite, separateCopy, stateAfterWrite,
  type PreparedWrite, type ReadCurrentReport, type ReportActionReceipt, type SaveState, type TrialHistory } from "../storage/repository";
import { freezeReport, issueReport, type Issuance } from "../storage/reports";
import { captureRun, type StoredRun } from "../storage/runs";
import { captureTrial, restoreTrial, type StoredTrial } from "../storage/trial";
import type { TrialRecord } from "./reportRecord";
import type { PlanSession } from "./planModel";

type Database = Pick<IndexedTrialRepository, "commit" | "readHead" | "list">;
export interface LocalSources {
  request: AxisRequest;
  record: TrialRecord;
  planning: PlanSession;
  entryStatus?: StoredTrial["entryStatus"];
}
export interface HistoryCounts { runs: number; reports: number; issuances: number }
function historyCounts(runs: readonly unknown[], reports: StoredPayload["reports"]): HistoryCounts {
  return { runs: runs.length, reports: reports.length, issuances: reports.reduce((n, r) => n + r.issuances.length, 0) };
}
export interface LocalSaveView {
  state: SaveState;
  auto: boolean;
  dirty: boolean;
  savedAt: string | null;
  storageVersion: string | null;
  error: string;
  history: TrialHistory;
  runDates: Record<string,string>;
}
const blank = (): LocalSaveView => ({ state: "disabled", auto: false, dirty: false,
  savedAt: null, storageVersion: null, error: "", history: { runs: [], reports: [] }, runDates: {} });
type Kind = "save" | "append-run" | "fix-report" | "record-issuance";
interface RunEntry { id: string; ready: Promise<StoredRun>; value?: StoredRun }
interface Step {
  kind: Kind;
  uncertainty?: ULedger;
  sources: LocalSources;
  runs: RunEntry[];
  reports: StoredPayload["reports"];
  proof?: ReportActionReceipt;
  preserveSource?: boolean;
  operationId?: string;
  prepared?: PreparedWrite;
}
type Failure = { code: string; message?: string };
function failureText(f: Failure) {
  if (f.message) return f.message;
  switch (f.code) {
    case "SAVE_CONFLICT": return "В другой вкладке запись уже изменена или удалена. Ваши правки остались здесь.";
    case "STORAGE_UNAVAILABLE": return "Не удалось открыть локальное хранилище в этом браузере.";
    case "INVALID_TRANSITION": return "Не удалось подтвердить редакцию источников или связь с историей.";
    default: return "Браузер не подтвердил сохранение. Правки остались в открытой вкладке.";
  }
}

/** One editable document per session. UI source objects are immutable: editing a raw value replaces
 * the inputs. A keystroke only replaces references; capture/hash happens at a save boundary. */
export class LocalSession {
  guard?:{ allowed:()=>boolean; token:()=>string };
  recheck() { this.stopTimer(); if (this.steps.length) this.schedule(); }
  private view = blank();
  private contentVersion = 0;
  get storageGeneration() { return this.generation; }
  get fileVersion() { return this.contentVersion; }

  filePreview() {
    if (!this.sources) return null;
    return { ...this.sources, version: this.fileVersion, runCount: this.runs.length, reportCount: this.reports.length };
  }

  async fileSources(scope: ExportScope, version: number): Promise<FileSources> {
    const sources = this.sources;
    if (!sources || version !== this.fileVersion) throw new Error("Редакция изменилась. Обновите предпросмотр файла.");
    const reports = scope === "history" ? this.reports : [];
    const runs = scope === "history" ? await Promise.all(this.runs.map(r => r.ready)) : [];
    if (version !== this.fileVersion) throw new Error("Во время подготовки появились новые данные. Обновите предпросмотр файла.");
    return { sources, runs, reports, ...withU(this.ledger) };
  }

  private ledger?: ULedger;
  get uncertainty() { return this.ledger; }
  editU(expected:ULedger|undefined,next:ULedger) {
    if (!this.sources || this.ledger!==expected) return false;
    this.ledger=next;
    this.enqueue("save");
    return true;
  }

  private confirmedHistory = historyCounts([], []);

  pendingHistory(): HistoryCounts {
    const total = historyCounts(this.runs, this.reports);
    return { runs: total.runs - this.confirmedHistory.runs, reports: total.reports - this.confirmedHistory.reports,
      issuances: total.issuances - this.confirmedHistory.issuances };
  }

  private listeners = new Set<() => void>();
  private sources: LocalSources | null = null;
  private runs: RunEntry[] = [];
  private reports: StoredPayload["reports"] = [];
  private steps: Step[] = [];
  private locked: Step | null = null;
  private epoch = 0;
  private generation: string | null = null;
  private inFlight: Promise<boolean> | null = null;
  private manualDrain = false;
  private forkWork: { sources: LocalSources; last?: Step; payload: StoredPayload; op: PreparedWrite } | null = null;
  private forking: Promise<LocalConfirmedTrial | null> | null = null;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly db: Database, private readonly readCurrentReport: ReadCurrentReport,
      onChange?: () => void, private readonly delay = 600) {
    if (onChange) this.listeners.add(onChange);
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = () => this.view;
  private publish(patch: Partial<LocalSaveView>) {
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }
  private history() {
    return { runs: this.runs.flatMap(r => r.value ? [r.value] : []), reports: this.reports };
  }
  private stopTimer() { clearTimeout(this.timer); this.timer = undefined; }
  private schedule() {
    this.stopTimer();
    if (this.guard && !this.guard.allowed() || !this.view.auto || this.view.state === "conflict" || this.view.state === "error" ||
        this.view.state === "unavailable" || this.inFlight) return;
    const ticket=this.guard?.token();
    this.timer=setTimeout(()=>{
      if (this.view.auto && ticket===this.guard?.token()) void this.flush(false);
    },this.delay);
  }
  private reset() {
    this.contentVersion++;
    this.stopTimer();
    this.epoch++;
    this.confirmedHistory = historyCounts([], []);
    this.runs = [];
    this.reports = [];
    this.steps = [];
    this.sources = null;
    this.ledger = undefined;
    this.locked = null;
    this.generation = null;
    this.inFlight = null;
    this.manualDrain = false;
    this.forking = null;
    this.forkWork = null;
  }
  clear() { this.reset(); this.publish(blank()); }
  start(sources: LocalSources) {
    this.reset();
    this.sources = sources;
    this.steps.push({ kind: "save", sources, runs: this.runs, reports: this.reports });
    this.publish(blank());
  }
  open(confirmed: LocalConfirmedTrial) {
    this.reset();
    this.generation = confirmed.generation;
    this.ledger = confirmed.payload.uncertainty;
    this.sources = restoreTrial(confirmed.payload.trial);
    this.runs = confirmed.payload.runs.map(r => ({ id: r.runId, value: r, ready: Promise.resolve(r) }));
    this.reports = confirmed.payload.reports;
    this.confirmedHistory = historyCounts(this.runs, this.reports);
    this.publish({ ...blank(), storageVersion: confirmed.storageVersion, savedAt: confirmed.savedAt,
      state: "saved", history: this.history(), runDates: { ...confirmed.runDates } });
  }
  /** An explicitly opened file begins as an unsaved draft even if a local database is available. */
  openFile(sources: LocalSources, history: TrialHistory, generation: string | null) {
    this.reset();
    this.sources = sources;
    this.generation = generation;
    this.ledger = history.uncertainty;
    this.runs = history.runs.map(value => ({ id: value.runId, value, ready: Promise.resolve(value) }));
    this.reports = history.reports;
    this.steps.push({ kind: "save", uncertainty:this.ledger, sources, runs: this.runs, reports: this.reports });
    this.publish({ ...blank(), state: "dirty", dirty: true, history: this.history() });
  }

  private enqueue(kind: Kind, proof?: ReportActionReceipt, preserveSource = false) {
    if (!this.sources) return;
    this.contentVersion++;
    const step: Step = { kind, uncertainty:this.ledger, sources: this.sources, runs: this.runs, reports: this.reports, proof, preserveSource };
    const last = this.steps.at(-1);
    if (kind === "save" && last?.kind === "save" && !last.preserveSource && last !== this.locked) this.steps.pop();
    this.steps.push(step);
    const keep = ["conflict", "error", "unavailable", "saving"].includes(this.view.state);
    this.publish({ dirty: true, state: keep ? this.view.state : "dirty",
      ...(kind !== "save" && { history: this.history() }) });
    this.schedule();
  }
  changed(sources: LocalSources) {
    if (!this.sources || sources.request.trialId !== this.sources.request.trialId) return;
    // After the user explicitly clears a measured row, preserve that accepted empty source
    // before a subsequent removal/move. Coalescing across it would appear to rebind measurements.
    const before = this.sources.request.inputs.positions, after = sources.request.inputs.positions;
    const cleared = before !== after && after.some((p, i) => {
      const old = before[i];
      return old && old !== p && old.positionId === p.positionId &&
        hasEnteredObservations(old) && !hasEnteredObservations(p);
    });
    const inputsChanged = sources.request.inputRevision !== this.sources.request.inputRevision;
    this.ledger=archiveU(this.ledger);
    this.sources = { ...sources, entryStatus: inputsChanged ? "draft" : sources.entryStatus ?? this.sources.entryStatus };
    if (this.view.auto && !sources.record.reportMeta.title?.trim()) this.setAuto(false);
    this.enqueue("save", undefined, cleared);
  }
  completed(result: AxisResult) {
    const request = this.sources?.request;
    if (!request || !this.sources || !supported(this.sources.record) ||
        !projectionReady(this.sources.record,request.inputs,this.sources.planning) || hasInvalidLabels(this.sources.record) ||
        result.key.trialId !== request.trialId || result.key.inputRevision !== request.inputRevision ||
        !result.key.inputDigest || this.runs.some(r => r.id === result.key.runId)) return false;
    const epoch = this.epoch;
    const entry: RunEntry = { id: result.key.runId, ready: captureRun(result) };
    this.ledger=archiveU(this.ledger);
    this.runs = [...this.runs, entry];
    this.view = { ...this.view, runDates: { ...this.view.runDates, [entry.id]: new Date().toISOString() } };
    entry.ready.then(value => {
      entry.value = value;
      if (epoch === this.epoch) this.publish({ history: this.history() });
    }, () => { /* The pending save surfaces the capture failure. */ });
    this.enqueue("append-run");
    return true;
  }
  fix(preview: ReportSnapshot) {
    if (!this.sources || hasInvalidLabels(this.sources.record) || this.sources.record.recordRevision !== preview.record.recordRevision ||
        this.runs.at(-1)?.id !== preview.runKey.runId || this.readCurrentReport() !== preview) return false;
    if (this.reports.some(r => r.reportId === preview.reportId)) return true;
    const proof = captureReportAction(preview, this.readCurrentReport);
    if (!proof) return false;
    this.reports = [...this.reports, freezeReport(preview)];
    this.enqueue("fix-report", proof);
    return true;
  }
  issued(preview: ReportSnapshot, action: Issuance["action"]) {
    if (!this.fix(preview)) return false;
    const e: Issuance = { eventId: crypto.randomUUID(), action, at: new Date().toISOString(), source: "current" };
    const proof = captureReportAction(preview, this.readCurrentReport, e);
    if (!proof) return false;
    this.reports = this.reports.map(r => r.reportId === preview.reportId ? issueReport(r, e) : r);
    this.enqueue("record-issuance", proof);
    return true;
  }
  setAuto(value: boolean) {
    if (value && (!this.view.storageVersion || !this.sources?.record.reportMeta.title?.trim())) return;
    this.stopTimer();
    this.publish({ auto: value });
    if (value && this.steps.length) this.schedule();
  }

  private async candidate(step: Step): Promise<StoredPayload> {
    const { request, record, planning, entryStatus } = step.sources;
    const [trial, runs] = await Promise.all([captureTrial(request, record, planning, entryStatus),
      Promise.all(step.runs.map(r => r.ready))]);
    return { trial, runs, reports: step.reports, ...withU(step.uncertainty) };
  }

  private failed(f: Failure) {
    const state = f.code === "SAVE_CONFLICT" ? "conflict" : f.code === "STORAGE_UNAVAILABLE" ? "unavailable" : "error";
    this.publish({ state, error: failureText(f) });
    return false;
  }

  save() { return this.flush(true); }
  private flush(manual: boolean): Promise<boolean> {
    this.stopTimer();
    if (this.forking || this.guard && !this.guard.allowed()) return Promise.resolve(false);
    if (this.inFlight) this.manualDrain ||= manual;
    if (this.inFlight) return this.inFlight;
    if (!this.sources) return Promise.resolve(false);
    if (!this.steps.length) return Promise.resolve(true);
    const epoch = this.epoch;
    this.manualDrain = manual;
    // Assign before any subscriber can re-enter save. A double click joins the same write.
    this.inFlight = Promise.resolve().then(() => this.drain(epoch)).finally(() => {
      if (this.epoch === epoch) { this.inFlight = null; this.manualDrain = false; }
    });
    this.publish({ state: "saving", error: "" });
    return this.inFlight;
  }
  private async drain(epoch: number) {
    try {
      while (this.steps.length && epoch === this.epoch) {
        const ticket=this.guard?.token();
        const valid=()=>epoch===this.epoch && (!this.guard || (this.guard.allowed() && this.guard.token()===ticket && (this.manualDrain || this.view.auto)));
        if (!valid()) {this.publish({state:"dirty",dirty:true}); return false;}
        const create = this.view.storageVersion === null;
        // Capture the queue boundary before awaiting. Changes arriving later form the next save.
        const step = this.locked ?? this.steps.at(-1)!;
        // Check every pending boundary, including edits made during an earlier write.
        // An unfinished label must remain replaceable by the next keystroke.
        if (hasInvalidLabels(step.sources.record))
          return this.failed({ code: "SAVE_FAILED", message: "Укажите собственное название дополнительного поля." });
        this.locked = step;
        if (!this.generation) {
          const list = await this.db.list();
          if (epoch !== this.epoch) return false;
          if (!list.ok) return this.failed(list);
          this.generation = list.value.stamp.generation;
        }
        if (!step.prepared) {
          step.operationId ??= crypto.randomUUID();
          const boundary = create ? [step] : this.steps.slice(0, this.steps.indexOf(step) + 1);
          const updates: PreparedWrite[] = [];
          for (const accepted of boundary) {
            const candidate = await this.candidate(accepted);
            if (epoch !== this.epoch) return false;
            const base = { trialId: candidate.trial.trialId, generation: this.generation,
              operationId: step.operationId, candidate };
            const op = create ? { ...base, kind: "create" as const, expectedStorageVersion: null } :
              { ...base, kind: accepted.kind, expectedStorageVersion: this.view.storageVersion! };
            updates.push(accepted.proof && !create
              ? await prepareArchivedReportWrite(op, accepted.proof) : await prepareWrite(op));
          }
          step.prepared = await groupUpdates(updates);
        }
        if (epoch !== this.epoch) return false;
        const op = step.prepared;
        if (!valid()) {this.locked=null;this.publish({state:"dirty",dirty:true});return false;}
        const reply = await this.db.commit(op, this.readCurrentReport, this.view.runDates,valid);
        if (epoch !== this.epoch) return false;
        if (!reply.ok) {
          if (this.guard && reply.code!=="SAVE_CONFLICT") this.locked=null;
          if (!valid()) { this.publish({state:"dirty",dirty:true}); return false; }
          if (reply.code === "SAVE_CONFLICT") {
            const head = await this.db.readHead(op.intent.trialId);
            if (epoch !== this.epoch) return false;
            if (!head.ok || !head.value || head.value.deleted) this.confirmedHistory = historyCounts([], []);
          }
          return this.failed(reply);
        }
        const head = await this.db.readHead(op.intent.trialId);
        if (epoch !== this.epoch) return false;
        if (!head.ok) return this.failed(head);
        const state = stateAfterWrite(op, op.intent.operationId, true, reply, head.value);
        if (state !== "saved") {
          if (state === "conflict") this.confirmedHistory = head.value && !head.value.deleted ?
            historyCounts(step.runs, step.reports) : historyCounts([], []);
          return this.failed({ code: state === "conflict" ? "SAVE_CONFLICT" : "SAVE_FAILED" });
        }
        this.steps.splice(0, this.steps.indexOf(step) + 1);
        this.locked = null;
        this.confirmedHistory = historyCounts(step.runs, step.reports);
        const dirty = this.steps.length > 0;
        // A title cleared during an acknowledged write needs a fresh naming decision.
        const nameCleared = step.sources.record.reportMeta.title?.trim() && !this.sources?.record.reportMeta.title?.trim();
        const keepSaving = valid() && !nameCleared && (this.view.auto || this.manualDrain);
        this.publish({ state: dirty ? (keepSaving ? "saving" : "dirty") : "saved", dirty, savedAt: reply.value.savedAt,
          storageVersion: reply.value.storageVersion, error: "" });
        if (dirty && !keepSaving) return false;
      }
      return epoch === this.epoch && !this.steps.length && (!this.guard || this.guard.allowed());
    } catch (e) {
      if (epoch !== this.epoch) return false;
      return this.failed({ code: "SAVE_FAILED", message: e instanceof Error ? e.message : undefined });
    }
  }
  /** A conflict copy starts from this tab's raw sources, never from the concurrent winning version. */
  fork(name?: { title: string; notes: string }): Promise<LocalConfirmedTrial | null> {
    if (this.forking) return this.forking;
    const sources = this.sources, epoch = this.epoch;
    if (!sources || this.inFlight) return Promise.resolve(null);
    this.stopTimer();
    const stamp=this.guard?.token();
    const last = this.steps.at(-1), priorState = this.view.state;
    this.forking = Promise.resolve().then(async () => {
      try {
        if (!this.forkWork) {
          const trial = await captureTrial(sources.request, sources.record, sources.planning, sources.entryStatus);
          const payload = separateCopy({ trial, runs: [], reports: [] }, { trialId: crypto.randomUUID(),
            recordRevision: crypto.randomUUID(), createdAt: new Date().toISOString() }, name);
          const db = await this.db.list();
          if (epoch !== this.epoch) return null;
          if (!db.ok) { this.failed(db); return null; }
          const op = await prepareWrite({ kind: "create", trialId: payload.trial.trialId, candidate: payload,
            expectedStorageVersion: null, operationId: crypto.randomUUID(), generation: db.value.stamp.generation });
          if (epoch !== this.epoch) return null;
          this.forkWork = { sources, last, payload, op };
        }
        const work = this.forkWork;
        const saved = await this.db.commit(work.op,undefined,undefined,()=>epoch===this.epoch &&
          (!this.guard || this.guard.allowed() && stamp===this.guard.token() && work.sources===this.sources));
        if (epoch !== this.epoch) return null;
        if (!saved.ok) { this.failed(saved); return null; }
        this.forkWork = null;
        if (this.sources !== work.sources || work.last !== this.steps.at(-1)) {
          this.publish({ state: priorState === "conflict" ? "conflict" : "dirty",
            error: "Копия создана. Новые правки оставлены в текущей вкладке." });
          return null;
        }
        // A copy has a new trialId. Only the original session can show its runs and issuance receipts.
        if (this.runs.length || this.reports.length) {
          this.publish({ state: "conflict", error: "Копия исходных данных сохранена в разделе «Мои испытания». Исходное испытание и его история остаются открыты в этой вкладке." });
          return null;
        }
        // A source-only draft can switch directly to its independent copy.
        this.publish({ state: priorState });
        return { trialId: work.payload.trial.trialId, generation: work.op.intent.generation, payload: work.payload,
          savedAt: saved.value.savedAt, storageVersion: saved.value.storageVersion, runDates: {} };
      } catch (e) {
        if (epoch === this.epoch) this.failed({ code: "SAVE_FAILED", message: e instanceof Error ? e.message : undefined });
        return null;
      }
    }).finally(() => { if (epoch === this.epoch) this.forking = null; });
    this.publish({ state: "saving", error: "" });
    return this.forking;
  }
}
