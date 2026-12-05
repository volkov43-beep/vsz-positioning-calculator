import { legacyReportVersion } from "../reporting/outputVersion";
import { documentReadiness } from "../reporting/readiness";
import logo from "./assets/vsz-round.webp?inline";
import type { ReportSnapshot } from "../reporting/snapshot";
import { fields, groups, type Group } from "./reportFields";
import { fieldValue, relevant, type TrialRecord, type ViewOptions } from "./reportRecord";
import { PlanRecordInfo } from "./ReportMetadata";
import { Totals, PositionTables, PlanCoordinates } from "./EngineeringTables";
import { Plot } from "./ReportPlot";
import { travelEntry, warning } from "./model";

export function ViewSettings({
  record,
  change,
}: {
  record: TrialRecord;
  change: (key: keyof ViewOptions, enabled: boolean) => void;
}) {
  return (
    <details className="eng-settings">
      <summary>Настройки таблиц и графиков</summary>
      {(
        [
          ["showObservations", "Показывать исходные точки"],
          ["showMeanBoth", "Показывать двустороннее среднее"],
          ["downFirst", "Сначала строки отрицательного направления ↓"],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={record.presentation[key]}
            onChange={(e) => change(key, e.target.checked)}
          />
          {label}
        </label>
      ))}
    </details>
  );
}

function completeness(snapshot: ReportSnapshot) {
  if (snapshot.outputVersion === legacyReportVersion) {
    const { completeness, filled, total } = snapshot.assessment;
    return `${completeness} · ${filled} из ${total}`;
  }
  const { ready, summary } = documentReadiness(snapshot.record);
  return ready ? summary : "Реквизиты неполные · " + summary;
}

export function Method({ snapshot: s }: { snapshot: ReportSnapshot }) {
  return (
    <section className="panel eng-panel">
      <h2>Метод и ограничения</h2>
      <dl className="facts">
        <div>
          <dt>Метод оценки s</dt>
          <dd>{s.runKey.sdMethod} · Proposed</dd>
        </div>
        <div>
          <dt>Единицы</dt>
          <dd>
            Координаты в мм, отклонения и итоги в мкм, дисперсия в мкм². μ — среднее направления, ν — двустороннее среднее, границы μ ± 2s. У каждого первичного наблюдения
            указана его исходная единица.
          </dd>
        </div>
        <div>
          <dt>Представление чисел</dt>
          <dd>
            Кратчайшая десятичная запись, воспроизводящая результат binary64. В таблицах используется запятая.
            Число знаков не определяет точность прибора.
          </dd>
        </div>
        <div>
          <dt>Численная политика</dt>
          <dd>
            {s.runKey.numericalPolicyVersion} · Proposed. Бюджет преобразования исходных чисел в binary64
            ожидает согласования.
          </dd>
        </div>
        <div>
          <dt>Применимость процедуры</dt>
          <dd>{s.assessment.applicability}</dd>
        </div>
        <div>
          <dt>Реквизиты</dt>
          <dd>
            {completeness(s)}
          </dd>
        </div>
      </dl>
      {s.assessment.reasons.length > 0 && (
        <ul>
          {s.assessment.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      <details>
        <summary>Сопоставление с приложением А ГОСТ 27843–2006</summary>
        <p>
          При независимой проверке таблицы А.1 четыре печатных итога разошлись с расчётом по опубликованным
          наблюдениям. Причина расхождений A↓, R, R↑ и R↓ остаётся открытой. В таблицах этого отчёта приведён
          результат текущего запуска. В исторической книге Excel выявлены отдельные дефекты формул.
        </p>
      </details>
    </section>
  );
}

function RecordSections({ snapshot: s }: { snapshot: ReportSnapshot }) {
  const answers: Record<string, string> = {
    yes: "Да",
    no: "Нет",
    unknown: "Не подтверждено",
    na: "Не применяется",
  };
  return (
    <section className="panel eng-panel">
      <h2>Паспорт и условия испытания</h2>
      {(Object.keys(groups) as Group[]).map((group) => (
        <details key={group}>
          <summary>{groups[group]}</summary>
          <dl className="facts">
            {fields
              .filter((f) => f.group === group && (s.outputVersion === legacyReportVersion || f.key !== "operator") && relevant(s.record, f))
              .map((f) => {
                const raw = fieldValue(s.record, f);
                return (
                  <div key={f.key}>
                    <dt>{f.label}</dt>
                    <dd>{f.kind === "fact" ? (answers[raw] ?? raw) : raw.trim() ? raw : "Не указано"}</dd>
                  </div>
                );
              })}
          </dl>
          {group === "environment" && (
            <>
              <h3>Температура по точкам</h3>
              {s.record.conditions.temperatures.length ? (
                <dl className="facts">
                  {s.record.conditions.temperatures.map((p, i) => (
                    <div key={p.id}>
                      <dt>
                        {i + 1}. {p.location || "Место не указано"}
                      </dt>
                      <dd>
                        Начало {p.start ? p.start + " °C" : "не указано"} · конец {p.end ? p.end + " °C" : "не указано"}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>Точки температуры не указаны.</p>
              )}
            </>
          )}
        </details>
      ))}
    </section>
  );
}

export function Report({ snapshot: s }: { snapshot: ReportSnapshot }) {
  const legacy = s.outputVersion === legacyReportVersion;
  const { record, result } = s,
    { axis } = result.inputSnapshot;
  return (
    <article
      className="eng-report"
      data-report-id={s.reportId}
      data-record-revision={record.recordRevision}
      data-run={s.runKey.runId}
    >
      <section className="panel eng-panel">
        <p className="paper-brand"><img src={logo} alt="" width="36" height="36" />ВСЗ · Вятский станкостроительный завод · ГОСТ 27843–2006</p>
        <h2>Предварительный расчётный отчёт</h2>
        <p className="eng-report-title">{legacy ? record.reportMeta.title || "Испытание оси " + axis.name : record.reportMeta.title?.trim() || "Название испытания не указано"}</p>
        <dl className="facts">
          {legacy ? <><div>
            <dt>Испытание</dt>
            <dd>
              {record.reportMeta.number || "Номер не указан"} · {record.reportMeta.date || "Дата не указана"}
            </dd>
          </div>
          <div>
            <dt>Исполнитель</dt>
            <dd>{record.reportMeta.operator || "Не указан"}</dd>
          </div>
          <div>
            <dt>Станок</dt>
            <dd>{record.machine.name || "Не указан"}</dd>
          </div></> : <>
            <div><dt>Дата испытания</dt><dd>{record.reportMeta.date || "Не указано"}</dd></div>
            <div><dt>Модель станка</dt><dd>{record.machine.model?.trim() ? record.machine.model : "Не указано"}</dd></div>
            <div><dt>Заводской номер</dt><dd>{record.machine.serial?.trim() ? record.machine.serial : "Не указано"}</dd></div>
            <div><dt>Инвентарный номер</dt><dd>{record.machine.inventory?.trim() ? record.machine.inventory : "Не указано"}</dd></div>
          </>}
          <div>
            <dt>Ось / полный ход</dt>
            <dd>
              {axis.name} / {travelEntry(axis.fullTravelMm).label}
            </dd>
          </div>
          <div>
            <dt>Измерения</dt>
            <dd>
              {result.positionCount} позиций · {result.observationCount} наблюдений
            </dd>
          </div>
          <div><dt>Сформирован, UTC</dt><dd>{s.generatedAt}</dd></div>
          <div>
            <dt>Происхождение</dt>
            <dd>
              {s.origin.kind === "synthetic" ? "Синтетические данные · " + s.origin.sourceId : "Ручной ввод"}
            </dd>
          </div>
          <div>
            <dt>Применимость</dt>
            <dd>{s.assessment.applicability}</dd>
          </div>
          <div>
            <dt>Полнота реквизитов</dt>
            <dd>
              {completeness(s)}
            </dd>
          </div>
        </dl>
        <p>{warning}</p>
      </section>
      <RecordSections snapshot={s} />
      <section className="panel eng-panel">
        <h2>Принятый план позиций</h2>
        <PlanRecordInfo plan={s.acceptedPlan ?? undefined} status={s.assessment.planStatus} />
        {!s.acceptedPlan && <p>Участок и условия реверса не подтверждены.</p>}
        <PlanCoordinates snapshot={s} />
      </section>
      <Totals snapshot={s} />
      <Plot snapshot={s} mode="both" />
      <Plot snapshot={s} mode="up" />
      <Plot snapshot={s} mode="down" />
      <PositionTables snapshot={s} />
      <Method snapshot={s} />
      <section className="panel eng-panel">
        <h2>Идентификаторы и версии расчёта</h2>
        <dl className="facts">
          {[
            ["ID отчёта", s.reportId],
            ["Сформирован, UTC", s.generatedAt],
            ["Испытание", s.runKey.trialId],
            ["Попытка расчёта", s.runKey.runId],
            ["Редакция записи", record.recordRevision],
            ["Редакция / SHA-256", s.runKey.inputRevision + " / " + s.runKey.inputDigest],
            ["Профиль", s.runKey.profileId + " · " + s.runKey.profileVersion],
            ["Алгоритм", s.runKey.algorithmVersion],
            ["Формат вывода", record.presentation.formatterVersion + " · Proposed"],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </article>
  );
}
