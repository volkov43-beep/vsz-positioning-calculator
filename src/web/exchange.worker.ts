import { readExchangeFile, type ExportScope, type FileSources, type VerifiedFile } from "../storage/exchange";
import { checkFileSize } from "../storage/json";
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
  | { action: "read"; file: File }
  | { action: "prepare"; file: File; decision: ImportDecision }
  | { action: "template"; source?: FileSources["sources"] }
  | { action: "write"; source: FileSources; scope: ExportScope };
export type ExchangeReply =
  | { action: "read"; file: VerifiedFile }
  | { action: "preview"; preview: ExcelPreview }
  | { action: "prepare"; payload: StoredPayload; digest: string }
  | { action: "write"; blob: Blob }
  | { action: "error"; message: string };

const capture = (s: FileSources["sources"]) => captureTrial(s.request, s.record, s.planning, s.entryStatus);
async function process(command: ExchangeCommand): Promise<ExchangeReply> {
  if (command.action === "template") {
    const model = command.source ? await acceptedPlanTemplate(await capture(command.source)) : emptyTemplate();
    return { action: "write", blob: await writeWorkbook(model) };
  }
  if (command.action === "write") {
    const { sources, runs, reports } = command.source;
    const model = await exportWorkbook({ trial: await capture(sources), runs, reports }, command.scope);
    return { action: "write", blob: await writeWorkbook(model) };
  }
  const { file } = command;
  checkFileSize(file.size);
  if (!/\.(xlsx|json)$/i.test(file.name)) fail("Файл", "Выберите книгу XLSX или сохранённый файл испытания.");
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (![80, 75, 3, 4].every((byte, i) => signature[i] === byte)) {
    if (command.action !== "read") fail("Файл", "Формат изменился после предпросмотра.");
    return { action: "read", file: await readExchangeFile(new Uint8Array(await file.arrayBuffer())) };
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
