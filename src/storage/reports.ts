import { checkSources } from "./measurementSource";
import { supported } from "../web/ux03gData/schema";
import { checkBindings } from "./protocol";
import type { AxisResult } from "../core/axis";
import { canonicalSnapshot } from "../core/snapshot";
import { materializeReport, type ReportSnapshot } from "../reporting/snapshot";
import { freshSession } from "../web/planModel";
import { acceptedFor, assessRecord, type ReportPreview } from "../web/reportRecord";
import { readProposal } from "./plan";
import { readInstant, readOrigin, readRecord } from "./trial";
import { fail, id, list, object, oneOf } from "./validation";

import { legacyReportVersion, reportOutputVersion, type ReportOutputVersion } from "../reporting/outputVersion";
export { reportOutputVersion };

export interface Issuance {
  eventId: string;
  at: string;
  action: "pdf-handed-to-browser" | "print-requested";
  source: "current" | "historical";
}

export interface StoredReport {
  reportId: ReportPreview["reportId"];
  runId: string;
  recordRevision: string;
  generatedAt: string;
  kind: "calculationReport";
  outputVersion: ReportOutputVersion;
  reportSnapshot: Pick<ReportPreview, "runKey" | "origin" | "record" | "assessment" | "acceptedPlan">;
  issuances: Issuance[];
}

/** Call on explicit fixation or successful handoff. Merely rendering a preview is not a history event. */
export function freezeReport(snapshot: ReportSnapshot): StoredReport {
  const { reportId, generatedAt, runKey, origin, record, assessment, acceptedPlan } = snapshot;
  return {
    reportId, generatedAt, runId: runKey.runId, recordRevision: record.recordRevision,
    kind: "calculationReport", outputVersion: snapshot.outputVersion,
    reportSnapshot: structuredClone({ runKey, origin, record, assessment, acceptedPlan }),
    issuances: [],
  };
}

function reportId(value: unknown): ReportPreview["reportId"] {
  const path = "reports[].reportId";
  const token = id(value, path);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token))
    fail(path, "Ожидается UUID снимка отчёта.");
  return token as ReportPreview["reportId"];
}

function readIssuance(value: unknown, path: string): Issuance {
  const e = object(value, path, ["eventId", "at", "action", "source"]);
  return {
    eventId: id(e.eventId, path + ".eventId"), at: readInstant(e.at, path + ".at"),
    action: oneOf(e.action, path + ".action", ["pdf-handed-to-browser", "print-requested"] as const),
    source: oneOf(e.source, path + ".source", ["current", "historical"] as const),
  };
}

/** A retry may repeat the same handoff receipt, but cannot change its meaning or the original report. */
export function issueReport(report: StoredReport, event: Issuance): StoredReport {
  const entry = readIssuance(event, "issuance");
  const previous = report.issuances.find(e => e.eventId === entry.eventId);
  if (!previous) return { ...report, issuances: [...report.issuances, entry] };
  if (canonicalSnapshot(previous) !== canonicalSnapshot(entry))
    fail("issuance.eventId", "Событие выдачи с этим ID уже имеет другое содержание.");
  return report;
}

export async function readReport(value: unknown, run: AxisResult): Promise<StoredReport> {
  const path = "reports[]";
  const r = object(value, path, ["reportId", "runId", "recordRevision", "generatedAt", "kind", "outputVersion", "reportSnapshot", "issuances"]);
  if (run.state !== "research-computed" || r.runId !== run.key.runId)
    fail(path + ".runId", "Для отчёта нужна соответствующая завершённая успешная попытка.");
  if (r.kind !== "calculationReport" || (r.outputVersion !== legacyReportVersion && r.outputVersion !== reportOutputVersion))
    fail(path, "Вид или версия представления отчёта не поддерживается.");

  const s = object(r.reportSnapshot, path + ".reportSnapshot", ["runKey", "origin", "record", "assessment", "acceptedPlan"]);
  const record = readRecord(s.record, path + ".reportSnapshot.record");
  checkBindings(record,run.inputSnapshot,path+".reportSnapshot.record.protocol");
  await checkSources(record.protocol?.imports);
  if (!supported(record) || record.trialId !== run.key.trialId || record.recordRevision !== r.recordRevision ||
      canonicalSnapshot(s.runKey) !== canonicalSnapshot(run.key))
    fail(path + ".reportSnapshot", "Расчётный ключ, испытание или редакция отчёта расходятся.");

  const origin = readOrigin(s.origin, path + ".reportSnapshot.origin");
  if (canonicalSnapshot(origin) !== canonicalSnapshot(run.origin))
    fail(path + ".reportSnapshot.origin", "Происхождение отчёта расходится с попыткой.");
  const acceptedPlan = s.acceptedPlan === null ? null : await readProposal(s.acceptedPlan, path + ".reportSnapshot.acceptedPlan");
  const session = freshSession();
  if (acceptedPlan) {
    session.accepted = acceptedPlan;
    if (!acceptedFor(record, run.inputSnapshot, session) || !record.planBasisRevision ||
        acceptedPlan.request.base.inputRevision > run.key.inputRevision)
      fail(path + ".reportSnapshot.acceptedPlan", "План отчёта не принадлежит этим целям и редакции.");
  }

  // This output version defines the assessment. Verify it against the historical record, never the open draft.
  const assessment = assessRecord(record, run.inputSnapshot, session);
  if (canonicalSnapshot(s.assessment) !== canonicalSnapshot(assessment))
    fail(path + ".reportSnapshot.assessment", "Оценка расходится с сохранёнными реквизитами и условиями.");

  const ids = new Set<string>();
  const issuances = list(r.issuances, path + ".issuances").map((event, i) => {
    const entry = readIssuance(event, path + ".issuances[" + i + "]");
    if (ids.has(entry.eventId)) fail(path + ".issuances", "Повторяется ID выдачи.");
    ids.add(entry.eventId);
    return entry;
  });
  return {
    reportId: reportId(r.reportId), runId: run.key.runId, recordRevision: record.recordRevision,
    generatedAt: readInstant(r.generatedAt, path + ".generatedAt"), kind: r.kind, outputVersion: r.outputVersion,
    reportSnapshot: { runKey: { ...run.key }, origin, record, assessment, acceptedPlan }, issuances,
  };
}

/** Presentation for history only. Restoring does not install a result or create a new issuance/ID. */
export async function restoreReport(value: unknown, run: AxisResult): Promise<ReportSnapshot> {
  const report = await readReport(value, run);
  if (run.state !== "research-computed") fail("reports[].runId", "Требуется успешная попытка.");
  const { reportId, generatedAt, reportSnapshot } = report;
  const { executionPurpose, methodStatus, budgetStatus, productionEligible } = run;
  return materializeReport({ reportId, generatedAt, ...reportSnapshot, executionPurpose, methodStatus, budgetStatus, productionEligible }, run, report.outputVersion);
}
