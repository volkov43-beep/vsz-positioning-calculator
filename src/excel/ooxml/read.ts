import { blankProjection, blankRow, decodeCellText, type Unit } from "../projection";
import {
  archiveSheet,
  fieldsV1,
  format,
  kinds,
  matrixStart,
  metaSheet,
  slots,
  temperatureStart,
  version,
  type Kind,
} from "../schema";
import type { Archive } from "../archive";
import type { Workbook } from "../workbook";
import { checkLogo, packageSheets } from "./package";
import { grid, sharedStrings, styles, type Grid } from "./sheets";
import { openPackage, requirePart } from "./zip";
import { layoutBytes } from "./layout";

async function readGrids(bytes: Uint8Array<ArrayBuffer>) {
  const parts = await openPackage(bytes),
    budget = { elements: 0, cells: 0 };
  const { sheets, drawing, imagePath } = packageSheets(parts, budget);
  await checkLogo(parts, imagePath);
  const strings = sharedStrings(parts, budget),
    formats = styles(parts, budget);
  return sheets.map((sheet) => grid(parts, sheet, strings, formats, budget, drawing));
}
let layout: Promise<Grid[]> | undefined;
export async function readWorkbook(bytes: Uint8Array<ArrayBuffer>): Promise<Workbook> {
  const trusted = await (layout ??= readGrids(layoutBytes()));
  const sheets = await readGrids(bytes);
  const [guide, trial, matrix, conditions, meta, history] = sheets;
  const editable = new Map(sheets.map((s) => [s.name, new Set<string>()]));
  function take(s: Grid, at: string) {
    editable.get(s.name)!.add(at);
    return s.values.get(at) ?? null;
  }
  function text(s: Grid, at: string) {
    const raw = take(s, at);
    requirePart(raw === null || typeof raw === "string", s.name + "!" + at, "Введите значение как текст.");
    return raw;
  }
  function number(s: Grid, at: string) {
    const raw = take(s, at);
    requirePart(typeof raw === "number", s.name + "!" + at, "Нужен целочисленный счётчик.");
    return raw;
  }
  const kind = text(meta, "B3") as Kind;
  requirePart(
    Object.hasOwn(kinds, kind) && Boolean(history) === (kind !== "template"),
    metaSheet + "!B3",
    "Вид книги и состав архива расходятся.",
  );
  requirePart(
    text(meta, "B1") === format && text(meta, "B2") === version,
    metaSheet + "!B2",
    "Неизвестный формат или версия книги.",
  );
  requirePart(text(guide, "C5") === kinds[kind], "Инструкция!C5", "Вид книги расходится с паспортом.");
  const visible = blankProjection();
  for (const f of fieldsV1)
    visible.fields[f.key] = decodeCellText(text(f.sheet === "Испытание" ? trial : conditions, "C" + f.row));
  for (let n = matrixStart; n <= matrix.last; n += 2) {
    const row = blankRow(number(matrix, "B" + n), decodeCellText(text(matrix, "C" + n)));
    requirePart(text(matrix, "C" + (n + 1)) === "Единица", "Измерения!C" + (n + 1), "Нет второй строки позиции.");
    for (const [k, { column }] of slots.entries()) {
      row.values[k] = decodeCellText(text(matrix, column + n));
      row.units[k] = text(matrix, column + (n + 1)) as Unit;
    }
    visible.rows.push(row);
  }
  const first = visible.rows[0];
  if (
    kind === "template" &&
    visible.rows.length === 1 &&
    first.ordinal === 1 &&
    first.target === null &&
    first.values.every((v) => v === null) &&
    first.units.every((v) => v === "мкм")
  )
    visible.rows = [];
  for (let n = temperatureStart; n <= conditions.last; n++) {
    const [location, start, end] = ["B", "C", "D"].map((c) => decodeCellText(text(conditions, c + n)));
    requirePart(
      [location, start, end].some((v) => v !== null),
      "Условия!B" + n,
      "Пустая промежуточная температурная строка.",
    );
    visible.temperatures.push({ location, start, end });
  }
  let archive: Archive | null = null;
  if (history) {
    for (const [i, key] of ["bytes", "count", "digest"].entries())
      requirePart(text(history, "A" + (i + 1)) === key, archiveSheet + "!A" + (i + 1), "Неверный заголовок архива.");
    archive = { bytes: number(history, "B1"), count: number(history, "B2"), digest: text(history, "B3") ?? "", chunks: [] };
    for (let n = 5; n <= history.last; n++)
      archive.chunks.push({
        index: number(history, "A" + n),
        bytes: number(history, "B" + n),
        data: text(history, "C" + n) ?? "",
      });
  }
  for (const [i, s] of sheets.entries()) {
    const base = trusted[i],
      used = editable.get(s.name)!;
    requirePart(
      s.merges.size === (base?.merges.size ?? 0) && [...s.merges].every((m) => base?.merges.has(m)),
      s.name,
      "Изменены объединённые области формы.",
    );
    for (const [at, value] of base?.values ?? []) {
      if (used.has(at) || (s === matrix && Number(at.slice(1)) >= matrixStart)) continue;
      requirePart(s.values.get(at) === value, s.name + "!" + at, "Изменена подпись формы.");
      used.add(at);
    }
    for (const at of s.values.keys())
      requirePart(used.has(at), s.name + "!" + at, "Непустая ячейка вне предусмотренного поля.");
  }
  return { format, version, kind, caption: kinds[kind], sheets: sheets.map((s) => s.name), visible, archive };
}
