import type { ReactNode } from "react";
import type { ExportScope, VerifiedFile } from "../storage/exchange";
import { countEntered } from "../storage/trial";
import type { SaveState } from "../storage/repository";
import type { LocalSession } from "./localSession";
import { stateLabel } from "./LocalTrials";
import type { FileTarget } from "./fileTarget";
import { TrialHistory } from "./TrialHistory";

type Preview = NonNullable<ReturnType<LocalSession["filePreview"]>>;
export function exportSummary(local: LocalSession) {
  const preview = local.filePreview();
  return preview && { ...preview, entered: countEntered(preview.request.inputs) };
}
function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div><dt>{name}</dt><dd>{children}</dd></div>;
}
function FileDiagnostics({ id, revision, filename }: { id: string; revision: string; filename?: string }) {
  return <details><summary>Служебные сведения файла</summary><dl className="local-facts">
    {filename && <Fact name="Имя файла">{filename}</Fact>}
    <Fact name="Формат">vsz-trial 1.0 · UTF-8</Fact>
    <Fact name="trialId"><code>{id}</code></Fact>
    <Fact name="recordRevision"><code>{revision}</code></Fact>
  </dl></details>;
}
function originText(origin: Preview["request"]["origin"]) {
  return origin.kind === "synthetic" ? "Синтетические данные · " + origin.sourceId : "Ручной ввод";
}

export function ExportFacts({ file, scope, saveState, choose, disabled }: {
  file: Preview & { entered: number }; scope: ExportScope; saveState: SaveState; choose(value: ExportScope): void; disabled: boolean;
}) {
  const { request, record, entered } = file;
  return <>
    <p>Файл содержит редактируемые данные для восстановления и продолжения работы. «Сохранить испытание» записывает испытание в каталог этого браузера. Для передачи результатов в виде документа выберите «Скачать отчёт PDF».</p>
    <fieldset className="file-modes" disabled={disabled}><legend>Состав файла</legend>
      <label><input type="radio" name="file-scope" checked={scope === "history"} onChange={() => choose("history")}/> Испытание с историей</label>
      <label><input type="radio" name="file-scope" checked={scope === "sources"} onChange={() => choose("sources")}/> Только исходные данные</label>
    </fieldset>
    <dl className="local-facts">
      <Fact name="Испытание">{record.reportMeta.title?.trim() || "Без названия"}</Fact>
      <Fact name="Редакция входов">{request.inputRevision}</Fact>
      <Fact name="Локальная запись">{stateLabel[saveState]}</Fact>
      <Fact name="Ось">{request.inputs.axis.name || "Не указана"}</Fact>
      <Fact name="Позиции">{request.inputs.positions.length}</Fact>
      <Fact name="Наблюдения">{entered} введено из {request.inputs.positions.length * 10}</Fact>
      <Fact name="Включено в историю">Расчётов {scope === "history" ? file.runCount : 0}, отчётов {scope === "history" ? file.reportCount : 0}</Fact>
      <Fact name="Происхождение">{originText(request.origin)}</Fact>
    </dl>
    <FileDiagnostics id={request.trialId} revision={record.recordRevision}/>
    <p>Файл содержит введённые измерения и реквизиты. Передавайте его только тем, кому разрешён доступ к этим данным.</p>
  </>;
}

export function ImportFacts({ file, name, target }: { file: VerifiedFile; name: string; target: FileTarget }) {
  const { trial, runs, reports } = file.payload;
  return <>
    <p><b>{name.replace(/(?:\.vsz-trial)?\.json$/i, "") || "Файл испытания"}</b></p>
    <p className="file-integrity">Контрольная сумма совпадает</p>
    <dl className="local-facts">
      <Fact name="Испытание">{trial.reportMeta.title?.trim() || "Без названия"}</Fact>
      <Fact name="Редакция входов">{trial.inputRevision}</Fact>
      <Fact name="Станок">{trial.machine.model || trial.machine.name || trial.machine.inventory || trial.machine.serial || "Не указан"}</Fact>
      <Fact name="Ось">{trial.inputs.axis.name || "Не указана"}</Fact>
      <Fact name="Позиции">{trial.inputs.positions.length} · корректных координат {file.counts.coordinates}</Fact>
      <Fact name="Наблюдения">{file.counts.entered} введено из {trial.inputs.positions.length * 10} · корректных чисел {file.counts.valid}</Fact>
      <Fact name="История файла">Расчётов {runs.length}, отчётов {reports.length}</Fact>
      <Fact name="Происхождение">{originText(trial.origin)}</Fact>
      <Fact name="Применимость">{file.applicability}</Fact>
    </dl>
    <FileDiagnostics id={trial.trialId} revision={trial.recordRevision} filename={name}/>
    {file.reasons.length > 0 && <details><summary>Ограничения испытания</summary><ul>{file.reasons.map(r => <li key={r}>{r}</li>)}</ul></details>}
    <p>Демонстрационный режим. Импортированная история доступна для просмотра. Для текущего отчёта потребуется новый расчёт.</p>
    {target.kind === "new" && <p>В каталоге пока нет этого испытания. Запись откроется в памяти. Для её хранения в этом браузере выберите «Сохранить испытание».</p>}
    {target.kind === "same" && <p>В каталоге есть идентичные исходники и история. Откроется существующая запись.</p>}
    {target.kind === "different" && <div className="file-conflict"><strong>Версии испытания расходятся</strong>
      <p>В каталоге — редакция входов {target.stored.payload.trial.inputRevision},
        расчётов {target.stored.payload.runs.length}, отчётов {target.stored.payload.reports.length}.</p>
      {target.stored.payload.trial.recordRevision === trial.recordRevision && <p>Идентификаторы редакции совпали, но состав данных или истории различается.</p>}</div>}
    {target.kind === "deleted" && <p className="file-conflict">Это испытание ранее удалено из локального каталога.</p>}
    {target.kind === "offline" && <p className="file-conflict">Локальное хранилище недоступно. Открытие возможно в памяти. Для сохранения правок скачайте файл испытания.</p>}
    {target.kind === "unreadable" && <p className="file-conflict">Не удалось проверить локальную запись. Существующая запись останется в каталоге.</p>}
    {(target.kind === "different" || target.kind === "deleted" || target.kind === "unreadable") &&
      <p>В отдельную копию войдут измерения, реквизиты и рабочие параметры. У копии будет своя история расчётов. Принятый план, его квитанция и прежняя история доступны в исходном файле.</p>}
    {runs.length > 0 && <TrialHistory runs={runs} reports={reports}/>}
  </>;
}
