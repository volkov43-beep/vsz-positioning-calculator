import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import "../../../../src/web/style.css";
import "../../../../src/web/planner.css";
import "../../../../src/web/corporate.css";
import "../../../../src/web/trial-workflow.css";
import "../../../../src/web/ux03gUi/interface.css";
import "../../../../src/web/ux03gModes/modes.css";
import "../../../../src/web/ux03gModes/results.css";
import "../../../../src/web/ux03gMeasurements/measurements.css";
import "../../../../src/web/ux03gUncertainty/uncertainty.css";
import "../../../../src/web/ux03gUncertainty/integration.css";
import "../../../../src/web/ux03gResults/results.css";
import "../../../../src/web/integration.css";
import { go, target, RecordTools, TrialShell, PassportFocusAttempt } from "../../../../src/web/ux06/shell";
import { Bench } from "./bench";
import fontLicense from "../../../../src/web/assets/Open-Sans-LICENSE.txt?raw";

const host = new Bench();
host.modeStore = location.hostname==="127.0.0.1" && new URLSearchParams(location.search).has("isolated");
Object.assign(window,{ux062:host});
window.addEventListener("beforeunload",e=>{
  if (host.o.unsaved || host.parked.length || host.busy) { e.preventDefault(); e.returnValue=""; }
});
function Catalogue() {
  const ref=useRef<HTMLDialogElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const {o,port}=host;
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  function close() {host.screen=null;host.refresh();}
  return <dialog ref={ref} aria-label="Каталог стенда" onCancel={close} className="s6-dialog">
    <div className="s6-between"><button className="s6-link" onClick={close}>Закрыть</button>
      <button className="s6-link" onClick={()=>{close();void go(port,"T05");}}>К плану</button></div>
    {host.message && <p role="status">{host.message}</p>}
    {host.screen==="history" ? <>
      <h2>Архив · только чтение</h2>
      <p>Запусков — {o.mode?.runs.length ?? o.history.runs.length}. Отчётов — {o.history.reports.length}.</p>
      {(o.mode?.runs ?? o.history.runs).map(run=><p key={run.runId}>Запуск {run.runId}</p>)}
    </> : <>
      <RecordTools port={port} entries={host.entries} nameDraft={o.buffer.nameDraft ?? o.label}
        restore={()=>input.current?.click()} unavailableReason={host.unavailable}
        retryName={o.retry ? ()=>void host.retryName() : undefined}/>
      {o.branch==="legacy" && <>
        <label><input type="checkbox" checked={o.auto} disabled={!o.version || !o.view.title.trim()}
          onChange={e=>host.setAuto(e.target.checked)}/> Автосохранение в этом профиле</label>
        <small>Для включения нужны сохранённая запись и непустой заголовок протокола.</small>
        <button className="s6-btn" disabled={!!host.gate.length} onClick={()=>host.copy()}>Создать отдельную копию без истории</button>
      </>}
      <input type="file" hidden accept=".json" ref={input} onChange={e=>{
        const file=e.currentTarget.files?.[0];e.currentTarget.value="";if(file) void host.restore(file);
      }}/>
      <button className="s6-btn" onClick={()=>host.download()}>Скачать резерв</button>
      {host.parked.map(x=><button className="s6-btn" key={x.key} onClick={()=>host.resume(x)}>Вернуть черновик · {x.buffer.nameDraft || x.label || x.fallback}</button>)}
    </>}
  </dialog>;
}
function App() {
  useSyncExternalStore(host.subscribe,host.snapshot);
  const {o,port}=host;
  const go4=()=>go(port,"T04");
  const go5=()=>go(port,"T05");
  return <><PassportFocusAttempt.Provider value={host.focusAttempt}><TrialShell port={port} view={o.view} active={host.page.tab} focusId={host.page.fieldId ?? undefined}
    onAction={host.action} canReturn={!!host.back.length}
    notice={host.message && <div className="s6-note" role="status">{host.message}</div>}
    extraTools={<button onClick={()=>host.catalogue()}>Именование и автосохранение</button>}
    supplement={<div><p>Место формы UX-06.4</p><button data-ux-target="u/method">Метод оценки U</button></div>}
    slots={{
      T05:<section className="s6-card"><h2>Стенд · место планировщика UX-06.3</h2>
        <p>{o.view.editionLabel} · {o.view.entryMode ?? "Выберите вид ввода"} · {o.profile.kind}</p>
        <div className="s6-row"><button onClick={()=>go(port,"T02")}>Выбрать профиль</button>
          <button data-ux-target="conditions" onClick={()=>go(port,"T03",null,target("T05","conditions"))}>Проверить условия</button>
          <button onClick={go4}>К паспорту</button>
          <button onClick={()=>host.catalogue()}>Назвать и сохранить</button></div>
        {o.branch==="mode" && !o.mode && <>
          <p>До принятия заполните паспорт. Будут закреплены все 15 полей.</p>
          <button disabled={!!host.gate.length || !o.profile.entry} onClick={()=>host.accept()}>Принять учебный план</button></>}
      </section>,
      T06:<section className="s6-card"><h2>Стенд · место измерений UX-06.3</h2>
        <p>Сверьте ось и исходную запись. Сравнение XLSX на стенде не запущено.</p>
        <button onClick={()=>host.catalogue()}>Выбрать испытание</button> <button onClick={go5}>К плану</button></section>,
      T07:<section className="s6-card"><h2>Стенд · место результатов UX-06.4</h2>
        <p>{port.statuses.calculation.label} · {port.statuses.calculation.reasons.join(" ")}</p>
        <button data-ux-target="uncertainty" onClick={()=>go(port,"T04","u/method",target("T07","uncertainty"))}>К методу оценки U</button>
        <button onClick={go4}>Проверить сведения</button></section>,
    }}/></PassportFocusAttempt.Provider>
    {host.screen && <div className="vsz06 vsz06-shell" style={{display:"contents"}}><Catalogue/></div>}
    <details style={{padding:16,overflowWrap:"anywhere"}}><summary>Стенд UX-06.2 · только учебные данные · лицензии</summary>
      <p>Разделы 5–7 и бюджет показаны как точки подключения. Для записи расширенных испытаний используйте выделенный профиль стенда.</p>
      <pre style={{whiteSpace:"pre-wrap"}}>{fontLicense}</pre></details>
  </>;
}
createRoot(document.getElementById("root")!).render(<App/>);
