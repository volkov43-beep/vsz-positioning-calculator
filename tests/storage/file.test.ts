import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { canonicalSnapshot, snapshotDigest } from "../../src/core/snapshot";
import { prepareReport } from "../../src/reporting/snapshot";
import { draft, editorPosition } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { newRecord, revise } from "../../src/web/reportRecord";
import { deserializeTrialFile, openTrialFile, serializeTrialFile, type StoredPayload } from "../../src/storage/file";
import { captureRun, restoreRunResult } from "../../src/storage/runs";
import { freezeReport, restoreReport } from "../../src/storage/reports";
import { captureTrial } from "../../src/storage/trial";

const bytes = (s: string) => new TextEncoder().encode(s);

// Independent SHA implementation, also permits tests to inspect correctly re-sealed invalid payloads.
function seal(payload: unknown, version = "1.0") {
  const content = { formatVersion: version, payload, format: "vsz-trial" };
  const digest = createHash("sha256").update(canonicalSnapshot(content), "utf8").digest("hex");
  return bytes(JSON.stringify({ integrity: { digest, algorithm: "SHA-256" }, ...content }, null, 2));
}

async function example(): Promise<StoredPayload> {
  const request = { ...draft(true), runId: "synthetic-run" };
  const record = newRecord(request.trialId), plan = freshSession();
  record.reportMeta = { date: "2026-12-02", number: "DEMO-04A" };
  const result = await calculateAxis(request);
  const snapshot = await prepareReport(record, request, result, plan, () => true);
  if (!snapshot) throw Error("T06 не дал снимка");
  return { trial: await captureTrial(request, record, plan), runs: [await captureRun(result)], reports: [freezeReport(snapshot)] };
}

describe("vsz-trial 1.0 · граница файла", () => {
  it("читает исходники вместе с историей и открывает редактируемую копию для нового расчёта", async () => {
    const payload = await example();
    const original = payload.trial;
    const report = payload.reports[0];
    const newRequest = { ...draft(true), trialId: original.trialId, inputRevision: original.inputRevision + 1 };
    newRequest.inputs.positions[2].observations.up[4].raw = "0";
    const edited = revise({ ...report.reportSnapshot.record, reportMeta: { number: "DEMO-04B" } }, "description");
    payload.trial = await captureTrial(newRequest, edited, original.planning);

    const file = await serializeTrialFile(payload);
    expect(await deserializeTrialFile(file)).toEqual(payload);
    const opened = await openTrialFile(file);
    expect(opened.currentResult).toBeNull();
    expect(opened.currentReport).toBeNull();
    expect(opened.request.runId).toBe("draft");
    const old = restoreRunResult(opened.history.runs[0]);
    const historical = await restoreReport(opened.history.reports[0], old);
    expect(historical.runKey.inputDigest).toBe(await snapshotDigest(original.inputs));
    expect(historical.record.reportMeta.number).toBe("DEMO-04A");
    expect(historical.result.axis).toMatchObject({ B: 4, Bbar: 0.8, M: 2 });
    expect(historical.rows[2].up[4].raw).toBe("20");
    expect(opened.record.reportMeta.number).toBe("DEMO-04B");
    const result = await calculateAxis({ ...opened.request, runId: "new-run" });
    expect(result.state).toBe("research-computed");
    if (result.state === "research-computed") expect(Object.values(result.axis)).toEqual(Array(12).fill(0));
  });

  it("открывает опубликованный синтетический файл с эталонной суммой", async () => {
    const sample = await readFile(new URL("../../docs/meeting-04/examples/synthetic-draft.json", import.meta.url));
    const { request, history, currentResult } = await openTrialFile(sample);
    expect(JSON.parse(new TextDecoder().decode(sample)).integrity.digest)
      .toBe("d8c5d4f03ce97eb3e0d520ca9b97f69c0b43db58369f200720fe2ce335b6e80f");
    expect(request.inputs.positions[0].observations.up.map(o => o.raw)).toEqual(["−0,00100", "-0", "abc", null, " "]);
    expect(request.inputs.positions[0].observations.up[0].sourceUnit).toBe("mm");
    expect(history).toEqual({ runs: [], reports: [] });
    expect(currentResult).toBeNull();
  });

  it("сверяет канонический конверт независимо от порядка ключей и пробелов", async () => {
    const p = await example();
    const actual = JSON.parse(new TextDecoder().decode(await serializeTrialFile(p)));
    const independent = seal(p);
    expect(actual.integrity.digest).toBe(JSON.parse(new TextDecoder().decode(independent)).integrity.digest);
    expect(await deserializeTrialFile(independent)).toEqual(p);
  });

  it("различает повреждение raw, несовместимый формат и повреждённую структуру", async () => {
    const p = await example();
    const pretty = new TextDecoder().decode(seal(p));
    await expect(deserializeTrialFile(bytes(pretty.replace('"20"', '"21"')))).rejects.toMatchObject({ code: "FILE_INTEGRITY" });
    await expect(deserializeTrialFile(seal(p, "2.0"))).rejects.toMatchObject({ code: "FILE_VERSION" });
    await expect(deserializeTrialFile(bytes('{"format":"vsz-trial","format":"vsz-trial"}')))
      .rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  });

  it("допускает к просмотру подменённый и заново хешированный итог только в истории", async () => {
    const p = await example();
    const run = p.runs[0];
    if (run.state !== "research-computed") throw Error("Требуется T06");
    run.axis.B = "333";
    const opened = await openTrialFile(seal(p));
    expect(opened.currentResult).toBeNull();
    expect(opened.history.runs[0]).toMatchObject({ axis: { B: "333" } });
    expect(await calculateAxis({ ...opened.request, runId: "fresh-run" })).toMatchObject({ axis: { B: 4 } });
  });

  it("отклоняет расходящиеся снимки одной редакции даже с новой суммой конверта", async () => {
    const p = await example();
    p.trial.inputs.positions[2].observations.up[4].raw = "020";
    await expect(openTrialFile(seal(p))).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  });

  it("отклоняет разные паспорта под одним recordRevision", async () => {
    const p = await example();
    p.trial.reportMeta.number = "другой номер";
    await expect(openTrialFile(seal(p))).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  });

  it.each(["дубликат попытки", "дубликат отчёта", "потеряна попытка", "чужое испытание", "будущая редакция"] as const)
    ("%s с действительной контрольной суммой", async (problem) => {
      const p = await example();
      if (problem === "дубликат попытки") p.runs.push(p.runs[0]);
      if (problem === "дубликат отчёта") p.reports.push(p.reports[0]);
      if (problem === "потеряна попытка") p.runs = [];
      if (problem === "чужое испытание") p.runs[0].trialId = "other";
      if (problem === "будущая редакция") p.runs[0].inputRevision++;
      await expect(deserializeTrialFile(seal(p))).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
    });

  it("захватывает кандидат целиком до первой асинхронной операции", async () => {
    const p = await example();
    const previous = structuredClone(p);
    const pending = serializeTrialFile(p);
    p.trial.inputs.positions[0].observations.up[0].raw = "после фиксации";
    expect(await deserializeTrialFile(await pending)).toEqual(previous);
  });

  it("переносит матрицу из 2048 позиций, 20 480 адресов, запись в 4096 символов", async () => {
    const req = draft(false);
    req.inputs.positions = Array.from({ length: 2048 }, (_, i) => editorPosition("p" + i, String(i)));
    req.inputs.positions[2047].observations.down[4].raw = "0." + "0".repeat(4094);
    const trial = await captureTrial(req, newRecord(req.trialId), freshSession());
    const saved = await serializeTrialFile({ trial, runs: [], reports: [] });
    const { request } = await openTrialFile(saved);
    expect(await snapshotDigest(request.inputs)).toBe(await snapshotDigest(req.inputs));
    expect(request.inputs.positions.at(-1)?.observations.down[4].raw).toHaveLength(4096);
  }, 30000);
});

it.each(["input-revision-max", "planning-serial-max"])("opens and re-exports the exact supported boundary file %s", async name => {
  const url = new URL("../../docs/meeting-04/targeted-correction/" + name + ".vsz-trial.json", import.meta.url);
  const original = await readFile(url);
  const payload = await deserializeTrialFile(original);
  expect(payload.runs).toEqual([]);
  expect(payload.reports).toEqual([]);
  const t = payload.trial;
  expect([t.inputRevision, t.planning.serial]).toEqual(name === "input-revision-max"
    ? [Number.MAX_SAFE_INTEGER, 1] : [1, Number.MAX_SAFE_INTEGER]);
  expect(Buffer.from(await serializeTrialFile(payload))).toEqual(original);
});
