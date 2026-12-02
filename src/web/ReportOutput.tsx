import { useEffect, useRef, useState } from "react";
import { Report } from "./Results";
import { pdfBlob } from "../reporting/pdf/render";
import { exportGate, pdfFilename } from "../reporting/pdf/export";
import type { ReportSnapshot } from "../reporting/snapshot";
import type { Issuance } from "../storage/reports";
import notices from "../../docs/meeting-03/pdf-notices.txt?raw";
import "./print.css";

export function ReportOutput({
  snapshot,
  isLive,
  validate,
  fixed = false,
  onFix,
  onIssue,
}: {
  snapshot: ReportSnapshot;
  isLive: () => boolean;
  validate: () => Promise<boolean>;
  fixed?: boolean;
  onFix?: (snapshot: ReportSnapshot) => void;
  onIssue?: (snapshot: ReportSnapshot, action: Issuance["action"]) => void;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [preview, setPreview] = useState("");
  const gate = useRef(exportGate()),
    attached = useRef(true),
    container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    attached.current = true;
    let closed: HTMLDetailsElement[] = [];
    function expand() {
      closed = Array.from(
        container.current?.querySelectorAll<HTMLDetailsElement>("article details:not([open])") ?? [],
      );
      closed.forEach((el) => {
        el.open = true;
      });
    }
    function restore() {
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
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  async function act(action: "preview" | "download" | "print" | "fix") {
    const live = () => attached.current && isLive();
    if (busy) return;
    setMessage(action === "print" ? "Подготовка печати…" : action === "fix" ? "Проверка снимка…" : "Формирование PDF…");
    try {
      await gate.current(
        validate,
        live,
        async () => {
          if (action === "print" || action === "fix") return null;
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
          error instanceof Error && /^(Запись изменилась|Этот браузер|Браузер вернул)/.test(error.message)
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
          {onFix && <button onClick={() => act("fix")} disabled={busy || fixed}>
            {fixed ? "Снимок в истории испытания" : "Зафиксировать снимок отчёта"}
          </button>}
          <button onClick={() => act("preview")} disabled={busy}>
            Предпросмотр отчёта
          </button>
          <button className="primary" onClick={() => act("download")} disabled={busy}>
            Скачать отчёт PDF
          </button>
          <button onClick={() => act("print")} disabled={busy}>
            Распечатать отчёт
          </button>
        </div>
        <p role="status">{message}</p>
        {preview && (
          <section className="panel">
            <h2>Печатный предпросмотр · A4</h2>
            <object data={preview} type="application/pdf" aria-label="Страницы предварительного отчёта">
              <p>Встроенный просмотр PDF недоступен в этом браузере.</p>
            </object>
            <div className="actions">
              <a href={preview} target="_blank" rel="noreferrer">
                Открыть PDF в отдельной вкладке
              </a>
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
      <Report snapshot={snapshot} />
      <details className="paper-controls">
        <summary>Лицензии компонентов PDF</summary>
        <pre className="pdf-notices">{notices}</pre>
      </details>
    </div>
  );
}
