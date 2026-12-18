import { expect, it } from "vitest";
import ExcelJS from "exceljs";
import { achievedMm, convert, template, type Mode, type Unit } from "../../../src/excel/horizontal";
import { saved } from "./fixture";
import { achieved, direct, number, patch, replace, review, setup, text } from "./helpers";

const plans = [5, 8, 11, 14].flatMap(n => (["achieved", "deviation"] as const).map(mode => ({ n, mode })));
it.each(plans)("round trip $n positions, $mode, every blank and blue pair", async ({ n, mode }) => {
  const targets = Array.from({ length: n }, (_, i) => String(i * 91 + 0.125));
  const { bytes, context } = await setup(mode, targets);
  const p = await review(bytes, context, mode === "achieved" ? achieved : direct);
  expect(p.gaps.length).toBe(n * 10);
  expect(p.gaps[0]).toBe("C4");
  expect(p.candidate.status).toBe("draft");
  expect(p.candidate.productionEligible).toBe(false);
  expect(p.changes).toEqual([]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer as ArrayBuffer);
  const [sheet, meta] = book.worksheets;
  expect(meta.getCell("B1").value).toBe("vsz-horizontal");
  expect(meta.getCell("B11").value).toBe(p.candidate.guard.fingerprint);
  expect(meta.getCell("B" + (28 + n)).value).toBe(targets.at(-1));
  for (const r of p.candidate.readings) {
    const c = sheet.getCell(r.address);
    expect(c.value).toBeNull();
    expect(c.protection.locked).toBe(false);
    expect(c.fill).toMatchObject({ fgColor: { argb: "FFD2E9FF" } });
    expect(sheet.getRow(3).getCell(c.col).value).toBe(r.direction === "down" ? "↓" : "↑");
    expect(r.deviationUm).toBeNull();
    if (mode === "achieved") expect(sheet.getRow(Number(c.row) + 13).getCell(c.col).formula).toContain("*1000");
    c.value = r.ordinal * 100 + r.repeat * (r.direction === "down" ? -1 : 1);
  }
  const filled = await review(new Uint8Array(await book.xlsx.writeBuffer()), context,
    mode === "achieved" ? achieved : direct);
  expect(filled.entered).toBe(n * 10);
  expect(filled.candidate.status).toBe("complete-input");
  for (const r of filled.candidate.readings) {
    const expected = String(r.ordinal * 100 + r.repeat * (r.direction === "down" ? -1 : 1));
    expect(r.positionId).toBe("id-" + r.ordinal);
    expect(mode === "achieved" ? achievedMm(r.targetMm, r.deviationUm!) : r.deviationUm).toBe(expected);
  }
});
it.each<[Mode, Unit, string | null, string | null, string | null]>([
  ["achieved","mm","7,3023","7.30","2.3"], ["achieved","mm","7.2977","7.3","-2.3"],
  ["achieved","mm","7.300","7.3","0"], ["achieved","mm","0","7.30","-7300"],
  ["achieved","mm",null,"7.30",null], ["achieved","mm","1",null,null],
  ["achieved","mm","−0,001","0","-1"], ["achieved","mm","-4.002","-4","-2"],
  ["deviation","mm","-0.0023","7.30","-2.3"], ["deviation","um","-2.30","7.30","-2.3"],
  ["deviation","um","0","7.30","0"], ["deviation","um"," +2,30e-3 ","7.30","0.0023"],
  ["achieved","mm","1000.00000000000000000001","1000","0.00000000000000001"],
])("exact %s/%s %s against %s → %s", (mode, unit, raw, target, expected) => {
  expect(convert(mode, unit, raw, target)).toBe(expected);
});
it("retains the XML lexeme, original text and target separately from the exact projection", async () => {
  const { bytes, context } = await setup();
  const file = patch(bytes, s => text(number(s, "D4", "0.10000000000000001"), "C4", " +000,0012300 "));
  const p = await review(file, context);
  expect(p.candidate.readings[0]).toMatchObject({ lexeme: " +000,0012300 ", canonical: "0.00123",
    type: "inlineStr", unit: "mm", deviationUm: "1.23", targetMm: "0", direction: "down", repeat: 1 });
  expect(p.candidate.readings[5]).toMatchObject({ lexeme: "0.10000000000000001",
    canonical: "0.1", type: "n", deviationUm: "100", direction: "up" });
});
it("ignores all formula caches including stale numeric zero and fabricated deviations", async () => {
  const { bytes, context } = await setup();
  const p = await review(patch(bytes, s => s.replaceAll("</f>", "</f><v>987654</v>")), context);
  expect(p.entered).toBe(0);
  expect(p.candidate.readings.every(r => r.deviationUm === null)).toBe(true);
});
it("does not copy existing readings and compares by repeat, never the wire order", async () => {
  const trial = await saved("deviation");
  trial.inputRevision++;
  const row = trial.inputs.positions[0];
  row.observations.down = [...row.observations.down].reverse();
  row.observations.down[4].raw = "-0.002";
  row.observations.down[4].sourceUnit = "mm";
  const snapshot = structuredClone(trial);
  const bytes = await template(trial, "deviation");
  const ctx = { trial, storageVersion: "1", draftRevision: "1" };
  const blank = await review(bytes, ctx, direct);
  expect(blank.entered).toBe(0);
  expect(blank.changes.length).toBe(0);
  const p = await review(patch(bytes,s => number(s,"C4","0")),ctx,direct);
  expect(p.changes).toMatchObject([{ before:{raw:"-0.002",unit:"mm"}, after:{raw:"0",unit:"um"}, replaces:true }]);
  expect(trial).toEqual(snapshot);
});
it("one approach each way and one side only remain drafts", async () => {
  const { bytes, context } = await setup("deviation");
  for (const cols of ["CDEFGHIJKL", "CEGIK"]) {
    const b = patch(bytes, s => [...cols].reduce((xml,c) => number(xml,c+"4","0"),s));
    const p = await review(b,context,direct);
    expect(p.entered).toEqual(cols.length);
    expect(p.warnings[0].code).toBe("G2-INCOMPLETE");
    expect(p.candidate.status).toBe("draft");
  }
});
it("distinguishes fifty real zeros from a missing observation", async () => {
  const { bytes, context } = await setup("deviation");
  const file = patch(bytes, s => s.replace(/<c r="([C-L][4-8])" s="\d+"\/>/g,'<c r="$1"><v>0</v></c>'));
  const p = await review(file, context, direct);
  expect(p.entered).toEqual(50);
  expect(p.candidate.readings.every(r => r.deviationUm === "0")).toBe(true);
  const missing = await review(patch(file,s => replace(s,"K4","")),context,direct);
  expect(missing.gaps).toEqual(["K4"]);
  expect(missing.entered).toBe(49);
});
it("projects to core observations without passing coordinates or numeric XML tails as deviations", async () => {
  for (const mode of ["deviation","achieved"] as const) {
    const { bytes, context } = await setup(mode);
    const file = patch(bytes, s => text(number(s,"C4","0.10000000000000001"),"E4"," −0,0100 "));
    const p = await review(file,context,mode === "achieved" ? achieved : direct);
    expect(p.candidate.readings[0].observation).toEqual({ raw:mode === "achieved" ? "100" : "0.1",sourceUnit:"um",repeat:1 });
    expect(p.candidate.readings[10].observation.raw).toBe(mode === "achieved" ? "-190010" : " −0,0100 ");
    expect(p.candidate.readings[1].observation.raw).toBeNull();
    expect(p.changes[0].after.raw).toBe("0.1");
  }
});
