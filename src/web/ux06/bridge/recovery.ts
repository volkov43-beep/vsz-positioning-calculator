import { IndexedTrialRepository } from "../../../storage/indexedDb";
import { checkVersion, loadMode } from "../../../storage/modeStore";
import { backupBytes, type ModeTrial } from "../../../storage/modeTrial";
import { belongsTo, type Identity, type LabelRow } from "../shell/labels";

export type Proof = {operation:string; digest:string};
export type Intent = {
  from:Identity; proof:Proof; token:string|null; rename:string|null;
};
const unavailable="Не удалось проверить перенос имени. Сверьте запись в «Мои испытания».";
const full="Журнал переноса имён заполнен. Откройте незавершённые записи и повторите.";
// Independent of both PR-C databases and the v01 label index. All operations for
// a key are serialized by withRecordWrite. No trial payload or readings here.
export async function journal(id:Identity, write?:Intent|null) {
  const key=[id.branch,id.trialId];
  return new Promise<Intent|null>((resolve,reject)=>{
    const r=indexedDB.open("vsz-ux06-name-intents",1);
    r.onupgradeneeded=()=>r.result.createObjectStore("pending");
    r.onerror=r.onblocked=()=>reject(Error(unavailable));
    r.onsuccess=()=>{
      const db=r.result;
      try {
        const tx=db.transaction("pending",write===undefined?"readonly":"readwrite");
        const table=tx.objectStore("pending"), get=table.get(key);
        let problem=unavailable;
        tx.oncomplete=()=>resolve(get.result??null);
        tx.onabort=()=>reject(Error(problem));
        get.onsuccess=()=>{
          if (write===undefined) return;
          if (write===null) { if (get.result) table.delete(key); return; }
          const count=table.count();
          count.onsuccess=()=>{
            if ((!get.result && count.result>=256) || JSON.stringify(write).length>4096) {
              problem=full; tx.abort(); return;
            }
            try { table.put(write,key); } catch { tx.abort(); }
          };
        };
      } catch {reject(Error(unavailable));}
      finally {db.close();}
    };
  });
}
export function matches(id:Identity,row:LabelRow|null,intent:Intent) {
  const old=intent.from;
  return old.branch===id.branch && old.trialId===id.trialId && old.generation===id.generation &&
    old.version!==id.version && !!id.version && intent.token===(row?.token??null) &&
    (intent.rename!==null || (belongsTo(old,row) && !!row.label));
}
export async function modeProof(trial:ModeTrial):Promise<Proof> {
  const bytes=await backupBytes(trial);
  return {operation:"mode",digest:JSON.parse(new TextDecoder().decode(bytes)).sha256};
}
export async function prove(id:Identity,proof:Proof) {
  if (id.branch==="mode") {
    const loaded=await loadMode(id.trialId);
    if (proof.operation!=="mode" || loaded.version!==id.version ||
        (await modeProof(loaded.trial)).digest!==proof.digest) throw Error(unavailable);
    await checkVersion(id.trialId,id.version,()=>true);
    return;
  }
  if (!id.generation) throw Error(unavailable);
  const db=new IndexedTrialRepository();
  try {
    const receipt=await db.lookupReceipt({generation:id.generation,operationId:proof.operation,trialId:id.trialId});
    const slot=await db.fileSlot(id.trialId);
    if (!receipt.ok || receipt.value?.storageVersion!==id.version || receipt.value.fingerprint!==proof.digest ||
        !slot.ok || slot.value.generation!==id.generation || slot.value.head?.deleted ||
        slot.value.head?.storageVersion!==id.version) throw Error(unavailable);
  } finally {db.close();}
}
