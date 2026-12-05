import { fail, list, object } from "../storage/validation";
import { bound, limits } from "./schema";

export interface Archive {
  bytes: number; count: number; digest: string;
  chunks: { index: number; bytes: number; data: string }[];
}
async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
export async function packArchive(input: Uint8Array): Promise<Archive> {
  bound(input.length, limits.archiveBytes, "_Архив");
  if (!input.length) fail("_Архив", "Пустой архив.");
  const bytes = Uint8Array.from(input);
  const chunks: Archive["chunks"] = [];
  for (let start = 0; start < bytes.length; start += limits.chunkBytes) {
    const part = bytes.subarray(start, start + limits.chunkBytes);
    chunks.push({ index: chunks.length + 1, bytes: part.length, data: btoa(String.fromCharCode(...part)) });
  }
  return { bytes: bytes.length, count: chunks.length, digest: await sha256(bytes), chunks };
}
export async function unpackArchive(value: unknown) {
  const a = object(value, "_Архив", ["bytes", "count", "digest", "chunks"]);
  const { bytes, count, digest } = a;
  if (typeof bytes !== "number" || bytes < 1) fail("_Архив!B1", "Некорректная длина архива.");
  bound(bytes, limits.archiveBytes, "_Архив!B1");
  const chunks = list(a.chunks, "_Архив");
  if (count !== Math.ceil(bytes / limits.chunkBytes) || count !== chunks.length)
    fail("_Архив!B2", "Неполный набор фрагментов.");
  if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) fail("_Архив!B3", "Неверный вид контрольной суммы.");
  const output = new Uint8Array(bytes);
  for (const [i, item] of chunks.entries()) {
    const at = "_Архив!A" + (5 + i);
    const c = object(item, at, ["index", "bytes", "data"]);
    const offset = i * limits.chunkBytes, length = Math.min(limits.chunkBytes, bytes - offset);
    if (c.index !== i + 1 || c.bytes !== length || typeof c.data !== "string" || c.data.length !== 4 * Math.ceil(length / 3))
      fail(at, "Нарушены порядок или длина фрагмента.");
    let binary: string;
    try { binary = atob(c.data); } catch { return fail(at, "Повреждён текст фрагмента."); }
    if (binary.length !== length || btoa(binary) !== c.data) fail(at, "Неканоническое кодирование фрагмента.");
    for (let j = 0; j < length; j++) output[offset + j] = binary.charCodeAt(j);
  }
  if (await sha256(output) !== digest) fail("_Архив!B3", "Контрольная сумма архива не совпала.", "FILE_INTEGRITY");
  return output;
}

/** Bound replay and report materialisation work before handing an envelope to the existing validators. */
export function checkHistoryBudget(payload: unknown) {
  const p = object(payload, "payload", ["trial", "runs", "reports"]);
  const runs = list(p.runs, "runs"), reports = list(p.reports, "reports");
  bound(runs.length, limits.runs, "runs");
  bound(reports.length, limits.reports, "reports");
  const counts = new Map<string, number>();
  let positions = 0, events = 0;
  for (const item of runs) {
    if (!item || typeof item !== "object" || !("runId" in item) || typeof item.runId !== "string" ||
        !("inputSnapshot" in item)) fail("runs", "Нет адресуемого входного снимка.");
    const input = object(item.inputSnapshot, "inputSnapshot", ["axis", "profile", "positions"]);
    const n = list(input.positions, "inputSnapshot.positions").length;
    bound(n, limits.positions, "inputSnapshot.positions");
    counts.set(item.runId, n);
    positions += n;
    bound(positions, limits.historicalPositions, "runs[].inputSnapshot");
  }
  for (const report of reports) {
    if (!report || typeof report !== "object" || !("issuances" in report) ||
        !("runId" in report) || typeof report.runId !== "string") fail("reports", "Нет событий или ссылки на расчёт.");
    events += list(report.issuances, "issuances").length;
    positions += counts.get(report.runId) ?? 0;
    bound(events, limits.issuances, "reports[].issuances");
    bound(positions, limits.historicalPositions, "reports[].reportSnapshot");
  }
}
