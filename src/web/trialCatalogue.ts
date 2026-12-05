import { useCallback, useEffect, useRef, useState } from "react";
import type { IndexedTrialRepository, TrialListing } from "../storage/indexedDb";
import { prepareWrite, separateCopy, type CatalogueStamp, type StorageReply } from "../storage/repository";
import type { TrialName } from "./TrialNaming";

export function valueOf<T>(reply: StorageReply<T>): T {
  if (reply.ok) return reply.value;
  if ("message" in reply && typeof reply.message === "string") throw new Error(reply.message);
  throw new Error(reply.code === "SAVE_CONFLICT"
    ? "Каталог изменился в другой вкладке. Обновите список и проверьте выбранную редакцию."
    : "Не удалось прочитать или записать данные в этом браузере.");
}

export function useTrialCatalogue(repo: IndexedTrialRepository, visible: boolean, savedAt: string | null) {
  const [entries, setEntries] = useState<TrialListing[]>([]);
  const [stamp, setStamp] = useState<CatalogueStamp | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const serial = ++sequence.current;
    setBusy(true);
    try {
      const list = valueOf(await repo.list(true));
      if (sequence.current !== serial) return;
      setEntries(list.entries);
      setStamp(list.stamp);
      setError("");
      return list;
    } catch (e) {
      if (sequence.current === serial) setError(e instanceof Error ? e.message : "Хранилище недоступно.");
    } finally {
      if (sequence.current === serial) setBusy(false);
    }
  }, [repo]);

  useEffect(() => {
    if (!visible) return;
    void refresh();
    const focused = () => { void refresh(); };
    window.addEventListener("focus", focused);
    return () => { sequence.current++; window.removeEventListener("focus", focused); };
  }, [visible, savedAt, refresh]);

  function generation() {
    if (!stamp) throw new Error("Обновите каталог перед операцией.");
    return stamp.generation;
  }
  async function copy(entry: TrialListing, requestName: (meta: TrialName) => Promise<TrialName | null>) {
    const currentGeneration = generation();
    const saved = valueOf(await repo.read(entry.trialId));
    if (!saved || saved.storageVersion !== entry.storageVersion || currentGeneration !== saved.generation)
      throw new Error("Выбранное испытание изменилось. Обновите список перед копированием.");
    const meta = saved.payload.trial.reportMeta;
    const name = await requestName({ title: meta.title ?? "", notes: meta.notes ?? "" });
    if (!name) return;
    const trialId = crypto.randomUUID();
    const candidate = separateCopy(saved.payload, {
      trialId, recordRevision: crypto.randomUUID(), createdAt: new Date().toISOString(),
    }, meta.title?.trim() ? undefined : name);
    const op = await prepareWrite({ kind: "copy", generation: currentGeneration, trialId,
      expectedStorageVersion: null, operationId: crypto.randomUUID(), source: {
        trialId: entry.trialId, storageVersion: entry.storageVersion,
      }, candidate });
    valueOf(await repo.commit(op));
  }
  async function remove(entry: TrialListing) {
    const op = await prepareWrite({ kind: "delete", generation: generation(), trialId: entry.trialId,
      expectedStorageVersion: entry.storageVersion, operationId: crypto.randomUUID() });
    valueOf(await repo.commit(op));
  }
  async function clear(expected: CatalogueStamp) {
    valueOf(await repo.clearAll({ expected, operationId: crypto.randomUUID() }));
  }
  return { entries, stamp, error, busy, refresh, copy, remove, clear };
}
