import { aligned, AssessmentView } from "../ux06/results/projection";
import { useContext, useState } from "react";
import { components,isCurrentUncertainty,metrics,type Budget,type Evaluation,type Profile,type UContext } from "../../uncertainty";
import { label } from "./BudgetForm";
import "./uncertainty.css";

const statuses={NO_METHOD:"Метод не предусмотрен",NEEDS_METROLOGIST:"Нужно решение метролога",
  INSUFFICIENT_DATA:"Недостаточно данных",UNAVAILABLE:"Показатель недоступен",STALE:"Оценка устарела"};
const titles={D:"Прибор",Q:"Выверка",Tm:"Температура станка",Tp:"Температура прибора",Km:"Коэффициент станка",Kp:"Коэффициент прибора",V:"Среда"};
export type UncertaintyPanelProps={
  context:UContext;profile:Profile;budget:Budget;result:Evaluation|null;onEdit?:(field:string)=>void;
};
export function UncertaintyPanel({context:c,profile,budget:b,result:r,onEdit}:UncertaintyPanelProps) {
  const view=useContext(AssessmentView);
  const available=view ? metrics.filter(k=>Object.hasOwn(c.metrics,k)) : metrics;
  const edit=view?.edit ?? onEdit;
  const dispersion=!view || c.repeats.up>1;
  const [full,set]=useState(false);
  const format=(x:number|string)=>{
    const n=Number(String(x).replace(",",".").replace("−","-"));
    if (full) return String(x).replace(".",",");
    return Math.abs(n)>=1e7 || (n!==0 && Math.abs(n)<0.0005) ? n.toExponential(3).replace(".",",")
      : n.toLocaleString("ru-RU",{useGrouping:false,minimumFractionDigits:3,maximumFractionDigits:3});
  };
  const unit=c.deviationUnit==="um"?"мкм":"угл. с";
  if (view?.model && !aligned(view.model,c)) return <p role="alert">Оценка относится к другой версии. Повторите проверку бюджета.</p>;
  if (!isCurrentUncertainty(r,c,b,profile)) return <div className="u10 u-alert" role="status">
    <strong>{r || view?.status==="Устарело"?"Оценка устарела":"Оценка не выполнена"}</strong>
    <p>Проверьте активный снимок и бюджет. Выполните новый расчёт для этой версии.</p></div>;
  const done=available.filter(k=>r.metrics[k].status==="ESTIMATED").length;
  const max=Math.max(0,...Object.values(r.contributions).map(x=>x.status==="known"?x.magnitude:0));
  const issues=[...new Map(r.problems.map(x=>[x.field+x.message,x])).values()];
  const corr=r.correction;
  return <div className={"u10 u-panel"+(full?" u-full":"")}>
    <div className="u-row">
      <div><h2>Оценка по показателям</h2><small>Версия бюджета {r.budgetRevision}</small></div>
      <button type="button" aria-pressed={full} onClick={()=>set(!full)}>Полная точность</button>
    </div>
    <div className={"u-summary "+(r.complete?"u-ready":"")} role="status">
      <b data-count={done}>{done} из {available.length}</b><div>
        <strong>{view && c.axisKind==="rotary"?"Внутренних оценок нет":r.complete?"Бюджет заполнен":done?"Частичная оценка только по V":"U не оценена"}</strong>
        <div>{view && c.axisKind==="rotary"?"Для угловой оси линейный метод неприменим":c.edition==="2006"?"2006 · дополнительная оценка по справочному приложению А (2016)":"2016 · справочное приложение А"}{done>0?" · k = 2":""}</div>
      </div>
    </div>
    {view && <p>Для B̄ отдельный метод отсутствует. Оценка B к среднему со знаком не переносится.</p>}
    {issues.length>0 && <details className="u-warning" open={issues.length===1}>
      <summary>Что проверить · {issues.length}</summary><ul>{issues.map(({field,message},i)=>
        <li key={i}>{edit ? <button type="button" className="u-text" onClick={()=>edit(field)}>{message}</button>:message}</li>)}</ul>
    </details>}
    {Object.keys(r.contributions).length>0 && <section>
      <h3>Вклады в бюджет <small>· мкм, k = 2</small></h3>
      <small>Длина полосы показывает модуль вклада. Раскройте строку для проверки формулы.</small>
      {components.map(k=>{
        const x=r.contributions[k]!;
        return <details className="u-part" data-part={k} key={k}><summary><span className="u-part-grid">
          <span><b>{k}</b> {titles[k]}</span><span className="u-track"><i style={{width:(x.status==="known" && max?x.magnitude/max*100:0)+"%"}}/></span>
          <b>{x.status==="known"?format(x.magnitude):x.status==="excluded"?"Исключён":"Нет данных"}</b>
        </span></summary><div className="u-detail">
          <strong>{x.formula}</strong>
          {x.status==="known"?<p>{x.substitution.replaceAll(".",",")} ≈ {format(x.signed)} мкм</p>:
            x.status==="excluded"?<p>{x.basis}</p>:x.problems.map((a,i)=><p key={i}>{a.message}</p>)}
          <small>Источники · {x.sources.join(", ")}</small>
        </div></details>;
      })}
      {r.S!==undefined && <p className="u-sum">S = D² + Q² + Tₘ² + Tₚ² + Kₘ² + Kₚ² = <b>{format(r.S)} мкм²</b></p>}
    </section>}
    <section><h3>Исходный показатель и U</h3>
      {view && available.includes("M") && r.metrics.M.status==="NEEDS_METROLOGIST" &&
        <p className="u-alert">M · {r.metrics.M.reasons.join(" ")}</p>}
      <div className="u-metrics u-head"><span>Код</span><span>Значение, {unit}</span><span>U, {unit}{(!view || done>0) && " · k = 2"}</span></div>
      {available.map(k=>{
        const m=r.metrics[k], raw=c.metrics[k];
        return <details key={k} data-metric={k} data-status={m.status} className="u-estimate">
          <summary><span className="u-metrics"><b>{label(k)}</b><span data-field={"Показатель, "+unit}>{raw===undefined?"—":format(raw)}</span>
            {m.status==="ESTIMATED"?<b className="u-value" data-field={"U, "+unit}>{format(m.value)}</b>:<span className="u-reason" data-field="Оценка">{statuses[m.status]}</span>}
          </span></summary>
          <div className="u-detail">{m.status==="ESTIMATED" ? <>
            <strong>{label(k)} = ({format(raw!)} ± {format(m.value)}) {unit}, k = 2</strong>
            <p>{m.formula}</p><p>{m.substitution.replaceAll(".",",")} ≈ {format(m.value)} {unit}</p>
            <small>Вклады · {m.components.join(", ")}. Основания · {m.sources.join(", ")}. Округление RN64.</small>
          </>:m.reasons.map((s,i)=><p key={i}>{s}</p>)}</div>
        </details>;
      })}
    </section>
    {dispersion && corr.status!=="OFF" && <section data-correction={corr.status}><h3>А.10 · отдельная поправка</h3>
      <p>s′ = √(s² − (V/2)²), R′ = 4s′. Для двух направлений берётся максимум R′↑, R′↓ и 2s′↑ + 2s′↓ + |Bᵢ| в каждой позиции.</p>
      {corr.status==="BLOCKED"?<div className="u-alert">Поправка остановлена. {corr.reasons.join(" · ")}</div>:<>
        <b>R′↑ {format(corr.R_up)} · R′↓ {format(corr.R_down)} · R′ {format(corr.R)} мкм</b>
        {corr.rows.map(x=><details key={x.positionId}><summary>{x.positionId} · R′ᵢ {format(x.both)} мкм</summary>
          <p>↑ s {format(x.upSd)} → {format(x.up)} · ↓ s {format(x.downSd)} → {format(x.down)} · Bᵢ {format(x.reversal)}</p>
          <p>max({format(x.rUp)}, {format(x.rDown)}, {format(x.cross)}) = {format(x.both)} мкм</p></details>)}
      </>}
    </section>}
    {r.external.some(x=>available.includes(x.record.metric)) && <section><h3>Внешняя оценка</h3>{r.external.filter(x=>available.includes(x.record.metric)).map(({record:x,valid,reasons},i)=>
      <p key={i} data-external={valid?"valid":"invalid"}>{label(x.metric)} · {valid?"U = "+x.raw+" "+unit+", k = "+x.k+" · "+x.method+" · "+x.document+" · "+x.author+" · "+x.date+" · "+x.scope:reasons.join(" ")}</p>)}
      <small>Данные исполнителя хранятся отдельно и не заменяют оценки по приложению А.</small></section>}
    <details><summary>Версии и история метода</summary>
      <div className="u-detail"><p>{b.methodVersion} · {c.profileId} · {c.numericalPolicyVersion}</p>
        <p>Снимок · {r.contextDigest}</p><p>Бюджет · {r.budgetDigest}</p>
        {b.history.map(h=><p key={h.revision}>№ {h.revision} · {h.method.document} · {h.method.date} · {h.method.engineer} · {h.method.confirmed?"подтверждено":"черновик"}</p>)}
      </div>
    </details>
    <small>{dispersion && "Границы ±2s характеризуют разброс подходов. Они не задают U. "}Все вычисления выполняются до округления для показа.</small>
  </div>;
}
