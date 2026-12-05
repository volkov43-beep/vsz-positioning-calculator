import ExcelJS from "exceljs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { blankRow, encodeCellText, type TextCell } from "../projection";
import { bound, fieldsV1, limits, matrixStart, slots, temperatureStart } from "../schema";
import type { Workbook } from "../workbook";
import { layoutBytes } from "./layout";
import { R } from "./xml";

const escapeStart = /_(?=[xX][0-9a-fA-F]{4}_)/g;
function escaped(text: string) {
  return text.replace(escapeStart, "_x005F_").replace(/\r/g, "_x000D_").replace(/\x7f/g, "_x007F_");
}
function sourceText(value: TextCell): ExcelJS.CellValue {
  const text = encodeCellText(value);
  if (text === null) return null;
  if (!/_[xX](?:0020_|[0-9a-fA-F]{4}_[xX][0-9a-fA-F]{4}_)/.test(text)) return escaped(text);
  const richText: ExcelJS.RichText[] = [];
  let start = 0;
  for (const match of text.matchAll(escapeStart)) {
    if (start < match.index) richText.push({ text: escaped(text.slice(start, match.index)) });
    richText.push({ text: "_", font: { color: { argb: "FF215B42" } } });
    start = match.index + 1;
  }
  if (start < text.length) richText.push({ text: escaped(text.slice(start)) });
  return { richText };
}

// These transformations operate only on the shipped layout and on ExcelJS's own output.
// Keep the print settings, styles, drawing and merged captions byte-for-byte from the approved form.
function repeatRows(xml: string, first: number, stride: number, count: number) {
  const pattern = new RegExp(
    '<x:row r="' +
      first +
      '"[^>]*>[\\s\\S]*?</x:row>' +
      (stride === 2 ? '<x:row r="' + (first + 1) + '"[^>]*>[\\s\\S]*?</x:row>' : ""),
  );
  return xml.replace(pattern, (sample) =>
    Array.from({ length: count }, (_, i) =>
      sample.replace(/ r="([A-Z]*)(\d+)"/g, (_, col, n) => ' r="' + col + (Number(n) + stride * i) + '"'),
    ).join(""),
  );
}
function fillLayout(xml: string, output: string, touched: Set<string>) {
  const data = new Map<string, { type: string; value: string }>();
  for (const match of output.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)><v>(\d+)<\/v><\/c>/g))
    data.set(match[1], { type: match[2].includes('t="s"') ? ' t="s"' : "", value: match[3] });
  return xml.replace(/<x:c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>[\s\S]*?<\/x:c>)/g, (original, at: string, attrs: string) => {
    if (!touched.has(at)) return original;
    const prefix = '<x:c r="' + at + '"' + attrs.replace(/ t="[^"]*"/, ""),
      cell = data.get(at);
    return cell ? prefix + cell.type + "><x:v>" + cell.value + "</x:v></x:c>" : prefix + "/>";
  });
}
export async function writeWorkbook(model: Workbook) {
  const writer = new ExcelJS.Workbook();
  const touched = model.sheets.map(() => new Set<string>());
  const sheets = model.sheets.map((name) => writer.addWorksheet(name));
  function put(sheet: number, at: string, value: ExcelJS.CellValue, source = false) {
    const cell = sheets[sheet].getCell(at);
    if (source) cell.numFmt = "@";
    cell.value = value;
    touched[sheet].add(at);
  }
  put(0, "C5", model.caption);
  put(4, "B3", model.kind);
  for (const f of fieldsV1) put(f.sheet === "Испытание" ? 1 : 3, "C" + f.row, sourceText(model.visible.fields[f.key]), true);
  const rows = !model.visible.rows.length && model.kind === "template" ? [blankRow(1)] : model.visible.rows;
  for (const [i, row] of rows.entries()) {
    const n = matrixStart + 2 * i;
    put(2, "B" + n, row.ordinal);
    put(2, "C" + n, sourceText(row.target), true);
    for (const [k, { column }] of slots.entries()) {
      put(2, column + n, sourceText(row.values[k]), true);
      put(2, column + (n + 1), row.units[k], true);
    }
  }
  for (const [i, point] of model.visible.temperatures.entries())
    for (const [k, c] of (["location", "start", "end"] as const).entries())
      put(3, "BCD"[k] + (temperatureStart + i), sourceText(point[c]), true);
  if (model.archive) {
    for (const [i, key] of (["bytes", "count", "digest"] as const).entries()) {
      put(5, "A" + (i + 1), key);
      put(5, "B" + (i + 1), model.archive[key]);
    }
    for (const [i, chunk] of model.archive.chunks.entries())
      sheets[5].getRow(i + 5).values = [chunk.index, chunk.bytes, chunk.data];
  }
  const parts = unzipSync(layoutBytes());
  const generated = unzipSync(new Uint8Array(await writer.xlsx.writeBuffer()));
  const sheetPath = (n: number) => "xl/worksheets/sheet" + n + ".xml";
  for (let i = 0; i < 5; i++) {
    const path = sheetPath(i + 1);
    let xml = strFromU8(parts[path]);
    if (i === 2) xml = repeatRows(xml, matrixStart, 2, rows.length);
    if (i === 3) xml = repeatRows(xml, temperatureStart, 1, Math.max(1, model.visible.temperatures.length));
    parts[path] = strToU8(fillLayout(xml, strFromU8(generated[path]), touched[i]));
  }
  parts["xl/sharedStrings.xml"] = generated["xl/sharedStrings.xml"];
  if (model.archive) {
    parts[sheetPath(6)] = generated[sheetPath(6)];
    const append = (path: string, end: string, entry: string) => {
      parts[path] = strToU8(strFromU8(parts[path]).replace(end, entry + end));
    };
    append(
      "xl/workbook.xml",
      "</x:sheets>",
      '<x:sheet xmlns:r="' + R + '" name="_Архив" sheetId="6" state="veryHidden" r:id="rIdArchive"/>',
    );
    append(
      "xl/_rels/workbook.xml.rels",
      "</Relationships>",
      '<Relationship Type="' + R + '/worksheet" Target="worksheets/sheet6.xml" Id="rIdArchive"/>',
    );
    append(
      "[Content_Types].xml",
      "</Types>",
      '<Override PartName="/xl/worksheets/sheet6.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
    );
  }
  let total = 0,
    elements = 0;
  for (const [part, bytes] of Object.entries(parts)) {
    bound(bytes.length, limits.partBytes, part);
    bound((total += bytes.length), limits.inflatedBytes, "XLSX");
    if (!part.endsWith(".png")) {
      // Trusted serialisers escape literal '<' in content.
      for (const _ of strFromU8(bytes).matchAll(/<[A-Za-z]/g)) elements++;
      bound(elements, limits.elements, part);
    }
  }
  const bytes = zipSync(parts, { level: 6 });
  bound(bytes.length, limits.fileBytes, "XLSX");
  return new Blob([bytes as Uint8Array<ArrayBuffer>], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
