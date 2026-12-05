import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { trialFilename, type ExportScope, type VerifiedFile } from "../storage/exchange";
import { FileValidationError } from "../storage/validation";
import type { StoredPayload } from "../storage/file";
import type { IndexedTrialRepository, LocalTrial } from "../storage/indexedDb";
import { separateCopy } from "../storage/repository";
import type { LocalSession } from "./localSession";
import { downloadTrial, processFile } from "./exchangeClient";
import { inspectFileTarget, sameFileTarget, type FileTarget } from "./fileTarget";
import { exportSummary, ExportFacts, ImportFacts } from "./FilePreview";
import { LocalDialog } from "./LocalTrials";

export interface FileOpening {
  payload: StoredPayload;
  generation: string | null;
  confirmed?: LocalTrial;
}
interface Props {
  local: LocalSession;
  database: IndexedTrialRepository;
  hasTrial: boolean;
  openingBlocked: boolean;
  saveCurrent(): Promise<boolean | null>;
  install(opening: FileOpening): void;
}
type Candidate = { name: string; file: VerifiedFile; target: FileTarget; version: number };
type ExportPreview = NonNullable<ReturnType<typeof exportSummary>>;
const delivered = "Файл испытания передан браузеру для скачивания";
const needsCopy = (target: FileTarget) => ["different", "deleted", "unreadable"].includes(target.kind);

export function TrialExchange({ local, database, hasTrial, openingBlocked, saveCurrent, install }: Props) {
  const saved = useSyncExternalStore(local.subscribe, local.getSnapshot);
  const [exporting, setExporting] = useState<ExportPreview | null>(null);
  const [scope, setScope] = useState<ExportScope>("history");
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [decision, setDecision] = useState(false);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [diagnostic, setDiagnostic] = useState("");
  const [message, setMessage] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);

  function begin(label: string) {
    if (job.current) return null;
    const op = new AbortController();
    job.current = op;
    setWorking(label); setError(""); setMessage("");
    return op;
  }
  function finish(op: AbortController) {
    if (job.current === op) { job.current = null; setWorking(""); }
  }
  function failure(e: unknown, op: AbortController) {
    if (op.signal.aborted) return;
    const raw = e instanceof Error ? e.message : "";
    const code = e instanceof FileValidationError ? e.code : raw.split(" · ")[0];
    const explanations: Record<string, string> = {
      FILE_STRUCTURE: "Файл содержит неполные или несовместимые данные.",
      FILE_INTEGRITY: "Контрольная сумма не совпадает. Выберите исходную копию файла.",
      FILE_VERSION: "Версия файла не поддерживается этой сборкой.",
      FILE_RESOURCE_LIMIT: "Файл превышает допустимый размер или объём данных.",
      DIGEST_UNAVAILABLE: "Браузеру не удалось проверить контрольную сумму.",
      SAVE_CONFLICT: "Запись в каталоге изменилась. Проверьте сохранённую версию.",
      SAVE_FAILED: "Браузеру не удалось завершить операцию с файлом.",
    };
    const detail = explanations[code] ?? (/^[А-ЯЁ]/.test(raw) ? raw : "Не удалось обработать файл испытания.");
    setDiagnostic(e instanceof FileValidationError ? e.code + " · " + raw : raw);
    setError(detail + " Текущие данные остаются в этой вкладке.");
  }
  function cancel() {
    job.current?.abort();
    job.current = null;
    setWorking(""); setError(""); setMessage("");
    if (exporting) setExporting(null);
    else { setSelecting(false); setCandidate(null); setDecision(false); }
  }
  function exportPreview() {
    if (job.current) return;
    setExporting(exportSummary(local)); setScope("history"); setError(""); setMessage("");
  }
  async function download() {
    const preview = exporting;
    if (!preview) return;
    const op = begin("Формирование файла…");
    if (!op) return;
    try {
      const source = await local.fileSources(scope, preview.version);
      const result = await processFile({ action: "write", source }, op.signal);
      if (op.signal.aborted) return;
      if (local.fileVersion !== preview.version || result.action !== "write")
        throw new Error("Редакция или история изменилась. Обновите предпросмотр перед скачиванием.");
      downloadTrial(result.blob, trialFilename(preview.request.inputs.axis.name, preview.request.inputRevision));
      setExporting(null); setMessage(delivered);
    } catch (e) { failure(e, op); }
    finally { finish(op); }
  }
  async function selectFile(file: File) {
    const op = begin("Проверка файла и расчётной истории…");
    if (!op) return;
    const version = local.fileVersion;
    setSelecting(true); setCandidate(null); setDecision(false);
    try {
      const result = await processFile({ action: "read", file }, op.signal);
      if (op.signal.aborted || result.action !== "read") return;
      const target = await inspectFileTarget(database, result.file);
      if (!op.signal.aborted) setCandidate({ name: file.name, file: result.file, target, version });
    } catch (e) { failure(e, op); }
    finally { finish(op); }
  }

  async function confirm(choice: "review" | "discard" | "save") {
    if (!candidate || openingBlocked || local.getSnapshot().state === "saving") return;
    const op = begin(choice === "save" ? "Сохранение текущего испытания…" : "Проверка редакций…");
    if (!op) return;
    try {
      const reviewed = candidate.version === local.fileVersion;
      let version = candidate.version;
      if (choice === "save" && reviewed) {
        // The naming dialog accepts one descriptive edit. Any other change still
        // invalidates the reviewed preview, including a run completing during a save.
        if (!local.filePreview()?.record.reportMeta.title?.trim()) version++;
        const result = await saveCurrent();
        if (result === null) { cancel(); return; }
        if (!result || local.getSnapshot().dirty)
          throw new Error(local.getSnapshot().error || "Текущая запись не сохранена.");
      }
      if (op.signal.aborted) return;
      const target = await inspectFileTarget(database, candidate.file);
      if (op.signal.aborted) return;
      if (version !== local.fileVersion || !sameFileTarget(target, candidate.target)) {
        setCandidate({ ...candidate, version: local.fileVersion, target }); setDecision(false);
        setMessage("Редакция в этой вкладке или в каталоге изменилась. Предпросмотр обновлён. Проверьте данные и подтвердите открытие.");
        return;
      }
      const current = local.getSnapshot();
      if (current.state === "saving") throw new Error("Идёт запись в каталог. Дождитесь её завершения и подтвердите открытие.");
      if (current.dirty && choice !== "discard") {
        setDecision(true);
        return;
      }
      const copy = needsCopy(target);
      const payload = copy ? separateCopy(candidate.file.payload, { trialId: crypto.randomUUID(),
        recordRevision: crypto.randomUUID(), createdAt: new Date().toISOString() }) : candidate.file.payload;
      // No await between the guards above and installation. Local writes remain behind explicit save + CAS.
      install({ payload, confirmed: target.kind === "same" ? target.stored : undefined,
        generation: "generation" in target ? target.generation : null });
      setSelecting(false); setCandidate(null); setDecision(false);
      setMessage(copy ? "Открыта самостоятельная копия исходников. Для хранения в браузере сохраните испытание." :
        target.kind === "same" ? "Открыта существующая идентичная запись." :
        target.kind === "offline" ? "Файл открыт в памяти. Локальное хранилище недоступно." : "Файл испытания открыт в памяти.");
    } catch (e) { failure(e, op); }
    finally { finish(op); }
  }

  const exportStale = exporting && exporting.version !== local.fileVersion;
  const activeDialog = !!exporting || selecting;
  const feedback = <>{working && <p role="status">{working}</p>}{error && <p className="local-problem" role="alert">{error}</p>}
    {error && diagnostic && <details><summary>Служебные сведения</summary><code>{diagnostic}</code></details>}
    {message && <p role="status">{message}</p>}</>;
  const pending = decision ? local.pendingHistory() : null;
  return <section className="file-exchange" data-trial-action="" aria-label="Работа с файлами исходных данных">
    <h2>Работа с файлами исходных данных</h2>
    <p>Файл испытания позволяет восстановить измерения и продолжить работу в этом или другом браузере.</p>
    <div className="local-actions">
      <button type="button" disabled={openingBlocked} onClick={() => picker.current?.click()}>Открыть файл испытания</button>
      {hasTrial && <button type="button" disabled={openingBlocked} onClick={exportPreview}>Скачать файл испытания</button>}
      <input type="file" ref={picker} hidden accept=".vsz-trial.json,.json,application/json" aria-label="Выберите файл испытания"
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void selectFile(file); }}/>
    </div>
    {!activeDialog && feedback}
    {exporting ? <LocalDialog title="Скачать файл испытания" onCancel={cancel}>
      <ExportFacts file={exporting} scope={scope} saveState={saved.state} choose={setScope} disabled={!!working}/>
      {feedback}
      {exportStale && <p role="status">Рабочая редакция изменилась. Обновите предпросмотр.</p>}
      <div className="local-actions"><button onClick={cancel}>Отмена</button>
        {exportStale ? <button onClick={exportPreview} disabled={!!working}>Обновить предпросмотр</button> :
          <button className="primary" disabled={!!working} onClick={() => void download()}>Скачать файл испытания</button>}</div>
    </LocalDialog> : selecting && <LocalDialog title={decision ? "Сохранить текущие правки перед открытием?" : "Предпросмотр файла испытания"} onCancel={cancel}>
      {candidate && !decision && <ImportFacts name={candidate.name} file={candidate.file} target={candidate.target}/>}
      {decision && <p>У текущего испытания есть несохранённые изменения. Перед переходом их можно сохранить в этом браузере или скачать отдельным файлом.
        {pending && <> В открытой вкладке осталось сохранить расчётов: {pending.runs}, отчётных снимков: {pending.reports}, событий выдачи: {pending.issuances}.</>}</p>}
      {feedback}
      <div className="local-actions">
        <button onClick={cancel}>{decision ? "Остаться в испытании" : "Отмена"}</button>
        {candidate && (decision ? <>
          <button disabled={!!working} onClick={() => void confirm("save")}>Сохранить локально и продолжить</button>
          <button disabled={!!working} onClick={exportPreview}>Скачать файл текущего испытания</button>
          <button className="local-destructive" disabled={!!working} onClick={() => void confirm("discard")}>Отказаться от несохранённых правок и истории, открыть файл</button>
        </> : <button className="primary" disabled={!!working || saved.state === "saving"} onClick={() => void confirm("review")}>
          {needsCopy(candidate.target) ? "Открыть отдельную копию исходников" :
            candidate.target.kind === "same" ? "Открыть существующую запись" : "Открыть для редактирования"}
        </button>)}
      </div>
    </LocalDialog>}
  </section>;
}
