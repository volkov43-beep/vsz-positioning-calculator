import { wireU } from "./uncertainty";
import { projectionReady } from "../web/ux03gMeasurements/projection";
import { supported } from "../web/ux03gData/schema";
import { rememberPositionIds } from "./positionHistory";
import { countEntered } from "./trial";
import { checkAxisInputs } from "../core/axis";
import { digestCanonical } from "../core/snapshot";
import { validatePayload, type StoredPayload } from "./file";
import { canonicalFileJson, FILE_LIMITS, parseJsonBytes } from "./json";
import { decideClear, decideWrite, type CatalogueStamp, type ClearReceipt, type ClearRequest,
  type CommitReceipt, type ConfirmedTrial, type PreparedWrite, type ReadCurrentReport, type ReadVersion,
  type StorageFailure, type StorageKey, type StoredHead, type TrialRepository } from "./repository";

export const trialDbName = "vsz-positioning-calculator.trials";
export const trialDbVersion = 1;
const openDeadlineMs = 10_000;
const stores = ["meta", "heads", "snapshots", "receipts", "checkpoints"];
const token = () => crypto.randomUUID();

export interface TrialListing extends ReadVersion {
  title: string;
  machine: string;
  serial?: string;
  inventory?: string;
  notes?: string;
  axis: string;
  measuredOn: string;
  savedAt: string;
  positionCount: number;
  enteredCount: number;
  ready: boolean;
  synthetic: boolean;
  runCount: number;
  reportCount: number;
  corrupted?: boolean;
}
export interface LocalConfirmedTrial extends ConfirmedTrial {
  /** Verified hash of the canonical aggregate stored in IndexedDB. */
  contentDigest?: string;
  /** Runtime-only reservations from this trial's validated immutable checkpoints. */
  checkpointPositionIds?: string[];
  checkpointTargetIds?: string[];
  generation: string;
  savedAt: string;
  runDates: Record<string,string>;
}
export type LocalTrial = LocalConfirmedTrial;
export interface LocalReceipt extends CommitReceipt { savedAt: string }
export type LocalReply<T> = { ok: true; value: T } | (StorageFailure & { message: string });

interface LocalSnapshot extends ReadVersion {
  payloadJson: string;
  digest: string;
  savedAt: string;
  runDates: Record<string,string>;
}
interface DbOptions { name?: string; factory?: IDBFactory | null; onVersionChange?: () => void }

class DbError extends Error {
  constructor(readonly code: StorageFailure["code"], message: string) { super(message); }
}
const corrupt = () => new DbError("SAVE_FAILED", "Локальная запись повреждена. Другие испытания доступны в списке.");
const conflict = () => new DbError("SAVE_CONFLICT", "Подтверждённая версия изменилась или была удалена в другой вкладке.");
const inaccessible = (reason: string) => new DbError("STORAGE_UNAVAILABLE", reason);

function asFailure(error: unknown): StorageFailure & { message: string } {
  if (error instanceof DbError) return { ok: false, code: error.code, message: error.message };
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  if (["SecurityError", "NotSupportedError", "InvalidStateError", "VersionError"].includes(name))
    return { ok: false, code: "STORAGE_UNAVAILABLE", message: "Браузер отказал в доступе к локальной базе. Проверьте режим браузера и версию приложения." };
  const message = name === "QuotaExceededError" ? "Браузер отказал в записи из-за нехватки свободного места."
    : name === "AbortError" ? "Транзакция прервана. Подтверждённые данные сохранены."
    : "Операция локального хранилища не завершена. Повторите попытку.";
  return { ok: false, code: "SAVE_FAILED", message };
}
async function reply<T>(action: () => Promise<T>): Promise<LocalReply<T>> {
  try { return { ok: true, value: await action() }; }
  catch (error) { return asFailure(error); }
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Only await IDB requests in body. Hashes, graph validation and list field derivation precede a write transaction. */
async function transaction<T>(db: IDBDatabase, names: string[], mode: IDBTransactionMode, body: (tx: IDBTransaction) => Promise<T>) {
  const tx = db.transaction(names, mode, mode === "readwrite" ? { durability: "strict" } : undefined);
  const complete = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException("IndexedDB transaction aborted", "AbortError"));
  });
  // Observe early aborts even if body is still handling an individual request failure.
  void complete.catch(() => {});
  try {
    const result = await body(tx);
    await complete;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* Already aborted or completed. */ }
    try { await complete; } catch { /* Preserve the cause of the failed request. */ }
    throw error;
  }
}
function readStamp(tx: IDBTransaction): Promise<CatalogueStamp> {
  return request(tx.objectStore("meta").get("catalogue")).then(value => {
    if (!value || typeof value.generation !== "string" || !value.generation ||
        typeof value.catalogueVersion !== "string" || !value.catalogueVersion) throw corrupt();
    return { generation: value.generation, catalogueVersion: value.catalogueVersion };
  });
}
function makeSchema(db: IDBDatabase) {
  const meta = db.createObjectStore("meta");
  meta.put({ generation: token(), catalogueVersion: token() }, "catalogue");
  const heads = db.createObjectStore("heads", { keyPath: "trialId" });
  heads.createIndex("bySavedAt", "savedAt");
  db.createObjectStore("snapshots", { keyPath: "trialId" });
  for (const name of ["receipts", "checkpoints"])
    db.createObjectStore(name, { keyPath: ["trialId", "operationId"] });
}

function supportedSchema(db: IDBDatabase) {
  if (db.objectStoreNames.length !== stores.length || !stores.every(name => db.objectStoreNames.contains(name)))
    return false;
  const tx = db.transaction(stores, "readonly");
  const paths = [null, "trialId", "trialId", ["trialId", "operationId"], ["trialId", "operationId"]];
  return stores.every((name, index) => {
    const store = tx.objectStore(name);
    return !store.autoIncrement && JSON.stringify(store.keyPath) === JSON.stringify(paths[index]);
  }) && tx.objectStore("heads").indexNames.contains("bySavedAt");
}

function listing(payload: StoredPayload) {
  const { inputs, machine, reportMeta, origin } = payload.trial;
  return {
    title: reportMeta.title ?? "", notes: reportMeta.notes ?? "", machine: machine.model ?? "",
    serial: machine.serial ?? "", inventory: machine.inventory ?? "",
    axis: inputs.axis.name, measuredOn: reportMeta.date || "", synthetic: origin.kind === "synthetic",
    positionCount: inputs.positions.length,
    enteredCount: (payload.trial.protocol?.entryMode === "achieved" ? 0 : countEntered(inputs)) + (payload.trial.protocol?.coordinates.filter(c => c.raw !== null && c.raw !== "").length ?? 0),
    ready: supported(payload.trial) && projectionReady(payload.trial,inputs,payload.trial.planning) && checkAxisInputs(inputs).valid,
    runCount: payload.runs.length, reportCount: payload.reports.length,
  };
}

function utc(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value));
}
function head(data: unknown, trialId: string): StoredHead | null {
  if (data === undefined) return null;
  const item = data as StoredHead;
  if (!item || typeof item.trialId !== "string" || !item.trialId.trim() || item.trialId !== trialId || typeof item.storageVersion !== "string" ||
      !item.storageVersion.trim() || typeof item.deleted !== "boolean") throw corrupt();
  return { trialId, storageVersion: item.storageVersion, deleted: item.deleted };
}
function catalogueRow(row: TrialListing & StoredHead): TrialListing {
  try {
    head(row, row.trialId);
    if (!utc(row.savedAt) || ![row.title, row.machine, row.axis, row.measuredOn].every(x => typeof x === "string") ||
        ![row.positionCount,row.enteredCount,row.runCount,row.reportCount].every(n => Number.isSafeInteger(n) && n >= 0) ||
        [row.serial, row.inventory, row.notes].some(value => value !== undefined && typeof value !== "string") ||
        typeof row.ready !== "boolean" || typeof row.synthetic !== "boolean") throw corrupt();
    const { deleted: _, ...summary } = row;
    return summary;
  } catch {
    return { trialId: String(row.trialId), storageVersion: typeof row.storageVersion === "string" ? row.storageVersion : "",
      title: "Повреждённая локальная запись", machine: "", axis: "", measuredOn: "", savedAt: "",
      positionCount: 0, enteredCount: 0, runCount: 0, reportCount: 0, ready: false, synthetic: false, corrupted: true };
  }
}
async function unpack(row: LocalSnapshot | undefined, expected: ReadVersion, generation: string): Promise<LocalConfirmedTrial> {
  if (!row || row.trialId !== expected.trialId || row.storageVersion !== expected.storageVersion ||
      !utc(row.savedAt) || typeof row.payloadJson !== "string" || row.payloadJson.length > FILE_LIMITS.bytes ||
      typeof row.digest !== "string" || !/^[0-9a-f]{64}$/.test(row.digest)) throw corrupt();
  const bytes = new TextEncoder().encode(row.payloadJson);
  if (bytes.byteLength > FILE_LIMITS.bytes || await digestCanonical(row.payloadJson) !== row.digest) throw corrupt();
  try {
    const payload = await validatePayload(parseJsonBytes(bytes));
    if (payload.trial.trialId !== expected.trialId || !row.runDates ||
        Object.getPrototypeOf(row.runDates) !== Object.prototype) throw corrupt();
    const ids = new Set(payload.runs.map(r => r.runId));
    for (const [runId, at] of Object.entries(row.runDates)) if (!ids.has(runId) || !utc(at)) throw corrupt();
    return { ...expected, generation, payload, contentDigest: row.digest, savedAt: row.savedAt, runDates: row.runDates };
  } catch {
    throw corrupt();
  }
}

export class IndexedTrialRepository implements TrialRepository {
  private connection: Promise<IDBDatabase> | null = null;
  constructor(private options: DbOptions = {}) {}

  private database(): Promise<IDBDatabase> {
    if (this.connection) return this.connection;
    const name = this.options.name ?? trialDbName;
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      let r: IDBOpenDBRequest;
      try {
        const factory = this.options.factory === undefined ? globalThis.indexedDB : this.options.factory;
        if (!factory) throw Error();
        r = factory.open(name, trialDbVersion);
      } catch {
        throw inaccessible("Локальное хранилище недоступно в этом браузере. Испытание остаётся в открытой вкладке.");
      }
      let abandoned = false;
      const abandon = (message: string) => { abandoned = true; reject(inaccessible(message)); };
      // Another tab's pending upgrade or deletion may queue our open without sending it a blocked event.
      const deadline = setTimeout(() => abandon("Браузер не завершил открытие базы. Закройте другие вкладки калькулятора и повторите попытку."), openDeadlineMs);
      r.onblocked = () => {
        clearTimeout(deadline);
        abandon("Обновление базы заблокировано. Закройте другие вкладки калькулятора и повторите операцию.");
      };
      r.onupgradeneeded = e => {
        if (abandoned || e.oldVersion !== 0) { r.transaction!.abort(); return; }
        try { makeSchema(r.result); }
        catch { r.transaction!.abort(); }
      };
      r.onerror = () => {
        clearTimeout(deadline);
        const message = r.error?.name === "VersionError"
          ? "Локальная база создана более новой версией приложения. Откройте её в совместимой версии."
          : "Не удалось открыть локальную базу. Проверьте доступ к данным сайта и повторите попытку.";
        reject(inaccessible(message));
      };
      r.onsuccess = () => {
        clearTimeout(deadline);
        const db = r.result;
        if (abandoned || !supportedSchema(db)) {
          db.close();
          reject(inaccessible("Схема локальной базы не поддерживается."));
          return;
        }
        const release = () => { if (this.connection === opening) this.connection = null; };
        db.onversionchange = () => { db.close(); release(); this.options.onVersionChange?.(); };
        db.onclose = release;
        resolve(db);
      };
    });
    this.connection = opening;
    void opening.catch(() => { if (this.connection === opening) this.connection = null; });
    return opening;
  }
  close() {
    if (this.connection) void this.connection.then(db => db.close(), () => {});
    this.connection = null;
  }
  list(includeLegacyDetails = false) {
    return reply(async () => {
      const db = await this.database();
      const { stamp, rows } = await transaction(db, ["meta", "heads", "snapshots"], "readonly", async tx => {
        const [stamp, heads] = await Promise.all([readStamp(tx), request(tx.objectStore("heads").getAll())]);
        const rows = await Promise.all(heads.filter(row => !row.deleted).map(async row => {
          const entry = catalogueRow(row);
          // Older summaries conflated title/number and model/serial. Read their matching
          // snapshot in the same transaction without changing the catalogue or its timestamps.
          const legacy = includeLegacyDetails && !entry.corrupted && entry.notes === undefined;
          const snapshot: LocalSnapshot | undefined = legacy
            ? await request(tx.objectStore("snapshots").get(entry.trialId)) : undefined;
          return { entry, legacy, snapshot };
        }));
        return { stamp, rows };
      });
      const entries: TrialListing[] = [];
      for (const { entry, legacy, snapshot } of rows) {
        if (!legacy) entries.push(entry);
        else {
          try {
            const saved = await unpack(snapshot, entry, stamp.generation);
            entries.push({ ...entry, ...listing(saved.payload) });
          } catch {
            entries.push({ ...entry, title: "Повреждённая локальная запись", corrupted: true });
          }
        }
      }
      return { stamp, entries: entries.sort((a,b) => b.savedAt.localeCompare(a.savedAt) || a.trialId.localeCompare(b.trialId)) };
    });
  }
  readHead(trialId: string) {
    return reply(async () => transaction(await this.database(), ["heads"], "readonly", async tx =>
      head(await request(tx.objectStore("heads").get(trialId)), trialId)));
  }
  fileSlot(trialId: string) {
    return reply(async () => transaction(await this.database(), ["meta", "heads"], "readonly", async tx => {
      const [stamp, row] = await Promise.all([readStamp(tx), request(tx.objectStore("heads").get(trialId))]);
      return { generation: stamp.generation, head: head(row, trialId) };
    }));
  }
  private async confirmed(db: IDBDatabase, trialId: string, expectedVersion?: string, includeCheckpoints = false) {
    const names = ["meta", "heads", "snapshots"];
    if (includeCheckpoints) names.push("checkpoints");
    const info = await transaction(db, names, "readonly", async tx => {
      const [stamp, rawHead, row, keys] = await Promise.all([readStamp(tx), request(tx.objectStore("heads").get(trialId)),
        request(tx.objectStore("snapshots").get(trialId)), includeCheckpoints
          ? request(tx.objectStore("checkpoints").getAllKeys(IDBKeyRange.bound([trialId], [trialId, []]))) : []]);
      return { stamp, live: head(rawHead,trialId), row, keys };
    });
    if (!info.live || info.live.deleted) {
      if (info.row !== undefined) throw corrupt();
      return null;
    }
    if (expectedVersion !== undefined && expectedVersion !== info.live.storageVersion) return null;
    const current = await unpack(info.row, { trialId, storageVersion: info.live.storageVersion }, info.stamp.generation);
    if (!info.keys.length) return current;
    const ids = new Set<string>();
    const targets = new Set<string>();
    // The keys belong to the same read snapshot as the head. Validate one immutable checkpoint at a time.
    for (const key of info.keys) {
      const row: LocalSnapshot | undefined = await transaction(db, ["checkpoints"], "readonly", tx => request(tx.objectStore("checkpoints").get(key)));
      if (!row) throw conflict();
      const checkpoint = await unpack(row, { trialId, storageVersion: row.storageVersion }, current.generation);
      rememberPositionIds(ids, checkpoint.payload);
      rememberPositionIds(targets, checkpoint.payload, "checkpoint");
    }
    const live = await transaction(db, ["heads"], "readonly", async tx => head(await request(tx.objectStore("heads").get(trialId)), trialId));
    if (live?.storageVersion !== current.storageVersion || live.deleted) throw conflict();
    return { ...current, checkpointPositionIds: [...ids], checkpointTargetIds: [...targets] };
  }
  read(trialId: string) { return reply(async () => this.confirmed(await this.database(), trialId, undefined, true)); }
  readHistory(trialId: string) {
    return reply(async () => {
      const data = await this.confirmed(await this.database(), trialId);
      return data ? { runs: data.payload.runs, reports: data.payload.reports } : null;
    });
  }
  lookupReceipt(key: StorageKey) {
    return reply(async () => transaction(await this.database(), ["meta","receipts"], "readonly", async tx => {
      const [stamp, record] = await Promise.all([readStamp(tx), request(tx.objectStore("receipts").get([key.trialId,key.operationId]))]);
      return record && record.generation === key.generation && key.generation === stamp.generation ? record as LocalReceipt : null;
    }));
  }
  readCheckpoint(trialId: string, operationId: string) {
    return reply(async () => {
      const [stamp, row] = await transaction(await this.database(), ["meta","checkpoints"], "readonly", tx => Promise.all([
        readStamp(tx), request(tx.objectStore("checkpoints").get([trialId,operationId])),
      ]));
      return row ? unpack(row, { trialId, storageVersion: row.storageVersion }, stamp.generation) : null;
    });
  }

  commit(op: PreparedWrite, readCurrentReport?: ReadCurrentReport, runDates?: Readonly<Record<string,string>>, stillLive?: () => boolean) {
    const dates = { ...runDates };
    return reply(async () => {
      const db = await this.database(), { intent } = op;
      const previous = intent.expectedStorageVersion && intent.kind !== "delete"
        ? await this.confirmed(db, intent.trialId, intent.expectedStorageVersion, intent.kind === "save" || !!op.transitions) : null;
      const source = intent.kind === "copy" ? await this.confirmed(db, intent.source.trialId, intent.source.storageVersion) : null;
      const candidate: StoredPayload | null = op.payloadJson === null ? null : JSON.parse(op.payloadJson);
      const summary = candidate && listing(candidate);
      const payloadJson=candidate?.uncertainty ? canonicalFileJson(wireU(candidate)) : op.payloadJson;
      const digest = payloadJson === null ? null : await digestCanonical(payloadJson);
      const times = Object.fromEntries((candidate?.runs ?? []).flatMap(r => {
        const at = previous && Object.hasOwn(previous.runDates,r.runId) ? previous.runDates[r.runId] :
          Object.hasOwn(dates,r.runId) ? dates[r.runId] : undefined;
        if (at === undefined) return [];
        if (!utc(at)) throw new DbError("INVALID_TRANSITION","Неверная дата завершения попытки.");
        return [[r.runId,at]];
      }));
      return transaction(db, stores, "readwrite", async tx => {
        const heads = tx.objectStore("heads"), receipts = tx.objectStore("receipts"), snapshots = tx.objectStore("snapshots");
        const [stamp, rawHead, prior, rawSource] = await Promise.all([readStamp(tx), request(heads.get(intent.trialId)),
          request(receipts.get([intent.trialId,intent.operationId])), intent.kind === "copy" ? request(heads.get(intent.source.trialId)) : null]);
        const targetHead = head(rawHead,intent.trialId);
        const sourceHead = intent.kind === "copy" ? head(rawSource,intent.source.trialId) : null;
        if (stillLive && !stillLive()) throw conflict();
        const decision = decideWrite(op, {
          generation: stamp.generation,
          priorReceipt: prior ?? null, readCurrentReport, historicalPositionIds: previous?.checkpointTargetIds,
          target: targetHead && { head: targetHead, payload: targetHead.storageVersion === previous?.storageVersion ? previous.payload : null },
          source: sourceHead && { head: sourceHead, payload: sourceHead.storageVersion === source?.storageVersion ? source.payload : null },
        });
        if (decision.state === "refused") {
          if (decision.code === "SAVE_CONFLICT") throw conflict();
          throw new DbError("INVALID_TRANSITION","Запись отклонена. Проверьте редакцию, историю и привязку измерений.");
        }
        if (decision.state === "replayed") return prior as LocalReceipt;
        const storageVersion = token(), savedAt = new Date().toISOString();
        const ref = { trialId: intent.trialId, storageVersion };
        if (intent.kind === "delete") {
          const range = IDBKeyRange.bound([intent.trialId], [intent.trialId, []]);
          snapshots.delete(intent.trialId);
          receipts.delete(range);
          tx.objectStore("checkpoints").delete(range);
          heads.put({ ...ref, deleted: true });
        } else {
          const body: LocalSnapshot = { ...ref, savedAt, payloadJson: payloadJson!, digest: digest!, runDates: times };
          snapshots.put(body);
          heads.put({ ...ref, savedAt, ...summary, deleted: false });
          if (intent.kind === "checkpoint") tx.objectStore("checkpoints").put({ ...body, operationId: intent.operationId });
        }
        const receipt: LocalReceipt = { ...ref, generation: stamp.generation, operationId: intent.operationId, fingerprint: op.fingerprint, savedAt };
        receipts.put(receipt);
        tx.objectStore("meta").put({ generation: stamp.generation, catalogueVersion: token() }, "catalogue");
        return receipt;
      });
    });
  }
  clearAll(op: ClearRequest) {
    const expected = { ...op.expected }, operationId = op.operationId;
    return reply(async () => transaction(await this.database(), stores, "readwrite", async tx => {
      const meta = tx.objectStore("meta");
      const [live, previous] = await Promise.all([readStamp(tx), request(meta.get("lastClear"))]);
      const decision = decideClear({ expected, operationId }, live, previous ?? null);
      if (decision === "refused") throw conflict();
      if (decision === "replayed") return previous as ClearReceipt;
      const committed = { generation: token(), catalogueVersion: token() };
      const receipt = { expected, operationId, committed };
      for (const name of stores) tx.objectStore(name).clear();
      meta.put(committed, "catalogue");
      meta.put(receipt, "lastClear");
      return receipt;
    }));
  }
}
