import { useRef, useState } from "react";
import type { AxisField } from "../../core/aggregate";
import { documentReadiness } from "../../reporting/readiness";
import { arrow, fmt, groups, metrics, order, type PanelProps } from "./data";
import { Chart } from "./Chart";
import { Explain } from "./Explain";
import "./results.css";

const screens = ["Показатели", "Графики", "Разбор расчёта", "Неопределённость"];

export function ResultsPanel(props: PanelProps) {
  // The host owns freshness, history and report actions. Reset visual state for a different run.
  return <Panel {...props} key={JSON.stringify([props.snapshot.runKey.trialId, props.snapshot.runKey.runId,
    props.snapshot.runKey.inputDigest])} />;
}

function Panel(props: PanelProps) {
  const { snapshot: s, selected } = props;
  const row = s.rows.find(r => r.stats.positionId === selected) ?? s.rows[0];
  const [screen, set] = useState(0);
  const [field, change] = useState<AxisField>("A");
  const [exact, precision] = useState(false);
  const [repeat, changeRepeat] = useState(1);
  const [expanded, toggle] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const doc = documentReadiness(s.record);
  const dirs = order(s);
  function show(n: number) {
    set(n);
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView?.({ block: "start" });
  }
  function metric(key: AxisField) {
    const value = fmt(s.result.axis[key], exact ? "full" : 2);
    return <button type="button" className="g8-value" data-metric={key}
      aria-label={metrics[key][0] + " · " + metrics[key][1] + " · " + value + " мкм. Показать расчёт"}
      onClick={() => { change(key); show(2); }}>{value}</button>;
  }
  return <section className="g8" aria-label="Результаты расчёта">
    <div className="g8-status">
      <span><b>Расчёт</b> · Выполнен</span>
      <span><b>Метод</b> · {s.assessment.applicability}</span>
      <span><b>Реквизиты</b> · {doc.filled}/4</span>
      <span><b>Неопределённость</b> · Не оценена</span>
    </div>
    <div className="g8-row">
      <div className="g8-tabs" role="group" aria-label="Представление результатов">
        {screens.map((name, i) => <button key={name} type="button" aria-pressed={screen === i}
          onClick={() => set(i)}>{name}</button>)}
      </div>
      {(screen === 0 || screen === 2) && <button type="button" className="g8-precision"
        aria-pressed={exact} onClick={() => precision(!exact)}>Полная точность</button>}
    </div>
    <div ref={panel} className="g8-stack" role="region" aria-label={screens[screen]} tabIndex={-1}>
      {screen === 0 && <div className="g8-grid">
        <div className="g8-card">
          <h3>Показатели оси {s.result.inputSnapshot.axis.name}</h3>
          <p className="g8-note">Выберите значение, чтобы открыть формулу и подстановку.</p>
          <div className={"g8-totals" + (expanded ? " g8-expanded" : "")}>
            <div className="g8-total g8-head">
              <span>Показатель, мкм</span>
              {dirs.map(d => <span className="g8-dir" key={d}>{arrow[d]}</span>)}<span>Оба</span>
            </div>
            {groups.map(([key, label, down, up]) => <div className="g8-total" key={key}>
              <div><b>{metrics[key][0]}</b><span>{label}</span></div>
              {dirs.map(d => {
                const k = d === "down" ? down : up;
                return <span className="g8-dir" key={d}>{k ? metric(k) : "—"}</span>;
              })}
              <span>{metric(key)}</span>
            </div>)}
          </div>
          <button type="button" className="g8-mobile" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
            {expanded ? "Скрыть направления" : "Значения по направлениям"}</button>
          <p className="g8-note">↓ Отрицательное направление · ↑ Положительное. Прочерк означает,
            что показатель определён только для пары направлений.</p>
          <button type="button" className="g8-action" onClick={() => show(1)}>Открыть графики →</button>
        </div>
        <Chart {...props} row={row} compact repeat={repeat} changeRepeat={changeRepeat}
          expand={() => show(1)} explain={() => show(2)} />
      </div>}
      {screen === 1 && <Chart {...props} row={row} repeat={repeat} changeRepeat={changeRepeat}
        expand={() => show(1)} explain={() => show(2)} />}
      {screen === 2 && <Explain {...props} row={row} field={field} change={change} exact={exact} />}
      {screen === 3 && <div className="g8-grid">
        <div className="g8-card">
          <h3>Данные для оценки</h3>
          <p>Для выбора составляющих нужны сведения о средстве измерений и калибровке,
            положении прибора и линии измерения, температурах и условиях среды.</p>
          <p>Запишите их в разделе 4. Сами по себе эти сведения не запускают оценку.</p>
        </div>
        <div className="g8-card">
          <h3>Расширенная неопределённость</h3>
          <strong className="g8-warning">U · Не оценена</strong>
          <p>Бюджет неопределённости в этом профиле не рассчитывается. Для всех 12 показателей
            значение U отсутствует. Границы ±2s описывают разброс подходов.</p>
        </div>
      </div>}
      {screen !== 0 && <button type="button" className="g8-link" onClick={() => show(0)}>← К показателям</button>}
    </div>
    <p className="g8-note">Демонстрационный расчёт · ГОСТ 27843-2006 · 5 подходов в каждом направлении.
      По этим данным нельзя установить причину отклонений или принять решение о допуске станка.</p>
    <details>
      <summary>Применимость метода и сведения для отчёта</summary>
      <p>{s.assessment.applicability}. {s.assessment.reasons.join(" ")}</p>
      <p>{doc.summary}. {doc.missing.map(m => m.hint).join(". ")}</p>
      <p>Реквизиты нужны для предварительного документа. Условия испытания проверяются отдельно.</p>
    </details>
  </section>;
}
