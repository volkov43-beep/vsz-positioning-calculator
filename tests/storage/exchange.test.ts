import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { canonicalSnapshot } from "../../src/core/snapshot";
import { readExchangeFile, trialFilename, writeExchangeFile } from "../../src/storage/exchange";
import { checkFileSize, FILE_LIMITS } from "../../src/storage/json";
import { captureRun } from "../../src/storage/runs";
import { draft, editorPosition } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { newRecord } from "../../src/web/reportRecord";
import { inspectFileTarget, sameFileTarget } from "../../src/web/fileTarget";
import type { LocalConfirmedTrial } from "../../src/storage/indexedDb";

function source(synthetic: boolean) {
  const request = { ...draft(synthetic), runId: "file-qa" };
  return { request, record: newRecord(request.trialId), planning: freshSession() };
}
function seal(file: Record<string, unknown>) {
  const { format, formatVersion, payload } = file;
  file.integrity = { algorithm: "SHA-256",
    digest: createHash("sha256").update(canonicalSnapshot({ format, formatVersion, payload })).digest("hex") };
  return new TextEncoder().encode(JSON.stringify(file));
}
describe("файловый обмен рабочей вкладки", () => {
  it("только источники проходят UTF-8 round-trip с десятичными строками, адресами и единицами", async () => {
    const sources = source(false);
    const row = sources.request.inputs.positions[0];
    const raw = ["-0,00100", "0", "-0", "abc", "1e-", "", " ", "1e-12", null, "0." + "0".repeat(4094)];
    [...row.observations.up, ...row.observations.down].forEach((o, i) => {
      o.raw = raw[i]; o.sourceUnit = i % 2 ? "mm" : "um";
    });
    row.observations.up = [...row.observations.up].reverse();
    const file = await readExchangeFile(await writeExchangeFile({ sources, runs: [], reports: [] }));
    expect(file.payload.trial.inputs).toEqual(sources.request.inputs);
    expect(file.counts.entered).toBe(8);
    expect(file.payload.runs).toEqual([]);
  });
  it.each([true, false])("сверяет полный успешный или диагностический исторический результат (T06=%s)", async synthetic => {
    const sources = source(synthetic);
    const run = await captureRun(await calculateAxis(sources.request));
    const bytes = await writeExchangeFile({ sources, runs: [run], reports: [] });
    expect((await readExchangeFile(bytes)).payload.runs).toEqual([run]);
    const envelope = JSON.parse(new TextDecoder().decode(bytes));
    const altered = envelope.payload.runs[0];
    if (synthetic) altered.axis.B = "333";
    else altered.errors[0].message = "Учебная подмена сообщения";
    await expect(readExchangeFile(seal(envelope))).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  });
  it("проверяет размер до чтения, допускает границу и ограничивает одну матрицу редактора", async () => {
    expect(() => checkFileSize(FILE_LIMITS.bytes)).not.toThrow();
    expect(() => checkFileSize(FILE_LIMITS.bytes + 1)).toThrow(expect.objectContaining({ code: "FILE_RESOURCE_LIMIT" }));
    const sources = source(false);
    sources.request.inputs.positions = Array.from({ length: 2049 }, (_, i) => editorPosition("p" + i));
    await expect(writeExchangeFile({ sources, runs: [], reports: [] })).rejects.toMatchObject({ code: "FILE_RESOURCE_LIMIT" });
  });
  it("формирует имя из оси, даты и редакции", () => {
    expect(trialFilename(" X/уч ", 11, new Date(2026, 11, 2))).toBe("VSZ_Trial_X-уч_2026-12-02_rev-11.vsz-trial.json");
    expect(trialFilename("../", 2, new Date(2026, 0, 1))).toBe("VSZ_Trial_axis_2026-01-01_rev-2.vsz-trial.json");
  });
  it("сверяет весь агрегат, в том числе историю, поколение и токен записи", async () => {
    const sources = source(true);
    const file = await readExchangeFile(await writeExchangeFile({ sources, runs: [], reports: [] }));
    const head = { trialId: sources.request.trialId, storageVersion: "s1", deleted: false };
    const stored: LocalConfirmedTrial = { ...head, generation: "g", savedAt: "2026-12-02T00:00:00Z",
      runDates: {}, contentDigest: file.digest, payload: file.payload };
    const repo = { fileSlot: async () => ({ ok: true as const, value: { head, generation: "g" } }),
      read: async () => ({ ok: true as const, value: stored }) };
    const same = await inspectFileTarget(repo, file);
    expect(same.kind).toBe("same");
    const full = await readExchangeFile(await writeExchangeFile({ sources, runs: [await captureRun(await calculateAxis(sources.request))], reports: [] }));
    expect((await inspectFileTarget(repo, full)).kind).toBe("different");
    head.deleted = true;
    const deleted = await inspectFileTarget(repo, full);
    expect(deleted.kind).toBe("deleted");
    expect(sameFileTarget(same, deleted)).toBe(false);
    expect(sameFileTarget({ kind: "new", generation: "a" }, { kind: "new", generation: "b" })).toBe(false);
  });
});
