import { documentReadiness } from "../../../reporting/readiness";
import type { TrialRecord } from "../../reportRecord";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AxisField } from "../../../core/aggregate";
import { fmt, metrics } from "../../ux03gResults/data";
import { Explain } from "../../ux03gResults/Explain";
import { ModeFormula, ModeObservations } from "../../ux03gModes/ModeResults";
import "../../ux03gResults/results.css";
import { Method } from "../../Results";
import { PositionTables } from "../../EngineeringTables";
import { waiting } from "../../ux03gModes/passport";
import { target, type ResultsProps, type Port } from "./contract";
import { Plot, sameOpening } from "./Plot";
import { locate, project, type Model } from "./source";
import { describeContents } from "./contents";
import { AssessmentView } from "./projection";
import { Issues, usePort, type Go } from "./navigation";

const subtitles = {
  calculation:"Расчёт оси", method:"Методика", uncertainty:"Неопределённость U",
  document:"Документ", conformity:"Соответствие"
};
const summary: [AxisField,string][] = [
  ["A","Погрешность"],["R","Повторяемость"],["B","Зона нечувствительности"],
  ["E","Систематическое отклонение"],["M","Размах средних"],["Bbar","Средняя зона со знаком"]
];
function Statuses({port, active}: {port:Port; active:boolean}) {
  return <div className="v6-states">
    {(Object.keys(subtitles) as (keyof typeof subtitles)[]).map(k=>{
      const status = port.statuses[k];
      return <div key={k}><b>{subtitles[k]}</b>
        {k==="conformity" ? "Калькулятор не устанавливает" :
          !active && k==="calculation" ? "Нет актуальных чисел" :
          !active && (k==="document" || k==="uncertainty") ? "Нет текущего расчёта" : status.label}
        {status.reasons.length>0 && <details><summary>Причины</summary>{status.reasons.map((r,i)=><p key={i}>{r}</p>)}</details>}
      </div>;
    })}
  </div>;
}

function Archive({children}: {children:ReactNode}) {
  return children && <details className="v6-card"><summary>Архив · запуски, отчёты и оценки</summary>
    <p>Просмотр старой версии не заменяет действующий расчёт.</p>{children}</details>;
}

function caution(record:TrialRecord,port:Port) {
  const ready=documentReadiness(record);
  if (!ready.ready) return "PDF и печать PR-C закрыты. "+ready.missing.map(x=>x.hint).join(". ")+".";
  return port.blocks.issue?.length || port.blocks.preview?.length || port.pendingCount || port.drafts.length ?
    "Выдача закрыта до устранения ошибок." : "Для PDF и печати PR-C требуется повторная проверка версии перед выдачей.";
}

function Contents({model:m, port, go}: {model:Model; port:Port; go:Go}) {
  const c = describeContents(m,port);
  return <div className="v6-contents" data-preview={c.runId}>
    <h3>Предварительный состав · {4-c.missing.length}/4 группы реквизитов</h3>
    <p>Форму протокола согласуют отдельно. Новый PDF, печать и итоговая книга XLSX пока недоступны.</p>
    <dl>{["Испытание","Дата","Модель","Номер"].map((label,i)=>
      <div key={label}><dt>{label}</dt><dd>{c.passport[i] || "Не указано"}</dd></div>)}</dl>
    {c.missing.map(x=> <p key={x.fieldId}>{x.message} {c.branch==="legacy" ?
      <button type="button" onClick={()=>go(target("T04",x.fieldId),target("T07","document"))}>К полю</button> :
      "Паспорт принятого плана закрыт. Для исправления нужна отдельная запись."}</p>)}
    <ul>
      <li>Итог · ось {m.axis}, {c.symbols.join(", ")} в {c.unit}. Решение о соответствии принимает уполномоченный специалист.</li>
      <li>Паспорт · {c.profile} · версия {c.profileVersion}. {c.coverage}. Применимость · {port.statuses.method.label}.</li>
      <li>Отсчёты · {c.count}. {m.input==="achieved"?"Достигнутые координаты":"Отклонения"}, ↓ и ↑, первичные строки и преобразования.</li>
      <li>Позиции · {m.targets.length} целей от {m.targets[0]} до {m.targets.at(-1)} {m.xUnit}. Размах целей не задаёт измерительную длину L.</li>
      <li>Графики · {m.views.length} вида. Средние ↓ обозначены кругом, ↑ квадратом. Точки сверяются по таблице.</li>
      <li>Формулы · исходные величины и все определяющие позиции до округления.</li>
      <li>Неопределённость · {port.statuses.uncertainty.label}. Включаются только проверенные оценки этого запуска. Внешнее заключение отдельно.</li>
      <li>Источники · {c.origin}. Редакция входа {c.inputRevision}. Запуск {c.runId}. SHA-256 входа {c.inputDigest}.</li>
    </ul>
    <details><summary>Основания и версии</summary>
      <p>Испытание {c.trialId} · запись {c.recordRevision} · основание {c.basisRevision}.</p>
      <p>Численная политика {c.policy}. Полный ход {c.travel || "не указан"} {c.travel && c.targetUnit}.
        Цикл · {c.cycle || "нет записи"}. Положительное направление · {c.positive || "не подтверждено"}.</p>
      {c.planDigest && <p>План · {c.planDigest}</p>}
      {c.reportId && <p>Снимок · {c.reportId} · {c.outputVersion}</p>}
      {c.limitations.map((r,i)=><p key={i}>{r}</p>)}
    </details>
  </div>;
}

function Worked({model:m, index, choose, field, change, exact}: {
  model:Model; index:number; choose:(i:number)=>void; field:AxisField; change:(k:AxisField)=>void; exact:boolean;
}) {
  const s=m.source, focus=useRef<HTMLDivElement>(null);
  const clarifications: Partial<Record<AxisField,string>> = {
    A:"Внешние границы не гарантируют попадание следующего подхода.",
    E:"Используются крайние средние двух направлений. Сумма M и B не является формулой E.",
    M:"Сначала находят полусумму пары для каждой цели. Размах этих центров не описывает весь разброс подходов.",
    B:"Встречные подходы могут давать разные средние. По этой разности нельзя установить механическую причину или величину настройки.",
    Bbar:"Разности входят со своими знаками. U(B) не переносится на B̄.",
  };
  return <>
    {clarifications[field] && <p>{clarifications[field]}</p>}
    {s.kind==="legacy" ? <div className="g8">
      <Explain {...s} row={s.snapshot.rows[index]} field={field} change={change} exact={exact}/>
    </div> : <div className="g9r-panel">
      <ModeFormula plan={s.trial.plan} rows={s.trial.rows} math={s.math} field={field}
        select={i=>{choose(i);focus.current?.focus();}}/>
      <div ref={focus} tabIndex={-1}>
        <label>Позиция <select value={index} onChange={e=>choose(+e.target.value)}>
          {m.targets.map((t,i)=><option key={i} value={i}>№ {i+1} · {t} {m.xUnit}</option>)}</select></label>
        <ModeObservations plan={s.trial.plan} rows={s.trial.rows} math={s.math} index={index}/>
      </div>
      <p>Политика vsz-num-0.2 · изменилось при представлении в binary64 отсчётов {s.math.changedObservations},
        показателей {s.math.changedAxisFields.length} из {m.fields.length}. Бюджет влияния не утверждён.</p>
    </div>}
  </>;
}

function Active({port, model:m, assessment, history, legacyReport, selection}:ResultsProps & {model:Model}) {
  const {go, send, notice} = usePort(port);
  const s=m.source, legacy=s.kind==="legacy", returned=selection && sameOpening(m,port.key) ? locate(m,selection) : null;
  const [local, select] = useState(returned?.i ?? 0);
  const index = legacy ? Math.max(0,m.stats.findIndex(r=>r.positionId===s.selected)) : local;
  const choose = (i:number) => legacy ? s.select(m.stats[i].positionId) : select(i);
  const [field, change] = useState<AxisField>(m.fields[0]);
  const [exact, precision] = useState(false);
  const formulas = useRef<HTMLDetailsElement>(null), u = useRef<HTMLDetailsElement>(null);
  const graph = useRef<HTMLDivElement>(null), document = useRef<HTMLDivElement>(null);
  const [preview, show] = useState("");
  const [report, launch] = useState("");
  const gate = JSON.stringify([port.key,port.stamp,m.runId]);
  const issues = [...(port.blocks.preview ?? []),...port.drafts.flatMap(x=>x.issue?[x.issue]:[])];
  const problems = [...new Map(issues.map(i=>[JSON.stringify([i.code,i.target]),i])).values()];
  const blocked = !!(port.busy || port.pendingCount || port.drafts.length || problems.length);
  const edit = (key:string) => go(target("T04","u/"+key),target("T07","uncertainty"));
  function reveal(el: HTMLElement | null) {
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.focus({preventScroll:true});
    el?.scrollIntoView?.({block:"start"});
  }
  function explain(k: AxisField) {
    change(k);
    reveal(formulas.current);
  }
  useLayoutEffect(()=>{
    if (returned) choose(returned.i);
  }, [selection?.positionId, selection?.runId]);
  useLayoutEffect(()=>{
    show(""); launch("");
  }, [blocked,gate]);
  const primary = summary.filter(([k])=>m.fields.includes(k));
  return <>
    <div className="v6-row">
      <span>Ось {m.axis} · {m.section?"Согласованный участок · ":""}{m.edition} · {m.n}+{m.n} · {m.n*2*m.stats.length} отсчётов</span>
      <button type="button" className="v6-primary" disabled={blocked} onClick={()=>
        send("preview",()=>{show(gate);reveal(document.current);})}>Проверить состав протокола</button>
    </div>
    {notice}
    {blocked && <div className="v6-warning">Предпросмотр закрыт. Проверьте незавершённые изменения.
      Показаны данные расчёта версии {legacy?s.snapshot.runKey.inputRevision:s.trial.inputRevision}.
      <Issues items={problems} go={go}/></div>}
    {selection && !returned && <p role="alert">Точка прежнего запуска недоступна. Показан текущий расчёт без восстановления выбора.</p>}
    <div className="v6-summary">{primary.slice(0,4).map(([k,label])=>
      <button key={k} type="button" data-total={k} onClick={()=>explain(k)}>
        <span><b>{metrics[k][0]}</b> {label}</span><span><strong>{fmt(m.values[k]!,exact?"full":2)}</strong> {m.unit}</span>
      </button>)}</div>
    <div ref={graph} tabIndex={-1}>
      <Plot model={m} owner={port.key} index={index} choose={choose} selection={returned?selection:null}
        exact={exact} go={go} key={JSON.stringify([selection?.series, selection?.positionId,selection?.metric,selection?.repeat])}/>
    </div>
    <div className="v6-row">
      <div className="v6-buttons">
        <button type="button" onClick={()=>reveal(formulas.current)}>Все показатели · {m.fields.length}</button>
        <button type="button" onClick={()=>reveal(u.current)}>Неопределённость U</button>
        <button type="button" aria-pressed={exact} onClick={()=>precision(!exact)}>Полная точность</button>
      </div>
      <button type="button" className="v6-link" onClick={()=>go(target("T06"))}>К измерениям →</button>
    </div>
    <Statuses port={port} active/>
    <details className="v6-card" ref={formulas} tabIndex={-1}>
      <summary>Формулы и промежуточные вычисления</summary>
      <div className="v6-metrics">{m.fields.map(k=>
        <button type="button" key={k} data-field-key={k} aria-pressed={k===field} onClick={()=>change(k)}>
          <b>{metrics[k][0]}</b> {fmt(m.values[k]!,exact?"full":6)} {m.unit}</button>)}</div>
      <Worked model={m} index={index} choose={choose} field={field} change={change} exact={exact}/>
      <button type="button" onClick={()=>reveal(graph.current)}>↑ К графику и исходным отсчётам</button>
    </details>
    <details className="v6-card" data-area="uncertainty" ref={u} tabIndex={-1} open>
      <summary>Неопределённость U · {port.statuses.uncertainty.label}</summary>
      <Issues items={port.blocks.budget??[]} go={go}/>
      {!legacy && s.trial.plan.axisKind==="rotary" ?
        <p>Для угловой оси линейный метод неприменим. Внешнее заключение приводится отдельно.</p> :
        <p>Справочное приложение А редакции 2016 года не подтверждает процедуру 2006 года. Длина L требует своего основания.</p>}
      <button type="button" onClick={()=>edit(!legacy && s.trial.plan.axisKind==="rotary"?"external":"method")}>
        {!legacy && s.trial.plan.axisKind==="rotary"?"Открыть внешние оценки":"К выбору метода"} · раздел 4</button>
      <AssessmentView.Provider value={{edit,model:m,status:port.statuses.uncertainty.label}}>{assessment}</AssessmentView.Provider>
    </details>
    <details className="v6-card"><summary>Позиции, методика и ограничения</summary>
      {legacy ? <div className="v6-scroll" tabIndex={0}><PositionTables snapshot={s.snapshot}/><Method snapshot={s.snapshot}/></div> :
        <><p>{s.trial.plan.profileId} · {s.trial.plan.spec.frame} · положительное направление {s.trial.plan.spec.positive}.</p>
          {s.trial.plan.spec.unlimited && <p>Полный ход не ограничен. Расчёт участка не даёт основания для передачи U.</p>}
          {[...s.trial.plan.warnings,...s.trial.plan.notes].map((r,i)=><p key={i}>{r}</p>)}
          <div className="v6-scroll" tabIndex={0}><table><thead><tr>
            <th>Цель, {m.xUnit}</th><th>μ↓</th><th>μ↑</th><th>cᵢ</th><th>Bᵢ</th>{m.n===5 && <th>Rᵢ</th>}</tr></thead>
            <tbody>{s.math.positions.map((r,i)=><tr key={r.positionId}><th scope="row">
              <button type="button" onClick={()=>{choose(i);reveal(graph.current);}}>{m.targets[i]}</button></th>
              {[r.down.mean,r.up.mean,r.meanBoth,r.reversal,...(m.n===5?[r.repeatabilityBoth!]:[])].map((v,j)=>
                <td key={j}>{fmt(v,exact?"full":6)} {m.unit}</td>)}</tr>)}</tbody></table></div></>}
      <button type="button" onClick={()=>go(target("T03"))}>Условия испытания</button>
    </details>
    <div className="v6-card" data-area="document" ref={document} tabIndex={-1}>
      <div className="v6-row"><h3>Протокол испытания</h3><button type="button" onClick={()=>go(target("T04"))}>Проверить реквизиты</button></div>
      <p>{port.statuses.document.label} · официальная форма на согласовании. Бланк измерений не является протоколом.</p>
      {!blocked && preview===gate && <Contents model={m} port={port} go={go}/>}
      {legacy ? <>
        <p>В прежнем демонстрационном отчёте PR-C своя легенда и ограниченный набор полей. Бюджет U в него не входит.</p>
        <p>{caution(s.snapshot.record,port)}</p>
        {legacyReport != null && <button type="button" disabled={blocked}
          onClick={()=>send("legacyReport",()=>launch(gate))}>Открыть отчёт PR-C</button>}
        {!blocked && report===gate && <>
          <button type="button" className="v6-link" onClick={()=>{launch("");reveal(graph.current);}}>К результатам</button>
          {legacyReport}
        </>}
      </> : <p>{waiting}.</p>}
      <Issues items={port.blocks.issue??[]} go={go}/>
    </div>
    <Archive>{history}</Archive>
  </>;
}

export function ResultsPane(props: ResultsProps) {
  const {port,source,history}=props;
  const model=useMemo(()=>source && source.kind===port.branch && port.plan!=="stale" && port.plan!=="proposed"
    ? project(source) : null,[source,port.branch,port.plan,port.stamp]);
  const {go,notice}=usePort(port);
  return <section className="vsz06-results" aria-label="Оценка результатов">
    <div><div className="v6-kicker">Раздел 07</div><h1>Оценка результатов</h1></div>
    {model ? <Active {...props} model={model} key={JSON.stringify([port.key,model.runId])}/> : <>
      <div className="v6-card"><h3>Нет актуального результата</h3>
        <p>{port.statuses.calculation.reasons.join(" ") || "Проверьте план и пересчитайте ось после заполнения измерений."}</p>
        <Issues items={port.blocks.run??[]} go={go}/>{notice}
        <button type="button" className="v6-primary" onClick={()=>go(target(port.plan==="empty" || port.plan==="stale" || port.plan==="proposed"?"T05":"T06"))}>
          {port.plan==="accepted" || port.plan==="saved"?"К измерениям":"Проверить план"}</button>
      </div>
      <Statuses port={port} active={false}/><Archive>{history}</Archive>
    </>}
  </section>;
}
