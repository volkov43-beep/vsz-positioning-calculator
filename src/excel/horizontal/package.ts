import { unzipSync } from "fflate";
import { FileValidationError } from "../../storage/validation";
import { bound, limits, workingSheets, metaSheet, archiveSheet } from "../schema";
import { openPackage, requirePart } from "../ooxml/zip";
import { attribute as a, PKG, R, related, scan, X, type Budget, type Parts } from "../ooxml/xml";
import { matrix, passport, Problem } from "./plan";

// Excel can add a calculation chain, printer settings and GIFs to a single-sheet form.
// v1 has a narrower ZIP allow-list. Never relax it or pass this package to the v1 importer.
const extra = /^(?:docProps\/custom\.xml|xl\/calcChain\.xml|xl\/media\/image[1-3]\.gif|xl\/printerSettings\/printerSettings[12]\.bin|xl\/worksheets\/_rels\/sheet2\.xml\.rels|(?:xl|xl\/worksheets|xl\/theme|xl\/_rels|_rels|docProps)\/)$/;
const basic = /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:core|app)\.xml|xl\/(?:workbook|styles|sharedStrings)\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/theme\/theme1\.xml|xl\/worksheets\/sheet[12]\.xml|xl\/worksheets\/_rels\/sheet1\.xml\.rels|xl\/drawings\/(?:drawing1\.xml|_rels\/drawing1\.xml\.rels))$/;

function crc(bytes: Uint8Array) {
  let n = 0xffffffff;
  for (const b of bytes) {
    n ^= b;
    for (let k = 0; k < 8; k++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  }
  return (n ^ 0xffffffff) >>> 0;
}
function extended(bytes: Uint8Array<ArrayBuffer>): Parts {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (p: number) => view.getUint16(p, true);
  const u32 = (p: number) => view.getUint32(p, true);
  const end = bytes.length - 22;
  const check = (value: unknown) => requirePart(value, "ZIP", "Повреждение или неподдерживаемая упаковка XLSX.");
  check(u32(end) === 0x06054b50 && !u16(end + 20) && !u32(end + 4) && u16(end + 8) === u16(end + 10));
  const count = u16(end + 8);
  bound(count, limits.entries, "ZIP");
  const dir = u32(end + 16);
  let p = dir, total = 0;
  const expected = new Map<string, { size: number; crc: number; packed: number }>();
  const ranges: number[][] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  check(dir + u32(end + 12) === end && u32(end - 20) !== 0x07064b50);
  for (let i = 0; i < count; i++) {
    const start = u32(p + 42), length = u16(p + 28), method = u16(p + 10), flags = u16(p + 8);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + length));
    const size = u32(p + 24), packed = u32(p + 20), sum = u32(p + 16);
    check(u32(p) === 0x02014b50 && (extra.test(name) || basic.test(name)) && !expected.has(name) &&
      !u16(p + 34) && !(flags & ~0x80e) && (method === 8 || (method === 0 && packed === size)));
    check(u32(start) === 0x04034b50 && u16(start + 6) === flags && u16(start + 8) === method &&
      u16(start + 26) === length && decoder.decode(bytes.subarray(start + 30, start + 30 + length)) === name);
    for (const [offset, value] of [[14, sum], [18, packed], [22, size]])
      check(u32(start + offset) === value || ((flags & 8) && !u32(start + offset)));
    let stop = start + 30 + length + u16(start + 28) + packed;
    if (flags & 8) {
      if (u32(stop) === 0x08074b50) stop += 4;
      check(u32(stop) === sum && u32(stop + 4) === packed && u32(stop + 8) === size);
      stop += 12;
    }
    ranges.push([start, stop]);
    bound(size, limits.partBytes, name);
    bound(total += size, limits.inflatedBytes, "ZIP");
    expected.set(name, { size, crc: sum, packed });
    p += 46 + length + u16(p + 30) + u16(p + 32);
  }
  let cursor = 0;
  for (const [start, stop] of ranges.sort((x, y) => x[0] - y[0])) {
    check(start === cursor && stop <= dir);
    cursor = stop;
  }
  check(cursor === dir && p === end && [...expected.keys()].some(name => extra.test(name)));
  const files = unzipSync(bytes, { filter: f => {
    const entry = expected.get(f.name);
    check(entry && entry.size === f.originalSize && entry.packed === f.size);
    return true;
  } });
  const result: Parts = new Map();
  for (const [name, entry] of expected) {
    const data = files[name];
    check(data?.length === entry.size && crc(data) === entry.crc);
    if (!name.endsWith("/")) result.set(name, new Uint8Array(data));
  }
  return result;
}

async function partsOf(bytes: Uint8Array<ArrayBuffer>) {
  bound(bytes.length, limits.fileBytes, "ZIP");
  try {
    return await openPackage(bytes);
  } catch (e) {
    if (!(e instanceof FileValidationError) || e.path !== "ZIP" ||
        !extra.test(e.message.split(": ").at(-1)!)) throw e;
    return extended(bytes);
  }
}

export async function sheets(bytes: Uint8Array<ArrayBuffer>, legacy: boolean) {
  const parts = await partsOf(bytes);
  const budget: Budget = { cells: 0, elements: 0 };
  const links = new Map<string, string>();
  const names: string[] = [], reserved: readonly string[] = [...workingSheets, metaSheet, archiveSheet];
  let root = 0;
  for (const path of parts.keys()) if (path.endsWith(".rels")) {
    const ids = new Set<string>();
    scan(parts, path, budget, { open(n, parent) {
      if (!parent && n.local === "Relationships") return;
      const id = a(n, "Id"), type = a(n, "Type"), target = a(n, "Target");
      requirePart(n.uri === PKG + "relationships" && parent === "Relationships" && n.local === "Relationship" &&
        id && !ids.has(id) && ["", "Internal"].includes(a(n, "TargetMode")) &&
        /^\/?[\w./-]+$/.test(target), path, "Неоднозначная или внешняя связь.");
      ids.add(id);
      if (path === "_rels/.rels" && type === R + "/officeDocument") {
        requirePart(/^\/?xl\/workbook\.xml$/.test(target), path, "Неизвестная книга.");
        root++;
      }
      if (path !== "xl/_rels/workbook.xml.rels") return;
      const part = target.startsWith("/") ? target.slice(1) : "xl/" + target;
      requirePart(parts.has(part), path, "Отсутствует часть книги.");
      if (type === R + "/worksheet") links.set(id, part);
      else requirePart(["styles", "theme", "sharedStrings", "calcChain"].some(k =>
        type === R + "/" + k && part === (k === "theme" ? "xl/theme/theme1.xml" : "xl/" + k + ".xml")),
        path, "Неизвестная связь книги.");
    } });
  }
  requirePart(root === 1, "XLSX", "Неоднозначная главная часть.");
  const paths: string[] = [];
  let hidden = false;
  scan(parts, "xl/workbook.xml", budget, { open(n, parent) {
    if (!parent) requirePart(n.local === "workbook" && n.uri === X, "XLSX", "Нет книги.");
    if (n.local !== "sheet") return;
    const path = links.get(related(n, "id"));
    requirePart(parent === "sheets" && n.uri === X && path && !paths.includes(path), "XLSX", "Ошибка связи листа.");
    names.push(a(n, "name"));
    paths.push(path);
    hidden ||= !["", "visible"].includes(a(n, "state"));
  } });
  if (names.some(name => reserved.includes(name)))
    throw new Problem("G2-FORMAT", "XLSX", "Книга зарезервирована за Excel v1. Проверьте её штатным импортом.");
  if (names.some(name => /протокол|protocol/i.test(name)))
    throw new Problem("G2-FORMAT", "XLSX", "Протокол не является источником измерений.");
  const content = new Map<string, string>();
  scan(parts, "[Content_Types].xml", budget, { open(n, parent) {
    requirePart(n.uri === PKG + "content-types" && (parent ? parent === "Types" : n.local === "Types"),
      "XLSX", "Ошибка описания типов.");
    if (n.local === "Override") {
      const part = a(n, "PartName");
      requirePart(!content.has(part), "XLSX", "Повтор описания части.");
      content.set(part, a(n, "ContentType"));
    }
    const type = a(n, "ContentType");
    requirePart(!/macro|externalLink|activeX|oleObject/i.test(type), "XLSX", "Неподдерживаемый тип содержимого.");
    if (a(n, "PartName") === "/xl/workbook.xml")
      requirePart(type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
        "XLSX", "Требуется XLSX.");
  } });
  requirePart(content.has("/xl/workbook.xml"), "XLSX", "Нет типа книги.");
  for (const path of links.values())
    requirePart(content.get("/" + path) === "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
      path, "Отсутствует тип рабочего листа.");
  const count = legacy ? 1 : 2;
  if (hidden || names.length !== count || links.size !== count || names.some(name => !name) ||
      [...parts.keys()].filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).length !== count ||
      paths.some((path, i) => path !== "xl/worksheets/sheet" + (i + 1) + ".xml") ||
      (legacy ? [matrix, passport].includes(names[0]) : names[0] !== matrix || names[1] !== passport))
    throw new Problem("G2-FORMAT", "XLSX", "Проверьте вид книги, число листов и наличие паспорта.");
  return { parts, budget, names, paths };
}
