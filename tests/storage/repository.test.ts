import { describe, expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { materializeReport, type ReportSnapshot } from "../../src/reporting/snapshot";
import { freezeReport, issueReport } from "../../src/storage/reports";
import { captureRun } from "../../src/storage/runs";
import { captureTrial } from "../../src/storage/trial";
import { type StoredPayload } from "../../src/storage/file";
import { decideClear, decideWrite, groupUpdates, prepareWrite, separateCopy, stateAfterWrite,
  type CommitReceipt, type PreparedWrite, type TransactionView } from "../../src/storage/repository";
import { draft } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { capturePreview, newRecord } from "../../src/web/reportRecord";

async function data(withHistory = false, onLiveReport?: (snapshot: ReportSnapshot) => void): Promise<StoredPayload> {
  const request = { ...draft(true), runId: crypto.randomUUID() };
  const record = newRecord(request.trialId);
  record.conditions.fields.instrumentId = "TEST-01";
  const session = freshSession();
  const trial = await captureTrial(request, record, session);
  if (!withHistory) return { trial, runs: [], reports: [] };
  const result = await calculateAxis(request);
  if (result.state !== "research-computed") throw Error(result.state);
  const snapshot = materializeReport(capturePreview(record, request, result, session), result);
  onLiveReport?.(snapshot);
  return { trial, runs: [await captureRun(result)], reports: [freezeReport(snapshot)] };
}
function key(p: StoredPayload) {
  return { trialId: p.trial.trialId, operationId: crypto.randomUUID(), generation: "epoch-1" };
}
function view(p: StoredPayload, version = "v1"): TransactionView {
  return { generation: "epoch-1", target: { payload: p, head: { trialId: p.trial.trialId, storageVersion: version, deleted: false } }, priorReceipt: null };
}
function receipt(w: PreparedWrite, storageVersion: string): CommitReceipt {
  return { trialId: w.intent.trialId, generation: w.intent.generation, operationId: w.intent.operationId,
    fingerprint: w.fingerprint, storageVersion };
}
const yes = { state: "apply" };
const conflict = { state: "refused", code: "SAVE_CONFLICT" };
const invalid = { state: "refused", code: "INVALID_TRANSITION" };

describe("storage transaction contract", () => {
  it("checks every accepted transition even when the final payload matches the original", async () => {
    const original = await data();
    const changed = structuredClone(original);
    changed.trial.inputs.positions[2].targetMm = "711";
    changed.trial.inputRevision++;
    changed.trial.recordRevision = crypto.randomUUID();
    const base = { ...key(original), expectedStorageVersion: "v1", kind: "save" as const };
    const first = await prepareWrite({ ...base, candidate: changed });
    const last = await prepareWrite({ ...base, candidate: original });
    const group = await groupUpdates([first, last]);
    expect(decideWrite(group, view(original))).toEqual({ state: "refused", code: "INVALID_TRANSITION" });
    expect(group.fingerprint).not.toBe(last.fingerprint);
  });

  it("requires the same CAS token and operation for a group and replays only its full fingerprint", async () => {
    const original = await data();
    const base = { ...key(original), expectedStorageVersion: "v1", kind: "save" as const, candidate: original };
    const first = await prepareWrite(base);
    const next = await prepareWrite({ ...base, candidate: structuredClone(original) });
    const group = await groupUpdates([first, next]);
    expect(decideWrite(group, view(original)).state).toBe("apply");
    expect(decideWrite(group, view(original, "changed")).state).toBe("refused");
    const accepted = receipt(group, "v2");
    expect(decideWrite(group, { ...view(original, "v2"), priorReceipt: accepted })).toEqual({ state: "replayed", receipt: accepted });
    expect(decideWrite(first, { ...view(original, "v2"), priorReceipt: accepted }).state).toBe("refused");
    await expect(groupUpdates([first, await prepareWrite({ ...base, expectedStorageVersion: "v2" })])).rejects.toThrow();
    await expect(groupUpdates([first, await prepareWrite({ ...base, operationId: "another" })])).rejects.toThrow();
  });
  it("detaches the immutable candidate before await and uses CAS for competing writes", async () => {
    const p = await data(), source = structuredClone(p);
    const preparing = prepareWrite({ ...key(p), expectedStorageVersion: "v1", candidate: p, kind: "save" });
    p.trial.inputs.positions[0].observations.up[0].raw = "another draft";
    const op = await preparing;
    expect(JSON.parse(op.payloadJson!)).toEqual(source);
    expect(decideWrite(op, view(source))).toEqual(yes);
    expect(decideWrite(op, view(source, "v2"))).toEqual(conflict);
  });

  it("a lost acknowledgement replays the same operation only, including after a newer write", async () => {
    const p = await data(), base = { ...key(p), expectedStorageVersion: "v1", candidate: p };
    const op = await prepareWrite({ ...base, kind: "save" });
    const completed = receipt(op, "v2"), latest = view(p, "v3");
    const previous = { ...latest, priorReceipt: completed };
    expect(decideWrite(op, previous)).toEqual({ state: "replayed", receipt: completed });
    const other = await prepareWrite({ ...base, kind: "checkpoint" });
    expect(decideWrite(other, previous)).toEqual(conflict);
    p.trial.planning.form.source = "Другое условие";
    expect(decideWrite(await prepareWrite({ ...base, kind: "save" }), previous)).toEqual(conflict);
    expect(stateAfterWrite(op, op.intent.operationId, true, { ok: true, value: completed }, latest.target!.head)).toBe("conflict");
  });

  it("keeps planner-only edits dirty without changing inputRevision or accepting a plan", async () => {
    const p = await data(), proposed = structuredClone(p);
    proposed.trial.planning.form.count = "9";
    const invalidForm = await prepareWrite({ ...key(p), expectedStorageVersion: "v1", candidate: proposed, kind: "save" });
    expect(decideWrite(invalidForm, view(p))).toEqual(invalid);
    proposed.trial.planning.serial++;
    const op = await prepareWrite({ ...key(p), expectedStorageVersion: "v1", candidate: proposed, kind: "save" });
    expect(decideWrite(op, view(p))).toEqual(yes);
    expect(proposed.trial.inputRevision).toBe(p.trial.inputRevision);
    expect(proposed.trial.planning.accepted).toBeUndefined();
    const reply = { ok: true as const, value: receipt(op, "v2") };
    const head = view(proposed, "v2").target!.head;
    expect(stateAfterWrite(op, op.intent.operationId, false, reply, head)).toBe("dirty");
    expect(stateAfterWrite(op, "new operation", true, reply, head)).toBeNull();
    expect(stateAfterWrite(op, op.intent.operationId, true, reply, head)).toBe("saved");
    expect(stateAfterWrite(op, op.intent.operationId, true, { ok: false, code: "SAVE_FAILED" }, head)).toBe("error");
    expect(stateAfterWrite(op, op.intent.operationId, true, { ok: false, code: "STORAGE_UNAVAILABLE" }, head)).toBe("unavailable");
  });

  it("delete retains only the tombstone and rejects stale saves, creates and old receipts", async () => {
    const p = await data(), k = key(p);
    const del = await prepareWrite({ ...k, kind: "delete", expectedStorageVersion: "v1" });
    const start = await prepareWrite({ ...key(p), kind: "create", expectedStorageVersion: null, candidate: p });
    const initial = view(p), gone = { ...initial, target: { head: { ...initial.target!.head, deleted: true, storageVersion: "v2" }, payload: null } };
    expect(decideWrite(del, initial)).toEqual(yes);
    expect(decideWrite(start, { ...initial, target: null })).toEqual(yes);
    expect(decideWrite(start, initial)).toEqual(conflict);
    expect(decideWrite(start, gone)).toEqual(conflict);
    expect(decideWrite(start, { ...gone, priorReceipt: receipt(start, "v1") })).toEqual(conflict);
    expect(decideWrite(del, { ...gone, priorReceipt: receipt(del, "v2") }).state).toBe("replayed");
    expect(decideWrite(del, { ...initial, target: null })).toEqual(conflict);
  });

  it("clear uses a catalogue snapshot, rotates generation and allows a lost-response retry", async () => {
    const stamp = { generation: "epoch-1", catalogueVersion: "a" };
    const op = { operationId: "clear", expected: stamp };
    const newer = { ...stamp, catalogueVersion: "b" };
    const committed = { generation: "epoch-2", catalogueVersion: "c" };
    expect(decideClear(op, stamp, null)).toBe("apply");
    expect(decideClear(op, newer, null)).toBe("refused");
    expect(decideClear(op, committed, { ...op, committed })).toBe("replayed");
    const p = await data(), create = await prepareWrite({ ...key(p), kind: "create", expectedStorageVersion: null, candidate: p });
    expect(decideWrite(create, { generation: committed.generation, target: null, priorReceipt: null })).toEqual(conflict);
  });

  it("checkpoint only accepts the entire confirmed source; copying verifies the source token and physical inputs", async () => {
    const p = await data(true), k = key(p);
    expect(decideWrite(await prepareWrite({ ...k, kind: "checkpoint", expectedStorageVersion: "v1", candidate: p }), view(p))).toEqual(yes);
    const next = separateCopy(p, { trialId: crypto.randomUUID(), recordRevision: crypto.randomUUID(), createdAt: new Date().toISOString() });
    expect(next.runs).toHaveLength(0);
    expect(next.reports).toHaveLength(0);
    expect(next.trial.planBasisRevision).toBeNull();
    expect(next.trial.inputs).toEqual(p.trial.inputs);
    const intent = { ...key(next), kind: "copy" as const, expectedStorageVersion: null, source: { trialId: k.trialId, storageVersion: "v1" }, candidate: next };
    const op = await prepareWrite(intent), v = { ...view(p), target: null, source: view(p).target };
    expect(decideWrite(op, v)).toEqual(yes);
    expect(decideWrite(op, { ...v, source: view(p, "v2").target })).toEqual(conflict);
    next.trial.conditions.fields.instrumentId = "TEST-02";
    expect(decideWrite(await prepareWrite(intent), v)).toEqual(invalid);
  });

  it("names an independent copy of a legacy record while CAS still checks its parent and all inputs", async () => {
    const original = await data(true);
    delete original.trial.reportMeta.title;
    const id = { trialId: crypto.randomUUID(), recordRevision: crypto.randomUUID(), createdAt: new Date().toISOString() };
    const name = { title: "Копия после ремонта", notes: "Для сравнения" };
    const copy = separateCopy(original, id, name);
    const op = { ...key(copy), kind: "copy" as const, expectedStorageVersion: null,
      source: { trialId: original.trial.trialId, storageVersion: "v1" }, candidate: copy };
    const v = { ...view(original), target: null, source: view(original).target };
    expect(decideWrite(await prepareWrite(op), v)).toEqual(yes);
    expect(original.trial.reportMeta.title).toBeUndefined();
    expect(copy.trial.reportMeta).toMatchObject(name);
    expect(decideWrite(await prepareWrite(op), { ...v, source: view(original, "v2").target })).toEqual(conflict);
    copy.trial.inputs.positions[0].observations.up[0].raw = "17";
    expect(decideWrite(await prepareWrite(op), v)).toEqual(invalid);
  });

  it("protects measured targets and instrument identity even with a newer revision and a checkpoint", async () => {
    const p = await data();
    for (const mutate of [
      (x: StoredPayload) => { x.trial.conditions.fields.instrumentId = "TEST-02"; },
      (x: StoredPayload) => { x.trial.inputs.positions[0].targetMm = "999"; },
      (x: StoredPayload) => { x.trial.inputs.positions = x.trial.inputs.positions.slice(0, -1); },
    ]) {
      const changed = structuredClone(p);
      changed.trial.recordRevision = crypto.randomUUID(); changed.trial.inputRevision++;
      mutate(changed);
      const op = await prepareWrite({ ...key(p), kind: "save", expectedStorageVersion: "after-checkpoint", candidate: changed });
      expect(decideWrite(op, view(p, "after-checkpoint"))).toEqual(invalid);
    }
  });

  it("history mutations append exactly one completed run, one report or one explicit issuance", async () => {
    let live: ReportSnapshot | null = null;
    const p = await data(true, snapshot => { live = snapshot; });
    const blank = { ...p, runs: [], reports: [] }, withRun = { ...p, reports: [] };
    const change = async (kind: "save" | "append-run" | "fix-report" | "record-issuance", before: StoredPayload, next: StoredPayload) =>
      decideWrite(await prepareWrite({ ...key(before), kind, expectedStorageVersion: "v1", candidate: next }), { ...view(before), readCurrentReport: () => live });
    expect(await change("append-run", blank, withRun)).toEqual(yes);
    const advanced = structuredClone(blank);
    advanced.trial.inputRevision++;
    advanced.trial.recordRevision = crypto.randomUUID();
    expect(await change("append-run", advanced, { ...advanced, runs: p.runs })).toEqual(invalid);
    expect(await change("fix-report", withRun, p)).toEqual(yes);
    expect(await change("save", p, blank)).toEqual(invalid);
    expect(await change("save", blank, withRun)).toEqual(invalid);
    const report = issueReport(p.reports[0], { eventId: "event1", at: new Date().toISOString(), action: "print-requested", source: "historical" });
    const issued = { ...p, reports: [report] };
    expect(await change("record-issuance", p, issued)).toEqual(yes);
    expect(await change("record-issuance", issued, p)).toEqual(invalid);
  });
  it("requires a live local run and matching revisions for new fixation and current issuance", async () => {
    let captured: ReportSnapshot | null = null;
    const p = await data(true, snapshot => { captured = snapshot; });
    const report = p.reports[0];
    const issue = (source: "current" | "historical") => issueReport(report, {
      eventId: "handoff-1", action: "pdf-handed-to-browser", at: new Date().toISOString(), source,
    });
    const check = async (payload: StoredPayload, kind: "fix-report" | "record-issuance",
      candidateReport: typeof report, live: ReportSnapshot | null) => {
      const before = { ...payload, reports: kind === "fix-report" ? [] : [report] };
      const op = await prepareWrite({ ...key(before), kind, expectedStorageVersion: "v1",
        candidate: { ...payload, reports: [candidateReport] } });
      return decideWrite(op, { ...view(before), readCurrentReport: () => live });
    };
    expect(await check(p, "fix-report", report, captured)).toEqual(yes);
    expect(await check(p, "record-issuance", issue("current"), captured)).toEqual(yes);
    expect(await check(p, "fix-report", issue("historical"), captured)).toEqual(invalid);
    expect(await check(p, "fix-report", issue("current"), captured)).toEqual(invalid);
    // Reopened archive: the same IDs, bytes and revisions cannot make a report active.
    expect(await check(p, "fix-report", report, null)).toEqual(invalid);
    expect(await check(p, "record-issuance", issue("current"), null)).toEqual(invalid);
    expect(await check(p, "record-issuance", issue("historical"), null)).toEqual(yes);

    const changed = structuredClone(p);
    const cell = changed.trial.inputs.positions.find(x => x.positionId === "p03")!.observations.up.find(o => o.repeat === 5)!;
    expect(cell.raw).toBe("20");
    cell.raw = "0";
    changed.trial.inputRevision++;
    changed.trial.recordRevision = crypto.randomUUID();
    expect(await check(changed, "fix-report", report, captured)).toEqual(invalid);
    expect(await check(changed, "record-issuance", issue("current"), captured)).toEqual(invalid);
    expect(await check(changed, "record-issuance", issue("historical"), null)).toEqual(yes);

    const metadata = structuredClone(p);
    metadata.trial.recordRevision = crypto.randomUUID();
    expect(await check(metadata, "fix-report", report, captured)).toEqual(invalid);
    expect(await check(metadata, "record-issuance", issue("current"), captured)).toEqual(invalid);

    const later = structuredClone(p);
    later.runs.push({ ...p.runs[0], runId: crypto.randomUUID() });
    expect(await check(later, "fix-report", report, captured)).toEqual(invalid);
    expect(await check(later, "record-issuance", issue("current"), captured)).toEqual(invalid);
    expect(await check(later, "record-issuance", issue("historical"), null)).toEqual(yes);
  });

});

it("rejects rebinding an explicitly cleared historical row inside a single atomic command", async () => {
  const original = await data(true);
  const cleared = structuredClone(original);
  cleared.trial.inputRevision++;
  cleared.trial.recordRevision = crypto.randomUUID();
  const row = cleared.trial.inputs.positions[2];
  for (const field of [...row.observations.up, ...row.observations.down]) field.raw = "";
  const base = { ...key(original), kind: "save" as const, expectedStorageVersion: "v1" };
  const clear = await prepareWrite({ ...base, candidate: cleared });
  expect(decideWrite(clear, view(original))).toEqual(yes);
  const next = structuredClone(cleared);
  next.trial.inputRevision++;
  next.trial.recordRevision = crypto.randomUUID();
  next.trial.inputs.positions[2].targetMm = "600";
  const transfer = await prepareWrite({ ...base, candidate: next });
  expect(decideWrite(transfer, view(cleared))).toEqual(invalid);
  expect(decideWrite(await groupUpdates([clear, transfer]), view(original))).toEqual(invalid);
  next.trial.inputs.positions[2].targetMm = "500.00";
  expect(decideWrite(await prepareWrite({ ...base, candidate: next }), view(cleared))).toEqual(yes);
  expect(next.runs).toEqual(original.runs);
  expect(next.reports).toEqual(original.reports);
});
