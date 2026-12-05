import { describe, expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { prepareReport, type ReportSnapshot } from "../../src/reporting/snapshot";
import type { LocalConfirmedTrial, LocalReceipt, LocalReply } from "../../src/storage/indexedDb";
import { decideWrite, type PreparedWrite, type ReadCurrentReport } from "../../src/storage/repository";
import { LocalSession, type LocalSources } from "../../src/web/localSession";
import { restoreTrial } from "../../src/storage/trial";
import { readExchangeFile, writeExchangeFile } from "../../src/storage/exchange";
import { draft } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { newRecord, revise } from "../../src/web/reportRecord";

function deferred() {
  let done!: () => void;
  const promise = new Promise<void>(resolve => { done = resolve; });
  return { promise, done };
}
const ok = <T>(value: T) => ({ ok: true as const, value });
const version = "g";
class Memory {
  entries = new Map<string, LocalConfirmedTrial>();
  receipts = new Map<string, LocalReceipt>();
  calls: PreparedWrite[] = [];
  afterCommit?: () => Promise<void>;
  dropResponse = false;

  async list() { return ok({ stamp: { generation: version, catalogueVersion: "c" }, entries: [] }); }
  async readHead(id: string) {
    const row = this.entries.get(id);
    return ok(row ? { trialId: id, storageVersion: row.storageVersion, deleted: false } : null);
  }
  async commit(op: PreparedWrite, current?: ReadCurrentReport, dates: Readonly<Record<string,string>> = {}): Promise<LocalReply<LocalReceipt>> {
    this.calls.push(op);
    const id = op.intent.trialId, row = this.entries.get(id);
    const result = decideWrite(op, { generation: version, priorReceipt: this.receipts.get(op.intent.operationId) ?? null,
      target: row ? { head: { trialId: id, storageVersion: row.storageVersion, deleted: false }, payload: row.payload } : null,
      readCurrentReport: current });
    if (result.state === "refused") return { ok: false, code: result.code, message: result.code };
    const old = this.receipts.get(op.intent.operationId);
    if (old) return ok(old);
    const storageVersion = "s" + (this.receipts.size + 1), savedAt = new Date().toISOString();
    const receipt = { trialId: id, storageVersion, generation: version, operationId: op.intent.operationId,
      savedAt, fingerprint: op.fingerprint };
    this.receipts.set(op.intent.operationId, receipt);
    this.entries.set(id, { trialId: id, payload: JSON.parse(op.payloadJson!), generation: version,
      storageVersion, runDates: { ...dates }, savedAt });
    if (this.afterCommit) await this.afterCommit();
    if (this.dropResponse) {
      this.dropResponse = false;
      return { ok: false, code: "SAVE_FAILED", message: "Ответ потерян" };
    }
    return ok(receipt);
  }
}
function sources(): LocalSources {
  const request = { ...draft(true), runId: crypto.randomUUID() };
  return { request, record: newRecord(request.trialId), planning: freshSession() };
}
function edit(source: LocalSources, raw: string): LocalSources {
  const request = structuredClone(source.request);
  request.inputRevision++;
  request.inputs.positions[2].observations.up[4].raw = raw;
  return { ...source, request, record: revise(source.record, "description") };
}
async function result(s: LocalSources) {
  const run = await calculateAxis(s.request);
  const report = await prepareReport(s.record, s.request, run, s.planning, () => true);
  if (!report) throw Error("Синтетический расчёт должен завершиться.");
  return { run, report };
}

describe("очередь сохранения локального испытания", () => {
  it("возвращает переданную на проверку запись в черновики при первой правке входов", async () => {
    const db = new Memory(), first = sources(), session = new LocalSession(db, () => null);
    session.start({ ...first, entryStatus: "submitted" });
    expect(await session.save()).toBe(true);
    const saved = db.entries.get(first.request.trialId)!;
    expect(saved.payload.trial.entryStatus).toBe("submitted");
    session.open(saved);
    session.changed(edit(first, "0,"));
    expect(await session.save()).toBe(true);
    expect(db.entries.get(first.request.trialId)!.payload.trial.entryStatus).toBe("draft");
  });
  it("сохраняет при первом явном действии точные источники, предыдущий расчёт и прежний снимок", async () => {
    const db = new Memory(), first = sources(), { run, report } = await result(first);
    let live: ReportSnapshot | null = report;
    const session = new LocalSession(db, () => live);
    session.start(first);
    expect(session.completed(run)).toBe(true);
    expect(session.completed(run)).toBe(false);
    expect(session.fix(report)).toBe(true);
    expect(session.issued(report, "pdf-handed-to-browser")).toBe(true);
    live = null;
    const next = edit(first, "0,");
    session.changed(next);
    expect(session.fix(report)).toBe(false);
    expect(db.calls).toHaveLength(0);
    expect(await session.save()).toBe(true);
    const saved = db.entries.get(first.request.trialId)!;
    expect(saved.payload.trial.inputs.positions[2].observations.up[4].raw).toBe("0,");
    expect(saved.payload.runs[0].inputSnapshot.positions[2].observations.up[4].raw).toBe("20");
    expect(saved.payload.reports[0].issuances).toHaveLength(1);
    expect(db.calls.map(c => c.intent.kind)).toEqual(["create"]);
    session.open(saved);
    expect(session.getSnapshot().history).toEqual({ runs: saved.payload.runs, reports: saved.payload.reports });
    expect(session.getSnapshot().auto).toBe(false);
    expect(session.getSnapshot().dirty).toBe(false);
  });

  it("после подтверждения записи упорядочивает принятые действия, даже если просмотр уже отозван", async () => {
    const db = new Memory(), s = sources(), { run, report } = await result(s);
    let live: ReportSnapshot | null = report;
    const session = new LocalSession(db, () => live);
    session.start(s);
    await session.save();
    session.completed(run);
    session.issued(report, "print-requested");
    session.changed(edit(s, "0"));
    live = null;
    expect(session.issued(report, "pdf-handed-to-browser")).toBe(false);
    expect(await session.save()).toBe(true);
    expect(db.calls).toHaveLength(2);
    expect(db.calls.flatMap(c => (c.transitions ?? [c]).map(step => step.intent.kind)))
      .toEqual(["create", "append-run", "fix-report", "record-issuance", "save"]);
    const p = db.entries.get(s.request.trialId)!.payload;
    expect(p.runs).toHaveLength(1);
    expect(p.reports[0].issuances.map(e => e.action)).toEqual(["print-requested"]);
  });

  it("схлопывает быстрый ввод и оставляет новые правки несохранёнными до второго complete", async () => {
    const db = new Memory(), s = sources(), session = new LocalSession(db, () => null);
    session.start(s);
    await session.save();
    const during = deferred(), firstAck = deferred(), second = deferred(), secondAck = deferred();
    let call = 0;
    db.afterCommit = () => {
      if (++call === 1) { during.done(); return firstAck.promise; }
      second.done(); return secondAck.promise;
    };
    const a = edit(s, "1"), b = edit(a, "1e"), c = edit(b, "1e-"), d = edit(c, "1e-2");
    session.changed(a);
    session.changed(b);
    const pending = session.save();
    await during.promise;
    session.changed(c);
    session.changed(d);
    firstAck.done();
    await second.promise;
    expect(session.getSnapshot()).toMatchObject({ dirty: true, state: "saving", storageVersion: "s2" });
    secondAck.done();
    expect(await pending).toBe(true);
    expect(db.calls).toHaveLength(3);
    expect(db.entries.get(s.request.trialId)?.payload.trial.inputs.positions[2].observations.up[4].raw).toBe("1e-2");
    expect(session.getSnapshot()).toMatchObject({ state: "saved", dirty: false, storageVersion: "s3" });
  });

  it("does not enable autosave before the first confirmation or on an unnamed legacy record", async () => {
    const db = new Memory(), s = sources(), session = new LocalSession(db, () => null);
    session.start(s);
    session.setAuto(true);
    expect(session.getSnapshot().auto).toBe(false);
    expect(db.calls).toHaveLength(0);
    // Simulate an old record which pre-dates the UI naming requirement.
    await session.save();
    session.open(db.entries.get(s.request.trialId)!);
    session.setAuto(true);
    expect(session.getSnapshot().auto).toBe(false);
    const named = { ...s, record: revise({ ...s.record, reportMeta: { title: "Ось X" } }, "description") };
    session.changed(named);
    await session.save();
    session.setAuto(true);
    expect(session.getSnapshot().auto).toBe(true);
    session.changed({ ...named, record: revise({ ...named.record, reportMeta: { title: " " } }, "description") });
    expect(session.getSnapshot()).toMatchObject({ auto: false, dirty: true });
    expect(db.entries.get(s.request.trialId)?.payload.trial.reportMeta.title).toBe("Ось X");
  });

  it("keeps a cleared title in memory if it arrives during the first manual write", async () => {
    const db = new Memory(), s = sources(), session = new LocalSession(db, () => null);
    const started = deferred(), acknowledge = deferred();
    db.afterCommit = () => { started.done(); return acknowledge.promise; };
    s.record.reportMeta.title = "Исходное название";
    session.start(s);
    const saving = session.save();
    await started.promise;
    session.changed({ ...s, record: revise({ ...s.record, reportMeta: { title: "   " } }, "description") });
    acknowledge.done();
    expect(await saving).toBe(false);
    expect(session.getSnapshot()).toMatchObject({ state: "dirty", dirty: true });
    expect(db.entries.get(s.request.trialId)?.payload.trial.reportMeta.title).toBe("Исходное название");
  });

  it("при отключении автосохранения заканчивает начатую операцию и оставляет следующий ввод в памяти", async () => {
    const db = new Memory(), s = sources(), session = new LocalSession(db, () => null, undefined, 1);
    s.record.reportMeta.title = "Проверка автосохранения";
    session.start(s);
    await session.save();
    const started = deferred(), done = deferred(), settled = deferred();
    db.afterCommit = () => { started.done(); return done.promise; };
    session.setAuto(true);
    session.changed(edit(s, "a"));
    await started.promise;
    session.setAuto(false);
    session.changed(edit(edit(s,"a"), "ab"));
    session.subscribe(() => { if (session.getSnapshot().state === "dirty") settled.done(); });
    done.done();
    await settled.promise;
    expect(db.calls).toHaveLength(2);
    expect(db.entries.get(s.request.trialId)!.payload.trial.inputs.positions[2].observations.up[4].raw).toBe("a");
  });

  it("сохраняет промежуточную пустую строку перед удалением явно очищенной позиции", async () => {
    const db = new Memory(), s = sources(), session = new LocalSession(db, () => null);
    session.start(s);
    await session.save();
    const clean = edit(s, "");
    for (const d of ["up", "down"] as const)
      for (const o of clean.request.inputs.positions[2].observations[d]) o.raw = "";
    session.changed(clean);
    const next = structuredClone(clean);
    next.request.inputRevision++;
    next.record = revise(clean.record, "engineering");
    next.request.inputs.positions = next.request.inputs.positions.filter((_, i) => i !== 2);
    session.changed(next);
    expect(await session.save()).toBe(true);
    expect(db.calls).toHaveLength(2);
    expect(db.calls.flatMap(c => (c.transitions ?? [c]).map(step => step.intent.kind))).toEqual(["create", "save", "save"]);
    const intermediary = JSON.parse(db.calls[1].transitions![0].payloadJson!);
    expect(intermediary.trial.inputs.positions[2].observations.up[4].raw).toBe("");
    expect(db.entries.get(s.request.trialId)!.payload.trial.inputs.positions).toHaveLength(4);
  });

  it("после потери ответа повторяет тот же operationId и не дублирует историю", async () => {
    const db = new Memory(), s = sources(), { run } = await result(s);
    const session = new LocalSession(db, () => null);
    session.start(s);
    await session.save();
    session.completed(run);
    db.dropResponse = true;
    expect(await session.save()).toBe(false);
    expect(session.getSnapshot()).toMatchObject({ dirty: true, state: "error", storageVersion: "s1" });
    session.changed(edit(s, "0"));
    expect(await session.save()).toBe(true);
    expect(db.calls[2]).toBe(db.calls[1]);
    expect(db.entries.get(s.request.trialId)?.payload.runs).toHaveLength(1);
  });

  it("отклоняет устаревший токен, самостоятельная копия содержит только исходники проигравшей вкладки", async () => {
    const db = new Memory(), s = sources();
    const a = new LocalSession(db, () => null), b = new LocalSession(db, () => null);
    a.start(s);
    await a.save();
    b.open(db.entries.get(s.request.trialId)!);
    a.changed(edit(s, "800"));
    b.changed(edit(s, "−0,00100"));
    expect(await a.save()).toBe(true);
    expect(await b.save()).toBe(false);
    expect(b.getSnapshot()).toMatchObject({ state: "conflict", dirty: true, storageVersion: "s1" });
    db.dropResponse = true;
    expect(await b.fork()).toBeNull();
    const copy = await b.fork();
    expect(copy?.trialId).not.toBe(s.request.trialId);
    expect(copy?.payload).toMatchObject({ runs: [], reports: [], trial: { origin: s.request.origin } });
    expect(copy?.payload.trial.inputs.positions[2].observations.up[4].raw).toBe("−0,00100");
    expect(db.entries.get(s.request.trialId)!.payload.trial.inputs.positions[2].observations.up[4].raw).toBe("800");
    expect(db.entries.size).toBe(2);
  });
  it.each(["изменён", "удалён"])("копия сохраняет исходники, исходная история остаётся в сессии, оригинал %s", async mode => {
    const db = new Memory(), source = sources();
    const writer = new LocalSession(db, () => null);
    writer.start(source);
    await writer.save();
    const next = edit(source, "−0,00700"), { run, report } = await result(next);
    const session = new LocalSession(db, () => report);
    session.open(db.entries.get(source.request.trialId)!);
    writer.changed(edit(source, "1,50"));
    await writer.save();
    if (mode === "удалён") db.entries.delete(source.request.trialId);
    session.changed(next);
    session.completed(run);
    session.issued(report, "pdf-handed-to-browser");
    expect(await session.save()).toBe(false);
    const preserved = structuredClone(session.getSnapshot().history);
    expect(session.pendingHistory()).toEqual({ runs: 1, reports: 1, issuances: 1 });
    expect(await session.fork()).toBeNull();
    expect(session.getSnapshot()).toMatchObject({ state: "conflict", dirty: true, history: preserved });
    const copy = [...db.entries.values()].find(r => r.trialId !== source.request.trialId)!;
    expect(copy.payload.trial.inputs).toEqual(next.request.inputs);
    expect(copy.payload).toMatchObject({ runs: [], reports: [] });
    expect(preserved.reports[0]).toMatchObject({ reportId: report.reportId, runId: run.key.runId,
      issuances: [{ action: "pdf-handed-to-browser" }] });
  });

  it("отдельно считает новую выдачу ранее подтверждённого отчёта", async () => {
    const db = new Memory(), source = sources(), { run, report } = await result(source);
    const session = new LocalSession(db, () => report);
    session.start(source);
    session.completed(run);
    session.issued(report, "print-requested");
    await session.save();
    expect(session.pendingHistory()).toEqual({ runs: 0, reports: 0, issuances: 0 });
    session.issued(report, "pdf-handed-to-browser");
    const writer = new LocalSession(db, () => null);
    writer.open(db.entries.get(source.request.trialId)!);
    writer.changed(edit(source, "7"));
    await writer.save();
    expect(await session.save()).toBe(false);
    expect(session.pendingHistory()).toEqual({ runs: 0, reports: 0, issuances: 1 });
    expect(await session.fork()).toBeNull();
    expect(session.getSnapshot().history.reports[0].issuances.map(e => e.action))
      .toEqual(["print-requested", "pdf-handed-to-browser"]);
  });

  it("захватывает несохранённые расчёты, отчёты и выдачи для полного файла в обход недоступной записи", async () => {
    const db = new Memory(), s = sources(), { run, report } = await result(s);
    const session = new LocalSession(db, () => report);
    session.start(s);
    session.completed(run);
    session.issued(report, "pdf-handed-to-browser");
    const version = session.fileVersion;
    const bare = await session.fileSources("sources", version);
    const full = await session.fileSources("history", version);
    expect(bare).toMatchObject({ runs: [], reports: [] });
    expect(full.runs.map(r => r.runId)).toEqual([run.key.runId]);
    expect(full.reports[0]).toMatchObject({ reportId: report.reportId, issuances: [{ action: "pdf-handed-to-browser" }] });
    expect(db.calls).toHaveLength(0);
    expect(session.getSnapshot().dirty).toBe(true);
    session.changed(edit(s, "0"));
    await expect(session.fileSources("history", version)).rejects.toThrow("Редакция");
  });

  it("восстанавливает файл в памяти, явная первая запись сохраняет тот же граф одной операцией", async () => {
    const db = new Memory(), s = sources(), { run, report } = await result(s);
    const session = new LocalSession(db, () => report);
    session.start(s);
    session.completed(run);
    session.issued(report, "pdf-handed-to-browser");
    const { payload } = await readExchangeFile(await writeExchangeFile(await session.fileSources("history", session.fileVersion)));
    const reopened = new LocalSession(db, () => null);
    reopened.openFile(restoreTrial(payload.trial), payload, version);
    expect(reopened.getSnapshot()).toMatchObject({ state: "dirty", auto: false, storageVersion: null, savedAt: null, dirty: true });
    expect(reopened.getSnapshot().history).toEqual({ reports: payload.reports, runs: payload.runs });
    expect(db.calls).toHaveLength(0);
    expect(await reopened.save()).toBe(true);
    expect(db.calls.map(op => op.intent.kind)).toEqual(["create"]);
    expect(db.entries.get(s.request.trialId)?.payload).toEqual(payload);
  });

  it("после смены испытания поздний ответ не переносит статус и историю в новую запись", async () => {
    const db = new Memory(), s = sources(), session = new LocalSession(db, () => null);
    const started = deferred(), finish = deferred();
    db.afterCommit = () => { started.done(); return finish.promise; };
    session.start(s);
    const pending = session.save();
    await started.promise;
    session.start(sources());
    finish.done();
    expect(await pending).toBe(false);
    expect(session.getSnapshot()).toMatchObject({ state: "disabled", storageVersion: null, dirty: false,
      history: { runs: [], reports: [] } });
  });
});
