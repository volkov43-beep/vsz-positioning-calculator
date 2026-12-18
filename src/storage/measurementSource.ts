import { snapshotDigest } from "../core/snapshot";
import type { Preview } from "../excel/horizontal";
import { convert, conversionVersion, pair, unitFor } from "../excel/horizontal/plan";
import { limits } from "../excel/schema";
import { fail, id, list, object, oneOf, string } from "./validation";

export type Review = Extract<Preview, { state: "preview" }>;
type Candidate = Review["candidate"];
export type Strategy = "preserve" | "replace" | "separate";
type Evidence = {
  version: 1;
  mode: Candidate["selection"]["mode"];
  sha256: string;
  chunks: string[];
  selection: Candidate["selection"];
  guard: Candidate["guard"];
  templateId: string | null;
  token: string;
  strategy: Strategy;
  cells: Candidate["readings"];
  changes: Review["changes"];
};
export type Source = Evidence & { digest: string };

export function sourceBytes(s: Source) {
  const data = atob(s.chunks.join(""));
  return Uint8Array.from(data, ch => ch.charCodeAt(0));
}
async function sha(bytes: Uint8Array<ArrayBuffer>) {
  const d = await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(d), v => v.toString(16).padStart(2,"0")).join("");
}
export async function archive(bytes: Uint8Array, c: Candidate, changes: Review["changes"], strategy: Strategy): Promise<Source> {
  const copy = new Uint8Array(bytes);
  if (await sha(copy) !== c.guard.sha256) fail("XLSX","После проверки книга изменилась.");
  const chunks: string[] = [];
  // 24 KiB is a multiple of three, so only the last base64 block has padding.
  for (let i=0; i<copy.length; i+=24576) chunks.push(btoa(String.fromCharCode(...copy.subarray(i,i+24576))));
  const evidence: Evidence = { version: 1, mode: c.selection.mode, sha256: c.guard.sha256, chunks,
    guard: c.guard, selection: c.selection, templateId: c.templateId, token: c.token, strategy, cells: c.readings, changes };
  return { ...evidence, digest: await snapshotDigest(evidence) };
}
const path = "protocol.imports";
export function readSource(value: unknown): Source {
  const v = object(value,path,["version","mode","sha256","chunks","selection","guard","templateId","token",
    "strategy","cells","changes","digest"]);
  const mode = oneOf(v.mode,path,["achieved","deviation"]);
  oneOf(v.strategy,path,["preserve","replace","separate"]);
  for (const hash of [v.digest,v.sha256,v.token]) if (!/^[a-f0-9]{64}$/.test(id(hash,path))) fail(path,"Нужен SHA-256.");
  const chunks = list(v.chunks,path);
  if (v.version !== 1 || !chunks.length || chunks.length > Math.ceil(limits.fileBytes/24576) ||
      chunks.some(block => string(block,path).length > 32768)) fail(path,"Версия или объём исходной книги.");
  const selection = object(v.selection,path,["mode","format","unit"],["axis","origin","confirmTypeAndUnit","order"]);
  const legacy = oneOf(selection.format,path,["legacy","horizontal"]) === "legacy";
  if (mode !== selection.mode || selection.unit !== unitFor(mode) || (legacy ?
      (v.templateId !== null || selection.confirmTypeAndUnit !== true || selection.order !== "↓ ↑" ||
        !id(selection.axis,path) || !["measurement","example"].includes(string(selection.origin,path))) :
      !/^[a-f0-9]{64}$/.test(id(v.templateId,path)))) fail(path,"Не подтверждён тип книги.");
  const guard = object(v.guard,path,["issuedRevision","trialId","recordRevision","inputRevision","inputDigest",
    "trialDigest","serial","planBasisRevision","fingerprint","storageVersion","draftRevision","sha256"]);
  const cells = list(v.cells,path);
  if (guard.sha256 !== v.sha256 || cells.length < 50 || cells.length % 10 || cells.length > limits.positions*10)
    fail(path,"Нарушена связь с источником.");
  list(v.changes,path);
  const seen = new Set<string>();
  for (const entry of cells) {
    const r = object(entry,path,["sha256","sheet","address","positionId","ordinal","direction","arrow","repeat",
      "targetMm","targetLexeme","targetType","mode","unit","type","lexeme","canonical","deviationUm","observation","conversionVersion"]);
    const dir = oneOf(r.direction,path,["down","up"]);
    if (typeof r.ordinal !== "number" || !Number.isInteger(r.ordinal) || r.ordinal < 1 || r.ordinal > cells.length/10 ||
        typeof r.repeat !== "number" || !Number.isInteger(r.repeat) || r.repeat < 1 || r.repeat > 5 ||
        r.address !== pair(r.ordinal-1)[dir==="down"?0:1]+(3+r.repeat) || seen.has(r.address) ||
        r.arrow !== (dir==="down"?"↓":"↑") || r.conversionVersion !== conversionVersion ||
        r.sha256 !== v.sha256 || r.mode !== mode || r.unit !== selection.unit) fail(path,"Адрес или единицы источника изменились.");
    seen.add(r.address);
    const raw = r.lexeme === null ? null : string(r.lexeme,path);
    const source = r.type === "n" ? string(r.canonical,path) : raw;
    if (convert(mode,unitFor(mode),source,string(r.targetMm,path)) !== r.deviationUm)
      fail(path,"Отклонение расходится с источником.");
  }
  return value as Source;
}
export async function checkSources(sources: Source[] = []) {
  for (const s of sources) {
    const { digest, ...data } = s;
    if (await snapshotDigest(data) !== digest || await sha(sourceBytes(s)) !== s.sha256 ||
        await snapshotDigest({ guard: s.guard, selection: s.selection }) !== s.token)
      fail(path,"Не совпадает контрольная сумма книги или сравнения.","FILE_INTEGRITY");
  }
}
