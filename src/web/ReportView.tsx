import type { ReactNode } from "react";

/** Screen-only disclosure. The document and both existing output handlers keep their full content. */
export function ReportView({ children }: { children: ReactNode }) {
  return <div className="trial-report-view">{children}
    <label className="local-toggle trial-report-details" data-trial-action="">
      <input type="checkbox"/>Показать служебные идентификаторы и версии
    </label>
  </div>;
}
