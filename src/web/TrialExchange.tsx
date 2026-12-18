import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { trialFilename, type ExportScope, type VerifiedFile } from "../storage/exchange";
import type { ExcelPreview } from "../excel/workbook";
import { validatePayload, type StoredPayload } from "../storage/file";
import type { IndexedTrialRepository, LocalTrial } from "../storage/indexedDb";
import { separateCopy } from "../storage/repository";
import type { LocalSession } from "./localSession";
import { downloadTrial, processFile } from "./exchangeClient";
import { inspectFileTarget, sameFileTarget, type FileTarget } from "./fileTarget";
import { exportSummary, ExportFacts, ImportFacts, TargetFacts, WorkbookFacts } from "./FilePreview";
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
  unfinished(): string;
  editVersion(): number;
  saveCurrent(): Promise<boolean | null>;
  install(opening: FileOpening): void;
}
type ImportSource = { type: "json"; recovery?: boolean; file: VerifiedFile } | { type: "excel"; preview: ExcelPreview };
type Candidate = { blob: File; source: ImportSource; target: FileTarget | null; version: number };
type ExportPreview = NonNullable<ReturnType<typeof exportSummary>>;
type Download =
  | { kind: "template"; version: number; trial: ExportPreview | null }
  | { kind: "trial" | "json"; version: number; trial: ExportPreview };
const needsCopy = (target: FileTarget | null) => target && ["different", "deleted", "unreadable"].includes(target.kind);
const changed = "Редакция или история изменилась. Обновите предпросмотр перед скачиванием.";

export function TrialExchange({ local, database, hasTrial, openingBlocked, unfinished, editVersion, saveCurrent, install }: Props) {
  const saved = useSyncExternalStore(local.subscribe, local.getSnapshot);
  const [exporting, setExporting] = useState<Download | null>(null);
  const [scope, setScope] = useState<ExportScope>("history");
  const [planned, setPlanned] = useState(false);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [selected, setSelected] = useState<File | null>(null);
  const [decision, setDecision] = useState(false);
  const [consent, setConsent] = useState("");
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController | null>(null);
  const openedAt = useRef(editVersion());
  const blocked = useRef(openingBlocked);
  blocked.current = openingBlocked;
  useEffect(() => () => job.current?.abort(), []);

  async function operate(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (job.current) return;
    const op = new AbortController();
    job.current = op;
    setWorking(label);
    setError("");
    setMessage("");
    try {
      await action(op.signal);
    } catch (e) {
      if (!op.signal.aborted) {
        const detail = e instanceof Error ? e.message.replace(/^[A-Z_]+ · /, "") : "Ошибка обработки файла.";
        const fullLimit =
          e instanceof Error &&
          e.message.startsWith("FILE_RESOURCE_LIMIT") &&
          exporting?.kind === "trial" &&
          scope === "history";
        setError(
          (fullLimit ? "Полное испытание превышает допустимый объём книги. Можно выбрать «Только исходные данные». " : "") +
            detail + (e instanceof Error && e.message.startsWith("FILE_VERSION") && exporting
              ? " Выберите «Скачать полную резервную копию» в разделе файлов." : "") +
            " Текущая работа остаётся открытой.",
        );
      }
    } finally {
      if (job.current === op) {
        job.current = null;
        setWorking("");
      }
    }
  }
  function cancel() {
    job.current?.abort();
    job.current = null;
    setWorking("");
    setError("");
    setMessage("");
    if (exporting) setExporting(null);
    else {
      setSelected(null);
      setCandidate(null);
      setDecision(false);
      setConsent("");
    }
  }
  function ready() {
    const issue = unfinished();
    if (issue || openedAt.current !== editVersion()) {
      setError(issue || "Правки изменились. Закройте и заново откройте файлы испытания.");
      return false;
    }
    return !blocked.current;
  }
  function exportPreview(kind: Download["kind"], refresh = false) {
    if (job.current || !ready()) return;
    const trial = exportSummary(local),
      version = local.fileVersion;
    if (kind !== "template" && !trial) return;
    if (kind !== "template" && local.uncertainty) {
      setError("JSON и Excel v1 не сохраняют бюджет U и историю. Скачайте полную резервную копию.");
      return;
    }
    if (kind === "template" && trial?.record.protocol?.entryMode === "achieved") {
      setError("Шаблон Excel v1 предназначен для отклонений. Скачайте горизонтальный бланк на вкладке «Целевые позиции».");
      return;
    }
    const preview: Download = kind === "template" ? { kind, version, trial } : { kind, version, trial: trial! };
    setExporting(preview);
    setError("");
    setMessage("");
    if (!refresh) {
      setScope("history");
      setPlanned(!!trial?.planning.accepted);
    }
    if (kind === "template" && !trial?.planning.accepted && !refresh) download(preview, false);
  }
  function backup() {
    if (!ready()) return;
    const version = local.fileVersion;
    void operate("Проверка полной копии и истории…", async signal => {
      const source = await local.fileSources("history", version);
      const result = await processFile({ action: "backup", source }, signal);
      signal.throwIfAborted();
      if (result.action !== "write" || version !== local.fileVersion || !ready()) throw Error(changed);
      const req = source.sources.request;
      downloadTrial(result.blob, trialFilename(req.inputs.axis.name, req.inputRevision)
        .replace(".vsz-trial.json", ".vsz-local-recovery.json"));
      setMessage("Полная резервная копия одного испытания проверена и передана браузеру.");
    });
  }
  function download(preview: Download, byPlan: boolean) {
    void operate(preview.kind === "json" ? "Формирование JSON…" : "Формирование книги Excel…", async (signal) => {
      if (!ready() || preview.version !== local.fileVersion) throw Error(changed);
      const source =
        preview.kind !== "template" || byPlan
          ? await local.fileSources(preview.kind !== "template" ? scope : "sources", preview.version)
          : null;
      signal.throwIfAborted();
      const result = await processFile(
        preview.kind === "template"
          ? { action: "template", source: byPlan ? source?.sources : undefined }
          : preview.kind === "json" ? { action: "json", source: source! } : { action: "write", source: source!, scope },
        signal,
      );
      signal.throwIfAborted();
      if (result.action !== "write" || preview.version !== local.fileVersion || !ready()) throw Error(changed);
      const request = preview.trial?.request;
      const name =
        preview.kind === "json" && request ? trialFilename(request.inputs.axis.name, request.inputRevision) :
        preview.kind === "trial" && request
          ? trialFilename(request.inputs.axis.name, request.inputRevision).replace(".vsz-trial.json", ".xlsx")
          : byPlan
            ? "VSZ_Шаблон_по_плану.xlsx"
            : "VSZ_Шаблон_испытания.xlsx";
      downloadTrial(result.blob, name);
      setExporting(null);
      setMessage(preview.kind === "json" ? "Файл JSON передан браузеру." : "Книга Excel передана браузеру для скачивания.");
    });
  }
  function selectFile(blob: File) {
    if (job.current || !ready()) return;
    setSelected(blob);
    setCandidate(null);
    setConsent("");
    setDecision(false);
    const version = local.fileVersion;
    void operate("Проверка файла и расчётной истории…", async (signal) => {
      const result = await processFile({ action: "read", file: blob }, signal);
      signal.throwIfAborted();
      if (result.action !== "read" && result.action !== "preview") throw Error("Не удалось прочитать файл.");
      const identity = result.action === "read" ? result.file : result.preview.identity;
      const target = identity ? await inspectFileTarget(database, identity) : null;
      signal.throwIfAborted();
      if (!ready()) return;
      setCandidate({
        blob,
        version,
        target,
        source: result.action === "read" ? { type: "json", recovery: result.recovery, file: result.file } : { type: "excel", preview: result.preview },
      });
    });
  }
  function confirm(choice: "review" | "discard" | "save") {
    if (!candidate || !ready() || saved.state === "saving") return;
    const { source, blob } = candidate;
    const preview = source.type === "excel" ? source.preview : null;
    if (preview?.physicalReview && consent !== preview.token) return;
    void operate(choice === "save" ? "Сохранение текущего испытания…" : "Проверка редакций…", async (signal) => {
      let version = candidate.version;
      if (version === local.fileVersion && choice === "save") {
        if (!local.filePreview()?.record.reportMeta.title?.trim()) version++;
        const success = await saveCurrent();
        signal.throwIfAborted();
        if (success === null) {
          cancel();
          return;
        }
        if (!success || local.getSnapshot().dirty)
          throw Error(local.getSnapshot().error || "Текущее испытание не сохранено.");
      }
      function refresh(target: FileTarget | null) {
        setCandidate({ ...candidate!, version: local.fileVersion, target });
        setDecision(false);
        setConsent("");
        setMessage(
          "Редакция в этой вкладке или в каталоге изменилась. Проверьте обновлённый предпросмотр и подтвердите открытие.",
        );
      }
      const identity = source.type === "json" ? source.file : source.preview.identity;
      const target = identity ? await inspectFileTarget(database, identity) : null;
      signal.throwIfAborted();
      if (version !== local.fileVersion || (target && candidate.target && !sameFileTarget(target, candidate.target))) {
        refresh(target);
        return;
      }
      if (local.getSnapshot().dirty && choice !== "discard") {
        setDecision(true);
        return;
      }

      let payload: StoredPayload, digest: string;
      if (source.type === "excel") {
        const p = source.preview;
        const result = await processFile(
          {
            action: "prepare",
            file: blob,
            decision:
              p.state === "unchanged"
                ? { action: "restore", token: p.token }
                : { action: "new-draft", token: p.token, observationsBelongHere: consent === p.token ? true : undefined },
          },
          signal,
        );
        if (result.action !== "prepare") throw Error("Не удалось подготовить исходники.");
        ({ payload, digest } = result);
      } else {
        ({ payload, digest } = source.file);
        // Structured clone from the worker removes Object.freeze. Rebuild trusted
        // current evaluations from the raw trial in the receiving realm too.
        if (payload.uncertainty) payload=await validatePayload(payload);
        signal.throwIfAborted();
      }
      signal.throwIfAborted();
      const finalTarget = await inspectFileTarget(database, { payload, digest });
      signal.throwIfAborted();
      if (version !== local.fileVersion || (target && !sameFileTarget(target, finalTarget))) {
        refresh(target ? finalTarget : null);
        return;
      }
      if (!target && !["new", "offline"].includes(finalTarget.kind))
        throw Error("Не удалось проверить свободную запись для нового черновика. Повторите открытие.");
      if (!ready() || local.getSnapshot().state === "saving")
        throw Error("Завершите текущую операцию и подтвердите открытие ещё раз.");
      if (local.getSnapshot().dirty && choice !== "discard") {
        setDecision(true);
        return;
      }
      // A recovery retains its original identifiers, plan and complete history. A
      // divergent catalogue head cannot be overwritten by openFile (create-only CAS).
      const recovery = source.type === "json" && source.recovery;
      const copy = !recovery && needsCopy(finalTarget);
      if (copy)
        payload = separateCopy(payload, {
          trialId: crypto.randomUUID(),
          recordRevision: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
        });
      // LocalSession's explicit save uses CAS. No await between the last version/slot check and the one installation.
      install({
        payload,
        confirmed: finalTarget.kind === "same" ? finalTarget.stored : undefined,
        generation: "generation" in finalTarget ? finalTarget.generation : null,
      });
      setSelected(null);
      setCandidate(null);
      setDecision(false);
      setConsent("");
      setMessage(
        copy
          ? "Открыта самостоятельная копия исходников."
          : finalTarget.kind === "same"
            ? "Открыта существующая идентичная запись."
            : "Исходные данные открыты для редактирования. Для хранения в каталоге сохраните испытание.",
      );
    });
  }
  const preview = candidate?.source.type === "excel" ? candidate.source.preview : null;
  const stale = exporting && exporting.version !== local.fileVersion;
  const plan = exporting?.trial?.planning.accepted;
  const positions = exporting?.trial?.request.inputs.positions.length ?? 0;
  const feedback = (
    <>
      {working && <p role="status">{working}</p>}
      {error && (
        <p className="local-problem" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </>
  );
  return (
    <section
      className="file-exchange"
      data-trial-action=""
      data-excel-action=""
      aria-label="Работа с файлами исходных данных"
    >
      <h2>Работа с файлами исходных данных</h2>
      <p>Подходит также ранее сохранённый файл испытания. Книги обрабатываются на этом устройстве. Здесь доступен Excel v1. Для горизонтальных бланков откройте «Целевые позиции» или «Измерения».</p>
      <div className="local-actions">
        <button disabled={openingBlocked} onClick={() => exportPreview("template")}>
          Скачать шаблон Excel
        </button>
        <button
          disabled={openingBlocked}
          onClick={() => {
            if (ready()) picker.current?.click();
          }}
        >
          Загрузить испытание из Excel
        </button>
        {hasTrial && (
          <button disabled={openingBlocked} onClick={() => exportPreview("trial")}>
            Скачать испытание в Excel
          </button>
        )}
        <input
          type="file"
          hidden
          ref={picker}
          accept=".xlsx,.vsz-trial.json,.json"
          aria-label="Выберите файл испытания"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) selectFile(file);
          }}
        />
      </div>
      <div className="local-actions">
        {hasTrial && <button disabled={openingBlocked || !!working} onClick={() => exportPreview("json")}>Скачать JSON v1</button>}
        <button disabled={openingBlocked || !!working} onClick={() => { if (ready()) picker.current?.click(); }}>
          Открыть JSON или восстановить копию
        </button>
      </div>
      {hasTrial && <>
        <h3>Резервная копия одного испытания</h3>
        <p>Включает исходные данные, дополнительные поля, план и историю с выдачей отчётов.
          Остальные испытания каталога в неё не входят. Файл может содержать персональные данные.</p>
        <button disabled={openingBlocked || !!working} onClick={backup}>Скачать полную резервную копию</button>
      </>}
      {!exporting && !selected && feedback}
      {exporting ? (
        <LocalDialog
          title={exporting.kind === "json" ? "Скачать JSON v1" : exporting.kind === "trial" ? "Скачать испытание в Excel" : "Скачать шаблон Excel"}
          onCancel={cancel}
        >
          {exporting.kind !== "template" ? (
            <ExportFacts
              file={exporting.trial}
              scope={scope}
              choose={setScope}
              saveState={saved.state}
              disabled={!!working}
            />
          ) : (
            <>
              {plan && (
                <fieldset className="file-modes" disabled={!!working}>
                  <legend>Вариант бланка</legend>
                  <label>
                    <input type="radio" checked={planned} onChange={() => setPlanned(true)} /> По применённому плану
                  </label>
                  <label>
                    <input type="radio" checked={!planned} onChange={() => setPlanned(false)} /> Пустой бланк
                  </label>
                </fieldset>
              )}
              <p>
                {planned && plan
                  ? "Ось " +
                    exporting.trial?.request.inputs.axis.name +
                    " · позиций " +
                    positions +
                    " · будущих измерений " +
                    positions * 10
                  : "Ось не задана · позиций 0 · будущих измерений 0. Подготовлена одна пара строк для ввода."}
              </p>
            </>
          )}
          {feedback}
          {stale && <p role="status">{changed}</p>}
          <div className="local-actions">
            <button onClick={cancel}>Отмена</button>
            {stale ? (
              <button disabled={!!working} onClick={() => exportPreview(exporting.kind, true)}>
                Обновить предпросмотр
              </button>
            ) : (
              <button className="primary" disabled={!!working} onClick={() => download(exporting, !!plan && planned)}>
                {exporting.kind === "json" ? "Скачать JSON" : "Скачать книгу"}
              </button>
            )}
          </div>
        </LocalDialog>
      ) : (
        selected && (
          <LocalDialog
            title={decision ? "Сохранить текущие правки перед открытием?" : "Предпросмотр файла испытания"}
            onCancel={cancel}
          >
            {candidate &&
              !decision &&
              (candidate.source.type === "json" && candidate.target ? (
                <ImportFacts recovery={candidate.source.recovery} name={selected.name} file={candidate.source.file} target={candidate.target} />
              ) : (
                preview && (
                  <>
                    <p>{selected.name}</p>
                    <WorkbookFacts key={preview.token} p={preview} />
                    {candidate.target && <TargetFacts target={candidate.target} />}
                    {preview.physicalReview && (
                      <label>
                        <input
                          type="checkbox"
                          checked={consent === preview.token}
                          onChange={(e) => setConsent(e.target.checked ? preview.token : "")}
                        />
                        Подтверждаю, что показания относятся к указанному станку, оси, координатам и единицам.
                      </label>
                    )}
                  </>
                )
              ))}
            {decision && (
              <p>
                У текущего испытания есть несохранённые изменения или история. Сохраните работу в этом браузере или
                подтвердите отказ от правок.
              </p>
            )}
            {feedback}
            <div className="local-actions">
              <button onClick={cancel}>{decision ? "Остаться в испытании" : "Отмена"}</button>
              {!candidate && error && <button onClick={() => selectFile(selected)}>Повторить проверку</button>}
              {candidate &&
                (decision ? (
                  <>
                    <button disabled={!!working} onClick={() => confirm("save")}>
                      Сохранить локально и продолжить
                    </button>
                    <button disabled={!!working} onClick={backup}>
                      Скачать полную копию текущего испытания
                    </button>
                    <button className="local-destructive" disabled={!!working} onClick={() => confirm("discard")}>
                      Отказаться от несохранённых правок и истории, открыть файл
                    </button>
                  </>
                ) : (
                  <button
                    className="primary"
                    disabled={
                      !!working || saved.state === "saving" || (!!preview?.physicalReview && consent !== preview.token)
                    }
                    onClick={() => confirm("review")}
                  >
                    {candidate.source.type === "json" && candidate.source.recovery && needsCopy(candidate.target)
                      ? "Восстановить с историей в памяти" : needsCopy(candidate.target)
                      ? "Открыть отдельную копию исходников"
                      : candidate.target?.kind === "same"
                        ? "Открыть существующую запись"
                        : "Открыть для редактирования"}
                  </button>
                ))}
            </div>
          </LocalDialog>
        )
      )}
    </section>
  );
}
