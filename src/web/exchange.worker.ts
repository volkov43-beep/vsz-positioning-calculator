import { withU } from "../storage/uncertainty";
import { template, type Context, type Preview, type Selection } from "../excel/horizontal";
import { inspect, stage, type Decision } from "./ux03gMeasurements/transfer";
import type { StoredTrial } from "../storage/trial";
import { describeFile, readRecovery, writeRecovery, writeExchangeFile, readExchangeFile, type ExportScope, type FileSources, type VerifiedFile } from "../storage/exchange";
import { checkFileSize, parseJsonBytes } from "../storage/json";
import { CoreIssue } from "../core/diagnostics";
import { snapshotDigest } from "../core/snapshot";
import { captureTrial } from "../storage/trial";
import { FileValidationError, fail } from "../storage/validation";
import type { StoredPayload } from "../storage/file";
import {
  acceptedPlanTemplate,
  emptyTemplate,
  exportWorkbook,
  prepareCandidate,
  previewWorkbook,
  type ExcelPreview,
  type ImportDecision,
} from "../excel/workbook";
import { bound, limits } from "../excel/schema";
import { readWorkbook } from "../excel/ooxml/read";
import { writeWorkbook } from "../excel/ooxml/write";

export type ExchangeCommand =
  | { action:"blank"; context:Context; mode:Selection["mode"] }
  | { action:"compare"; file:File; context:Context; selection:Selection; decision?:Decision }
  | { action: "read"; file: File }
  | { action: "prepare"; file: File; decision: ImportDecision }
  | { action: "template"; source?: FileSources["sources"] }
  | { action: "backup" | "json"; source: FileSources }
  | { action: "write"; source: FileSources; scope: ExportScope };
export type ExchangeReply =
  | { action:"comparison"; review:Preview }
  | { action:"staged"; trial:StoredTrial }
  | { action: "read"; recovery?: boolean; file: VerifiedFile }
  | { action: "preview"; preview: ExcelPreview }
  | { action: "prepare"; payload: StoredPayload; digest: string }
  | { action: "write"; blob: Blob }
  | { action: "error"; message: string };

const capture = (s: FileSources["sources"]) => captureTrial(s.request, s.record, s.planning, s.entryStatus);
async function process(command: ExchangeCommand): Promise<ExchangeReply> {
  if (command.action === "blank") {
    const bytes = await template(command.context.trial,command.mode);
    return { action:"write",blob:new Blob([bytes],{ type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }) };
  }
  if (command.action === "compare") {
    const { file, context, selection, decision } = command;
    bound(file.size,limits.fileBytes,"XLSX");
    const bytes = new Uint8Array(await file.arrayBuffer());
    return decision ? { action:"staged", trial:await stage(bytes,context,selection,decision) }
      : { action:"comparison", review:await inspect(bytes,context,selection) };
  }
  if (command.action === "template") {
    const model = command.source ? await acceptedPlanTemplate(await capture(command.source)) : emptyTemplate();
    return { action: "write", blob: await writeWorkbook(model) };
  }
  if (command.action === "backup" || command.action === "json") {
    const { sources, runs, reports } = command.source;
    const bytes = command.action === "backup"
      ? await writeRecovery({ trial: await capture(sources), runs, reports, ...withU(command.source.uncertainty) })
      : await writeExchangeFile(command.source);
    if (command.action === "backup") await readRecovery(bytes);
    else await readExchangeFile(bytes);
    return { action: "write", blob: new Blob([new Uint8Array(bytes)], { type: "application/json" }) };
  }
  if (command.action === "write") {
    const { sources, runs, reports } = command.source;
    const model = await exportWorkbook({ trial: await capture(sources), runs, reports, ...withU(command.source.uncertainty) }, command.scope);
    return { action: "write", blob: await writeWorkbook(model) };
  }
  if (!("file" in command)) throw Error("Неизвестная команда.");
  const { file } = command;
  checkFileSize(file.size);
  if (!/\.(xlsx|json)$/i.test(file.name)) fail("Файл", "Выберите книгу XLSX или сохранённый файл испытания.");
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (![80, 75, 3, 4].every((byte, i) => signature[i] === byte)) {
    if (command.action !== "read") fail("Файл", "Формат изменился после предпросмотра.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const envelope = parseJsonBytes(bytes);
    if (envelope && typeof envelope === "object" && "format" in envelope && envelope.format === "vsz-local-recovery")
      return { action: "read", recovery: true, file: await describeFile(await readRecovery(bytes)) };
    return { action: "read", file: await readExchangeFile(bytes) };
  }
  bound(file.size, limits.fileBytes, "XLSX");
  const workbook = await readWorkbook(new Uint8Array(await file.arrayBuffer()));
  if (command.action === "prepare") {
    const payload = await prepareCandidate(workbook, command.decision);
    return { action: "prepare", payload, digest: await snapshotDigest(payload) };
  }
  const preview = await previewWorkbook(workbook);
  if (preview.state === "rejected") throw new Error(preview.message);
  return { action: "preview", preview };
}

self.onmessage = async (e: MessageEvent<ExchangeCommand>) => {
  try {
    self.postMessage(await process(e.data));
  } catch (error) {
    const message =
      error instanceof FileValidationError || error instanceof CoreIssue
        ? error.code + " · " + error.message
        : error instanceof Error
          ? error.message
          : "Не удалось обработать файл испытания.";
    self.postMessage({ action: "error", message } satisfies ExchangeReply);
  }
};
