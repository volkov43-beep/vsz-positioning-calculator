import { calculateAxis } from "../../src/core/axis";
import { canonicalSnapshot } from "../../src/core/snapshot";
import { prepareApply, propose } from "../../src/planning";
import { prepareReport } from "../../src/reporting/snapshot";
import type { StoredPayload } from "../../src/storage/file";
import { IndexedTrialRepository, trialDbVersion, type LocalReply } from "../../src/storage/indexedDb";
import { rememberPositionIds } from "../../src/storage/positionHistory";
import { freezeReport } from "../../src/storage/reports";
import { prepareWrite, separateCopy } from "../../src/storage/repository";
import { captureRun } from "../../src/storage/runs";
import { captureTrial } from "../../src/storage/trial";
import { draft, editorPosition } from "../../src/web/model";
import { activeTrial, freshSession, planRequest, teachingForm } from "../../src/web/planModel";
import { newRecord, revise } from "../../src/web/reportRecord";

// Run from a temporary Playwright profile. Every database here has its own unique test name.
const testName = () => "vsz-test.meeting-04b." + crypto.randomUUID();
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}
function ok<T>(reply: LocalReply<T>): T {
  if (!reply.ok) throw Error(reply.code + " " + reply.message);
  return reply.value;
}
function rejected(reply: LocalReply<unknown>, code: string) {
  assert(!reply.ok && reply.code === code, "Expected " + code + ": " + JSON.stringify(reply));
}
function equal(actual: unknown, expected: unknown, message: string) {
  assert(canonicalSnapshot(actual) === canonicalSnapshot(expected), message);
}

async function example(previousTargetMm?: string) {
  const source = draft(false);
  if (previousTargetMm) source.inputs.positions[0].targetMm = previousTargetMm;
  source.origin = { kind: "synthetic", sourceId: "04b-idb" };
  const form = teachingForm(), planning = { ...freshSession(), form };
  const active = activeTrial(source, planning);
  const accepted = await propose(await planRequest(active, form));
  const applied = await prepareApply(active, accepted, accepted.version);
  assert(applied.state === "ready", "synthetic plan");
  const request = { ...source, inputRevision: applied.receipt.inputRevision + 1, inputs: applied.inputs, runId: "browser-test-run" };
  for (const row of request.inputs.positions) {
    for (const o of [...row.observations.up, ...row.observations.down]) o.raw = "0";
  }
  const first = request.inputs.positions[0];
  first.observations.up = [...first.observations.up].reverse();
  first.observations.up[2].raw = "−0,00100";
  first.observations.up[2].sourceUnit = "mm";
  const session = { ...planning, accepted, receipt: applied.receipt, frame: accepted.request.passport.frame,
    serial: planning.serial + 1, form: { ...form, end: "850,00" } };
  const record = revise(newRecord(source.trialId), "plan");
  record.reportMeta.title = "Проверка IndexedDB";
  record.reportMeta.date = "2026-12-02";
  record.conditions.temperatures = [{ id: "bench", location: "Учебный стенд", start: "20,01", end: "20.05" }];
  record.presentation.showObservations = true;
  record.conditions.fields.instrumentId = "SYNTH-04Б";
  const trial = await captureTrial(request, record, session);
  const result = await calculateAxis(request);
  assert(result.state === "research-computed", "synthetic trial must calculate");
  const snapshot = await prepareReport(record, request, result, session, () => true);
  assert(snapshot, "synthetic report");
  const payload: StoredPayload = { trial, runs: [await captureRun(result)], reports: [freezeReport(snapshot)] };
  return { payload, snapshot };
}
function req<T>(r: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    r.addEventListener("success", () => resolve(r.result));
    r.addEventListener("error", () => reject(r.error));
  });
}
function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
type SaveKind = "create" | "save" | "checkpoint" | "append-run" | "fix-report";
async function prepare(candidate: StoredPayload, generation: string, expected: string | null, kind: SaveKind) {
  const key = { generation, trialId: candidate.trial.trialId, operationId: crypto.randomUUID(), candidate };
  if (kind === "create") return prepareWrite({ ...key, expectedStorageVersion: null, kind });
  assert(expected !== null, "expected storageVersion");
  return prepareWrite({ ...key, expectedStorageVersion: expected, kind });
}

export async function verifyNativeRepository() {
  const name = testName();
  const results: string[] = [];
  const a = new IndexedTrialRepository({ name }), b = new IndexedTrialRepository({ name });
  const { payload, snapshot } = await example();
  const { generation } = ok(await a.list()).stamp;
  const { trialId } = payload.trial;
  const blankHistory = { trial: payload.trial, runs: [], reports: [] };
  const create = await prepare(blankHistory, generation, null, "create"), s1 = ok(await a.commit(create));
  equal(ok(await b.read(trialId))?.payload, blankHistory, "cross-connection raw and accepted-plan round trip");
  equal(ok(await b.commit(create)), s1, "create retry");
  assert(ok(await b.list()).entries.length === 1, "retry must not add another record");
  const withRun = { ...payload, reports: [] };
  const append = await prepare(withRun, generation, s1.storageVersion, "append-run");
  const runAt = "2026-12-02T08:00:00.000Z";
  const s2 = ok(await a.commit(append, undefined, { [snapshot.runKey.runId]: runAt }));
  equal(ok(await b.commit(append)), s2, "append retry");
  const fix = await prepare(payload, generation, s2.storageVersion, "fix-report");
  const s3 = ok(await a.commit(fix, () => snapshot));
  equal(ok(await b.commit(fix, () => snapshot)), s3, "fix retry");
  const confirmed = ok(await b.read(trialId));
  equal(confirmed?.payload, payload, "entire independently read payload");
  assert(confirmed?.runDates[snapshot.runKey.runId] === runAt, "historical run time");
  assert(ok(await a.list()).entries[0].ready, "verified numerical readiness");
  results.push("real open/create/read; mixed units and reordered repeats; accepted plan; run/report history; three idempotent retries");

  const newer = structuredClone(payload);
  newer.trial.inputs.positions[0].observations.down[0].raw = "1e-";
  newer.trial.recordRevision = crypto.randomUUID();
  newer.trial.inputRevision++;
  const acceptedWrite = await prepare(newer, generation, s3.storageVersion, "save");
  const stale = await prepare(payload, generation, s3.storageVersion, "save");
  const saved = ok(await a.commit(acceptedWrite));
  rejected(await b.commit(stale), "SAVE_CONFLICT");
  equal(ok(await b.read(trialId))?.payload, newer, "a stale writer changed data");
  const listing = ok(await a.list()).entries[0];
  assert(!listing.ready && listing.enteredCount === listing.positionCount * 10, "invalid but entered cell");
  results.push("stale second connection rejected; invalid source preserved; separate entry count and numerical readiness");

  const check = await prepare(newer, generation, saved.storageVersion, "checkpoint");
  const c = ok(await a.commit(check));
  equal(ok(await b.readCheckpoint(trialId, check.intent.operationId))?.payload, newer, "checkpoint");
  const copied = separateCopy(newer, { trialId: crypto.randomUUID(), recordRevision: crypto.randomUUID(), createdAt: new Date().toISOString() });
  const copy = await prepareWrite({ kind: "copy", generation, trialId: copied.trial.trialId, operationId: crypto.randomUUID(),
    expectedStorageVersion: null, source: { trialId, storageVersion: c.storageVersion }, candidate: copied });
  ok(await a.commit(copy));
  equal(ok(await b.read(copied.trial.trialId))?.payload, copied, "copy metadata, raw and independent empty history");

  // Interrupt the actual transaction after a successful put. Acknowledging that request would be premature.
  const pending = await prepare(newer, generation, c.storageVersion, "save");
  let aborted = false;
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    const write = put.call(this, value, key);
    if (this.name === "snapshots") write.addEventListener("success", () => { this.transaction.abort(); aborted = true; });
    return write;
  };
  try { rejected(await a.commit(pending), "SAVE_FAILED"); }
  finally { IDBObjectStore.prototype.put = put; }
  assert(aborted, "successful put followed by native transaction abort");
  assert(ok(await b.read(trialId))?.storageVersion === c.storageVersion, "abort changed head");
  equal(ok(await b.read(trialId))?.payload, newer, "abort changed payload");
  assert(!ok(await b.lookupReceipt(pending.intent)), "aborted receipt survived");
  const afterRetry = ok(await a.commit(pending));
  results.push("checkpoint; independent copy; successful put followed by native abort; prior head, snapshot and receipts intact; retry succeeded");

  // Introduce a single corrupted payload in this isolated profile and verify the other record is still readable.
  const db = await req(indexedDB.open(name, trialDbVersion));
  const tx = db.transaction("snapshots", "readwrite"), completion = done(tx), snapshots = tx.objectStore("snapshots");
  const raw = await req(snapshots.get(copied.trial.trialId));
  snapshots.put({ ...raw, payloadJson: raw.payloadJson.replace("1e-", "2e-") });
  await completion;
  rejected(await b.read(copied.trial.trialId), "SAVE_FAILED");
  equal(ok(await b.read(trialId))?.payload, newer, "unrelated record not isolated");
  db.close();
  results.push("single corrupt snapshot rejected without clearing catalogue or neighbouring trial");

  const deletion = await prepareWrite({ kind: "delete", generation, trialId, operationId: crypto.randomUUID(), expectedStorageVersion: afterRetry.storageVersion });
  const deleted = ok(await a.commit(deletion));
  equal(ok(await b.commit(deletion)), deleted, "delete retry");
  assert(!ok(await b.read(trialId)) && !ok(await b.readCheckpoint(trialId, check.intent.operationId)), "deletion left related objects");
  rejected(await b.commit(acceptedWrite), "SAVE_CONFLICT");
  const clear = { operationId: crypto.randomUUID(), expected: ok(await a.list()).stamp };
  const neighbouringDb = indexedDB.open(testName());
  neighbouringDb.onupgradeneeded = () => neighbouringDb.result.createObjectStore("otherApp").put("untouched", "key");
  const neighbour = await req(neighbouringDb);
  const cleared = ok(await a.clearAll(clear));
  equal(ok(await b.clearAll(clear)), cleared, "clear retry");
  rejected(await b.commit(create), "SAVE_CONFLICT");
  assert(ok(await b.list()).entries.length === 0, "clear left entries");
  assert(await req(neighbour.transaction("otherApp").objectStore("otherApp").get("key")) === "untouched", "unrelated DB changed");
  neighbour.close();
  a.close(); b.close();
  results.push("delete + clear atomically remove related records; retries and old-tab resurrection checked");
  return results;
}

// The physical v1 schema is the first supported version. Route an open to v2 only in this test,
// allowing native blocked/upgradeneeded/versionchange events to exercise migration policy.
export async function verifyCheckpointReservations() {
  const repo = new IndexedTrialRepository({ name: testName() });
  const { generation } = ok(await repo.list()).stamp;
  const source = draft(false);
  const input = { ...source, inputs: { ...source.inputs, positions: [...source.inputs.positions, editorPosition("checkpoint-only", "700")] } };
  const record = newRecord(input.trialId);
  const planning = freshSession();
  const first = { trial: await captureTrial(input, record, planning), runs: [], reports: [] };
  const saved = ok(await repo.commit(await prepare(first, generation, null, "create")));
  const checked = ok(await repo.commit(await prepare(first, generation, saved.storageVersion, "checkpoint")));
  const moved = structuredClone(first);
  moved.trial.inputRevision++;
  moved.trial.recordRevision = crypto.randomUUID();
  moved.trial.inputs.positions.at(-1)!.targetMm = "701";
  rejected(await repo.commit(await prepare(moved, generation, checked.storageVersion, "save")), "INVALID_TRANSITION");
  equal(ok(await repo.read(input.trialId))!.payload, first, "direct checkpoint-only move mutated original");
  const next = { ...input, inputRevision: input.inputRevision + 1, inputs: {
    ...input.inputs, positions: input.inputs.positions.filter(row => row.positionId !== "checkpoint-only"),
  } };
  const last = { ...first, trial: await captureTrial(next, revise(record, "description"), planning) };
  ok(await repo.commit(await prepare(last, generation, checked.storageVersion, "save")));
  repo.close();
  const reopened = ok(await repo.read(input.trialId))!;
  assert(reopened.checkpointPositionIds?.includes("checkpoint-only"), "ID present only in an older checkpoint was released");
  assert(reopened.checkpointTargetIds?.includes("checkpoint-only"), "physical checkpoint target not bound");
  assert(!reopened.checkpointTargetIds?.includes("p01"), "blank draft row has no physical checkpoint coordinate");
  moved.trial.inputRevision = last.trial.inputRevision + 1;
  moved.trial.recordRevision = crypto.randomUUID();
  rejected(await repo.commit(await prepare(moved, generation, reopened.storageVersion, "save")), "INVALID_TRANSITION");
  equal(ok(await repo.read(input.trialId))!.storageVersion, reopened.storageVersion, "reinsert changed the token");
  equal(reopened.payload, last, "ID reservation must not add a position to the matrix");
  const unrelated = draft(false);
  const other = { trial: await captureTrial(unrelated, newRecord(unrelated.trialId), planning), runs: [], reports: [] };
  ok(await repo.commit(await prepare(other, generation, null, "create")));
  assert(!ok(await repo.read(unrelated.trialId))!.checkpointPositionIds?.includes("checkpoint-only"), "foreign checkpoint leaked IDs");
  const { payload } = await example("321");
  payload.trial = { ...payload.trial, ...revise(payload.trial, "engineering"), planning: freshSession() };
  const historyId = payload.reports[0].reportSnapshot.acceptedPlan!.request.previousTargets!.positions[0].positionId;
  assert(!payload.trial.inputs.positions.some(row => row.positionId === historyId) &&
    !payload.runs.some(run => run.inputSnapshot.positions.some(row => row.positionId === historyId)), "expected report-only ID");
  ok(await repo.commit(await prepare(payload, generation, null, "create")));
  const reportOnly = ok(await repo.read(payload.trial.trialId))!;
  const ids = new Set<string>();
  rememberPositionIds(ids, reportOnly.payload);
  assert(ids.has(historyId), "old report's previousTargets must reserve the ID");
  const fromReport = structuredClone(payload);
  fromReport.trial.inputRevision++;
  fromReport.trial.recordRevision = crypto.randomUUID();
  fromReport.trial.inputs.positions = [...fromReport.trial.inputs.positions, editorPosition(historyId, "654")];
  rejected(await repo.commit(await prepare(fromReport, generation, reportOnly.storageVersion, "save")), "INVALID_TRANSITION");
  equal(ok(await repo.read(payload.trial.trialId))!.storageVersion, reportOnly.storageVersion, "report-only binding lost");
  repo.close();
  return ["checkpoint-only historical ID after reopening; original matrix and neighbouring trial isolated",
    "report-only ID in the stored historical proposal with no live plan or matching run position"];
}

export async function verifyOpening() {
  const name = testName();
  const { payload } = await example();
  let changed = 0;
  const repo = new IndexedTrialRepository({ name, onVersionChange: () => changed++ });
  const { generation } = ok(await repo.list()).stamp;
  const saved = ok(await repo.commit(await prepare(payload, generation, null, "create")));
  const held = await req(indexedDB.open(name, 1));
  let upgrade: IDBOpenDBRequest | undefined, blockedEvent = false;
  const nextVersionFactory = Object.create(indexedDB) as IDBFactory;
  nextVersionFactory.open = (dbName: string) => {
    upgrade = indexedDB.open(dbName, 2);
    upgrade.addEventListener("blocked", () => { blockedEvent = true; });
    return upgrade;
  };
  const upgrading = new IndexedTrialRepository({ name, factory: nextVersionFactory });
  const refused = await upgrading.list();
  rejected(refused, "STORAGE_UNAVAILABLE");
  assert(blockedEvent && changed === 1 && upgrade, "native blocked + versionchange sequence");
  const aborted = req(upgrade).then(() => false, () => true);
  held.close();
  assert(await aborted, "abandoned migration must abort");
  const recovered = ok(await repo.read(saved.trialId));
  assert(recovered?.storageVersion === saved.storageVersion, "failed migration changed version");
  equal(recovered.payload, payload, "failed migration changed data");

  const higher = await req(indexedDB.open(name, 2));
  higher.close();
  rejected(await repo.list(), "STORAGE_UNAVAILABLE");
  const inspect = await req(indexedDB.open(name, 2));
  const snapshot = await req(inspect.transaction("snapshots").objectStore("snapshots").get(saved.trialId));
  assert(snapshot.storageVersion === saved.storageVersion, "VersionError deleted valid data");
  inspect.close();
  rejected(await new IndexedTrialRepository({name: testName(), factory: null}).list(), "STORAGE_UNAVAILABLE");
  return ["native blocked and versionchange; refused upgrade rolls back preserving every source; higher DB version rejected; unavailable factory"];
}

// The Python driver lowers Chromium's per-origin quota *after* the baseline transaction commits.
export async function quotaBaseline() {
  const name = testName(), test = new IndexedTrialRepository({ name });
  const { payload } = await example();
  const { generation } = ok(await test.list()).stamp;
  const saved = ok(await test.commit(await prepare(payload, generation, null, "create")));
  test.close();
  return { name, trialId: saved.trialId, version: saved.storageVersion };
}
export async function quotaProbe({name, trialId, version}: {name: string; trialId: string; version: string}) {
  const test = new IndexedTrialRepository({name});
  const old = ok(await test.read(trialId));
  assert(old?.storageVersion === version, "browser restart lost saved version");
  const candidate = structuredClone(old.payload);
  candidate.trial.recordRevision = crypto.randomUUID();
  const noise = () => Array.from({length: 16}, () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32768));
    return btoa(String.fromCharCode(...bytes));
  }).join("");
  for (const key of ["notes", "title", "basis", "organization"]) candidate.trial.reportMeta[key] = noise();
  const pending = await prepare(candidate, old.generation, version, "save");
  const failure = await test.commit(pending);
  rejected(failure, "SAVE_FAILED");
  const after = ok(await test.read(trialId));
  assert(after?.storageVersion === version, "quota failure changed saved head");
  equal(after.payload, old.payload, "quota rollback");
  test.close();
  return failure.ok ? "" : failure.message;
}

// Seed units supported by storage/core but not creatable through the manual UI (which starts in µm).
// The test runner uses a fresh browser profile for this UI case.
export async function restoredMatrix() {
  const db = new IndexedTrialRepository(), { payload } = await example();
  const { trial } = payload, first = trial.inputs.positions[0];
  first.observations.up.find(o => o.repeat === 1)!.raw = null;
  trial.inputRevision++;
  trial.recordRevision = crypto.randomUUID();
  const { generation } = ok(await db.list()).stamp;
  ok(await db.commit(await prepare(payload, generation, null, "create")));
  db.close();
  return { trialId: trial.trialId, positionId: first.positionId, revision: trial.inputRevision, target: first.targetMm };
}
export async function readRestoredMatrix(trialId: string) {
  const db = new IndexedTrialRepository();
  const state = ok(await db.read(trialId));
  db.close();
  assert(state, "missing restored matrix");
  const first = state.payload.trial.inputs.positions[0];
  return { revision: state.payload.trial.inputRevision, coords: first.targetMm, up: first.observations.up };
}
