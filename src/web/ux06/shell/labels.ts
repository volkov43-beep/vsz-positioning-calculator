import type { Branch } from "./port";

export type Identity = Readonly<{branch:Branch;trialId:string;version:string;generation?:string | null}>;
export type LabelRow = Identity & Readonly<{token:string; label:string | null}>;
export interface LabelIndex {
  read(id: Identity): Promise<LabelRow | null>;
  change(id: Identity, expectedToken: string | null, label:string | null, live:()=>boolean): Promise<LabelRow>;
}
// Legacy v01 rows without a generation are accepted only by exact storage UUID.
// A row already bound to a generation also requires that generation when read.
export function belongsTo(id:Identity, row:LabelRow | null): row is LabelRow {
  return !!row && row.version===id.version && row.trialId===id.trialId && row.branch===id.branch &&
    (row.generation==null || row.generation===id.generation);
}

type LabelPlan =
  | {kind:"conflict"}
  | {kind:"none"}
  | {kind:"rename"|"carry"; expected:string|null; label:string};

// Call only after reading the actual head and label inside the same writer lock.
// A data-only write never authorizes a stale tab to nominate its cached label.
export function planLabel(previous:Identity|null, observed:LabelRow|null, latest:LabelRow|null,
  nameDraft:string|null):LabelPlan {
  if (!previous) return nameDraft===null ? {kind:"none"} : {kind:"rename",expected:null,label:nameDraft};
  if (nameDraft!==null) {
    if ((observed?.token ?? null)!==(latest?.token ?? null)) return {kind:"conflict"};
    return {kind:"rename",expected:latest?.token ?? null,label:nameDraft};
  }
  return belongsTo(previous,latest) && latest.label?.trim()
    ? {kind:"carry",expected:latest.token,label:latest.label} : {kind:"none"};
}

// Coordinate all data and label writers for this logical trial, including retries.
// Never lock on version or opening: writers of successive heads must share a lock.
// The lock supplements, and cannot replace, the storage-version and label-token CAS.
export async function withRecordWrite<T>(identity:Pick<Identity,"branch"|"trialId">, work:()=>Promise<T>):Promise<T> {
  if (typeof navigator==="undefined" || !navigator.locks?.request)
    throw Error("Браузер не поддерживает безопасную запись между вкладками. Сохраните резервную копию.");
  const name="vsz-ux06-record/"+JSON.stringify([identity.branch,identity.trialId]);
  return navigator.locks.request(name,{mode:"exclusive"},work);
}

export function displayName(id: Identity, row:LabelRow | null, fallback:string) {
  return belongsTo(id,row) &&
    row.label?.trim() ? row.label : fallback;
}

// Independent local index, never part of interchange or PR-C migrations. A tombstone prevents ABA.
export function labelIndex(dbName: string, factory: IDBFactory = indexedDB): LabelIndex {
  const store = "labels";
  function transact(id:Identity, write?:{token:string|null; label:string|null; live:()=>boolean}) {
    const key = [id.branch,id.trialId];
    const version = id.version;
    return new Promise<LabelRow|null>((resolve,reject) => {
      const req = factory.open(dbName,1);
      let blocked = false;
      req.onblocked = () => { blocked = true; reject(Error("Закройте другие вкладки индекса имён.")); };
      req.onupgradeneeded = () => req.result.createObjectStore(store);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (blocked) return db.close();
        try {
          const tx = db.transaction(store,write ? "readwrite" : "readonly");
          const table = tx.objectStore(store);
          const get = table.get(key);
          let result: LabelRow | null = null;
          let reason: Error | undefined;
          function abort() { reason = Error("Имя или версия изменились. Сверьте каталог."); tx.abort(); }
          tx.onabort = () => reject(reason ?? tx.error ?? Error("Запись имени отменена."));
          tx.oncomplete = () => resolve(result);
          get.onsuccess = () => {
            result = get.result ?? null;
            if (!write) return;
            if (!write.live() || (result?.token ?? null) !== write.token ||
              (write.label === null && result && !belongsTo(id,result))) return abort();
            result = {branch:id.branch,trialId:id.trialId,version,generation:id.generation,label:write.label,token:crypto.randomUUID()};
            try { table.put(result,key).onsuccess = () => { if (!write.live()) abort(); }; }
            catch { abort(); }
          };
        } catch (e) { reject(e); }
        finally { db.close(); }
      };
    });
  }
  return {
    read:id => transact(id),
    change:async (id,token,label,live) => (await transact(id,{token,label,live}))!,
  };
}
