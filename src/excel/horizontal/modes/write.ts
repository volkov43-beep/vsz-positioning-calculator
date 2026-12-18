import ExcelJS from "exceljs";
import { unzipSync, zipSync } from "fflate";
import { validateCell } from "../../../core/ux03gModes/math";
import type { ModeRow } from "../../../core/ux03gModes/types";
import { bound, limits } from "../../schema";
import { column, directions, matrix, passport } from "../plan";
import { slots, textForBook, type Layout } from "./layout";

const navy = "15344D", white = "FFFFFF", ink = "193954", pale = "E7EFF5", teal = "17635F";

function fill(cell: ExcelJS.Cell, value: string | number | null, bg: string, fg: string, strong: boolean, left = false) {
  cell.font = { name: "Calibri", size: 11, bold: strong, color: { argb: "FF" + fg } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + bg } };
  const line: ExcelJS.Border = { style: "thin", color: { argb: "FFA4BACE" } };
  cell.border = { bottom: line, right: line };
  cell.alignment = { horizontal: left ? "left" : "center", indent: left ? 1 : 0, vertical: "middle", wrapText: true };
  cell.value = typeof value === "string" ? textForBook(value, cell.worksheet.name + "!" + cell.address) : value;
  if (typeof value !== "number") cell.numFmt = "@";
}

export async function render(view: Layout, rows: ModeRow[]) {
  const { plan, height } = view;
  const count = plan.positions.length;
  if (!Array.isArray(rows) || rows.length !== count || plan.positions.some((p, i) =>
      rows[i]?.positionId !== p.positionId || directions.some(side =>
        !Array.isArray(rows[i][side]) || rows[i][side].length !== plan.n)))
    throw Error("Проверьте привязку строк, порядок целей и число подходов перед выдачей.");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(matrix, {
    views: [{ state: "frozen", xSplit: 2, ySplit: 3, topLeftCell: "C4", showGridLines: false }],
    pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: Math.ceil(count / 6),
      fitToHeight: 1, printArea: "A1:" + column(2 + count * 2) + height, printTitlesColumn: "A:B" },
  });
  sheet.getColumn(1).width = 26;
  sheet.getColumn(2).width = 8;
  for (let c = 3; c <= count * 2 + 2; c++) sheet.getColumn(c).width = 18;
  for (let r = 1; r <= height; r++) sheet.getRow(r).height = r === 1 || r === 3 ? 24 : 36;
  for (const span of view.merges) sheet.mergeCells(span);
  for (const [address, value] of view.fixed) {
    const cell = sheet.getCell(address);
    const r = Number(cell.row);
    const label = r === 1 || (Number(cell.col) === 1 && r <= 3 + plan.n);
    const summary = r === 4 + plan.n;
    fill(cell, value, label ? navy : summary ? teal : r <= 3 + plan.n ? pale : white,
      label || summary ? white : ink, r <= 4 + plan.n, r > 3 + plan.n);
  }
  slots(plan, (i, side, j, address) => {
    const value = rows[i][side][j];
    if (value !== "") {
      bound(value.length, 256, matrix + "!" + address);
      try { validateCell(plan, plan.positions[i], value); }
      catch (e) { throw Error(matrix + "!" + address + " — " + (e instanceof Error ? e.message : "Проверьте ввод.")); }
    }
    const cell = sheet.getCell(address);
    fill(cell, value === "" ? null : value, "D2E9FF", "003E89", false);
    cell.protection = { locked: false };
  });

  const meta = book.addWorksheet(passport, {
    views: [{ showGridLines: false }], pageSetup: { paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  [46, 82, 12].forEach((width, i) => { meta.getColumn(i + 1).width = width; });
  view.passport.forEach((values, i) => {
    const header = i === 0 || (values[0] === "positionId" && values[1] === "target");
    const row = meta.getRow(i + 1);
    row.height = Math.min(400, 22 * Math.max(1, Math.ceil(values[0].length / 34), Math.ceil(values[1].length / 62)));
    values.forEach((value, col) => fill(row.getCell(col + 1), value, header ? navy : col ? white : pale,
      header ? white : ink, header || !col, true));
  });
  await sheet.protect("", { selectUnlockedCells: true, selectLockedCells: true });
  await meta.protect("", {});
  // The v1 ZIP reader expects file parts only. Remove ExcelJS's directory entries.
  const parts = unzipSync(new Uint8Array(await book.xlsx.writeBuffer()));
  for (const name of Object.keys(parts)) if (name.endsWith("/")) delete parts[name];
  const data = new Uint8Array(zipSync(parts, { level: 6 }));
  bound(data.length, limits.fileBytes, "ZIP");
  return data;
}
