import { blockedBy, type Port } from "../ux06/measure/contract";
import { archiveU, withU } from "../../storage/uncertainty";
import { useLayoutEffect, useRef, useState } from "react";
import type { Confirmation, Preview, Selection } from "../../excel/horizontal";
import type { IndexedTrialRepository, LocalTrial } from "../../storage/indexedDb";
import { sourceBytes, type Review, type Strategy } from "../../storage/measurementSource";
import { prepareWrite } from "../../storage/repository";
import { captureTrial, readTrial, type StoredTrial } from "../../storage/trial";
import { LocalDialog } from "../LocalTrials";
import type { LocalSession } from "../localSession";
import { downloadTrial, processFile } from "../exchangeClient";
import { protocolOf, type FormContext } from "../ux03gData";
import type { PlanEdits } from "../ux03gPlan/edits";
import { planReady } from "./projection";
import { contextFor, sameSource, selectionFor, type Decision } from "./transfer";

type Props = {
  port?:Port;
  context: FormContext; local: LocalSession; db: IndexedTrialRepository; exportOnly: boolean;
  edits: PlanEdits; pendingEdit: string;
  blocked(): string; save(): void; installed(trial: StoredTrial, stored?: LocalTrial): void;
};
const stale = "Редакция изменилась. Откройте последнюю сохранённую запись и повторите сравнение с тем же файлом.";
const labels: Record<Confirmation,string> = {
  "physical-association":"Проверены станок, ось, система отсчёта, знак и пять подходов с каждой стороны",
  "scope":"Проверены значения и выбранный объём переноса",
  "preserve-draft":"Сохранён исходный ввод. Пустые ячейки оставляют прежние значения",
  "legacy-source":"Подтверждаю происхождение книги без паспорта и соответствие каждой цели",
  "earlier-edition":"Бланк получен раньше. Перенести данные по новому сравнению с текущей редакцией",
};
function Agreement({ review, context, busy, apply }: {
  review:Review; context:FormContext; busy:boolean; apply(d:Decision):void;
}) {
  const [strategy,choose] = useState<Strategy>();
  const [checks,mark] = useState<Confirmation[]>([]);
  const { candidate,changes,gaps,required } = review;
  const map = new Map(changes.map(c=>[c.address,c]));
  const replace = changes.filter(c=>c.replaces).length;
  const incompatible = changes.filter(c=>c.before.unit!==c.after.unit);
  const legacy = candidate.selection.format==="legacy";
  const onlyCopy = candidate.selection.format==="legacy" &&
    (candidate.selection.origin==="example" || context.request.origin.kind!=="measurement");
  const qty = strategy==="preserve" ? changes.length-replace : changes.length;
  const blocked = !!incompatible.length && (strategy!=="preserve" || incompatible.some(c=>!c.replaces));
  const agree = strategy && qty>0 && !blocked && required.every(k=>checks.includes(k));
  return <>
    <h3>Сравнение с сохранёнными измерениями</h3>
    <p>{context.record.reportMeta.title} · {context.record.machine.model || "Модель не указана"} ·
      № {context.record.machine.serial || context.record.machine.inventory || "не указан"} · ось {context.request.inputs.axis.name}
      {" · "}{context.planning.frame?.system} · плюс {context.planning.frame?.positiveDirection}</p>
    <p className="g7-summary">Добавлено {changes.length-replace} · Заменяется {replace} · Совпало {review.entered-changes.length} · Пусто {gaps.length}</p>
    {required.includes("earlier-edition") && <p className="stale">Изменилась редакция испытания. План и квитанция совпадают. Проверьте новое сравнение.</p>}
    {legacy && <p>Книга без паспорта. До подтверждения данные не связаны с испытанием. Для примера доступна только отдельная копия.</p>}
    <details><summary>Файл и редакции</summary>
      <p>SHA-256 {candidate.guard.sha256}</p><p>Бланк {candidate.guard.issuedRevision ?? "без ID"}</p>
      <p>Текущая запись {candidate.guard.recordRevision} · вход {candidate.guard.inputRevision}</p>
      <p>Отпечаток плана {candidate.guard.fingerprint}</p>
    </details>
    {review.warnings.map((w,i)=><p key={i}>{w.at} · {w.fix}</p>)}
    <div className="g7-scroll g7-compare" tabIndex={0} role="region" aria-label="Точные изменения">
      <table><thead><tr><th>Адрес</th><th>Цель, мм</th><th>Было</th><th>В книге</th><th>Откл., мкм</th><th>Действие</th></tr></thead>
        <tbody>{candidate.readings.map(r=>{
          const c = map.get(r.address);
          const row = context.request.inputs.positions[r.ordinal-1];
          const old = r.mode==="achieved" ? context.record.protocol?.coordinates.find(v=>v.positionId===row.positionId &&
            v.repeat===r.repeat && v.direction===r.direction) : row.observations[r.direction].find(o=>o.repeat===r.repeat);
          return <tr key={r.address}><th>{r.address} {r.arrow}</th><td>{r.targetMm}</td>
            <td>{old?.raw ? old.raw+" "+(old.sourceUnit==="mm"?"мм":"мкм") : "—"}</td>
            <td>{r.lexeme===null?"—":r.lexeme+" "+(r.unit==="mm"?"мм":"мкм")}</td>
            <td>{r.deviationUm ?? "—"}</td>
            <td>{!c ? r.lexeme===null?"Пропуск · оставить":"Совпало" :
              c.replaces ? strategy==="preserve"?"Оставить":"Заменить" : "Добавить"}</td></tr>;
        })}</tbody></table>
    </div>
    {!!incompatible.length && <p className="error">{incompatible[0].address} · прежняя единица отличается. Пересчёт при замене запрещён.</p>}
    {changes.length===0 ? <p>Изменений нет. Пустые ячейки не стирают ручной ввод.</p> :
      <fieldset disabled={busy} className="g7-decisions"><legend>Способ переноса</legend>
        {(["preserve","replace","separate"] as const).map(s=>
          <label key={s}><input type="radio" name="merge" value={s} checked={strategy===s}
            disabled={s!=="separate" && onlyCopy || s==="replace" && !replace}
            onChange={()=>{ choose(s); mark([]); }}/>
            {s==="preserve"?"Только заполнить пропуски":s==="replace"?"Заменить отличающиеся и добавить новые":"Открыть отдельный черновик"}</label>)}
        {strategy==="separate" && <small>Копия получит новый ID без истории и квитанции. Сохраните её отдельно, для координат повторно примите план.</small>}
        {strategy && required.map(k=><label key={k}><input type="checkbox" data-agree={k} checked={checks.includes(k)}
          onChange={e=>mark(e.target.checked?[...checks,k]:checks.filter(x=>x!==k))}/>{labels[k]}</label>)}
        <button className="primary" disabled={!agree} onClick={()=>strategy && apply({strategy,token:review.token,confirmations:checks})}>
          {strategy==="separate"?"Создать черновик":"Подтвердить импорт"} · {qty}</button>
      </fieldset>}
  </>;
}

export function Workbook({port,context,local,db,exportOnly,edits,pendingEdit,blocked,save,installed}:Props) {
  const [open,show] = useState(false), [working,work] = useState(false);
  const [issue,error] = useState(""), [notice,tell] = useState("");
  const [legacy,old] = useState(false), [axis,setAxis] = useState("");
  const [origin,setOrigin] = useState<"example"|"measurement">(), [ack,accept] = useState(false);
  const [file,pick] = useState<File>(), [review,display] = useState<Preview>();
  const [serial,update] = useState(0);
  const job = useRef<AbortController|null>(null);
  useLayoutEffect(()=>()=>job.current?.abort(),[]);
  const comparedAt = useRef<string | undefined>(undefined);
  const latest = useRef(port);
  useLayoutEffect(()=>{latest.current=port;},[port]);
  const stamp = (snapshot=latest.current) => JSON.stringify([snapshot?.key,snapshot?.stamp,edits.version(), local.fileVersion,
    local.storageGeneration, local.getSnapshot().storageVersion]);
  const revision = stamp(port);
  const operation = exportOnly?"blank":"compare";
  const stop = (applying=false) => blocked() || (port && edits.reason(context.request,context.planning)) ||
    blockedBy(latest.current,operation) || (applying?blockedBy(latest.current,"applyImport"):"");
  const denied = !!port && (port.busy || !!pendingEdit || !!edits.reason(context.request,context.planning) || !!blockedBy(port,operation));
  useLayoutEffect(() => {
    tell("");
    if (comparedAt.current && comparedAt.current !== revision) {
      comparedAt.current = undefined;
      display(undefined);
      error("После сравнения данные изменились. Завершите правки и сравните книгу заново.");
    } else if (!port || !open) error("");
  }, [revision]);
  const { record, request, planning } = context;
  const p = protocolOf(record), mode = p.entryMode;
  const ready = mode && p.edition==="2006" && planReady(record,request.inputs,planning);
  const dirty = context.save?.dirty || context.save?.state!=="saved";
  const legacyReady = !!(origin && ack && axis.trim() && axis===request.inputs.axis.name);
  function reset() { comparedAt.current=undefined; display(undefined); error(""); tell(""); update(n=>n+1); }
  function close() { if (!job.current) { reset(); show(false); pick(undefined); accept(false); old(false); setOrigin(undefined); setAxis(""); } }
  async function process(decision?:Decision) {
    if (job.current) return;
    const reason = stop(!!decision);
    const started = stamp();
    if (!mode || !ready || dirty || reason || started !== revision || (decision && comparedAt.current !== started)) {
      reset();
      error(reason || stale); return;
    }
    const controller = new AbortController();
    job.current=controller; work(true); error(""); tell("");
    const version=local.fileVersion, generation=local.storageGeneration, storage=local.getSnapshot().storageVersion;
    const live = () => !controller.signal.aborted && !stop(!!decision) && stamp()===started &&
      local.getSnapshot().state==="saved" && version===local.fileVersion &&
      generation===local.storageGeneration && storage===local.getSnapshot().storageVersion && !local.getSnapshot().dirty;
    try {
      if (!storage || !generation || !live()) throw Error(stale);
      const stored = await db.read(request.trialId);
      if (!stored.ok) throw Error(stored.message);
      const head = stored.value;
      if (!head || head.storageVersion!==storage || head.generation!==generation ||
          !sameSource(head.payload.trial,await captureTrial(request,record,planning,head.payload.trial.entryStatus)) || !live())
        throw Error(stale);
      const ctx=contextFor(head.payload.trial,generation,storage,version);
      async function verify() {
        const slot=await db.fileSlot(request.trialId);
        if (!slot.ok || slot.value.generation!==generation || slot.value.head?.deleted ||
            slot.value.head?.storageVersion!==storage || !live()) throw Error(stale);
      }
      if (exportOnly) {
        const result=await processFile({ action:"blank",context:ctx,mode },controller.signal);
        await verify();
        if (result.action!=="write" || !live()) throw Error(stale);
        downloadTrial(result.blob,port?"измерения.xlsx":"VSZ_"+mode+".xlsx"); tell("Пустой бланк передан браузеру. Заполните синие поля и вернитесь на вкладку 6.");
        return;
      }
      if (!file || legacy && !legacyReady) throw Error("Выберите книгу и подтвердите её формат.");
      const selection:Selection=selectionFor(mode,legacy ? {axis,origin:origin!} : undefined);
      const result=await processFile({ action:"compare",file,context:ctx,selection,decision },controller.signal);
      await verify();
      if (!live()) throw Error(stale);
      if (result.action==="comparison") { comparedAt.current=started; display(result.review); update(n=>n+1); return; }
      if (result.action!=="staged" || !decision) throw Error(stale);
      const trial = await readTrial(result.trial);
      if (decision.strategy==="separate") {
        await verify();
        if (!live()) throw Error(stale);
        installed(trial); return;
      }
      const payload = { ...head.payload,trial, ...withU(archiveU(head.payload.uncertainty)) };
      const op=await prepareWrite({ kind:"save", trialId:trial.trialId, operationId:crypto.randomUUID(),
        expectedStorageVersion:storage, generation, candidate:payload });
      if (!live()) throw Error(stale);
      const reply=await db.commit(op,undefined,head.runDates,live);
      if (!reply.ok) throw Error(reply.message+" Повторите сравнение.");
      if (!live()) throw Error(stale);
      installed(trial,{ ...head, payload, savedAt:reply.value.savedAt, storageVersion:reply.value.storageVersion, contentDigest:undefined });
    } catch(e) {
      if (!controller.signal.aborted) {
        comparedAt.current=undefined;
        error(stop(!!decision) || (stamp()!==started ? stale : e instanceof Error ? e.message : "Не удалось проверить книгу."));
        display(undefined);
      }
    } finally { job.current=null; work(false); }
  }
  const bad = !!issue && <p role="alert" className="error">{issue}</p>;
  const sources = p.imports ?? [];
  return <section data-excel-action="" className="panel g7">
    <h2>{exportOnly?"Бланк измерений Excel":"Загрузка горизонтальной книги"}</h2>
    {port && exportOnly ?
      <details className="m-book-note"><summary>Что входит в бланк</summary>
        <p>Книга передаёт только измерения. Для бюджета U и истории нужна полная резервная копия.</p>
      </details> : <p>Книга передаёт измерения. Для переноса бюджета U и истории скачайте полную резервную копию.</p>}
    {!ready ? <p>Выберите профиль 2006 и вид ввода. На вкладке 5 проверьте ось, систему координат и направление, затем примените план.</p> :
      <p>{request.inputs.axis.name} · {request.inputs.positions.length} поз. · ↓ затем ↑ · 5 подходов ·
        {mode==="achieved"?" достигнутые позиции, мм":" отклонения, мкм"}. {exportOnly?"Измерения останутся пустыми.":"Перед переносом проверьте сравнение."}</p>}
    {ready && dirty && <p>Сначала {port && exportOnly ? "сохраните текущую редакцию" : <button disabled={port?.busy || !!blockedBy(port,"save")} onClick={save}>сохраните текущую редакцию</button>}. Скачанный ранее бланк можно использовать повторно при том же плане.</p>}
    {pendingEdit && !issue && <p className="stale">{pendingEdit}</p>}
    <button className={port && exportOnly?"m-download":undefined} disabled={!ready || dirty || working || denied} onClick={()=>{
      if (exportOnly) return void process();
      const reason = blocked();
      if (reason) { error(reason); return; }
      reset(); show(true);
    }}>
      {exportOnly ? working?"Подготовка…":"Скачать для заполнения · XLSX" : "Загрузить измерения"}</button>
    {!open && bad}{notice && <p role="status">{notice}</p>}
    {!exportOnly && sources.length>0 && <details><summary>Исходные книги · {sources.length}</summary>
      {sources.map((s,i)=><p key={i}><button onClick={()=>downloadTrial(new Blob([sourceBytes(s)]),"source-"+(i+1)+".xlsx")}>
        Скачать исходник {i+1}</button> SHA-256 {s.sha256}</p>)}</details>}
    {open && <LocalDialog title="Загрузить измерения" busy={working} onCancel={close}>
      <div className="g7">
        <p>Вид ввода — {mode==="achieved"?"достигнутые позиции, мм":"отклонения, мкм"}. Для полного обмена v1 откройте «Файлы испытания».</p>
        <fieldset disabled={working || denied} className="g7-decisions">
          <label><input type="checkbox" checked={legacy} onChange={e=>{ old(e.target.checked); accept(false); reset(); }}/>Старая книга без паспорта</label>
          {legacy && <>
            <label>Ось книги<input value={axis} onChange={e=>{setAxis(e.target.value); accept(false);reset();}}/></label>
            <label>Происхождение<select value={origin ?? ""} onChange={e=>{ setOrigin(e.target.value as typeof origin);accept(false);reset(); }}>
              <option value="">Выберите</option><option value="measurement">Мои измерения</option><option value="example">Пример</option>
            </select></label>
            <label><input type="checkbox" checked={ack} onChange={e=>{accept(e.target.checked);reset();}}/>
              Подтверждаю вид ввода, единицы, ось и порядок ↓ ↑</label>
          </>}
          <input type="file" aria-label="Горизонтальный XLSX" accept=".xlsx" onChange={e=>{ pick(e.target.files?.[0]);reset(); }}/>
          <button disabled={!file || legacy && !legacyReady} onClick={()=>void process()}>{review?"Сравнить повторно":"Сравнить с испытанием"}</button>
        </fieldset>
        {working && <p role="status">Проверяем книгу и редакцию…</p>}{bad}
        {review?.state==="rejected" && <><p className="error" role={port?"alert":undefined}>Перенос остановлен. Скачайте новый бланк на вкладке 5 или откройте соответствующее испытание.</p>
          <ul>{review.errors.map((e,i)=><li key={i}>{e.at} · {e.code} · Ожидается {e.expected}. Получено {e.actual}. {e.fix}</li>)}</ul></>}
        {review?.state==="preview" && <Agreement key={serial} review={review} context={context} busy={working || denied || !!blockedBy(port,"applyImport")} apply={d=>void process(d)}/>}
        <button disabled={working} onClick={close}>Отмена</button>
      </div>
    </LocalDialog>}
  </section>;
}
