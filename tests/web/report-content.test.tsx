import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { calculateAxis, demoProfile } from "../../src/core/axis";
import { draft } from "../../src/web/model";
import { blockedPositionEdit, freshSession } from "../../src/web/planModel";
import { newRecord, updateRecord } from "../../src/web/reportRecord";
import { prepareReport, quantity } from "../../src/reporting/snapshot";
import { chartData, fraction } from "../../src/reporting/chart";
import { Report } from "../../src/web/Results";
import { fixtureRequest } from "../core/fixture-input";

const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (html: string) => { window: { document: Document } };
};
const plan = freshSession();
async function sample(req = draft(true)) {
  const record = newRecord(req.trialId),
    result = await calculateAxis(req);
  if (result.state !== "research-computed") throw Error(result.errors[0].message);
  const snap = await prepareReport(record, req, result, plan, () => true);
  if (!snap) throw Error("Missing snapshot");
  return { req, result, record, snap };
}
const dom = (s: Awaited<ReturnType<typeof sample>>["snap"]) =>
  new JSDOM(renderToStaticMarkup(<Report snapshot={s} />)).window.document;

describe("engineering report", () => {
  it("renders exactly the twelve current axis values and all repeats, including signed Bbar", async () => {
    const { snap, result } = await sample();
    const doc = dom(snap);
    const numbers = [...doc.querySelectorAll<HTMLDataElement>("[data-metric]")];
    expect(Object.fromEntries(numbers.map((el) => [el.dataset.metric, Number(el.value)]))).toEqual(
      result.axis,
    );
    expect(numbers).toHaveLength(12);
    expect(doc.querySelectorAll(".eng-raw")).toHaveLength(50);
    expect(doc.querySelectorAll('[title="Не применяется"]')).toHaveLength(6);
    expect(result.axis).toMatchObject({ B: 4, Bbar: 0.8, M: 2 });
    expect(doc.body.textContent).toContain("Реквизиты неполные");
  });
  it.each([
    "valid/T04-negative-reversal",
    "valid/T08-variable-m12",
    "transformed/P03-mm-input",
    "valid/P01-tiny-scatter",
  ])("preserves independent corpus case %s across report tables and layers", async (path) => {
    const fixture = JSON.parse(
      readFileSync(new URL("../fixtures/v1/cases/" + path + ".json", import.meta.url), "utf8"),
    );
    const { snap, result } = await sample(fixtureRequest(fixture, demoProfile));
    const doc = dom(snap);
    expect(doc.querySelectorAll(".eng-raw")).toHaveLength(fixture.positions.length * 10);
    expect(
      [...doc.querySelectorAll("data[data-metric]")].map((el) => Number(el.getAttribute("value"))),
    ).toEqual(Object.values(result.axis));
    if (path.includes("T04")) expect(doc.querySelector('[data-metric="Bbar"]')?.textContent).toContain("−");
    if (path.includes("T08")) expect(snap.rows.length).toBe(12);
    if (path.includes("mm-input"))
      expect(doc.querySelector(".eng-raw")?.parentElement?.textContent).toMatch(/ мм$/);
    expect(chartData(snap, "up").rows).toHaveLength(result.positionCount);
  });
  it("shows an established profile violation on the cover and in the method section", async () => {
    const req = draft(true);
    req.inputs.positions = req.inputs.positions.slice(0, 4);
    const { snap } = await sample(req);
    const doc = dom(snap);
    const label = "Вне поддерживаемого профиля";
    expect(doc.querySelector("article > section:first-child")?.textContent).toContain(label);
    expect([...doc.querySelectorAll("dd")].filter(el => el.textContent === label)).toHaveLength(2);
  });
  it("joins by stable ID and repeat with mixed raw units and a reversed source series", async () => {
    const req = draft(true),
      p = req.inputs.positions[2];
    p.observations.up = [...p.observations.up].reverse();
    Object.assign(p.observations.up[0], { raw: "+0,02000", sourceUnit: "mm" });
    const { record, result } = await sample(req);
    result.positions.reverse();
    const s = await prepareReport(
      updateRecord(record, req.inputs, { view: "showObservations", enabled: true }),
      req,
      result,
      plan,
      () => true,
    );
    const row = s!.rows[2];
    expect(row.stats.positionId).toBe("p03");
    expect(row.up[4]).toEqual({ repeat: 5, raw: "+0,02000", sourceUnit: "mm", um: 20 });
    expect(row.stats.up.mean).toBe(4);
    expect(chartData(s!, "down").dots.every((o) => o.um === 0)).toBe(true);
    expect(chartData(s!, "up").dots).toHaveLength(25);
    const doc = dom(s!),
      table = doc.querySelector("td .eng-raw")!.closest("table")!;
    expect(table.tBodies[0].rows[0].cells[3].textContent).toBe("↓");
    expect(table.tBodies[0].rows[5].cells[8].textContent).toBe("+0,02000 мм");
    const reversed = await prepareReport(
      updateRecord(s!.record, req.inputs, { view: "downFirst", enabled: false }),
      req,
      result,
      plan,
      () => true,
    );
    expect(dom(reversed!).querySelector(".eng-raw")!.closest("tr")!.cells[3].textContent).toBe("↑");
  });
  it("rejects duplicate or missing position associations", async () => {
    const { req, record, result } = await sample();
    result.positions[1] = result.positions[0];
    await expect(prepareReport(record, req, result, plan, () => true)).rejects.toThrow("связь");
  });
  it("rejects stale record callbacks, replaced inputs, failed requests and late attempts", async () => {
    const { record, result, req } = await sample();
    expect(await prepareReport(record, req, result, plan, () => false)).toBeNull();
    expect(await prepareReport(record, { ...req, runId: "later" }, result, plan, () => true)).toBeNull();
    req.inputs.positions[0].observations.up[0].raw = "";
    expect(await prepareReport(record, req, result, plan, () => true)).toBeNull();
    expect(await prepareReport(record, req, await calculateAxis(req), plan, () => true)).toBeNull();
  });
  it("captures metadata and view settings independently of the historical calculation", async () => {
    const { record, result, req, snap } = await sample();
    const newer = updateRecord(record, req.inputs, { key: "operator", value: "Учебный исполнитель" });
    const viewed = updateRecord(newer, req.inputs, { view: "showMeanBoth", enabled: true });
    const next = await prepareReport(viewed, req, result, plan, () => true);
    expect(next?.runKey).toEqual(snap.runKey);
    expect(next?.record.recordRevision).not.toBe(snap.record.recordRevision);
    expect(chartData(next!, "both").meanBoth).toBe(true);
    expect(chartData(next!, "down").meanBoth).toBe(false);
    expect(snap.record.reportMeta.operator).toBeUndefined();
    expect(next?.result.report).toEqual(result.report);
    expect(Object.isFrozen(snap.rows[0].stats.up)).toBe(true);
    expect(snap.reportId).not.toBe(next?.reportId);
  });
  it("keeps the old target on a rejected edit, then revokes T06 after an accepted observation edit", async () => {
    const { record, result, req, snap } = await sample();
    const edited = structuredClone(req.inputs);
    edited.positions[2].targetMm = "520";
    expect(blockedPositionEdit(req.inputs, edited)?.reason).toBe("target");
    expect(chartData(snap, "both").coincident).toBe(false);
    req.inputs.positions[2].observations.up[4].raw = "0";
    req.inputRevision++;
    req.runId = "new-run";
    expect(await prepareReport(record, req, result, plan, () => true)).toBeNull();
    const { snap: next } = await sample(req);
    expect(Object.values(next.result.axis)).toEqual(Array(12).fill(0));
    expect(next.rows[2].up[4].raw).toBe("0");
    expect(snap.rows[2].up[4].raw).toBe("20");
    expect(next.runKey.inputDigest).not.toBe(snap.runKey.inputDigest);
    expect(chartData(next, "both").zero).toBe(true);
    expect(next.result.extrema.upper_max).toHaveLength(10);
  });
  it("keeps exact extremum sources when different means have the same binary64 label", async () => {
    const req = draft(true);
    for (const row of req.inputs.positions)
      for (const direction of ["up", "down"] as const)
        for (const o of row.observations[direction]) o.raw = "1";
    req.inputs.positions[1].observations.up[4].raw = "1.0000000000000002";
    const { snap } = await sample(req);
    expect(snap.rows[0].stats.up.mean).toBe(snap.rows[1].stats.up.mean);
    const rows = [...dom(snap).querySelectorAll("tr")];
    const max = rows.find(
      (row) => row.cells[0]?.textContent === "E↑" && row.cells[1]?.textContent === "Максимум среднего",
    );
    expect(max?.cells[2].textContent).toBe("p02 ↑");
  });
  it("discards a report if the record is replaced while Web Crypto is pending", async () => {
    const { req, record, result } = await sample();
    let live = record;
    const pending = prepareReport(record, req, result, plan, () => live === record);
    live = updateRecord(record, req.inputs, { key: "notes", value: "Новая редакция" });
    expect(await pending).toBeNull();
  });
  it("uses physical coordinates and scales close and extreme values without perturbing measurements", async () => {
    const req = draft(true);
    req.inputs.positions.forEach((p, i) => {
      p.targetMm = ["10", "-2", "-1.9999999999999998", "20", "100"][i];
    });
    const { snap } = await sample(req);
    expect(chartData(snap, "up").rows.map((p) => p.stats.targetMm)).toEqual([
      -2, -1.9999999999999998, 10, 20, 100,
    ]);
    expect(fraction(10, -2, 100)).toBe(12 / 102);
    expect(fraction(0, -Number.MAX_VALUE, Number.MAX_VALUE)).toBe(0.5);
    for (const v of [0, 5e-324, -9.13e128]) expect(Number(quantity(v).machine)).toBe(v);
    expect(quantity(5e-324).display).not.toBe("0");
  });
});
