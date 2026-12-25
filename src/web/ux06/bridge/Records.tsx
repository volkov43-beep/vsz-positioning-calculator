import { useEffect, useState } from "react";
import { listModes, loadMode } from "../../../storage/modeStore";
import type { TrialListing } from "../../../storage/indexedDb";
import { RecordTools, type Entry, type Port } from "../shell";
import { catalogueName, type Opening } from "./record";

export function Records({session,port,entries,generation,restore,refresh}:{session:Opening;port:Port;
  entries?:TrialListing[]; generation?:string; restore:()=>void; refresh?:()=>void}) {
  const [rows,setRows]=useState<Entry[]>([]);
  const [error,fail]=useState("");
  useEffect(()=>{
    let live=true;
    async function read() {
      const items:Entry[]=entries ? entries.map(e=>({branch:"legacy",trialId:e.trialId,version:e.storageVersion,
        label:e.title||"Без имени",summary:[e.machine,e.axis,e.enteredCount+" отсч.",new Date(e.savedAt).toLocaleString("ru-RU")].join(" · "),
        unavailableReason:e.corrupted?"Повреждённая запись":null})) :
        await Promise.all((await listModes()).map(async e=>{
          const data=await loadMode(e.id);
          return {branch:"mode" as const,trialId:e.id,version:data.version,label:e.title,
            summary:data.trial.plan.spec.axisName+" · "+new Date(e.savedAt).toLocaleString("ru-RU"),unavailableReason:null};
        }));
      for (const [i,item] of items.entries()) {
        const id={...item,generation};
        try { items[i]={...item,label:await catalogueName(id,item.label)}; }
        catch { if (live) fail("Ошибка чтения имён. Показаны заголовки."); }
      }
      if (live) setRows(items);
    }
    void read().catch(()=>{if(live) fail("Не удалось прочитать каталог.");});
    return ()=>{live=false;};
  },[entries,generation,session,session.label,port.busy]);
  return <div className="vsz06-shell bridge-records" onKeyDown={e=>{
    if (e.key==="Escape" && session.drafts.nameDraft!==null && !session.retry) {
      e.stopPropagation(); e.preventDefault(); session.drafts.rename(null); session.tick();
    }
  }}>
    {error && <p role="alert">{error}</p>}
    <RecordTools port={port} entries={rows} nameDraft={session.drafts.nameDraft??session.label} restore={restore}
      retryName={session.retry?()=>void port.send({key:port.key,stamp:port.stamp,type:"save",payload:null}).then(refresh):undefined}/>
  </div>;
}
