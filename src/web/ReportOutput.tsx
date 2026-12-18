import { useLayoutEffect, useRef, useState } from "react";
import { Report } from "./Results";
import { pdfBlob } from "../reporting/pdf/render";
import { documentReadiness, incompleteReportMessage, type RequiredField } from "../reporting/readiness";
import { reportActionGate, pdfFilename } from "../reporting/pdf/export";
import type { ReportSnapshot } from "../reporting/snapshot";
import type { Issuance } from "../storage/reports";
import notices from "../../docs/meeting-03/pdf-notices.txt?raw";
import "./print.css";

export function ReportOutput({
  snapshot,
  isLive,
  validate,
  fixed = false,
  showErrors,
  onIncomplete,
  edit,
  onFix,
  onIssue,
}: {
  snapshot: ReportSnapshot;
  isLive: () => boolean;
  validate: (issue?: boolean) => Promise<boolean>;
  fixed?: boolean;
  showErrors: boolean;
  onIncomplete: (source?: string) => void;
  edit: (field: RequiredField) => void;
  onFix?: (snapshot: ReportSnapshot) => void;
  onIssue?: (snapshot: ReportSnapshot, action: Issuance["action"]) => void;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [preview, setPreview] = useState("");
  const { ready, missing } = documentReadiness(snapshot.record);
  const feedback = useRef<HTMLDivElement>(null);
  const firstMissing = showErrors ? missing[0] : undefined;
  const gate = useRef(reportActionGate()),
    attached = useRef(true),
    container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    attached.current = true;
    let closed: HTMLDetailsElement[] = [];
    function expand() {
      if (!container.current) return;
      container.current.dataset.printable = String(ready && isLive());
      if (container.current.dataset.printable !== "true") return;
      closed = Array.from(
        container.current?.querySelectorAll<HTMLDetailsElement>("article details:not([open])") ?? [],
      );
      closed.forEach((el) => {
        el.open = true;
      });
    }
    function restore() {
      if (container.current) delete container.current.dataset.printable;
      closed.forEach((el) => {
        el.open = false;
      });
      closed = [];
    }
    window.addEventListener("beforeprint", expand);
    window.addEventListener("afterprint", restore);
    return () => {
      attached.current = false;
      window.removeEventListener("beforeprint", expand);
      window.removeEventListener("afterprint", restore);
    };
  }, [ready, isLive]);
  useLayoutEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  async function act(action: "preview" | "download" | "print" | "fix" | "open") {
    const live = () => attached.current && isLive();
    if (busy) return;
    if (action !== "fix" && !ready) {
      onIncomplete(action);
      requestAnimationFrame(() => feedback.current?.scrollIntoView({ block: "nearest" }));
      return;
    }
    setMessage(action === "print" ? "Подготовка печати…" : action === "fix" ? "Проверка снимка…" : "Формирование PDF…");
    try {
      await gate.current(
        snapshot, action === "fix" ? "fix" : "issue",
        () => validate(action !== "fix"),
        live,
        async () => {
          if (action === "print" || action === "fix" || action === "open") return null;
          if (
            typeof URL.createObjectURL !== "function" ||
            (action === "download" && !("download" in document.createElement("a")))
          )
            throw Error("Этот браузер не поддерживает прямую передачу PDF. Используйте «Распечатать отчёт».");
          return pdfBlob(snapshot);
        },
        (blob) => {
          if (action === "fix") {
            onFix?.(snapshot);
            setMessage("");
            return;
          }
          if (action === "print") {
            window.print();
            onIssue?.(snapshot, "print-requested");
            setMessage("");
            return;
          }
          if (action === "open") {
            if (!preview) return;
            const link = document.createElement("a");
            link.href = preview;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.click();
            setMessage("");
            return;
          }
          if (!blob?.size)
            throw Error("Браузер вернул пустой файл. Повторите действие или распечатайте отчёт.");
          const url = URL.createObjectURL(blob);
          if (action === "preview") {
            setPreview(url);
            setMessage("Печатный предпросмотр готов.");
            return;
          }
          const a = document.createElement("a");
          try {
            a.href = url;
            a.download = pdfFilename(snapshot);
            document.body.append(a);
            a.click();
            onIssue?.(snapshot, "pdf-handed-to-browser");
            setMessage("PDF передан браузеру для скачивания.");
          } finally {
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
          }
        },
        (state) => {
          if (attached.current) setBusy(state);
        },
      );
    } catch (error) {
      if (attached.current)
        setMessage(
          error instanceof Error && (error.message === incompleteReportMessage || /^(Запись изменилась|Этот браузер|Браузер вернул)/.test(error.message))
            ? error.message
            : "Браузеру не удалось сформировать полный документ. Повторите действие или используйте «Распечатать отчёт».",
        );
    }
  }
  return (
    <div ref={container} className="report-output">
      {/^[a-f0-9-]{36}$/.test(snapshot.reportId) &&
        <style>{`@page vsz-report { @bottom-center { content: "${snapshot.reportId}"; font: 8pt sans-serif; } }`}</style>}
      <div className="paper-controls">
        <div className="actions" aria-label="Действия с отчётом">
          <button className="primary" data-ux-target="download" onClick={() => act("download")} disabled={busy}>
            Скачать отчёт PDF
          </button>
          <button data-ux-target="preview" onClick={() => act("preview")} disabled={busy}>
            Предпросмотр PDF
          </button>
          <button data-ux-target="print" onClick={() => act("print")} disabled={busy}>
            Распечатать отчёт
          </button>
          {onFix && <button onClick={() => act("fix")} disabled={busy || fixed}>
            {fixed ? "Снимок в истории испытания" : "Зафиксировать снимок отчёта"}
          </button>}
        </div>
        <div ref={feedback} className={firstMissing ? "report-errors" : undefined}>
          <div role="alert" aria-atomic="true">
            {firstMissing && <>
              <strong>Заполните обязательные поля</strong>
              <ul>{missing.map(group => <li key={group.field}>
                <button onClick={() => edit(group.field)}>{group.label}{group.status === "invalid" && " — проверьте дату"}</button>
              </li>)}</ul>
            </>}
          </div>
          {firstMissing && <button onClick={() => edit(firstMissing.field)}>Заполнить недостающие сведения</button>}
        </div>
        <p role="status">{message}</p>
        {ready && preview && (
          <section className="panel">
            <h2>Печатный предпросмотр · A4</h2>
            <object data={preview} type="application/pdf" aria-label="Страницы предварительного отчёта">
              <p>Встроенный просмотр PDF недоступен в этом браузере.</p>
            </object>
            <div className="actions">
              <button onClick={() => act("open")} disabled={busy || !ready}>
                Открыть PDF в отдельной вкладке
              </button>
              <button
                onClick={() => {
                  setPreview("");
                  setMessage("");
                }}
              >
                Закрыть предпросмотр
              </button>
            </div>
          </section>
        )}
      </div>
      <p className="report-print-notice">{ready ? "Откройте актуальный отчёт и выберите «Распечатать отчёт»." : incompleteReportMessage + "."}</p>
      <Report snapshot={snapshot} />
      <details className="paper-controls">
        <summary>Лицензии компонентов PDF</summary>
        <pre className="pdf-notices">{notices}</pre>
      </details>
    </div>
  );
}
