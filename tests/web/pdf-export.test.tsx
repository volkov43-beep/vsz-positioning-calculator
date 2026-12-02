import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { draft } from "../../src/web/model";
import { prepareReport } from "../../src/reporting/snapshot";
import { pdfDefinition } from "../../src/reporting/pdf/layout";
import { exportGate, pdfFilename } from "../../src/reporting/pdf/export";
import { Report } from "../../src/web/Results";
import { freshSession } from "../../src/web/planModel";
import { newRecord } from "../../src/web/reportRecord";

const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (html: string) => { window: { document: Document } };
};
async function sample() {
  const request = draft(true);
  const result = await calculateAxis(request);
  const snapshot = await prepareReport(
    newRecord(request.trialId),
    request,
    result,
    freshSession(),
    () => true,
  );
  if (!snapshot) throw Error("Missing successful snapshot");
  const article = new JSDOM(
    renderToStaticMarkup(<Report snapshot={snapshot} />),
  ).window.document.querySelector("article")!;
  return { snapshot, article };
}

describe("local PDF", () => {
  it("uses the frozen screen document, all repeats, three vector charts and unconfirmed metadata", async () => {
    const { snapshot, article } = await sample();
    const net = vi.spyOn(globalThis, "fetch");
    try {
      const def = pdfDefinition(snapshot, article),
        content = JSON.stringify(def.content);
      expect(def.pageSize).toBe("A4");
      expect(def.pageOrientation).toBe("landscape");
      for (const p of snapshot.rows) expect(content).toContain(p.stats.positionId);
      expect(content).toContain("B̄ 0,8");
      expect(content).toContain("B 4");
      expect(content).toContain("M 2");
      expect(content).toContain("Не указано");
      expect(content).toContain("Реквизиты неполные");
      expect(content.match(/viewBox=\\"0 0 720 231/g)).toHaveLength(3);
      expect(content).toContain("мкм²");
      expect(content).toContain(snapshot.runKey.inputDigest);
      const tables = (def.content as { table?: { body: { text?: string }[][]; headerRows?: number } }[]).map(
        (b) => b.table,
      );
      const raw = tables.find((t) => t?.body[0][0].text === "Исходные наблюдения")!;
      expect(raw.headerRows).toBe(2);
      expect(raw.body.slice(2).flatMap((r) => r.slice(4).map((c) => c.text))).toEqual(
        snapshot.rows.flatMap((p) => [...p.down, ...p.up].map((o) => o.raw + " мкм")),
      );
      expect(net).not.toHaveBeenCalled();
    } finally {
      net.mockRestore();
    }
  });
  it("refuses a displaced report and uses an anonymous download filename", async () => {
    const { snapshot, article } = await sample();
    article.setAttribute("data-report-id", "another");
    expect(() => pdfDefinition(snapshot, article)).toThrow();
    expect(pdfFilename(snapshot)).toMatch(/^VSZ_Report_X_\d{4}-\d\d-\d\d_rev-1_[a-f0-9]{8}\.pdf$/);
  });
  it("passes the complete blob to the browser only after both active revision checks", async () => {
    const check = vi.fn(async () => true),
      deliver = vi.fn();
    await exportGate()(
      check,
      () => true,
      async () => new Blob(["example"]),
      deliver,
    );
    expect(check).toHaveBeenCalledTimes(2);
    expect(deliver).toHaveBeenCalledTimes(1);
  });
  it.each([1, 2])("rejects stale export at checkpoint %s", async (at) => {
    let calls = 0;
    const generate = vi.fn(async () => 1),
      send = vi.fn();
    await expect(
      exportGate()(
        async () => ++calls !== at,
        () => true,
        generate,
        send,
      ),
    ).rejects.toThrow("Обновите");
    expect(generate).toHaveBeenCalledTimes(at - 1);
    expect(send).not.toHaveBeenCalled();
  });
  it("blocks duplicate generation and drops an obsolete asynchronous result", async () => {
    let live = true,
      release!: () => void;
    const bytes = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gate = exportGate(),
      gen = vi.fn(() => bytes),
      send = vi.fn();
    const one = gate(
      async () => true,
      () => live,
      gen,
      send,
    );
    await gate(
      async () => true,
      () => live,
      gen,
      send,
    );
    live = false;
    release();
    await expect(one).rejects.toThrow();
    expect(gen).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });
  it("releases the lock after failure and allows a retry without publishing a partial file", async () => {
    const gate = exportGate(),
      send = vi.fn(),
      busy = vi.fn(),
      valid = async () => true;
    await expect(
      gate(
        valid,
        () => true,
        async () => {
          throw Error("memory");
        },
        send,
        busy,
      ),
    ).rejects.toThrow("memory");
    expect(send).not.toHaveBeenCalled();
    await gate(
      valid,
      () => true,
      async () => "complete",
      send,
      busy,
    );
    expect(send).toHaveBeenCalledWith("complete");
    expect(busy.mock.calls.flat()).toEqual([true, false, true, false]);
  });
});
