import { documentReadiness, incompleteReportMessage, type RequiredField } from "../reporting/readiness";
import type { TrialRecord } from "./reportRecord";

const statuses = { present: "Указано", missing: "Не указано", invalid: "Проверьте дату" };

export function ReportReadiness({ record, edit }: { record: TrialRecord; edit?: (field: RequiredField) => void }) {
  const { groups, summary } = documentReadiness(record);
  const first = groups.find(group => group.status !== "present");
  return <section className="panel report-readiness paper-controls" aria-labelledby="report-readiness">
    <div className="section-title"><h2 id="report-readiness">Готовность отчёта</h2></div>
    <p>{summary}.</p>
    <ul>{groups.map(group => <li key={group.field} data-status={group.status}>
      <span>{group.label}</span><strong>{statuses[group.status]}</strong>
    </li>)}</ul>
    {first && edit && <><p>{incompleteReportMessage}.</p>
      <button onClick={() => edit(first.field)}>Заполнить недостающие сведения</button></>}
  </section>;
}
