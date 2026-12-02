import { readExchangeFile, writeExchangeFile, type FileSources, type VerifiedFile } from "../storage/exchange";
import { checkFileSize } from "../storage/json";
import { CoreIssue } from "../core/diagnostics";
import { FileValidationError } from "../storage/validation";

export type ExchangeCommand = { action: "read"; file: File } | { action: "write"; source: FileSources };
export type ExchangeReply = { action: "read"; file: VerifiedFile } | { action: "write"; blob: Blob } | { action: "error"; message: string };

// Only the compiled program is a worker script. The selected file is read as local bytes.
self.onmessage = async (e: MessageEvent<ExchangeCommand>) => {
  try {
    let reply: ExchangeReply;
    if (e.data.action === "read") {
      checkFileSize(e.data.file.size);
      const file = await readExchangeFile(new Uint8Array(await e.data.file.arrayBuffer()));
      reply = { action: "read", file };
    } else {
      const bytes = await writeExchangeFile(e.data.source);
      reply = { action: "write", blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/json;charset=utf-8" }) };
    }
    self.postMessage(reply);
  } catch (error) {
    const message = error instanceof FileValidationError ? error.code + " · " + error.message :
      error instanceof CoreIssue && error.code === "DIGEST_UNAVAILABLE" ? error.code + " · " + error.message :
      "SAVE_FAILED · Обработка файла прервана. Проверьте доступ к файлу и повторите операцию.";
    self.postMessage({ action: "error", message } satisfies ExchangeReply);
  }
};
