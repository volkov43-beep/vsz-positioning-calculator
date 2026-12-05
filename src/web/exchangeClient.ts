import FileWorker from "./exchange.worker?worker&inline";
import type { ExchangeCommand, ExchangeReply } from "./exchange.worker";
import { checkFileSize } from "../storage/json";

export function processFile(command: ExchangeCommand, signal: AbortSignal): Promise<Exclude<ExchangeReply, { action: "error" }>> {
  if (command.action === "read") checkFileSize(command.file.size);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new FileWorker({ name: "vsz-trial" });
    const timeout = setTimeout(() => {
      close(); reject(new Error("Обработка превысила две минуты. Проверьте объём книги и повторите попытку."));
    }, 120_000);
    function close() {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      worker.terminate();
    }
    function abort() { close(); reject(new DOMException("Операция отменена.", "AbortError")); }
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = worker.onmessageerror = () => {
      close();
      reject(new Error("SAVE_FAILED · Браузер прервал обработку файла. Повторите операцию в совместимой сборке."));
    };
    worker.onmessage = (e: MessageEvent<ExchangeReply>) => {
      close();
      if (e.data.action === "error") reject(new Error(e.data.message));
      else resolve(e.data);
    };
    try { worker.postMessage(command); }
    catch (error) { close(); reject(error); }
  });
}

export function downloadTrial(blob: Blob, name: string) {
  const link = document.createElement("a");
  if (!("download" in link) || !blob.size) throw new Error("SAVE_FAILED · Браузер не поддержал скачивание файла.");
  const url = URL.createObjectURL(blob);
  try {
    link.href = url;
    link.download = name;
    link.hidden = true;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
