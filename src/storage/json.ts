import { canonicalSnapshot, digestCanonical } from "../core/snapshot";
import { fail, object } from "./validation";

/** Application limits for one portable file. The root value is at depth 1; keys are not values. */
export const FILE_LIMITS = Object.freeze({
  bytes: 128 * 1024 * 1024,
  depth: 64,
  values: 2_000_000,
  stringUnits: 1024 * 1024,
  numberCharacters: 128,
});

const encoder = new TextEncoder();
const forbiddenKeys = new Set(["__proto__", "prototype", "constructor"]);
const invalidUnicode = /[\uD800-\uDFFF\p{Noncharacter_Code_Point}]/u;

function resource(detail: string): never {
  return fail("$", detail, "FILE_RESOURCE_LIMIT");
}

function checkString(value: string) {
  if (value.length > FILE_LIMITS.stringUnits) resource("превышен предел длины строки");
  if (invalidUnicode.test(value)) fail("$", "недопустимая последовательность Unicode");
}

function checkKey(key: string) {
  if (forbiddenKeys.has(key)) fail("$", "служебное имя ключа запрещено");
}

export function checkFileSize(bytes: number) {
  if (bytes > FILE_LIMITS.bytes) resource("размер файла превышает " + FILE_LIMITS.bytes / (1024 * 1024) + " МиБ");
}

function budget() {
  let values = 0;
  return (depth: number) => {
    if (depth > FILE_LIMITS.depth) resource("превышен предел вложенности");
    if (++values > FILE_LIMITS.values) resource("превышен предел числа значений");
  };
}

// JSON numbers in this wire profile are integers. Test the exact decimal lexeme before
// binary64 conversion so a fractional/oversized counter cannot round to a valid integer.
function readInteger(token: string, path: string): number {
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!match) fail(path, "неверная запись числа JSON");
  const fraction = match[3] ?? "";
  const digits = (match[2] + fraction).replace(/^0+/, "");
  if (!digits) return 0;
  const significant = digits.replace(/0+$/, "");
  const zeros = digits.length - significant.length;
  const shift = Number(match[4] ?? 0) - fraction.length + zeros;
  if (shift < 0 || significant.length + shift > 16)
    fail(path, "число JSON должно быть точным безопасным целым");
  const n = Number(match[1] + significant + "0".repeat(shift));
  if (!Number.isSafeInteger(n)) fail(path, "число за пределами безопасных целых");
  return n;
}

/** Decode to plain DTOs. Detect duplicate decoded member names before storing a member. */
export function parseJsonBytes(bytes: Uint8Array): unknown {
  checkFileSize(bytes.byteLength);
  let source: string;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail("$", "некорректная кодировка UTF-8");
  }
  let index = 0;
  const enter = budget();
  const syntax = (): never => fail("JSON@" + index, "неверный синтаксис JSON");
  const space = /[\x20\t\n\r]*/y;

  function whitespace() {
    space.lastIndex = index;
    space.exec(source);
    index = space.lastIndex;
  }

  function quoted(): string {
    if (source[index] !== '"') return syntax();
    const start = index++;
    while (index < source.length) {
      const c = source[index++];
      if (c === '"') {
        let decoded: string;
        try {
          // The native parser handles only this string literal, never an object with duplicate keys.
          decoded = JSON.parse(source.slice(start, index));
        } catch {
          return syntax();
        }
        checkString(decoded);
        return decoded;
      }
      if (c === "\\") index++;
      if (index - start > 6 * FILE_LIMITS.stringUnits + 1) resource("превышен предел длины строки");
    }
    return syntax();
  }

  function value(depth: number): unknown {
    enter(depth);
    whitespace();
    const c = source[index];
    if (c === '"') return quoted();
    if (c === "[") {
      const items: unknown[] = [];
      index++;
      whitespace();
      if (source[index] === "]") { index++; return items; }
      for (;;) {
        items.push(value(depth + 1));
        whitespace();
        const end = source[index++];
        if (end === "]") return items;
        if (end !== ",") return syntax();
      }
    }
    if (c === "{") {
      const result: Record<string, unknown> = {};
      index++;
      whitespace();
      if (source[index] === "}") { index++; return result; }
      for (;;) {
        whitespace();
        const key = quoted();
        checkKey(key);
        if (Object.hasOwn(result, key)) fail("JSON@" + index, "повторяющийся ключ объекта");
        whitespace();
        if (source[index++] !== ":") return syntax();
        result[key] = value(depth + 1);
        whitespace();
        const end = source[index++];
        if (end === "}") return result;
        if (end !== ",") return syntax();
      }
    }
    if (source.startsWith("null", index)) { index += 4; return null; }
    if (source.startsWith("true", index)) { index += 4; return true; }
    if (source.startsWith("false", index)) { index += 5; return false; }
    const start = index;
    while (index < source.length && /[-+\d.eE]/.test(source[index])) {
      if (++index - start > FILE_LIMITS.numberCharacters) resource("слишком длинное число JSON");
    }
    if (start === index) return syntax();
    return readInteger(source.slice(start, index), "JSON@" + start);
  }

  const result = value(1);
  whitespace();
  if (index !== source.length) return syntax();
  return result;
}

/** Bound the canonical representation before allocating its full text. Also rejects JS-only
 * members that canonicalSnapshot/JSON might otherwise omit or evaluate (e.g. getters). */
export function canonicalFileJson(root: unknown): string {
  const enter = budget();
  const ancestors = new Set<object>();
  let bytes = 0;

  function add(count: number) {
    bytes += count;
    checkFileSize(bytes);
  }
  function addString(s: string) {
    checkString(s);
    const escaped = JSON.stringify(s);
    if (/^[\x00-\x7f]*$/.test(escaped)) add(escaped.length);
    else add(encoder.encode(escaped).byteLength);
  }
  function visit(value: unknown, depth: number) {
    enter(depth);
    if (typeof value === "string") return addString(value);
    if (value === null || typeof value === "boolean") return add(String(value).length);
    if (typeof value === "number" && Number.isSafeInteger(value)) return add(String(value).length);
    if (typeof value !== "object" || value === null) fail("$", "неподдерживаемое значение JSON");
    if (ancestors.has(value)) fail("$", "циклическая ссылка в данных");
    ancestors.add(value);
    if (Object.getOwnPropertySymbols(value).length) fail("$", "символьный ключ в данных");
    const array = Array.isArray(value);
    if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype))
      fail("$", "ожидается простой объект или массив JSON");
    if (array && value.length > FILE_LIMITS.values) resource("превышен предел числа значений");
    const keys = Object.getOwnPropertyNames(value);
    if (array && keys.length !== value.length + 1) fail("$", "разреженный массив или лишнее поле массива");
    add(2);
    let members = 0;
    for (const key of keys) {
      if (array && key === "length") continue;
      if (members) add(1);
      if (array) {
        if (key !== String(members)) fail("$", "ожидается последовательный индекс массива");
      } else {
        checkKey(key);
        addString(key);
        add(1);
      }
      const item = Object.getOwnPropertyDescriptor(value, key)!;
      if (!item.enumerable || !Object.hasOwn(item, "value")) fail("$", "поле не является данными JSON");
      visit(item.value, depth + 1);
      members++;
    }
    ancestors.delete(value);
  }

  visit(root, 1);
  return canonicalSnapshot(root);
}

export function encodeJsonBytes(value: unknown): Uint8Array {
  return encoder.encode(canonicalFileJson(value));
}

/** The caller supplies exactly { format, formatVersion, payload }; the checksum is external. */
export async function fileContentDigest(content: unknown): Promise<string> {
  const json = canonicalFileJson(object(content, "$", ["format", "formatVersion", "payload"]));
  try {
    return await digestCanonical(json);
  } catch {
    return fail("integrity.digest", "не удалось вычислить SHA-256", "DIGEST_UNAVAILABLE");
  }
}
