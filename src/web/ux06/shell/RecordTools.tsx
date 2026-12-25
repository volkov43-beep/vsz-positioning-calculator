import { useLayoutEffect, useRef, useState } from "react";
import { send, type Entry, type Port, type Reply } from "./port";

export type RecordProps = {
  port:Port; entries:readonly Entry[]; nameDraft:string;
  unavailableReason?:string | null; retryName?:()=>void; restore?:()=>void;
};
export function RecordTools({port,entries,nameDraft,unavailableReason,retryName,restore}:RecordProps) {
  const [filter,search] = useState("");
  const [error,setError] = useState("");
  const latest = useRef(port);
  const seq = useRef(0);
  useLayoutEffect(() => { latest.current = port; },[port]);
  useLayoutEffect(() => { setError(""); search(""); return () => {seq.current++;}; },[port.key]);
  const visible = entries.filter(x => (x.label+" "+x.summary+" "+x.trialId).toLowerCase().includes(filter.trim().toLowerCase()));
  function handle(task:Promise<Reply>) {
    const n = ++seq.current;
    setError("");
    task.then(r => {
      if (latest.current.key !== port.key || n !== seq.current || r.status === "applied" || r.status === "cancelled") return;
      setError(r.issues.map(i => i.reason+". "+i.fix).join(" ") || "Проверьте версию испытания.");
    },() => {if (n === seq.current) setError("Операция не завершена. Проверьте хранилище и повторите.");});
  }
  return <section className="s6-card s6-records" data-ux-target="trials" tabIndex={-1}>
    <h2>Мои испытания</h2>
    <label className="s6-field">Имя в этом браузере
      <input value={nameDraft} placeholder={port.label} disabled={port.busy}
        onChange={e => handle(send(port,{type:"name",payload:{raw:e.target.value}}))}/>
    </label>
    <p>Имя хранится отдельно от заголовка протокола. В резервную копию оно не входит.</p>
    <div className="s6-row">
      {retryName ? <button className="s6-btn primary" disabled={port.busy} onClick={retryName}>Повторить запись имени</button> :
        <button className="s6-btn primary" disabled={port.busy || !!unavailableReason}
          onClick={() => handle(send(port,{type:"save",payload:null}))}>Сохранить испытание</button>}
      <button className="s6-btn" disabled={port.busy} onClick={() => handle(send(port,{type:"discard",payload:null}))}>Отменить правки…</button>
      {restore && <button className="s6-link" onClick={restore}>Открыть резервную копию</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {unavailableReason && <p role="alert">{unavailableReason} Сохраните резервную копию и проверьте доступ браузера к хранилищу.</p>}
    {entries.length > 0 && <label className="s6-field">Поиск по имени, оси или коду
      <input type="search" value={filter} onChange={e => search(e.target.value)}/></label>}
    {!visible.length && <p>{entries.length ? "Совпадений нет." : "Здесь пока нет доступных записей."} Откройте полную копию или вернитесь к плану. Не переносите книгу на другую ось.</p>}
    {visible.map(({branch,trialId,version,label,summary,unavailableReason:problem}) =>
      <div key={JSON.stringify([branch,trialId,version])} className="s6-between s6-record">
        <div><strong>{label}</strong><p>{branch === "mode" ? "Расширенная" : "Обычная"} · {summary}</p>
          <small>Код {trialId} · версия {version}</small></div>
        {problem ? <p role="alert">{problem} Выберите другую запись или восстановите копию.</p> :
          <button className="s6-btn" disabled={port.busy} onClick={() => handle(send(port,{type:"open",payload:{branch,trialId,version}}))}>Открыть</button>}
      </div>)}
  </section>;
}
