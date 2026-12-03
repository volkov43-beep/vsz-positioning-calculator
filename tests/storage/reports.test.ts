import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { exampleRows, prepareApply, validate } from "../../src/planning";
import { prepareReport } from "../../src/reporting/snapshot";
import { freezeReport, issueReport, readReport, restoreReport, type Issuance, type StoredReport } from "../../src/storage/reports";
import { Report } from "../../src/web/Results";
import { draft } from "../../src/web/model";
import { activeTrial, freshSession, planRequest, teachingForm } from "../../src/web/planModel";
import { newRecord, revise, updateRecord } from "../../src/web/reportRecord";

async function prepared(req = draft(true), record = newRecord(req.trialId), session = freshSession()) {
  req.runId = crypto.randomUUID();
  const result = await calculateAxis(req);
  if (result.state !== "research-computed") throw Error("Expected a successful synthetic run");
  const snapshot = await prepareReport(record, req, result, session, () => true);
  if (!snapshot) throw Error("Expected a current report");
  return { req, record, result, snapshot, stored: freezeReport(snapshot) };
}

it("round-trips historical report content, exact rows, limitations and output identity", async () => {
  const { req, record, result, snapshot, stored } = await prepared();
  const updated = updateRecord(record, req.inputs, { key: "notes", value: "Новая редакция" });
  const restored = await restoreReport(JSON.parse(JSON.stringify(stored)), result);
  expect(restored).toStrictEqual(snapshot);
  expect(renderToStaticMarkup(createElement(Report, { snapshot: restored })))
    .toBe(renderToStaticMarkup(createElement(Report, { snapshot })));
  expect(restored.record.recordRevision).not.toBe(updated.recordRevision);
  expect(restored.record.reportMeta.notes).toBeUndefined();
  expect(Object.isFrozen(restored.rows[0].stats.up)).toBe(true);
  expect(stored.reportSnapshot).not.toHaveProperty("rows");
  expect(stored.issuances).toHaveLength(0);
  expect(await readReport(stored, result)).toStrictEqual(stored);
});

it("keeps the accepted coordinates and their historical basis, including a later basis change", async () => {
  const req = draft(false), session = freshSession(), active = activeTrial(req, session);
  const proposal = await validate(await planRequest(active, teachingForm()), exampleRows);
  const applied = await prepareApply(active, proposal, proposal.version);
  if (applied.state !== "ready") throw Error("Expected the empty draft to accept the teaching plan");
  req.inputs = applied.inputs;
  req.origin = { kind: "synthetic", sourceId: "04A-test-plan" };
  req.inputRevision = applied.receipt.inputRevision + 1;
  for (const row of req.inputs.positions) {
    for (const obs of [...row.observations.up, ...row.observations.down]) obs.raw = "0,000";
  }
  const old = revise(newRecord(req.trialId), "plan");
  const record = updateRecord(old, req.inputs, { key: "warmup", value: "Учебные условия" });
  const { result, snapshot, stored } = await prepared(req, record, { ...session, accepted: proposal });
  expect(stored.reportSnapshot.acceptedPlan).toStrictEqual(proposal);
  expect((await restoreReport(stored, result)).assessment.planStatus).toContain("Условия изменились");
  expect((await restoreReport(stored, result)).rows).toStrictEqual(snapshot.rows);
});

it("rejects references to failed, foreign and different successful runs", async () => {
  const { req, result, stored } = await prepared();
  await expect(readReport(stored, { ...result, key: { ...result.key, trialId: crypto.randomUUID() } })).rejects.toThrow();
  const second = await calculateAxis({ ...req, runId: crypto.randomUUID() });
  await expect(readReport(stored, second)).rejects.toThrow();
  // Altering the outer run ID alone still leaves the audit key bound to the original attempt.
  await expect(readReport({ ...stored, runId: second.key.runId }, second)).rejects.toThrow();
  req.inputs.positions = [];
  await expect(readReport(stored, await calculateAxis(req))).rejects.toThrow();
});

const corrupt: [string, (report: StoredReport) => void][] = [
  ["metadata revision", r => { r.recordRevision = crypto.randomUUID(); }],
  ["origin", r => { r.reportSnapshot.origin = { kind: "measurement" }; }],
  ["applicability", r => { r.reportSnapshot.assessment.reasons = []; }],
  ["snapshot digest", r => { r.reportSnapshot.runKey.inputDigest = "0".repeat(64); }],
  ["invalid UTC date", r => { r.generatedAt = "2026-02-30T00:00:00Z"; }],
  ["unsupported report format", r => { Object.assign(r, { outputVersion: "99" }); }],
  ["unsupported kind", r => { Object.assign(r, { kind: "protocolDraft" }); }],
  ["unexpected embedded PDF", r => { Object.assign(r.reportSnapshot, { pdf: "fake" }); }],
];
it.each(corrupt)("rejects a changed %s", async (_, change) => {
  const { result, stored } = await prepared();
  change(stored);
  await expect(readReport(stored, result)).rejects.toThrow();
});

it("records delivery and reissuance separately and handles a retry without changing the snapshot", async () => {
  const { result, stored, snapshot } = await prepared();
  const current: Issuance = {
    action: "pdf-handed-to-browser", source: "current", eventId: crypto.randomUUID(), at: snapshot.generatedAt,
  };
  const sent = issueReport(stored, current);
  expect(issueReport(sent, current)).toBe(sent);
  const historical: Issuance = { ...current, source: "historical", action: "print-requested", eventId: crypto.randomUUID() };
  expect(() => issueReport(sent, { ...historical, eventId: current.eventId })).toThrow();
  const reissued = issueReport(sent, historical);
  expect(stored.issuances).toEqual([]);
  expect((await readReport(reissued, result)).issuances).toEqual([current, historical]);
  expect(await restoreReport(reissued, result)).toStrictEqual(snapshot);
  await expect(readReport({ ...sent, issuances: [current, current] }, result)).rejects.toThrow();
});
