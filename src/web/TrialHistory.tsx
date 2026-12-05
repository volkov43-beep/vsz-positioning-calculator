import { useEffect, useId, useState } from "react";
import type { ReportSnapshot } from "../reporting/snapshot";
import { restoreReport, type StoredReport } from "../storage/reports";
import { restoreRunResult, type StoredRun } from "../storage/runs";
import { diagnosticAddress, directions, metrics } from "./model";
import { ReportView } from "./ReportView";
import { Report } from "./Results";
import "./history.css";

const attemptLabel = {
  "research-computed": "Расчёт выполнен",
  failed: "Расчёт завершён с ошибкой",
  notStarted: "Входные данные отклонены",
};

function When({ at }: { at?: string }) {
  if (!at) return <>Время не записано</>;
  return <time dateTime={at} title={at}>{new Date(at).toLocaleString("ru-RU")}</time>;
}

function SourceRows({ run }: { run: StoredRun }) {
  const positions = run.inputSnapshot.positions;
  const [selected, setSelected] = useState(positions[0]?.positionId);
  const position = positions.find(row => row.positionId === selected);
  if (!position) return <p>В снимке нет позиций.</p>;
  return (
    <section className="history-inputs" aria-label="Исходные строки попытки">
      <label>Позиция в снимке
        <select value={selected} onChange={event => setSelected(event.target.value)}>
          {positions.map(p => <option key={p.positionId} value={p.positionId}>{p.positionId}</option>)}
        </select>
      </label>
      <p>Координата, мм · <code>{position.targetMm || "пустая строка"}</code></p>
      <div className="history-directions">
        {directions.map(d => <div key={d}>
          <h4>{d === "up" ? "Направление ↑" : "Направление ↓"}</h4>
          <dl>{[...position.observations[d]].sort((a, b) => a.repeat - b.repeat).map(o =>
            <div key={o.repeat}>
              <dt>№{o.repeat}</dt>
              <dd><code>{o.raw === null ? "нет значения" : o.raw === "" ? "пустая строка" :
                o.raw.trim() ? o.raw : JSON.stringify(o.raw)}</code> {o.sourceUnit === "mm" ? "мм" : "мкм"}</dd>
            </div>)}</dl>
        </div>)}
      </div>
    </section>
  );
}

function SavedReport({ report, run }: { report: StoredReport; run: StoredRun }) {
  const [expanded, setExpanded] = useState(false);
  const [snapshot, setSnapshot] = useState<ReportSnapshot | null>(null);
  const [error, setError] = useState(false);
  const region = useId();
  useEffect(() => {
    if (!expanded) return;
    let active = true;
    setSnapshot(null);
    setError(false);
    async function read() {
      try {
        const restored = await restoreReport(report, restoreRunResult(run));
        if (active) setSnapshot(restored);
      } catch {
        if (active) setError(true);
      }
    }
    void read();
    return () => { active = false; };
  }, [expanded, report, run]);
  return (
    <section className="history-report-entry" aria-label="Зафиксированный отчёт">
      <p><strong>{report.reportSnapshot.record.reportMeta.number || "Расчётный отчёт"}</strong> · <When at={report.generatedAt}/></p>
      <details><summary>Служебные сведения снимка</summary><code>{report.reportId}</code></details>
      {report.issuances.length > 0 && <details><summary>Выдачи ({report.issuances.length})</summary>
        <ul>{report.issuances.map(issue => <li key={issue.eventId} data-event-id={issue.eventId}>
          <When at={issue.at}/> · {issue.action === "pdf-handed-to-browser" ? "PDF передан браузеру" : "Запрошена печать"}
          {issue.source === "historical" && " · из истории"}
        </li>)}</ul>
      </details>}
      <button aria-expanded={expanded} aria-controls={region} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Закрыть исторический отчёт" : "Открыть исторический отчёт"}
      </button>
      <div id={region} hidden={!expanded}>
        {expanded && <section className="historical-report" aria-label="Исторический отчёт">
          <h3>Исторический отчёт</h3>
          {error ? <p role="alert">Не удалось открыть снимок этой редакции.</p> :
            snapshot ? <ReportView><Report snapshot={snapshot}/></ReportView> : <p role="status">Открываем снимок…</p>}
        </section>}
      </div>
    </section>
  );
}

function HistoryRun({ run, reports, at }: { run: StoredRun; reports: StoredReport[]; at?: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="history-run" data-run-id={run.runId} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>Редакция {run.inputRevision} · {attemptLabel[run.state]} · <When at={at}/> · Отчётов {reports.length}</summary>
      {expanded && <>
        <details><summary>Служебные сведения расчёта</summary><dl className="facts history-details">
          <div><dt>Попытка (runId)</dt><dd><code>{run.runId}</code></dd></div>
          <div><dt>Метод и профиль</dt><dd>{run.sdMethod} · Proposed · {run.profileId}, версия {run.profileVersion}</dd></div>
          <div><dt>Версии расчёта</dt><dd>{run.algorithmVersion} · {run.numericalPolicyVersion}</dd></div>
          <div><dt>SHA-256 входов</dt><dd><code>{run.inputDigest}</code></dd></div>
          <div><dt>Происхождение</dt><dd>{run.origin.kind === "synthetic" ? "Синтетические данные · " + run.origin.sourceId : "Ручной ввод"}</dd></div>
        </dl></details>
        {run.state === "research-computed" ?
          <section aria-label="Исторические характеристики оси">
            <h3>Исторические характеристики оси, мкм</h3>
            <dl className="history-metrics">{metrics.map(([field, symbol, label]) =>
              <div key={field}><dt title={label}>{symbol}</dt>
                <dd><data data-history-metric={field} value={run.axis[field]}>{run.axis[field].replace(".", ",")}</data></dd>
              </div>)}</dl>
          </section> :
          run.errors.map(issue => <div className="error" key={issue.diagnosticId}>
            <strong>{issue.message}</strong><p>{diagnosticAddress(issue.field)}</p><p>{issue.action}</p><details><summary>Служебные сведения</summary>{issue.code}</details>
          </div>)}
        <details><summary>Исходные наблюдения попытки</summary><SourceRows run={run}/></details>
        {reports.map(report => <SavedReport key={report.reportId} report={report} run={run}/>)}
      </>}
    </details>
  );
}

export function TrialHistory({ runs, reports, runDates = {} }: {
  runs: readonly StoredRun[]; reports: readonly StoredReport[]; runDates?: Readonly<Record<string, string>>;
}) {
  const [expanded, setExpanded] = useState(false);
  const linked = new Map<string, StoredReport[]>();
  if (expanded) {
    for (const report of reports) {
      const group = linked.get(report.runId);
      if (group) group.push(report);
      else linked.set(report.runId, [report]);
    }
  }
  return (
    <details className="panel trial-history" onToggle={event => {
      if (event.target === event.currentTarget) setExpanded(event.currentTarget.open);
    }}>
      <summary><strong>История расчётов и отчётов</strong> · Попыток {runs.length} · Отчётов {reports.length}</summary>
      {expanded && (runs.length === 0 ? <p>Завершённых попыток пока нет.</p> : <>
        <p>Исторические записи доступны для просмотра. Для текущего результата запустите расчёт открытого испытания.</p>
        {[...runs].reverse().map(run => <HistoryRun key={run.runId} run={run} reports={linked.get(run.runId) ?? []} at={Object.hasOwn(runDates, run.runId) ? runDates[run.runId] : undefined}/>)}
      </>)}
    </details>
  );
}
