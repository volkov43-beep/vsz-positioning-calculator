import { blockedBy, type Port } from "../ux06/measure/contract";
import { useLayoutEffect, useRef, useState } from "react";
import { canonicalSnapshot } from "../../core/snapshot";
import { inspectModeBook, writeModeBook } from "../../excel/horizontal/modes";
import { limits } from "../../excel/schema";
import { mergeBook, type ModeTrial, type ImportStrategy } from "../../storage/modeTrial";
import { checkVersion, saveMode } from "../../storage/modeStore";
import { validateRowsForExchange } from "../../core/ux03gModes/math";
import { unitText } from "./ModePlanForm";
import { address, firstProblem } from "./ModeGrid";

export function download(name: string, bytes: Uint8Array, mime: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:mime}));
  link.download = name;
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
type Review = Awaited<ReturnType<typeof inspectModeBook>> & {bytes: Uint8Array; version:string};
type Props = {
  port?:Port;
  trial: ModeTrial;
  version: string | null;
  dirty: boolean;
  busy: boolean;
  perform: (fn:(live:()=>boolean)=>Promise<void>)=>void;
  commit?: (trial:ModeTrial,key:string,live:()=>boolean)=>Promise<string>;
  installed: (next:ModeTrial,version:string)=>void;
  notify: (message:string)=>void;
};

export function ModeExcel({port,trial,version,dirty,busy,perform,commit,installed,notify}:Props) {
  const [review, setReview] = useState<Review>();
  const [strategy,choose] = useState<ImportStrategy>("preserve");
  const [identity,confirmIdentity] = useState(false);
  const [scope,confirmScope] = useState(false);
  const problem = !version || dirty ? "Сначала сохраните принятую редакцию плана и ввод." :
    trial.plan.blockers[0] || firstProblem(trial,true)?.message;
  const generation = useRef(0);
  const token = JSON.stringify([port?.key,port?.stamp,version,dirty,trial.planDigest,trial.recordRevision]);
  useLayoutEffect(()=>{
    if (!port) return;
    setReview(undefined); confirmIdentity(false); confirmScope(false);
    return ()=>{ generation.current++; };
  },[port?token:null]);
  const blank = blockedBy(port,"blank"), compareBlock = blockedBy(port,"compare");
  const applyBlock = compareBlock || blockedBy(port,"applyImport");
  const occupied = busy || !!port?.busy;
  const delta = review && mergeBook(trial,review.rows,review.source,strategy);
  const indices = new Map(trial.plan.positions.map((p,i)=>[p.positionId,i]));
  function guarded(stop:string, fn:(key:string, live:()=>boolean)=>Promise<void>) {
    const start = generation.current;
    if (port && (occupied || stop)) return;
    perform(async ownerLive=>{
      const live = ()=>ownerLive() && (!port || start===generation.current);
      if (!live()) return;
      if (problem || !version) throw Error(problem || "Сначала сохраните план.");
      validateRowsForExchange(trial.plan,trial.rows);
      await checkVersion(trial.trialId,version,live);
      if (live()) await fn(version,live);
    });
  }
  function issue() {
    guarded(blank,async (key,live)=>{
      const data = await writeModeBook(trial,trial.rows);
      await checkVersion(trial.trialId,key,live);
      if (live()) download("VSZ-"+trial.plan.profileId+"-r"+trial.inputRevision+".xlsx",data,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    });
  }
  function compare(file:File) {
    setReview(undefined); confirmIdentity(false); confirmScope(false); choose("preserve");
    guarded(compareBlock,async (key,live)=>{
      if (file.size>limits.fileBytes) throw Error("Книга превышает 24 МиБ.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const inspected = await inspectModeBook(trial,bytes);
      await checkVersion(trial.trialId,key,live);
      if (live()) setReview({...inspected,bytes,version:key});
    });
  }
  function apply() {
    if (port) { setReview(undefined); confirmIdentity(false); confirmScope(false); }
    guarded(applyBlock,async (key,live)=>{
      if (!review || !identity || !scope || review.version!==key) throw Error("Повторите сравнение и подтверждение.");
      const fresh = await inspectModeBook(trial,review.bytes);
      if (canonicalSnapshot(fresh)!==canonicalSnapshot({rows:review.rows,source:review.source}))
        throw Error("Данные сравнения изменились.");
      const next = mergeBook(trial,fresh.rows,fresh.source,strategy);
      if (!next.changed) throw Error("По выбранному правилу новых данных нет.");
      await checkVersion(trial.trialId,key,live);
      validateRowsForExchange(trial.plan,next.trial.rows);
      const saved = await (commit??saveMode)(next.trial,key,live);
      if (live()) {
        setReview(undefined);
        installed(next.trial,saved);
        notify("Измерения сохранены. Изменено ячеек — "+next.changed+".");
      }
    });
  }
  return <section className="g9-card">
    <h2>Горизонтальная книга Excel</h2>
    <p>Используйте книгу этого испытания и редакции. Пустые поля сохраняют прежний ввод.</p>
    {problem && <p className="g9-alert">{problem}</p>}
    {port && <p>{trial.plan.spec.axisName} · {trial.plan.positions.length} поз. · {trial.plan.n} подх. · {trial.plan.profileId} · {trial.plan.spec.entry==="achieved"?"Координаты":"Отклонения"}, {unitText[trial.plan.spec.sourceUnit]} · редакция {trial.recordRevision}.
      {" "}{trial.rows.some(r=>[...r.down,...r.up].some(v=>v.trim()))?"Выгрузка содержит введённые значения.":"Выгрузка без показаний."}</p>}
    <p>{port?"Книга":"Бланк"} передаёт измерения. Для переноса бюджета U и истории скачайте полную копию JSON.</p>
    <div className="g9-actions">
      <button className={port?"m-download":undefined} data-mode="export" disabled={!!problem || occupied || !!blank} onClick={issue}>Скачать XLSX</button>
      <label>Сравнить XLSX <input type="file" data-mode="xlsx" accept=".xlsx" disabled={!!problem || occupied || !!compareBlock}
        onChange={e=>{ const f=e.target.files?.[0]; e.target.value=""; if (f) compare(f); }}/></label>
    </div>
    {review && delta && <div className="g9-review">
      <h3>Сверка перед записью</h3>
      <p>Новых значений {delta.additions}, расхождений {delta.replacements}. После переноса потребуется пересчёт.</p>
      <details><summary>Все изменения по адресам</summary>
        <div className="g9-scroll"><table>
          <thead><tr><th>Адрес</th><th>Цель, {unitText[trial.plan.targetUnit]}</th><th>Подход</th><th>Сейчас, {unitText[trial.plan.spec.sourceUnit]}</th><th>В книге, {unitText[trial.plan.spec.sourceUnit]}</th></tr></thead>
          <tbody>{delta.changes.map(c=><tr key={c.positionId+c.direction+c.repeat}>
            <td>{address(indices.get(c.positionId)!,c.direction as "down"|"up",c.repeat-1)}</td>
            <td>{trial.plan.positions[indices.get(c.positionId)!].target}</td><td>{c.direction==="down"?"↓":"↑"} {c.repeat}</td>
            <td>{c.old || "Пропуск"}</td><td>{c.fresh}</td></tr>)}</tbody>
        </table></div>
      </details>
      <label>Правило переноса <select disabled={busy} data-mode="strategy" value={strategy} onChange={e=>{
        choose(e.target.value as ImportStrategy); confirmScope(false); if (port) confirmIdentity(false);
      }}>
        <option value="preserve">Только пропуски</option>
        <option value="replace">Заменить расхождения и заполнить пропуски</option>
      </select></label>
      <label className="g9-check"><input type="checkbox" data-mode="identity" checked={identity}
        disabled={busy} onChange={e=>confirmIdentity(e.target.checked)}/>Сверены станок, ось, отсчёт, знак, единицы и число подходов</label>
      <label className="g9-check"><input type="checkbox" data-mode="scope" checked={scope}
        disabled={busy} onChange={e=>confirmScope(e.target.checked)}/>Подтверждаю перенос {delta.changed} значений по выбранному правилу</label>
      <div className="g9-actions">
        <button disabled={busy} onClick={()=>setReview(undefined)}>Отменить сравнение</button>
        <button className="primary" data-mode="commit" disabled={occupied || !!applyBlock || !delta.changed || !identity || !scope || !!problem}
          onClick={apply}>Перенести и сохранить</button>
      </div>
    </div>}
  </section>;
}
