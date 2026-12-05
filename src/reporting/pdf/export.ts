import { requireDocumentReady } from "../readiness";
import { reportOutputVersion } from "../outputVersion";
import type { ReportSnapshot } from "../snapshot";

export function pdfFilename(s: ReportSnapshot) {
  const raw = s.result.inputSnapshot.axis.name.trim();
  const axis = /^[A-Za-zА-Яа-яЁё]{1,3}$/u.test(raw) ? raw : "Axis";
  return `VSZ_Report_${axis}_${s.generatedAt.slice(0, 10)}_rev-${s.runKey.inputRevision}_${s.reportId.slice(0, 8)}.pdf`;
}

export function exportGate() {
  let running = false;
  return async <T>(
    valid: () => Promise<boolean>,
    live: () => boolean,
    generate: () => Promise<T>,
    deliver: (output: T) => void,
    onBusy?: (busy: boolean) => void,
  ) => {
    if (running) return;
    running = true;
    async function check() {
      if (!live() || !(await valid()) || !live())
        throw Error("Запись изменилась. Обновите предпросмотр отчёта.");
    }
    try {
      onBusy?.(true);
      await check();
      const output = await generate();
      await check();
      if (!live()) throw Error("Запись изменилась. Обновите предпросмотр отчёта.");
      deliver(output);
    } finally {
      running = false;
      onBusy?.(false);
    }
  };
}

// A historical report remains readable, but the application only issues the current presentation.
export function requireIssuableSnapshot(snapshot: ReportSnapshot) {
  requireDocumentReady(snapshot.record);
  if (snapshot.outputVersion !== reportOutputVersion || snapshot.record.trialId !== snapshot.runKey.trialId)
    throw Error("Запись изменилась. Обновите предпросмотр отчёта.");
}

export function reportActionGate() {
  const gate = exportGate();
  return <T>(snapshot: ReportSnapshot, action: "issue" | "fix", validate: () => Promise<boolean>,
    live: () => boolean, generate: () => Promise<T>, deliver: (output: T) => void, busy?: (value: boolean) => void) =>
    gate(async () => {
      if (action === "issue") requireIssuableSnapshot(snapshot);
      return validate();
    }, live, generate, deliver, busy);
}
