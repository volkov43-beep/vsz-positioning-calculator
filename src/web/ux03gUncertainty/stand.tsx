import { useEffect,useRef,useState } from "react";
import { createRoot } from "react-dom/client";
import { acceptUncertainty,blankBudget,editBudget,evaluateUncertainty,isCurrentUncertainty,restoreBudget,
  serializeBudget,type Budget,type Evaluation,type Profile,type UContext } from "../../uncertainty";
import { BudgetForm,UncertaintyPanel } from "./index";
import { realSnapshot,changeObservation } from "./demo";
import { fixture,names,sample,type Sample,type Scenario } from "./fixtures";
import "./stand.css";

type Page={context:UContext;profile:Profile;budget:Budget;result:Evaluation|null;key:Scenario};
function Stand() {
  const [state,show]=useState<Page|null>(null);
  const [message,note]=useState("");
  const [log,history]=useState<Evaluation[]>([]);
  const active=useRef<Page|null>(null), ticket=useRef(0);
  const owners=useRef(new Map<Scenario,Awaited<ReturnType<typeof realSnapshot>>>());
  const pages=useRef(new Map<Scenario,Page>());
  function install(x:Page) {
    ticket.current++;
    active.current=x; pages.current.set(x.key,x); show(x);
  }
  function error(e:unknown) {note(e instanceof Error?e.message:"Операция остановлена.");}
  async function run(x:Page,scroll=false) {
    install(x);
    const id=ticket.current;
    try {
      const r=await evaluateUncertainty(x.context,x.budget,x.profile);
      if (id!==ticket.current) return;
      const accepted=await acceptUncertainty(r,()=>active.current!);
      if (id!==ticket.current) return;
      install({...x,result:accepted});
      history(prev=>[accepted,...prev]); note("Проверена версия бюджета "+x.budget.budgetRevision+".");
      if (scroll && window.innerWidth<860) requestAnimationFrame(()=>document.getElementById("u-results")?.focus());
    } catch (e) { if (id===ticket.current) error(e); }
  }
  async function load(key:Scenario) {
    const id=++ticket.current;
    note("");
    const cached=pages.current.get(key);
    if (cached) {install(cached);return;}
    try {
      let source:Pick<Page,"context"|"profile">;
      if (key==="achieved" || key==="deviation") {
        const real=await realSnapshot(key);
        if (id!==ticket.current) return;
        owners.current.set(key,real);
        source=real;
      } else source=await fixture(key);
      if (id!==ticket.current) return;
      const {context,profile}=source;
      let budget=blankBudget(context,"stand-"+key);
      if (key==="stale") {
        budget=sample(context,"complete",budget);
        const result=await evaluateUncertainty(context,budget,profile);
        if (id===ticket.current) {
          history(prev=>[result,...prev]);
          const changed={...context,runId:context.runId+"-new",inputRevision:context.inputRevision+1};
          install({key,context:changed,profile,budget:blankBudget(changed,"stand-new"),result});
        }
        return;
      }
      await run({key,context,profile,budget,result:null});
    } catch(e) { if (id===ticket.current) error(e); }
  }
  useEffect(()=>{void load("deviation");},[]);
  if (!state) return <p role="status">{message||"Подготовка снимка PR-B…"}</p>;
  const page=state;
  const {key,context:c,profile:p,budget:b,result:r}=page;
  const linear=c.axisKind==="linear";
  const real=key==="deviation"||key==="achieved";
  const current=isCurrentUncertainty(r,c,b,p);
  const archived=log.filter(x=>x.context.trialId===c.trialId);
  const previous=log.find(x=>x.context.runId===c.runId && x.context.trialId===c.trialId);
  const change=(next:Budget,expected:number)=>{
    if (active.current!==page || expected!==active.current.budget.budgetRevision) { note("Конфликт версий. Повторите правку.");return; }
    install({...page,budget:next}); note("Черновик изменён. Проверьте бюджет заново.");
  };
  function example(which:Sample|"empty") {
    const next=which==="empty"?editBudget(b,b.budgetRevision,a=>Object.assign(a,blankBudget(c,b.sourceId),{history:a.history})):sample(c,which,b);
    void run({...page,budget:next});
  }
  async function reviseObservation() {
    const source=owners.current.get(key);
    if (!source) return;
    const id=++ticket.current;
    try {
      const changed=await changeObservation(source);
      if (id!==ticket.current) return;
      owners.current.set(key,changed);
      install({...page,context:changed.context,budget:blankBudget(changed.context,"stand-"+key)});
      note("Изменён первый подход ↑. Ядро PR-B пересчитало показатели. Назначьте бюджет этому снимку.");
    } catch(e) {if (id===ticket.current) error(e);}
  }
  async function save() {
    try {
      const data=await serializeBudget(b,p);
      if (active.current!==page) throw Error("Снимок изменился во время сохранения.");
      const a=document.createElement("a");
      a.href=URL.createObjectURL(new Blob([data],{type:"application/json"}));
      a.download="VSZ-budget-"+key+"-r"+b.budgetRevision+".json"; a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),10000);
      note("Копия бюджета подготовлена. Для восстановления нужен тот же снимок.");
    } catch(e) {error(e);}
  }
  async function restore(file:File) {
    try {
      const budget=await restoreBudget(await file.text(),c,p);
      if (active.current!==page) throw Error("Конфликт версии во время восстановления.");
      install({...page,budget,result:null});note("Копия проверена и восстановлена. Выполните новый расчёт.");
    } catch(e) {error(e);}
  }
  function focus(field:string) {
    const block=/^(trace|mode|temp|alpha|rt|ra|Tp|Kp|tpBasis|kpBasis|machineSeries|deviceSeries)/.test(field)?"temperature":
      /^(environment|minutes|layout|samples|eve|V)/.test(field)?"environment":field==="method"?"method":"device";
    const el=document.querySelector<HTMLDetailsElement>('[data-group="'+block+'"]');
    if (!el) return;
    el.open=true;
    const control=el.querySelector<HTMLElement>('[data-entry="'+field+'"] input') || el.querySelector<HTMLElement>("select,input");
    control?.focus(); control?.scrollIntoView({block:"center"});
  }
  return <main className="u10 u-lab">
    <header className="u-brand"><strong>ВСЗ</strong><span>Калькулятор точности позиционирования</span><b>Учебный стенд · 10</b></header>
    <div className="u-title"><h1>Неопределённость измерений</h1>
      <p>Синтетические данные · ГОСТ ISO 230-2-2016, справочное приложение А · без производственного допуска</p></div>
    <div className="u-context">
      <label>Расчётный снимок<select value={key} onChange={e=>void load(e.target.value as Scenario)}>
        {Object.entries(names).map(([k,v])=><option value={k} key={k}>{v}</option>)}
      </select></label>
      <div><small>Ось и ход</small><b>{c.axisName} · {c.fullTravel} {linear?"мм":"°"}</b></div>
      <div><small>Крайние команды</small><b>{c.rangeStart} … {c.rangeEnd} {linear?"мм":"°"}</b></div>
      <div><small>Подходы ↑ и ↓</small><b>{c.repeats.up} + {c.repeats.down}</b></div>
      <div><small>Основание</small><b>{real?"Ядро PR-B":"Контракт v1"} · {c.edition}</b></div>
    </div>
    <details className="u-passport"><summary>{real?"Снимок PR-B · 5 позиций, 50 наблюдений":"Синтетический пример контракта · без подключения к приложению"}</summary>
      <p>{c.trialId} · {c.runId} · редакция ввода {c.inputRevision}</p><p>{c.inputDigest}</p>
      <p>Принадлежность · {c.basisRevision}. Запись · {c.recordRevision}.</p>
      {real && <div><p>Позиция 1 · первое отклонение ↑ {owners.current.get(key)?.host.snapshot.rows[0].up[0].um} мкм</p>
        <button type="button" onClick={reviseObservation}>Изменить первый отсчёт и пересчитать PR-B</button>
        <p>Переключение между −5 и −4 мкм создаст новый снимок с пустым бюджетом. Сохраните нужный черновик.</p></div>}
      {c.series?.map(x=><p key={x.positionId}>{x.positionId} · {x.upSd && "s↑ "+x.upSd+" · s↓ "+x.downSd+" · "}Bᵢ {x.reversal} {linear?"мкм":"угл. с"}</p>)}
    </details>
    <div className="u-layout">
      <section className="u-card">
        <div className="u-row"><h2>Бюджет измерений</h2><small>Версия {b.budgetRevision}</small></div>
        {linear ? <div className="u-samples">
          <b>Учебные данные</b><p>Введите данные или замените черновик примером.{real?" Пример включает выбор дополнительной оценки по приложению А (2016).":""}</p>
          <div className="u-actions">
            <button type="button" className="u-blue" onClick={()=>example("complete")}>Полный бюджет</button>
            <button type="button" onClick={()=>example("environment")}>Только среда</button>
            {p.procedure==="short" && <button type="button" onClick={()=>example("negative")}>Отказ А.10</button>}
            <button type="button" onClick={()=>example("empty")}>Очистить</button>
          </div>
        </div>:<p>Для угловых осей доступна отдельная запись внешней оценки.</p>}
        <BudgetForm key={c.runId} context={c} budget={b} onChange={change}/>
        <div className="u-actions u-go">
          <button type="button" className="u-blue" onClick={()=>void run(page,true)}>Оценить U</button>
          <button type="button" disabled={!previous || current} onClick={()=>{if (previous) {
            install({...page,result:previous,budget:previous.budget});note("Восстановлена последняя рассчитанная версия.");
          }}}>Отменить правки</button>
          <a href="#u-results">К оценкам</a>
        </div>
        <p className="u-message" role="status">{message}</p>
        <details className="u-backup"><summary>Резервная копия и история · {archived.length}</summary>
          <p>При закрытии вкладки история исчезнет. Копия бюджета открывается только на том же снимке. Для PR-B он действует до закрытия стенда.</p>
          <button type="button" onClick={save}>Скачать JSON</button>
          <label>Восстановить бюджет<input type="file" accept=".json" onChange={e=>{
            const f=e.target.files?.[0];e.target.value=""; if(f) void restore(f);
          }}/></label>
          {archived.map((x,i)=><details key={archived.length-i}><summary>Архив · {x.context.axisName} · {x.context.edition} · версия {x.budgetRevision}</summary>
            <small>Исторический снимок · не текущий результат</small>
            <p>{x.context.runId} · {x.budgetDigest}</p><p>{x.budget.method.document}</p>
            {Object.entries(x.metrics).map(([key,v])=><span key={key}>{v.status==="ESTIMATED"?" U("+key+") "+v.value+" мкм · ":""}</span>)}
          </details>)}
        </details>
      </section>
      <section className="u-card" tabIndex={-1} id="u-results">
        <UncertaintyPanel context={c} profile={p} budget={b} result={r} onEdit={linear?focus:undefined}/>
      </section>
    </div>
    <footer>Локальный расчёт · данные остаются в памяти этой вкладки. Стенд не формирует протокол испытания.</footer>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Stand/>);
