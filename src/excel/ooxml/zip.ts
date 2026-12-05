import { fail } from "../../storage/validation";
import { bound, limits } from "../schema";

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let c = index;
  for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  return c;
});
function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
export function requirePart(test: unknown, at: string, detail: string): asserts test {
  if (!test) fail(at, detail);
}
const parts =
  /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:core|app)\.xml|xl\/(?:workbook|styles|sharedStrings)\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/theme\/theme1\.xml|xl\/worksheets\/sheet[1-6]\.xml|xl\/worksheets\/_rels\/sheet1\.xml\.rels|xl\/drawings\/drawing1\.xml|xl\/drawings\/_rels\/drawing1\.xml\.rels|xl\/media\/image1?\.png)$/;
type Entry = {
  name: string;
  start: number;
  end: number;
  data: number;
  packed: number;
  size: number;
  crc: number;
  method: number;
};

export async function openPackage(bytes: Uint8Array<ArrayBuffer>) {
  const at = "ZIP";
  bound(bytes.length, limits.fileBytes, at);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function fits(offset: number, length: number) {
    requirePart(offset >= 0 && offset + length <= bytes.length, at, "Часть выходит за границы файла.");
  }
  function u16(p: number) {
    fits(p, 2);
    return view.getUint16(p, true);
  }
  function u32(p: number) {
    fits(p, 4);
    return view.getUint32(p, true);
  }
  function extra(start: number, length: number) {
    const end = start + length;
    while (start < end) {
      requirePart(start + 4 <= end && ![1, 0x7075, 0x9901].includes(u16(start)), at, "Неподдерживаемое расширение ZIP.");
      start += 4 + u16(start + 2);
    }
    requirePart(start === end, at, "Повреждено расширение ZIP.");
  }
  const text = new TextDecoder("utf-8", { fatal: true });
  requirePart(u32(0) === 0x04034b50, at, "Нет заголовка XLSX.");
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length))
    end--;
  requirePart(end >= Math.max(0, bytes.length - 65557), at, "Не найден центральный каталог.");
  const count = u16(end + 10),
    central = u32(end + 16);
  bound(count, limits.entries, at);
  requirePart(
    u32(end + 4) === 0 && u16(end + 8) === count && central + u32(end + 12) === end,
    at,
    "Неверные границы центрального каталога.",
  );
  let p = central,
    declared = 0;
  const entries: Entry[] = [],
    names = new Set<string>();
  for (let i = 0; i < count; i++) {
    requirePart(u32(p) === 0x02014b50, at, "Неверная запись каталога.");
    const flags = u16(p + 8),
      method = u16(p + 10),
      crc = u32(p + 16),
      packed = u32(p + 20),
      size = u32(p + 24);
    const length = u16(p + 28),
      x = u16(p + 30),
      comment = u16(p + 32),
      start = u32(p + 42);
    const next = p + 46 + length + x + comment;
    requirePart(
      next <= end && u16(p + 34) === 0 && !(flags & ~0x80e) && (method === 0 || method === 8),
      at,
      "Неподдерживаемый способ упаковки.",
    );
    const name = text.decode(bytes.subarray(p + 46, p + 46 + length));
    requirePart(parts.test(name) && !names.has(name), at, "Посторонняя или повторяющаяся часть: " + name.slice(0, 120));
    names.add(name);
    extra(p + 46 + length, x);
    bound(size, limits.partBytes, name);
    bound((declared += size), limits.inflatedBytes, at);
    requirePart(
      u32(start) === 0x04034b50 &&
        u16(start + 6) === flags &&
        u16(start + 8) === method &&
        u16(start + 26) === length &&
        text.decode(bytes.subarray(start + 30, start + 30 + length)) === name,
      name,
      "Заголовки ZIP расходятся.",
    );
    const extraSize = u16(start + 28),
      data = start + 30 + length + extraSize;
    extra(start + 30 + length, extraSize);
    let stop = data + packed;
    for (const [offset, expected] of [
      [14, crc],
      [18, packed],
      [22, size],
    ]) {
      const local = u32(start + offset);
      requirePart(local === expected || (flags & 8 && local === 0), name, "Длины или CRC заголовков расходятся.");
    }
    if (flags & 8) {
      if (u32(stop) === 0x08074b50) stop += 4;
      requirePart(u32(stop) === crc && u32(stop + 4) === packed && u32(stop + 8) === size, name, "Неверный дескриптор ZIP.");
      stop += 12;
    }
    requirePart(stop <= central && (method !== 0 || packed === size), name, "Неверная длина части.");
    entries.push({ name, start, end: stop, data, packed, size, crc, method });
    p = next;
  }
  requirePart(p === end, at, "Размер каталога расходится с записями.");
  let cursor = 0;
  for (const e of entries.sort((a, b) => a.start - b.start)) {
    requirePart(e.start === cursor, at, "Участки ZIP пересекаются или содержат посторонние данные.");
    cursor = e.end;
  }
  requirePart(cursor === central, at, "Неучтённые данные перед каталогом.");
  let actual = 0;
  const result = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const e of entries) {
    const compressed = bytes.subarray(e.data, e.data + e.packed);
    let raw = compressed;
    if (e.method === 8) {
      raw = new Uint8Array(e.size);
      const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      let used = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bound(used + value.length, e.size, e.name);
          bound(actual + used + value.length, limits.inflatedBytes, at);
          raw.set(value, used);
          used += value.length;
        }
      } catch {
        void reader.cancel().catch(() => {});
        fail(e.name, "Фактический поток распаковки повреждён или превышает разрешённый объём.");
      }
      requirePart(used === e.size, e.name, "Фактическая длина части отличается от каталога.");
    }
    bound((actual += raw.length), limits.inflatedBytes, at);
    if (crc32(raw) !== e.crc) fail(e.name, "Контрольная сумма CRC не совпадает.", "FILE_INTEGRITY");
    result.set(e.name, raw);
  }
  return result;
}
