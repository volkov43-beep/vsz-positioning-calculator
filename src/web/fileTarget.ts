import type { VerifiedFile } from "../storage/exchange";
import type { IndexedTrialRepository, LocalConfirmedTrial } from "../storage/indexedDb";

export type FileTarget =
  | { kind: "new"; generation: string }
  | { kind: "deleted"; generation: string; version: string }
  | { kind: "same" | "different"; generation: string; version: string; stored: LocalConfirmedTrial }
  | { kind: "offline" | "unreadable"; reason: string };

type Repository = Pick<IndexedTrialRepository, "fileSlot" | "read">;

export async function inspectFileTarget(repo: Repository, file: VerifiedFile): Promise<FileTarget> {
  const id = file.payload.trial.trialId;
  const slot = await repo.fileSlot(id);
  if (!slot.ok) return { kind: slot.code === "STORAGE_UNAVAILABLE" ? "offline" : "unreadable", reason: slot.message };
  const { generation, head } = slot.value;
  if (!head) return { kind: "new", generation };
  if (head.deleted) return { kind: "deleted", generation, version: head.storageVersion };
  const record = await repo.read(id);
  if (!record.ok) return { kind: record.code === "STORAGE_UNAVAILABLE" ? "offline" : "unreadable", reason: record.message };
  const stored = record.value;
  if (!stored || stored.storageVersion !== head.storageVersion || stored.generation !== generation)
    throw new Error("SAVE_CONFLICT · Запись каталога изменилась во время проверки. Повторите предпросмотр.");
  return { kind: stored.contentDigest === file.digest ? "same" : "different", generation,
    version: stored.storageVersion, stored };
}

export function sameFileTarget(a: FileTarget, b: FileTarget) {
  return a.kind === b.kind && ("generation" in a ? "generation" in b && a.generation === b.generation : true) &&
    ("version" in a ? "version" in b && a.version === b.version : true);
}
