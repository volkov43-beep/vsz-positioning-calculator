import { useContext } from "react";
import { budgetFocus } from "../ux06/results/budgetFocus";
import { AssessmentView } from "../ux06/results/projection";
import { decimal,q } from "../../uncertainty/numeric";
import { editBudget,externalBlank,inputs,metrics,normalized,type Budget,type Field,type UContext } from "../../uncertainty";
import "./uncertainty.css";

export type BudgetFormProps = { context:UContext; budget:Budget; onChange:(next:Budget, expectedRevision:number)=>void };
export const label=(k:string)=>k.replace("_up","↑").replace("_down","↓").replace("Bbar","B̄");
const yesNo={unknown:"Нет данных",yes:"Да",no:"Нет"};
const disposition={unknown:"Не определено",separate:"Рассчитать отдельно",inD:"Включено в D"};
const labels:Record<string,string>={
  L:"Длина L",cal:"Калибровка",q:"Выверка q",tempM:"T станка",tempP:"T прибора",
  alphaM:"α станка",alphaP:"α прибора",rtM:"Rθ станка",rtP:"Rθ прибора",raM:"Rα станка",raP:"Rα прибора",eve:"E_VE",
};
export function BudgetForm({context:c,budget:b,onChange}:BudgetFormProps) {
  const view=useContext(AssessmentView);
  const available=view ? metrics.filter(k=>Object.hasOwn(c.metrics,k)) : metrics;
  const change=(fn:(draft:Budget)=>void)=>onChange(editBudget(b,b.budgetRevision,draft=>{
    fn(draft);
    if (b.method.confirmed && JSON.stringify(draft.method)!==JSON.stringify(b.method)) draft.method.confirmed=false;
  }),b.budgetRevision);
  const section=c.axisKind==="linear" && (c.extent==="agreed-section" || (decimal(c.fullTravel).cmp(q(4000))>0 && c.repeats.up===1));
  const destination=view?.requested ? budgetFocus(b,view.requested,section) : null;
  type Caption=string | [field:string,text:string];
  const attrs=(title:Caption)=>view && typeof title!=="string" ? {
    "data-u-field":title[0], "data-u-focus":destination===title[0] ? "" : undefined
  } : {};
  const caption=(title:Caption)=>typeof title==="string"?title:title[1];
  function line(title:Caption,value:string,set:(v:string)=>void,type="text") {
    return <label {...attrs(title)}>{caption(title)}<input type={type} value={value} onChange={e=>set(e.target.value)}/></label>;
  }
  function tick(title:Caption,value:boolean,set:(v:boolean)=>void) {
    return <label {...attrs(title)} className="u-check"><input type="checkbox" checked={value} onChange={e=>set(e.target.checked)}/>{caption(title)}</label>;
  }
  function pick<T extends string>(title:Caption,value:T,options:Record<T,string>,set:(v:T)=>void) {
    return <label {...attrs(title)}>{caption(title)}<select value={value} onChange={e=>set(e.target.value as T)}>
      {Object.entries<string>(options).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select></label>;
  }
  const d=b.calibration,t=b.thermal,e=b.environment,m=b.method;
  function entry(f:Field) {
    const r=b.readings[f], range=f.startsWith("r") || (f==="cal" && d.branch==="manufacturer");
    const title=f==="cal" ? (range?"Диапазон Rdev":"Расширенная Ucal") : inputs[f][0];
    const excluded=r.state==="excluded";
    return <fieldset key={f} data-entry={f}><legend>{title} {r.unit && "· "+r.unit}</legend>
      {!excluded && <div className="u-fields">
        {line([f+".raw",labels[f]+" · "+(r.unit||"выберите ветвь")],r.raw,raw=>change(a=>{
          Object.assign(a.readings[f],{raw,normalized:normalized(raw),state:raw===""?"unknown":"known",kind:range?r.kind:"value"});
        }))}
        {range ? pick([f+".kind","Вид диапазона"],r.kind,{unspecified:"Уточните",half:"±a · R = 2a",full:"Полный R",value:"Не определён"},
          kind=>change(a=>a.readings[f].kind=kind)) : <small>{r.state==="unknown"?"Нет значения":r.normalized===null?"Проверьте запись":
            r.normalized==="0"?"Ноль требует основания":"Принято "+r.normalized+" "+r.unit}</small>}
      </div>}
      {excluded && <small>Исключено из суммы. Укажите источник и основание.</small>}
      <div className="u-fields">
        {line([f+".source",labels[f]+" · источник"],r.sourceId,v=>change(a=>a.readings[f].sourceId=v))}
        {line([f+".basis",labels[f]+" · основание"],r.basis,v=>change(a=>a.readings[f].basis=v))}
      </div>
    </fieldset>;
  }
  function decide(k:"Tp"|"Kp",choice:typeof t.Tp) {
    change(a=>{
      if (k==="Tp") {a.thermal.Tp=choice; a.thermal.tpBasis="";}
      else if (choice!=="matched") {a.thermal.Kp=choice; a.thermal.kpBasis="";}
      const omit=choice==="inD" || choice==="matched";
      const fields:Field[]=k==="Tp"?["alphaP","rtP"]:["tempP","raP"];
      for (const f of fields) if (omit || a.readings[f].state==="excluded")
        Object.assign(a.readings[f],{state:omit?"excluded":"unknown",raw:"",normalized:null,sourceId:"",basis:"",kind:"unspecified"});
    });
  }
  return <div className="u10 u-form">
    {c.axisKind==="linear" && <>
    <details data-group="method" open={!m.confirmed}><summary>01　Метод и подтверждение</summary>
      <div className="u-inner">
        {pick(["method","Способ оценки"],m.choice,{none:"Укажите метод",annex:"2016 · приложение А",supplement:"2006 · дополнительная оценка по А (2016)"},v=>change(a=>{
          a.method.choice=v; a.method.confirmed=false;
        }))}
        <div className="u-fields">
          {line(["method.document","Документ"],m.document,v=>change(a=>a.method.document=v))}
          {line(["method.date","Дата решения"],m.date,v=>change(a=>a.method.date=v),"date")}
          {line(["method.scope","Область применения"],m.scope,v=>change(a=>a.method.scope=v))}
          {line(["method.engineer","Инженер"],m.engineer,v=>change(a=>a.method.engineer=v))}
        </div>
        {section && <>
          {line(["method.sectionBasis","Соглашение по участкам"],m.sectionBasis,v=>change(a=>a.method.sectionBasis=v))}
          {tick(["method.sectionConfirmed","Соглашение и применимость подтверждены"],m.sectionConfirmed,v=>change(a=>a.method.sectionConfirmed=v))}
        </>}
        {tick(["method.confirmed","Основания и применимость метода проверены"],m.confirmed,v=>change(a=>a.method.confirmed=v))}
        <small>Для профиля 2006 оценка служит дополнением. Она не подтверждает соответствие редакции 2006.</small>
      </div>
    </details>
    <details data-group="device"><summary>02　Длина, прибор и выверка</summary>
      <div className="u-inner"><p>Задайте L отдельно в метрах. Полный ход и размах команд её не определяют.</p>
        {entry("L")}
        {pick(["branch","Основание D"],d.branch,{unknown:"Выберите ветвь",absolute:"А.1 · сертификат, мкм",specific:"А.2 · сертификат, мкм/м",
          manufacturer:"А.3 · изготовитель, мкм/м",ambiguous:"Тип предела не определён"},v=>change(a=>{
            a.calibration={branch:v,k:"",certificate:"unknown",date:"",scope:""};
            a.readings.cal={raw:"",normalized:null,kind:"unspecified",sourceId:"",basis:"",state:"unknown",
              unit:v==="absolute"?"мкм":v==="specific"||v==="manufacturer"?"мкм/м":""};
          }))}
        <small>Смена ветви очищает прежнюю калибровку. Разрешение прибора само по себе не задаёт D.</small>
        <div className="u-fields">
          {pick(["certificate","Есть сертификат"],d.certificate,yesNo,v=>change(a=>a.calibration.certificate=v))}
          {d.branch!=="manufacturer" && line(["k","Коэффициент k"],d.k,v=>change(a=>a.calibration.k=v))}
          {line(["calibration","Дата документа"],d.date,v=>change(a=>a.calibration.date=v),"date")}
          {line(["calibration.scope","Область калибровки или паспорта"],d.scope,v=>change(a=>a.calibration.scope=v))}
        </div>
        {entry("cal")}
        {tick(["resolution","Разрешение учтено или обоснованно незначимо"],b.setup.resolutionChecked,v=>change(a=>a.setup.resolutionChecked=v))}
        {line(["setup","Схема установки и основание выверки"],b.setup.basis,v=>change(a=>a.setup.basis=v))}
        {tick(["setup.within10","Установка в пределах 10 мм от указанного положения"],b.setup.within10,v=>change(a=>a.setup.within10=v))}
        <small>q — непараллельность в мм за L. Допущение 10 мм относится к положению установки.</small>{entry("q")}
      </div>
    </details>
    <details data-group="temperature"><summary>03　Температуры и НДР</summary>
      <div className="u-inner">
        {pick(["mode","Приведение к 20 °C"],t.mode,{unknown:"Нет данных",automatic:"Автоматическое",mathematical:"Математическое",none:"Не выполнялось",duplicate:"Повторная компенсация"},v=>change(a=>a.thermal.mode=v))}
        {line(["trace","Способ, алгоритм и частота обновления"],t.trace,v=>change(a=>a.thermal.trace=v))}
        {line(["thermal.correction","Исходные данные, коррекция и проверка учёта"],t.correction,v=>change(a=>a.thermal.correction=v))}
        <small>Разделяйте записи станка и прибора. Отсчёты в °C вводите через точку с запятой. Для T укажите основание выбора, датчик и место.</small>
        {line(["machineSeries","Ряд станка, °C"],t.machineSeries,v=>change(a=>a.thermal.machineSeries=v))}
        {entry("tempM")}{entry("alphaM")}{entry("rtM")}{entry("raM")}
        {line(["deviceSeries","Ряд прибора, °C"],t.deviceSeries,v=>change(a=>a.thermal.deviceSeries=v))}
        <small>Исключения независимы. При смене способа учёта исключённые поля очищаются. Сохраните нужную версию.</small>
        {pick(["Tp","Вклад Tₚ"],t.Tp,{...disposition,matched:"Согласованная шкала"},v=>decide("Tp",v))}
        {line(["tpBasis","Основание для Tₚ"],t.tpBasis,v=>change(a=>a.thermal.tpBasis=v))}
        {entry("alphaP")}{entry("rtP")}
        {pick(["Kp","Вклад Kₚ"],t.Kp,disposition,v=>decide("Kp",v))}
        {line(["kpBasis","Основание для Kₚ"],t.kpBasis,v=>change(a=>a.thermal.kpBasis=v))}
        {entry("tempP")}{entry("raP")}
      </div>
    </details>
    <details data-group="environment"><summary>04　Влияние среды и поправка</summary>
      <div className="u-inner">
        {pick(["environment","Источник E_VE"],e.mode,{unknown:"Нет данных",series:"Контрольная серия",document:"Документированный диапазон",working:"Рабочие отклонения",temperature:"Диапазон температуры"},v=>change(a=>a.environment.mode=v))}
        {line(["layout","Схема, время и связь с основным опытом"],e.layout,v=>change(a=>a.environment.layout=v))}
        {line(["minutes","Длительность, мин"],e.minutes,v=>change(a=>a.environment.minutes=v))}
        {line(["samples","Отсчёты среды через «;», мкм"],e.samples,v=>change(a=>a.environment.samples=v))}
        <small>Для серии введите max − min. Оставьте отсчёты пустыми при вводе готового диапазона из документа.</small>
        {entry("eve")}
        {tick(["environment.confirmed","Отдельная проверка до опыта на наибольшем ходе за время измерения, влияние станка исключено"],e.confirmed,v=>change(a=>a.environment.confirmed=v))}
        {(!view || c.repeats.up>1) && tick("Дополнительно проверить повторяемость по А.10",b.correction.requested,v=>change(a=>a.correction.requested=v))}
        {(!view || c.repeats.up>1) && b.correction.requested && line("Основание А.10",b.correction.basis,v=>change(a=>a.correction.basis=v))}
      </div>
    </details></>}
    <details data-group="external"><summary>Внешние оценки · {b.external.length}</summary><div className="u-inner">
      <small>Отдельная запись специалиста. Значения не входят в расчёт приложения А.</small>
      {b.external.map((x,i)=><fieldset key={i}><legend>Запись {i+1}</legend><div className="u-fields">
        {view && !available.includes(x.metric) && <p role="alert">Внешняя запись относится к недоступному показателю. Проверьте выбор.</p>}
        {pick("Показатель",x.metric,Object.fromEntries(available.map(k=>[k,label(k)])) as Record<typeof x.metric,string>,v=>change(a=>a.external[i].metric=v))}
        {line("U, "+(x.unit==="um"?"мкм":"угл. с"),x.raw,v=>change(a=>a.external[i].raw=v))}
        {line("Коэффициент охвата",x.k,v=>change(a=>a.external[i].k=v))}
        {line("Метод",x.method,v=>change(a=>a.external[i].method=v))}
        {line("Документ",x.document,v=>change(a=>a.external[i].document=v))}
        {line("Дата",x.date,v=>change(a=>a.external[i].date=v),"date")}
        {line("Область",x.scope,v=>change(a=>a.external[i].scope=v))}
        {line("Исполнитель",x.author,v=>change(a=>a.external[i].author=v))}
      </div><button type="button" onClick={()=>change(a=>a.external.splice(i,1))}>Убрать из черновика</button></fieldset>)}
      <button type="button" onClick={()=>change(a=>a.external.push(externalBlank(c,"Bbar")))}>Добавить внешнюю оценку</button>
    </div></details>
  </div>;
}
