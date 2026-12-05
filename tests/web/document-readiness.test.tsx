import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { reportActionGate } from "../../src/reporting/pdf/export";
import { documentReadiness, incompleteReportMessage } from "../../src/reporting/readiness";
import { legacyReportVersion, reportOutputVersion } from "../../src/reporting/outputVersion";
import { prepareReport } from "../../src/reporting/snapshot";
import { openTrialFile } from "../../src/storage/file";
import { freezeReport, readReport, restoreReport } from "../../src/storage/reports";
import { restoreRunResult } from "../../src/storage/runs";
import { Report } from "../../src/web/Results";
import { draft } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { newRecord } from "../../src/web/reportRecord";

async function example() {
  const request = draft(true);
  const record = newRecord(request.trialId);
  record.reportMeta = { title: "Проверка X", date: "2024-02-29" };
  record.machine = { model: "СИН", serial: "00-А/01" };
  const result = await calculateAxis(request);
  async function prepare() {
    const snapshot = await prepareReport(record, request, result, freshSession(), () => true);
    if (!snapshot) throw Error("Расчёт не завершён");
    return snapshot;
  }
  return { record, prepare };
}

it.each(["", " ", "2023-02-29", "2026-04-31", "2026-13-01", "0000-01-01", "29.02.2024"])(
  "rejects missing or invalid actual date %j before producing bytes", async date => {
    const { record, prepare } = await example();
    record.reportMeta.date = date;
    const snapshot = await prepare();
    expect(documentReadiness(record).groups[1].status).toBe(date.trim() ? "invalid" : "missing");
    const generate = vi.fn(async () => new Blob()), deliver = vi.fn();
    await expect(reportActionGate()(snapshot, "issue", async () => true, () => true, generate, deliver))
      .rejects.toThrow(incompleteReportMessage);
    expect(generate).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });

it.each(["title", "model", "serial"])("allows fixation but refuses issue when %s is blank", async key => {
  const { record, prepare } = await example();
  (key === "title" ? record.reportMeta : record.machine)[key] = "  ";
  const snapshot = await prepare();
  const act = reportActionGate(), generate = vi.fn(async () => 1), deliver = vi.fn();
  await expect(act(snapshot, "issue", async () => true, () => true, generate, deliver)).rejects.toThrow(incompleteReportMessage);
  expect(generate).not.toHaveBeenCalled();
  await act(snapshot, "fix", async () => true, () => true, generate, deliver);
  expect(deliver).toHaveBeenCalledOnce();
});

it.each([["00-А/01", ""], ["", "ИНВ-0002"], ["00-А/01", "ИНВ-0002"]])(
  "accepts identifier strings %j / %j independently of engineering completeness", async (serial, inventory) => {
    const { record, prepare } = await example();
    Object.assign(record.machine, { serial, inventory });
    const snapshot = await prepare();
    expect(documentReadiness(snapshot.record).filled).toBe(4);
    expect(snapshot.assessment.missing.length).toBeGreaterThan(0);
    const deliver = vi.fn();
    await reportActionGate()(snapshot, "issue", async () => true, () => true, async () => snapshot.record.machine, deliver);
    expect(deliver).toHaveBeenCalledWith({ model: "СИН", serial, inventory });
  });

it("drops a completed render when the current record changed during generation", async () => {
  const { record, prepare } = await example();
  const snapshot = await prepare();
  let currentRevision = snapshot.record.recordRevision;
  const deliver = vi.fn();
  await expect(reportActionGate()(snapshot, "issue", async () => true,
    () => currentRevision === snapshot.record.recordRevision, async () => {
      record.reportMeta.title = "";
      currentRevision = crypto.randomUUID();
      return new Blob(["completed"]);
    }, deliver)).rejects.toThrow("Запись изменилась");
  expect(deliver).not.toHaveBeenCalled();
});

it("opens an unmodified MEETING-04 exchange, authenticates legacy assessment and preserves its original view", async () => {
  const bytes = await readFile(new URL("../../docs/meeting-04/acceptance-examples/03-t06-history.vsz-trial.json", import.meta.url));
  const opened = await openTrialFile(bytes);
  const stored = opened.history.reports[0];
  const run = restoreRunResult(opened.history.runs.find(r => r.runId === stored.runId)!);
  const legacy = await restoreReport(stored, run);
  expect(legacy.outputVersion).toBe(legacyReportVersion);
  expect(renderToStaticMarkup(<Report snapshot={legacy}/>)).toContain("Учебный исполнитель А");
  expect(freezeReport(legacy).reportSnapshot).toStrictEqual(stored.reportSnapshot);
  const modified = structuredClone(stored);
  modified.reportSnapshot.assessment.total++;
  for (const version of [legacyReportVersion, reportOutputVersion] as const) {
    modified.outputVersion = version;
    await expect(readReport(modified, run)).rejects.toThrow("Оценка");
  }
  const { record, prepare } = await example();
  record.reportMeta.operator = legacy.record.reportMeta.operator;
  const current = await prepare();
  expect(current.outputVersion).toBe(reportOutputVersion);
  expect(renderToStaticMarkup(<Report snapshot={current}/>)).not.toMatch(/исполнитель|исполнителя/i);
  expect(freezeReport(current).reportSnapshot.record.reportMeta.operator).toBe(legacy.record.reportMeta.operator);
});
