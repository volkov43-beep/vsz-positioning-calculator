import { describe, expect, it, vi } from "vitest";
import { IndexedTrialRepository } from "../../src/storage/indexedDb";

/** Controlled open handshakes complement the integration suite on the browser's own IDB transactions. */
function openHandshake() {
  const requests: IDBOpenDBRequest[] = [];
  const open = vi.fn(() => {
    const r = {} as IDBOpenDBRequest;
    requests.push(r);
    return r;
  });
  const factory = { open } as unknown as IDBFactory;
  return { requests, open, repository: new IndexedTrialRepository({ factory }) };
}

describe("IndexedDB · открытие и отказ", () => {
  it("не открывает БД при создании адаптера и даёт повтор после заблокированного открытия", async () => {
    const { repository, requests, open } = openHandshake();
    expect(open).not.toHaveBeenCalled();
    const a = repository.list();
    requests[0].onblocked!.call(requests[0], {} as IDBVersionChangeEvent);
    expect(await a).toMatchObject({ ok: false, code: "STORAGE_UNAVAILABLE", message: expect.stringContaining("заблокировано") });
    const b = repository.list();
    requests[1].onerror!.call(requests[1], {} as Event);
    expect(await b).toMatchObject({ ok: false, code: "STORAGE_UNAVAILABLE" });
    expect(open).toHaveBeenCalledTimes(2);
    const close = vi.fn();
    Object.assign(requests[0], { result: { close } });
    requests[0].onsuccess!.call(requests[0], {} as Event);
    expect(close).toHaveBeenCalledOnce();
  });

  it("завершает ожидание очереди открытий и отказывается от позднего обновления схемы", async () => {
    vi.useFakeTimers();
    try {
      const { repository, requests } = openHandshake();
      const a = repository.list();
      await vi.runAllTimersAsync();
      expect(await a).toMatchObject({ code: "STORAGE_UNAVAILABLE" });
      const abort = vi.fn();
      Object.assign(requests[0], { transaction: { abort } });
      requests[0].onupgradeneeded!.call(requests[0], { oldVersion: 0 } as IDBVersionChangeEvent);
      expect(abort).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("объясняет отказ при новой несовместимой версии", async () => {
    const { repository, requests } = openHandshake();
    const a = repository.list();
    Object.assign(requests[0], { error: new DOMException("higher version", "VersionError") });
    requests[0].onerror!.call(requests[0], {} as Event);
    expect(await a).toMatchObject({ code: "STORAGE_UNAVAILABLE", message: expect.stringContaining("более новой") });
  });

  it("отвечает контролируемым отказом при отсутствии или запрете IndexedDB", async () => {
    const factory = { open: () => { throw Error("open denied"); } } as unknown as IDBFactory;
    for (const candidate of [null, factory]) {
      const repo = new IndexedTrialRepository({ factory: candidate });
      expect(await repo.read("синтетика")).toMatchObject({ ok: false, code: "STORAGE_UNAVAILABLE" });
    }
  });
});
