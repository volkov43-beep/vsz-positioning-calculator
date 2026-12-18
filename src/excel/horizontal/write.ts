import ExcelJS from "exceljs";
import { unzipSync, zipSync } from "fflate";
import type { StoredTrial } from "../../storage/trial";
import { accepted, arrow, column, directions, matrix, pair, passport, type Mode } from "./plan";
import { blocks, caption, displayTarget, formula, hints, labels, mirror } from "./layout";
import { bound, limits } from "../schema";

const navy = "193954", ink = "15344D", blue = "D2E9FF", paper = "FFFFFF", sea = "17635F";
function paint(cell: ExcelJS.Cell, bg: string, fg = ink, bold = false, size = 11) {
  cell.font = { name: "Calibri", size, bold, color: { argb: "FF" + fg } };
  cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + bg } };
  const line: ExcelJS.Border = { style: "thin", color: { argb: "FFA4BACE" } };
  cell.border = { bottom: line, right: line, top: line, left: line };
}
export async function template(source: StoredTrial, mode: Mode): Promise<Uint8Array<ArrayBuffer>> {
  const plan = await accepted(source, mode);
  const positions = plan.basis.positions;
  const n = positions.length;
  const book = new ExcelJS.Workbook();
  book.calcProperties.fullCalcOnLoad = true;
  const sheet = book.addWorksheet(matrix, {
    views: [{ state: "frozen", xSplit: 2, ySplit: 3, showGridLines: false, topLeftCell: "C4" }],
    pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true,
      fitToWidth: Math.ceil(n / 11), fitToHeight: 1, printTitlesColumn: "A:B",
      printArea: "A1:" + column(2 + 2 * n) + (mode === "achieved" ? 21 : 12) },
  });
  const meta = book.addWorksheet(passport, { views: [{ showGridLines: false }],
    pageSetup: { paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printArea: "A1:B" + plan.rows.length } });
  sheet.getColumn(1).width = 25;
  sheet.getColumn(2).width = 9;
  for (let k = 3; k <= 2 + n * 2; k++) sheet.getColumn(k).width = 14;
  const cell = (address: string, value: ExcelJS.CellValue, color: string, fg = ink, bold = false) => {
    const c = sheet.getCell(address);
    paint(c, color, fg, bold);
    c.value = value;
    return c;
  };
  for (const shift of mode === "achieved" ? [0, 13] : [0]) {
    for (const range of blocks(n, shift)) sheet.mergeCells(range);
    const band = shift ? sea : navy;
    for (let r = 1; r <= 8; r++) sheet.getRow(shift + r).height = r === 2 ? 32 : 24;
    labels.forEach((s, k) => cell("A" + (shift + k + 1), s, band, paper, true));
    cell("A" + (shift + 4), shift ? "Расчётное отклонение, мкм" : caption(mode), band, paper, true);
    for (let j = 1; j <= 5; j++) cell("B" + (shift + 3 + j), j, "EBF0F5", ink, true);
    positions.forEach(({ targetMm }, i) => {
      const cols = pair(i);
      cell(cols[0] + (shift + 1), i + 1, band, paper, true);
      const target = cell(cols[0] + (shift + 2), shift ? { formula: mirror(cols[0]) } :
        displayTarget(targetMm), "EFF4F8", ink, true);
      if (!shift) target.numFmt = "@";
      directions.forEach((dir, d) => {
        const col = cols[d];
        cell(col + (shift + 3), arrow[dir], d ? "D9E4EB" : "E5EEF5", ink, true);
        for (let j = 4; j <= 8; j++) {
          const at = col + (j + shift);
          if (shift) cell(at, { formula: formula(col + j, cols[0]) }, "E6F5EF", sea);
          else {
            const primary = cell(at, null, blue, "003E89");
            primary.protection = { locked: false };
          }
        }
      });
    });
  }
  hints(mode).forEach((hint, i) => {
    const r = i + 9;
    sheet.mergeCells("A" + r + ":H" + r);
    sheet.getRow(r).height = 24;
    const c = cell("A" + r, hint, i === 0 ? "E4F1FF" : paper, i === 0 ? "003E89" : ink, i === 0);
    c.alignment = { vertical: "middle", horizontal: "left", indent: 1, wrapText: true };
  });
  meta.getColumn(1).width = 46;
  meta.getColumn(2).width = 80;
  plan.rows.forEach((values, i) => {
    const band = i === 0 || values[0] === "positionId" && values[1] === "targetMm";
    const row = meta.addRow(values);
    row.height = Math.min(400, 22 * Math.max(1, Math.ceil(values[0].length / 35), Math.ceil(values[1].length / 64)));
    row.eachCell((c, k) => {
      paint(c, band ? navy : k === 1 ? "E5EEF5" : paper, band ? paper : ink, band || k === 1, 10);
      c.numFmt = "@";
      c.alignment = { vertical: "middle", horizontal: "left", indent: 1, wrapText: true };
    });
  });
  // Accidental edits only. No password and no claim of authentication.
  await sheet.protect("", { selectUnlockedCells: true, selectLockedCells: true });
  await meta.protect("", {});
  // ExcelJS emits empty directory records. Keep only file parts, as in the v1 reader.
  const parts = unzipSync(new Uint8Array(await book.xlsx.writeBuffer()));
  for (const name of Object.keys(parts)) if (name.endsWith("/")) delete parts[name];
  const bytes = new Uint8Array(zipSync(parts, { level: 6 }));
  bound(bytes.length, limits.fileBytes, "ZIP");
  return bytes;
}
