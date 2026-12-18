import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Q } from "../../../src/core/rational";
import { snapshotDigest } from "../../../src/core/snapshot";
import { decimal, quantity } from "../../../src/core/ux03gModes/decimal";
import { evaluateMode } from "../../../src/core/ux03gModes/math";
import type { Edition, ModeBinding, ModeKind, ModeRow, ModeSpec } from "../../../src/core/ux03gModes/types";
import { inspectModeBook, readModeBook, writeModeBook, verifyModeSource } from "../../../src/excel/horizontal/modes";
import { preview } from "../../../src/excel/horizontal";
import { readWorkbook } from "../../../src/excel/ooxml/read";
import { writeWorkbook } from "../../../src/excel/ooxml/write";
import { emptyTemplate } from "../../../src/excel/workbook";
import { propose } from "../../../src/planning/ux03gModes";
import { direct, number, patch, replace, second, setup, text } from "../../excel/horizontal/helpers";
import { specimen } from "../../planning/ux03gModes/specimen";

const profiles: ModeKind[] = ["linear-short", "linear-long", "linear-section", "rotary-short", "rotary-multi", "rotary-section"];
const editions: Edition[] = ["2006", "2016"];
const entries: ModeSpec["entry"][] = ["achieved", "deviation"];

async function binding(kind: ModeKind = "linear-short", edition: Edition = "2016", entry: ModeSpec["entry"] = "deviation") {
  const spec = specimen(kind, edition);
  const angular = kind.startsWith("rotary");
  spec.entry = entry;
  spec.sourceUnit = entry === "achieved" ? angular ? "deg" : "mm" : angular ? "arcsec" : "um";
  const plan = propose(spec);
  return { trialId: "synthetic-excel-1", basisRevision: 1, recordRevision: 3, inputRevision: 2,
    plan, planDigest: await snapshotDigest(plan) };
}

function matrix({plan}: ModeBinding, fill = false): ModeRow[] {
  return plan.positions.map(({ positionId, target }) => {
    const series = (sign: number) => Array.from({ length: plan.n }, (_, j) => {
      if (!fill) return "";
      const step = sign * (j + 1);
      if (plan.spec.entry === "deviation") return String(step);
      return decimal(quantity(target, plan.targetUnit).add(new Q(BigInt(step), 1000n)));
    });
    return { positionId, down: series(1), up: series(-1) };
  });
}

describe("Горизонтальная книга режимов", () => {
  const cases = profiles.flatMap(kind => editions.flatMap(edition => entries.map(entry => ({ kind, edition, entry }))));
  it.each(cases)("сохранение и повторный расчёт $kind $edition $entry", async ({ kind, edition, entry }) => {
    const b = await binding(kind, edition, entry);
    const rows = matrix(b, true);
    const bytes = await writeModeBook(b, rows);
    const check = await inspectModeBook(b, bytes);
    expect(check.rows).toEqual(rows);
    await verifyModeSource(b,check.source);
    expect(check.source.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    const { plan } = b;
    const n = kind === "linear-long" || kind === "rotary-multi" ? 1 : 5;
    expect(check.source.readings).toHaveLength(rows.length * 2 * n);
    expect(check.source.readings[0]).toMatchObject({ address: "C4", direction: "down", repeat: 1,
      positionId: rows[0].positionId, raw: rows[0].down[0] });
    expect(check.source.readings[2 * n - 1]).toMatchObject({ address: "D" + (n + 3), direction: "up", repeat: n,
      positionId: rows[0].positionId, raw: rows[0].up[n - 1] });
    const { metrics } = evaluateMode(plan, check.rows);
    const scale = kind.startsWith("rotary") && entry === "achieved" ? 3.6 : 1;
    expect(metrics.Bbar).toBeCloseTo(-(n + 1) * scale, 9);
    expect(Object.keys(metrics)).toHaveLength(n === 1 ? 6 : 12);
  });

  it("не использует пустые ячейки как нули и сохраняет точное написание, тип и XML-число", async () => {
    const b = await binding();
    const original = matrix(b);
    original[0].down[0] = " −00,012300 ";
    original[0].up[2] = "0";
    const blank = await writeModeBook(b, original);
    const changed = patch(blank, s => number(s, "D4", "0.10000000000000001"));
    const { source, rows } = await inspectModeBook(b, changed);
    expect(rows[0].down[0]).toEqual(" −00,012300 ");
    expect(rows[0].up).toEqual(["0.1", "", "0", "", ""]);
    expect(source.readings).toHaveLength(3);
    expect(source.readings[1]).toMatchObject({ address: "D4", lexeme: "0.10000000000000001", raw: "0.1", type: "n" });
    expect(() => evaluateMode(b.plan, rows)).toThrow();
    await verifyModeSource(b, source);
    for (const difference of [{ raw:"99" }, { direction:"down" as const }, { repeat:2 }, { type:"b" },
        { lexeme:"NaN" }, { address:"F40" }, { positionId:"unbound" }]) {
      const copy = structuredClone(source);
      Object.assign(copy.readings[1],difference);
      await expect(verifyModeSource(b, copy)).rejects.toThrow();
    }
    await expect(verifyModeSource(b, { ...source, templateId:"wrong" })).rejects.toThrow();
    await expect(verifyModeSource(b, { ...source, readings:[...source.readings,source.readings[0]] })).rejects.toThrow();
  });
  it("явное DMS без потери знака и с одним преобразованием", async () => {
    const b = await binding("rotary-multi", "2016");
    const initial = matrix(b, true);
    initial[0].down[0] = "−0° 0′ 1,5″";
    const rows = await readModeBook(b, await writeModeBook(b, initial));
    expect(rows[0].down[0]).toBe("−0° 0′ 1,5″");
    expect(evaluateMode(b.plan, rows).positions[0].down.mean).toBe(-1.5);
  });
  it.each(profiles)("масштабирует прямое отклонение в единице цели один раз · %s", async kind => {
    const b = await binding(kind);
    const plan = propose({ ...b.plan.spec, sourceUnit:b.plan.targetUnit });
    const next = { ...b, plan, planDigest:await snapshotDigest(plan) };
    const values = matrix(next);
    for (const row of values) {
      row.down.fill("0");
      row.up.fill("0,001");
    }
    const rows = await readModeBook(next, await writeModeBook(next,values));
    expect(evaluateMode(plan,rows).metrics.Bbar).toBeCloseTo(plan.axisKind === "linear" ? 1 : 3.6, 9);
  });
  it("блокирует нестандартный цикл и слишком длинные первичные записи", async () => {
    const b = await binding();
    const plan = propose({ ...b.plan.spec, cycle:"stepped" });
    const incompatible = { ...b, plan, planDigest:await snapshotDigest(plan) };
    const rows = matrix(b);
    await expect(writeModeBook(incompatible,rows)).rejects.toThrow();
    const bytes = await writeModeBook(b,rows);
    await expect(readModeBook(incompatible,bytes)).rejects.toThrow();
    rows[0].down[0] = "1".padStart(257,"0");
    await expect(writeModeBook(b,rows)).rejects.toThrow("Ввод!C4");
    await expect(readModeBook(b,patch(bytes,s => text(s,"C4",rows[0].down[0])))).rejects.toThrow("Ввод!C4");
  });
  it("внешний редактор оставляет одну строку 1+1, редактирует только ввод", async () => {
    const b = await binding("linear-long");
    const bytes = await writeModeBook(b, matrix(b));
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes.buffer);
    const [input, meta] = book.worksheets;
    expect(input.name).toBe("Ввод");
    expect(meta.name).toBe("Паспорт");
    expect(meta.getCell("B29").value).toBe("1");
    expect(input.getCell("C4").protection.locked).toBe(false);
    expect(input.getCell("C4").numFmt).toBe("@");
    expect(input.getCell("C5").master.address).toBe("A5");
    expect(input.getCell("A5").value).toContain("1+1");
    input.getCell("C4").value = -2;
    input.getCell("D4").value = "+2,000";
    const rows = await readModeBook(b, new Uint8Array(await book.xlsx.writeBuffer()));
    expect(rows[0]).toMatchObject({ down: ["-2"], up: ["+2,000"] });
  });
  it("исключает подмену между вариантами, профилями, единицами и экземплярами", async () => {
    const b = await binding();
    const bytes = await writeModeBook(b, matrix(b));
    for (const other of [
      await binding("linear-long"), await binding("linear-short", "2006"), await binding("rotary-short"),
      await binding("linear-short", "2016", "achieved"), { ...b, trialId: "new" }, { ...b, inputRevision: 3 },
      { ...b, basisRevision: 2 }, { ...b, recordRevision: 4 },
    ]) await expect(readModeBook(other, bytes)).rejects.toThrow("Паспорт!");
  });
  it("отделяет прежнюю горизонтальную книгу PR-B от версии режимов в обе стороны", async () => {
    const b = await binding();
    const old = await setup("deviation");
    await expect(readModeBook(b, old.bytes)).rejects.toThrow("Паспорт!");
    const bytes = await writeModeBook(b, matrix(b));
    expect((await preview(bytes, old.context, direct)).state).toBe("rejected");
  });
  it("не смешивает книгу режимов и вертикальный Excel v1", async () => {
    const b = await binding("rotary-multi");
    const v1 = new Uint8Array(await (await writeWorkbook(emptyTemplate())).arrayBuffer());
    expect((await readWorkbook(v1)).kind).toBe("template");
    await expect(readModeBook(b,v1)).rejects.toThrow();
    const bytes = await writeModeBook(b, matrix(b));
    await expect(readWorkbook(bytes)).rejects.toThrow();
  });
  it("отклоняет повреждение ZIP и скрытие строки или паспорта", async () => {
    const b = await binding();
    const bytes = await writeModeBook(b,matrix(b));
    await expect(readModeBook(b,bytes.slice(0,-12))).rejects.toThrow();
    await expect(readModeBook(b,patch(bytes,s => s.replace('<row r="4"', '<row r="4" hidden="1"')))).rejects.toThrow();
    const hidden = patch(bytes,s => s.replace(/(<sheet [^>]*name="Паспорт"[^>]*state=")visible"/,'$1hidden"'),"xl/workbook.xml");
    await expect(readModeBook(b,hidden)).rejects.toThrow();
  });
  it("блокирует изменённый после принятия план, подмену идентификатора цели и лишние повторы", async () => {
    const b = await binding();
    const rows = matrix(b);
    const bytes = await writeModeBook(b, rows);
    await expect(writeModeBook(b, rows.slice().reverse())).rejects.toThrow();
    const malformed = structuredClone(rows);
    malformed[0].down.push("");
    await expect(writeModeBook(b, malformed)).rejects.toThrow();
    await expect(writeModeBook({ ...b, planDigest: "0".repeat(64) }, rows)).rejects.toThrow();
    b.plan.positions[0].target = "-123.555";
    b.planDigest = await snapshotDigest(b.plan);
    await expect(writeModeBook(b, rows)).rejects.toThrow();
    await expect(readModeBook(b, bytes)).rejects.toThrow();
  });
  it("не разрешает потерю отличия двух отклонений в разных позициях даже при пропусках", async () => {
    const b = await binding();
    const rows = matrix(b);
    rows[0].down[0] = "1";
    const bytes = await writeModeBook(b, rows);
    rows[1].up[0] = "1.00000000000000001";
    const mixed = patch(bytes, s => text(s, "F4", rows[1].up[0]));
    await expect(readModeBook(b,mixed)).rejects.toThrow("представление");
    await expect(writeModeBook(b,rows)).rejects.toThrow("представление");
  });
  it("снимок строк и файла создаётся до асинхронной проверки", async () => {
    const b = await binding();
    const rows = matrix(b);
    const pending = writeModeBook(b, rows);
    rows[0].up[0] = "8";
    const bytes = await pending;
    const pendingRead = inspectModeBook(b, bytes);
    bytes.fill(0);
    b.plan.n = 1;
    expect((await pendingRead).source.readings).toEqual([]);
  });

  it.each([
    ["B1", "vsz-horizontal"], ["B5", "um"], ["B6", "other-template"], ["B12", "other-profile"],
    ["B18", "mm"], ["B19", "um"], ["B24", "other-frame"], ["B28", "↑ ↓"], ["B29", "1"],
    ["A33", "other-id"], ["B33", "0.00000000001"], ["C33", "-99"],
  ])("отклоняет изменение паспорта в %s", async (address, value) => {
    const b = await binding("rotary-short");
    const bytes = await writeModeBook(b, matrix(b));
    const bad = patch(bytes, s => text(s, address, value), second);
    await expect(readModeBook(b, bad)).rejects.toThrow("Паспорт!" + address);
  });

  it.each<[string, (xml: string) => string]>([
    ["C4", s => replace(s, "C4", "<f>1</f><v>123</v>")],
    ["C4", s => replace(s, "C4", "<v>1</v>", "b")],
    ["C4", s => number(s, "C4", "1e-5000")],
    ["C4", s => number(s, "C4", "1e-500")],
    ["C4", s => number(s, "C4", "1e500")],
    ["C4", s => text(s, "C4", "NaN")],
    ["C4", s => text(s, "C4", "0° 60′ 0″")],
    ["D3", s => text(s, "D3", "↓")],
    ["C1", s => number(s, "C1", "2")],
    ["C2", s => text(s, "C2", "-1.00000000001")],
    ["B4", s => number(s, "B4", "2")],
    ["A4", s => text(s, "A4", "Отклонение, мкм")],
    ["C1:D1", s => s.replace('ref="C1:D1"', 'ref="C1:D2"')],
    ["Z4", s => s.replace(/(<row r="4"[^>]*>)/, '$1<c r="Z4"><v>3</v></c>')],
  ])("проверяет первичные поля и разметку %s", async (address, change) => {
    const b = await binding("rotary-short");
    const bytes = await writeModeBook(b, matrix(b));
    await expect(readModeBook(b, patch(bytes, change))).rejects.toThrow("Ввод!" + address);
  });
});
