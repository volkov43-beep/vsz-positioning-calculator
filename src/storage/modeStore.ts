import { canonicalSnapshot } from "../core/snapshot";
import { preservesU } from "./uncertainty";
import { backupBytes, openBackup, type ModeTrial } from "./modeTrial";

interface Saved {
  id: string;
  version: string;
  title: string;
  savedAt: string;
  bytes: Uint8Array;
}
export const conflict = "Испытание изменено в другой вкладке. Скачайте свою копию и откройте актуальную запись.";
const stale = "Новые правки. Повторите действие.";
const store = "trials";
function connect(): Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open("vsz-mode-trials",1);
    request.onupgradeneeded = () => request.result.createObjectStore(store,{keyPath:"id"});
    request.onblocked = () => reject(Error("Закройте другие вкладки и повторите."));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

/** A read fence and the conditional put share a single transaction. A request's success is not a commit. */
async function transact(id: string, expected?: string | null, live = () => true, replacement?: Saved) {
  const db = await connect();
  try {
    return await new Promise<Saved | undefined>((resolve,reject) => {
      const tx = db.transaction(store,replacement ? "readwrite" : "readonly");
      const table = tx.objectStore(store);
      const get = table.get(id);
      let failure: unknown;
      function stop(error: unknown) { failure = error; tx.abort(); }
      tx.onabort = () => reject(failure ?? tx.error ?? Error("Запись отменена хранилищем."));
      tx.oncomplete = () => resolve(replacement ?? get.result);
      get.onsuccess = () => {
        if (!live()) return stop(Error(stale));
        if (expected !== undefined && (get.result?.version ?? null) !== expected) return stop(Error(conflict));
        if (!replacement) return;
        try {
          const put = table.put(replacement);
          put.onsuccess = () => { if (!live()) stop(Error(stale)); };
        } catch (error) { stop(error); }
      };
    });
  } finally { db.close(); }
}
export async function checkVersion(id: string, version: string, live: () => boolean) {
  await transact(id,version,live);
  if (!live()) throw Error(stale);
}
export async function saveMode(trial: ModeTrial, expected: string | null, live: () => boolean) {
  const bytes = await backupBytes(trial);
  const {trial:checked} = await openBackup(bytes);
  if (expected) {
    const stored=await loadMode(checked.trialId);
    if (!live() || stored.version!==expected) throw Error(conflict);
    const old=stored.trial;
    if (old.planDigest!==checked.planDigest || old.inputRevision>checked.inputRevision ||
        (old.inputRevision===checked.inputRevision && canonicalSnapshot(old.rows)!==canonicalSnapshot(checked.rows)) ||
        !preservesU(old.uncertainty,checked.uncertainty) ||
        canonicalSnapshot(old.runs)!==canonicalSnapshot(checked.runs.slice(0,old.runs.length)) ||
        canonicalSnapshot(old.imports)!==canonicalSnapshot(checked.imports.slice(0,old.imports.length)))
      throw Error("История, план или принадлежность записи изменены. Сохраните отдельную копию.");
  }
  if (!live()) throw Error(stale);
  const version = crypto.randomUUID();
  await transact(checked.trialId,expected,live,{id:checked.trialId,version,bytes,
    title:(checked.passport.title || checked.plan.spec.axisName)+" · "+checked.plan.profileId,savedAt:new Date().toISOString()});
  return version;
}
export async function loadMode(id: string) {
  const data = await transact(id);
  if (!data) throw Error("Запись не найдена.");
  const opened = await openBackup(data.bytes);
  if (opened.trial.trialId !== id) throw Error("Чужая запись.");
  return {...opened,version:data.version};
}
export async function listModes() {
  const db = await connect();
  try {
    return await new Promise<Pick<Saved,"id"|"title"|"savedAt">[]>((resolve,reject) => {
      const tx = db.transaction(store);
      const cursor = tx.objectStore(store).openCursor();
      const rows: Pick<Saved,"id"|"title"|"savedAt">[] = [];
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        const {id,title,savedAt} = cursor.result.value;
        rows.push({id,title,savedAt}); cursor.result.continue();
      };
      tx.oncomplete = () => resolve(rows.sort((a,b) => b.savedAt.localeCompare(a.savedAt)));
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
